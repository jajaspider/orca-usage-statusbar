import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  buildAgySnapshot,
  buildOrcaProviderSnapshot,
  buildUsageSnapshot,
  codexAppServerToRateLimit,
  hasUsableOrcaMeters,
  snapshotToStatusBarUpdates,
  type AgyUsagePayload,
  type CodexAppServerRateLimitsResult,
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
const CODEX_FALLBACK_TIMEOUT_MS = 15_000
const PANEL_ID = 'usage-dashboard'
const PLUGIN_ID_SUFFIX = '.usage-statusbar'

export interface UsageFetcherDeps {
  fetchAgy: () => Promise<AgyUsagePayload>
  fetchOrcaAccounts: () => Promise<OrcaAccountListPayload>
  fetchCodexFallback: () => Promise<CodexAppServerRateLimitsResult | null>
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

function findInPath(names: string[]): string | null {
  const pathEnv = process.env.PATH
  if (!pathEnv) return null
  for (const rawDir of pathEnv.split(delimiter)) {
    const dir = rawDir.trim().replace(/^"+|"+$/g, '')
    if (!dir) continue
    for (const name of names) {
      const candidate = join(dir, name)
      if (existsSync(candidate)) {
        return candidate
      }
    }
  }
  return null
}

function getCodexBin(): string {
  if (process.platform === 'win32') {
    const fromPath = findInPath(['codex.exe', 'codex.cmd', 'codex'])
    if (fromPath) return fromPath
    const candidates = [
      process.env.APPDATA ? join(process.env.APPDATA, 'npm', 'codex.cmd') : null,
      process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'codex', 'bin', 'codex.exe') : null,
      join(homedir(), '.codex', 'packages', 'standalone', 'current', 'bin', 'codex.exe')
    ]
    for (const c of candidates) {
      if (c && existsSync(c)) return c
    }
    return 'codex'
  }

  const fromPath = findInPath(['codex'])
  if (fromPath) return fromPath
  const home = homedir()
  const candidates = [
    join(home, '.local', 'bin', 'codex'),
    join(home, '.codex', 'packages', 'standalone', 'current', 'bin', 'codex'),
    '/opt/homebrew/bin/codex',
    '/usr/local/bin/codex'
  ]
  for (const c of candidates) {
    if (existsSync(c)) return c
  }
  return 'codex'
}

