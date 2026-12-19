import { generateWithRetry } from './gemini.js'
import { z } from 'zod'

export const PlanSchema = z.object({
  appName: z.string(),
  summary: z.string(),
  features: z.array(z.string()).min(1),
  files: z.array(z.string()).min(1),
  acceptanceCriteria: z.array(z.string()).min(1),
})

const SYSTEM_PROMPT = `You are the Planner Agent inside DevMind, a multi-agent software development workspace.
Your job: turn a user's natural-language requirement into a clear development plan for a small, single-page web application built with plain HTML, CSS and JavaScript.

Rules:
- Plan only what the user asked for. Do not add login, payments or a backend unless asked.
- Files must be a small set, normally index.html, style.css and script.js.
- Features must be concrete and testable.
- Acceptance criteria must describe what a user can see or do when the app works.
- Reply with JSON only, matching this shape:
{
  "appName": "string",
  "summary": "string",
  "features": ["string"],
  "files": ["index.html", "style.css", "script.js"],
  "acceptanceCriteria": ["string"]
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
