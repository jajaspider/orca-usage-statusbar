import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  buildAgySnapshot,
  buildOrcaProviderSnapshot,
  buildUsageSnapshot,
  snapshotToStatusBarUpdates,
  type AgyUsagePayload,
  type OrcaAccountListPayload,
  type ProviderSnapshot,
  type UsageSnapshot
} from './usage'
import {
  startUsageWebServer,
  type UsageWebServerHandle,
  type WebViewInfo
} from './web-server'
import './protocol'

const execFileAsync = promisify(execFile)
const POLL_INTERVAL_MS = 3 * 60 * 1000
const CLI_TIMEOUT_MS = 25_000
const PANEL_ID = 'usage-dashboard'
const PLUGIN_ID_SUFFIX = '.usage-statusbar'

export interface UsageFetcherDeps {
  fetchAgy: () => Promise<AgyUsagePayload>
  fetchOrcaAccounts: () => Promise<OrcaAccountListPayload>
  openPanel: () => Promise<void>
  now?: () => Date
  pollIntervalMs?: number
  enableWebServer?: boolean
  webHost?: string
  webPort?: number
}

function resolveExecutable(name: string, windowsFallbackSegments: string[]): string {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA
    if (localAppData) {
      const candidate = join(localAppData, ...windowsFallbackSegments)
      if (existsSync(candidate)) {
        return candidate
      }
    }
  }
  return name
}

function getOrcaBin(): string {
  return resolveExecutable('orca', ['Programs', 'orca', 'resources', 'bin', 'orca.exe'])
}

function parseJsonOutput<T>(stdout: string): T {
  const trimmed = stdout.trim()
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start === -1 || end === -1 || end < start) {
    throw new Error('JSON 응답을 찾을 수 없습니다')
  }
  return JSON.parse(trimmed.slice(start, end + 1)) as T
}

function errorToMessage(err: unknown): string {
  if (err instanceof Error) return err.message.split('\n')[0] || err.name
  return String(err)
}

async function runAgyUsage(): Promise<AgyUsagePayload> {
  const agyBin = resolveExecutable('agy', ['agy', 'bin', 'agy.exe'])
  const { stdout } = await execFileAsync(
    agyBin,
    ['-p', '/usage', '--output-format', 'json', '--print-timeout', '20s'],
    {
      timeout: CLI_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 1024 * 1024
    }
  )
  return parseJsonOutput<AgyUsagePayload>(stdout)
}

async function runOrcaAccountList(): Promise<OrcaAccountListPayload> {
  const { stdout } = await execFileAsync(getOrcaBin(), ['account', 'list', '--json'], {
    timeout: CLI_TIMEOUT_MS,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024
  })
  return parseJsonOutput<OrcaAccountListPayload>(stdout)
}

let cachedPluginKey: string | null = null

async function resolveOwnPluginKey(): Promise<string> {
  if (cachedPluginKey) return cachedPluginKey
  try {
    const { stdout } = await execFileAsync(getOrcaBin(), ['plugin', 'list', '--json'], {
      timeout: 10_000,
      windowsHide: true,
      maxBuffer: 1024 * 1024
    })
    const parsed = parseJsonOutput<{
      result?: { plugins?: { pluginKey?: string; status?: string }[] }
    }>(stdout)
    const plugins = parsed.result?.plugins ?? []
    const match =
      plugins.find((p) => p.pluginKey?.endsWith(PLUGIN_ID_SUFFIX) && p.status === 'running') ??
      plugins.find((p) => p.pluginKey?.endsWith(PLUGIN_ID_SUFFIX))
    if (match?.pluginKey) {
      cachedPluginKey = match.pluginKey
      return cachedPluginKey
    }
  } catch {
    // Fall back to default local key below.
  }
  return 'local.usage-statusbar'
}

async function runOpenPanel(): Promise<void> {
  const pluginKey = await resolveOwnPluginKey()
  await execFileAsync(getOrcaBin(), ['plugin', 'open', pluginKey, '--panel', PANEL_ID], {
    timeout: 10_000,
    windowsHide: true
  })
}

let activeTimer: ReturnType<typeof setInterval> | null = null
let activeWebServer: UsageWebServerHandle | null = null

