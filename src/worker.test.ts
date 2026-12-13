import { assert, mockHost, mountWorker, test } from 'orca/testing'
import {
  buildAgySnapshot,
  buildOrcaProviderSnapshot,
  buildUsageSnapshot,
  codexAppServerToRateLimit,
  isAuthFailureError
} from './usage'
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

test('recovers Codex usage via codex app-server fallback when Orca returns 401 Unauthorized', async () => {
  const now = new Date('2026-12-13T15:00:00Z')
  let fallbackCalls = 0
  const host = mockHost({
    results: {
      'statusBar.update': { ok: true }
    }
  })

  const activate = createActivator({
    pollIntervalMs: 0,
    enableWebServer: false,
    now: () => now,
    openPanel: async () => {},
    fetchAgy: async () => ({
      command: {
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [
                { window: '5h', remaining_fraction: 0.8 },
                { window: 'weekly', remaining_fraction: 0.9 }
              ]
            }
          ]
        }
      }
    }),
    fetchOrcaAccounts: async () => ({
      ok: true,
      result: {
        codex: { activeAccountId: null },
        rateLimits: {
          codex: {
            status: 'error',
            error: 'GET https://chatgpt.com/backend-api/wham/usage failed: 401 Unauthorized'
          },
          claude: {
            status: 'unavailable',
            error: 'No subscription plan — API key billing'
          }
        }
      }
    }),
    fetchCodexFallback: async () => {
      fallbackCalls += 1
      return {
        rateLimits: {
          limitId: 'codex',
          planType: 'team',
          primary: {
            usedPercent: 30,
            windowDurationMins: 300,
            resetsAt: Math.floor(now.getTime() / 1000) + 3600
          },
          secondary: {
            usedPercent: 10,
            windowDurationMins: 10080,
            resetsAt: Math.floor(now.getTime() / 1000) + 86400 * 3
          }
        }
      }
    }
  })

  const worker = await mountWorker({ default: activate, deactivate }, { host })
  const got = (await worker.request('usage.refresh')) as {
    snapshot: {
      codex: {
        status: string
        compactText: string
        planType: string | null
        meters: { label: string; remainingPercent: number; resetText: string | null }[]
      }
    }
  }

  assert.ok(fallbackCalls >= 1)
  assert.equal(got.snapshot.codex.status, 'ok')
  assert.equal(got.snapshot.codex.compactText, 'Codex 5h 70% · W 90%')
  assert.equal(got.snapshot.codex.planType, 'team')
  assert.equal(got.snapshot.codex.meters[0]?.resetText, '1시간 후')
  assert.equal(got.snapshot.codex.meters[1]?.resetText, '3일 후')
  await worker.deactivate()
})

test('surfaces actionable 401 auth-expired error when both Orca and codex fallback fail', async () => {
  const host = mockHost({
    results: {
      'statusBar.update': { ok: true }
    }
  })

  const activate = createActivator({
    pollIntervalMs: 0,
    enableWebServer: false,
    now: () => new Date('2026-12-13T15:00:00Z'),
    openPanel: async () => {},
    fetchAgy: async () => ({
      command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ window: '5h', remaining_fraction: 0.9 }] }] } }
    }),
    fetchOrcaAccounts: async () => ({
      ok: true,
      result: {
        codex: { activeAccountId: null },
        rateLimits: {
          codex: {
            status: 'unavailable',
            error: 'GET https://chatgpt.com/backend-api/wham/usage failed: 401 Unauthorized'
          },
          claude: {
            status: 'unavailable',
            error: 'No subscription plan — API key billing'
          }
        }
      }
    }),
    fetchCodexFallback: async () => {
      throw new Error('GET https://chatgpt.com/backend-api/wham/usage failed: 401 Unauthorized')
    }
  })

  const worker = await mountWorker({ default: activate, deactivate }, { host })
  const got = (await worker.request('usage.refresh')) as {
    snapshot: {
      codex: {
        status: string
        authExpired?: boolean
        tone: string
        compactText: string
        shortSummary: string
        error: string | null
      }
      claude: {
        status: string
        authExpired?: boolean
      }
    }
  }

  assert.equal(got.snapshot.codex.status, 'error')
  assert.equal(got.snapshot.codex.authExpired, true)
  assert.equal(got.snapshot.codex.tone, 'warning')
  assert.equal(got.snapshot.codex.compactText, 'Codex !')
  assert.equal(got.snapshot.codex.shortSummary, 'Codex 인증 만료')
  assert.ok(got.snapshot.codex.error?.includes('codex logout && codex login'))
  assert.equal(got.snapshot.claude.status, 'unavailable')
  assert.equal(got.snapshot.claude.authExpired, undefined)
  await worker.deactivate()
})

test('does not fall back to system codex when an Orca managed Codex account returns 401', async () => {
  let fallbackCalls = 0
  const host = mockHost({
    results: {
      'statusBar.update': { ok: true }
    }
  })

  const activate = createActivator({
    pollIntervalMs: 0,
    enableWebServer: false,
    now: () => new Date('2026-12-13T15:00:00Z'),
    openPanel: async () => {},
    fetchAgy: async () => ({
      command: { data: { groups: [{ name: 'Gemini Models', buckets: [{ window: '5h', remaining_fraction: 0.9 }] }] } }
    }),
    fetchOrcaAccounts: async () => ({
      ok: true,
      result: {
        codex: { activeAccountId: 'managed-acct-1' },
        rateLimits: {
          codex: {
            status: 'error',
            error: 'GET https://chatgpt.com/backend-api/wham/usage failed: 401 Unauthorized'
          },
          claude: { status: 'unavailable', error: 'No subscription plan' }
        }
      }
    }),
    fetchCodexFallback: async () => {
      fallbackCalls += 1
      return null
    }
  })

  const worker = await mountWorker({ default: activate, deactivate }, { host })
  const got = (await worker.request('usage.refresh')) as {
    snapshot: {
      codex: { status: string; authExpired?: boolean; error: string | null }
    }
  }

  assert.equal(fallbackCalls, 0)
  assert.equal(got.snapshot.codex.status, 'error')
  assert.equal(got.snapshot.codex.authExpired, true)
  assert.ok(got.snapshot.codex.error?.includes('Orca 설정'))
  await worker.deactivate()
})

test('classifies auth failures and maps codex app-server payloads accurately', () => {
  assert.equal(
    isAuthFailureError('GET https://chatgpt.com/backend-api/wham/usage failed: 401 Unauthorized'),
    true
  )
  assert.equal(isAuthFailureError('refresh_token_invalidated'), true)
  assert.equal(isAuthFailureError('No subscription plan — API key billing'), false)

  const now = new Date('2026-12-13T15:00:00Z')
  const mapped = codexAppServerToRateLimit(
    {
      rateLimitsByLimitId: {
        codex: {
          planType: 'plus',
          primary: { usedPercent: 45, windowDurationMins: 300, resetsAt: 1797177600 }
        }
      }
    },
    now
  )
  assert.equal(mapped?.status, 'ok')
  assert.equal(mapped?.planType, 'plus')
  assert.equal(mapped?.session?.usedPercent, 45)
})
