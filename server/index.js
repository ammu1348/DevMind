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
  const fetchProject = deps.fetchProject ?? (async (req, projectId) => {
    const token = (req.headers.authorization || '').slice(7)
    const res = await fetch(
      `${process.env.SUPABASE_URL}/rest/v1/projects?id=eq.${projectId}&select=*`,
      { headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } }
    )
    if (!res.ok) return null
    const rows = await res.json()
    return rows[0] || null
  })
  const fetchLatestVersion = deps.fetchLatestVersion ?? (async (req, projectId) => {
    const token = (req.headers.authorization || '').slice(7)
    const res = await fetch(
      `${process.env.SUPABASE_URL}/rest/v1/project_versions?project_id=eq.${projectId}&select=*&order=version_number.desc&limit=1`,
      { headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } }
    )
    if (!res.ok) throw new Error('Could not load version history')
    return (await res.json())[0] || null
  })
  const fetchVersion = deps.fetchVersion ?? (async (req, projectId, versionNumber) => {
    const token = (req.headers.authorization || '').slice(7)
    const res = await fetch(
      `${process.env.SUPABASE_URL}/rest/v1/project_versions?project_id=eq.${projectId}&version_number=eq.${versionNumber}&select=*`,
      { headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } }
    )
    if (!res.ok) return null
    return (await res.json())[0] || null
  })
  const insertVersion = deps.insertVersion ?? (async (req, version, expectedBaseVersion) => {
    const token = (req.headers.authorization || '').slice(7)
    for (let attempt = 0; attempt < 3; attempt++) {
      const listRes = await fetch(
        `${process.env.SUPABASE_URL}/rest/v1/project_versions?project_id=eq.${version.project_id}&select=version_number&order=version_number.desc&limit=1`,
        { headers: { apikey: process.env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } }
      )
      if (!listRes.ok) throw new Error('Could not load version history')
      const rows = await listRes.json()
      const currentLatest = rows[0]?.version_number || 0
      if (expectedBaseVersion !== undefined && currentLatest !== expectedBaseVersion) {
        const conflict = new Error('This project changed since you opened it. Reload before editing.')
        conflict.status = 409
        throw conflict
      }
      const next = currentLatest + 1
      const res = await fetch(`${process.env.SUPABASE_URL}/rest/v1/project_versions`, {
        method: 'POST',
        headers: {
          apikey: process.env.SUPABASE_ANON_KEY,
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
        },
        body: JSON.stringify({ ...version, version_number: next }),
      })
      if (res.ok) return (await res.json())[0]
      if (res.status !== 409) throw new Error('Could not save version')
      // 409: concurrent version creation, retry with a fresh number
    }
    throw new Error('Could not save version after retries')
  })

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
      res.status(error.status || 500).json({ ok: false, error: error.message, agents, apiCalls })
    }
  })

  const EditSchema = z.object({
    projectId: z.string().uuid(),
    prompt: z.string().min(3).max(2000),
    baseVersionNumber: z.number().int().min(0).optional(),
  })

  // Follow-up editing of a saved project the user owns (RLS-checked).
  app.post('/api/edit', auth, generateRateLimit, async (req, res) => {
    const parsed = EditSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Invalid project id or prompt.' })
    }
    const { projectId, prompt, baseVersionNumber } = parsed.data
    const agents = []
    let apiCalls = 0
    try {
      const project = await fetchProject(req, projectId)
      if (!project || project.user_id !== req.user.id) {
        return res.status(404).json({ ok: false, error: 'Project not found.' })
      }
      let latest = await fetchLatestVersion(req, projectId)
      const hadNoHistory = !latest
      if (!latest) {
        // Capture the original application as version 1 before modifying it.
        try {
          latest = await insertVersion(req, {
            project_id: projectId, user_id: req.user.id,
            prompt: 'Initial version', requirements: project.requirement,
            files: project.files, plan: project.plan,
            test_results: project.test_report?.checks || [],
            repair_report: null,
          }, 0)
        } catch (error) {
          if (error.status !== 409) throw error
          // Another request created the initial version first; use theirs.
          latest = await fetchLatestVersion(req, projectId)
          if (!latest) throw error
        }
      }
      if (baseVersionNumber !== undefined && !(hadNoHistory && baseVersionNumber === 0) && baseVersionNumber !== latest.version_number) {
        return res.status(409).json({
          ok: false,
          error: 'This project changed since you opened it. Reload before editing.',
          latestVersionNumber: latest.version_number,
        })
      }
      const accumulated = `${latest.requirements || project.requirement}\nFollow-up change: ${prompt}`
      const existingCode = (latest.files || [])
        .map((f) => `--- ${f.name} ---\n${f.content}`).join('\n\n')
      const requirement = `${accumulated}\nPreserve every existing feature and earlier follow-up change unless explicitly removed.\n\nExisting source files to modify (targeted changes, keep what works):\n${existingCode}`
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
      if (!tester.passed) {
        return res.status(422).json({
          ok: false, draft: true,
          error: 'Edit did not pass required static checks. Previous accepted version preserved.',
          files: repair.files, testReport: { passed: false, checks: tester.checks, failures: tester.failures },
          repairReport: repair.report, agents, apiCalls,
          verification: 'static only in production; runtime/functional offline',
        })
      }
      const version = await insertVersion(req, {
        project_id: projectId,
        user_id: req.user.id,
        prompt, requirements: accumulated,
        files: repair.files,
        plan: planner.plan,
        test_results: tester.checks,
        repair_report: repair.report,
      }, latest.version_number)
      res.json({
        ok: true, requirement: project.requirement, plan: planner.plan,
        files: repair.files, notes: repair.notes,
        testReport: { passed: tester.passed, checks: tester.checks, failures: tester.failures },
        fixAttempts, repairReport: repair.report, version,
        verification: 'static only in production; runtime/functional offline',
        agents, apiCalls,
      })
    } catch (error) {
      res.status(error.status || 500).json({ ok: false, error: error.message, agents, apiCalls })
    }
  })

  const RestoreSchema = z.object({
    projectId: z.string().uuid(),
    versionNumber: z.number().int().positive(),
  })

  app.post('/api/restore', auth, async (req, res) => {
    const parsed = RestoreSchema.safeParse(req.body)
    if (!parsed.success) {
      return res.status(400).json({ ok: false, error: 'Invalid project id or version.' })
    }
    const { projectId, versionNumber } = parsed.data
    try {
      const project = await fetchProject(req, projectId)
      if (!project || project.user_id !== req.user.id) {
        return res.status(404).json({ ok: false, error: 'Project not found.' })
      }
      const target = await fetchVersion(req, projectId, versionNumber)
      if (!target) {
        return res.status(404).json({ ok: false, error: 'Version not found.' })
      }
      const currentLatest = await fetchLatestVersion(req, projectId)
      const version = await insertVersion(req, {
        project_id: projectId, user_id: req.user.id,
        prompt: `Restore of version ${versionNumber}`,
        requirements: target.requirements || project.requirement,
        files: target.files, plan: target.plan,
        test_results: target.test_results || [],
        repair_report: target.repair_report || null,
      }, currentLatest?.version_number || 0)
      res.json({
        ok: true, version,
        requirement: target.requirements || project.requirement,
        plan: target.plan, files: target.files,
        testReport: {
          passed: (target.test_results || []).length > 0 && (target.test_results || []).every((c) => c.passed),
          checks: target.test_results || [],
          failures: (target.test_results || []).filter((c) => !c.passed).map((c) => c.name),
        },
      })
    } catch (error) {
      res.status(error.status || 500).json({ ok: false, error: error.message })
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
