// Guest Studio has its own entry point. Never contact a hosted report or AI provider.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const fs = require('node:fs')

const languages = {
  ta: 'Tamil',
  en: 'English',
  hi: 'Hindi',
  te: 'Telugu',
  ml: 'Malayalam',
  kn: 'Kannada',
  bn: 'Bengali',
  mr: 'Marathi',
  gu: 'Gujarati',
  pa: 'Punjabi',
  od: 'Odia',
}
const captured = '2026-01-01T12:00:00Z'
const rows = ['happy', 'sad', 'angry', 'fear', 'neutral'].map((target) => ({
  lang: 'ta',
  target,
  votes: 50,
  sessions: 12,
  recognized: 10,
  research_ready: true,
  breakdown: { happy: 10, sad: 10, angry: 10, fear: 10, neutral: 10, unsure: 0 },
}))
const report = {
  languages,
  snapshot: '01234567890123456789',
  results: { rows, captured },
  progress: {
    rows: Object.keys(languages).map((lang) => ({
      lang,
      votes: lang === 'ta' ? 250 : 0,
      sessions: lang === 'ta' ? 12 : 0,
    })),
    captured,
  },
}

async function test() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 760 } })
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    let offline = true
    await page.route('**/*', (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        path = url.pathname
      if (req.method() !== 'GET' || url.hostname !== 'guest.invalid') {
        errors.push('Unexpected request ' + path)
        return route.abort()
      }
      if (path === '/api/explore')
        return offline ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: report })
      if (path === '/api/explore/usage') return route.fulfill({ json: { calls: 0 } })
      if (path === '/static/samples/library.json') return route.fulfill({ json: [] })
      if (path === '/explore') return route.fulfill({ path: 'app/static/explore.html' })
      if (/^\/static\/[a-z-]+\.(js|css|svg)$/.test(path))
        return route.fulfill({ path: 'app' + path })
      return route.abort()
    })
    await page.goto('https://guest.invalid/explore#emotions')
    await page.getByText(/Reports unavailable/).waitFor()
    assert(await page.locator('#units').isDisabled())
    offline = false
    await page.click('#reload')
    const mode = (key) => page.locator('[data-mode="' + key + '"]')
    await page.waitForSelector('svg.matrix')
    assert.equal(await mode('matrix').getAttribute('aria-pressed'), 'true')
    const cell = page.locator('svg [aria-label^="Sad heard as Neutral"]')
    await cell.press('Enter')
    assert.match(await page.innerText('#cellInfo'), /10 of 50 votes/)
    await page.click('#units')
    assert.equal(await cell.locator('text').textContent(), '20.0%')
    for (const key of ['flow', 'matrix']) {
      await mode(key).click()
      assert.equal(await mode(key).getAttribute('aria-pressed'), 'true')
      for (const width of [320, 375, 768, 1024, 1350]) {
        await page.setViewportSize({ width, height: 810 })
        await page.waitForFunction(() => {
          const svg = document.querySelector('#plot svg')
          const { width, height } = svg.viewBox.baseVal
          const box = svg.getBBox()
          return (
            box.x >= 0 &&
            box.y >= 0 &&
            box.x + box.width <= width &&
            box.y + box.height <= height &&
            svg.parentElement.scrollWidth <= svg.parentElement.clientWidth
          )
        })
      }
      const pending = page.waitForEvent('download')
      await page.click('#svg')
      const file = await pending
      const content = fs.readFileSync(await file.path(), 'utf8')
      assert(content.includes(report.snapshot))
      assert(!content.includes('NaN'))
    }
    await mode('table').click()
    assert.equal(await page.locator('#plot tr').count(), 6)
    await page.selectOption('#language', 'kn')
    await page.getByText('No eligible votes yet for Kannada.').waitFor()
    assert(await page.locator('#csv').isDisabled())
    await page.setViewportSize({ width: 320, height: 760 })
    for (const key of [
      'results',
      'research',
      'library',
      'review',
      'create',
      'scenes',
      'findings',
    ]) {
      await page.click('nav a[href="#' + key + '"]')
      await page.waitForSelector('#view-' + key + ':visible')
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        key + ' overflowed',
      )
    }
    assert.deepEqual(errors, [])
    console.log(
      'Guest navigation, report recovery, matrix, flow, keyboard inspection and export passed.',
    )
  } finally {
    await browser.close()
  }
}
test().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
