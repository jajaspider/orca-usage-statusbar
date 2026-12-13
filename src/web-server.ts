import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { networkInterfaces } from 'node:os'
import type { UsageSnapshot } from './usage'

export interface WebViewUrl {
  label: string
  url: string
}

export interface WebViewInfo {
  enabled: boolean
  host: string
  port: number
  urls: WebViewUrl[]
  error: string | null
}

export interface UsageWebServerOptions {
  host?: string
  port?: number
  refreshCooldownMs?: number
  getSnapshot: () => Promise<UsageSnapshot>
  refreshSnapshot: () => Promise<UsageSnapshot>
  log?: (message: string) => void
}

export interface UsageWebServerHandle {
  getInfo: () => WebViewInfo
  close: () => Promise<void>
}

export const DEFAULT_WEB_HOST = '0.0.0.0'
export const DEFAULT_WEB_PORT = 47832
const DEFAULT_REFRESH_COOLDOWN_MS = 5_000

function isTailscaleIpv4(ip: string, ifaceName: string): boolean {
  if (/tailscale/i.test(ifaceName)) return true
  const parts = ip.split('.').map(Number)
  return parts.length === 4 && parts[0] === 100 && parts[1] >= 64 && parts[1] <= 127
}

function isPrivateLanIpv4(ip: string): boolean {
  const parts = ip.split('.').map(Number)
  if (parts.length !== 4) return false
  if (parts[0] === 192 && parts[1] === 168) return true
  if (parts[0] === 10) return true
  if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true
  return false
}

export function discoverAccessUrls(host: string, port: number): WebViewUrl[] {
  const urls: WebViewUrl[] = [{ label: 'Local / Orca Port', url: `http://127.0.0.1:${port}` }]
  if (host === '127.0.0.1' || host === 'localhost') {
    return urls
  }

  const seen = new Set<string>(['127.0.0.1'])
  const tailscale: WebViewUrl[] = []
  const lan: WebViewUrl[] = []

  const ifaces = networkInterfaces()
  for (const [name, entries] of Object.entries(ifaces)) {
    for (const entry of entries ?? []) {
      if (entry.family !== 'IPv4' || entry.internal) continue
      const ip = entry.address
      if (seen.has(ip)) continue
      seen.add(ip)

      if (isTailscaleIpv4(ip, name)) {
        tailscale.push({ label: 'Tailscale', url: `http://${ip}:${port}` })
      } else if (isPrivateLanIpv4(ip)) {
        lan.push({ label: 'LAN (Wi-Fi)', url: `http://${ip}:${port}` })
      }
    }
  }

  return [...tailscale, ...lan, ...urls]
}

