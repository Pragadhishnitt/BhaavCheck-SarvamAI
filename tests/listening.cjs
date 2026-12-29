// Isolated phone flow. No study connection, microphone or real materials.
const { chromium } = require('playwright')
const { servePage } = require('./fixtures/listener.cjs')
const assert = require('node:assert/strict')
const numbers = {
  en: '23',
  ta: '௨௩',
  hi: '२३',
  te: '౨౩',
  ml: '൨൩',
  kn: '೨೩',
  bn: '২৩',
  mr: '२३',
  gu: '૨૩',
  pa: '੨੩',
  od: '୨୩',
}

const { silentWav } = require('./fixtures/audio.cjs')

async function run() {
  const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH })
  try {
    const errors = [],
      submissions = []
    const page = await browser.newPage({
      viewport: { width: 360, height: 740 },
      isMobile: true,
      hasTouch: true,
    })
    page.on('pageerror', (err) => errors.push(err.name))
    page.setDefaultTimeout(6000)
    const wav = silentWav()
    await page.route('**/*', async (route) => {
      const req = route.request(),
        url = new URL(req.url()),
        path = url.pathname
      if (url.hostname !== 'ballot.invalid') return route.abort()
      if (path === '/vote') return servePage(route)
      if (path.startsWith('/listen/'))
        return route.fulfill({ path: 'voter/listener/' + path.split('/').at(-1) })
      if (path.startsWith('/api/audio/'))
        return route.fulfill({ contentType: 'audio/wav', body: wav })
      if (path === '/api/check') submissions.push(req.postDataJSON())
      if (path !== '/api/check' && path !== '/api/state') return route.fulfill({ status: 404 })
      const i = submissions.length
      const step =
        i < 2
          ? {
              stage: 'check',
              number: i + 1,
              checks: 2,
              kind: i ? 'time' : 'number',
              credit: i ? undefined : 'fleurs',
              question: i
                ? 'When does the library open in the morning?'
                : 'How many people were in the room?',
            }
          : { stage: 'vote', number: 1 }
      return route.fulfill({
        json: { total: 15, step: 'step' + i, audio: '/api/audio/' + i, ...step },
      })
    })
    for (const [lang, digits] of Object.entries(numbers)) {
      submissions.length = 0
      await page.goto('https://ballot.invalid/vote?lang=' + lang)
      const input = page.locator('#answers input'),
        next = page.locator('#next')
      for (let i = 0; i < 2; i++) {
        await page.getByText('Check ' + (i + 1) + ' of 2').waitFor()
        assert(await input.isDisabled())
        assert.equal(await page.locator('#credit').isVisible(), i === 0)
        assert(await page.locator('#flags').isHidden())
        assert.equal(await input.getAttribute('type'), i ? 'time' : 'text')
        await page.click('#play')
        await page.getByText('Replay', { exact: true }).waitFor()
        assert(await next.isDisabled())
        if (!i) {
          assert.equal(await input.getAttribute('inputmode'), 'numeric')
          await input.fill('12x')
          assert(await next.isDisabled())
        }
        await input.fill(i ? '08:45' : digits)
        assert(await page.evaluate(() => innerWidth >= document.documentElement.scrollWidth))
        await next.click()
      }
      await page.getByText('Clip 1 of 15').waitFor()
      assert.deepEqual(submissions, [
        { step: 'step0', response: digits },
        { step: 'step1', response: '08:45' },
      ])
      assert(await page.locator('#flags').isVisible())
      assert(await page.locator('#credit').isHidden())
      assert.equal(await page.locator('#answers input[type=radio]').count(), 6)
      await page.click('#play')
      await page.getByText('Replay', { exact: true }).waitFor()
      await page.locator('#answers label').first().click()
      assert(await next.isEnabled())
    }
    assert.deepEqual(errors, [])
    console.log(
      'All eleven phone flows passed. Playback, native digits, time, submissions and emotion controls.',
    )
  } finally {
    await browser.close()
  }
}
run().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
