'use strict'
const $ = (selector) => document.querySelector(selector)
const join = $('#join'),
  round = $('#round'),
  notice = $('#notice')
const player = $('audio'),
  play = $('#play'),
  next = $('#next')
const entry = new URLSearchParams(location.search).get('lang') ?? 'ta'
const lang = document.body.dataset.language || entry
// A public share link must never inherit an earlier private test in this tab.
const invitation = readInvitation('pilot', entry === lang ? 'pilot:' + lang : null)
let state,
  challenge,
  token,
  audioURL,
  busy = false,
  peaks = []
let useFlac = !!player.canPlayType('audio/flac'),
  timing,
  lastLoad

async function request(path, body) {
  const headers = { 'X-Pilot': invitation }
  if (body) headers['Content-Type'] = 'application/json'
  if (useFlac) headers['X-Audio-Format'] = 'flac'
  if (body && (path === '/api/join' || state?.protocol === 2)) {
    headers['X-Playback'] = 'inline'
  }
  // Previous transition only. No extra network request or listener identifiers.
  if (body && lastLoad && state?.step === lastLoad.step) headers['X-Clip-Ms'] = lastLoad.value
  const started = performance.now()
  const response = await fetch(path + '?lang=' + encodeURIComponent(entry), {
    headers,
    method: body ? 'POST' : 'GET',
    body: JSON.stringify(body),
    signal: AbortSignal.timeout?.(25000),
  })
  if (!response.ok) {
    const error = new Error((await response.json().catch(() => ({}))).detail || 'Please try again.')
    error.status = response.status
    throw error
  }
  const transfer = { response, started, headersAt: performance.now() }
  if (path.startsWith('/api/audio/')) return transfer
  const metadata = response.headers.get('X-Ballot-State')
  if (metadata) {
    const assigned = JSON.parse(metadata)
    // Show the committed next step while audio is still arriving.
    assigned.recording = transfer
    return assigned
  }
  return response.json()
}

function message(title, text, retry = false) {
  join.hidden = round.hidden = notice.hidden = true
  $('#message').hidden = false
  $('#message h1').textContent = title
  $('#message p').textContent = text
  $('#message button').hidden = !retry
  $('#message button').onclick = () => location.reload()
}

function warn(text) {
  notice.textContent = text
  notice.hidden = false
  notice.scrollIntoView({ block: 'nearest' })
}

function verify(sitekey) {
  const script = document.createElement('script')
  script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
  script.onerror = () => warn('Verification unavailable. Check your connection and refresh.')
  script.onload = () => {
    challenge = window.turnstile.render('#challenge', {
      sitekey,
      action: 'join',
      size: $('#challenge').clientWidth < 300 ? 'compact' : 'flexible',
      callback(value) {
        token = value
        $('#join button').disabled = false
      },
      'expired-callback'() {
        $('#join button').disabled = true
        window.turnstile.reset(challenge)
      },
      'error-callback'() {
        $('#join button').disabled = true
        warn('Verification interrupted. Please retry or refresh.')
      },
    })
  }
  document.head.append(script)
}

function draw() {
  const ctx = $('canvas').getContext('2d')
  ctx.clearRect(0, 0, 600, 88)
  const fraction = player.currentTime / player.duration || 0
  peaks.forEach((height, i) => {
    ctx.fillStyle = i / peaks.length < fraction ? '#ea5520' : '#353658'
    ctx.fillRect(i * 10, 44 - height, 6, height * 2)
  })
  if (Number.isFinite(player.duration)) {
    $('#time').textContent =
      player.currentTime.toFixed(1) + ' / ' + player.duration.toFixed(1) + 's'
  }
}

let autoplay = true,
  canSubmit = false
const auto = $('#autoplay')
auto.onchange = () => {
  autoplay = auto.checked
}
function earlyVote() {
  return state?.protocol === 2 && state.stage === 'vote'
}

