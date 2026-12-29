// Run against a disposable, isolated Studio. No live provider calls.
const { chromium } = require('playwright')
const assert = require('node:assert/strict')
async function main() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 1350, height: 960 } })
    const errors = []
    page.on('pageerror', (e) => {
      errors.push(e.message)
      console.log(e.message)
    })
    page.on('console', (x) => {
      if (x.type() === 'error') console.log(x.text().slice(0, 120))
    })
    page.setDefaultTimeout(20000)
    await exerciseOwnerGate(browser)
    await page.goto('http://127.0.0.1:' + process.env.TEST_PORT + '/results')
    await page.fill('#password', process.env.TEST_OWNER)
    await page.press('#password', 'Enter')
    const click = (name) => page.getByRole('button', { name, exact: true }).first().click()
    const view = (name) => page.locator('#views').getByText(name, { exact: true }).click()
    const fit = async () =>
      assert(
        await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
        'horizontal overflow at ' + page.viewportSize().width,
      )
    await page.waitForSelector('.languageIndex button')
    assert.equal(await page.locator('.languageIndex button').count(), 11)
    assert.equal(await page.innerText('#sampleLabel'), '3 votes from 2 sessions')
    const initial = await page.evaluate(() => reportData.workbench.snapshot)
    await page.click('#sampleSettings summary')
    await page.click('#sampleStandard')
    await click('Apply settings')
    await page.waitForFunction(() => reportData.workbench.scope.min_votes === 10)
    assert.notEqual(await page.evaluate(() => reportData.workbench.snapshot), initial)
    await page.click('#sampleSettings summary')
    await page.click('#sampleDemo')
    await click('Apply settings')
    await page.waitForFunction(() => reportData.workbench.scope.min_votes === 3)
    assert.equal(await page.evaluate(() => reportData.workbench.snapshot), initial)
    await fit()
    if (process.env.TEST_SCREEN)
      await page.screenshot({ path: process.env.TEST_SCREEN + 'home.png' })
    await page.selectOption('#studyLanguage', 'kn')
    await page.getByText(/No eligible votes in/).waitFor()
    await view('Research Agent')
    assert.deepEqual(await page.locator('select[aria-label="Mode"] option').allTextContents(), [
      'Offline',
      'Quick',
      'Deep',
    ])
    await page.waitForSelector('.noteArea .dictate')
    await page.fill('.noteArea textarea', 'A private observation')
    await click('Preview investigation →')
    await page.waitForSelector('.evidenceAdvice')
    assert.equal(await page.inputValue('.noteArea textarea'), 'A private observation')
    await click('Run offline')
    await page.getByText('More evidence needed').waitFor()
    assert.equal(await page.getByText('Approve and save privately').count(), 0)
    const privateDownload = page.waitForEvent('download')
    await click('Download private note ↓')
    assert(
      require('node:fs')
        .readFileSync(await (await privateDownload).path(), 'utf8')
        .includes('A private observation'),
    )
    await view('Overview')
    await page.selectOption('#studyLanguage', 'ta')
    await page.locator('svg [aria-label^="Sad heard as Neutral"]').first().waitFor()
    await view('Emotions')
    const cell = page.locator('svg [aria-label^="Sad heard as Neutral"]').first()
    await cell.click()
    await page.waitForSelector('#inspectEvidence[open] details')
    const clip = page.locator('#inspectEvidence .clipEvidence').first()
    await clip.locator('summary').click()
    await clip.locator('.takeFacts').waitFor()
    assert.equal(await clip.locator('.heardCounts span').count(), 6)
    assert.match(
      await clip.locator('summary').innerText(),
      /Text W[0-9]+ · Take .*votes? from .*sessions?/,
    )
    assert.match(await clip.locator('.takeFacts').innerText(), /Request ID/)
    await click('Investigate this pattern →')
    await click('Preview investigation →')
    await click('Run offline')
    await click('Verify counts ↗')
    await page.waitForSelector('#inspectEvidence[open] details')
    await click('Close ×')
    if (process.env.TEST_SCREEN)
      await page.screenshot({ path: process.env.TEST_SCREEN + 'finding.png' })
    {
      await click('Dictate a note')
      await page.waitForSelector('.noteArea .dictate button:not([hidden])')
      await page.waitForTimeout(1450)
      await click('Stop')
      await click('Transcribe note')
      await click('Send note')
      await click('Append to notes')
      assert.equal(await page.inputValue('#report textarea'), 'Edited test note')
    }
    page.on('dialog', (d) => d.accept())
    await click('Approve and save privately')
    await page.getByText('Cowork package ↓').first().waitFor()
    await click('Verify counts ↗')
    await click('Close ×')
    const dl = page.waitForEvent('download')
    await page.getByText('Cowork package ↓').first().click()
    assert((await dl).suggestedFilename().endsWith('.zip'))
    for (const width of [1350, 851, 375, 320]) {
      await page.setViewportSize({ width, height: 890 })
      for (const name of [
        'Overview',
        'Emotions',
        'Voices & Takes',
        'Quality',
        'Research Agent',
        'Findings',
        'Data & Exports',
      ]) {
        await view(name)
        if (name === 'Findings') await page.getByText('Cowork package ↓').first().waitFor()
        assert(
          await page.locator('#views [aria-pressed=true]').evaluate((el) => {
            const tab = el.getBoundingClientRect(),
              group = el.parentElement.getBoundingClientRect()
            return tab.left >= group.left - 1 && tab.right <= group.right + 1
          }),
          name + ' should be visible when selected',
        )
        if (name === 'Emotions') {
          assert(
            await page
              .locator('svg.matrix')
              .evaluate((el) => el.parentElement.scrollWidth <= el.parentElement.clientWidth),
            'matrix should show all responses',
          )
          const flow = page.locator('svg.flow')
          await flow.waitFor()
          await page.waitForFunction(() => {
            const svg = document.querySelector('svg.flow')
            return (
              svg &&
              svg.viewBox.baseVal.width ===
                Math.max(345, Math.min(615, Math.round(svg.getBoundingClientRect().width)))
            )
          })
          assert(
            await flow.evaluate((svg) => {
              const box = svg.getBBox(),
                view = svg.viewBox.baseVal
              return (
                box.x >= 0 &&
                box.x + box.width <= view.width &&
                box.y + box.height <= view.height - 10 &&
                svg.parentElement.scrollWidth <= svg.parentElement.clientWidth
              )
            }),
            'flow must leave space below labels and keep both columns visible',
          )
          const source = flow.locator('../..').locator('.chartSource')
          assert.match(await source.innerText(), /Tamil.*All listeners.*votes/)
          assert(!(await source.locator('code').isVisible()))
          await source.locator('summary').click()
          assert.match(await source.locator('code').innerText(), /Snapshot [a-f0-9]{20}/)
        }
        if (process.env.TEST_SCREEN && name === 'Emotions')
          await page.screenshot({ path: process.env.TEST_SCREEN + width + '.png' })
        await fit()
      }
    }
    await view('Emotions')
    for (const svg of await page.locator('svg.heat').all()) {
      const panel = svg.locator('../..')
      const id = await panel.locator('.chartSource code').textContent()
      for (const ext of ['SVG', 'PNG']) {
        const wait = page.waitForEvent('download')
        await panel.getByText(ext + ' ↓').click()
        const file = await wait
        assert(file.suggestedFilename().endsWith('.' + ext.toLowerCase()))
        const bytes = require('node:fs').readFileSync(await file.path())
        if (ext === 'SVG') assert(bytes.toString().includes(id))
        else
          assert.equal(
            bytes.readUInt32BE(20),
            3 * ((await svg.evaluate((el) => el.viewBox.baseVal.height)) + 58),
          )
      }
    }
    await view('Findings')
    await click('Open draft in Create →')
    await page.locator('#new:visible').waitFor()
    assert((await page.inputValue('#sentence')).length > 0)
    await exerciseDictation(page, click, fit)
    await click('Languages')
    await click('Listening checks')
    await page.getByText(/Listening reviews require Supabase/).waitFor()
    await click('Native review')
    assert(await page.locator('#invite').isDisabled())
    await click('Scenes')
    await page.waitForSelector('#scriptBox[open]')
    assert(await page.locator('#sceneList').isDisabled())
    await click('Create')
    await page.selectOption('#language', 'ta-IN')
    await page.selectOption('#voicePlan', 'pair')
    await page.getByText('Study controls', { exact: true }).click()
    await page.selectOption('#placement', 'sentence')
    await click('Library')
    await page.click('#refresh')
    await page.getByText('Library updated.').waitFor()
    await click('Create')
    assert.equal(await page.inputValue('#voicePlan'), 'pair')
    assert.equal(await page.inputValue('#placement'), 'sentence')
    for (const width of [320, 375, 768, 1024]) {
      await page.setViewportSize({ width, height: 810 })
      await fit()
      assert(
        await page.evaluate(() => {
          const a = document.querySelector('#language').getBoundingClientRect()
          const b = document.querySelector('#takes').getBoundingClientRect()
          return Math.abs(a.bottom - b.bottom) < 1 || a.left === b.left
        }),
        'Create fields should align or stack',
      )
    }
    assert.deepEqual(errors, [])
    console.log('Workbench passed')
  } finally {
    await browser.close()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})

