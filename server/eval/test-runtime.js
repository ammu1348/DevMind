// Quick self-test for the runtime check, no Gemini call needed.
// Usage: node eval/test-runtime.js
import { checkRuntime } from './runtime-check.js'

const good = [
  { name: 'index.html', content: '<!DOCTYPE html><html><head><link rel="stylesheet" href="style.css"></head><body><button id="b">Hi</button><script src="script.js"></script></body></html>' },
  { name: 'style.css', content: 'body{font-family:sans-serif}' },
  { name: 'script.js', content: "document.getElementById('b').textContent = 'Works'" },
]

const bad = [
  { name: 'index.html', content: '<!DOCTYPE html><html><head><link rel="stylesheet" href="style.css"></head><body><div id="a"></div><script src="script.js"></script></body></html>' },
  { name: 'style.css', content: 'body{margin:0}' },
  { name: 'script.js', content: "document.getElementById('missing').textContent = 'boom'" },
]

console.log('GOOD app:', await checkRuntime(good))
console.log('BAD app:', await checkRuntime(bad))
