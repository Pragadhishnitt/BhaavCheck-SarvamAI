// Optional browser test. Run with Playwright and Chromium installed, from the repo root.
// Only a disposable loopback origin and Chromium's built-in test microphone are used.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const http = require('node:http')
const { chromium } = require('playwright')

const languages = ['ta', 'en', 'hi', 'ml', 'te', 'kn', 'bn', 'mr', 'gu', 'pa', 'od']
const library = {
  remote: true,
  languages: Object.fromEntries(
    languages.map((code) => [code + '-IN', { name: code, native: code, voices: [] }]),
  ),
  clips: Array.from({ length: 12 }, (_, i) => ({
    id: i.toString(16).padStart(32, '0'),
    created_at: '2026-01-01',
    voice: 'test',
    experiment_id: 'test',
    language: 'ta-IN',
    source: 'studio',
    status: 'ready',
    active: true,
    reviewed: true,
    sentence: 'Test',
    take_no: 1,
    duration: 3,
    intended_emotion: i % 2 ? 'happy' : 'sad',
    flags: [],
    warnings: [],
    missing: [],
    extra: [],
  })),
}
library.clips[0].comparison = library.clips[2].comparison = 'paired'
library.clips[2].experiment_id = 'second'
library.clips[2].voice = 'second'
library.tts = true
library.languages['en-IN'].voices = ['first', 'second', 'third']
library.languages['en-IN'].suggestions = { happy: ['first', 'third'] }
library.scene_styles = [
  'happy',
  'sad',
  'angry',
  'fear',
  'neutral',
  'whisper',
  'confused',
  'shout',
  'lust',
]
library.sounds = ['[LAUGH]', '[CRY]', '[SIGH]', '[COUGH]']
const prompts = Array.from({ length: 4 }, (_, i) => ({
  line: 'Read line ' + i,
  question: 'Question ' + i,
  choices: ['1', '2', '7:45', '௪'],
  answer: i + 1,
}))
const sheet = {
  name: 'questions.json',
  mimeType: 'application/json',
  buffer: Buffer.from(JSON.stringify({ language: 'ta', checks: prompts })),
}
const server = http.createServer((req, res) => {
  const file =
    req.url === '/admin'
      ? 'studio.html'
      : req.url.match(/^\/static\/([a-z-]+\.(?:css|js|svg))$/)?.[1]
  if (!file || !fs.existsSync('app/static/' + file)) return res.writeHead(404).end()
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; object-src 'none'",
  )
  res.setHeader(
    'Content-Type',
    { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml' }[
      file.split('.').pop()
    ],
  )
  res.end(fs.readFileSync('app/static/' + file))
})