async function exerciseDictation(page, click, fit) {
  const sent = []
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/api/admin/'))
      sent.push([r.url().split('/').pop(), r.postDataJSON()?.language])
  })
  const run = async (host) => {
    await host.getByRole('button', { name: 'Dictate', exact: true }).click()
    await host.getByText(/Recording ·/).waitFor()
    await page.waitForTimeout(1150)
    await host.getByRole('button', { name: 'Stop', exact: true }).click()
    await host.locator('audio').waitFor()
  }
  const create = page.locator('#sentenceVoice'),
    source = page.locator('#sourceVoice')
  await page.selectOption('#language', 'ta-IN')
  await page.fill('#sentence', '')
  await run(create)
  await click('Transcribe')
  await page.click('#cancel')
  assert.deepEqual(sent, [])
  await click('Transcribe')
  await click('Transcribe recording')
  await create.getByText(/Detected Malayalam/).waitFor()
  assert.equal(await page.inputValue('#sentence'), '')
  assert.equal(await page.inputValue('#language'), 'ta-IN')
  assert.equal(await create.locator('textarea').inputValue(), 'ഇന്ന് മഴ പെയ്യും.')
  await fit()
  if (process.env.TEST_SCREEN)
    await page.screenshot({ path: process.env.TEST_SCREEN + 'dictation.png' })
  await create.locator('textarea').fill('Innu mazha peyyum')
  assert(await create.getByText('Insert Malayalam text').isDisabled())
  await create.locator('textarea').fill('ഇന്ന് മഴ പെയ്യും.')
  await click('Insert Malayalam text')
  assert.equal(await page.inputValue('#sentence'), 'ഇന്ന് മഴ പെയ്യും.')
  assert.equal(await page.inputValue('#language'), 'ml-IN')
  assert.match(await page.innerText('#length'), /^[1-9]/)
  await click('Languages')
  await page.waitForSelector('#sourceVoice .micButton')
  assert.equal(await page.locator('#sourceLang option').count(), 11)
  await page.fill('#sourceText', 'Original')
  await run(source)
  await click('Transcribe')
  await click('Transcribe recording')
  await source.getByText(/Detected Malayalam/).waitFor()
  assert(await source.getByText('Append Malayalam text').isDisabled())
  assert.equal(await page.inputValue('#sourceText'), 'Original')
  await page.fill('#sourceText', '')
  await source.locator('select').selectOption('ml-IN')
  await click('Transcribe again')
  await click('Transcribe recording')
  await source.getByText(/Selected Malayalam/).waitFor()
  await click('Insert Malayalam text')
  assert.equal(await page.inputValue('#sourceLang'), 'ml-IN')
  assert.equal(await page.inputValue('#sourceText'), 'ഇന്ന് മഴ പെയ്യും.')
  await click('Get English reference')
  await page.click('#cancel')
  await fit()
  assert.deepEqual(sent, [
    ['dictate', 'auto'],
    ['dictate', 'auto'],
    ['dictate', 'ml-IN'],
  ])
  await source.locator('.micButton').click()
  await source.getByText(/Recording ·/).waitFor()
  await click('Create')
  await page.waitForFunction(() => !document.querySelector('#sourceVoice .micButton').hidden)
  assert.equal(await page.inputValue('#sentence'), 'ഇന്ന് മഴ പെയ്യും.')
  for (const width of [1350, 375]) {
    await page.setViewportSize({ width, height: 900 })
    await fit()
    if (process.env.TEST_SCREEN)
      await page.screenshot({ path: process.env.TEST_SCREEN + 'create' + width + '.png' })
  }
  assert(
    await page.evaluate(() =>
      Object.entries(data.languages).every(
        ([code, l]) =>
          usesScript(l.native, code) &&
          (code === 'en-IN' || !usesScript(l.native + ' English', code)),
      ),
    ),
  )
}

