import 'dotenv/config'
import { pathToFileURL } from 'node:url'
import express from 'express'
import cors from 'cors'
import { GoogleGenAI } from '@google/genai'
import { z } from 'zod'
import { runPlanner } from './agents/planner.js'
import { runCoder } from './agents/coder.js'
import { runTester } from './agents/tester.js'
import { runFixer } from './agents/fixer.js'
import { requireAuth } from './middleware/auth.js'
import { createRateLimit } from './middleware/rateLimit.js'
import { runRepairCycle } from './testing/repair.js'
import { staticResults } from './testing/static-results.js'

const PORT = process.env.PORT || 5000
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
const MAX_FIX_ATTEMPTS = 2
const FIXER_ENABLED = !['false', '0', 'off'].includes(
  String(process.env.FIXER_ENABLED ?? 'true').toLowerCase()
)

export function createApp(deps = {}) {
  const ai = deps.ai ?? new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })
  const plannerFn = deps.runPlanner ?? runPlanner
  const coderFn = deps.runCoder ?? runCoder
  const fixerFn = deps.runFixer ?? runFixer
  const auth = deps.requireAuth ?? requireAuth
  const fixerEnabled = deps.fixerEnabled ?? FIXER_ENABLED

  const app = express()
  const allowedOrigins = [
    'http://localhost:5173', 'http://localhost:5174', process.env.CLIENT_URL,
  ].filter(Boolean)
  app.use(cors({ origin: allowedOrigins }))
  app.use(express.json({ limit: '2mb' }))
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('X-Frame-Options', 'DENY')
    res.setHeader('Referrer-Policy', 'no-referrer')
    next()
  })
  const generateRateLimit = createRateLimit()

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, service: 'DevMind backend', fixerEnabled })
  })

  const RequirementSchema = z.object({
    requirement: z.string().min(5).max(2000),
  })

  // /api/plan: Planner only, returns the plan. No repair here.
  app.post('/api/plan', auth, generateRateLimit, async (req, res) => {
    const parsed = RequirementSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Requirement must be at least 5 characters.' })
    }
    try {
      const result = await plannerFn(ai, MODEL, parsed.data.requirement)
      res.json({ ok: true, ...result })
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message })
    }
  })

  app.post('/api/generate', auth, generateRateLimit, async (req, res) => {
    const parsed = RequirementSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Requirement must be at least 5 characters.' })
    }
    const requirement = parsed.data.requirement
    const agents = []
    let apiCalls = 0
    try {
      const planner = await plannerFn(ai, MODEL, requirement)
      apiCalls += 1
      agents.push({ agent: planner.agent, status: planner.status, durationMs: planner.durationMs })

      const coder = await coderFn(ai, MODEL, requirement, planner.plan)
      apiCalls += 1
      agents.push({ agent: coder.agent, status: coder.status, durationMs: coder.durationMs })

      let fixAttempts = 0
      const repair = await runRepairCycle({
        initialFiles: coder.files,
        initialNotes: coder.notes,
        requirement,
        testDefinitions: planner.plan.functionalTests || [],
        testFn: async (candidate) => staticResults(planner.plan, candidate),
        enabled: fixerEnabled,
        maxAttempts: MAX_FIX_ATTEMPTS,
        fixerFn: async ({ files: snapshotFiles, failures, attempt }) => {
          fixAttempts = attempt
          const fixer = await fixerFn(ai, MODEL, requirement, planner.plan, snapshotFiles, failures)
          apiCalls += 1
          agents.push({ agent: fixer.agent, status: fixer.status, durationMs: fixer.durationMs, attempt })
          return { files: fixer.files, notes: fixer.notes }
        },
      })

      const tester = runTester(planner.plan, repair.files)
      agents.push({ agent: tester.agent, status: tester.status, durationMs: tester.durationMs })

      res.json({
        ok: true,
        requirement,
        plan: planner.plan,
        files: repair.files,
        notes: repair.notes,
        testReport: { passed: tester.passed, checks: tester.checks, failures: tester.failures },
        fixAttempts,
        repairReport: repair.report,
        fixerEnabled,
        agents,
        apiCalls,
      })
    } catch (error) {
      res.status(500).json({ ok: false, error: error.message, agents, apiCalls })
    }
  })

  return app
}

const isMainModule =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMainModule) {
  createApp().listen(PORT, () => {
    console.log(`DevMind server running on http://localhost:${PORT}`)
  })
}
