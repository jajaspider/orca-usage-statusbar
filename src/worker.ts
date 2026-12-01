import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import {
  formatAgyUpdate,
  formatOrcaProviderUpdate,
  type AgyUsagePayload,
  type OrcaAccountListPayload,
  type StatusBarItemUpdate
} from './usage'

const execFileAsync = promisify(execFile)
const POLL_INTERVAL_MS = 3 * 60 * 1000
const CLI_TIMEOUT_MS = 25_000

export interface UsageFetcherDeps {
  fetchAgy: () => Promise<AgyUsagePayload>
  fetchOrcaAccounts: () => Promise<OrcaAccountListPayload>
  now?: () => Date
  pollIntervalMs?: number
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
  const orcaBin = resolveExecutable('orca', ['Programs', 'orca', 'resources', 'bin', 'orca.exe'])
  const { stdout } = await execFileAsync(orcaBin, ['account', 'list', '--json'], {
    timeout: CLI_TIMEOUT_MS,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024
  })
  return parseJsonOutput<OrcaAccountListPayload>(stdout)
}

let activeTimer: ReturnType<typeof setInterval> | null = null

export function createActivator(deps?: Partial<UsageFetcherDeps>) {
  const fetchAgy = deps?.fetchAgy ?? runAgyUsage
  const fetchOrcaAccounts = deps?.fetchOrcaAccounts ?? runOrcaAccountList
  const getNow = deps?.now ?? (() => new Date())
  const pollIntervalMs = deps?.pollIntervalMs ?? POLL_INTERVAL_MS

  return function activate(orca: OrcaWorkerApi): void {
    let inFlight: Promise<string> | null = null

    async function applyUpdates(items: StatusBarItemUpdate[]): Promise<void> {
      await Promise.all(
        items.map((item) =>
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
    }

    async function refreshAll(): Promise<string> {
      if (inFlight) return inFlight

      inFlight = (async () => {
        const [agyResult, orcaResult] = await Promise.allSettled([
          fetchAgy(),
          fetchOrcaAccounts()
        ])

        const now = getNow()

        const agyItem =
          agyResult.status === 'fulfilled'
            ? formatAgyUpdate(agyResult.value, null, now)
            : formatAgyUpdate(null, errorToMessage(agyResult.reason), now)

        let codexItem: StatusBarItemUpdate
        let claudeItem: StatusBarItemUpdate

        if (orcaResult.status === 'fulfilled') {
          const limits = orcaResult.value?.result?.rateLimits
          codexItem = formatOrcaProviderUpdate('codex', 'Codex', limits?.codex, null, now)
          claudeItem = formatOrcaProviderUpdate('claude', 'Claude', limits?.claude, null, now)
        } else {
          const msg = errorToMessage(orcaResult.reason)
          codexItem = formatOrcaProviderUpdate('codex', 'Codex', null, msg, now)
          claudeItem = formatOrcaProviderUpdate('claude', 'Claude', null, msg, now)
        }

        await applyUpdates([codexItem, claudeItem, agyItem])
        const summary = `${codexItem.text} | ${claudeItem.text} | ${agyItem.text}`
        orca.log(`refreshed: ${summary}`)
        return summary
      })().finally(() => {
        inFlight = null
      })

      return inFlight
    }

    orca.commands.register('usage.refresh', async () => {
      return await refreshAll()
    })

    if (activeTimer) {
      clearInterval(activeTimer)
      activeTimer = null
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

export function deactivate(): void {
  if (activeTimer) {
    clearInterval(activeTimer)
    activeTimer = null
  }
}
