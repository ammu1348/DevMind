// Reusable runtime testing: loads the generated app in a real browser.
// Offline/local only for now; the live Render backend must not run
// Chromium. A future worker service can call this same interface.
import { chromium } from 'playwright-core'

export function buildStandaloneHtml(files) {
  const byName = Object.fromEntries(files.map((f) => [f.name, f.content]))
  let html = byName['index.html'] || ''
  const css = byName['style.css'] || ''
  const js = byName['script.js'] || ''
  html = html.replace(/<link[^>]*style\.css[^>]*>/i, `<style>${css}</style>`)
  html = html.replace(/<script[^>]*script\.js[^>]*><\/script>/i, `<script>${js}</script>`)
  return html
}

export async function runRuntimeTests(files, { timeoutMs = 10000 } = {}) {
  const started = Date.now()
  const errors = []
  let browser
  try {
    browser = await chromium.launch({ channel: 'msedge', headless: true })
  } catch {
    try {
      browser = await chromium.launch({ headless: true })
    } catch (error) {
      return [{
        id: 'runtime-browser', type: 'runtime', status: 'not-executed',
        expected: 'Browser available for runtime testing',
        actual: `Browser unavailable: ${error.message}`,
        durationMs: Date.now() - started,
      }]
    }
  }

  try {
    const context = await browser.newContext()
    const page = await context.newPage()
    page.setDefaultTimeout(timeoutMs)
    // Block all network: generated code must not call out during tests
    await page.route('**/*', (route) => {
      const url = route.request().url()
      if (url.startsWith('data:') || url.startsWith('about:')) return route.continue()
      errors.push(`network-blocked: ${url}`)
      return route.abort()
    })
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console.error: ${message.text()}`)
    })

    await page.setContent(buildStandaloneHtml(files), { waitUntil: 'load', timeout: timeoutMs })
    await page.waitForTimeout(1000)

    const bodyText = await page.evaluate(() => document.body?.innerText?.trim() || '')
    const visibleElements = await page.evaluate(() =>
      [...document.body.querySelectorAll('*')].filter((el) => {
        const rect = el.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0
      }).length)

    return [
      {
        id: 'runtime-no-errors', type: 'runtime',
        status: errors.length === 0 ? 'passed' : 'failed',
        expected: 'Zero pageerror/console.error in 1s, no network calls',
        actual: errors.length === 0 ? 'No errors' : errors.join('; '),
        durationMs: Date.now() - started,
      },
      {
        id: 'runtime-visible-content', type: 'runtime',
        status: bodyText.length > 0 || visibleElements > 0 ? 'passed' : 'failed',
        expected: 'Page shows visible content (not blank)',
        actual: `body text ${bodyText.length} chars, ${visibleElements} visible elements`,
        durationMs: Date.now() - started,
      },
    ]
  } catch (error) {
    return [{
      id: 'runtime-load', type: 'runtime', status: 'failed',
      expected: 'App loads within timeout',
      actual: error.message,
      durationMs: Date.now() - started,
    }]
  } finally {
    await browser.close()
  }
}
