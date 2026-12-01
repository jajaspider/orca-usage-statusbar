import { assert, mockHost, mountWorker, test } from 'orca/testing'
import { buildAgySnapshot, buildOrcaProviderSnapshot, buildUsageSnapshot } from './usage'
import { createActivator, deactivate } from './worker'

test('builds unified snapshot with AGY groups and combined tooltip', () => {
  const now = new Date('2026-12-01T14:20:00Z')
  const agy = buildAgySnapshot(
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

  const codex = buildOrcaProviderSnapshot(
    'codex',
    'Codex',
    {
      status: 'ok',
      planType: 'team',
      session: { usedPercent: 33, resetDescription: '(수) 오전 3:44' },
      weekly: { usedPercent: 27, resetDescription: '(월) 오후 2:13' }
    },
    null
  )

  const claude = buildOrcaProviderSnapshot(
    'claude',
    'Claude',
    {
      status: 'unavailable',
      error: 'No subscription plan'
    },
    null
  )

  const snapshot = buildUsageSnapshot(codex, claude, agy, now)

  assert.equal(agy.compactText, 'AGY 5h 76% · W 93%')
  assert.equal(agy.groups?.length, 2)
  assert.equal(codex.compactText, 'Codex 5h 67% · W 73%')
  assert.equal(claude.compactText, 'Claude -')
  assert.ok(snapshot.combinedTooltip.includes('Codex 67%/73%'))
  assert.ok(snapshot.combinedTooltip.includes('Claude -'))
  assert.ok(snapshot.combinedTooltip.includes('AGY G 76%/93%'))
})

test('shows warning and danger tones when remaining quota is low', () => {
  const warn = buildOrcaProviderSnapshot(
    'codex',
    'Codex',
    {
      status: 'ok',
      session: { usedPercent: 80 },
      weekly: { usedPercent: 27 }
    },
    null
  )
  assert.equal(warn.compactText, 'Codex 5h 20% · W 73%')
  assert.equal(warn.tone, 'warning')

  const danger = buildOrcaProviderSnapshot(
    'claude',
    'Claude',
    {
      status: 'ok',
      session: { usedPercent: 95 },
      weekly: { usedPercent: 40 }
    },
    null
  )
  assert.equal(danger.compactText, 'Claude 5h 5% · W 60%')
  assert.equal(danger.tone, 'danger')
})

test('worker broadcasts unified tooltip to all 3 items, handles panel requests, and opens panel on click', async () => {
  let openedCount = 0
  const host = mockHost({
    results: {
      'statusBar.update': { ok: true }
    }
  })

  const activate = createActivator({
    pollIntervalMs: 0,
    enableWebServer: false,
    now: () => new Date('2026-12-01T14:20:00Z'),
    openPanel: async () => {
      openedCount += 1
    },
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
  const summary = await worker.command('usage.openPanel')

  assert.equal(openedCount, 1)
  assert.equal(summary, 'Codex 5h 67% · W 73% | Claude - | AGY 5h 76% · W 93%')

  const updates = host.callsOf('statusBar.update') as Record<string, unknown>[]
  const latestById = new Map<string, Record<string, unknown>>()
  for (const u of updates) {
    latestById.set(String(u.id), u)
  }

  const codexTip = String(latestById.get('codex')?.tooltip ?? '')
  const claudeTip = String(latestById.get('claude')?.tooltip ?? '')
  const agyTip = String(latestById.get('agy')?.tooltip ?? '')
  assert.equal(codexTip, claudeTip)
  assert.equal(claudeTip, agyTip)
  assert.ok(agyTip.includes('Codex 67%/73%'))
  assert.ok(agyTip.includes('AGY G 76%/93%'))

  const got = (await worker.request('usage.get')) as { snapshot: { summaryLine: string } }
  assert.equal(got.snapshot.summaryLine, 'Codex 5h 67% · W 73% | Claude - | AGY 5h 76% · W 93%')
  assert.ok(worker.posts.some((p) => p.event === 'usage.updated'))
  assert.deepEqual(host.refusals, [])
  assert.deepEqual(worker.refusals, [])
  await worker.deactivate()
})