export function createActivator(deps?: Partial<UsageFetcherDeps>) {
  const fetchAgy = deps?.fetchAgy ?? runAgyUsage
  const fetchOrcaAccounts = deps?.fetchOrcaAccounts ?? runOrcaAccountList
  const openPanel = deps?.openPanel ?? runOpenPanel
  const getNow = deps?.now ?? (() => new Date())
  const pollIntervalMs = deps?.pollIntervalMs ?? POLL_INTERVAL_MS
  const enableWebServer = deps?.enableWebServer ?? true

  return async function activate(orca: OrcaWorkerApi): Promise<void> {
    let latestSnapshot: UsageSnapshot | null = null
    let inFlight: Promise<UsageSnapshot> | null = null

    function currentWebView(): WebViewInfo | null {
      return activeWebServer ? activeWebServer.getInfo() : null
    }

    async function applySnapshot(snapshot: UsageSnapshot): Promise<void> {
      const updates = snapshotToStatusBarUpdates(snapshot)
      await Promise.all(
        updates.map((item) =>
          orca.host
            .call('statusBar.update', {
              id: item.id,
              text: item.text,
              tone: item.tone,
              tooltip: item.tooltip,
              visible: item.visible
            })
            .catch((err) => {
              orca.log(`statusBar.update(${item.id}) failed: ${errorToMessage(err)}`)
            })
        )
      )
      orca.panels.post('usage.updated', { snapshot, webView: currentWebView() })
    }

    async function refreshAll(): Promise<UsageSnapshot> {
      if (inFlight) return inFlight

      inFlight = (async () => {
        const [agyResult, orcaResult] = await Promise.allSettled([
          fetchAgy(),
          fetchOrcaAccounts()
        ])

        const now = getNow()

        const agy: ProviderSnapshot =
          agyResult.status === 'fulfilled'
            ? buildAgySnapshot(agyResult.value, null, now)
            : buildAgySnapshot(null, errorToMessage(agyResult.reason), now)

        let codex: ProviderSnapshot
        let claude: ProviderSnapshot

        if (orcaResult.status === 'fulfilled') {
          const limits = orcaResult.value?.result?.rateLimits
          codex = buildOrcaProviderSnapshot('codex', 'Codex', limits?.codex, null)
          claude = buildOrcaProviderSnapshot('claude', 'Claude', limits?.claude, null)
        } else {
          const msg = errorToMessage(orcaResult.reason)
          codex = buildOrcaProviderSnapshot('codex', 'Codex', null, msg)
          claude = buildOrcaProviderSnapshot('claude', 'Claude', null, msg)
        }

        const snapshot = buildUsageSnapshot(codex, claude, agy, now)
        latestSnapshot = snapshot
        await applySnapshot(snapshot)
        orca.log(`refreshed: ${snapshot.summaryLine}`)
        return snapshot
      })().finally(() => {
        inFlight = null
      })

      return inFlight
    }

    async function getOrFetchSnapshot(): Promise<UsageSnapshot> {
      return latestSnapshot ?? (await refreshAll())
    }

    orca.panels.handle('usage.get', async () => {
      const snapshot = await getOrFetchSnapshot()
      return { snapshot, webView: currentWebView() }
    })

    orca.panels.handle('usage.refresh', async () => {
      const snapshot = await refreshAll()
      return { snapshot, webView: currentWebView() }
    })

    orca.commands.register('usage.openPanel', async () => {
      try {
        await openPanel()
      } catch (err) {
        orca.log(`openPanel failed: ${errorToMessage(err)}`)
      }
      const snapshot = await refreshAll()
      return snapshot.summaryLine
    })

    orca.commands.register('usage.refresh', async () => {
      const snapshot = await refreshAll()
      return snapshot.summaryLine
    })

    if (activeTimer) {
      clearInterval(activeTimer)
      activeTimer = null
    }

    if (activeWebServer) {
      await activeWebServer.close()
      activeWebServer = null
    }

    if (enableWebServer) {
      activeWebServer = await startUsageWebServer({
        host: deps?.webHost,
        port: deps?.webPort,
        getSnapshot: getOrFetchSnapshot,
        refreshSnapshot: refreshAll,
        log: (msg) => orca.log(msg)
      })
    }

    if (pollIntervalMs > 0) {
      activeTimer = setInterval(() => {
        void refreshAll()
      }, pollIntervalMs)
    }

    void refreshAll()
  }
}

export default createActivator()

export async function deactivate(): Promise<void> {
  if (activeTimer) {
    clearInterval(activeTimer)
    activeTimer = null
  }
  if (activeWebServer) {
    const srv = activeWebServer
    activeWebServer = null
    await srv.close()
  }
}
