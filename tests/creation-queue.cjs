// Run from the repo root with Playwright and Chromium. All requests are intercepted.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 740 } })
    page.setDefaultTimeout(6000)
    const errors = [],
      writes = []
    page.on('pageerror', (e) => errors.push(e.message))
    const source = {
      id: 's',
      original: 'The key',
      reference_text: 'The key',
      language: 'en-IN',
      confirmed: true,
      revision: 1,
    }
    const draft = {
      id: 'd',
      group_id: 's',
      language: 'hi-IN',
      revision: 1,
      wording: 'चाबी',
      reference_text: source.reference_text,
      english_reviewed: false,
      native_reviewed: false,
      back_translation: 'Key',
      pending_creation: false,
    }
    const languages = {
      'ta-IN': { name: 'Tamil', native: 'தமிழ்', voices: [] },
      'en-IN': { name: 'English', native: 'English', voices: [] },
      'hi-IN': { name: 'Hindi', native: 'हिन्दी', voices: ['first', 'second'] },
    }
    await page.route('**/*', (route) => {
      const req = route.request(),
        url = new URL(req.url())
      const file =
        url.pathname === '/admin'
          ? 'studio.html'
          : url.pathname.match(/^\/static\/([a-z-]+\.(?:css|js|svg))$/)?.[1]
      if (file) return route.fulfill({ path: 'app/static/' + file })
      if (req.method() !== 'GET') {
        writes.push([req.method(), url.pathname, req.postDataJSON()])
        if (req.method() === 'PUT' && url.pathname === '/api/admin/drafts/d') {
          draft.english_reviewed = draft.pending_creation = true
          return route.fulfill({ json: {} })
        }
        return route.abort()
      }
      const api = {
        session: { owner: true },
        local: [],
        library: {
          languages,
          clips: [],
          tts: true,
          remote: true,
          pending_creation: draft.pending_creation ? [draft] : [],
        },
        preparation: {
          sources: [source],
          drafts: [draft],
          enabled: [],
          invites: [],
          items: [],
          releases: [],
        },
      }
      const name = url.pathname.split('/').at(-1)
      return name in api ? route.fulfill({ json: api[name] }) : route.abort()
    })
    await page.goto('https://studio.invalid/admin')
    await page.click('nav [data-tab=languages]')
    await page.getByRole('button', { name: 'Approve English comparison' }).click()
    await page.getByRole('button', { name: 'View in Library' }).click()
    await page.waitForSelector('.selectedDraft')
    assert.equal(await page.innerText('#pendingCount'), '1')
    assert.equal(await page.locator('.pendingCard h3').innerText(), draft.wording)
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await page.fill('#pendingSearch', 'absent')
    await page.getByText('Clear filters').click()
    await page.fill('#pendingSearch', 'KEY')
    await page.selectOption('#pendingLanguage', 'hi-IN')
    await page.click('.pendingCard .primary')
    assert.equal(await page.inputValue('#sentence'), draft.wording)
    assert.equal(await page.inputValue('#language'), 'hi-IN')
    assert.equal(await page.inputValue('#voicePlan'), 'pair')
    assert(await page.locator('#language').isDisabled())
    assert(!(await page.locator('#sentence').isEditable()))
    await page.click('#all')
    assert.equal(await page.innerText('#total'), '30 takes')
    assert(await page.locator('#run').isEnabled())
    assert.match(await page.innerText('#draftStatus'), /Native review optional/)
    assert.doesNotMatch(await page.innerText('#draftStatus'), /✓/)
    await page.click('#run')
    assert.match(await page.innerText('#confirmTitle'), /30 paid/)
    await page.click('#cancel')
    await page.selectOption('#takes', '2')
    await page.selectOption('#voice', 'second')
    assert(await page.locator('#savePlan').isDisabled())
    await page.selectOption('#secondVoice', 'first')
    await page.click('#savePlan')
    await page.waitForSelector('.savedSetup')
    const saved = await page.evaluate(() => Object.values(localStorage).join(''))
    assert(!saved.includes(draft.wording) && !saved.includes(draft.reference_text))
    await page.reload()
    await page.getByRole('button', { name: 'Resume setup' }).click()
    assert.equal(await page.innerText('#total'), '20 takes')
    assert.equal(await page.inputValue('#voice'), 'second')
    assert.equal(await page.inputValue('#secondVoice'), 'first')
    assert(await page.locator('#run').isEnabled())
    await page.click('#reviewTranslation')
    await page.waitForSelector('#inviteItems input:checked')
    assert.equal(await page.inputValue('#inviteItems input:checked'), 'd')
    assert.equal(await page.inputValue('#inviteLang'), 'hi-IN')
    assert(await page.locator('#invite').isEnabled())
    await page.locator('#inviteItems input:checked').uncheck()
    assert(await page.locator('#invite').isDisabled())
    draft.needs_changes = true
    await page.click('nav [data-tab=library]')
    await page.click('#showPending')
    await page.click('#syncPending')
    await page.locator('.pendingCard').getByText('Changes requested').waitFor()
    assert.equal(await page.locator('.pendingCard .primary').innerText(), 'Review wording')
    await page.click('nav [data-tab=new]')
    assert(await page.locator('#run').isDisabled())
    await page.click('#backToPending')
    draft.native_reviewed = true
    draft.needs_changes = false
    await page.click('#syncPending')
    await page
      .locator('.pendingCard')
      .getByText('✓ Reviewed by a native speaker', { exact: true })
      .waitFor()
    await page.click('.pendingCard .primary')
    assert.match(await page.innerText('#draftStatus'), /✓ Reviewed by a native speaker/)
    assert(await page.locator('#reviewTranslation').isHidden())
    assert.equal(await page.innerText('#total'), '20 takes')
    await page.click('#run')
    assert.match(await page.innerText('#confirmTitle'), /20 paid/)
    await page.click('#cancel')
    await page.click('#backToPending')
    assert.equal(await page.innerText('#pendingCount'), '1')
    await page.reload()
    await page.waitForSelector('.pendingCard')
    await page.click('.pendingCard .primary')
    draft.revision++
    draft.pending_creation = draft.english_reviewed = false
    await page.click('#backToPending')
    await page.click('#syncPending')
    await page.getByText('Nothing waiting for creation').waitFor()
    await page.click('nav [data-tab=new]')
    assert(await page.locator('#run').isDisabled())
    assert.match(await page.innerText('#explain'), /translation changed/)
    await page.click('#startBlank')
    assert.equal(await page.inputValue('#sentence'), '')
    assert(await page.locator('#sentence').isEditable())
    assert(await page.locator('#language').isEnabled())
    draft.english_reviewed = draft.pending_creation = true
    draft.native_reviewed = false
    await page.reload()
    await page.getByRole('button', { name: 'Create →' }).click()
    assert.equal(await page.innerText('#total'), '6 takes')
    assert.equal(await page.inputValue('#voice'), 'first')
    await page.selectOption('#voicePlan', 'mix')
    await page.selectOption('[aria-label="Happy voice A"]', 'second')
    await page.selectOption('[aria-label="Happy voice B"]', 'first')
    await page.click('#savePlan')
    await page.getByRole('button', { name: 'Resume setup' }).click()
    assert.equal(await page.inputValue('#voicePlan'), 'mix')
    assert.equal(await page.inputValue('[aria-label="Happy voice A"]'), 'second')
    assert.equal(await page.inputValue('[aria-label="Happy voice B"]'), 'first')
    assert.deepEqual(writes, [
      ['PUT', '/api/admin/drafts/d', { value: draft.wording, confirmed: true, revision: 1 }],
    ])
    assert.deepEqual(errors, [])
    console.log(
      'Passed translation approval, Library queue, native review, cancellation and stale revision checks.',
    )
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
