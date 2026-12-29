'use strict'
const $ = (selector) => document.querySelector(selector)
const form = $('form'),
  audio = $('audio'),
  play = $('#play'),
  save = $('#save')
const answer = $('#answer'),
  note = $('#note'),
  field = $('#response')
const slot = 'bhaav-language-review'
let token = readInvitation('invite', slot)
let current,
  audioURL,
  busy = false
answer.pattern = /\p{Nd}{1,9}/u.source
function release() {
  audio.pause()
  if (audioURL) URL.revokeObjectURL(audioURL)
  audioURL = null
  audio.removeAttribute('src')
  audio.load()
}
function message(title, body, retry = false) {
  release()
  form.reset()
  form.hidden = $('footer').hidden = true
  $('#status').hidden = false
  $('#status h1').textContent = title
  $('#status p').textContent = body
  $('#status button').hidden = !retry
  if (!retry) {
    token = null
    try {
      sessionStorage.removeItem(slot)
    } catch {}
    current = null
    $('#question').textContent = ''
  }
  window.scrollTo(0, 0)
}
function showClosedReview() {
  message(
    'This review is closed',
    'The invitation is missing, complete or expired. If you still need to review, ask the organizer for a fresh link.',
  )
}
async function api(operation, extra = {}) {
  const response = await fetch('/api/language-review', {
    method: 'POST',
    cache: 'no-store',
    headers: { 'X-Invitation': token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ operation, ...extra }),
    signal: AbortSignal.timeout?.(30000),
  })
  if (!response.ok) throw Object.assign(new Error(), { status: response.status })
  return operation === 'audio' ? response.blob() : response.json()
}
const ended = (e) => [403, 410].includes(e.status)
function sync() {
  const quality = form.elements.quality.value,
    flag = quality === 'flag'
  $('#feedback').hidden = !flag
  answer.required = !flag
  answer.placeholder = flag ? 'Optional if unclear' : 'Digits only'
  note.required = flag
  save.disabled =
    busy || field.disabled || !quality || !answer.validity.valid || (flag && !note.value.trim())
}
form.oninput = form.onchange = sync
function clock() {
  $('#played').value = audio.currentTime / audio.duration || 0
  $('#time').textContent = Number.isFinite(audio.duration)
    ? audio.currentTime.toFixed(1) + ' / ' + audio.duration.toFixed(1) + 's'
    : ''
}
function label(text) {
  $('#playState').textContent = text
  play.ariaLabel = text + ' recording'
  play.textContent = text === 'Pause' ? 'Ⅱ' : '▶'
}
audio.ontimeupdate = clock
audio.oncanplay = () => {
  if (play.disabled && audioURL) {
    play.disabled = false
    label('Play')
    clock()
  }
}
audio.onplay = () => label('Pause')
audio.onpause = () => {
  if (!audio.ended && audioURL) label('Resume')
}
audio.onended = () => {
  label('Replay')
  field.disabled = false
  sync()
}
audio.onerror = () => {
  if (audioURL) message('Audio unavailable', 'Try loading this recording again.', true)
}
play.onclick = async () => {
  if (!audio.paused) return audio.pause()
  try {
    await audio.play()
  } catch {
    label('Try again')
  }
}
async function show(data) {
  if (data.done)
    return message(
      'Review complete',
      'Thank you. Your responses are saved and this link has closed. You can close this tab.',
    )
  release()
  current = data
  form.reset()
  save.disabled = play.disabled = field.disabled = true
  $('#error').hidden = $('#status').hidden = true
  $('#intro').hidden = data.position !== 0
  form.hidden = $('footer').hidden = false
  $('#language').textContent =
    data.name === data.native ? data.name : data.name + ' · ' + data.native
  $('#number').textContent = data.position + 1 + ' of ' + data.total
  $('progress').max = data.total
  $('progress').value = data.position
  $('#question').textContent = data.question
  save.textContent = data.position + 1 === data.total ? 'Save and finish' : 'Save and continue →'
  label('Loading…')
  clock()
  sync()
  window.scrollTo(0, 0)
  $('#title').focus({ preventScroll: true })
  const blob = await api('audio', { position: data.position })
  audioURL = URL.createObjectURL(blob)
  audio.src = audioURL
  audio.load()
}
async function start() {
  if (!/^[a-zA-Z0-9_-]{43}$/.test(token || '')) return showClosedReview()
  $('#status button').disabled = true
  try {
    await show(await api('state'))
  } catch (e) {
    if (ended(e)) return showClosedReview()
    message(
      'Couldn’t load the review',
      'Check your connection and retry. Earlier answers are safe.',
      true,
    )
  } finally {
    $('#status button').disabled = false
  }
}
$('#status button').onclick = start
form.onsubmit = async (event) => {
  event.preventDefault()
  if (save.disabled || busy) return
  busy = save.disabled = true
  $('#error').hidden = true
  const clear = form.elements.quality.value === 'clear'
  const payload = {
    position: current.position,
    answer: answer.value.trim(),
    clear,
    note: clear ? '' : note.value.trim(),
  }
  field.disabled = true
  try {
    const result = await api('answer', payload)
    try {
      await show(result)
    } catch (e) {
      if (ended(e)) return showClosedReview()
      message('Answer saved', 'Try loading the next recording again.', true)
    }
  } catch (e) {
    if (ended(e)) return showClosedReview()
    if (e.status === 409) return await start()
    field.disabled = false
    $('#error').textContent =
      e.status === 425
        ? 'Listen to the full recording first.'
        : e.status === 422
          ? 'Check the number or explain what needs work.'
          : 'Couldn’t confirm the save. Check your connection and try again.'
    $('#error').hidden = false
  } finally {
    busy = false
    sync()
  }
}
window.addEventListener('pagehide', release)
window.addEventListener('pageshow', (event) => {
  if (event.persisted) start()
})
start()
