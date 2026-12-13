export type StatusTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export interface StatusBarItemUpdate {
  id: 'codex' | 'claude' | 'agy'
  text: string
  tone: StatusTone
  tooltip: string
  visible: boolean
}

export interface UsageMeter {
  label: string
  remainingPercent: number
  tone: StatusTone
  resetText: string | null
}

export interface AgyGroupSnapshot {
  name: string
  meters: UsageMeter[]
}

export interface ProviderSnapshot {
  id: 'codex' | 'claude' | 'agy'
  name: string
  status: 'ok' | 'unavailable' | 'error'
  authExpired?: boolean
  planType: string | null
  error: string | null
  compactText: string
  shortSummary: string
  tone: StatusTone
  meters: UsageMeter[]
  groups?: AgyGroupSnapshot[]
}

export interface UsageSnapshot {
  updatedAt: number
  updatedClock: string
  codex: ProviderSnapshot
  claude: ProviderSnapshot
  agy: ProviderSnapshot
  combinedTooltip: string
  summaryLine: string
}

export interface AgyBucket {
  id?: string
  name?: string
  description?: string
  window?: string
  remaining_fraction?: number
  reset_time?: string
}

export interface AgyGroup {
  name?: string
  description?: string
  buckets?: AgyBucket[]
}

export interface AgyUsagePayload {
  status?: string
  response?: string
  command?: {
    name?: string
    data?: {
      groups?: AgyGroup[]
    }
  }
}

export interface OrcaRateLimitWindow {
  usedPercent?: number
  windowMinutes?: number
  resetsAt?: number
  resetDescription?: string
}

export interface OrcaProviderRateLimit {
  provider?: string
  session?: OrcaRateLimitWindow | null
  weekly?: OrcaRateLimitWindow | null
  monthly?: OrcaRateLimitWindow | null
  planType?: string | null
  status?: string
  error?: string | null
  updatedAt?: number
  usageMetadata?: {
    attemptedAccount?: {
      accountId?: string | null
    } | null
  } | null
}

export interface OrcaAccountListPayload {
  ok?: boolean
  result?: {
    codex?: {
      activeAccountId?: string | null
    } | null
    claude?: {
      activeAccountId?: string | null
    } | null
    rateLimits?: {
      codex?: OrcaProviderRateLimit | null
      claude?: OrcaProviderRateLimit | null
    }
  }
}

export interface CodexAppServerRateLimitWindow {
  usedPercent?: number
  windowDurationMins?: number
  resetsAt?: number
}

export interface CodexAppServerRateLimitBucket {
  limitId?: string | null
  primary?: CodexAppServerRateLimitWindow | null
  secondary?: CodexAppServerRateLimitWindow | null
  planType?: string | null
}

export interface CodexAppServerRateLimitsResult {
  rateLimits?: CodexAppServerRateLimitBucket | null
  rateLimitsByLimitId?: Record<string, CodexAppServerRateLimitBucket | undefined> | null
}

const MAX_TEXT_LENGTH = 64
const MAX_TOOLTIP_LENGTH = 256

export function clampText(value: string, maxLen: number): string {
  const cleaned = value.trim()
  if (cleaned.length <= maxLen) return cleaned
  return `${cleaned.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`
}

export function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.max(0, Math.min(100, Math.round(value)))
}

export function pickTone(remainingPercents: number[]): StatusTone {
  if (remainingPercents.length === 0) return 'neutral'
  const lowest = Math.min(...remainingPercents)
  if (lowest <= 10) return 'danger'
  if (lowest <= 25) return 'warning'
  return 'neutral'
}

export function pickMeterTone(remainingPercent: number): StatusTone {
  if (remainingPercent <= 10) return 'danger'
  if (remainingPercent <= 25) return 'warning'
  if (remainingPercent >= 70) return 'success'
  return 'accent'
}

