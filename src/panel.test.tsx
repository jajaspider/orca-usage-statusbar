import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'
import { buildAgySnapshot, buildOrcaProviderSnapshot, buildUsageSnapshot } from './usage'

function makeSampleSnapshot() {
  const now = new Date('2026-12-01T14:20:00Z')
  const agy = buildAgySnapshot(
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
  )
  const codex = buildOrcaProviderSnapshot(
    'codex',
    'Codex',
    {
      status: 'ok',
      planType: 'team',
      session: { usedPercent: 49, resetDescription: '(수) 오전 3:44' },
      weekly: { usedPercent: 29, resetDescription: '(월) 오후 2:13' }
    },
    null
  )
  const claude = buildOrcaProviderSnapshot(
    'claude',
    'Claude',
    {
      status: 'unavailable',
      error: 'No subscription plan — API key billing'
    },
    null
  )
  return buildUsageSnapshot(codex, claude, agy, now)
}

test('renders AGY, Codex, and Claude cards with progress meters and refresh button', async () => {
  const initial = makeSampleSnapshot()
  let refreshCalls = 0
  const sampleWebView = {
    enabled: true,
    host: '0.0.0.0',
    port: 47832,
    urls: [{ label: 'Local / Orca Port', url: 'http://127.0.0.1:47832' }],
    error: null
  }
  const host = mockHost({
    requests: {
      'usage.get': { snapshot: initial, webView: sampleWebView },
      'usage.refresh': () => {
        refreshCalls += 1
        return { snapshot: initial, webView: sampleWebView }
      }
    }
  })

  const view = await mount(panel, { host })

  assert.ok(view.find({ text: /Antigravity \(AGY\)/ }))
  assert.ok(view.find({ text: /Codex/ }))
  assert.ok(view.find({ text: /Claude/ }))
  assert.ok(view.find({ text: /69%/ }))
  assert.ok(view.find({ text: /51%/ }))
  assert.ok(view.find({ text: /모바일 웹 카드 뷰/ }))

  await view.press({ text: '새로고침' })
  assert.equal(refreshCalls, 1)
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('renders auth expired badge and guidance when Codex returns 401 Unauthorized', async () => {
  const now = new Date('2026-12-13T15:00:00Z')
  const snapshot = buildUsageSnapshot(
    buildOrcaProviderSnapshot(
      'codex',
      'Codex',
      {
        status: 'error',
        error: 'GET https://chatgpt.com/backend-api/wham/usage failed: 401 Unauthorized'
      },
      null,
      { managedAccount: false, now }
    ),
    buildOrcaProviderSnapshot(
      'claude',
      'Claude',
      { status: 'unavailable', error: 'No subscription plan' },
      null
    ),
    buildAgySnapshot(
      {
        command: {
          data: {
            groups: [{ name: 'Gemini Models', buckets: [{ window: '5h', remaining_fraction: 0.9 }] }]
          }
        }
      },
      null,
      now
    ),
    now
  )

  const host = mockHost({
    requests: {
      'usage.get': { snapshot, webView: null },
      'usage.refresh': { snapshot, webView: null }
    }
  })

  const view = await mount(panel, { host })
  assert.ok(view.find({ text: /인증 만료/ }))
  assert.ok(view.find({ text: /codex logout && codex login/ }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})
