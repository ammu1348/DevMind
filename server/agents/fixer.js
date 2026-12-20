import { generateWithRetry } from './gemini.js'
import { CodeSchema } from './coder.js'

const SYSTEM_PROMPT = `You are the Fixer Agent inside DevMind, a multi-agent software development workspace.
Your job: fix the validation failures in a generated web application without breaking what already works.

Rules:
- Fix only the listed failures. Keep every working feature.
- Each failure has an id, expected and actual behaviour. Target that exact problem; do not regenerate unrelated parts.
- Return the complete set of files, normally index.html, style.css and script.js.
- Plain HTML, CSS and JavaScript only. No frameworks, no external scripts or fonts.
- Escape user input before inserting it into the DOM. Never use eval.
- Reply with JSON only, matching this shape:
{
  "files": [
    { "name": "index.html", "content": "..." },
    { "name": "style.css", "content": "..." },
    { "name": "script.js", "content": "..." }
  ],
  "notes": "short summary of what was fixed"
}`

export async function runFixer(ai, model, requirement, plan, files, failures) {
  const startedAt = Date.now()

  const response = await generateWithRetry(ai, model, [
      `Requirement: ${requirement}`,
      `\nApproved plan:\n${JSON.stringify(plan, null, 2)}`,
      `\nValidation failures to fix:\n${failures.map((f) => typeof f === 'string' ? `- ${f}` : `- [${f.id}] (${f.type}) requirement: ${f.requirement} | expected: ${f.expected} | actual: ${f.actual}`).join('\n')}`,
      `\nCurrent files:\n${JSON.stringify(files, null, 2)}`,
    ].join('\n'), {
      systemInstruction: SYSTEM_PROMPT,
      responseMimeType: 'application/json',
      temperature: 0.2,
    })

  let raw
  try {
    raw = JSON.parse(response.text)
  } catch {
    throw new Error('Fixer returned invalid JSON')
  }

  const code = CodeSchema.parse(raw)

  return {
    agent: 'Fixer',
    status: 'completed',
    durationMs: Date.now() - startedAt,
    files: code.files,
    notes: code.notes,
  }
}