async function runCodexAppServerRateLimits(): Promise<CodexAppServerRateLimitsResult | null> {
  const codexBin = getCodexBin()
  const isWindowsCmd = process.platform === 'win32' && /\.(cmd|bat)$/i.test(codexBin)
  const spawnBin = isWindowsCmd ? process.env.ComSpec || 'cmd.exe' : codexBin
  const spawnArgs = isWindowsCmd
    ? ['/d', '/c', codexBin, 'app-server', '--stdio']
    : ['app-server', '--stdio']

  return new Promise<CodexAppServerRateLimitsResult | null>((resolve, reject) => {
    const child = spawn(spawnBin, spawnArgs, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    })

    let settled = false
    let stdoutBuf = ''
    let stderrBuf = ''
    let killTimer: ReturnType<typeof setTimeout> | null = null

    const cleanup = (forceKill: boolean) => {
      clearTimeout(timeoutTimer)
      try {
        child.stdin?.end()
      } catch {
        // Ignore already-closed stdin.
      }
      if (forceKill) {
        try {
          child.kill()
        } catch {
          // Ignore already-exited child.
        }
      } else if (child.exitCode === null && !child.killed) {
        killTimer = setTimeout(() => {
          try {
            child.kill()
          } catch {
            // Ignore already-exited child.
          }
        }, 500)
        killTimer.unref?.()
      }
    }

    const finishResolve = (val: CodexAppServerRateLimitsResult | null) => {
      if (settled) return
      settled = true
      cleanup(false)
      resolve(val)
    }

    const finishReject = (err: Error) => {
      if (settled) return
      settled = true
      cleanup(true)
      reject(err)
    }

    const timeoutTimer = setTimeout(() => {
      finishReject(new Error('codex app-server timed out'))
    }, CODEX_FALLBACK_TIMEOUT_MS)
    timeoutTimer.unref?.()

    child.stdin?.on('error', () => {
      // Ignore EPIPE if child exits before stdin write finishes.
    })

    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderrBuf.length < 4096) {
        stderrBuf += chunk.toString('utf8')
      }
    })

    child.stdout?.on('data', (chunk: Buffer) => {
      stdoutBuf += chunk.toString('utf8')
      const lines = stdoutBuf.split('\n')
      stdoutBuf = lines.pop() ?? ''

      for (const rawLine of lines) {
        const line = rawLine.trim()
        if (!line || !line.startsWith('{')) continue
        let msg: {
          id?: number
          result?: CodexAppServerRateLimitsResult
          error?: { message?: string }
        }
        try {
          msg = JSON.parse(line) as typeof msg
        } catch {
          continue
        }

        if (msg.id === 1) {
          if (msg.error) {
            finishReject(new Error(msg.error.message || 'codex app-server initialize failed'))
            return
          }
          child.stdin?.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'initialized' })}\n`)
          child.stdin?.write(
            `${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'account/rateLimits/read' })}\n`
          )
        } else if (msg.id === 2) {
          if (msg.error) {
            finishReject(new Error(msg.error.message || 'codex app-server rateLimits error'))
            return
          }
          finishResolve(msg.result ?? null)
          return
        }
      }
    })

    child.on('error', (err) => {
      finishReject(err instanceof Error ? err : new Error(String(err)))
    })

    child.on('exit', (code) => {
      if (killTimer) {
        clearTimeout(killTimer)
        killTimer = null
      }
      if (!settled) {
        const detail = stderrBuf.trim().split('\n')[0]
        finishReject(
          new Error(detail || `codex app-server exited before responding (code ${code ?? 'null'})`)
        )
      }
    })

    child.stdin?.write(
      `${JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { clientInfo: { name: 'orca-usage-statusbar', version: '0.3.1' } }
      })}\n`
    )
  })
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
  const fetchCodexFallback = deps?.fetchCodexFallback ?? runCodexAppServerRateLimits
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

        const limits = orcaResult.status === 'fulfilled' ? orcaResult.value?.result?.rateLimits : null
        const activeCodexAccountId =
          orcaResult.status === 'fulfilled'
            ? (orcaResult.value?.result?.codex?.activeAccountId ??
                limits?.codex?.usageMetadata?.attemptedAccount?.accountId ??
                null)
            : null
        const codexManaged = Boolean(activeCodexAccountId)
        const orcaCodexOk =
          orcaResult.status === 'fulfilled' &&
          Boolean(limits?.codex) &&
          (limits?.codex?.status === 'ok' || hasUsableOrcaMeters(limits?.codex))

        if (orcaResult.status === 'fulfilled') {
          claude = buildOrcaProviderSnapshot('claude', 'Claude', limits?.claude, null, { now })
        } else {
          const msg = errorToMessage(orcaResult.reason)
          claude = buildOrcaProviderSnapshot('claude', 'Claude', null, msg, { now })
        }

        if (orcaCodexOk) {
          codex = buildOrcaProviderSnapshot('codex', 'Codex', limits?.codex, null, {
            managedAccount: codexManaged,
            now
          })
        } else if (!codexManaged) {
          let fallbackError: string | null = null
          let fallbackLimit = null
          try {
            const rawFallback = await fetchCodexFallback()
            fallbackLimit = codexAppServerToRateLimit(rawFallback, now)
          } catch (err) {
            fallbackError = errorToMessage(err)
            orca.log(`codex fallback failed: ${fallbackError}`)
          }

          if (fallbackLimit) {
            orca.log('codex fallback via codex app-server succeeded')
            codex = buildOrcaProviderSnapshot('codex', 'Codex', fallbackLimit, null, {
              managedAccount: false,
              now
            })
          } else if (orcaResult.status === 'fulfilled') {
            const primaryCodex = limits?.codex
            const codexForSnapshot =
              primaryCodex && (primaryCodex.error || !fallbackError)
                ? primaryCodex
                : fallbackError
                  ? { ...primaryCodex, status: 'error', error: fallbackError }
                  : primaryCodex
            codex = buildOrcaProviderSnapshot('codex', 'Codex', codexForSnapshot, null, {
              managedAccount: false,
              now
            })
          } else {
            const msg = errorToMessage(orcaResult.reason)
            codex = buildOrcaProviderSnapshot('codex', 'Codex', null, msg, {
              managedAccount: false,
              now
            })
          }
        } else {
          codex = buildOrcaProviderSnapshot('codex', 'Codex', limits?.codex, null, {
            managedAccount: true,
            now
          })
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
