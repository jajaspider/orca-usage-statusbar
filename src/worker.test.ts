import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { formatAgyUpdate, formatOrcaProviderUpdate } from './usage'
import { createActivator, deactivate } from './worker'

test('formats AGY remaining quotas for Gemini and Claude/GPT', () => {
  const now = new Date('2026-12-01T14:20:00Z')
  const item = formatAgyUpdate(
    {
      status: 'SUCCESS',
      command: {
        name: 'usage',
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [
                { window: 'weekly', remaining_fraction: 0.925, reset_time: '2026-12-08T09:38:43Z' },
                { window: '5h', remaining_fraction: 0.762, reset_time: '2026-12-01T14:38:43Z' }
              ]
            },
            {
              name: 'Claude and GPT models',
              buckets: [
                { window: 'weekly', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' },
                { window: '5h', remaining_fraction: 1, reset_time: '1970-01-01T00:00:00Z' }
              ]
            }
          ]
        }
      }
    },
    null,
    now
  )

  assert.equal(item.id, 'agy')
  assert.equal(item.text, 'AGY 5h 76% · W 93%')
  assert.equal(item.tone, 'neutral')
  assert.equal(item.visible, true)
  assert.ok(item.tooltip.includes('Gemini: 5h 76%'))
  assert.ok(item.tooltip.includes('Claude/GPT: 5h 100%'))
})

test('shows warning and danger tones when remaining quota is low', () => {
  const now = new Date('2026-12-01T14:20:00Z')
  const warn = formatOrcaProviderUpdate(
    'codex',
    'Codex',
    {
      status: 'ok',
      planType: 'team',
      session: { usedPercent: 80, resetDescription: '(수) 오전 3:44' },
      weekly: { usedPercent: 27, resetDescription: '(월) 오후 2:13' }
    },
    null,
    now
  )
  assert.equal(warn.text, 'Codex 5h 20% · W 73%')
  assert.equal(warn.tone, 'warning')

  const danger = formatOrcaProviderUpdate(
    'claude',
    'Claude',
    {
      status: 'ok',
      session: { usedPercent: 95 },
      weekly: { usedPercent: 40 }
    },
    null,
    now
  )
  assert.equal(danger.text, 'Claude 5h 5% · W 60%')
  assert.equal(danger.tone, 'danger')
})

test('worker updates codex, claude, and agy status bar items on refresh command', async () => {
  const host = mockHost({
    results: {
      'statusBar.update': { ok: true }
    }
  })

  const activate = createActivator({
    pollIntervalMs: 0,
    now: () => new Date('2026-12-01T14:20:00Z'),
    fetchAgy: async () => ({
      command: {
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [
                { window: '5h', remaining_fraction: 0.76 },
                { window: 'weekly', remaining_fraction: 0.93 }
              ]
            }
          ]
        }
      }
    }),
    fetchOrcaAccounts: async () => ({
      ok: true,
      result: {
        rateLimits: {
          codex: {
            status: 'ok',
            planType: 'team',
            session: { usedPercent: 33, resetDescription: '(수) 오전 3:44' },
            weekly: { usedPercent: 27, resetDescription: '(월) 오후 2:13' }
          },
          claude: {
            status: 'unavailable',
            error: 'No subscription plan — API key billing'
          }
        }
      }
    })
  })

  const worker = await mountWorker({ default: activate, deactivate }, { host })
  const summary = await worker.command('usage.refresh')

  assert.equal(summary, 'Codex 5h 67% · W 73% | Claude - | AGY 5h 76% · W 93%')
  const updates = host.callsOf('statusBar.update') as Record<string, unknown>[]
  const latestById = new Map<string, Record<string, unknown>>()
  for (const u of updates) {
    latestById.set(String(u.id), u)
  }
  assert.equal(latestById.get('codex')?.text, 'Codex 5h 67% · W 73%')
  assert.equal(latestById.get('claude')?.text, 'Claude -')
  assert.equal(latestById.get('agy')?.text, 'AGY 5h 76% · W 93%')
  assert.deepEqual(host.refusals, [])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})
