// Closed browser test on an isolated origin. No provider, verification or storage requests.
const { chromium } = require('playwright')
const { servePage } = require('./fixtures/listener.cjs')
const assert = require('node:assert/strict')
;(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  try {
    const page = await browser.newPage({
      viewport: { width: 340, height: 740 },
      isMobile: true,
      hasTouch: true,
    })
    const errors = [],
      joins = []
    page.setDefaultTimeout(6000)
    page.on('pageerror', (e) => errors.push(e.message))
    await page.route('**/*', (r) => {
      const req = r.request(),
        url = new URL(req.url()),
        path = url.pathname
      if (url.hostname !== 'join.invalid') return r.abort()
      if (path === '/vote') return servePage(r)
      if (path.startsWith('/listen/'))
        return r.fulfill({ path: 'voter/listener/' + path.split('/').at(-1) })
      if (path === '/api/state')
        return r.fulfill({
          json: {
            stage: 'join',
            total: 15,
            site: 'offline',
            ...(url.searchParams.get('lang') === 'bn' ? { self_reported: 'Bengali' } : {}),
          },
        })
      if (path === '/api/join') {
        joins.push(req.postDataJSON())
        return r.fulfill({ json: { stage: 'done' } })
      }
      return r.abort()
    })
    for (const [selection, expected] of [
      ['Tamil', 'Tamil'],
      ['__other__', 'Assamese'],
    ]) {
      await page.goto('https://join.invalid/vote?lang=ta')
      const select = page.getByLabel('First language', { exact: true })
      await select.waitFor()
      assert.equal(await select.inputValue(), '')
      assert.equal(await select.locator('option').count(), 13)
      assert(!(await select.evaluate((el) => el.validity.valid)))
      await select.selectOption('__other__')
      const other = page.locator('[name=other_language]')
      await other.fill('  ')
      assert(!(await other.evaluate((el) => el.validity.valid)))
      await other.fill(' Assamese ')
      await select.selectOption(selection)
      assert.equal(await other.isDisabled(), selection !== '__other__')
      assert.equal(await other.isVisible(), selection === '__other__')
      await page.fill('[name=nickname]', 'Local')
      await page.locator('[value=speaker]').check()
      assert(await page.evaluate(() => innerWidth >= document.documentElement.scrollWidth))
      // Inspect form serialization locally with no external requests or real challenge.
      await page.locator('#join').evaluate((form) => form.requestSubmit())
      await page.getByText('Thank you for listening!').waitFor()
      assert(!('understands' in joins.at(-1)))
      assert.equal(joins.at(-1).first_language, expected)
      assert(!('other_language' in joins.at(-1)))
    }
    await page.goto('https://join.invalid/vote?lang=bn')
    await page.fill('[name=nickname]', 'Local')
    await page.selectOption('#firstLanguage', 'Bengali')
    await page.locator('[value=headphones]').check()
    assert(await page.locator('#selfReport').isVisible())
    assert.match(await page.locator('#confirmLanguage').innerText(), /spoken Bengali/)
    assert(!/two short listening questions/.test(await page.locator('#join').innerText()))
    await page.locator('#join').evaluate((form) => form.requestSubmit())
    assert.equal(joins.length, 2)
    await page.locator('[name=understands]').check()
    assert(await page.evaluate(() => innerWidth >= document.documentElement.scrollWidth))
    await page.locator('#join').evaluate((form) => form.requestSubmit())
    await page.getByText('Thank you for listening!').waitFor()
    assert.equal(joins.length, 3)
    assert.equal(joins.at(-1).understands, true)
    assert.deepEqual(errors, [])
    console.log('Native first-language picker and custom entry passed at 340px.')
  } finally {
    await browser.close()
  }
})().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
