import { generateWithRetry } from './gemini.js'
import { z } from 'zod'

export const CodeSchema = z.object({
  files: z.array(
    z.object({
      name: z.string(),
      content: z.string().min(1),
    })
  ).min(1),
  notes: z.string().default(''),
})

const SYSTEM_PROMPT = `You are the Coder Agent inside DevMind, a multi-agent software development workspace.
Your job: write a complete, working, single-page web application from the approved development plan.

Rules:
- Output exactly the files listed in the plan, normally index.html, style.css and script.js.
- index.html must link style.css and script.js with relative paths.
- Plain HTML, CSS and JavaScript only. No frameworks, no build step, no external scripts or fonts.
- Implement every feature in the plan. No placeholder buttons, no TODO comments.
- Clean, modern design. Responsive on mobile and desktop.
- Escape user input before inserting it into the DOM. Never use eval.
- The plan may contain functionalTests with selectors like #addBtn and #result. Use exactly those element ids so tests can find them.
- Reply with JSON only, matching this shape:
{
  "files": [
    { "name": "index.html", "content": "..." },
    { "name": "style.css", "content": "..." },
    { "name": "script.js", "content": "..." }
  ],
  "notes": "short summary of what was built"
}`

export async function runCoder(ai, model, requirement, plan) {
  const startedAt = Date.now()

  const response = await generateWithRetry(ai, model, `Requirement: ${requirement}\n\nApproved plan:\n${JSON.stringify(plan, null, 2)}`, {
      systemInstruction: SYSTEM_PROMPT,
      responseMimeType: 'application/json',
      temperature: 0.3,
    })

  let raw
  try {
    raw = JSON.parse(response.text)
  } catch {
    throw new Error('Coder returned invalid JSON')
  }

  const code = CodeSchema.parse(raw)

  return {
    agent: 'Coder',
    status: 'completed',
    durationMs: Date.now() - startedAt,
    files: code.files,
    notes: code.notes,
  }
}
