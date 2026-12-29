'use strict'

// Shared Studio controls and state. Feature scripts load in studio.html order.
const $ = (s) => document.querySelector(s)
const emotions = ['happy', 'sad', 'angry', 'fear', 'neutral']
// Map the provider's Odia code to the language tag used by screen readers.
const languageTag = (code) => (code === 'od-IN' ? 'or-IN' : code)
const quantity = (n, word) => n + ' ' + word + (n === 1 ? '' : 's')
const title = (s) => s[0].toUpperCase() + s.slice(1)
const voiceName = (s) =>
  (s || '')
    .split('_')
    .filter((part, i) => part && (i !== 1 || part.length !== 2))
    .map(title)
    .join(' · ')
const libraryDate = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  hour: 'numeric',
  minute: '2-digit',
})
const date = (c) =>
  Number.isFinite(Date.parse(c.created_at)) ? libraryDate.format(new Date(c.created_at)) : ''
const local = (c) => c.source === 'local'
const isLong = (c) => c.duration >= 10
function trace(c) {
  const line = node('div', '', 'trace')
  if (isLong(c)) line.append(node('span', 'Long', 'longMark'))
  line.append(node('small', 'Request ID'), node('code', c.request_id || 'Unavailable'))
  if (c.request_id)
    line.append(
      button(
        'Copy',
        async () => {
          try {
            await navigator.clipboard.writeText(c.request_id)
            message('Request ID copied.')
          } catch {
            message('Select the ID to copy it manually.')
          }
        },
        'link',
      ),
    )
  return line
}
const reviewedLabel = (c) =>
  c.notes?.startsWith('Owner-authorized bulk selection') ? 'Bulk approved' : 'Reviewed ✓'
const auditionLabel = (c) => (c.reviewed ? 'Voice audition' : 'Private audition')
let archiveMode = false
const pending = (c) => !c.archived && c.status === 'ready' && c.active && !c.reviewed
const issues = (c) =>
  [
    ...c.flags,
    ...c.warnings,
    c.error,
    c.stt_error,
    c.missing.length ? 'Missing: ' + c.missing.join(' ') : '',
    c.extra.length ? 'Extra: ' + c.extra.join(' ') : '',
  ].filter(Boolean)
let csrf,
  data,
  clips = [],
  tab,
  selected = '',
  focusId = '',
  busy = false,
  timer
