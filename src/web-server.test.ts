import { assert, test } from 'orca/testing'
import { buildAgySnapshot, buildOrcaProviderSnapshot, buildUsageSnapshot } from './usage'
import { startUsageWebServer } from './web-server'

function makeSnapshot(pct: number) {
  const now = new Date('2026-12-01T16:20:00Z')
  const codex = buildOrcaProviderSnapshot(
    'codex',
    'Codex',
    {
      status: 'ok',
      planType: 'team',
      session: { usedPercent: 100 - pct, resetDescription: '(수) 오전 3:44' },
      weekly: { usedPercent: 25, resetDescription: '(월) 오후 2:13' }
    },
    null
  )
  const claude = buildOrcaProviderSnapshot(
    'claude',
    'Claude',
    { status: 'unavailable', error: 'No subscription plan' },
    null
  )
  const agy = buildAgySnapshot(
    {
      command: {
        data: {
          groups: [
            {
              name: 'Gemini Models',
              buckets: [
                { window: '5h', remaining_fraction: pct / 100 },
                { window: 'weekly', remaining_fraction: 0.9 }
              ]
            }
          ]
        }
      }
    },
    null,
    now
  )
  return buildUsageSnapshot(codex, claude, agy, now)
}

test('serves mobile card HTML, usage JSON, and manual refresh with cooldown', async () => {
  let current = makeSnapshot(65)
  let refreshCount = 0

  const handle = await startUsageWebServer({
    host: '127.0.0.1',
    port: 0,
    refreshCooldownMs: 60_000,
    getSnapshot: async () => current,
    refreshSnapshot: async () => {
      refreshCount += 1
      current = makeSnapshot(80)
      return current
    }
  })

  try {
    const info = handle.getInfo()
    assert.equal(info.enabled, true)
    assert.ok(info.port > 0)
    const base = `http://127.0.0.1:${info.port}`

    const htmlRes = await fetch(`${base}/`)
    assert.equal(htmlRes.status, 200)
    const html = await htmlRes.text()
    assert.ok(html.includes('Usage Limits'))
    assert.ok(html.includes('/api/usage'))

    const apiRes = await fetch(`${base}/api/usage`)
    assert.equal(apiRes.status, 200)
    const data = (await apiRes.json()) as { codex: { compactText: string } }
    assert.equal(data.codex.compactText, 'Codex 5h 65% · W 75%')

    const refreshRes1 = await fetch(`${base}/api/refresh`, { method: 'POST' })
    assert.equal(refreshRes1.status, 200)
    const refreshed = (await refreshRes1.json()) as { codex: { compactText: string } }
    assert.equal(refreshed.codex.compactText, 'Codex 5h 80% · W 75%')
    assert.equal(refreshCount, 1)

    // Second refresh inside cooldown returns cached snapshot without re-running CLI.
    const refreshRes2 = await fetch(`${base}/api/refresh`, { method: 'POST' })
    assert.equal(refreshRes2.status, 200)
    assert.equal(refreshCount, 1)
  } finally {
    await handle.close()
  }
})
