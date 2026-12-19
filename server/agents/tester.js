// Tester Agent: deterministic static checks. No AI call, so results are
// honest and repeatable. It does NOT run the generated code.
export function runTester(plan, files) {
  const startedAt = Date.now()
  const checks = []
  const byName = Object.fromEntries(files.map((f) => [f.name, f.content]))

  function check(name, passed, detail) {
    checks.push({ name, passed, detail })
  }

  // 1. Every planned file exists and is not empty
  for (const name of plan.files) {
    const content = byName[name]
    check(`File exists: ${name}`, Boolean(content && content.trim().length > 0),
      content ? `${content.length} characters` : 'missing or empty')
  }

  const html = byName['index.html'] || ''
  const css = byName['style.css'] || ''
  const js = byName['script.js'] || ''

  // 2. HTML structure and links
  check('HTML has doctype', /<!doctype html>/i.test(html), '')
  check('HTML links style.css', /style\.css/.test(html), '')
  check('HTML links script.js', /script\.js/.test(html), '')
  check('HTML is responsive (viewport meta)', /name=["']viewport["']/.test(html), '')
  check('No external scripts', !/<script[^>]+src=["']https?:/i.test(html), 'generated apps must be self-contained')

  // 3. JavaScript syntax (parse only, never execute)
  let syntaxOk = true
  let syntaxDetail = ''
  try {
    new Function(js)
  } catch (error) {
    syntaxOk = false
    syntaxDetail = error.message
  }
  check('JavaScript syntax is valid', syntaxOk, syntaxDetail)

  // 4. Every element id used in JS exists in HTML
  const usedIds = [...js.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((m) => m[1])
  const missingIds = [...new Set(usedIds)].filter((id) => !new RegExp(`id=["']${id}["']`).test(html))
  check('All JS element ids exist in HTML', missingIds.length === 0,
    missingIds.length ? `missing: ${missingIds.join(', ')}` : `${new Set(usedIds).size} ids checked`)

  // 5. Safety patterns
  check('No eval()', !/\beval\s*\(/.test(js), '')
  check('No document.write()', !/document\.write\s*\(/.test(js), '')

  // 6. CSS sanity
  const openBraces = (css.match(/\{/g) || []).length
  const closeBraces = (css.match(/\}/g) || []).length
  check('CSS braces are balanced', openBraces === closeBraces, `${openBraces} open, ${closeBraces} close`)

  const failed = checks.filter((c) => !c.passed)

  return {
    agent: 'Tester',
    status: failed.length === 0 ? 'completed' : 'failed',
    durationMs: Date.now() - startedAt,
    passed: failed.length === 0,
    checks,
    failures: failed.map((c) => `${c.name}${c.detail ? `: ${c.detail}` : ''}`),
  }
}
