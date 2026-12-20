// Phase 3 verification with mocked Fixer. Run: node test/verify-repair.js
import { runRepairCycle } from '../testing/repair.js'

const files = (v) => [{ name: 'script.js', content: v }]
const result = (id, status) => ({ id, type: 'functional', status, expected: '', actual: '' })

const cases = []

// 1. Successful repair
{
  const testFn = async (f) => f[0].content === 'good'
    ? [result('a', 'passed'), result('b', 'passed')]
    : [result('a', 'passed'), result('b', 'failed')]
  const out = await runRepairCycle({
    initialFiles: files('bad'), requirement: 'x', testFn,
    fixerFn: async () => ({ files: files('good') }),
  })
  cases.push(['successful repair accepted', out.report.finalVersion === 'repair-1' && out.files[0].content === 'good'])
}

// 2. Unsuccessful repair rolls back
{
  const testFn = async () => [result('a', 'passed'), result('b', 'failed')]
  const out = await runRepairCycle({
    initialFiles: files('orig'), requirement: 'x', testFn,
    fixerFn: async () => ({ files: files('still-bad') }),
  })
  cases.push(['unsuccessful repair rolled back', out.files[0].content === 'orig' && out.report.attempts[0].status === 'rejected'])
}

// 3. Regression detection: fixes b but breaks a
{
  const testFn = async (f) => f[0].content === 'regressed'
    ? [result('a', 'failed'), result('b', 'passed')]
    : [result('a', 'passed'), result('b', 'failed')]
  const out = await runRepairCycle({
    initialFiles: files('orig'), requirement: 'x', testFn,
    fixerFn: async () => ({ files: files('regressed') }),
  })
  cases.push(['regression rejected, best kept',
    out.files[0].content === 'orig' && out.report.attempts[0].regressions.includes('a')])
}

// 4. Max attempts respected
{
  let calls = 0
  const testFn = async (f) => f[0].content === 'v2'
    ? [result('a', 'passed'), result('b', 'passed'), result('c', 'failed')]
    : [result('a', 'passed'), result('b', 'failed'), result('c', 'failed')]
  const out = await runRepairCycle({
    initialFiles: files('v0'), requirement: 'x', testFn, maxAttempts: 2,
    fixerFn: async () => { calls += 1; return { files: files(calls === 1 ? 'v2' : 'v2') } },
  })
  cases.push(['max attempts and best version', calls <= 2 && out.files[0].content === 'v2'])
}

// 5. FIXER_ENABLED=false
{
  let calls = 0
  const out = await runRepairCycle({
    initialFiles: files('orig'), requirement: 'x', enabled: false,
    testFn: async () => [result('a', 'failed')],
    fixerFn: async () => { calls += 1; return { files: files('x') } },
  })
  cases.push(['fixer disabled skips repair', calls === 0 && out.files[0].content === 'orig'])
}

// 6. Unsupported / not-executed never pass
{
  const out = await runRepairCycle({
    initialFiles: files('orig'), requirement: 'x',
    testFn: async () => [result('a', 'unsupported'), result('b', 'not-executed')],
    fixerFn: async () => ({ files: files('x') }),
  })
  cases.push(['unsupported not counted as pass or failure', out.report.remainingFailures.length === 0 && out.report.attempts.length === 0])
}


// 7. Accept first repair, reject second regression, keep best + notes
{
  const testFn = async (f) => f[0].content === 'best'
    ? [result('a', 'passed'), result('b', 'passed'), result('c', 'failed')]
    : f[0].content === 'worse'
      ? [result('a', 'failed'), result('b', 'passed'), result('c', 'passed')]
      : [result('a', 'passed'), result('b', 'failed'), result('c', 'failed')]
  let call = 0
  const out = await runRepairCycle({
    initialFiles: files('orig'), initialNotes: 'orig-notes', requirement: 'x', testFn,
    fixerFn: async () => { call += 1; return call === 1
      ? { files: files('best'), notes: 'best-notes' }
      : { files: files('worse'), notes: 'worse-notes' } },
  })
  cases.push(['accept then reject regression, best notes kept',
    out.files[0].content === 'best' && out.notes === 'best-notes' && out.report.attempts.length === 2])
}

// 8. Previously passing becomes not-executed = regression
{
  const testFn = async (f) => f[0].content === 'new'
    ? [result('a', 'not-executed'), result('b', 'passed')]
    : [result('a', 'passed'), result('b', 'failed')]
  const out = await runRepairCycle({
    initialFiles: files('orig'), requirement: 'x', testFn,
    fixerFn: async () => ({ files: files('new') }),
  })
  cases.push(['passed to not-executed is regression', out.files[0].content === 'orig'])
}

// 9. New critical failure rejected even if pass count rises
{
  const testFn = async (f) => f[0].content === 'new'
    ? [result('a', 'passed'), result('b', 'passed'), result('no-eval-security', 'failed')]
    : [result('a', 'passed'), result('b', 'failed'), result('no-eval-security', 'passed')]
  const out = await runRepairCycle({
    initialFiles: files('orig'), requirement: 'x', testFn,
    fixerFn: async () => ({ files: files('new') }),
  })
  cases.push(['new critical failure rejected', out.files[0].content === 'orig'])
}

// 10. Duplicate test ids throw instead of misleading comparison
{
  let threw = false
  try {
    await runRepairCycle({
      initialFiles: files('orig'), requirement: 'x',
      testFn: async () => [result('a', 'passed'), result('a', 'failed')],
      fixerFn: async () => ({ files: files('x') }),
    })
  } catch { threw = true }
  cases.push(['duplicate test ids rejected', threw])
}


// 11. Replacing a failed test with an unrelated passing test is rejected
{
  const testFn = async (f) => f[0].content === 'new'
    ? [result('a', 'passed'), result('unrelated', 'passed')]
    : [result('a', 'passed'), result('b', 'failed')]
  const out = await runRepairCycle({
    initialFiles: files('orig'), requirement: 'x', testFn,
    fixerFn: async () => ({ files: files('new') }),
  })
  cases.push(['test inventory replacement rejected', out.files[0].content === 'orig'])
}

// 12. Empty test suite is never fullyVerified
{
  const out = await runRepairCycle({
    initialFiles: files('orig'), requirement: 'x',
    testFn: async () => [],
    fixerFn: async () => ({ files: files('x') }),
  })
  cases.push(['empty suite not fullyVerified', out.report.fullyVerified === false])
}

let allOk = true
for (const [name, ok] of cases) {
  allOk = allOk && ok
  console.log(`${name}: ${ok ? 'OK' : 'MISMATCH'}`)
}
console.log(allOk ? 'ALL OK' : 'SOME MISMATCH')
process.exit(allOk ? 0 : 1)
