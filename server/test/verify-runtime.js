// Phase 1B local verification: run with node test/verify-runtime.js
import { runRuntimeTests } from '../testing/runtime.js'

const cases = [
  ['working app', [
    { name: 'index.html', content: '<html><body><h1>Hi</h1><link rel="stylesheet" href="style.css"><script src="script.js"></script></body></html>' },
    { name: 'style.css', content: 'body{font-family:sans-serif}' },
    { name: 'script.js', content: 'console.log("ok")' },
  ], 'passed'],
  ['blank page', [
    { name: 'index.html', content: '<html><body></body></html>' },
    { name: 'style.css', content: '' },
    { name: 'script.js', content: '' },
  ], 'failed'],
  ['javascript exception', [
    { name: 'index.html', content: '<html><body><h1>Hi</h1><script src="script.js"></script></body></html>' },
    { name: 'style.css', content: '' },
    { name: 'script.js', content: 'throw new Error("boom")' },
  ], 'failed'],
  ['blocked network request', [
    { name: 'index.html', content: '<html><body><h1>Hi</h1><script src="script.js"></script></body></html>' },
    { name: 'style.css', content: '' },
    { name: 'script.js', content: 'fetch("https://example.com").catch(()=>{})' },
  ], 'failed'],
]

for (const [name, files, expected] of cases) {
  const results = await runRuntimeTests(files)
  const overall = results.every((r) => r.status === 'passed') ? 'passed'
    : results.some((r) => r.status === 'not-executed') ? 'not-executed' : 'failed'
  console.log(`${name}: got ${overall}, expected ${expected} ${overall === expected ? 'OK' : 'MISMATCH'}`)
  for (const r of results) console.log(`  ${r.id} ${r.status} - ${r.actual}`)
}
