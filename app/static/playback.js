'use strict'

// Fetch a clip once for both the waveform and playback. Keep a small in-memory cache.
const sounds = new Map()
let active,
  sequence = 0
function stopPlayback(except) {
  sequence++
  if (active && active !== except) {
    active.pause()
    active = null
  }
  for (const audio of document.querySelectorAll('audio'))
    if (audio !== except && !audio.paused) audio.pause()
}
async function sound(id) {
  if (!sounds.has(id)) {
    const promise = (async () => {
      const response = await fetch('/api/admin/clips/' + id + '/audio')
      if (!response.ok) throw Error('Audio unavailable. Try again.')
      const blob = await response.blob()
      const samples = (
        await new OfflineAudioContext(1, 1, 22050).decodeAudioData(await blob.arrayBuffer())
      ).getChannelData(0)
      const peaks = Array.from({ length: 140 }, (_, i) => {
        let peak = 0
        for (
          let j = Math.floor((i * samples.length) / 140);
          j < Math.floor(((i + 1) * samples.length) / 140);
          j++
        )
          peak = Math.max(peak, Math.abs(samples[j]))
        return peak
      })
      const max = Math.max(0.001, ...peaks)
      return { blob, peaks: peaks.map((v) => 3 + 45 * Math.sqrt(v / max)) }
    })()
    sounds.set(id, promise)
    promise.catch(() => {
      if (sounds.get(id) === promise) sounds.delete(id)
    })
    if (sounds.size > 18) sounds.delete(sounds.keys().next().value)
  }
  return sounds.get(id)
}
function player(c) {
  const el = $('#player').content.firstElementChild.cloneNode(true)
  const get = (s) => el.querySelector(s),
    btn = get('button'),
    canvas = get('canvas'),
    slider = get('input'),
    audio = new Audio()
  el.dataset.clip = c.id
  const name = 'Take ' + c.take_no
  get('strong').textContent = name
  slider.max = c.duration
  slider.setAttribute('aria-label', 'Seek ' + name)
  btn.setAttribute('aria-label', 'Play ' + name)
  get('time').textContent = c.duration.toFixed(2) + 's'
  let peaks, blob
  function draw() {
    if (!peaks) return
    const ctx = canvas.getContext('2d')
    ctx.clearRect(0, 0, 700, 104)
    peaks.forEach((v, i) => {
      ctx.fillStyle = i / 140 < Number(slider.value) / c.duration ? '#dd5423' : '#707596'
      ctx.fillRect(5 * i, 52 - v, 3, 2 * v)
    })
  }
  async function prepare() {
    try {
      const item = await sound(c.id)
      blob = item.blob
      peaks = item.peaks
      draw()
      btn.textContent = '▶'
    } catch (err) {
      btn.textContent = '↻'
      btn.title = err.message
    }
  }
  btn.textContent = '▶'
  // Avoid launching a storage request for every track while stepping through batches.
  setTimeout(() => {
    if (el.isConnected && !el.closest('[hidden]') && !blob) prepare()
  }, 180)
  slider.oninput = () => {
    if (audio.src) audio.currentTime = Number(slider.value)
    draw()
  }
  audio.ontimeupdate = () => {
    slider.value = audio.currentTime
    get('time').textContent = (audio.ended ? c.duration : audio.currentTime).toFixed(2) + 's'
    draw()
  }
  audio.onpause = audio.onplay = () => {
    btn.textContent = audio.paused ? '▶' : 'Ⅱ'
    btn.setAttribute('aria-label', (audio.paused ? 'Play ' : 'Pause ') + name)
    el.classList.toggle('playing', !audio.paused)
  }
  async function play(token, next) {
    if (!blob) await prepare()
    if (!el.isConnected || el.closest('[hidden]') || token !== sequence) return
    if (!blob) {
      message('Could not load the recording. Try again.')
      return
    }
    active = audio
    if (!audio.src) {
      const url = URL.createObjectURL(blob)
      audio.onloadeddata = audio.onerror = () => URL.revokeObjectURL(url)
      audio.src = url
    }
    audio.currentTime = next || Number(slider.value) >= c.duration - 0.01 ? 0 : Number(slider.value)
    audio.onended = () => {
      if (token === sequence && next) next()
    }
    try {
      await audio.play()
    } catch (e) {
      if (e.name !== 'AbortError') message('Playback blocked. Tap play to retry.')
    }
  }
  btn.onclick = () => {
    const wasPlaying = !audio.paused
    stopPlayback()
    if (!wasPlaying) play(sequence)
  }
  el.playTake = play
  return el
}
