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


  // 7. querySelector('#id') ids must also exist in HTML
  const selectorIds = [...js.matchAll(/querySelector(?:All)?\(['"]#([\w-]+)['"]\)/g)].map((m) => m[1])
  const missingSelectorIds = [...new Set(selectorIds)].filter(
    (id) => !new RegExp(`id=["']${id}["']`).test(html)
  )
  check('All querySelector ids exist in HTML', missingSelectorIds.length === 0,
    missingSelectorIds.length ? `missing: ${missingSelectorIds.join(', ')}` : `${new Set(selectorIds).size} ids checked`)

  // 8. No duplicate ids in HTML (duplicate ids break getElementById)
  const htmlIds = [...html.matchAll(/\bid=["']([^"']+)["']/g)].map((m) => m[1])
  const duplicateIds = [...new Set(htmlIds.filter((id, i) => htmlIds.indexOf(id) !== i))]
  check('No duplicate element ids', duplicateIds.length === 0,
    duplicateIds.length ? `duplicates: ${duplicateIds.join(', ')}` : `${htmlIds.length} ids checked`)

  // 9. Balanced tags for common container elements
  const containerTags = ['div', 'section', 'main', 'header', 'footer', 'form', 'ul', 'ol', 'table', 'button', 'select', 'textarea']
  const unbalanced = containerTags.filter((tag) => {
    const open = (html.match(new RegExp(`<${tag}(\\s|>)`, 'gi')) || []).length
    const close = (html.match(new RegExp(`</${tag}>`, 'gi')) || []).length
    return open !== close
  })
  check('HTML container tags are balanced', unbalanced.length === 0,
    unbalanced.length ? `unbalanced: ${unbalanced.join(', ')}` : '')

  // 10. No external network calls: generated apps must be self-contained
  const networkPatterns = [
    /\bfetch\s*\(/, /XMLHttpRequest/, /\bWebSocket\s*\(/,
    /(?:src|href)=["']https?:/i, /url\(\s*["']?https?:/i, /@import\s+["']https?:/i,
  ]
  const networkFound = networkPatterns.some((pattern) => pattern.test(js) || pattern.test(html) || pattern.test(css))
  check('No external network calls', !networkFound, networkFound ? 'fetch/XHR/WebSocket/external URL found' : '')

  // 11. No calls to undefined functions (bare calls only, not obj.method())
  const declared = new Set()
  for (const m of js.matchAll(/function\s+([A-Za-z_$][\w$]*)/g)) declared.add(m[1])
  for (const m of js.matchAll(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g)) declared.add(m[1])
  for (const m of js.matchAll(/([A-Za-z_$][\w$]*)\s*:\s*(?:async\s*)?\([^)]*\)\s*=>/g)) declared.add(m[1])
  for (const m of js.matchAll(/class\s+([A-Za-z_$][\w$]*)/g)) declared.add(m[1])
  for (const m of js.matchAll(/(?:^|[\s{;])(?:async\s+|get\s+|set\s+|static\s+)*([A-Za-z_$][\w$]*)\s*\([^)]*\)\s*\{/gm)) declared.add(m[1])
  const builtins = new Set([
    'if', 'for', 'while', 'switch', 'catch', 'return', 'typeof', 'new',
    'parseInt', 'parseFloat', 'isNaN', 'isFinite', 'Number', 'String',
    'Boolean', 'Array', 'Object', 'Date', 'Math', 'JSON', 'Promise',
    'setTimeout', 'setInterval', 'clearTimeout', 'clearInterval',
    'alert', 'confirm', 'prompt', 'encodeURIComponent', 'decodeURIComponent',
    'requestAnimationFrame', 'cancelAnimationFrame', 'getComputedStyle',
    'addEventListener', 'removeEventListener', 'matchMedia', 'scrollTo',
    'fetch', 'eval', 'Function', 'RegExp', 'Error', 'Map', 'Set', 'WeakMap',
    'Symbol', 'BigInt', 'Intl', 'URL', 'URLSearchParams', 'FormData',
    'Blob', 'FileReader', 'Image', 'Audio', 'Option', 'Event', 'CustomEvent',
    'localStorage', 'sessionStorage', 'console',
  ])
  const called = new Set()
  // Skip constructors (new X()) and method definitions inside classes/objects
  const jsNoConstructors = js.replace(/\bnew\s+[A-Za-z_$][\w$]*(?:\.[A-Za-z_$][\w$]*)?\s*\(/g, 'new (')
  for (const m of jsNoConstructors.matchAll(/(?<![\w$.])([A-Za-z_$][\w$]*)\s*\(/g)) called.add(m[1])
  const undefinedCalls = [...called].filter((name) => !declared.has(name) && !builtins.has(name))
  check('No calls to undefined functions', undefinedCalls.length === 0,
    undefinedCalls.length ? `undefined: ${undefinedCalls.join(', ')}` : `${called.size} calls checked`)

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
