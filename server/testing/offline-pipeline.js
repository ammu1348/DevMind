// Offline orchestration: static + runtime + functional with repair.
// Production browser execution stays disabled until a worker exists.
import { runRuntimeTests } from './runtime.js'
import { runFunctionalTests } from './functional.js'
import { runRepairCycle } from './repair.js'
import { staticResults } from './static-results.js'

export async function runOfflinePipeline({ plan, files, notes, requirement, fixerFn, enabled = true }) {
  const definitions = plan.functionalTests || []
  const testFn = async (candidate) => [
    ...staticResults(plan, candidate),
    ...(await runRuntimeTests(candidate)),
    ...(await runFunctionalTests(candidate, definitions)),
  ]
  return runRepairCycle({
    initialFiles: files, initialNotes: notes, requirement,
    testDefinitions: definitions, testFn, fixerFn, enabled,
  })
}
