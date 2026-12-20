// Aggregate pilot result files into a comparison report.
// Only values present in result files are reported; missing metrics stay
// null (unavailable), never zero. Unsupported / not-executed never pass.
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const serverDir = new URL('../', import.meta.url)

function load(name) {
  const url = new URL(name, serverDir)
  if (!existsSync(fileURLToPath(url))) return null
  const data = JSON.parse(readFileSync(url, 'utf8'))
  return Array.isArray(data) ? data : data.results || []
}
function avg(rows, key) {
  const vals = rows.map((r) => r[key]).filter((v) => typeof v === 'number' && Number.isFinite(v))
  if (!vals.length) return null
  return +(vals.reduce((a, v) => a + v, 0) / vals.length).toFixed(2)
}
function summarize(rows) {
  if (!rows || !rows.length) return null
  const countTrue = (key) => rows.filter((r) => r[key] === true).length
  const attempts = rows.flatMap((r) => r.repairReport?.attempts || [])
  const functional = rows.map((r) => r.functional).filter((f) => f && typeof f === 'object')
  return {
    prompts: rows.length,
    overallPass: countTrue('passed'),
    staticPass: countTrue('staticPassed'),
    runtimePass: countTrue('runtimePassed'),
    functional: functional.length ? {
      promptsWithFunctionalResults: functional.length,
      passed: functional.reduce((a, f) => a + (f.passed || 0), 0),
      failed: functional.reduce((a, f) => a + (f.failed || 0), 0),
      unsupported: functional.reduce((a, f) => a + (f.unsupported || 0), 0),
      notExecuted: functional.reduce((a, f) => a + (f.notExecuted || 0), 0),
    } : null,
    repair: attempts.length ? {
      attempts: attempts.length,
      accepted: attempts.filter((a) => a.status === 'accepted').length,
      rejectedRolledBack: attempts.filter((a) => a.status === 'rejected').length,
      withRegressions: attempts.filter((a) => (a.regressions || []).length > 0).length,
    } : null,
    avgApiCalls: avg(rows, 'apiCalls'),
    avgLatencyMs: avg(rows, 'durationMs'),
    tokenUsage: null,
  }
}
const report = {
  generatedAt: new Date().toISOString(),
  historicalBaseline: {
    fixerOff: { overall: '10/30', static: '17/30', runtime: '14/30', avgApiCalls: 1.93 },
    fixerOn: { overall: '16/30', static: '16/30', runtime: '27/30', avgApiCalls: 3.03 },
  },
  pilot: {
    historicalOff: summarize(load('eval-pilot-historical-off.json')),
    v2StaticOn: summarize(load('eval-pilot-v2-static-on.json')),
    v2CombinedOn: summarize(load('eval-pilot-v2-combined-on.json')),
  },
  note: 'Historical criteria unchanged (static + runtime). Functional results reported separately; unsupported/not-executed never counted as passed. Missing metrics are null, not zero.',
}
writeFileSync(new URL('eval-comparison.json', serverDir), JSON.stringify(report, null, 2))
console.log(JSON.stringify(report, null, 2))
