// RLS test: user B must not read, update or delete user A's project.
// Setup: create two test accounts on the DevMind site, then put these
// in server/.env.rls (never commit this file):
//   SUPABASE_URL=...
//   SUPABASE_ANON_KEY=...
//   TEST_A_EMAIL=...  TEST_A_PASSWORD=...
//   TEST_B_EMAIL=...  TEST_B_PASSWORD=...
// Usage: node eval/rls-test.js
import { readFileSync } from 'node:fs'

const env = {}
for (const line of readFileSync(new URL('../.env.rls', import.meta.url), 'utf8').split('\n')) {
  const match = line.match(/^\s*([A-Z_]+)\s*=\s*(.+?)\s*$/)
  if (match) env[match[1]] = match[2]
}
const { SUPABASE_URL, SUPABASE_ANON_KEY } = env

async function signIn(email, password) {
  const res = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: SUPABASE_ANON_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  const data = await res.json()
  if (!res.ok) throw new Error(`Sign in failed for ${email}: ${data.msg || data.message}`)
  return data
}

function headers(token) {
  return {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
    Prefer: 'return=representation',
  }
}

const a = await signIn(env.TEST_A_EMAIL, env.TEST_A_PASSWORD)
const b = await signIn(env.TEST_B_EMAIL, env.TEST_B_PASSWORD)
console.log('Both test users signed in')

// A creates a project
const createRes = await fetch(`${SUPABASE_URL}/rest/v1/projects`, {
  method: 'POST',
  headers: headers(a.access_token),
  body: JSON.stringify({
    user_id: a.user.id,
    requirement: 'RLS test project',
    app_name: 'RLS Test',
    plan: {}, files: [], test_report: {}, agents: [],
    api_calls: 0, fix_attempts: 0,
  }),
})
const created = await createRes.json()
if (!createRes.ok) throw new Error(`A could not create project: ${JSON.stringify(created)}`)
const projectId = created[0].id
console.log('User A created project', projectId)

// B tries to read it
const readRes = await fetch(`${SUPABASE_URL}/rest/v1/projects?id=eq.${projectId}`, {
  headers: headers(b.access_token),
})
const readRows = await readRes.json()
console.log('B read rows:', readRows.length, readRows.length === 0 ? 'PASS' : 'FAIL')

// B tries to update it
const updateRes = await fetch(`${SUPABASE_URL}/rest/v1/projects?id=eq.${projectId}`, {
  method: 'PATCH',
  headers: headers(b.access_token),
  body: JSON.stringify({ app_name: 'Hacked by B' }),
})
const updateRows = await updateRes.json().catch(() => [])
const updateBlocked =
  (Array.isArray(updateRows) && updateRows.length === 0) ||
  updateRows?.code === '42501' // permission denied: no UPDATE grant/policy at all
console.log('B update blocked:', updateBlocked ? 'PASS' : 'FAIL', updateRows?.message || '')

// B tries to delete it
const deleteRes = await fetch(`${SUPABASE_URL}/rest/v1/projects?id=eq.${projectId}`, {
  method: 'DELETE',
  headers: headers(b.access_token),
})
const deleteRows = await deleteRes.json().catch(() => [])
const deleteBlocked =
  (Array.isArray(deleteRows) && deleteRows.length === 0) || deleteRows?.code === '42501'
console.log('B delete blocked:', deleteBlocked ? 'PASS' : 'FAIL', deleteRows?.message || '')

// A cleans up its own project
await fetch(`${SUPABASE_URL}/rest/v1/projects?id=eq.${projectId}`, {
  method: 'DELETE',
  headers: headers(a.access_token),
})
console.log('Cleanup done. RLS test finished.')
