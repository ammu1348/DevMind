// DevMind evaluation: runs a fixed set of prompts through the real
// Planner -> Coder -> Tester -> Fixer pipeline and records honest results.
// Usage: npm run eval   (writes eval-results.json)
import 'dotenv/config'
import { writeFileSync } from 'node:fs'
import { GoogleGenAI } from '@google/genai'
import { runPlanner } from './agents/planner.js'
import { runCoder } from './agents/coder.js'
import { runTester } from './agents/tester.js'
import { runFixer } from './agents/fixer.js'

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
const MAX_FIX_ATTEMPTS = 2
// FIXER_ENABLED=false turns the Fixer agent off, so evals can compare
// pass rate with and without it. Default is ON (normal behaviour).
const FIXER_ENABLED = !['false', '0', 'off'].includes(
  String(process.env.FIXER_ENABLED ?? 'true').toLowerCase()
)
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })

const PROMPTS = [
  'Build a responsive expense tracker with categories and local storage',
  'Build a quiz app with timer and score',
  'Build a task manager with add, complete and delete',
  'Build a student dashboard with marks chart',
  'Build a personal portfolio page with projects section',
  'Build a BMI calculator with result category',
  'Build a Pomodoro timer with start, pause and reset',
  'Build a notes app with search and local storage',
  'Build a weather UI page with city search box and sample cards',
  'Build a habit tracker with weekly checkboxes',
]

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function runOne(requirement) {
  const startedAt = Date.now()
  let apiCalls = 0
  let fixAttempts = 0

  try {
    const planner = await runPlanner(ai, MODEL, requirement)
    apiCalls += 1

    const coder = await runCoder(ai, MODEL, requirement, planner.plan)
    apiCalls += 1

    let files = coder.files
    let tester = runTester(planner.plan, files)

    while (FIXER_ENABLED && !tester.passed && fixAttempts < MAX_FIX_ATTEMPTS) {
      fixAttempts += 1
      const fixer = await runFixer(ai, MODEL, requirement, planner.plan, files, tester.failures)
      apiCalls += 1
      files = fixer.files
      tester = runTester(planner.plan, files)
    }

    return {
      requirement,
      appName: planner.plan.appName,
      success: tester.passed,
      checksPassed: tester.checks.filter((c) => c.passed).length,
      checksTotal: tester.checks.length,
      failures: tester.failures,
      fixAttempts,
      apiCalls,
      durationMs: Date.now() - startedAt,
    }
  } catch (error) {
    return {
      requirement,
      appName: null,
      success: false,
      checksPassed: 0,
      checksTotal: 0,
      failures: [error.message],
      fixAttempts,
      apiCalls,
      durationMs: Date.now() - startedAt,
    }
  }
}

const results = []
for (const [index, prompt] of PROMPTS.entries()) {
  console.log(`[${index + 1}/${PROMPTS.length}] ${prompt}`)
  const result = await runOne(prompt)
  results.push(result)
  console.log(`  -> ${result.success ? 'PASS' : 'FAIL'} (${result.checksPassed}/${result.checksTotal} checks, ${result.apiCalls} calls, ${(result.durationMs / 1000).toFixed(1)}s)`)
  await sleep(3000)
}

const passed = results.filter((r) => r.success).length
const summary = {
  model: MODEL,
  fixerEnabled: FIXER_ENABLED,
  runAt: new Date().toISOString(),
  totalPrompts: results.length,
  passed,
  successRate: `${Math.round((passed / results.length) * 100)}%`,
  averageApiCalls: Number((results.reduce((a, r) => a + r.apiCalls, 0) / results.length).toFixed(2)),
  averageDurationSeconds: Number((results.reduce((a, r) => a + r.durationMs, 0) / results.length / 1000).toFixed(1)),
  results,
}

writeFileSync('eval-results.json', JSON.stringify(summary, null, 2))
console.log(`\nFixer: ${FIXER_ENABLED ? 'ON' : 'OFF'}`)
console.log(`Done: ${passed}/${results.length} passed (${summary.successRate}). Results saved to eval-results.json`)
