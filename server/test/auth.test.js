import { test } from 'node:test'
import assert from 'node:assert'
import { createRequireAuth } from '../middleware/auth.js'
import { createRateLimit } from '../middleware/rateLimit.js'

function mockRes() {
  return {
    statusCode: null, body: null,
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
  }
}

const okFetch = async () => ({ ok: true, json: async () => ({ id: 'user-1', email: 'a@test.dev' }) })
const badFetch = async () => ({ ok: false, json: async () => ({}) })
const auth = (fetchImpl) => createRequireAuth({ fetchImpl, supabaseUrl: 'https://x.supabase.co', anonKey: 'anon' })

test('valid token passes and sets verified user', async () => {
  const req = { headers: { authorization: 'Bearer good' } }
  let nextCalled = false
  await auth(okFetch)(req, mockRes(), () => { nextCalled = true })
  assert.equal(nextCalled, true)
  assert.equal(req.user.id, 'user-1')
})

test('missing token is rejected 401', async () => {
  const res = mockRes()
  await auth(okFetch)({ headers: {} }, res, () => assert.fail('next must not run'))
  assert.equal(res.statusCode, 401)
})

test('invalid or expired token is rejected 401', async () => {
  const res = mockRes()
  await auth(badFetch)({ headers: { authorization: 'Bearer expired' } }, res, () => assert.fail('next must not run'))
  assert.equal(res.statusCode, 401)
})

test('missing server config fails closed 503', async () => {
  const res = mockRes()
  const mw = createRequireAuth({ fetchImpl: okFetch, supabaseUrl: '', anonKey: '' })
  await mw({ headers: { authorization: 'Bearer good' } }, res, () => assert.fail('next must not run'))
  assert.equal(res.statusCode, 503)
})

test('per-user rate limit blocks after max', () => {
  const limit = createRateLimit({ maxPerUser: 2, maxPerIp: 100 })
  const req = { user: { id: 'u1' }, ip: '1.2.3.4' }
  let passed = 0
  for (let i = 0; i < 3; i++) limit(req, mockRes(), () => { passed += 1 })
  assert.equal(passed, 2)
})