function node(tag, text = '', cls = '') {
  const e = document.createElement(tag)
  e.textContent = text
  e.className = cls
  return e
}
function button(text, action, cls = '') {
  const el = node('button', text, cls)
  el.type = 'button'
  el.onclick = action
  return el
}
function choice(value, checked) {
  const el = node('label'),
    box = node('input')
  box.type = 'checkbox'
  box.value = value
  box.checked = checked
  el.append(box, title(value))
  return el
}
const checked = (el) => Array.from(el.querySelectorAll('input:checked'), (e) => e.value)
function message(text, keep = false) {
  clearTimeout(timer)
  $('#message').textContent = text
  $('#message').hidden = !text
  if (!keep) timer = setTimeout(() => ($('#message').hidden = true), 4000)
}
async function api(path, body, method = body ? 'POST' : 'GET', recent = false) {
  if (method !== 'GET' && !path.startsWith('research-agent/')) window.clearReports?.()
  const r = await fetch('/api/admin/' + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-CSRF-Token': csrf || '',
      ...(recent ? { 'X-Studio-View': 'recent' } : {}),
    },
    body: JSON.stringify(body),
  })
  if (r.status === 401 && path !== 'login' && path !== 'session') location.reload()
  if (!r.ok)
    throw Error(
      (await r.json().catch(() => ({}))).detail || 'Could not reach the studio. Refresh and retry.',
    )
  return r.json()
}
window.addEventListener('unhandledrejection', (event) =>
  message(event.reason?.message || 'Something went wrong. Please retry.', true),
)
function confirmCost(heading, text, label) {
  const d = $('#confirm')
  $('#confirmTitle').textContent = heading
  $('#confirmText').textContent = text
  $('#approve').textContent = label
  $('#approve').onclick = () => d.close('yes')
  $('#cancel').onclick = () => d.close('no')
  d.returnValue = ''
  d.showModal()
  return new Promise((resolve) => (d.onclose = () => resolve(d.returnValue === 'yes')))
}
function groups(list) {
  const map = new Map()
  for (const c of list) {
    if (!map.has(c.experiment_id)) map.set(c.experiment_id, [])
    map.get(c.experiment_id).push(c)
  }
  return map
}
function counts() {
  const picker = $('#recordingLanguage'),
    current = picker.value
  const available = new Set(clips.map((c) => c.language))
  const name = (code) => data.languages[code]?.name || code
  picker.replaceChildren(new Option('All languages', ''))
  for (const code of [...available].sort((a, b) => name(a).localeCompare(name(b)))) {
    picker.add(new Option(name(code), code))
  }
  if (available.has(current)) picker.value = current
  $('#stats').textContent =
    quantity(groups(clips).size, 'experiment') +
    ' · ' +
    quantity(clips.filter((c) => c.status === 'ready').length, 'recording') +
    ' · ' +
    clips.filter((c) => issues(c).length).length +
    ' flagged'
  $('#archiveCount').textContent = clips.filter((c) => c.archived).length
  const waiting = clips.filter(pending)
  $('#count').textContent = waiting.length
  $('#count').hidden = !waiting.length
  const scope = $('#scope'),
    prev = scope.value,
    priorLabel = scope.selectedOptions[0]?.textContent
  scope.replaceChildren(new Option('All pending takes', ''))
  for (const language of new Set(
    clips.filter((c) => c.source === 'audition').map((c) => c.language),
  )) {
    const items = clips.filter((c) => c.source === 'audition' && c.language === language)
    const name = data.languages[language]?.name || language
    scope.add(
      new Option(
        name + ' · private auditions · ' + items.filter(pending).length + ' pending',
        'audition-' + language,
      ),
    )
  }
  for (const [id, rows] of groups(waiting)) {
    const c = rows[0]
    scope.add(new Option(voiceName(c.voice) + ' · ' + c.sentence + ' · ' + date(c), id))
  }
  if (prev && !Array.from(scope.options).some((o) => o.value === prev))
    scope.add(new Option(priorLabel, prev))
  scope.value = prev
}
let hosted = false
async function load(recent = false) {
  const [db, files] = await Promise.all([
    api('library', undefined, 'GET', recent),
    hosted ? [] : api('local'),
  ])
  const previous = data
  data = db
  const imported = new Set(db.clips.map((c) => c.source))
  const localOnly = files.filter((c) => !imported.has(c.experiment_id.slice('local-'.length)))
  clips = [...db.clips, ...localOnly].sort((a, b) => b.created_at.localeCompare(a.created_at))
  $('#storage').textContent = data.remote
    ? 'Private Supabase · Local files stay on this device'
    : 'Local storage'
  // A Library refresh should not reset the owner's in-progress voice choices.
  if (!previous || JSON.stringify(previous.languages) !== JSON.stringify(data.languages))
    configureLanguages()
  if (previous && previous.dictate !== data.dictate) {
    $('#sentenceVoice').replaceChildren()
    $('#sourceVoice').replaceChildren()
    setupTextDictation()
  }
  $('#prism').textContent = data.preparation_tools?.includes('PRISM')
    ? 'Check wording with Prism'
    : 'Prism is off in Studio settings'
  configureSounds()
  creationQueue.sync(data.pending_creation || [])
  $('#sttLabel').hidden = !data.stt
  counts()
  preview()
}
async function start(session) {
  csrf = session.csrf
  hosted = Boolean(session.hosted)
  if (session.owner && session.explore && !window.guestCounterEnabled) {
    window.guestCounterEnabled = true
    guestUsage()
  }
  $('#loading').hidden = true
  $('#login').hidden = session.owner
  if (!session.owner) {
    if (session.explore) {
      $('#workspaceLabel').textContent = 'BhaavCheck · Research workbench'
      $('#exploreEntry').hidden = false
    }
    if (!session.explore || location.hash === '#signin') $('#password').focus()
    return
  }
  $('#loading').hidden = false
  $('#loading').textContent = 'Loading your private library…'
  if (location.pathname === '/results' && !location.hash.startsWith('#from-explore?'))
    window.prepareOverview?.()
  await load(true)
  $('#loading').hidden = $('#login').hidden = true
  $('#work').hidden = $('nav').hidden = $('#logout').hidden = false
  if (/^#audition-[a-z]{2}$/.test(location.hash)) {
    const scope = $('#scope')
    scope.value = location.hash.slice(1) + '-IN'
    if (scope.value) return show('queue')
  }
  if (location.hash === '#pending-creation') return creationQueue.open()
  if (/^#listening-[a-z]{2}$/.test(location.hash)) return listeningDesk.openInvitation()
  if (/^#pilot-[a-z]{2}$/.test(location.hash) && data.languages[location.hash.slice(-2) + '-IN'])
    return rounds.openPhonePilot()
  if (location.pathname.startsWith('/scene/')) return show('scenes')
  if (location.pathname === '/results') {
    resumeGuestResearch()
    return show('results')
  }
  if (!clips.length && creationQueue.count) return creationQueue.open()
  show(clips.length ? 'library' : 'new')
  // One bounded read for the default report while the owner browses the library.
  if (data.remote && clips.length && !document.hidden) window.prepareOverview?.()
}
$('#login').onsubmit = async (e) => {
  e.preventDefault()
  const submit = $('#login button')
  if (submit.disabled) return
  submit.disabled = true
  try {
    const auth = await api('login', { password: $('#password').value })
    $('#password').value = ''
    message('')
    await openStudio(auth)
  } catch (error) {
    message(error.message || 'Sign-in failed. Please retry.', true)
    $('#password').focus()
  } finally {
    submit.disabled = false
  }
}
$('#logout').onclick = async () => {
  if (checkEditor.hasDraftAudio() && !confirm('Sign out and discard unsaved question recordings?'))
    return
  checkRecorder.pause()
  stopPlayback()
  await api('logout', {})
  checkEditor.discardCheckDrafts()
  location.reload()
}
function show(next) {
  checkRecorder.pause()
  stopPlayback()
  if (tab === 'results') pauseResults()
  tab = next
  for (const el of document.querySelectorAll('#work > section')) el.hidden = el.id !== next
  for (const b of document.querySelectorAll('nav button')) {
    b.classList.toggle('selected', b.dataset.tab === next)
    b.setAttribute('aria-current', b.dataset.tab === next ? 'page' : 'false')
  }
  if (next === 'library') {
    creationQueue.selectPane(false)
    render()
  }
  if (next === 'queue') review()
  if (next === 'results') findings()
  if (next === 'scenes') loadScenes()
  window.scrollTo(0, 0)
  if (next === 'languages') return refreshDesk()
}
for (const b of document.querySelectorAll('[data-tab]'))
  b.onclick = () => {
    focusId = ''
    $('#scope').value = ''
    show(b.dataset.tab)
  }
$('#refresh').onclick = async () => {
  $('#refresh').disabled = true
  try {
    window.clearReports?.()
    await load()
    render()
    message('Library updated.')
  } finally {
    $('#refresh').disabled = false
  }
}

function openReview(c) {
  focusId = c.id
  const scope = $('#scope')
  if (!Array.from(scope.options).some((o) => o.value === c.experiment_id)) {
    scope.add(
      new Option(voiceName(c.voice) + ' · ' + c.sentence + ' · ' + date(c), c.experiment_id),
    )
  }
  scope.value = c.experiment_id
  show('queue')
}
let emotion = ''
let currentBatches
const libraryFilters = {
  Long: isLong,
  Flagged: (c) => issues(c).length > 0,
  Pending: pending,
  Reviewed: (c) => c.reviewed,
  Inactive: (c) => !c.active,
  Failed: (c) => c.status === 'failed',
  Queued: (c) => c.status === 'queued',
}
function render(keepPlaying = false, reuseList = false) {
  const old = new Map()
  if (keepPlaying === true) {
    for (const track of document.querySelectorAll('#experiment .track[data-clip]'))
      old.set(track.dataset.clip, track)
  } else stopPlayback()
  const list = $('#batches'),
    panel = $('#experiment')
  panel.replaceChildren()
  if (!reuseList) {
    const matchesState = archiveMode ? null : libraryFilters[$('#state').value],
      query = $('#search').value.trim().toLowerCase()
    const language = $('#recordingLanguage').value,
      mood = $('#emotion').value
    const results = clips.filter(
      (c) =>
        Boolean(c.archived) === archiveMode &&
        (!language || c.language === language) &&
        (!mood || c.intended_emotion === mood) &&
        (!matchesState || matchesState(c)) &&
        (!query ||
          (c.sentence + ' ' + c.voice + ' ' + c.intended_emotion + ' ' + (c.request_id || ''))
            .toLowerCase()
            .includes(query)),
    )
    currentBatches = groups(results)
    if (!currentBatches.has(selected)) selected = currentBatches.keys().next().value
    const entries = [...currentBatches]
    list.replaceChildren()
    list.scrollTop = list.scrollLeft = 0
    const position = entries.findIndex(([id]) => id === selected)
    let offset = Math.max(0, Math.floor(position / 40) * 40)
    let start = offset
    const earlier = button(
      'Show earlier experiments',
      () => {
        const limit = start
        start = Math.max(0, start - 40)
        earlier.remove()
        list.prepend(cards(entries.slice(start, limit)))
        if (start) list.prepend(earlier)
      },
      'link moreBatches',
    )
    if (start) list.append(earlier)
    const more = button('Load more experiments', () => appendPage(), 'link moreBatches')
    function cards(page) {
      const fragment = document.createDocumentFragment()
      for (const [id, batch] of page) {
        const c = batch[0]
        const b = button(
          '',
          () => {
            list.querySelector('.active')?.classList.remove('active')
            b.classList.add('active')
            selected = id
            emotion = ''
            render(false, true)
            if (innerWidth < 761) panel.scrollIntoView({ block: 'start' })
          },
          'batch' + (id === selected ? ' active' : ''),
        )
        const labels = [...new Set(batch.map((c) => title(c.intended_emotion)))].join(' · ')
        b.append(
          node('small', (batch.some(isLong) ? 'Long · ' : '') + labels, 'kicker'),
          node('strong', c.sentence),
          node('small', voiceName(c.voice)),
          node('small', quantity(batch.length, 'take') + ' · ' + date(c)),
        )
        fragment.append(b)
      }
      return fragment
    }
    function appendPage() {
      more.remove()
      const fragment = cards(entries.slice(offset, offset + 40))
      offset += 40
      if (offset < entries.length) {
        more.textContent = 'Show more · ' + (entries.length - offset) + ' remaining'
        fragment.append(more)
      }
      list.append(fragment)
    }
    appendPage()
    list.onscroll = () => {
      if (!more.isConnected) return
      const nearEnd =
        innerWidth < 761
          ? list.scrollWidth - list.scrollLeft - list.clientWidth < 400
          : list.scrollHeight - list.scrollTop - list.clientHeight < 500
      if (nearEnd) appendPage()
    }
    if (position > 0) {
      const target = list.querySelector('.active')
      if (target) {
        list.scrollTop = target.offsetTop - list.firstElementChild.offsetTop
        list.scrollLeft = target.offsetLeft - list.firstElementChild.offsetLeft
      }
    }
  }
  const batches = currentBatches
  if (!selected) {
    if (archiveMode && !clips.some((c) => c.archived)) {
      panel.append(
        node('h2', 'Archive is empty'),
        node('p', 'No unselected auditions are archived.'),
      )
      return
    }
    panel.append(
      node('h2', clips.length ? 'No matching takes' : 'Start with one sentence'),
      button(
        clips.length ? 'Clear filters' : 'Create an experiment',
        () => {
          resetFilters()
          clips.length ? render() : show('new')
        },
        'link',
      ),
    )
    return
  }
  const batch = batches.get(selected),
    c = batch[0]
  const heading = node('div', '', 'between')
  heading.append(
    node('span', voiceName(c.voice) + ' · ' + data.languages[c.language].name, 'kicker'),
    node(
      'span',
      c.source === 'audition'
        ? auditionLabel(c)
        : local(c)
          ? 'Local only'
          : data.remote
            ? 'Private Supabase'
            : 'Local storage',
      'pill',
    ),
  )
  const text = node('h3', c.sentence)
  text.lang = languageTag(c.language)
  panel.append(heading, text)
  const blockedWording = c.draft_id && (!c.english_reviewed || c.needs_changes)
  if (c.draft_id) {
    const wording = node('div', '', 'tools')
    const badge = creationQueue.reviewBadge(
      { ...c, stale: !c.english_reviewed },
      'Native review needed for voting',
    )
    wording.append(node('small', 'Wording · v' + c.draft_revision), badge)
    if (blockedWording) wording.append(node('small', 'Check the current wording in Languages.'))
    panel.append(wording)
  }
  panel.append(
    node(
      'small',
      date(c) +
        ' · ' +
        (archiveMode ? 'Archived · Unreviewed' : batch.filter(pending).length + ' pending review'),
    ),
  )
  const labels = [...new Set(batch.map((x) => x.intended_emotion))]
  if (!labels.includes(emotion)) emotion = labels[0]
  const bar = node('div', '', 'tools')
  for (const value of labels)
    bar.append(
      button(
        title(value),
        () => {
          emotion = value
          render(false, true)
        },
        value === emotion ? 'selected' : '',
      ),
    )
  panel.append(bar)
  if (c.comparison || c.source === 'audition') {
    const other = clips.find(
      (x) =>
        x.voice !== c.voice &&
        x.intended_emotion === emotion &&
        (c.comparison
          ? x.comparison === c.comparison
          : x.source === 'audition' &&
            x.active &&
            x.status === 'ready' &&
            x.language === c.language &&
            x.sentence === c.sentence),
    )
    if (other)
      panel.append(
        button(
          'Compare ' + title(emotion) + ' with ' + voiceName(other.voice) + ' →',
          () => {
            stopPlayback()
            resetFilters()
            creationQueue.selectPane(false, !!other.archived)
            emotion = other.intended_emotion
            selected = other.experiment_id
            render()
          },
          'link',
        ),
      )
  }
  const tracks = []
  for (const item of batch.filter((x) => x.intended_emotion === emotion)) {
    if (item.status !== 'ready') {
      const row = node('div', '', 'track')
      row.append(
        node('strong', 'Take ' + item.take_no),
        node('small', item.error || title(item.status)),
      )
      if (
        item.source !== 'audition' &&
        !busy &&
        data.tts &&
        !blockedWording &&
        ['failed', 'queued'].includes(item.status)
      ) {
        row.append(
          button(
            item.error ? 'Retry' : 'Generate',
            async () => {
              if (
                await confirmCost(
                  'Generate one take?',
                  item.sentence + '\nOne paid speech request.',
                  'Generate',
                )
              )
                await generate([item], false)
            },
            'link',
          ),
        )
      }
      panel.append(row)
      continue
    }
    if (old.has(item.id)) {
      const track = old.get(item.id)
      panel.append(track, trace(item))
      tracks.push(track)
      continue
    }
    const track = player(item)
    const action = item.archived
      ? button(
          'Restore to Review',
          async () => {
            action.disabled = true
            try {
              await api('archive/' + encodeURIComponent(item.id) + '/restore', {
                request_id: item.request_id,
              })
              item.archived = false
              counts()
              if (tab === 'library') render()
              message('Restored to Review. The take is still unreviewed.')
            } finally {
              action.disabled = false
            }
          },
          'review',
        )
      : button(
          !item.active
            ? 'Inactive'
            : item.reviewed
              ? reviewedLabel(item)
              : issues(item).length
                ? 'Flagged'
                : 'Review →',
          () => openReview(item),
          'review' + (item.reviewed ? ' reviewed' : ''),
        )
    track.append(action)
    tracks.push(track)
    panel.append(track, trace(item))
  }
  const foot = node('div', '', 'info')
  if (tracks.length > 1)
    foot.append(
      button(
        '▶  Play all',
        () => {
          stopPlayback()
          const token = sequence
          let i = 0
          function next() {
            if (i < tracks.length) tracks[i++].playTake(token, next)
          }
          next()
        },
        'link',
      ),
    )
  foot.append(node('small', local(c) ? 'Audio and notes stay on this computer.' : ''))
  if (local(c)) foot.append(button('Blind listen ↗', () => (location.href = '/lab')))
  if (c.source !== 'audition' && !c.scene_id && !blockedWording)
    foot.append(
      button('Reuse settings', () => {
        $('#sentence').value = c.sentence
        clearDraft()
        selectLanguage(c.language)
        $('#voicePlan').value = 'single'
        $('#voice').value = c.voice
        $('#placement').value = c.per_sentence ? 'sentence' : 'passage'
        draftId = c.draft_id || null
        draftRevision = c.draft_revision || null
        $('#pair').value = c.pair_group || ''
        const original = clips.filter((x) => x.experiment_id === selected)
        $('#takes').value = Math.max(...original.map((x) => x.take_no))
        document
          .querySelectorAll('#emotions input')
          .forEach((i) => (i.checked = original.some((x) => x.intended_emotion === i.value)))
        preview()
        show('new')
      }),
    )
  panel.append(foot)
}
const recordingFilters = ['#search', '#recordingLanguage', '#emotion', '#state']
function resetFilters() {
  for (const id of recordingFilters) $(id).value = ''
  emotion = ''
}
for (const id of recordingFilters)
  $(id).oninput = () => {
    emotion = ''
    render()
  }
for (const e of [...emotions, 'confused', 'lust', 'whisper', 'shout'])
  $('#emotion').add(new Option(title(e), e))
$('#emotion').prepend(new Option('Emotion', '', true, true))

$('#scope').onchange = () => {
  focusId = ''
  review()
}
function review() {
  stopPlayback()
  const box = $('#reviewItem'),
    scope = $('#scope').value
  const list = clips.filter(
    (c) =>
      pending(c) &&
      (!scope ||
        c.experiment_id === scope ||
        (c.source === 'audition' && scope === 'audition-' + c.language)),
  )
  // Keep the initial voice probes together before the five-emotion sets.
  if (scope.startsWith('audition-')) list.sort((a, b) => a.created_at.localeCompare(b.created_at))
  const c = clips.find((x) => x.id === focusId && !x.archived) || list[0]
  box.replaceChildren()
  box.className = 'panel'
  if (!c) {
    box.append(
      node('h2', 'All caught up'),
      node('p', 'No active takes are waiting in this selection.'),
      button('Return to library', () => show('library'), 'link'),
    )
    return
  }
  focusId = c.id
  const top = node('div', '', 'between')
  top.append(
    node('span', title(c.intended_emotion) + ' · ' + voiceName(c.voice), 'kicker'),
    node(
      'small',
      !c.active ? 'Inactive' : c.reviewed ? reviewedLabel(c) : list.length + ' left to review',
    ),
  )
  box.append(top)
  if (c.source === 'audition') {
    const name = data.languages[c.language]?.name || c.language
    const origin = data.languages[c.voice.split('_')[1] + '-IN']?.name
    box.append(
      node(
        'small',
        name + ' · ' + auditionLabel(c) + (origin ? ' · ' + origin + ' voice preset' : ''),
      ),
    )
  }
  box.append(node('h3', c.sentence), player(c), trace(c))
  const details = node('details')
  details.append(
    node('summary', 'Transcript & recording details'),
    node('p', c.transcript || 'No transcript. Listen to check the wording.'),
    node(
      'small',
      [local(c) ? 'Local only' : date(c), c.latency_ms != null ? c.latency_ms + ' ms' : '']
        .filter(Boolean)
        .join(' · '),
    ),
  )
  if (!local(c) && data.stt && c.duration <= 30) {
    const transcribe = button(
      'Transcribe',
      async () => {
        if (
          !(await confirmCost(
            'Transcribe this take?',
            'Send this recording to Sarvam for one paid transcription.',
            'Transcribe',
          ))
        )
          return
        transcribe.disabled = true
        try {
          const r = await api('clips/' + c.id + '/transcribe?paid=true', {})
          if (r.error) {
            message(r.error)
            return
          }
          Object.assign(c, r, { stt_error: null })
          details.querySelector('p').textContent = c.transcript
          warnings.textContent = issues(c).join(' · ')
          counts()
        } finally {
          transcribe.disabled = false
        }
      },
      'link',
    )
    details.append(transcribe)
  }
  const warnings = node('p', issues(c).join(' · '), 'notice')
  const flags = node('div', '', 'choices')
  flags.append(...data.flags.map((f) => choice(f, c.flags.includes(f))))
  const notes = node('textarea')
  notes.value = c.notes || ''
  notes.maxLength = 2000
  notes.placeholder = 'Notes for this take (optional)'
  notes.setAttribute('aria-label', 'Review notes')
  const actions = node('div', '', 'between')
  const skip = button('Skip', () => {
    focusId = list[(list.indexOf(c) + 1) % list.length].id
    review()
  })
  skip.hidden = list.length < 2
  const save = button(
    c.reviewed || !c.active ? 'Save changes' : 'Save & next →',
    async () => {
      const edits = { flags: checked(flags), notes: notes.value, reviewed: true }
      save.disabled = true
      try {
        await api('clips/' + c.id + '/review', edits, 'PUT')
        Object.assign(c, edits)
        counts()
        if (tab === 'queue' && focusId === c.id) {
          focusId = ''
          review()
        }
        message('Review saved.')
      } finally {
        save.disabled = false
      }
    },
    'primary',
  )
  const toggle = button(c.active ? 'Deactivate' : 'Reactivate', async () => {
    toggle.disabled = true
    try {
      await api('clips/' + c.id + '/active?active=' + !c.active, {}, 'PUT')
      c.active = !c.active
      counts()
      if (tab === 'queue' && focusId === c.id) {
        focusId = ''
        review()
      }
      message(c.active ? 'Take reactivated.' : 'Take removed from the review queue.')
    } finally {
      toggle.disabled = false
    }
  })
  actions.append(toggle, skip, save)
  box.append(
    warnings,
    details,
    node('b', 'Anything to flag?'),
    node('p', 'Leave these unchecked if it sounds good.'),
    flags,
    notes,
    actions,
  )
  if (window.dictation) window.dictation(box, notes)
}
async function openStudio(session) {
  try {
    await start(session || (await api('session')))
  } catch (error) {
    const loading = $('#loading')
    loading.hidden = false
    loading.classList.add('unavailable')
    loading.replaceChildren(
      node('span', error.message || 'Could not open Studio.'),
      button('Retry', () => location.reload(), 'link'),
    )
  }
}
document.addEventListener('DOMContentLoaded', () => openStudio())