async function loadAudio(data) {
  const { response, started, headersAt } = data.recording || (await request(data.audio))
  delete data.recording
  const slow = setTimeout(() => {
    if (data === state) $('#hint').textContent = 'Still downloading audio…'
  }, 1800)
  let blob
  try {
    blob = await response.blob()
  } finally {
    clearTimeout(slow)
  }
  if (data !== state) return
  timing = { started, headersAt, loadedAt: performance.now(), flac: blob.type === 'audio/flac' }
  audioURL = URL.createObjectURL(blob)
  player.src = audioURL
  player.load()
  if (data.protocol === 2 && autoplay && !document.hidden) {
    const source = audioURL
    player.play().catch(() => {
      if (source !== audioURL || state !== data || !player.paused || player.error) return
      play.disabled = false
      play.ariaLabel = 'Play'
      $('#hint').textContent = 'Tap play to listen'
    })
  }
  // Waveform decoding should never hold up playback or the next submission.
  drawWaveform(blob, audioURL)
}

async function drawWaveform(blob, currentURL) {
  try {
    const decoded = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(
      await blob.arrayBuffer(),
    )
    if (currentURL !== audioURL) return
    const pcm = decoded.getChannelData(0)
    const width = Math.ceil(pcm.length / 60)
    peaks = Array.from({ length: 60 }, (_, i) => {
      let peak = 0
      for (let j = i * width; j < Math.min(pcm.length, (i + 1) * width); j++)
        peak = Math.max(peak, Math.abs(pcm[j]))
      return 2 + 40 * Math.sqrt(peak)
    })
    draw()
  } catch {
    /* Native audio remains usable when waveform decoding is unavailable. */
  }
}

play.onclick = async () => {
  if (!player.paused) return player.pause()
  try {
    await player.play()
  } catch {
    warn('Playback interrupted. Tap play again or refresh to resume.')
  }
}
player.onplay = () => {
  play.textContent = 'Ⅱ'
  play.ariaLabel = $('#hint').textContent = 'Pause'
}
player.onpause = () => {
  play.textContent = '▶'
  play.ariaLabel = $('#hint').textContent = 'Resume'
}
player.oncanplay = () => {
  if (timing && player.currentSrc === audioURL) {
    const { started, headersAt, loadedAt, flac } = timing
    const durations = [headersAt - started, loadedAt - headersAt, performance.now() - loadedAt]
    lastLoad = {
      step: state.step,
      value: [flac ? 'flac' : 'wav', ...durations.map(Math.round)].join(','),
    }
    timing = null
  }
  if (!earlyVote() && state.stage === 'vote' && player.duration >= 10) {
    $('#answers legend').textContent = 'What emotion do you hear at the END?'
  }
  if (play.disabled) {
    play.disabled = false
    play.ariaLabel = $('#hint').textContent = player.paused ? 'Play' : 'Pause'
  }
}
player.onerror = async () => {
  if (!audioURL || player.currentSrc !== audioURL) return
  if (useFlac && timing?.flac) {
    // Some browsers advertise FLAC but fail to decode it. Retry only this
    // assignment with its bound ticket, never repeat a vote or check.
    useFlac = false
    play.disabled = true
    const current = state
    $('#hint').textContent = 'Loading compatible audio…'
    URL.revokeObjectURL(audioURL)
    audioURL = null
    try {
      return await loadAudio(current)
    } catch {
      if (current !== state) return
    }
  }
  warn('Could not play audio. Refresh to retry this clip.')
}
player.onplaying = () => {
  if (earlyVote() && player.currentSrc === audioURL) {
    $('#answers').disabled = $('#flags').disabled = false
  }
}
player.ontimeupdate = () => {
  draw()
  if (
    earlyVote() &&
    player.currentSrc === audioURL &&
    !canSubmit &&
    player.currentTime >= Math.min(1, player.duration / 2)
  ) {
    canSubmit = true
    updateNext()
  }
}
player.onended = () => {
  if (player.currentSrc !== audioURL || !player.ended) return
  canSubmit = true
  $('#answers').disabled = $('#flags').disabled = false
  updateNext()
  play.ariaLabel = $('#hint').textContent = 'Replay'
  draw()
}
function updateNext() {
  const answer = round.elements.answer
  next.disabled =
    busy ||
    !canSubmit ||
    $('#answers').disabled ||
    !answer?.value ||
    (state.stage === 'check' && !answer.validity.valid)
}
round.oninput = round.onchange = updateNext

