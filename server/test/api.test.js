import { test, before, after } from 'node:test'
import assert from 'node:assert'
import { createApp } from '../index.js'

const plan = {
  appName: 'Counter', summary: 's', features: ['count'],
  files: ['index.html', 'style.css', 'script.js'],
  acceptanceCriteria: ['count increases'], functionalTests: [],
}
const goodFiles = [
  { name: 'index.html', content: '<html><head><link rel="stylesheet" href="style.css"></head><body><p id="count">0</p><script src="script.js"></script></body></html>' },
  { name: 'style.css', content: 'body{margin:0}' },
  { name: 'script.js', content: 'document.getElementById("count").textContent="1"' },
]

let server, base
before(async () => {
  const app = createApp({
    ai: {},
    requireAuth: (req, res, next) => { req.user = { id: 'test-user' }; next() },
    runPlanner: async () => ({ agent: 'Planner', status: 'completed', durationMs: 1, plan }),
    runCoder: async () => ({ agent: 'Coder', status: 'completed', durationMs: 1, files: goodFiles, notes: 'coded' }),
    runFixer: async () => ({ agent: 'Fixer', status: 'completed', durationMs: 1, files: goodFiles, notes: 'fixed' }),
  })
  server = app.listen(0)
  base = `http://127.0.0.1:${server.address().port}`
})
after(() => server.close())

test('/api/plan returns only the plan', async () => {
  const res = await fetch(`${base}/api/plan`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requirement: 'make a counter' }),
  })
  const data = await res.json()
  assert.equal(data.ok, true)
  assert.equal(data.plan.appName, 'Counter')
  assert.equal(data.files, undefined)
})

test('/api/generate returns best version and repairReport', async () => {
  const res = await fetch(`${base}/api/generate`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requirement: 'make a counter' }),
  })
  const data = await res.json()
  assert.equal(data.ok, true)
  assert.ok(Array.isArray(data.files))
  assert.ok(data.repairReport)
  assert.ok('fullyVerified' in data.repairReport)
})

test('/api/generate rolls back a regressing Fixer repair', async () => {
  // Coder output fails some static checks; Fixer returns worse files.
  const badFiles = [
    { name: 'index.html', content: '<html><body><p>hi</p></body></html>' },
    { name: 'style.css', content: '' },
    { name: 'script.js', content: 'eval("1")' },
  ]
  const worseFiles = [
    { name: 'index.html', content: '<html><body></body></html>' },
    { name: 'style.css', content: '' },
    { name: 'script.js', content: 'eval("2"); fetch("https://evil.example")' },
  ]
  let fixerCalls = 0
  const app = createApp({
    ai: {},
    fixerEnabled: true,
    requireAuth: (req, res, next) => { req.user = { id: 'test-user' }; next() },
    runPlanner: async () => ({ agent: 'Planner', status: 'completed', durationMs: 1, plan }),
    runCoder: async () => ({ agent: 'Coder', status: 'completed', durationMs: 1, files: badFiles, notes: 'coder-notes' }),
    runFixer: async () => { fixerCalls += 1; return { agent: 'Fixer', status: 'completed', durationMs: 1, files: worseFiles, notes: 'fixer-notes' } },
  })
  const srv = app.listen(0)
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/generate`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ requirement: 'make a counter' }),
    })
    const data = await res.json()
    assert.equal(data.ok, true)
    // Previous accepted version returned, not the regressing repair
    assert.deepEqual(data.files, badFiles)
    assert.equal(data.notes, 'coder-notes')
    assert.equal(fixerCalls, 1)
    assert.equal(data.repairReport.attempts.length, 1)
    assert.equal(data.repairReport.attempts[0].status, 'rejected')
  } finally {
    srv.close()
  }
})
