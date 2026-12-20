// DevMind eval: runs prompts.json through Planner -> Coder -> Tester
// (-> Fixer) and then a real-browser runtime check.
// Usage:
//   node eval/run_eval.js --fixer=off --limit=3     (smoke test)
//   node eval/run_eval.js --fixer=off               (all 30)
//   node eval/run_eval.js --fixer=on                (all 30)
// Results: eval-results-off.json / eval-results-on.json + eval-results.md
import 'dotenv/config'
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { GoogleGenAI } from '@google/genai'
import { runPlanner } from '../agents/planner.js'
import { runCoder } from '../agents/coder.js'
import { runTester } from '../agents/tester.js'
import { runFixer } from '../agents/fixer.js'
import { checkRuntime } from './runtime-check.js'
import { runRepairCycle } from '../testing/repair.js'
import { staticResults } from '../testing/static-results.js'
import { runOfflinePipeline } from '../testing/offline-pipeline.js'

const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
const MAX_FIX_ATTEMPTS = 2
const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => a.replace(/^--/, '').split('='))
)
const mode = args.mode || 'historical'
const fixerEnabled = args.fixer !== 'off'
const limit = args.limit ? Number(args.limit) : Infinity

const { prompts } = JSON.parse(readFileSync(new URL('./prompts.json', import.meta.url), 'utf8'))
const selected = prompts.slice(0, limit)
const pilot = args.pilot === 'true' || limit === 5
if (args['dry-run'] === 'true') {
  console.log(JSON.stringify({
    dryRun: true, model: MODEL, fixerEnabled,
    mode: args.mode || (fixerEnabled ? 'static-on' : 'off'),
    outputFile: pilot ? `eval-pilot-${mode}-${fixerEnabled ? 'on' : 'off'}.json` : `eval-results-${mode}-${fixerEnabled ? 'on' : 'off'}.json`,
    prompts: selected.map((p) => ({ id: p.id, prompt: p.prompt })),
    estimatedCalls: selected.length * (fixerEnabled ? 3 : 2),
  }, null, 2))
  process.exit(0)
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function runOne(item) {
  const startedAt = Date.now()
  let apiCalls = 0
  let fixAttempts = 0
  try {
    const planner = await runPlanner(ai, MODEL, item.prompt)
    apiCalls += 1
    const coder = await runCoder(ai, MODEL, item.prompt, planner.plan)
    apiCalls += 1

    let files = coder.files
    let tester = runTester(planner.plan, files)
    let runtime = await checkRuntime(files)
    let repairReport = null
    let functional = null

    if (mode === 'v2-static' || mode === 'v2-combined') {
      const fixerAdapter = async ({ files: snapshot, failures, attempt }) => {
        fixAttempts = attempt
        const fixer = await runFixer(ai, MODEL, item.prompt, planner.plan, snapshot, failures)
        apiCalls += 1
        return { files: fixer.files, notes: fixer.notes }
      }
      const repair = mode === 'v2-static'
        ? await runRepairCycle({
            initialFiles: files, initialNotes: coder.notes, requirement: item.prompt,
            testDefinitions: planner.plan.functionalTests || [],
            testFn: async (candidate) => staticResults(planner.plan, candidate),
            fixerFn: fixerAdapter, enabled: fixerEnabled,
          })
        : await runOfflinePipeline({
            plan: planner.plan, files, notes: coder.notes,
            requirement: item.prompt, fixerFn: fixerAdapter, enabled: fixerEnabled,
          })
      files = repair.files
      repairReport = repair.report || null
      const fn = (repair.results || []).filter((r) => r.type === 'functional')
      if (fn.length) {
        functional = {
          passed: fn.filter((r) => r.status === 'passed').length,
          failed: fn.filter((r) => r.status === 'failed').length,
          unsupported: fn.filter((r) => r.status === 'unsupported').length,
          notExecuted: fn.filter((r) => r.status === 'not-executed').length,
          results: fn,
        }
      }
      tester = runTester(planner.plan, files)
      runtime = await checkRuntime(files)
    } else {
      // Historical repair loop, unchanged for baseline comparison.
      while (fixerEnabled && (!tester.passed || !runtime.passed) && fixAttempts < MAX_FIX_ATTEMPTS) {
        fixAttempts += 1
        const problems = [...tester.failures, ...runtime.errors]
        const fixer = await runFixer(ai, MODEL, item.prompt, planner.plan, files, problems)
        apiCalls += 1
        files = fixer.files
        tester = runTester(planner.plan, files)
        runtime = await checkRuntime(files)
      }
    }

    return {
      id: item.id, category: item.category, prompt: item.prompt,
      appName: planner.plan.appName,
      staticPassed: tester.passed,
      checksPassed: tester.checks.filter((c) => c.passed).length,
      checksTotal: tester.checks.length,
      runtimePassed: runtime.passed,
      runtimeErrors: runtime.errors,
      passed: tester.passed && runtime.passed,
      failures: tester.failures,
      mode, repairReport, functional,
      fixAttempts, apiCalls,
      durationMs: Date.now() - startedAt,
    }
  } catch (error) {
    return {
      id: item.id, category: item.category, prompt: item.prompt, appName: null,
      staticPassed: false, checksPassed: 0, checksTotal: 0,
      runtimePassed: false, runtimeErrors: [], passed: false,
      failures: [error.message], mode, repairReport: null, functional: null,
      fixAttempts, apiCalls,
      durationMs: Date.now() - startedAt,
    }
  }
}

const outFileEarly = pilot ? `eval-pilot-${mode}-${fixerEnabled ? 'on' : 'off'}.json` : `eval-results-${mode}-${fixerEnabled ? 'on' : 'off'}.json`
// Resume: if a previous run of the same mode exists, skip finished prompts
let results = []
if (args.resume && existsSync(outFileEarly)) {
  const previous = JSON.parse(readFileSync(outFileEarly, 'utf8'))
  results = previous.results || []
  console.log(`Resuming: ${results.length} prompts already done`)
}
const doneIds = new Set(results.map((r) => r.id))
const pending = selected.filter((item) => !doneIds.has(item.id))
console.log(`Fixer ${fixerEnabled ? 'ON' : 'OFF'} - ${pending.length} prompts to run, model ${MODEL}`)
for (const [index, item] of pending.entries()) {
  console.log(`[${results.length + 1}/${selected.length}] ${item.id}: ${item.prompt}`)
  const result = await runOne(item)
  results.push(result)
  // Checkpoint after every prompt so an interrupted run can resume
  writeFileSync(outFileEarly, JSON.stringify({ model: MODEL, fixerEnabled, totalPrompts: results.length, results }, null, 2))
  console.log(`  -> ${result.passed ? 'PASS' : 'FAIL'} (static ${result.checksPassed}/${result.checksTotal}, runtime ${result.runtimePassed ? 'ok' : 'error'}, ${result.apiCalls} calls, ${(result.durationMs / 1000).toFixed(1)}s)`)
  await sleep(3000)
}

const avg = (key) => Number((results.reduce((a, r) => a + r[key], 0) / results.length).toFixed(2))
const summary = {
  model: MODEL, mode, fixerEnabled, promptDataset: 'server/eval/prompts.json',
  tokenUsage: null, runAt: new Date().toISOString(),
  totalPrompts: results.length,
  passed: results.filter((r) => r.passed).length,
  staticPassed: results.filter((r) => r.staticPassed).length,
  runtimePassed: results.filter((r) => r.runtimePassed).length,
  averageApiCalls: avg('apiCalls'),
  averageDurationSeconds: Number((avg('durationMs') / 1000).toFixed(1)),
  results,
}

const outFile = outFileEarly
writeFileSync(outFile, JSON.stringify(summary, null, 2))
console.log(`\nDone: ${summary.passed}/${summary.totalPrompts} passed. Saved to ${outFile}`)

