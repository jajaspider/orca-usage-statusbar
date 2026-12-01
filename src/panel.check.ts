import { buildAgySnapshot, buildOrcaProviderSnapshot, buildUsageSnapshot } from './usage'

const now = new Date('2026-12-01T14:20:00Z')
const snapshot = buildUsageSnapshot(
  buildOrcaProviderSnapshot(
    'codex',
    'Codex',
    {
      status: 'ok',
      planType: 'team',
      session: { usedPercent: 49, resetDescription: '(수) 오전 3:44' },
      weekly: { usedPercent: 29, resetDescription: '(월) 오후 2:13' }
    },
    null
  ),
  buildOrcaProviderSnapshot(
    'claude',
    'Claude',
    {
      status: 'unavailable',
      error: 'No subscription plan — API key billing'
    },
    null
  ),
  buildAgySnapshot(
    {
      command: {
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [
                { window: '5h', remaining_fraction: 0.69, reset_time: '2026-12-01T14:39:00Z' },
                { window: 'weekly', remaining_fraction: 0.91, reset_time: '2026-12-08T09:38:00Z' }
              ]
            },
            {
              name: 'Claude and GPT models',
              buckets: [
                { window: '5h', remaining_fraction: 1 },
                { window: 'weekly', remaining_fraction: 1 }
              ]
            }
          ]
        }
      }
    },
    null,
    now
  ),
  now
)

const webView = {
  enabled: true,
  host: '0.0.0.0',
  port: 47832,
  urls: [{ label: 'Local / Orca Port', url: 'http://127.0.0.1:47832' }],
  error: null
}

export default [
  {
    name: 'default',
    requests: {
      'usage.get': { snapshot, webView },
      'usage.refresh': { snapshot, webView }
    }
  }
]