export function renderMobileDashboardHtml(): string {
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="apple-mobile-web-app-capable" content="yes" />
  <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
  <meta name="theme-color" content="#0d1117" media="(prefers-color-scheme: dark)" />
  <meta name="theme-color" content="#f5f7fb" media="(prefers-color-scheme: light)" />
  <title>Orca Usage Limits</title>
  <style>
    :root {
      color-scheme: dark light;
      --bg: #0d1117;
      --card: #161b22;
      --card-border: rgba(240, 246, 252, 0.1);
      --text: #e6edf3;
      --muted: #8b949e;
      --track: rgba(240, 246, 252, 0.08);
      --btn-bg: #21262d;
      --btn-border: rgba(240, 246, 252, 0.14);
      --btn-active: #30363d;
      --success: #3fb950;
      --accent: #58a6ff;
      --warning: #d29922;
      --danger: #f85149;
      --neutral: #8b949e;
      --shadow: 0 8px 24px rgba(0, 0, 0, 0.28);
    }
    @media (prefers-color-scheme: light) {
      :root {
        --bg: #f5f7fb;
        --card: #ffffff;
        --card-border: rgba(15, 23, 42, 0.09);
        --text: #0f172a;
        --muted: #64748b;
        --track: rgba(15, 23, 42, 0.08);
        --btn-bg: #ffffff;
        --btn-border: rgba(15, 23, 42, 0.14);
        --btn-active: #eef2f7;
        --success: #16a34a;
        --accent: #2563eb;
        --warning: #d97706;
        --danger: #dc2626;
        --neutral: #64748b;
        --shadow: 0 6px 18px rgba(15, 23, 42, 0.06);
      }
    }
    * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", sans-serif;
      background: var(--bg);
      color: var(--text);
      padding: max(16px, env(safe-area-inset-top)) 14px max(24px, env(safe-area-inset-bottom));
      min-height: 100dvh;
    }
    .wrap {
      max-width: 520px;
      margin: 0 auto;
      display: flex;
      flex-direction: column;
      gap: 14px;
    }
    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      padding: 2px 2px 4px;
    }
    .title {
      font-size: 20px;
      font-weight: 700;
      letter-spacing: -0.02em;
      margin: 0;
    }
    .subtitle {
      font-size: 12px;
      color: var(--muted);
      margin-top: 3px;
    }
    .refresh-btn {
      appearance: none;
      border: 1px solid var(--btn-border);
      background: var(--btn-bg);
      color: var(--text);
      font-size: 13px;
      font-weight: 600;
      padding: 8px 13px;
      border-radius: 10px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-shrink: 0;
      transition: transform 0.08s ease, background 0.15s ease, opacity 0.15s ease;
    }
    .refresh-btn:active { transform: scale(0.97); background: var(--btn-active); }
    .refresh-btn:disabled { opacity: 0.6; cursor: default; }
    .cards {
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--card-border);
      border-radius: 16px;
      padding: 16px;
      box-shadow: var(--shadow);
      display: flex;
      flex-direction: column;
      gap: 12px;
    }
    .card-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
    }
    .card-name {
      font-size: 16px;
      font-weight: 700;
      letter-spacing: -0.01em;
    }
    .pill {
      font-size: 11px;
      font-weight: 700;
      padding: 3px 9px;
      border-radius: 999px;
      background: var(--track);
      color: var(--muted);
    }
    .pill.success { background: color-mix(in srgb, var(--success) 16%, transparent); color: var(--success); }
    .pill.accent { background: color-mix(in srgb, var(--accent) 16%, transparent); color: var(--accent); }
    .pill.warning { background: color-mix(in srgb, var(--warning) 18%, transparent); color: var(--warning); }
    .pill.danger { background: color-mix(in srgb, var(--danger) 18%, transparent); color: var(--danger); }
    .group {
      display: flex;
      flex-direction: column;
      gap: 10px;
    }
    .group + .group {
      padding-top: 10px;
      border-top: 1px solid var(--card-border);
    }
    .group-title {
      font-size: 12px;
      font-weight: 600;
      color: var(--muted);
    }
    .meter {
      display: flex;
      flex-direction: column;
      gap: 6px;
    }
    .meter-row {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 8px;
    }
    .meter-label {
      font-size: 13px;
      font-weight: 500;
    }
    .meter-meta {
      display: inline-flex;
      align-items: baseline;
      gap: 8px;
      font-variant-numeric: tabular-nums;
    }
    .meter-reset {
      font-size: 11px;
      color: var(--muted);
    }
    .meter-pct {
      font-size: 14px;
      font-weight: 700;
    }
    .meter-pct.success { color: var(--success); }
    .meter-pct.accent { color: var(--accent); }
    .meter-pct.warning { color: var(--warning); }
    .meter-pct.danger { color: var(--danger); }
    .bar {
      width: 100%;
      height: 8px;
      border-radius: 999px;
      background: var(--track);
      overflow: hidden;
    }
    .bar-fill {
      height: 100%;
      border-radius: 999px;
      transition: width 0.35s ease;
    }
    .bar-fill.success { background: var(--success); }
    .bar-fill.accent { background: var(--accent); }
    .bar-fill.warning { background: var(--warning); }
    .bar-fill.danger { background: var(--danger); }
    .bar-fill.neutral { background: var(--neutral); }
    .notice {
      font-size: 12px;
      color: var(--muted);
      background: var(--track);
      border-radius: 10px;
      padding: 10px 12px;
      line-height: 1.45;
    }
    .notice.error {
      color: var(--warning);
      background: color-mix(in srgb, var(--warning) 14%, transparent);
    }
    .foot {
      text-align: center;
      font-size: 11px;
      color: var(--muted);
      padding-top: 2px;
    }
  </style>