async function run() {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const host = 'http://127.0.0.1:' + server.address().port
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'],
  })
  try {
    const page = await browser.newPage({ viewport: { width: 360, height: 740 }, isMobile: true })
    page.setDefaultTimeout(8000)
    const errors = [],
      submissions = []
    page.on('pageerror', (e) => errors.push(e.message))
    await page.addInitScript(() => {
      const get = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices)
      window.tracks = []
      navigator.mediaDevices.getUserMedia = async (options) => {
        if (window.deny) throw new DOMException('blocked', 'NotAllowedError')
        const stream = await get(options)
        window.tracks.push(...stream.getTracks())
        return stream
      }
    })
    await page.route('**/api/admin/**', (route) => {
      const req = route.request(),
        path = req.url().split('/').at(-1)
      if (req.method() !== 'GET') submissions.push(req.postDataJSON())
      const data = {
        session: { owner: true },
        library,
        local: [],
        scenes: [],
        listening: { banks: [] },
        preparation: {
          sources: [],
          drafts: [],
          invites: [],
          items: [],
          releases: [],
          enabled: [],
          self_report_languages: ['bn', 'mr', 'gu', 'pa', 'od'],
        },
        release: { count: 12 },
      }
      if (!(path in data)) return route.fulfill({ status: 404 })
      return route.fulfill({ json: data[path] })
    })
    await page.goto(host + '/admin')
    await page.getByText('Compare Sad with Second', { exact: false }).click()
    await page.getByText('Compare Sad with Test', { exact: false }).waitFor()
    await page.locator('nav [data-tab=new]').click()
    assert.equal(await page.innerText('#length'), '0 / 500 incl. tags')
    await page.selectOption('#language', 'od-IN')
    assert.equal(await page.getAttribute('#sentence', 'lang'), 'or-IN')
    await page.selectOption('#language', 'en-IN')
    await page.fill('#sentence', 'Wait here. We can talk.')
    await page.click('#all')
    assert.equal(await page.inputValue('#voicePlan'), 'pair')
    assert.equal(await page.innerText('#total'), '30 takes')
    assert.equal(
      await page.textContent('#taggedLines code:first-of-type'),
      '<happy>Wait here. <happy>We can talk.',
    )
    await page.click('#run')
    assert((await page.innerText('#confirmTitle')).includes('30'))
    await page.click('#cancel')
    await page.selectOption('#secondVoice', 'first')
    assert(await page.locator('#run').isDisabled())
    await page.selectOption('#voicePlan', 'mix')
    assert.equal(await page.inputValue('[aria-label="Happy voice B"]'), 'third')
    assert.equal(await page.locator('#voicePairs select:visible').count(), 10)
    assert(await page.locator('#run').isEnabled())
    await page.fill('#sentence', 'Wait here. We can talk. Later.')
    assert(await page.locator('#run').isDisabled())
    await page.getByText('Study controls', { exact: true }).click()
    assert(await page.locator('#prism').isDisabled())
    await page.selectOption('#placement', 'passage')
    assert(await page.locator('#run').isEnabled())
    await page.selectOption('#language', 'ml-IN')
    assert(await page.locator('#run').isDisabled())
    assert.equal(submissions.length, 0)
    // Scene editing should never require a paid suggestion to create rows.
    await page.locator('nav [data-tab=scenes]').click()
    await page.selectOption('#sceneLang', 'en-IN')
    const scene = page.locator('#sceneCreate'),
      script = page.locator('#scriptText')
    const lines = page.locator('#scriptLines > div')
    assert(await scene.isDisabled())
    await page.fill('#sceneName', 'Test scene')
    await script.fill('Wait here.\nCome in.')
    assert.equal(await lines.count(), 2)
    assert(await page.locator('#suggest').isDisabled())
    await lines.last().locator('input').fill('Guest')
    await lines.last().getByLabel('Emotion').selectOption('happy')
    await lines.last().getByLabel('Voice').selectOption('second')
    await page.locator('#soundTools').getByText('[LAUGH]').click()
    assert.equal(await script.inputValue(), 'Wait here.\nCome in.[LAUGH]')
    assert(await scene.isEnabled())
    await script.fill('Wait here.[SIGH]\nCome in.[LAUGH]')
    assert.equal(await lines.last().locator('input').inputValue(), 'Guest')
    assert.equal(await lines.last().getByLabel('Emotion').inputValue(), 'happy')
    assert.equal(await lines.last().getByLabel('Voice').inputValue(), 'second')
    await scene.click()
    assert((await page.innerText('#confirmText')).includes('6 synthesis calls'))
    await page.click('#cancel')
    await script.fill('Wait here.[YAWN]\nCome in.[LAUGH]')
    assert(await scene.isDisabled())
    assert((await page.innerText('#sceneStatus')).includes('Line 1'))
    await script.fill('Come in.[LAUGH]')
    assert.equal(await lines.first().locator('input').inputValue(), 'Guest')
    await page.selectOption('#sceneLang', 'ml-IN')
    assert(await scene.isDisabled())
    assert((await page.innerText('#sceneStatus')).includes('No voice configured'))
    await page.selectOption('#sceneLang', 'en-IN')
    assert(await scene.isEnabled())
    assert.equal(submissions.length, 0)
    await page.locator('nav [data-tab=languages]').click()
    await page.selectOption('#sourceLang', 'od-IN')
    await page.fill('#sourceText', 'ଓଡ଼ିଆ')
    assert(await page.locator('#addSource').isDisabled())
    assert(await page.locator('#sourceHint').isVisible())
    await page.selectOption('#sourceLang', 'en-IN')
    await page.fill('#sourceText', 'Test')
    assert(await page.locator('#addSource').isEnabled())
    assert(await page.locator('#sourceHint').isHidden())
    await page.locator('[data-panel=launchPanel]').click()
    const cards = page.locator('.checkCard'),
      first = cards.first()
    await first.waitFor()
    for (const code of languages) {
      await page.selectOption('#releaseLang', code + '-IN')
      assert.equal(await cards.locator('.record').count(), 4)
      assert(await first.locator('.record').isEnabled())
    }
    await page.selectOption('#releaseLang', 'bn-IN')
    await page.check('#selfReportMode')
    assert(!(await page.isVisible('#checkedMode')))
    await page.selectOption('#releaseLang', 'ta-IN')
    assert(!(await page.isVisible('#selfReportMode')))
    assert(await page.isVisible('#checkedMode'))
    await page.selectOption('#releaseLang', 'bn-IN')
    assert(await page.isChecked('#selfReportMode'))
    await page.selectOption('#releaseLang', 'ta-IN')
    await page.locator('#checkSheet').setInputFiles(sheet)
    await page.getByText(/Older format loaded/).waitFor()
    assert.equal(await first.locator('.promptLine').inputValue(), prompts[0].line)
    assert.equal(await cards.nth(2).locator('.answerKind').inputValue(), 'time')
    assert.equal(await cards.nth(2).locator('.answerKey').inputValue(), '07:45')
    const stopped = () => page.evaluate(() => window.tracks.every((t) => t.readyState === 'ended'))
    assert.equal(await page.evaluate(() => window.tracks.length), 0)
    await page.evaluate(() => (window.deny = true))
    await first.locator('.record').click()
    await first.getByText(/Microphone blocked/).waitFor()
    assert(await first.locator('.chooseWav').isEnabled())
    await page.evaluate(() => (window.deny = false))
    const record = async (card) => {
      await card.locator('.record').click()
      await card.getByText('Stop', { exact: true }).waitFor()
      assert(await page.locator('#release').isDisabled())
    }
    // This checked-study fixture contains 12 recordings. New rounds default to 15.
    assert.equal(await page.inputValue('#roundSize'), '15')
    await page.selectOption('#roundSize', '12')
    await page.locator('#releaseItems').getByText('Select all').click()
    for (let i = 0; i < 4; i++) {
      const card = cards.nth(i)
      if (i)
        await cards
          .nth(i - 1)
          .locator('.nextLine')
          .click()
      await record(card)
      await page.waitForFunction(
        (ms) =>
          Number(document.querySelector('.capturing .micTime').textContent.split(' ')[0]) >= ms,
        0.9 + i * 0.3,
      )
      await card.locator('.record').click()
      await card.locator('audio').waitFor()
      assert(await stopped())
      assert(await page.evaluate(() => innerWidth >= document.documentElement.scrollWidth))
    }
    await first.locator('summary').click()
    const preview = first.locator('audio'),
      previous = await preview.getAttribute('src')
    await preview.evaluate((audio) => audio.play())
    assert(await preview.evaluate((audio) => audio.duration > 0 && !audio.paused))
    await record(first)
    await first.getByText('Cancel', { exact: true }).click()
    assert.equal(await preview.getAttribute('src'), previous)
    assert(await stopped())
    await record(first)
    await page.selectOption('#releaseLang', 'hi-IN')
    assert(await stopped())
    assert.equal(await cards.locator('audio[src]').count(), 0)
    await page.selectOption('#releaseLang', 'ta-IN')
    assert.equal(await preview.getAttribute('src'), previous)
    assert.equal(await page.locator('#releaseItems input:checked').count(), 12)
    await Promise.all([
      page.waitForResponse((r) => r.url().endsWith('/preparation')),
      page.click('#syncDesk'),
    ])
    assert.equal(await preview.getAttribute('src'), previous)
    await page.check('#humanOK')
    await record(first)
    await page.waitForFunction(
      () => parseFloat(document.querySelector('.capturing .micTime').textContent) > 2.1,
    )
    await first.locator('.record').click()
    await preview.waitFor()
    assert.notEqual(await preview.getAttribute('src'), previous)
    assert(!(await page.isChecked('#humanOK')))
    assert(await stopped())
    assert.equal(submissions.length, 0)
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.click('#backupChecks'),
    ])
    const draft = {
      name: download.suggestedFilename(),
      mimeType: 'application/json',
      buffer: fs.readFileSync(await download.path()),
    }
    const saved = JSON.parse(draft.buffer.toString('utf8'))
    assert.equal(saved.checks.length, 4)
    assert.equal(saved.format, 'bhaavcheck-audio-draft-v2')
    assert.equal(saved.checks[0].line, prompts[0].line)
    assert(!saved.checks.some((c) => 'choices' in c))
    const oldBackup = {
      ...draft,
      buffer: Buffer.from(
        JSON.stringify({
          language: 'ta',
          format: 'bhaavcheck-audio-draft-v1',
          checks: prompts.map((p, i) => ({ ...p, recording: saved.checks[i].recording })),
        }),
      ),
    }
    page.once('dialog', (dialog) => dialog.accept())
    await page.locator('#checkSheet').setInputFiles(oldBackup)
    await page.getByText(/Older format loaded/).waitFor()
    assert.equal(await cards.locator('audio[src]').count(), 4)
    await page.selectOption('#releaseLang', 'ml-IN')
    await page.locator('#checkSheet').setInputFiles(draft)
    await page.getByText(/Choose a valid question sheet/).waitFor()
    assert.equal(await cards.locator('audio[src]').count(), 0)
    await page.selectOption('#releaseLang', 'ta-IN')
    await page.check('#humanOK')
    page.once('dialog', (dialog) => dialog.accept())
    await page.locator('#checkSheet').setInputFiles(draft)
    await page.getByText(/Draft restored/).waitFor()
    assert(!(await page.isChecked('#humanOK')))
    assert.equal(await cards.locator('audio[src]').count(), 4)
    assert.equal(submissions.length, 0)
    const reference = (checks) => ({
      ...sheet,
      buffer: Buffer.from(JSON.stringify({ language: 'ta', checks })),
    })
    const keys = saved.checks.map(({ line, question, kind, answer }) => ({
      line,
      question,
      kind,
      answer,
    }))
    keys[3].answer = '4'
    keys[0].answer = '0'
    const previousURL = await preview.getAttribute('src')
    await page.locator('#checkSheet').setInputFiles([reference(keys), draft])
    await page.getByText(/Review line 1/).waitFor()
    assert.equal(await preview.getAttribute('src'), previousURL)
    keys[0].answer = '1'
    page.once('dialog', (dialog) => dialog.accept())
    await page.locator('#checkSheet').setInputFiles([draft, reference(keys)])
    await page.getByText(/All answers and scripts match/).waitFor()
    assert(!(await page.isChecked('#humanOK')))
    await page.check('#humanOK')
    page.once('dialog', (dialog) => dialog.accept())
    await page.click('#release')
    await page.getByText(/Saved private selection/).waitFor()
    assert.equal(submissions.length, 1)
    assert.equal(submissions[0].checks.length, 4)
    for (const [i, check] of submissions[0].checks.entries()) {
      assert.equal(check.answer, ['1', '2', '07:45', '௪'][i])
      assert.equal(check.kind, i === 2 ? 'time' : 'number')
      assert(!('choices' in check))
      assert(!('line' in check))
      assert(saved.checks[i].recording === check.recording)
      const wav = Buffer.from(check.recording, 'base64')
      assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
      assert.equal(wav.toString('ascii', 8, 12), 'WAVE')
      assert.equal(wav.readUInt32LE(40), wav.length - 44)
      assert.equal(wav.readUInt16LE(20), 1)
      assert.equal(wav.readUInt16LE(22), 1)
      assert.equal(wav.readUInt16LE(34), 16)
      assert(wav.length <= 4000000)
    }
    // Changing the input method after a save must also work without the microphone.
    const fallback = first.locator('input.wav')
    await fallback.setInputFiles({
      name: 'invalid.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from('invalid'),
    })
    await first.getByText(/This file is not a WAV/).waitFor()
    await fallback.setInputFiles({
      name: 'previous.wav',
      mimeType: 'audio/wav',
      buffer: Buffer.from(saved.checks[0].recording, 'base64'),
    })
    await first.locator('audio[src]').waitFor()
    assert.equal(submissions.length, 1)
    // Live controls under the same tab. All operations stay on this test server.
    const share = host + '/vote?lang=public'
    const publication = {
      language: 'ta',
      owner_clips: library.clips.map((c) => c.id),
      per_listener: 12,
      pool_size: 12,
      round_size: 12,
      check_count: 4,
      paused: false,
      version: 1,
      public_url: share,
    }
    const updates = []
    await page.route('**/api/admin/publications', (route) =>
      route.fulfill({ json: { releases: [publication] } }),
    )
    await page.route('**/api/admin/publication/ta', (route) => {
      assert.equal(route.request().method(), 'PUT')
      const body = route.request().postDataJSON()
      updates.push(body)
      return route.fulfill({ json: { paused: body.paused, version: body.version + 1 } })
    })
    await page.evaluate(() =>
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (text) => {
            window.testCopy = text
          },
        },
      }),
    )
    await page.route('**/api/admin/preparation', (route) =>
      route.fulfill({
        json: {
          sources: [],
          drafts: [],
          invites: [],
          items: [],
          releases: [publication],
          enabled: [],
        },
      }),
    )
    await page.locator('nav [data-tab=languages]').click()
    await page.locator('[data-panel=launchPanel]').click()
    await page.click('#refreshRounds')
    const live = page.locator('.liveCard')
    await live.getByText('Live', { exact: true }).waitFor()
    await live.getByText('Copy link').click()
    assert.equal(await page.evaluate(() => window.testCopy), share)
    assert(!(await page.locator('#privateEditor').isVisible()))
    await live.getByText('Pause', { exact: true }).click()
    await page.click('#cancel')
    assert.equal(updates.length, 0)
    await live.getByText('Pause', { exact: true }).click()
    await page.click('#approve')
    await live.getByText('Paused', { exact: true }).waitFor()
    await live.getByText('Resume', { exact: true }).click()
    await page.click('#approve')
    await live.getByText('Live', { exact: true }).waitFor()
    assert.deepEqual(updates, [
      { paused: true, version: 1 },
      { paused: false, version: 2 },
    ])
    await page.selectOption('#releaseLang', 'ml-IN')
    assert(await page.locator('#privateEditor').isVisible())
    console.log('Public links, cancellation, pause and resume passed.')
    assert.deepEqual(errors, [])
    console.log(
      'Recorder passed for all language menus, four captures, playback, permission denial, retakes, cancellation, language isolation, draft backup, restoration and private save.',
    )
  } finally {
    await browser.close()
  }
}
run()
  .catch((e) => {
    console.error(e)
    process.exitCode = 1
  })
  .finally(() => server.close())
