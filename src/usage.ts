export type StatusTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export interface StatusBarItemUpdate {
  id: 'codex' | 'claude' | 'agy'
  text: string
  tone: StatusTone
  tooltip: string
  visible: boolean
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
}

export interface OrcaAccountListPayload {
  ok?: boolean
  result?: {
    rateLimits?: {
      codex?: OrcaProviderRateLimit | null
      claude?: OrcaProviderRateLimit | null
    }
  }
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

export function formatClock(now: Date): string {
  const hh = String(now.getHours()).padStart(2, '0')
  const mm = String(now.getMinutes()).padStart(2, '0')
  return `${hh}:${mm}`
}

export function formatResetRemaining(resetTimeIso: string | undefined, nowMs: number): string | null {
  if (!resetTimeIso) return null
  const ms = Date.parse(resetTimeIso)
  if (!Number.isFinite(ms) || ms <= 0) return null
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

function findBucket(group: AgyGroup | undefined, windowName: string): AgyBucket | undefined {
  return group?.buckets?.find((b) => b.window === windowName)
}

function bucketPercent(bucket: AgyBucket | undefined): number | null {
  if (typeof bucket?.remaining_fraction !== 'number' || !Number.isFinite(bucket.remaining_fraction)) {
    return null
  }
  return clampPercent(bucket.remaining_fraction * 100)
}

export function formatAgyUpdate(
  payload: AgyUsagePayload | null,
  errorMessage: string | null,
  now: Date
): StatusBarItemUpdate {
  const clock = formatClock(now)
  if (errorMessage || !payload) {
    const reason = errorMessage || '응답 없음'
    return {
      id: 'agy',
      text: 'AGY !',
      tone: 'warning',
      tooltip: clampText(`AGY 한도 조회 실패: ${reason} (${clock}) · 클릭: 새로고침`, MAX_TOOLTIP_LENGTH),
      visible: true
    }
  }

  const groups = payload.command?.data?.groups ?? []
  const geminiGroup =
    groups.find((g) => /gemini/i.test(g.name ?? '')) ?? groups[0]
  const thirdPartyGroup =
    groups.find((g) => /claude|gpt/i.test(g.name ?? '')) ??
    (groups.length > 1 ? groups[1] : undefined)

  const g5h = bucketPercent(findBucket(geminiGroup, '5h'))
  const gW = bucketPercent(findBucket(geminiGroup, 'weekly'))
  const c5h = bucketPercent(findBucket(thirdPartyGroup, '5h'))
  const cW = bucketPercent(findBucket(thirdPartyGroup, 'weekly'))

  const allPercents = [g5h, gW, c5h, cW].filter((v): v is number => v !== null)
  if (allPercents.length === 0) {
    return {
      id: 'agy',
      text: 'AGY -',
      tone: 'neutral',
      tooltip: clampText(`AGY 한도 데이터 없음 (${clock}) · 클릭: 새로고침`, MAX_TOOLTIP_LENGTH),
      visible: true
    }
  }

  const thirdPartyUsed = (c5h !== null && c5h < 100) || (cW !== null && cW < 100)
  let text: string
  if (thirdPartyUsed && g5h !== null && gW !== null && c5h !== null && cW !== null) {
    text = `AGY G ${g5h}%/${gW}% · C ${c5h}%/${cW}%`
  } else {
    const parts: string[] = []
    if (g5h !== null) parts.push(`5h ${g5h}%`)
    if (gW !== null) parts.push(`W ${gW}%`)
    if (parts.length === 0) {
      if (c5h !== null) parts.push(`5h ${c5h}%`)
      if (cW !== null) parts.push(`W ${cW}%`)
    }
    text = `AGY ${parts.join(' · ')}`
  }

  const nowMs = now.getTime()
  const lines: string[] = [`AGY 남은 한도 (${clock}) · 클릭: 새로고침`]

  if (geminiGroup) {
    const g5hReset = formatResetRemaining(findBucket(geminiGroup, '5h')?.reset_time, nowMs)
    const gWReset = formatResetRemaining(findBucket(geminiGroup, 'weekly')?.reset_time, nowMs)
    const segs: string[] = []
    if (g5h !== null) segs.push(`5h ${g5h}%${g5hReset ? ` (${g5hReset})` : ''}`)
    if (gW !== null) segs.push(`주간 ${gW}%${gWReset ? ` (${gWReset})` : ''}`)
    if (segs.length > 0) lines.push(`Gemini: ${segs.join(' · ')}`)
  }

  if (thirdPartyGroup) {
    const c5hReset = formatResetRemaining(findBucket(thirdPartyGroup, '5h')?.reset_time, nowMs)
    const cWReset = formatResetRemaining(findBucket(thirdPartyGroup, 'weekly')?.reset_time, nowMs)
    const segs: string[] = []
    if (c5h !== null) segs.push(`5h ${c5h}%${c5hReset ? ` (${c5hReset})` : ''}`)
    if (cW !== null) segs.push(`주간 ${cW}%${cWReset ? ` (${cWReset})` : ''}`)
    if (segs.length > 0) lines.push(`Claude/GPT: ${segs.join(' · ')}`)
  }

  return {
    id: 'agy',
    text: clampText(text, MAX_TEXT_LENGTH),
    tone: pickTone(allPercents),
    tooltip: clampText(lines.join('\n'), MAX_TOOLTIP_LENGTH),
    visible: true
  }
}

function windowRemaining(win: OrcaRateLimitWindow | null | undefined): number | null {
  if (typeof win?.usedPercent !== 'number' || !Number.isFinite(win.usedPercent)) {
    return null
  }
  return clampPercent(100 - win.usedPercent)
}

export function formatOrcaProviderUpdate(
  id: 'codex' | 'claude',
  label: string,
  provider: OrcaProviderRateLimit | null | undefined,
  errorMessage: string | null,
  now: Date
): StatusBarItemUpdate {
  const clock = formatClock(now)

  if (errorMessage) {
    return {
      id,
      text: `${label} !`,
      tone: 'warning',
      tooltip: clampText(`${label} 한도 조회 실패: ${errorMessage} (${clock}) · 클릭: 새로고침`, MAX_TOOLTIP_LENGTH),
      visible: true
    }
  }

  const sRem = windowRemaining(provider?.session)
  const wRem = windowRemaining(provider?.weekly)
  const mRem = windowRemaining(provider?.monthly)
  const percents = [sRem, wRem, mRem].filter((v): v is number => v !== null)

  if (!provider || (provider.status !== 'ok' && percents.length === 0)) {
    const detail = provider?.error ? ` (${provider.error})` : ''
    return {
      id,
      text: `${label} -`,
      tone: 'neutral',
      tooltip: clampText(`${label} 남은 한도: 미연결${detail} · ${clock} · 클릭: 새로고침`, MAX_TOOLTIP_LENGTH),
      visible: true
    }
  }

  const parts: string[] = []
  if (sRem !== null) parts.push(`5h ${sRem}%`)
  if (wRem !== null) parts.push(`W ${wRem}%`)
  if (sRem === null && wRem === null && mRem !== null) parts.push(`M ${mRem}%`)

  const planSuffix = provider.planType ? ` [${provider.planType}]` : ''
  const lines: string[] = [`${label} 남은 한도${planSuffix} (${clock}) · 클릭: 새로고침`]
  if (sRem !== null) {
    const reset = provider.session?.resetDescription ? ` (리셋: ${provider.session.resetDescription})` : ''
    lines.push(`5h: ${sRem}%${reset}`)
  }
  if (wRem !== null) {
    const reset = provider.weekly?.resetDescription ? ` (리셋: ${provider.weekly.resetDescription})` : ''
    lines.push(`주간: ${wRem}%${reset}`)
  }
  if (mRem !== null) {
    const reset = provider.monthly?.resetDescription ? ` (리셋: ${provider.monthly.resetDescription})` : ''
    lines.push(`월간: ${mRem}%${reset}`)
  }

  return {
    id,
    text: clampText(`${label} ${parts.join(' · ')}`, MAX_TEXT_LENGTH),
    tone: pickTone(percents),
    tooltip: clampText(lines.join('\n'), MAX_TOOLTIP_LENGTH),
    visible: true
  }
}
