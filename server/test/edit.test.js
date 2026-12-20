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
const projectId = '11111111-1111-4111-8111-111111111111'

function makeApp(overrides = {}) {
  return createApp({
    ai: {}, fixerEnabled: true,
    requireAuth: (req, res, next) => { req.user = { id: 'owner-1' }; next() },
    runPlanner: async () => ({ agent: 'Planner', status: 'completed', durationMs: 1, plan }),
    runCoder: async () => ({ agent: 'Coder', status: 'completed', durationMs: 1, files: goodFiles, notes: 'edited' }),
    runFixer: async () => ({ agent: 'Fixer', status: 'completed', durationMs: 1, files: goodFiles, notes: 'fixed' }),
    fetchProject: async () => ({ id: projectId, user_id: 'owner-1', requirement: 'make a counter', files: goodFiles, plan, test_report: { checks: [] } }),
    fetchLatestVersion: async () => ({ version_number: 1, requirements: 'make a counter', files: goodFiles, plan, test_results: [] }),
    fetchVersion: async () => ({ version_number: 1, requirements: 'make a counter', files: goodFiles, plan, test_results: [{ name: 'x', passed: true }] }),
    insertVersion: async (req, v) => ({ ...v, version_number: 2 }),
    ...overrides,
  })
}

async function post(app, body) {
  const srv = app.listen(0)
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/edit`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    return { status: res.status, data: await res.json() }
  } finally { srv.close() }
}

test('follow-up edit creates a new version', async () => {
  const { status, data } = await post(makeApp(), { projectId, prompt: 'add dark mode' })
  assert.equal(status, 200)
  assert.equal(data.version.version_number, 2)
  assert.ok(data.repairReport)
})

test('cross-user project is not found', async () => {
  const app = makeApp({
    fetchProject: async () => ({ id: projectId, user_id: 'someone-else', requirement: 'x' }),
  })
  const { status } = await post(app, { projectId, prompt: 'add dark mode' })
  assert.equal(status, 404)
})

test('invalid project id rejected', async () => {
  const { status } = await post(makeApp(), { projectId: 'not-a-uuid', prompt: 'add dark mode' })
  assert.equal(status, 400)
})

test('stale base version gets 409', async () => {
  const { status } = await post(makeApp(), { projectId, prompt: 'add dark mode', baseVersionNumber: 99 })
  assert.equal(status, 409)
})

test('failed static checks preserve accepted version (422 draft)', async () => {
  const bad = [
    { name: 'index.html', content: '<html></html>' },
    { name: 'style.css', content: '' },
    { name: 'script.js', content: 'eval("1")' },
  ]
  let inserted = 0
  const app = makeApp({
    runCoder: async () => ({ agent: 'Coder', status: 'completed', durationMs: 1, files: bad, notes: 'bad' }),
    runFixer: async () => ({ agent: 'Fixer', status: 'completed', durationMs: 1, files: bad, notes: 'bad' }),
    insertVersion: async (req, v) => { inserted += 1; return { ...v, version_number: 2 } },
  })
  const { status, data } = await post(app, { projectId, prompt: 'add dark mode' })
  assert.equal(status, 422)
  assert.equal(data.draft, true)
  assert.equal(inserted, 0)
})

test('restore creates new version with matching test metadata', async () => {
  const app = makeApp()
  const srv = app.listen(0)
  try {
    const res = await fetch(`http://127.0.0.1:${srv.address().port}/api/restore`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ projectId, versionNumber: 1 }),
    })
    const data = await res.json()
    assert.equal(data.ok, true)
    assert.equal(data.version.version_number, 2)
    assert.equal(data.testReport.checks[0].name, 'x')
  } finally { srv.close() }
})

test('first edit with baseVersionNumber 0 and no history', async () => {
  let latest = null
  const app = makeApp({
    fetchLatestVersion: async () => latest,
    insertVersion: async (req, v, expected) => {
      const current = latest?.version_number || 0
      if (expected !== undefined && current !== expected) {
        const e = new Error('conflict'); e.status = 409; throw e
      }
      latest = { ...v, version_number: current + 1 }
      return latest
    },
  })
  const first = await post(app, { projectId, prompt: 'add dark mode', baseVersionNumber: 0 })
  assert.equal(first.status, 200)
  assert.equal(first.data.version.version_number, 2)
  // consecutive edit based on latest
  const second = await post(app, { projectId, prompt: 'add search', baseVersionNumber: 2 })
  assert.equal(second.status, 200)
  assert.equal(second.data.version.version_number, 3)
  // concurrent edit based on stale version 2
  const stale = await post(app, { projectId, prompt: 'add history', baseVersionNumber: 2 })
  assert.equal(stale.status, 409)
})

test('concurrent initial version creation does not duplicate snapshot', async () => {
  let latest = null
  let initialInserts = 0
  const app = makeApp({
    fetchLatestVersion: async () => latest,
    insertVersion: async (req, v, expected) => {
      const current = latest?.version_number || 0
      if (expected !== undefined && current !== expected) {
        const e = new Error('conflict'); e.status = 409; throw e
      }
      if (v.prompt === 'Initial version') {
        initialInserts += 1
        // Simulate a racing request winning after our check
        latest = { ...v, version_number: 1 }
        const e = new Error('conflict'); e.status = 409; throw e
      }
      latest = { ...v, version_number: current + 1 }
      return latest
    },
  })
  const { status, data } = await post(app, { projectId, prompt: 'add dark mode', baseVersionNumber: 0 })
  assert.equal(status, 200)
  assert.equal(initialInserts, 1)
  assert.equal(data.version.version_number, 2)
})