async function exerciseOwnerGate(browser) {
  const url = 'http://127.0.0.1:' + process.env.TEST_PORT
  const page = await browser.newPage({ viewport: { width: 360, height: 800 } })
  page.setDefaultTimeout(9000)
  const errors = [],
    paid = [],
    logins = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('request', (r) => {
    const path = new URL(r.url()).pathname
    if (path === '/api/admin/login') logins.push(path)
    if (
      r.method() === 'POST' &&
      (path.includes('research-agent/') ||
        (path === '/api/explore/research' && r.postDataJSON()?.mode !== 'offline'))
    )
      paid.push(path)
  })
  await page.route('**/static/samples/library.json', (r) => r.fulfill({ json: [] }))
  const open = async () => {
    await page.goto(url + '/explore#research')
    await page.waitForSelector('#runGuest:enabled')
  }
  await open()
  await page.click('#runGuest')
  await page.waitForSelector('#ownerGate[open]')
  assert(
    await page
      .locator('#ownerPassword')
      .evaluate((x) => x === document.activeElement && x.type === 'password'),
  )
  await page.fill('#ownerPassword', 'unsubmitted')
  await page.keyboard.press('Escape')
  await page.waitForFunction(() => document.querySelector('#ownerPassword').value === '')
  await page.click('#runGuest')
  await page.click('#stayGuest')
  assert(await page.locator('input[value=offline]').isChecked())
  await page.click('#runGuest')
  await page.waitForSelector('#answer .zip')
  assert.deepEqual(logins, [])
  await page.selectOption('#against', 'fear')
  await page.check('input[value=deep]')
  await page.click('#runGuest')
  await page.waitForSelector('#ownerGate[open]')
  assert.match(await page.innerText('#ownerSelection'), /Tamil · Sad vs Fear · Deep/)
  for (const width of [320, 1350]) {
    await page.setViewportSize({ width, height: 790 })
    assert(await page.locator('#ownerGate').evaluate((el) => el.scrollWidth <= el.clientWidth))
    if (process.env.TEST_SCREEN)
      await page.screenshot({ path: process.env.TEST_SCREEN + 'gate' + width + '.png' })
  }
  await page.fill('#ownerPassword', 'incorrect')
  await page.press('#ownerPassword', 'Enter')
  await page.getByText('Incorrect password.').waitFor()
  assert(await page.locator('#ownerGate').isVisible())
  assert.equal(await page.inputValue('#ownerPassword'), '')
  await page.fill('#ownerPassword', process.env.TEST_OWNER)
  await page.click('#ownerContinue')
  const agent = async (mode, tool, emotion) => {
    await page.waitForSelector('select[aria-label=Mode]')
    assert.equal(page.url(), url + '/results')
    assert.equal(await page.inputValue('#studyLanguage'), 'ta')
    assert.equal(await page.inputValue('select[aria-label=Mode]'), mode)
    assert.equal(await page.inputValue('select[aria-label="Research question"]'), tool)
    assert.equal(await page.inputValue('select[aria-label="Requested emotion"]'), emotion)
    assert.equal(await page.inputValue('select[aria-label=Response]'), '')
    assert.deepEqual(paid, [])
  }
  await agent('agent', 'get_confusion_matrix', 'sad')
  await page.getByText(/From Explore · Tamil · Sad .* vs Fear/).waitFor()
  if (process.env.TEST_SCREEN)
    await page.screenshot({ path: process.env.TEST_SCREEN + 'research-return.png' })
  await open()
  await page.selectOption('#target', 'fear')
  await page.click('#runGuest')
  await agent('quick', 'get_emotion_breakdown', 'fear')
  assert.equal(logins.length, 2)
  await page.click('#logout')
  await page.waitForSelector('#password:visible')
  await open()
  await page.click('#runGuest')
  await page.waitForSelector('#ownerGate[open]')
  assert.deepEqual(paid, [])
  assert.deepEqual(errors, [])
  await page.close()
  console.log(
    'Guest offline export, owner password, research handoff, session reuse and sign-out passed',
  )
}
