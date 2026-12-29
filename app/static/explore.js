'use strict'
const $ = (id) => document.getElementById(id)
const titles = {
  emotions: [
    'Compare',
    'emotions',
    'See the requested emotion, listener responses and the evidence behind each rate.',
  ],
  review: ['Review', 'samples', 'Listen, flag issues and download your own review notes.'],
  results: ['Listening', 'results', 'Select an emotion to follow the votes behind it.'],
  research: [
    'Research',
    'agent',
    'Explore published counts or sign in for a Sarvam 105B investigation.',
  ],
  library: [
    'Sample',
    'library',
    'Listen to real takes, review the delivery and try another emotion.',
  ],
  create: ['New', 'experiment', 'Keep the words fixed and change the requested emotion.'],
  scenes: ['Voice', 'scenes', 'Compare two speakers, turn by turn.'],
  findings: [
    'Your',
    'findings',
    'Revisit this tab’s investigations with the original counts attached.',
  ],
}
const moods = ['happy', 'sad', 'angry', 'fear', 'neutral']
const names = {
  ta: 'Tamil',
  hi: 'Hindi',
  en: 'English',
  te: 'Telugu',
  ml: 'Malayalam',
  kn: 'Kannada',
  bn: 'Bengali',
  mr: 'Marathi',
  gu: 'Gujarati',
  pa: 'Punjabi',
  od: 'Odia',
}
const label = (s) => s[0].toUpperCase() + s.slice(1)
const pct = (r) => ((100 * r.recognized) / r.votes).toFixed(1) + '%'
const date = (t) =>
  new Date(t).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
const el = (tag, text, cls = '') => {
  const n = document.createElement(tag)
  n.textContent = text
  n.className = cls
  return n
}
const action = (text, fn, cls = 'link') => {
  const n = el('button', text, cls)
  n.onclick = fn
  return n
}
const fold = (title, value) => {
  const n = el('details', '')
  n.append(el('summary', title), el('pre', JSON.stringify(value, null, 2)))
  return n
}
function download(file, content) {
  const a = el('a', '')
  a.href = URL.createObjectURL(
    new Blob([typeof content === 'string' ? content : JSON.stringify(content, null, 2)], {
      type: typeof content === 'string' ? 'text/plain' : 'application/json',
    }),
  )
  a.download = 'BhaavCheck-' + file
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 3000)
}
let lang = 'ta',
  target = 'sad',
  data = null,
  samples = [],
  loading = false,
  running = false,
  page
const findings = [],
  notes = {},
  drafts = {}
