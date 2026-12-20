import test from 'node:test'
import assert from 'node:assert/strict'
import { runTester } from '../agents/tester.js'

const plan = { files: ['index.html', 'style.css', 'script.js'] }
const files = (js) => [
  { name: 'index.html', content: '<!doctype html><meta name="viewport" content="width=device-width"><link href="style.css"><script src="script.js"></script><div id="app"></div>' },
  { name: 'style.css', content: 'body { margin: 0; }' },
  { name: 'script.js', content: js },
]
const undefinedCheck = (js) =>
  runTester(plan, files(js)).checks.find((c) => c.name === 'No calls to undefined functions')

test('comment text is not a function call', () => {
  const check = undefinedCheck('// Handle Actions (Edit / Delete)\nconst x = 1')
  assert.equal(check.passed, true, check.detail)
})

test('string text is not a function call', () => {
  const check = undefinedCheck('const label = "Actions (Edit / Delete)"')
  assert.equal(check.passed, true, check.detail)
})

test('genuinely undefined function is still caught', () => {
  const check = undefinedCheck('missingFn()')
  assert.equal(check.passed, false)
  assert.match(check.detail, /missingFn/)
})

test('declared function call passes', () => {
  const check = undefinedCheck('function render() {}\nrender()')
  assert.equal(check.passed, true, check.detail)
})