export function formatClock(now: Date): string {
  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

export function formatResetRemaining(resetTimeIso: string | undefined, nowMs: number): string | null {
  if (!resetTimeIso) return null
  const ms = Date.parse(resetTimeIso)
  if (!Number.isFinite(ms) || ms <= 0) return null
  return formatResetFromEpoch(ms, nowMs)
}

export function formatResetFromEpoch(resetsAt: number | undefined, nowMs: number): string | null {
  if (typeof resetsAt !== 'number' || !Number.isFinite(resetsAt) || resetsAt <= 0) return null
  const ms = resetsAt < 1_000_000_000_000 ? resetsAt * 1000 : resetsAt
  const diffMin = Math.ceil((ms - nowMs) / 60_000)
  if (diffMin <= 0) return null
  if (diffMin < 60) return `${diffMin}분 후`
  const hours = Math.floor(diffMin / 60)
  const mins = diffMin % 60
  if (hours < 24) {
    return mins > 0 ? `${hours}시간 ${mins}분 후` : `${hours}시간 후`
  }
  const days = Math.floor(hours / 24)
  const remHours = hours % 24
  return remHours > 0 ? `${days}일 ${remHours}시간 후` : `${days}일 후`
}

const AUTH_FAILURE_PATTERN =
  /\b401\b|unauthorized|token[_\s-]?expired|token[_\s-]?revoked|refresh[_\s-]?token[_\s-]?(?:invalidated|expired|revoked|reused)|invalid[_\s-]?(?:issuer|token|credentials)|authentication\s+required|re-?authenticate|sign\s+in\s+again|login\s+required/i

export function isAuthFailureError(message: string | null | undefined): boolean {
  if (!message) return false
  return AUTH_FAILURE_PATTERN.test(message)
}

export function formatAuthFailureMessage(
  id: 'codex' | 'claude',
  managedAccount: boolean
): string {
  if (id === 'codex') {
    if (managedAccount) {
      return 'Codex 인증이 만료되었습니다 (401 Unauthorized). Orca 설정에서 Codex 계정을 다시 로그인한 뒤 새로고침해 주세요.'
    }
    return 'Codex 인증이 만료되었습니다 (401 Unauthorized). 터미널에서 `codex logout && codex login` 실행 후 새로고침해 주세요.'
  }
  return 'Claude 인증이 만료되었습니다 (401 Unauthorized). Claude 또는 Orca 계정을 다시 로그인한 뒤 새로고침해 주세요.'
}

export function codexAppServerToRateLimit(
  payload: CodexAppServerRateLimitsResult | null | undefined,
  now: Date
): OrcaProviderRateLimit | null {
  const bucket = payload?.rateLimits ?? payload?.rateLimitsByLimitId?.codex
  if (!bucket) return null

  const nowMs = now.getTime()
  const toWindow = (win: CodexAppServerRateLimitWindow | null | undefined): OrcaRateLimitWindow | null => {
    if (!win || typeof win.usedPercent !== 'number' || !Number.isFinite(win.usedPercent)) {
      return null
    }
    const resetsAtMs =
      typeof win.resetsAt === 'number' && Number.isFinite(win.resetsAt) && win.resetsAt > 0
        ? win.resetsAt < 1_000_000_000_000
          ? win.resetsAt * 1000
          : win.resetsAt
        : undefined
    return {
      usedPercent: win.usedPercent,
      windowMinutes: win.windowDurationMins,
      resetsAt: resetsAtMs,
      resetDescription: formatResetFromEpoch(resetsAtMs, nowMs) ?? undefined
    }
  }

  let session: OrcaRateLimitWindow | null = null
  let weekly: OrcaRateLimitWindow | null = null

  const primary = toWindow(bucket.primary)
  const secondary = toWindow(bucket.secondary)

  if (primary) {
    if ((primary.windowMinutes ?? 0) >= 6 * 24 * 60 && !secondary) {
      weekly = primary
    } else {
      session = primary
    }
  }
  if (secondary) {
    if (!weekly) {
      weekly = secondary
    } else if (!session) {
      session = secondary
    }
  }

  if (!session && !weekly) return null

  return {
    provider: 'codex',
    session,
    weekly,
    monthly: null,
    planType: bucket.planType ?? null,
    status: 'ok',
    error: null,
    updatedAt: nowMs
  }
}

function findBucket(group: AgyGroup | undefined, windowName: string): AgyBucket | undefined {
  return group?.buckets?.find((b) => b.window === windowName)
}

function bucketPercent(bucket: AgyBucket | undefined): number | null {
  if (typeof bucket?.remaining_fraction !== 'number' || !Number.isFinite(bucket.remaining_fraction)) {
    return null
  }
  return clampPercent(bucket.remaining_fraction * 100)
}

export function buildAgySnapshot(
  payload: AgyUsagePayload | null,
  errorMessage: string | null,
  now: Date
): ProviderSnapshot {
  if (errorMessage || !payload) {
    const reason = errorMessage || '응답 없음'
    return {
      id: 'agy',
      name: 'Antigravity (AGY)',
      status: 'error',
      planType: null,
      error: reason,
      compactText: 'AGY !',
      shortSummary: 'AGY 오류',
      tone: 'warning',
      meters: [],
      groups: []
    }
  }

  const rawGroups = payload.command?.data?.groups ?? []
  const geminiGroup = rawGroups.find((g) => /gemini/i.test(g.name ?? '')) ?? rawGroups[0]
  const thirdPartyGroup =
    rawGroups.find((g) => /claude|gpt/i.test(g.name ?? '')) ??
    (rawGroups.length > 1 ? rawGroups[1] : undefined)

  const g5h = bucketPercent(findBucket(geminiGroup, '5h'))
  const gW = bucketPercent(findBucket(geminiGroup, 'weekly'))
  const c5h = bucketPercent(findBucket(thirdPartyGroup, '5h'))
  const cW = bucketPercent(findBucket(thirdPartyGroup, 'weekly'))

  const allPercents = [g5h, gW, c5h, cW].filter((v): v is number => v !== null)
  if (allPercents.length === 0) {
    return {
      id: 'agy',
      name: 'Antigravity (AGY)',
      status: 'unavailable',
      planType: null,
      error: '한도 데이터 없음',
      compactText: 'AGY -',
      shortSummary: 'AGY -',
      tone: 'neutral',
      meters: [],
      groups: []
    }
  }

  const nowMs = now.getTime()
  const groups: AgyGroupSnapshot[] = []

  const buildGroupMeters = (group: AgyGroup | undefined): UsageMeter[] => {
    if (!group) return []
    const meters: UsageMeter[] = []
    const b5h = findBucket(group, '5h')
    const p5h = bucketPercent(b5h)
    if (p5h !== null) {
      meters.push({
        label: '5시간 한도',
        remainingPercent: p5h,
        tone: pickMeterTone(p5h),
        resetText: formatResetRemaining(b5h?.reset_time, nowMs)
      })
    }
    const bW = findBucket(group, 'weekly')
    const pW = bucketPercent(bW)
    if (pW !== null) {
      meters.push({
        label: '주간 한도',
        remainingPercent: pW,
        tone: pickMeterTone(pW),
        resetText: formatResetRemaining(bW?.reset_time, nowMs)
      })
    }
    return meters
  }

  if (geminiGroup) {
    const meters = buildGroupMeters(geminiGroup)
    if (meters.length > 0) {
      groups.push({ name: 'Gemini Models', meters })
    }
  }

  if (thirdPartyGroup) {
    const meters = buildGroupMeters(thirdPartyGroup)
    if (meters.length > 0) {
      groups.push({ name: 'Claude & GPT Models', meters })
    }
  }

  const thirdPartyUsed = (c5h !== null && c5h < 100) || (cW !== null && cW < 100)
  let compactText: string
  if (thirdPartyUsed && g5h !== null && gW !== null && c5h !== null && cW !== null) {
    compactText = `AGY G ${g5h}%/${gW}% · C ${c5h}%/${cW}%`
  } else {
    const parts: string[] = []
    if (g5h !== null) parts.push(`5h ${g5h}%`)
    if (gW !== null) parts.push(`W ${gW}%`)
    if (parts.length === 0) {
      if (c5h !== null) parts.push(`5h ${c5h}%`)
      if (cW !== null) parts.push(`W ${cW}%`)
    }
    compactText = `AGY ${parts.join(' · ')}`
  }

  const shortParts: string[] = []
  if (g5h !== null && gW !== null) shortParts.push(`G ${g5h}%/${gW}%`)
  else if (g5h !== null) shortParts.push(`G ${g5h}%`)
  if (c5h !== null && cW !== null) shortParts.push(`C ${c5h}%/${cW}%`)

  return {
    id: 'agy',
    name: 'Antigravity (AGY)',
    status: 'ok',
    planType: null,
    error: null,
    compactText: clampText(compactText, MAX_TEXT_LENGTH),
    shortSummary: `AGY ${shortParts.join(' · ') || '-'}`,
    tone: pickTone(allPercents),
    meters: groups.flatMap((g) => g.meters),
    groups
  }
}

function windowRemaining(win: OrcaRateLimitWindow | null | undefined): number | null {
  if (typeof win?.usedPercent !== 'number' || !Number.isFinite(win.usedPercent)) {
    return null
  }
  return clampPercent(100 - win.usedPercent)
}

export interface BuildOrcaProviderOptions {
  managedAccount?: boolean
  now?: Date
}

export function hasUsableOrcaMeters(provider: OrcaProviderRateLimit | null | undefined): boolean {
  if (!provider) return false
  return (
    windowRemaining(provider.session) !== null ||
    windowRemaining(provider.weekly) !== null ||
    windowRemaining(provider.monthly) !== null
  )
}

export function buildOrcaProviderSnapshot(
  id: 'codex' | 'claude',
  label: string,
  provider: OrcaProviderRateLimit | null | undefined,
  errorMessage: string | null,
  options?: BuildOrcaProviderOptions
): ProviderSnapshot {
  const managedAccount = Boolean(options?.managedAccount)
  if (errorMessage) {
    const authExpired = isAuthFailureError(errorMessage)
    return {
      id,
      name: label,
      status: 'error',
      ...(authExpired ? { authExpired: true } : {}),
      planType: null,
      error: authExpired ? formatAuthFailureMessage(id, managedAccount) : errorMessage,
      compactText: `${label} !`,
      shortSummary: authExpired ? `${label} 인증 만료` : `${label} 오류`,
      tone: 'warning',
      meters: []
    }
  }

  const sRem = windowRemaining(provider?.session)
  const wRem = windowRemaining(provider?.weekly)
  const mRem = windowRemaining(provider?.monthly)
  const percents = [sRem, wRem, mRem].filter((v): v is number => v !== null)

  if (!provider || (provider.status !== 'ok' && percents.length === 0)) {
    const rawError = provider?.error ?? null
    if (isAuthFailureError(rawError)) {
      return {
        id,
        name: label,
        status: 'error',
        authExpired: true,
        planType: provider?.planType ?? null,
        error: formatAuthFailureMessage(id, managedAccount),
        compactText: `${label} !`,
        shortSummary: `${label} 인증 만료`,
        tone: 'warning',
        meters: []
      }
    }
    if (provider?.status === 'error') {
      return {
        id,
        name: label,
        status: 'error',
        planType: provider.planType ?? null,
        error: rawError ?? '사용 한도를 불러올 수 없습니다.',
        compactText: `${label} !`,
        shortSummary: `${label} 오류`,
        tone: 'warning',
        meters: []
      }
    }
    return {
      id,
      name: label,
      status: 'unavailable',
      planType: provider?.planType ?? null,
      error: rawError ?? '구독 플랜 미연결',
      compactText: `${label} -`,
      shortSummary: `${label} -`,
      tone: 'neutral',
      meters: []
    }
  }

  const nowMs = (options?.now ?? new Date()).getTime()
  const meters: UsageMeter[] = []
  if (sRem !== null) {
    meters.push({
      label: '5시간 한도',
      remainingPercent: sRem,
      tone: pickMeterTone(sRem),
      resetText:
        provider.session?.resetDescription ??
        formatResetFromEpoch(provider.session?.resetsAt, nowMs)
    })
  }
  if (wRem !== null) {
    meters.push({
      label: '주간 한도',
      remainingPercent: wRem,
      tone: pickMeterTone(wRem),
      resetText:
        provider.weekly?.resetDescription ??
        formatResetFromEpoch(provider.weekly?.resetsAt, nowMs)
    })
  }
  if (mRem !== null) {
    meters.push({
      label: '월간 한도',
      remainingPercent: mRem,
      tone: pickMeterTone(mRem),
      resetText:
        provider.monthly?.resetDescription ??
        formatResetFromEpoch(provider.monthly?.resetsAt, nowMs)
    })
  }

  const parts: string[] = []
  if (sRem !== null) parts.push(`5h ${sRem}%`)
  if (wRem !== null) parts.push(`W ${wRem}%`)
  if (sRem === null && wRem === null && mRem !== null) parts.push(`M ${mRem}%`)

  const shortNums = [sRem, wRem].filter((v): v is number => v !== null).map((v) => `${v}%`)
  const shortSummary =
    shortNums.length > 0
      ? `${label} ${shortNums.join('/')}`
      : mRem !== null
        ? `${label} M ${mRem}%`
        : `${label} -`

  return {
    id,
    name: label,
    status: 'ok',
    planType: provider.planType ?? null,
    error: null,
    compactText: clampText(`${label} ${parts.join(' · ')}`, MAX_TEXT_LENGTH),
    shortSummary,
    tone: pickTone(percents),
    meters
  }
}

export function buildUsageSnapshot(
  codex: ProviderSnapshot,
  claude: ProviderSnapshot,
  agy: ProviderSnapshot,
  now: Date
): UsageSnapshot {
  const updatedClock = formatClock(now)
  const combinedTooltip = clampText(
    `${codex.shortSummary}  |  ${claude.shortSummary}  |  ${agy.shortSummary}  (${updatedClock} · 클릭: 카드 열기)`,
    MAX_TOOLTIP_LENGTH
  )
  const summaryLine = `${codex.compactText} | ${claude.compactText} | ${agy.compactText}`
  return {
    updatedAt: now.getTime(),
    updatedClock,
    codex,
    claude,
    agy,
    combinedTooltip,
    summaryLine
  }
}

export function snapshotToStatusBarUpdates(snapshot: UsageSnapshot): StatusBarItemUpdate[] {
  const providers: ProviderSnapshot[] = [snapshot.codex, snapshot.claude, snapshot.agy]
  return providers.map((p) => ({
    id: p.id,
    text: p.compactText,
    tone: p.tone,
    tooltip: snapshot.combinedTooltip,
    visible: true
  }))
}