const group = () => data?.results.rows.filter((r) => r.lang === lang) || []
const selected = () => group().find((r) => r.target === target)
const localClips = () => samples.filter((c) => c.lang === lang)
const source = 'https://bhaavcheck-studio.vercel.app/api/explore'
for (const [key, name] of Object.entries(names)) $('language').add(new Option(name, key))
for (const id of ['first', 'second', 'styleA', 'styleB', 'target']) {
  const options = id.startsWith('style') ? [...moods, 'confused', 'whisper', 'shout'] : moods
  for (const k of options) $(id).add(new Option(label(k), k))
}
function view() {
  page = Object.hasOwn(titles, location.hash.slice(1)) ? location.hash.slice(1) : 'results'
  for (const k of Object.keys(titles)) $('view-' + k).hidden = k !== page
  for (const a of document.querySelectorAll('nav a')) {
    if (a.hash === '#' + page) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  }
  for (const a of document.querySelectorAll('audio')) a.pause()
  if (page === 'review') reviewDesk()
  if (page === 'library') library()
  $('language').parentElement.hidden = page === 'findings'
  const [a, b, c] = titles[page]
  $('title').replaceChildren(a + ' ', el('em', b))
  $('subtitle').textContent = c
  $('title').focus({ preventScroll: true })
  window.scrollTo(0, 0)
}
window.onhashchange = view
function go(where) {
  if (page === where) view()
  else location.hash = where
}
function chooseLanguage(code) {
  compare = ''
  lang = code
  $('language').value = lang
  target =
    group().find((r) => r.recognized !== null && r.target === 'sad')?.target ||
    group().find((r) => r.recognized !== null)?.target ||
    'sad'
  render()
  if (page === 'review') reviewDesk()
  if (page === 'library') library()
  loadDraft()
}
$('language').onchange = (e) => chooseLanguage(e.target.value)
function selectMood(key) {
  target = key
  if (compare === target) compare = ''
  render()
}
$('target').onchange = (e) => selectMood(e.target.value)
function drawChart() {
  const row = selected(),
    box = $('detail'),
    chart = $('chart')
  chart.replaceChildren()
  $('method').textContent =
    names[lang] +
    ' · ' +
    (['ta', 'hi', 'en', 'te', 'ml', 'kn'].includes(lang)
      ? 'Two listening checks passed'
      : 'Self-reported understanding')
  for (const key of moods) {
    const r = group().find((x) => x.target === key)
    const b = action('', () => selectMood(key), 'bar')
    const visible = r?.recognized != null
    const mark = el(visible ? 'progress' : 'small', visible ? '' : 'No votes')
    if (visible) {
      mark.max = r.votes
      mark.value = r.recognized
      mark.setAttribute('aria-label', label(key) + ' recognition')
    }
    b.append(label(key), mark, el('span', visible ? pct(r) : r ? r.votes + ' votes' : '—'))
    b.setAttribute('aria-pressed', key === target)
    chart.append(b)
  }
  box.replaceChildren(el('div', names[lang] + ' · ' + label(target), 'kicker'))
  if (row?.recognized != null) {
    box.append(
      el('strong', pct(row)),
      el('h2', row.recognized + ' of ' + row.votes + ' votes matched'),
      el(
        'p',
        row.sessions +
          ' sessions · ' +
          (row.votes - row.recognized - row.breakdown.unsure) +
          ' different emotion · ' +
          row.breakdown.unsure +
          ' can’t tell.',
      ),
      row.research_ready
        ? action('Explore this result →', () => go('research'), 'primary')
        : el('p', 'Preliminary counts · More sessions needed for research.'),
    )
    if (row.breakdown)
      box.append(
        el(
          'p',
          Object.entries(row.breakdown)
            .map(([k, n]) => responseLabel(k) + ' ' + n)
            .join(' · '),
        ),
      )
  } else {
    box.append(
      el('h2', 'No votes yet'),
      el('p', 'No completed, cleared session has contributed to this emotion yet.'),
      action('Explore Tamil results →', () => chooseLanguage('ta'), 'primary'),
    )
  }
  box.append(action('Hear ' + names[lang] + ' samples →', () => go('library'), 'link'))
  if (row)
    box.append(fold('Published evidence', { source, captured: data.results.captured, ...row }))
}
function render() {
  $('target').value = target
  for (const control of document.querySelectorAll(
    '#chartModes button,#units,#svg,#png,#csv,#investigatePair,#emotionA,#emotionB',
  ))
    control.disabled = !data
  if (data) {
    const rows = data.progress.rows
    const total = (k) => rows.reduce((s, r) => s + r[k], 0).toLocaleString()
    $('metrics').replaceChildren(
      el('b', total('votes') + ' votes'),
      el('span', total('sessions') + ' sessions'),
      el('span', 'Across all languages'),
    )
    $('coverage').replaceChildren()
    for (const [code, name] of Object.entries(names)) {
      const r = rows.find((x) => x.lang === code)
      const button = action(
        name,
        () => {
          chooseLanguage(code)
          window.scrollTo(0, 0)
        },
        'language',
      )
      button.setAttribute('aria-pressed', code === lang)
      button.append(
        el(
          'small',
          r.votes + ' votes · ' + r.sessions + ' session' + (r.sessions === 1 ? '' : 's'),
        ),
      )
      $('coverage').append(button)
    }
    drawChart()
    pairView()
    plotEmotions()
  } else {
    $('plot').textContent = $('chart').textContent =
      'Waiting for live results. You can still explore the sample library.'
    $('detail').replaceChildren(action('Explore samples →', () => go('library'), 'primary'))
  }
  const row = selected()
  const ready = !!row?.research_ready
  compare = otherOptions($('against'), target, compare, true)
  $('against').disabled = !ready || $('against').disabled
  $('preview').replaceChildren(el('b', names[lang] + ' · ' + label(target)))
  if (ready) {
    $('preview').append(
      el(
        'p',
        row.recognized +
          ' matches / ' +
          row.votes +
          ' votes from ' +
          row.sessions +
          ' sessions · ' +
          pct(row),
      ),
      el('small', 'What could affect recognition, and which controlled test should we try next?'),
    )
    if (compare) {
      const b = rowFor(compare)
      $('preview').append(
        el('p', label(compare) + ' · ' + b.recognized + ' / ' + b.votes + ' votes · ' + pct(b)),
        el('small', difference(row, b)),
      )
    }
  } else {
    $('preview').append(
      el(
        'p',
        !data
          ? 'Waiting for published evidence.'
          : row
            ? pct(row) +
              ' · ' +
              row.recognized +
              ' of ' +
              row.votes +
              ' votes matched. Research needs 10 votes, with at least 5 sessions contributing matches and 5 contributing other answers.'
            : 'No eligible votes yet.',
      ),
      action('Try Tamil · Sad →', () => chooseLanguage('ta')),
    )
  }
  $('runGuest').disabled = !ready || running
  const prior = findings.find(
    (f) => f.language === lang && f.target === target && f.compare === compare,
  )
  if (prior) showFinding($('answer'), prior)
  else
    $('answer').replaceChildren(
      el('h2', 'What you’ll get'),
      el(
        'p',
        'Counts only gives you a research brief, evidence JSON, a public reproduction file, redacted JSON and a Cowork ZIP.',
      ),
      el(
        'p',
        'Quick and Deep open the owner Research Agent with your selection. Preview the current evidence there before running the model.',
      ),
      el('h3', 'Evidence rules'),
      el(
        'p',
        'The server checks every citation against the evidence supplied to the model. A hypothesis is a suggestion to test. Votes alone cannot establish a cause.',
      ),
      el(
        'p',
        'Sessions can include multiple judgments. Guest reports contain only published evidence.',
      ),
    )
}
async function refresh() {
  if (loading) return
  loading = true
  $('reload').disabled = true
  try {
    const res = await fetch('/api/explore')
    if (!res.ok) throw Error()
    const incoming = await res.json()
    const changed =
      data?.snapshot !== incoming.snapshot ||
      JSON.stringify(data?.progress.rows) !== JSON.stringify(incoming.progress.rows)
    data = incoming
    $('fresh').textContent = 'Updated ' + date(data.results.captured)
    if (changed) render()
  } catch {
    $('fresh').textContent = data
      ? 'Offline · Showing last update from ' + date(data.results.captured)
      : 'Reports unavailable · Try refresh'
  } finally {
    loading = false
    $('reload').disabled = false
  }
}
$('reload').onclick = refresh
setInterval(() => {
  if (!document.hidden && !running && !ownerGate.open) refresh()
}, 30000)
function showFinding(box, f) {
  const row = f.evidence.get_emotion_breakdown[0]
  const evidenceFile = publicEvidence(f)
  const name =
    names[f.language] + ' · ' + label(f.target) + (f.compare ? ' vs ' + label(f.compare) : '')
  let text =
    label(f.target) +
    ' · ' +
    row.recognized +
    ' of ' +
    row.votes +
    ' votes matched (' +
    pct(row) +
    ') across ' +
    row.sessions +
    ' sessions.'
  if (f.compare) {
    const b = f.evidence.get_confusion_matrix[1]
    text +=
      ' ' +
      label(b.target) +
      ' · ' +
      b.recognized +
      ' of ' +
      b.votes +
      ' votes matched (' +
      pct(b) +
      ') across ' +
      b.sessions +
      ' sessions. ' +
      difference(row, b)
  }
  box.replaceChildren(
    el(
      'div',
      f.mode === 'offline'
        ? 'Counts only · No AI call'
        : f.model + ' · ' + label(f.mode) + ' · ' + f.calls + ' call' + (f.calls === 1 ? '' : 's'),
      'kicker',
    ),
    el('h2', name),
    el('p', text),
    el('b', 'Possible explanation'),
    el('p', f.hypothesis),
    el('b', 'Next experiment'),
    el('p', f.experiment),
    el('small', 'Frozen ' + date(f.captured) + ' · ' + f.snapshot),
  )
  box.append(exportOptions(f))
  const verify = el('details', '')
  verify.append(el('summary', 'Verify counts ↗'))
  for (const item of f.redacted.matrix) {
    verify.append(
      el(
        'p',
        label(item.target) +
          ' · ' +
          (item.correct == null
            ? 'Below research minimum'
            : item.correct +
              ' / ' +
              item.votes +
              ' = ' +
              ((100 * item.correct) / item.votes).toFixed(1) +
              '%') +
          ' · ' +
          item.sessions +
          ' sessions',
      ),
    )
  }
  box.append(verify)
  for (const [tool, items] of Object.entries(f.evidence)) {
    for (const item of items) {
      if (f.refs.includes(item.ref))
        box.append(
          fold(
            item.ref +
              ' · ' +
              (item.target ? label(item.target) + ' recognition' : tool.replaceAll('_', ' ')),
            item,
          ),
        )
    }
  }
  box.append(
    fold(
      f.mode === 'offline' ? 'Inspect published inputs' : 'Inspect evidence supplied to the model',
      { method: f.method, language: f.language, tools: f.tools, evidence: f.evidence, source },
    ),
    action(
      'Open draft in Create →',
      () => {
        chooseLanguage(f.language)
        editDraft(f.target, f.experiment, null, f.design)
        go('create')
      },
      'primary',
    ),
    el('br', ''),
    action('Evidence JSON ↓', () =>
      download(f.language + '-' + f.target + '.json', { source, ...evidenceFile }),
    ),
    action('Research brief ↓', () =>
      download(
        'brief.md',
        [
          '# ' + name,
          text,
          'Hypothesis — ' + f.hypothesis,
          'Next experiment — ' + f.experiment,
          'Snapshot ' + f.snapshot + ' · ' + f.captured,
          source,
          JSON.stringify(f.evidence, null, 2),
        ].join('\n\n'),
      ),
    ),
  )
}
function historyView() {
  const box = $('history')
  box.replaceChildren()
  if (!findings.length)
    box.append(
      el('p', 'Run an investigation to save your first result here.'),
      action('Open Research →', () => go('research'), 'primary'),
    )
  for (const f of findings) {
    const card = el('article', '', 'panel')
    showFinding(card, f)
    box.append(card)
  }
}
const ownerGate = $('ownerGate')
const ownerForm = $('ownerForm')
const ownerPassword = $('ownerPassword')
const guestMode = () => document.querySelector('input[name=mode]:checked').value
let ownerDestination,
  signingIn = false