function celebrate() {
  const art = $('#celebration')
  if (art.classList.contains('jumping')) {
    art.classList.remove('jumping')
    art.getBoundingClientRect()
  }
  art.classList.add('jumping')
}
$('#jumpAgain').onclick = $('#celebration').onclick = celebrate

function finish() {
  const thanks = {
    ta: 'நன்றி!',
    en: 'Much appreciated!',
    hi: 'धन्यवाद!',
    ml: 'നന്ദി!',
    te: 'ధన్యవాదాలు!',
    kn: 'ಧನ್ಯವಾದಗಳು!',
    bn: 'ধন্যবাদ!',
    mr: 'धन्यवाद!',
    gu: 'આભાર!',
    pa: 'ਧੰਨਵਾਦ!',
    od: 'ଧନ୍ୟବାଦ!',
  }
  $('#nativeThanks').lang = lang === 'od' ? 'or' : lang
  $('#nativeThanks').textContent = thanks[lang] || ''
  $('#finish').hidden = false
  $('#thankYou').focus({ preventScroll: true })
  celebrate()
}

async function show(data) {
  state = data
  timing = lastLoad = null
  player.pause()
  canSubmit = false
  if (audioURL) {
    player.removeAttribute('src')
    player.load()
    URL.revokeObjectURL(audioURL)
    audioURL = null
  }
  notice.hidden = join.hidden = round.hidden = $('#message').hidden = true
  window.scrollTo(0, 0)
  $('#finish').hidden = true
  if (data.stage === 'done') return finish()
  if (data.stage === 'failed')
    return message(
      'Thanks for trying.',
      'The listening check wasn’t passed. Your session won’t be included in the study.',
    )
  if (data.stage === 'join') {
    join.hidden = false
    if (typeof lexicon !== 'undefined' && lexicon[lang]) {
      $('#nativePrompt').lang = lang === 'od' ? 'or' : lang
      $('#nativePrompt').textContent = lexicon[lang][0]
    }
    $('#size').textContent = data.total
    if (data.self_reported) {
      $('#entryMethod').textContent =
        'This round uses your own assessment of your language skills. We study these votes separately.'
      $('#confirmLanguage').textContent =
        'I understand spoken ' + data.self_reported + ' well enough to judge the emotion.'
      $('#selfReport').hidden = false
      join.elements.understands.disabled = false
      join.elements.understands.required = true
    }
    verify(data.site)
    return
  }
  const check = data.stage === 'check'
  $('#credit').hidden = !check || data.credit !== 'fleurs'
  round.reset()
  auto.checked = autoplay
  $('#playbackOptions').hidden = data.protocol !== 2
  $('#listeningTip').textContent = check
    ? 'Listen to the full check.'
    : 'Answer as soon as you know.'
  round.hidden = false
  $('#number').textContent = check
    ? 'Check ' + data.number + ' of ' + data.checks
    : 'Clip ' + data.number + ' of ' + data.total
  $('progress').hidden = check
  $('progress').max = data.total
  $('progress').value = check ? 0 : data.number - 1
  $('#round h1').textContent = check ? 'Listen and answer' : 'Listen to the voice'
  $('#answers legend').textContent = check ? data.question : 'What emotion do you hear?'
  const options = $('#answers div')
  options.replaceChildren()
  options.className = check ? 'checkInput' : 'grid'
  if (check) {
    const clock = data.kind === 'time'
    const input = document.createElement('input'),
      label = document.createElement('label')
    Object.assign(input, {
      type: clock ? 'time' : 'text',
      name: 'answer',
      required: true,
      autocomplete: 'off',
      spellcheck: false,
      enterKeyHint: 'done',
    })
    if (clock) input.step = '60'
    else
      Object.assign(input, { inputMode: 'numeric', maxLength: 9, pattern: /\p{Nd}{1,9}/u.source })
    label.append(clock ? 'Enter the time' : 'Enter digits only', input)
    options.append(label)
  } else {
    const labels = ['Happy', 'Sad', 'Angry', 'Fear', 'Neutral', 'Can’t tell']
    labels.forEach((text, i) => {
      const label = document.createElement('label'),
        input = document.createElement('input')
      Object.assign(input, {
        type: 'radio',
        name: 'answer',
        required: true,
        value: ['happy', 'sad', 'angry', 'fear', 'neutral', 'unsure'][i],
      })
      label.append(input, text)
      if (typeof lexicon !== 'undefined' && lexicon[lang]) {
        const translation = document.createElement('small')
        translation.lang = lang === 'od' ? 'or' : lang
        translation.textContent = lexicon[lang][i + 1]
        label.append(translation)
      }
      options.append(label)
    })
  }
  $('#flags').hidden = check
  play.ariaLabel = 'Play'
  $('#answers').disabled = $('#flags').disabled = play.disabled = next.disabled = true
  next.textContent = check ? 'Continue →' : data.number === data.total ? 'Finish →' : 'Next clip →'
  $('#time').textContent = ''
  $('#hint').textContent = 'Loading audio…'
  if (check) $('#answers legend').dir = 'auto'
  play.textContent = '▶'
  peaks = []
  draw()
  try {
    await loadAudio(data)
  } catch {
    warn('Audio unavailable. Retry this step without losing earlier answers.')
    const retry = document.createElement('button')
    retry.type = 'button'
    retry.textContent = 'Retry audio'
    retry.onclick = async () => {
      retry.disabled = true
      try {
        await show(await request('/api/state'))
      } catch {
        retry.disabled = false
      }
    }
    notice.append(retry)
  }
}

