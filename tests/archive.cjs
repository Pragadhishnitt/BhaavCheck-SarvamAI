// Disposable, intercepted browser fixtures. Never contact the working Studio.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
async function test() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 780 } })
    page.setDefaultTimeout(5000)
    const errors = [],
      writes = []
    page.on('pageerror', (e) => errors.push(e.message))
    const languages = {
      'ta-IN': { name: 'Tamil', native: 'Tamil', voices: [] },
      'kn-IN': { name: 'Kannada', native: 'Kannada', voices: [] },
    }
    const clips = Array.from({ length: 95 }, (_, i) => ({
      id: String(i),
      experiment_id: 'experiment-' + i,
      source: 'audition',
      language: 'kn-IN',
      voice: 'test_kn_voice',
      sentence: 'Line ' + i,
      intended_emotion: 'sad',
      take_no: 1,
      active: true,
      status: 'ready',
      request_id: 'request-' + i,
      archived: i >= 90,
      reviewed: i < 90,
      created_at: '2026-01-01',
      duration: 1,
      flags: [],
      warnings: [],
      missing: [],
      extra: [],
    }))
    await page.route('**/*', (r) => {
      const req = r.request(),
        path = new URL(req.url()).pathname
      const file =
        path === '/admin' ? 'studio.html' : path.match(/^\/static\/([a-z-]+\.(?:css|js|svg))$/)?.[1]
      if (file) return r.fulfill({ path: 'app/static/' + file })
      if (req.method() !== 'GET') {
        writes.push([path, req.postDataJSON()])
        return r.fulfill({ json: {} })
      }
      const api = { session: { owner: true }, local: [], library: { languages, clips, flags: [] } }
      const name = path.split('/').at(-1)
      return name in api ? r.fulfill({ json: api[name] }) : r.abort()
    })
    await page.goto('https://studio.invalid/admin')
    await page.waitForSelector('#batches .batch')
    assert.equal(await page.locator('#batches .batch').count(), 40)
    assert.equal(await page.textContent('#count'), '0')
    assert.equal(await page.textContent('#archiveCount'), '5')
    await page.fill('#search', 'request-89')
    assert.equal(await page.innerText('#experiment h3'), 'Line 89')
    await page.fill('#search', '')
    assert.equal(await page.innerText('#experiment h3'), 'Line 89')
    await page.getByText('Show earlier experiments', { exact: true }).click()
    await page.click('#showArchive')
    assert.equal(await page.locator('#batches .batch').count(), 5)
    assert.equal(await page.innerText('#experiment h3'), 'Line 90')
    assert.equal(await page.locator('#experiment .trace code').innerText(), 'request-90')
    for (const width of [360, 1280]) {
      await page.setViewportSize({ width, height: 780 })
      assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    }
    await page.getByText('Restore to Review', { exact: true }).click()
    await page.getByText(/Restored to Review/).waitFor()
    assert.equal(await page.textContent('#count'), '1')
    assert.equal(await page.textContent('#archiveCount'), '4')
    await page.click('nav [data-tab=queue]')
    assert.equal(await page.innerText('#reviewItem h3'), 'Line 90')
    assert.deepEqual(writes, [['/api/admin/archive/90/restore', { request_id: 'request-90' }]])
    assert.deepEqual(errors, [])
    console.log('Archive navigation, lazy rendering and restore passed')
  } finally {
    await browser.close()
  }
}
test().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
