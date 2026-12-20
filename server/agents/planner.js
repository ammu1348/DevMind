import { generateWithRetry } from './gemini.js'
import { z } from 'zod'
import { FunctionalTestSchema } from '../testing/schema.js'

export const PlanSchema = z.object({
  appName: z.string(),
  summary: z.string(),
  features: z.array(z.string()).min(1),
  files: z.array(z.string()).min(1),
  acceptanceCriteria: z.array(z.string()).min(1),
  functionalTests: z.array(FunctionalTestSchema).max(8).default([]),
})

const SYSTEM_PROMPT = `You are the Planner Agent inside DevMind, a multi-agent software development workspace.
Your job: turn a user's natural-language requirement into a clear development plan for a small, single-page web application built with plain HTML, CSS and JavaScript.

Rules:
- Plan only what the user asked for. Do not add login, payments or a backend unless asked.
- Files must be a small set, normally index.html, style.css and script.js.
- Features must be concrete and testable.
- Acceptance criteria must describe what a user can see or do when the app works.
- Also give functionalTests: structured tests using only these patterns:
  click-state, form-validation, list-add-remove, calculation.
  Use simple id selectors like #addBtn, #taskInput, #result.
  The Coder must use exactly those ids. Anything else: pattern unsupported.
  resultSelector points at the element that shows the result, expectedText is its exact text after the action.
- Reply with JSON only, matching this shape:
{
  "appName": "string",
  "summary": "string",
  "features": ["string"],
  "files": ["index.html", "style.css", "script.js"],
  "acceptanceCriteria": ["string"],
  "functionalTests": [{"id": "ft-1", "requirement": "string", "pattern": "click-state", "clickSelector": "#btn", "resultSelector": "#count", "expectedText": "1"}]
}`

export async function runPlanner(ai, model, requirement) {
  const startedAt = Date.now()

  const response = await generateWithRetry(ai, model, `Requirement: ${requirement}`, {
      systemInstruction: SYSTEM_PROMPT,
      responseMimeType: 'application/json',
      temperature: 0.4,
    })

  let raw
  try {
    raw = JSON.parse(response.text)
  } catch {
    throw new Error('Planner returned invalid JSON')
  }

  const plan = PlanSchema.parse(raw)

  return {
    agent: 'Planner',
    status: 'completed',
    durationMs: Date.now() - startedAt,
    plan,
  }
}
