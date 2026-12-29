// Render a private invitation without contacting the study or sharing any recording.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const { silentWav } = require('./fixtures/audio.cjs')

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  try {
    const page = await browser.newPage({ viewport: { width: 320, height: 700 } })
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    const token = 'x'.repeat(43)
    const items = [
      { target: 'draft1', kind: 'draft', wording: 'சோதனை', reference: 'Test' },
      { target: 'clip1', kind: 'clip', wording: 'சோதனை', emotion: 'happy' },
    ]
    const saved = []
    let interrupt = true
    await page.route('**/*', (route) => {
      const request = route.request()
      const { hostname, pathname } = new URL(request.url())
      if (hostname !== 'review.invalid') return route.abort()
      if (pathname === '/review') return route.fulfill({ path: 'voter/listener/review.html' })
      if (pathname === '/listen-review.js')
        return route.fulfill({ path: 'voter/listener/review.js' })
      if (pathname.startsWith('/listen/'))
        return route.fulfill({ path: 'voter/listener/' + pathname.split('/').at(-1) })
      if (pathname !== '/api/review') return route.abort()
      assert.equal(request.headers()['x-invitation'], token)
      const body = request.postDataJSON()
      if (body.operation === 'audio')
        return route.fulfill({ contentType: 'audio/wav', body: silentWav() })
      if (body.operation === 'save') {
        saved.push(body)
        items.find((item) => item.target === body.target).decision = body.decision
        return route.fulfill({ json: { saved: true } })
      }
      if (saved.length && interrupt) {
        interrupt = false
        return route.fulfill({ status: 503 })
      }
      return route.fulfill({ json: { language: 'ta-IN', items } })
    })
    const url = 'https://review.invalid/review'
    await page.goto(url)
    await page.getByText(/Open your private invitation/).waitFor()
    await page.goto(url + '#invite=' + token)
    await page.waitForSelector('form:visible')
    assert.equal(page.url(), url)
    assert.equal(await page.innerText('#position'), 'Tamil · 1 of 2')
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.check('input[type=checkbox]')
    await page.click('.revise')
    await page.getByText(/describe the change/).waitFor()
    assert.equal(saved.length, 0)
    await page.fill('textarea', 'Check the wording')
    await page.click('.revise')
    await page.waitForSelector('#retry:visible')
    assert(await page.locator('form').isHidden())
    await page.click('#retry')
    await page.waitForSelector('audio:visible')
    assert.equal(await page.innerText('#position'), 'Tamil · 2 of 2')
    assert.equal(await page.inputValue('textarea'), '')
    const approve = page.getByRole('button', { name: 'Approve' })
    assert(await approve.isDisabled())
    await page.locator('audio').evaluate((audio) => audio.play())
    await page.check('input[type=checkbox]')
    await approve.click()
    await page.getByText('Review complete').waitFor()
    assert(await page.locator('#copyCheck').isHidden())
    assert.equal(await page.innerText('#position'), 'Tamil')
    assert.deepEqual(
      saved.map((item) => item.decision),
      ['revise', 'approved'],
    )
    assert.deepEqual(errors, [])
    console.log('Private wording and recording review, interrupted load and completion passed.')
  } finally {
    await browser.close()
  }
}

run().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
