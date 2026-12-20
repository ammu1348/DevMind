// Lightweight: no Playwright imports. Safe for production index.js.
import { runTester } from '../agents/tester.js'

export function staticResults(plan, files) {
  const t = runTester(plan, files)
  return t.checks.map((c, i) => ({
    id: `static-${i + 1}-${c.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    type: 'static', status: c.passed ? 'passed' : 'failed',
    expected: c.name, actual: c.detail || '',
  }))
}
