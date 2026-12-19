import 'dotenv/config'
import express from 'express'
import cors from 'cors'
import { GoogleGenAI } from '@google/genai'
import { z } from 'zod'
import { runPlanner } from './agents/planner.js'
import { runCoder } from './agents/coder.js'
import { runTester } from './agents/tester.js'
import { runFixer } from './agents/fixer.js'

const app = express()
const PORT = process.env.PORT || 5000
const MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite'
const MAX_FIX_ATTEMPTS = 2
// FIXER_ENABLED=false turns the Fixer agent off, so evals can compare
// pass rate with and without it. Default is ON (normal behaviour).
const FIXER_ENABLED = !['false', '0', 'off'].includes(
  String(process.env.FIXER_ENABLED ?? 'true').toLowerCase()
)

const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  process.env.CLIENT_URL,
].filter(Boolean)
app.use(cors({ origin: allowedOrigins }))
app.use(express.json({ limit: '2mb' }))


// --- Security basics (no extra dependency) ---
// Simple security headers on every response
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('X-Frame-Options', 'DENY')
  res.setHeader('Referrer-Policy', 'no-referrer')
  next()
})

// Rate limit for /api/generate: max 10 generations per 10 minutes per IP.
// Per-user limiting needs server-side auth verification, which is a
// documented limitation; IP limiting still stops abuse of the free quota.
const generateHits = new Map()
function generateRateLimit(req, res, next) {
  const now = Date.now()
  const windowMs = 10 * 60 * 1000
  const maxHits = 10
  const key = req.ip || 'unknown'
  const hits = (generateHits.get(key) || []).filter((t) => now - t < windowMs)
  if (hits.length >= maxHits) {
    return res.status(429).json({ ok: false, error: 'Too many generations. Please wait a few minutes.' })
  }
  hits.push(now)
  generateHits.set(key, hits)
  next()
}

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY })

app.get('/api/health', (req, res) => {
  res.json({ ok: true, service: 'DevMind backend', fixerEnabled: FIXER_ENABLED })
})

const RequirementSchema = z.object({
  requirement: z.string().min(5).max(2000),
})

app.post('/api/plan', async (req, res) => {
  const parsed = RequirementSchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: 'Requirement must be at least 5 characters.' })
  }

  try {
    const result = await runPlanner(ai, MODEL, parsed.data.requirement)
    res.json({ ok: true, ...result })
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message })
  }
})

app.post('/api/generate', generateRateLimit, async (req, res) => {
  const parsed = RequirementSchema.safeParse(req.body)
  if (!parsed.success) {
    return res.status(400).json({ ok: false, error: 'Requirement must be at least 5 characters.' })
  }

  const requirement = parsed.data.requirement
  const agents = []
  let apiCalls = 0

  try {
    const planner = await runPlanner(ai, MODEL, requirement)
    apiCalls += 1
    agents.push({ agent: planner.agent, status: planner.status, durationMs: planner.durationMs })

    const coder = await runCoder(ai, MODEL, requirement, planner.plan)
    apiCalls += 1
    agents.push({ agent: coder.agent, status: coder.status, durationMs: coder.durationMs })

    let files = coder.files
    let notes = coder.notes
    let tester = runTester(planner.plan, files)
    agents.push({ agent: tester.agent, status: tester.status, durationMs: tester.durationMs })

    let fixAttempts = 0
    while (FIXER_ENABLED && !tester.passed && fixAttempts < MAX_FIX_ATTEMPTS) {
      fixAttempts += 1
      const fixer = await runFixer(ai, MODEL, requirement, planner.plan, files, tester.failures)
      apiCalls += 1
      agents.push({ agent: fixer.agent, status: fixer.status, durationMs: fixer.durationMs, attempt: fixAttempts })
      files = fixer.files
      notes = fixer.notes

      tester = runTester(planner.plan, files)
      agents.push({ agent: tester.agent, status: tester.status, durationMs: tester.durationMs })
    }

    res.json({
      ok: true,
      requirement,
      plan: planner.plan,
      files,
      notes,
      testReport: { passed: tester.passed, checks: tester.checks, failures: tester.failures },
      fixAttempts,
      fixerEnabled: FIXER_ENABLED,
      agents,
      apiCalls,
    })
  } catch (error) {
    res.status(500).json({ ok: false, error: error.message, agents, apiCalls })
  }
})

app.listen(PORT, () => {
  console.log(`DevMind server running on http://localhost:${PORT}`)
})
