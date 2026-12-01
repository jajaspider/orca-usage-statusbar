import type { UsageSnapshot } from './usage'
import type { WebViewInfo } from './web-server'

export {}

declare module 'orca' {
  interface PluginRequests {
    /** Returns the latest cached usage snapshot (fetching if none cached yet) and mobile web view info. */
    'usage.get': { output: { snapshot: UsageSnapshot; webView: WebViewInfo | null } }
    /** Forces a fresh fetch for Codex, Claude, and AGY and returns the snapshot and web view info. */
    'usage.refresh': { output: { snapshot: UsageSnapshot; webView: WebViewInfo | null } }
  }
  interface PluginPanelEvents {
    /** Broadcast to every open Usage Limits panel whenever quotas refresh. */
    'usage.updated': { snapshot: UsageSnapshot; webView: WebViewInfo | null }
  }
}
