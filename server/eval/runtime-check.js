// Runtime check: actually loads the generated app in a real browser
// (Microsoft Edge via playwright-core, so no big Chromium download)
// and collects page errors. This runs only in eval, never on the
// live server.
import { chromium } from 'playwright-core'

function buildStandaloneHtml(files) {
  const byName = Object.fromEntries(files.map((f) => [f.name, f.content]))
  let html = byName['index.html'] || ''
  const css = byName['style.css'] || ''
  const js = byName['script.js'] || ''

  // Inline the CSS and JS so the single page works on its own
  html = html.replace(/<link[^>]*style\.css[^>]*>/i, `<style>${css}</style>`)
  html = html.replace(/<script[^>]*script\.js[^>]*><\/script>/i, `<script>${js}</script>`)
  return html
}

export async function checkRuntime(files) {
  const errors = []
  let browser
  try {
    // Use the Edge browser already installed on Windows
    browser = await chromium.launch({ channel: 'msedge', headless: true })
  } catch {
    browser = await chromium.launch({ headless: true })
  }

  try {
    const page = await browser.newPage()
    page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(`console.error: ${message.text()}`)
    })

    await page.setContent(buildStandaloneHtml(files), { waitUntil: 'load' })
    await page.waitForTimeout(1000)

    return { passed: errors.length === 0, errors }
  } finally {
    await browser.close()
  }
}