function labelResearchAction() {
  $('runGuest').textContent =
    guestMode() === 'offline' ? 'Get counts and exports →' : 'Continue as owner →'
}
for (const radio of document.querySelectorAll('input[name=mode]'))
  radio.onchange = labelResearchAction
labelResearchAction()

async function readSession() {
  const response = await fetch('/api/admin/session', { cache: 'no-store' })
  if (!response.ok) throw Error('Could not check your session. Try again.')
  return response.json()
}

async function openOwner(input) {
  const params = new URLSearchParams({
    language: input.language,
    target: input.target,
    compare: input.compare,
    mode: input.mode,
  })
  ownerDestination = '/results#from-explore?' + params
  $('ownerSelection').textContent =
    names[input.language] +
    ' · ' +
    label(input.target) +
    (input.compare ? ' vs ' + label(input.compare) : '') +
    ' · ' +
    label(input.mode)
  $('running').textContent = 'Checking owner access…'
  try {
    const session = await readSession()
    if (page !== 'research') {
      $('running').textContent = ''
      return
    }
    if (session.owner) {
      location.assign(ownerDestination)
      return
    }
    $('running').textContent = ''
    ownerGate.showModal()
  } catch (e) {
    $('running').textContent = e.message || 'Unable to reach Studio. Retry or use Counts only.'
  }
}
function closeOwner() {
  if (!signingIn) ownerGate.close()
}
$('dismissOwner').onclick = closeOwner
ownerGate.oncancel = (event) => {
  if (signingIn) event.preventDefault()
}
ownerGate.onclose = () => {
  ownerForm.reset()
  $('ownerError').textContent = ''
}
$('stayGuest').onclick = () => {
  closeOwner()
  document.querySelector('input[name=mode][value=offline]').checked = true
  labelResearchAction()
  $('runGuest').focus()
}
ownerForm.onsubmit = async (event) => {
  event.preventDefault()
  if (signingIn) return
  signingIn = true
  $('ownerError').textContent = ''
  $('ownerContinue').textContent = 'Signing in…'
  for (const control of ownerForm.elements) control.disabled = true
  try {
    // Recheck in case the session expired or another tab already signed in.
    const session = await readSession()
    if (!session.owner) {
      const auth = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrf },
        body: JSON.stringify({ password: ownerPassword.value }),
      })
      const result = await auth.json()
      if (!auth.ok || !result.owner) throw Error(result.detail || 'Sign-in failed. Try again.')
    }
    ownerGate.close()
    location.assign(ownerDestination)
  } catch (error) {
    $('ownerError').textContent = error.message || 'Sign-in failed. Try again.'
  } finally {
    ownerPassword.value = ''
    signingIn = false
    for (const control of ownerForm.elements) control.disabled = false
    $('ownerContinue').textContent = 'Sign in and continue →'
    if (ownerGate.open) ownerPassword.focus()
  }
}
$('runGuest').onclick = async () => {
  if (running || selected()?.recognized == null) return
  const input = {
    language: lang,
    target,
    compare,
    mode: guestMode(),
    snapshot: data.snapshot,
  }
  running = true
  $('runGuest').disabled = true
  try {
    if (input.mode !== 'offline') {
      await openOwner(input)
      return
    }
    $('running').textContent = 'Preparing evidence…'
    const res = await fetch('/api/explore/research', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Studio-Action': 'investigate' },
      body: JSON.stringify(input),
    })
    const f = await res.json()
    if (!res.ok) throw Error(f.detail || 'Investigation unavailable.')
    findings.unshift(f)
    historyView()
    $('running').replaceChildren(action('Saved to Findings →', () => go('findings')))
    if (page === 'research' && innerWidth < 760) $('answer').scrollIntoView()
  } catch (e) {
    $('running').textContent = e.message
  } finally {
    running = false
    render()
  }
}
function library() {
  const box = $('clips')
  for (const player of box.querySelectorAll('audio')) player.pause()
  box.replaceChildren()
  for (const clip of localClips()) {
    const card = el('article', '', 'panel')
    const player = el('audio', '')
    player.controls = true
    player.preload = 'none'
    player.src = '/static/samples/' + clip.file
    player.onplay = () => {
      for (const other of box.querySelectorAll('audio')) if (other !== player) other.pause()
    }
    const text = el('h3', clip.sentence)
    text.lang = lang === 'od' ? 'or' : lang
    const note = el('textarea', '')
    note.rows = 2
    note.maxLength = 2000
    note.placeholder = 'What did you hear?'
    note.value = notes[clip.file] || ''
    note.oninput = () => {
      notes[clip.file] = note.value
      const review = states.get(clip.file)
      if (review) review.done = false
    }
    const wrap = el('label', 'Local review note')
    wrap.append(note)
    card.append(
      el('div', names[lang] + ' · ' + label(clip.target) + ' · Take ' + clip.take_no, 'kicker'),
      text,
      el('p', clip.voice + ' · ' + clip.duration.toFixed(1) + ' s'),
      player,
      wrap,
      action('Save note ↓', () => download('review.json', { ...clip, note: note.value })),
      action('Review →', () => guestReview(clip)),
      action('Try in Create →', () => {
        editDraft(clip.target, '', clip.sentence)
        go('create')
      }),
    )
    box.append(card)
  }
  if (!box.childElementCount)
    box.append(el('p', 'Sample audio unavailable. Reload the page to try again.'))
}
const controls = [
  'design',
  'alternative',
  'sentence',
  'first',
  'second',
  'repeats',
  'dialogue',
  'styleA',
  'styleB',
]
function loadDraft() {
  const clips = localClips(),
    a = clips[0]
  const prior = drafts[lang]
  const defaults = {
    design: 'contrast',
    alternative: '',
    sentence: a?.sentence || '',
    first: a?.target || 'sad',
    second: clips[1]?.target || (a?.target === 'happy' ? 'sad' : 'happy'),
    repeats: '3',
    dialogue: clips.map((c) => c.sentence).join('\n'),
    styleA: a?.target || 'sad',
    styleB: clips[1]?.target || 'whisper',
    placement: true,
    plan: '',
  }
  const d = prior?.edited ? prior : defaults
  for (const id of controls) $(id).value = d[id]
  $('placement').checked = d.placement
  $('plan').textContent = d.plan
  preview()
}
function editDraft(mood, plan, sentence, design = 'contrast') {
  if (
    drafts[lang]?.edited &&
    !confirm('Replace the current comparison draft for ' + names[lang] + '?')
  )
    return
  $('design').value = design
  $('first').value = mood
  $('second').value = mood === 'neutral' ? 'sad' : 'neutral'
  $('plan').textContent = plan
  $('sentence').value = sentence || localClips()[0]?.sentence || $('sentence').value
  preview(true)
}
function tag(line, style, repeat) {
  const prefix = style === 'neutral' ? '' : '<' + style + '>'
  return prefix + (repeat ? line.replace(/(?<=[.!?।॥…])(\s+)(?=\S)/gu, '$1' + prefix) : line)
}
function preview(edited = false) {
  const d = Object.fromEntries(controls.map((k) => [k, $(k).value]))
  Object.assign(d, {
    plan: $('plan').textContent,
    placement: $('placement').checked,
    edited: edited || drafts[lang]?.edited,
  })
  drafts[lang] = d
  const line = d.sentence.trim().normalize('NFC')
  const alt = d.alternative.trim().normalize('NFC')
  $('comparison').hidden = d.design !== 'contrast'
  $('wording').hidden = d.design !== 'wording'
  const prompt = tag(line, d.first, d.placement)
  const variants = {
    contrast: [prompt, tag(line, d.second, d.placement)],
    voice: ['Voice A · ' + prompt, 'Voice B · ' + prompt],
    wording: [prompt, tag(alt, d.first, d.placement)],
    repeat: [prompt],
    length: [1, 2, 4, 6].map(
      (n) => n + ' sentence' + (n === 1 ? '' : 's') + ' · ' + Array(n).fill(prompt).join(' '),
    ),
    coverage: ['Balance exposure in fresh blind sessions.'],
  }[d.design]
  const valid = (x) =>
    /\p{L}/u.test(x) &&
    !/[\r\n<>[\]]/u.test(x) &&
    (!d.placement || x.split(/(?<=[.!?।॥…])\s+(?=\S)/u).length <= 2)
  const ok =
    d.design === 'coverage' ||
    (valid(line) &&
      (d.design !== 'contrast' || d.first !== d.second) &&
      (d.design !== 'wording' || (valid(alt) && alt !== line)) &&
      variants.every((s) => [...s].length <= 500))
  $('savePlan').disabled = !ok
  $('prompts').replaceChildren()
  if (ok) {
    if (d.design !== 'coverage')
      $('prompts').append(
        el(
          'p',
          variants.length +
            ' conditions × ' +
            d.repeats +
            ' takes · ' +
            variants.length * Number(d.repeats) +
            ' recordings planned',
        ),
      )
    $('prompts').append(...variants.map((v) => el('pre', v)))
    if (d.design === 'length')
      $('prompts').append(
        el(
          'p',
          'Length template only. Replace repeated lines with matched passages before generation.',
        ),
      )
  } else
    $('prompts').append(
      el(
        'p',
        'Choose distinct conditions. Supply one line of plain text per field, up to two sentences for repeated tags and 500 characters per tagged prompt.',
      ),
    )
  $('savePlan').onclick = () =>
    download(lang + '-experiment.json', {
      language: lang,
      design: d.design,
      variants,
      repeats: +d.repeats,
      plan: d.plan,
    })
  const turns = d.dialogue
    .split('\n')
    .map((x) => x.trim())
    .filter(Boolean)
    .map((x, i) => ({
      speaker: i % 2 ? 'B' : 'A',
      script: tag(x, i % 2 ? d.styleB : d.styleA, true),
    }))
  $('turns').replaceChildren(...turns.map((t) => el('pre', t.speaker + ' · ' + t.script)))
  $('saveScene').disabled = !turns.length || turns.some((t) => [...t.script].length > 500)
  if ($('saveScene').disabled)
    $('turns').append(el('p', 'Use at least one turn and up to 500 characters per tagged line.'))
  $('saveScene').onclick = () => download(lang + '-scene.json', { language: lang, turns })
}
for (const k of [...controls, 'placement']) $(k).oninput = () => preview(true)
installTools()
view()
historyView()
render()
refresh()
loadDraft()
fetch('/static/samples/library.json')
  .then((r) => r.json())
  .then((rows) => {
    samples = rows
    if (page === 'library') library()
    if (page === 'review') reviewDesk()
    loadDraft()
  })
  .catch(() => {
    if (page === 'library') library()
    if (page === 'review') reviewDesk()
  })
