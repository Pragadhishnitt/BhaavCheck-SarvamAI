const $ = (selector) => document.querySelector(selector)
const heard = new Set()
let active
const seconds = (value) => value.toFixed(1) + 's'

async function addPlayer(clip, index, total) {
  const letter = 'ABC'[index]
  const row = $('#row').content.firstElementChild.cloneNode(true)
  const button = row.querySelector('button')
  const slider = row.querySelector('input')
  const canvas = row.querySelector('canvas')
  const time = row.querySelector('time')
  const url = '/api/audio/' + clip.id
  const audio = new Audio(url)
  row.querySelector('strong').textContent = letter
  button.setAttribute('aria-label', 'Play ' + letter)
  slider.setAttribute('aria-label', 'Seek ' + letter)
  slider.max = clip.duration
  time.textContent = seconds(clip.duration)
  $('#players').append(row)
  const bytes = await (await fetch(url)).arrayBuffer()
  const buffer = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(bytes)
  const samples = buffer.getChannelData(0)
  let lastWidth, peaks, max
  function draw() {
    const w = canvas.clientWidth
    canvas.width = w * 2
    canvas.height = 104
    const ctx = canvas.getContext('2d')
    const bars = Math.max(1, Math.floor(w / 4))
    if (lastWidth !== w) {
      lastWidth = w
      peaks = Array.from({ length: bars }, (_, i) => {
        let peak = 0
        for (
          let j = Math.floor((i * samples.length) / bars);
          j < ((i + 1) * samples.length) / bars;
          j++
        )
          peak = Math.max(peak, Math.abs(samples[j]))
        return peak
      })
      max = Math.max(0.001, ...peaks)
    }
    peaks.forEach((v, i) => {
      const h = 5 + (v / max) * 88
      ctx.fillStyle = i / bars < audio.currentTime / clip.duration ? '#ed5524' : '#737796'
      ctx.fillRect(i * 8, 52 - h / 2, 5, h)
    })
  }
  new ResizeObserver(draw).observe(canvas)
  button.onclick = async () => {
    if (!audio.paused) return audio.pause()
    active?.pause()
    active = audio
    try {
      await audio.play()
    } catch {
      $('#hint').textContent = 'Playback failed. Reload the lab.'
    }
  }
  audio.onplay = audio.onpause = () => {
    row.classList.toggle('playing', !audio.paused)
    button.textContent = audio.paused ? '▶' : 'Ⅱ'
    button.setAttribute('aria-label', (audio.paused ? 'Play ' : 'Pause ') + letter)
  }
  slider.oninput = () => {
    audio.currentTime = Number(slider.value)
  }
  audio.ontimeupdate = () => {
    slider.value = audio.currentTime
    time.textContent = seconds(audio.ended ? clip.duration : audio.currentTime)
    draw()
  }
  audio.onended = () => {
    heard.add(letter)
    row.querySelector('.check').textContent = '✓'
    $('#count').textContent = heard.size + ' / ' + total + ' heard'
    if (heard.size === total) {
      $('#reveal').disabled = false
      $('#hint').textContent = 'Which performance stood out?'
    }
  }
}

async function init() {
  const result = await fetch('/api/experiment')
  if (!result.ok) {
    $('#hint').textContent = 'Generate a batch to start listening.'
    return
  }
  const { mock, clips } = await result.json()
  $('#badge').textContent = mock ? 'Mock audio' : "Sarvam's latest TTS model"
  if (mock) {
    $('#intro').textContent =
      'These test tones let you try the controls. They contain no speech or emotion.'
    $('#source').textContent = 'Offline test tones'
  }
  if (clips.length < 3) $('h1').textContent = 'Listening preview'
  $('#count').textContent = '0 / ' + clips.length + ' heard'
  $('#hint').textContent = clips.length
    ? 'Finish playback to unlock the reveal.'
    : 'Generation failed. Check your terminal.'
  await Promise.all(clips.map((c, i) => addPlayer(c, i, clips.length)))
  $('#reveal').onclick = async () => {
    const batch = await (await fetch('/api/experiment/reveal')).json()
    const records = clips.map((c) => batch.takes.find((r) => r.id === c.id))
    if (records.some((r) => !r)) {
      $('#hint').textContent = 'Batch changed. Reload to listen again.'
      return
    }
    $('#details h2').textContent = batch.text
    $('#details p').textContent =
      (mock ? 'Mock settings · ' : '') +
      [
        batch.intended_emotion,
        batch.settings.speaker,
        batch.settings.model,
        'SDK ' + batch.sdk_version,
      ].join(' · ')
    $('#records').replaceChildren(
      ...records.map((r, i) => {
        const el = document.createElement('div')
        el.textContent = [
          'ABC'[i] + ' → Take ' + r.take_no,
          r.latency_ms + ' ms',
          r.request_id,
          ...r.warnings,
          r.duplicate && 'Identical audio',
        ]
          .filter(Boolean)
          .join(' · ')
        return el
      }),
    )
    $('#details').hidden = false
    $('#details').focus()
    $('#label').textContent = 'Revealed'
  }
}
init().catch(() => {
  $('#hint').textContent = 'Cannot load audio. Check the batch and reload.'
})
