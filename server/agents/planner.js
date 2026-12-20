import { generateWithRetry } from './gemini.js'
import { z } from 'zod'
import { FunctionalTestSchema } from '../testing/schema.js'

export const PlanSchema = z.object({
  appName: z.string(),
  summary: z.string(),
  features: z.array(z.string()).min(1),
  files: z.array(z.string()).min(1),
  acceptanceCriteria: z.array(z.string()).min(1),
  functionalTests: z.array(z.unknown()).max(8).default([]),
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
  Complete examples, every field shown is required for that pattern:
  click-state: {"id":"ft-1","requirement":"count increases","pattern":"click-state","clickSelector":"#incBtn","resultSelector":"#count","expectedText":"1"}
  form-validation: {"id":"ft-2","requirement":"invalid email rejected","pattern":"form-validation","inputSelector":"#email","inputValue":"bad","clickSelector":"#submitBtn","resultSelector":"#msg","expectedText":"Invalid email"}
  list-add-remove: {"id":"ft-3","requirement":"add then remove task","pattern":"list-add-remove","inputSelector":"#taskInput","inputValue":"Buy milk","clickSelector":"#addBtn","removeSelector":".delete-btn","resultSelector":"#taskList li","expectedText":"Buy milk"}
  calculation: {"id":"ft-4","requirement":"adds numbers","pattern":"calculation","inputSelector":"#a","inputValue":"2","secondInputSelector":"#b","secondInputValue":"3","clickSelector":"#calcBtn","resultSelector":"#result","expectedText":"5"}
  unsupported: {"id":"ft-5","requirement":"drag and drop","pattern":"unsupported","expectedText":"n/a"}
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

  let plan
  try {
    plan = PlanSchema.parse(raw)
  } catch {
    throw new Error('Planner returned an incomplete plan. Please try again.')
  }

  const validated = []
  const invalid = []
  for (const t of plan.functionalTests) {
    const parsed = FunctionalTestSchema.safeParse(t)
    if (parsed.success) validated.push(parsed.data)
    else invalid.push({ test: t, errors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) })
  }

  if (invalid.length) {
    // One bounded corrective attempt with the validation errors.
    try {
      const fixResponse = await generateWithRetry(
        ai, model,
        `Fix these functional test definitions. Return JSON array only, complete fields per pattern. Errors: ${JSON.stringify(invalid)}`,
        { systemInstruction: SYSTEM_PROMPT, responseMimeType: 'application/json', temperature: 0.2 }
      )
      const fixed = JSON.parse(fixResponse.text)
      for (const t of Array.isArray(fixed) ? fixed : []) {
        const parsed = FunctionalTestSchema.safeParse(t)
        if (parsed.success) validated.push(parsed.data)
      }
    } catch {
      // fall through to unsupported marking below
    }
    const covered = new Set(validated.map((t) => t.id))
    for (const { test, errors } of invalid) {
      if (!covered.has(test?.id)) {
        validated.push({
          id: test?.id || `ft-invalid-${validated.length + 1}`,
          requirement: test?.requirement || 'Unnamed requirement',
          pattern: 'unsupported',
          expectedText: test?.expectedText || 'n/a',
          reason: `Invalid test definition: ${errors.join('; ')}`,
        })
      }
    }
  }
  plan.functionalTests = validated

  return {
    agent: 'Planner',
    status: 'completed',
    durationMs: Date.now() - startedAt,
    plan,
  }
}
