import { test } from 'node:test'
import assert from 'node:assert'
import { createApp } from '../index.js'

const plan = {
  appName: 'Counter', summary: 's', features: ['count'],
  files: ['index.html', 'style.css', 'script.js'],
  acceptanceCriteria: ['count increases'], functionalTests: [],
}
const goodFiles = [
  { name: 'index.html', content: '<!doctype html><html><head><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="style.css"></head><body><p id="count">0</p><script src="script.js"></script></body></html>' },
  { name: 'style.css', content: 'body{margin:0}' },
  { name: 'script.js', content: 'document.getElementById("count").textContent="1"' },
]

test('SSE streams real event sequence and metrics', async () => {
  let metrics = null
  const app = createApp({
    ai: {}, fixerEnabled: true,
    requireAuth: (req, res, next) => { req.user = { id: 'owner-1' }; next() },
    runPlanner: async () => ({ agent: 'Planner', status: 'completed', durationMs: 5, plan }),
    runCoder: async () => ({ agent: 'Coder', status: 'completed', durationMs: 7, files: goodFiles, notes: 'ok' }),
    runFixer: async () => ({ agent: 'Fixer', status: 'completed', durationMs: 1, files: goodFiles, notes: 'ok' }),
    insertMetrics: async (req, m) => { metrics = m },
  })
  const srv = app.listen(0)
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/generate/stream`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requirement: 'make a counter app' }),
    })
    const text = await res.text()
    for (const type of ['generation-started', 'planner-started', 'planner-completed',
      'coder-started', 'coder-completed', 'tester-started', 'tester-completed',
      'fixer-skipped', 'generation-completed']) {
      assert.ok(text.includes(`event: ${type}`), `missing ${type}`)
    }
    assert.equal(metrics.outcome, 'completed')
    assert.equal(metrics.static_passed, true)
    assert.equal(metrics.runtime_verification, 'offline')
    assert.equal(metrics.token_usage, null)
  } finally { srv.close() }
})