</head>
<body>
  <main class="wrap">
    <header class="topbar">
      <div>
        <h1 class="title">Usage Limits</h1>
        <div class="subtitle" id="updated">한도 불러오는 중…</div>
      </div>
      <button class="refresh-btn" id="refreshBtn" type="button">↻ 새로고침</button>
    </header>
    <section class="cards" id="cards">
      <div class="card"><div class="notice">Codex · Claude · AGY 한도를 불러오는 중…</div></div>
    </section>
    <footer class="foot">남은 한도(%) 기준 · 30초마다 자동 동기화</footer>
  </main>

  <script>
    const cardsEl = document.getElementById('cards');
    const updatedEl = document.getElementById('updated');
    const refreshBtn = document.getElementById('refreshBtn');

    function esc(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    function toneClass(tone) {
      return ['success', 'accent', 'warning', 'danger', 'neutral'].includes(tone) ? tone : 'neutral';
    }

    function renderMeter(m) {
      const pct = Math.max(0, Math.min(100, Math.round(Number(m.remainingPercent) || 0)));
      const t = toneClass(m.tone);
      const resetHtml = m.resetText ? '<span class="meter-reset">리셋 ' + esc(m.resetText) + '</span>' : '';
      return (
        '<div class="meter">' +
          '<div class="meter-row">' +
            '<span class="meter-label">' + esc(m.label) + '</span>' +
            '<span class="meter-meta">' + resetHtml + '<span class="meter-pct ' + t + '">' + pct + '%</span></span>' +
          '</div>' +
          '<div class="bar"><div class="bar-fill ' + t + '" style="width:' + pct + '%"></div></div>' +
        '</div>'
      );
    }

    function renderProvider(p) {
      let badgeLabel = '미연결';
      let badgeTone = 'neutral';
      if (p.status === 'ok') {
        badgeLabel = p.planType ? String(p.planType).toUpperCase() : '연결됨';
        badgeTone = p.tone === 'neutral' ? 'success' : toneClass(p.tone);
      } else if (p.status === 'error') {
        badgeLabel = p.authExpired ? '인증 만료' : '조회 오류';
        badgeTone = 'warning';
      }

      let body = '';
      if (p.status !== 'ok') {
        body = '<div class="notice ' + (p.status === 'error' ? 'error' : '') + '">' +
          esc(p.error || '사용 한도를 불러올 수 없습니다.') + '</div>';
      } else if (Array.isArray(p.groups) && p.groups.length > 0) {
        body = p.groups.map(function (g) {
          return '<div class="group">' +
            '<div class="group-title">' + esc(g.name) + '</div>' +
            (g.meters || []).map(renderMeter).join('') +
          '</div>';
        }).join('');
      } else {
        body = '<div class="group">' + (p.meters || []).map(renderMeter).join('') + '</div>';
      }

      return (
        '<article class="card">' +
          '<div class="card-head">' +
            '<div class="card-name">' + esc(p.name) + '</div>' +
            '<span class="pill ' + badgeTone + '">' + esc(badgeLabel) + '</span>' +
          '</div>' +
          body +
        '</article>'
      );
    }

    function renderSnapshot(snapshot) {
      updatedEl.textContent = '마지막 갱신 ' + esc(snapshot.updatedClock) + ' · Orca 실시간 연동';
      cardsEl.innerHTML = [snapshot.agy, snapshot.codex, snapshot.claude].map(renderProvider).join('');
    }

    async function loadUsage(forceRefresh) {
      refreshBtn.disabled = true;
      if (forceRefresh) refreshBtn.textContent = '갱신 중…';
      try {
        const res = await fetch(forceRefresh ? '/api/refresh' : '/api/usage', {
          method: forceRefresh ? 'POST' : 'GET',
          cache: 'no-store'
        });
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        renderSnapshot(data);
      } catch (err) {
        updatedEl.textContent = '연결 오류: ' + (err && err.message ? err.message : String(err));
      } finally {
        refreshBtn.disabled = false;
        refreshBtn.textContent = '↻ 새로고침';
      }
    }

    refreshBtn.addEventListener('click', function () { loadUsage(true); });
    loadUsage(false);
    setInterval(function () {
      if (document.visibilityState === 'visible') loadUsage(false);
    }, 30000);
  </script>
</body>
</html>`
}

function sendJson(res: ServerResponse, statusCode: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  })
  res.end(payload)
}

function sendHtml(res: ServerResponse, statusCode: number, html: string): void {
  res.writeHead(statusCode, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff'
  })
  res.end(html)
}

function listenOnce(server: Server, host: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      server.off('listening', onListening)
      reject(err)
    }
    const onListening = () => {
      server.off('error', onError)
      const addr = server.address()
      const boundPort = typeof addr === 'object' && addr ? addr.port : port
      resolve(boundPort)
    }
    server.once('error', onError)
    server.once('listening', onListening)
    server.listen(port, host)
  })
}

export async function startUsageWebServer(
  options: UsageWebServerOptions
): Promise<UsageWebServerHandle> {
  const host = options.host ?? process.env.ORCA_USAGE_WEB_HOST ?? DEFAULT_WEB_HOST
  const requestedPort =
    options.port ??
    (process.env.ORCA_USAGE_WEB_PORT ? Number(process.env.ORCA_USAGE_WEB_PORT) : DEFAULT_WEB_PORT)
  const cooldownMs = options.refreshCooldownMs ?? DEFAULT_REFRESH_COOLDOWN_MS
  const html = renderMobileDashboardHtml()

  let lastManualRefreshAt = 0

  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      try {
        const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
        const method = (req.method ?? 'GET').toUpperCase()

        if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
          sendHtml(res, 200, html)
          return
        }

        if (method === 'GET' && pathname === '/api/usage') {
          const snapshot = await options.getSnapshot()
          sendJson(res, 200, snapshot)
          return
        }

        if (method === 'POST' && pathname === '/api/refresh') {
          const now = Date.now()
          const snapshot =
            now - lastManualRefreshAt < cooldownMs
              ? await options.getSnapshot()
              : ((lastManualRefreshAt = now), await options.refreshSnapshot())
          sendJson(res, 200, snapshot)
          return
        }

        if (method === 'GET' && pathname === '/health') {
          sendJson(res, 200, { ok: true })
          return
        }

        sendJson(res, 404, { error: 'Not Found' })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        options.log?.(`web-server request error: ${msg}`)
        sendJson(res, 500, { error: msg })
      }
    })()
  })

  const candidatePorts =
    requestedPort === 0 ? [0] : [requestedPort, requestedPort + 1, requestedPort + 2, 0]

  let boundPort = 0
  let startError: string | null = null

  for (const port of candidatePorts) {
    try {
      boundPort = await listenOnce(server, host, port)
      startError = null
      break
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code
      startError = err instanceof Error ? err.message : String(err)
      if (code !== 'EADDRINUSE') break
    }
  }

  const info: WebViewInfo = startError
    ? {
        enabled: false,
        host,
        port: 0,
        urls: [],
        error: startError
      }
    : {
        enabled: true,
        host,
        port: boundPort,
        urls: discoverAccessUrls(host, boundPort),
        error: null
      }

  if (info.enabled) {
    options.log?.(`mobile web view listening on ${host}:${boundPort}`)
  } else {
    options.log?.(`mobile web view failed to start: ${info.error}`)
  }

  return {
    getInfo: () => info,
    close: () =>
      new Promise<void>((resolve) => {
        if (!server.listening) {
          resolve()
          return
        }
        server.close(() => resolve())
      })
  }
}
