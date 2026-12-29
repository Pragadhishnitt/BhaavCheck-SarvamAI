// Isolated listener UI. No production calls, credentials or real listener data.
const assert = require('node:assert/strict')
const { chromium } = require('playwright')
const { servePage } = require('./fixtures/listener.cjs')

const { silentWav: wav } = require('./fixtures/audio.cjs')
async function run() {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH,
    args: ['--autoplay-policy=no-user-gesture-required'],
  })
  try {
    const p = await browser.newPage({
      viewport: { width: 360, height: 740 },
      isMobile: true,
      hasTouch: true,
    })
    p.setDefaultTimeout(6000)
    const errors = [],
      votes = [],
      fetches = [],
      formats = []
    p.on('pageerror', (e) => errors.push(e.name))
    let data = {
      stage: 'vote',
      protocol: 2,
      step: 'one',
      number: 1,
      total: 15,
      audio: '/api/audio/one',
    }
    await p.route('**/*', (r) => {
      const req = r.request(),
        u = new URL(req.url()),
        path = u.pathname
      if (u.hostname !== 'test.invalid') return r.abort()
      if (path === '/vote') return servePage(r)
      if (path.startsWith('/listen/'))
        return r.fulfill({ path: 'voter/listener/' + path.split('/').at(-1) })
      if (path === '/api/state') return r.fulfill({ json: data })
      if (path.startsWith('/api/audio/')) {
        fetches.push(path)
        formats.push(req.headers()['x-audio-format'] || 'wav')
        if (path === '/api/audio/fallback' && formats.at(-1) === 'flac') {
          return r.fulfill({ contentType: 'audio/flac', body: Buffer.from('invalid') })
        }
      }
      if (path.startsWith('/api/audio/'))
        return r.fulfill({ contentType: 'audio/wav', body: wav(data.stage === 'check' ? 1 : 12) })
      if (path === '/api/vote') {
        if (req.headers()['x-playback'] !== 'inline') errors.push('missing opt-in')
        if (!/^wav,\d+,\d+,\d+$/.test(req.headers()['x-clip-ms']))
          errors.push('missing client timings')
        votes.push(req.postDataJSON())
        data = {
          ...data,
          number: data.number + 1,
          step: String(data.number + 1),
          audio: '/api/audio/' + (data.number + 1),
        }
        if (data.number === 2)
          return r.fulfill({
            headers: { 'X-Ballot-State': JSON.stringify(data) },
            contentType: 'audio/wav',
            body: wav(12),
          })
        return r.fulfill({ json: data })
      }
      return r.abort()
    })
    await p.goto('https://test.invalid/vote?lang=ta')
    const playing = () =>
      p.waitForFunction(
        () =>
          !document.querySelector('audio').paused &&
          document.querySelector('audio').currentTime > 0,
      )
    await playing()
    assert.equal(await p.innerText('#answers legend'), 'What emotion do you hear?')
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
    await p.click('#answers label:first-child')
    await p.waitForSelector('#next:enabled')
    assert(await p.evaluate(() => document.querySelector('audio').currentTime < 4))
    await p.click('#next')
    await p.getByText('Clip 2 of 15').waitFor()
    await playing()
    assert.deepEqual(fetches, ['/api/audio/one'])
    assert.equal(votes.length, 1)
    assert.equal(votes[0].emotion, 'happy')
    await p.uncheck('#autoplay')
    await p.click('#answers label:last-child')
    await p.click('#next')
    await p.getByText('Clip 3 of 15').waitFor()
    await p.waitForSelector('#play:enabled')
    assert.deepEqual(fetches, ['/api/audio/one', '/api/audio/3'])
    assert(await p.evaluate(() => document.querySelector('audio').paused))
    assert(await p.locator('#answers').evaluate((e) => e.disabled))
    await p.click('#play')
    await playing()
    await p.click('#play')
    assert(await p.evaluate(() => document.querySelector('audio').paused))
    data = { ...data, stage: 'check', checks: 2, number: 1, question: 'Number?', kind: 'number' }
    await p.reload()
    await playing()
    assert(await p.locator('#answers').evaluate((e) => e.disabled))
    await p.waitForSelector('#answers:enabled')
    assert(await p.evaluate(() => document.querySelector('audio').ended))
    data = { ...data, stage: 'vote', protocol: undefined }
    await p.reload()
    await p.waitForSelector('#play:enabled')
    assert(await p.isHidden('#playbackOptions'))
    assert.match(await p.innerText('#answers legend'), /END/)
    assert(await p.evaluate(() => document.querySelector('audio').paused))
    data.protocol = 2
    data = { ...data, step: 'fallback', audio: '/api/audio/fallback' }
    await p.reload()
    await playing()
    assert.deepEqual(formats.slice(-2), ['flac', 'wav'])
    assert.deepEqual(fetches.slice(-2), ['/api/audio/fallback', '/api/audio/fallback'])
    assert.equal(votes.length, 2)

    data = { ...data, step: 'regular', audio: '/api/audio/regular' }
    await p.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play
      let blocked = true
      HTMLMediaElement.prototype.play = function () {
        if (blocked) {
          blocked = false
          return Promise.reject(new DOMException('Blocked', 'NotAllowedError'))
        }
        return play.call(this)
      }
    })
    await p.reload()
    await p.getByText('Tap play to listen').waitFor()
    await p.click('#play')
    await playing()
    assert.deepEqual(errors, [])
    console.log(
      'Mobile autoplay, early vote, next clip, opt-out, checks, legacy and blocked playback passed',
    )
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
