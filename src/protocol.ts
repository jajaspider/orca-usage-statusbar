import type { UsageSnapshot } from './usage'

export {}

declare module 'orca' {
  interface PluginRequests {
    /** Returns the latest cached usage snapshot (fetching if none cached yet). */
    'usage.get': { output: { snapshot: UsageSnapshot } }
    /** Forces a fresh fetch for Codex, Claude, and AGY and returns the snapshot. */
    'usage.refresh': { output: { snapshot: UsageSnapshot } }
  }
  interface PluginPanelEvents {
    /** Broadcast to every open Usage Limits panel whenever quotas refresh. */
    'usage.updated': { snapshot: UsageSnapshot }
  }
}
