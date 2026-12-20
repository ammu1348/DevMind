// Functional browser testing v2: targeted resultSelector assertions,
// before/after state checks, condition-based waits, no substring luck.
import { chromium } from 'playwright-core'
import { z } from 'zod'
import { buildStandaloneHtml } from './runtime.js'
import { FunctionalTestSchema } from './schema.js'

async function resultState(page, test) {
  if (!test.resultSelector) return null
  return page.evaluate((sel) => {
    const els = [...document.querySelectorAll(sel)]
    return {
      count: els.length,
      texts: els.map((el) => (el.innerText || el.textContent || '').trim()),
    }
  }, test.resultSelector)
}

function matches(state, expectedText) {
  if (!state) return false
  // Exact text match on the targeted element: "5" must not match "50".
  // For lists, an item whose exact text equals expected also matches.
  return state.texts.some((t) => t === expectedText || t.split('\n').map((s) => s.trim()).includes(expectedText))
}

async function waitForMatch(page, test, timeoutMs = 3000) {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const state = await resultState(page, test)
    if (matches(state, test.expectedText)) return state
    await page.waitForTimeout(100)
  }
  return resultState(page, test)
}

async function runOne(page, test) {
  if (test.pattern === 'unsupported') return { status: 'unsupported', actual: 'Pattern not supported yet' }

  const before = await resultState(page, test)
  const existedBefore = matches(before, test.expectedText)

  if (test.inputSelector) await page.fill(test.inputSelector, test.inputValue)
  if (test.secondInputSelector) await page.fill(test.secondInputSelector, test.secondInputValue)
  await page.click(test.clickSelector)

  const after = await waitForMatch(page, test)
  if (!matches(after, test.expectedText)) {
    return { status: 'failed', actual: `result ${test.resultSelector} = ${JSON.stringify(after?.texts)}, expected exact "${test.expectedText}"` }
  }
  if (existedBefore && JSON.stringify(before) === JSON.stringify(after)) {
    return { status: 'failed', actual: 'Expected result already existed before interaction and nothing changed' }
  }

  if (test.pattern === 'list-add-remove') {
    await page.click(test.removeSelector)
    const started = Date.now()
    let state = await resultState(page, test)
    while (matches(state, test.expectedText) && Date.now() - started < 3000) {
      await page.waitForTimeout(100)
      state = await resultState(page, test)
    }
    if (matches(state, test.expectedText)) {
      return { status: 'failed', actual: 'Item still present after remove' }
    }
  }
  return { status: 'passed', actual: `result ${test.resultSelector} matched exact "${test.expectedText}"` }
}

export async function runFunctionalTests(files, definitions) {
  const parsed = z.array(FunctionalTestSchema).safeParse(definitions)
  if (!parsed.success) {
    return definitions.map((d) => ({
      id: d.id || 'unknown', type: 'functional', requirement: d.requirement || '',
      expected: d.expectedText || '',
      actual: `Invalid test definition rejected: ${parsed.error.issues[0]?.message || 'schema error'}`,
      status: 'unsupported', durationMs: 0,
    }))
  }

  let browser
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true })
  } catch {
    try {
      browser = await chromium.launch({ headless: true })
    } catch (error) {
      return parsed.data.map((d) => ({
        id: d.id, type: 'functional', requirement: d.requirement,
        expected: d.expectedText, actual: `Browser unavailable: ${error.message}`,
        status: 'not-executed', durationMs: 0,
      }))
    }
  }

  const results = []
  try {
    for (const test of parsed.data) {
      const started = Date.now()
      const context = await browser.newContext({ serviceWorkers: 'block' })
      const page = await context.newPage()
      page.setDefaultTimeout(5000)
      await page.route('**/*', (route) => {
        const url = route.request().url()
        return url.startsWith('data:') || url.startsWith('about:')
          ? route.continue() : route.abort()
      })
      try {
        await page.setContent(buildStandaloneHtml(files), { waitUntil: 'load', timeout: 10000 })
        const outcome = await runOne(page, test)
        results.push({
          id: test.id, type: 'functional', requirement: test.requirement,
          expected: test.expectedText, actual: outcome.actual,
          status: outcome.status, durationMs: Date.now() - started,
        })
      } catch (error) {
        results.push({
          id: test.id, type: 'functional', requirement: test.requirement,
          expected: test.expectedText, actual: error.message.split('\n')[0],
          status: 'failed', durationMs: Date.now() - started,
        })
      } finally {
        await context.close()
      }
    }
  } finally {
    await browser.close()
  }
  return results
}

// Unsupported and not-executed never count as passed.
export function summarizeFunctional(results) {
  return {
    total: results.length,
    passed: results.filter((r) => r.status === 'passed').length,
    failed: results.filter((r) => r.status === 'failed').length,
    unsupported: results.filter((r) => r.status === 'unsupported').length,
    notExecuted: results.filter((r) => r.status === 'not-executed').length,
  }
}