async function submit(body) {
  if (busy) return
  busy = true
  next.disabled = $('#join button').disabled = true
  const step = state.step
  const originalText = next.textContent
  if (earlyVote()) {
    player.pause()
    next.textContent = state.number === state.total ? 'Saving…' : 'Loading next clip…'
  }
  try {
    await show(await request('/api/' + state.stage, body))
  } catch (error) {
    if (!error.status || error.status === 409 || error.status >= 500) {
      try {
        const current = await request('/api/state')
        if (step !== current.step || current.stage !== state.stage) return await show(current)
      } catch {
        /* Keep selections so the listener can retry. */
      }
    }
    if (error.status === 423) return message('Voting is paused', error.message, true)
    warn(error.status ? error.message : 'Connection lost. Retry or refresh to resume.')
    if (state.stage === 'join') window.turnstile.reset(challenge)
  } finally {
    busy = false
    if (state.step === step) next.textContent = originalText
    if (!round.hidden) updateNext()
  }
}
function firstLanguageChanged() {
  const isOther = $('#firstLanguage').value === '__other__'
  const input = join.elements.other_language
  $('#otherLanguage').hidden = input.disabled = !isOther
  input.required = isOther
  input.setCustomValidity(
    isOther && input.value && !input.value.trim() ? 'Enter your first language.' : '',
  )
}
$('#firstLanguage').onchange = join.elements.other_language.oninput = firstLanguageChanged
window.addEventListener('pageshow', firstLanguageChanged)
firstLanguageChanged()

join.onsubmit = (event) => {
  event.preventDefault()
  const fields = new FormData(join)
  const language = fields.get('first_language')
  const first = language === '__other__' ? fields.get('other_language')?.trim() : language
  if (!first) return warn('Please choose your first language.')
  submit({
    nickname: fields.get('nickname'),
    first_language: first,
    device: fields.get('device'),
    voice_professional: fields.has('professional'),
    consent: true,
    token,
    ...(state.self_reported ? { understands: fields.has('understands') } : {}),
  })
}
round.onsubmit = (event) => {
  event.preventDefault()
  if (busy || next.disabled || $('#answers').disabled) return
  const fields = new FormData(round)
  submit(
    state.stage === 'check'
      ? { step: state.step, response: fields.get('answer') }
      : {
          step: state.step,
          emotion: fields.get('answer'),
          robotic: fields.has('robotic'),
          wrong_word: fields.has('wrong'),
        },
  )
}
request('/api/state')
  .then(show)
  .catch((error) => {
    if (error.status === 423) return message('Voting is paused', error.message, true)
    if (error.status === 403)
      return message(
        'Listening test closed',
        'This round isn’t open yet. Please return when you receive an invitation.',
      )
    message(
      'Unable to resume',
      error.status ? error.message : 'Check your connection and try again.',
      true,
    )
  })
