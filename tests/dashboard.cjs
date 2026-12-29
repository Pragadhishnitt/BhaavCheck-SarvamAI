const assert = require('node:assert/strict')
const { chromium } = require('playwright')
async function test() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  try {
    const p = await browser.newPage({ viewport: { width: 375, height: 860 } })
    const errors = []
    p.on('pageerror', (e) => errors.push(e.message))
    let mode = 'progress',
      captured = '2026-01-01T00:00:00Z'
    const languages = {
      ta: 'Tamil',
      te: 'Telugu',
      en: 'English',
      hi: 'Hindi',
      kn: 'Kannada',
      ml: 'Malayalam',
      bn: 'Bengali',
      mr: 'Marathi',
      gu: 'Gujarati',
      pa: 'Punjabi',
      od: 'Odia',
    }
    await p.route('**/*', (r) => {
      const path = new URL(r.request().url()).pathname
      if (path === '/api/results') {
        if (mode === 'judge' && r.request().headers().authorization !== 'Bearer ' + 'x'.repeat(42))
          return r.fulfill({ status: 401, json: {} })
        const rows =
          mode !== 'progress'
            ? [
                {
                  lang: 'ta',
                  target: 'sad',
                  sessions: 10,
                  votes: 10,
                  recognized: 5,
                  breakdown: { neutral: 5, sad: 5 },
                },
              ]
            : [{ lang: 'ta', sessions: 1, votes: 15 }]
        return r.fulfill({ json: { mode, languages, rows, captured, approved: [] } })
      }
      if (path === '/' || path.startsWith('/static/'))
        return r.fulfill({ path: 'dashboard' + (path === '/' ? '/static/index.html' : path) })
      return r.abort()
    })
    await p.goto('https://report.invalid/')
    await p.getByText('15 votes').waitFor()
    assert.equal(await p.locator('article').count(), 11)
    assert(!/sad|neutral/i.test(await p.innerText('main')))
    mode = 'public_results'
    await p.reload()
    await p.getByText('50.0%').waitFor()
    assert.equal(await p.locator('form').isVisible(), false)
    assert.equal(await p.locator('#leave').isVisible(), false)
    assert.equal(await p.locator('#language option').count(), 11)
    captured = '2026-01-02T00:00:00Z'
    await p.click('#refresh')
    await p.waitForFunction((expected) => latest.captured === expected, captured)
    const download = p.waitForEvent('download')
    await p.getByText('Export this language ↓').click()
    const file = await download
    assert.equal(
      JSON.parse(require('node:fs').readFileSync(await file.path(), 'utf8')).captured,
      captured,
    )
    await p.selectOption('#language', 'hi')
    await p.click('#refresh')
    assert.equal(await p.inputValue('#language'), 'hi')
    mode = 'judge'
    await p.reload()
    const submit = 'button[type=submit]'
    await p.fill('input', 'short')
    await p.click(submit)
    await p.getByText('Paste the complete invitation code.').waitFor()
    await p.fill('input', 'y'.repeat(42))
    await p.click('#reveal')
    assert.equal(await p.getAttribute('input', 'type'), 'text')
    await p.click(submit)
    await p.getByText(/Code not accepted/).waitFor()
    assert.equal(await p.getAttribute('input', 'type'), 'password')
    assert.equal(await p.inputValue('input'), '')
    assert.equal(await p.innerText('#report'), '')
    for (const width of [375, 1280]) {
      await p.setViewportSize({ width, height: 860 })
      assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      if (process.env.TEST_SCREEN)
        await p.screenshot({ path: process.env.TEST_SCREEN + width + '.png' })
    }
    await p.fill('input', 'x'.repeat(42))
    await p.click(submit)
    await p.getByText('50.0%').waitFor()
    await p.click('summary')
    await p.getByText('neutral · 5').waitFor()
    await p.selectOption('#language', 'kn')
    assert.equal(await p.getByText('Awaiting sufficient evidence').count(), 5)
    await p.click('#leave')
    assert.equal(await p.innerText('#report'), '')
    assert.deepEqual(errors, [])
    console.log('Dashboard isolation, access, counts and drill-down passed')
  } finally {
    await browser.close()
  }
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
