// Compatibility wrapper: the 30-prompt benchmark keeps its old shape.
import { runRuntimeTests } from '../testing/runtime.js'

export async function checkRuntime(files) {
  const results = await runRuntimeTests(files)
  const errors = results
    .filter((r) => r.status !== 'passed')
    .map((r) => `${r.id}: ${r.actual}`)
  return { passed: results.every((r) => r.status === 'passed'), errors, results }
}
