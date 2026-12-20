// Intelligent self-repair with regression detection and rollback.
const CRITICAL = /eval|external|network|security|runtime|syntax/i

function byId(results) {
  const map = new Map()
  for (const r of results) {
    if (!r.id || map.has(r.id)) {
      throw new Error(`Missing or duplicate test id: ${r.id || '(missing)'}`)
    }
    map.set(r.id, r)
  }
  return map
}
const failedIds = (rs) => rs.filter((r) => r.status === 'failed').map((r) => r.id)
const passedIds = (rs) => rs.filter((r) => r.status === 'passed').map((r) => r.id)

export async function runRepairCycle({
  initialFiles, initialNotes = '', requirement, testDefinitions = [],
  testFn, fixerFn, maxAttempts = 2, enabled = true,
}) {
  let bestFiles = initialFiles
  let bestNotes = initialNotes
  let bestResults = await testFn(bestFiles)
  byId(bestResults)
  // Freeze the original test ID inventory for the whole cycle.
  const inventory = new Set(bestResults.map((r) => r.id))
  const report = {
    attempts: [], finalVersion: 'original', rollbackReason: null,
    remainingFailures: failedIds(bestResults),
    fullyVerified: bestResults.length > 0 && bestResults.every((r) => r.status === 'passed'),
  }
  if (!enabled) {
    report.rollbackReason = 'FIXER_ENABLED=false: repair skipped'
    return { files: bestFiles, notes: bestNotes, results: bestResults, report }
  }

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const failuresBefore = bestResults.filter((r) => r.status === 'failed')
    if (failuresBefore.length === 0) break
    const snapshot = {
      files: structuredClone(bestFiles), notes: bestNotes, requirement,
      testDefinitions: structuredClone(testDefinitions),
      results: structuredClone(bestResults),
    }
    const repaired = await fixerFn({
      files: snapshot.files, requirement,
      failures: failuresBefore.map((r) => ({
        id: r.id, type: r.type, requirement: r.requirement || '',
        expected: r.expected || '', actual: r.actual || '',
      })),
      attempt,
    })
    const repairedFiles = repaired.files || repaired
    const resultsAfter = await testFn(repairedFiles)
    byId(resultsAfter)
    const afterIds = new Set(resultsAfter.map((r) => r.id))
    const inventoryChanged =
      afterIds.size !== inventory.size || [...inventory].some((id) => !afterIds.has(id))

    const beforeMap = byId(snapshot.results)
    const afterMap = byId(resultsAfter)
    // Regression: previously passed, now anything else (incl not-executed)
    const regressions = [...beforeMap.values()]
      .filter((r) => r.status === 'passed' && afterMap.get(r.id)?.status !== 'passed')
      .map((r) => r.id)
    // New critical failure, even if pass count rose
    const newCritical = resultsAfter
      .filter((r) => r.status === 'failed' && CRITICAL.test(r.id)
        && beforeMap.get(r.id)?.status !== 'failed')
      .map((r) => r.id)
    const resolved = failedIds(snapshot.results)
      .filter((id) => afterMap.get(id)?.status === 'passed')
    const improved = passedIds(resultsAfter).length > passedIds(snapshot.results).length
    const accepted = !inventoryChanged && regressions.length === 0 && newCritical.length === 0 && improved

    report.attempts.push({
      attempt,
      failedBefore: failedIds(snapshot.results),
      failedAfter: failedIds(resultsAfter),
      resolved, regressions, newCritical,
      status: accepted ? 'accepted' : 'rejected',
      rollbackReason: accepted ? null
        : inventoryChanged ? 'Test inventory changed: missing or unexpected test ids'
        : newCritical.length ? `New critical failure: ${newCritical.join(', ')}`
        : regressions.length ? `Repair broke previously passing: ${regressions.join(', ')}`
        : 'Repair did not improve pass count',
    })

    if (accepted) {
      bestFiles = repairedFiles
      bestNotes = repaired.notes ?? bestNotes
      bestResults = resultsAfter
      report.finalVersion = `repair-${attempt}`
    } else {
      report.rollbackReason = report.attempts[attempt - 1].rollbackReason
      break
    }
  }
  report.remainingFailures = failedIds(bestResults)
  report.fullyVerified = bestResults.length > 0 && bestResults.every((r) => r.status === 'passed')
  return { files: bestFiles, notes: bestNotes, results: bestResults, report }
}
