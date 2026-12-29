'use strict'
const $ = (s) => document.querySelector(s)
const make = (tag, text = '', cls = '') => {
  const el = document.createElement(tag)
  el.textContent = text
  el.className = cls
  return el
}
const report = $('#report'),
  statusLine = $('#status')
let code = '',
  language = '',
  pending,
  latest
const methods = [
  ['Listening checks', ['ta', 'hi', 'en', 'te', 'ml', 'kn']],
  ['Self-reported understanding', ['bn', 'mr', 'gu', 'pa', 'od']],
]
function progress(n, max, description) {
  const meter = make('progress')
  meter.ariaLabel = description
  meter.max = max || 1
  meter.value = n
  return meter
}
function render(data) {
  const { rows, languages, mode } = data
  const prior = document.activeElement.id,
    expanded = new Set([...report.querySelectorAll('details[open]')].map((x) => x.id))
  report.replaceChildren()
  $('#leave').hidden = mode !== 'judge'
  if (mode === 'progress') {
    report.append(
      make('h1', 'Listening across India'),
      make(
        'p',
        'Completed, cleared sessions across 11 languages. Each session includes several judgments.',
      ),
    )
    const peak = Math.max(1, ...rows.map((r) => r.votes))
    for (const [name, langs] of methods) {
      const grid = make('div', '', 'grid')
      for (const lang of langs) {
        const row = rows.find((x) => x.lang === lang),
          card = make('article', languages[lang])
        card.append(
          make('b', row?.votes ? row.votes + ' votes' : '—'),
          progress(
            row?.votes || 0,
            peak,
            languages[lang] + ' votes relative to the busiest language',
          ),
          make(
            'small',
            row?.votes
              ? row.sessions + (row.sessions === 1 ? ' session' : ' sessions')
              : row
                ? 'Awaiting votes'
                : 'No public study',
          ),
        )
        grid.append(card)
      }
      report.append(make('h2', name), grid)
    }
    return
  }
  report.append(
    make('h1', 'What did listeners hear?'),
    make(
      'p',
      'Cleared judgments, released in groups of five sessions per language. Each target needs ten judgments from five sessions. Small cells and complements are withheld.',
    ),
  )
  const pick = make('select')
  pick.id = 'language'
  pick.ariaLabel = 'Study language'
  for (const [name, langs] of methods) {
    const group = make('optgroup')
    group.label = name
    for (const lang of langs) group.append(new Option(languages[lang], lang))
    pick.append(group)
  }
  if (language) pick.value = language
  language = pick.value
  pick.onchange = () => {
    language = pick.value
    render(data)
  }
  report.append(
    pick,
    make('h2', languages[language] + ' · ' + methods.find((x) => x[1].includes(language))[0]),
  )
  const grid = make('div', '', 'grid')
  for (const target of ['happy', 'sad', 'angry', 'fear', 'neutral']) {
    const r = rows.find((x) => x.lang === language && x.target === target)
    const card = make('article', target.toUpperCase())
    if (!r) card.append(make('p', 'Awaiting sufficient evidence'))
    else {
      if (r.recognized != null)
        card.append(
          make('b', ((100 * r.recognized) / r.votes).toFixed(1) + '%'),
          progress(r.recognized, r.votes, target + ' recognition'),
          make('small', r.recognized + ' recognized out of ' + r.votes),
        )
      else card.append(make('p', 'Recognition withheld'))
      card.append(make('small', r.votes + ' votes · ' + r.sessions + ' sessions'))
      if (r.breakdown) {
        const detail = make('details')
        detail.id = language + '-' + target
        detail.open = expanded.has(detail.id)
        detail.append(make('summary', 'Verify counts'))
        for (const [k, n] of Object.entries(r.breakdown)) detail.append(make('p', k + ' · ' + n))
        card.append(detail)
      }
    }
    grid.append(card)
  }
  report.append(
    grid,
    make(
      'p',
      'All playback versions. Uncertain answers stay in the denominator. Sessions can include repeated votes. Descriptive results cannot establish a cause.',
    ),
  )
  const approved = data.approved.filter((x) => x.lang === language)
  const designs = {
    contrast: 'Contrast two emotions on the same line',
    repeat: 'Repeat the same request',
    voice: 'Compare two voices on the same line',
    wording: 'Compare neutral and suggestive wording',
    length: 'Test different passage lengths',
    coverage: 'Recruit additional listeners',
  }
  if (approved.length) report.append(make('h2', 'Approved findings · historical snapshots'))
  for (const x of approved) {
    const card = make('article', x.date + ' · ' + x.target)
    card.append(
      make('b', x.confused + ' of ' + x.votes + ' heard as a different emotion'),
      make('p', 'Proposed test · ' + designs[x.design]),
      make('small', x.sessions + ' sessions · playback ' + x.protocol + ' · source ' + x.snapshot),
    )
    report.append(card)
  }
  const download = make('button', 'Export this language ↓')
  download.onclick = () => {
    const url = URL.createObjectURL(
      new Blob(
        [
          JSON.stringify(
            {
              captured: latest.captured,
              language,
              rows: rows.filter((r) => r.lang === language),
              approved,
            },
            null,
            2,
          ),
        ],
        { type: 'application/json' },
      ),
    )
    const link = make('a')
    link.href = url
    link.download = language + '-aggregate.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  }
  report.append(download)
  if (prior === 'language') pick.focus({ preventScroll: true })
}
const form = $('form'),
  invite = $('#invite'),
  reveal = $('#reveal'),
  submit = $('button[type=submit]'),
  feedback = $('#feedback')
const wave = $('.intro svg')
for (let i = 0; i < 60; i++) {
  const bar = document.createElementNS(wave.namespaceURI, 'rect')
  const h = 5 + Math.abs(Math.sin(i * 0.19) ** 2 * Math.cos(i * 0.84)) * 74
  for (const [key, value] of Object.entries({
    x: 6 * i,
    y: 43 - h / 2,
    width: 4,
    height: h,
    rx: 2,
    fill: i < 30 ? '#ffb784' : '#8fd8c4',
  }))
    bar.setAttribute(key, value)
  wave.append(bar)
}
function conceal() {
  invite.type = 'password'
  reveal.textContent = 'Show'
  reveal.setAttribute('aria-pressed', 'false')
}
reveal.onclick = () => {
  if (invite.type === 'text') conceal()
  else {
    invite.type = 'text'
    reveal.textContent = 'Hide'
    reveal.setAttribute('aria-pressed', 'true')
  }
}
function errorHint(text) {
  feedback.textContent = text
  invite.setAttribute('aria-invalid', String(Boolean(text)))
}
invite.oninput = () => errorHint('')
function lock(error = '') {
  code = ''
  latest = null
  pending?.abort()
  report.replaceChildren()
  $('form').hidden = false
  $('#leave').hidden = $('#refresh').hidden = true
  statusLine.textContent = 'Invitation only'
  invite.value = ''
  conceal()
  errorHint(error)
  invite.focus({ preventScroll: true })
}
async function refresh() {
  if (pending || document.hidden) return
  const controller = new AbortController()
  pending = controller
  const timer = setTimeout(() => controller.abort(), 12000)
  try {
    const response = await fetch('/api/results', {
      // Public responses already carry no-store. Allow reuse of this page's preload.
      cache: code ? 'no-store' : 'default',
      signal: controller.signal,
      headers: code ? { Authorization: 'Bearer ' + code } : {},
    })
    if (controller.signal.aborted) return
    if (response.status === 401) {
      lock(
        code ? 'Code not accepted. Check your invitation or ask the organizer for a new code.' : '',
      )
      return
    }
    if (!response.ok) throw Error()
    const data = await response.json()
    if (controller.signal.aborted) return
    form.hidden = true
    $('#refresh').hidden = false
    errorHint('')
    if (
      !latest ||
      latest.mode !== data.mode ||
      JSON.stringify([latest.rows, latest.approved]) !== JSON.stringify([data.rows, data.approved])
    )
      render(data)
    latest = data
    statusLine.textContent =
      'Updated ' + new Date(data.captured).toLocaleTimeString() + ' · every 30 s'
  } catch {
    if (!form.hidden) lock('Unable to reach the report. Check your connection and try again.')
    else
      statusLine.textContent = latest
        ? 'Stale · last updated ' + new Date(latest.captured).toLocaleTimeString()
        : 'Unavailable · retry'
  } finally {
    clearTimeout(timer)
    pending = null
    submit.disabled = invite.disabled = reveal.disabled = false
    submit.textContent = 'Open results →'
  }
}
form.onsubmit = (e) => {
  e.preventDefault()
  if (pending) return
  const value = invite.value.trim()
  if (value.length < 32) {
    errorHint('Paste the complete invitation code.')
    invite.focus()
    return
  }
  code = value
  invite.value = ''
  conceal()
  errorHint('')
  submit.disabled = invite.disabled = reveal.disabled = true
  submit.textContent = 'Checking code…'
  refresh()
}
$('#leave').onclick = () => lock()
$('#refresh').onclick = refresh
document.addEventListener('visibilitychange', () => {
  if (form.hidden) refresh()
  else conceal()
})
window.addEventListener('pagehide', () => {
  if (code) lock()
})
setInterval(() => {
  if ($('form').hidden) refresh()
}, 30000)
refresh()
