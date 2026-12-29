// Closed-loop UI test using a disposable origin. No invitation or external connection.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
const { silentWav } = require('./fixtures/audio.cjs')

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  try {
    const page = await browser.newPage({
      viewport: { width: 360, height: 740 },
      isMobile: true,
      hasTouch: true,
    })
    const errors = [],
      saved = [],
      token = 'x'.repeat(43)
    page.on('pageerror', (err) => errors.push(err.name))
    page.setDefaultTimeout(7000)
    let fails = true
    await page.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url())
      if (url.hostname !== 'private.invalid') return route.abort()
      const path = url.pathname
      if (path === '/language-review')
        return route.fulfill({ path: 'voter/listener/listening.html' })
      if (path === '/language-review.js')
        return route.fulfill({ path: 'voter/listener/listening.js' })
      if (path.startsWith('/listen/'))
        return route.fulfill({ path: 'voter/listener/' + path.split('/').at(-1) })
      if (path !== '/api/language-review') return route.fulfill({ status: 404 })
      const data = req.postDataJSON()
      assert.equal(req.headers()['x-invitation'], token)
      assert(!url.search)
      if (saved.length === 4) return route.fulfill({ status: 410 })
      if (data.operation === 'audio') {
        assert.equal(data.position, saved.length)
        return route.fulfill({ contentType: 'audio/wav', body: silentWav() })
      }
      if (data.operation === 'answer') {
        assert.equal(data.position, saved.length)
        if (fails) {
          fails = false
          return route.fulfill({ status: 503 })
        }
        saved.push(data)
      }
      return route.fulfill({
        json:
          saved.length === 4
            ? { done: true }
            : {
                language: 'hi',
                name: 'Hindi',
                native: 'हिन्दी',
                position: saved.length,
                total: 4,
                question: 'How many?',
              },
      })
    })
    const host = 'https://private.invalid/language-review'
    await page.goto(host)
    await page.getByText('This review is closed').waitFor()
    await page.goto(host + '#invite=' + token)
    for (let i = 0; i < 4; i++) {
      if (i === 1) await page.reload()
      await page.getByText(i + 1 + ' of 4', { exact: true }).waitFor()
      assert.equal(page.url(), host)
      assert.equal(await page.locator('#question').textContent(), 'How many?')
      assert.equal(await page.locator('#question').getAttribute('lang'), 'en')
      assert(await page.locator('#answer').isDisabled())
      assert.equal(await page.locator('#answer').inputValue(), '')
      assert(await page.evaluate(() => innerWidth >= document.documentElement.scrollWidth))
      await page.click('#play')
      await page.locator('#response:enabled').waitFor()
      if (i !== 2) {
        await page.getByText('Clear', { exact: true }).click()
        await page.fill('#answer', 'no')
        assert(await page.locator('#save').isDisabled())
        await page.fill('#answer', '१२')
      } else {
        await page.getByText('Needs work', { exact: true }).click()
        assert(await page.locator('#save').isDisabled())
        await page.fill('#note', 'Unclear speech')
      }
      if (i === 0) {
        await page.click('#save')
        await page.locator('#error').waitFor()
        assert.equal(await page.locator('#answer').inputValue(), '१२')
      }
      await page.click('#save')
    }
    await page.getByText('Review complete', { exact: true }).waitFor()
    assert.equal(saved.length, 4)
    assert.equal(saved[2].clear, false)
    assert.equal(saved[2].note, 'Unclear speech')
    assert.equal(await page.evaluate(() => sessionStorage.length), 0)
    await page.reload()
    await page.getByText('This review is closed').waitFor()
    assert.deepEqual(errors, [])
    console.log(
      'Private mobile review passed. No-token state, gating, digits, flags, retry, resume and closure.',
    )
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
