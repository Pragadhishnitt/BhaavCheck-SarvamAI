'use strict'

// Local Studio only. Microphone samples never go through a speech API.
const checkRecorder = (() => {
  let current = null
  const takes = new WeakMap()

  function makeWav(samples, rate) {
    const bytes = new ArrayBuffer(44 + samples.length * 2)
    const view = new DataView(bytes)
    const text = (offset, value) => {
      for (let i = 0; i < value.length; i++) view.setUint8(offset + i, value.charCodeAt(i))
    }
    const u32 = (offset, value) => view.setUint32(offset, value, true)
    const u16 = (offset, value) => view.setUint16(offset, value, true)
    text(0, 'RIFF')
    u32(4, bytes.byteLength - 8)
    text(8, 'WAVEfmt ')
    u32(16, 16)
    u16(20, 1) // Linear PCM
    u16(22, 1) // Mono
    u32(24, rate)
    u32(28, rate * 2)
    u16(32, 2)
    u16(34, 16)
    text(36, 'data')
    u32(40, bytes.byteLength - 44)
    for (let i = 0; i < samples.length; i++) {
      const value = Math.max(-1, Math.min(1, samples[i]))
      view.setInt16(44 + 2 * i, Math.round(value * (value < 0 ? 32768 : 32767)), true)
    }
    return new Blob([bytes], { type: 'audio/wav' })
  }

  function micError(error) {
    if (error.name === 'NotAllowedError')
      return 'Microphone blocked. Allow it in this site’s permissions or choose a WAV.'
    if (error.name === 'NotFoundError') return 'Connect a microphone or choose a WAV.'
    if (error.name === 'NotReadableError')
      return 'Microphone busy. Close other recording apps and retry.'
    return 'Could not start the microphone. Retry or choose a WAV.'
  }

  function mount(card, index, changed) {
    const root = node('div', '', 'checkRecorder')
    const label = 'question ' + index
    const record = button('Record', startRecording, 'primary record')
    const cancel = button('Cancel', () => end('Recording cancelled.'), 'link')
    const file = node('input', '', 'wav')
    file.type = 'file'
    file.accept = '.wav,audio/wav'
    file.hidden = true
    const choose = button('Choose WAV', () => file.click(), 'link chooseWav')
    const remove = button(
      'Remove',
      () => {
        if (confirm('Remove this recording from ' + label + '?')) replace(null)
      },
      'link',
    )
    const preview = node('audio')
    preview.controls = true
    preview.preload = 'metadata'
    preview.setAttribute('aria-label', 'Preview ' + label)
    const download = node('a', 'Save WAV to device')
    const status = node('small')
    status.setAttribute('role', 'status')
    const meter = node('meter')
    meter.setAttribute('aria-label', 'Microphone level')
    const timer = node('span', '', 'micTime')
    const bar = node('div', '', 'tools')
    const info = node('div', '', 'tools')
    bar.append(record, cancel, meter, timer, choose, file)
    const next = button(
      'Next line →',
      () => {
        const target = card.nextElementSibling
        if (!target) return
        card.open = false
        target.open = true
        target.scrollIntoView({ block: 'start' })
        target.querySelector('summary').focus({ preventScroll: true })
      },
      'nextLine',
    )
    info.append(download, remove, next)
    root.append(bar, status, preview, info)
    let clip = null
    let url = ''
    const supported =
      window.isSecureContext &&
      navigator.mediaDevices?.getUserMedia &&
      window.AudioContext &&
      window.AudioWorkletNode
    if (!supported)
      status.textContent =
        'Open Studio on localhost in a browser with microphone support, or choose a WAV.'

    function setMode(mode) {
      const busy = mode !== 'idle'
      root.classList.toggle('capturing', busy)
      record.textContent = busy
        ? mode === 'live'
          ? 'Stop'
          : 'Starting…'
        : clip
          ? 'Retake'
          : 'Record'
      record.disabled = !supported || mode === 'pending'
      record.setAttribute('aria-label', record.textContent + ' ' + label)
      cancel.hidden = !busy
      meter.hidden = timer.hidden = mode !== 'live'
      choose.hidden = busy
      info.hidden = preview.hidden = busy || !clip
    }
    function releasePreview() {
      preview.pause()
      if (url) URL.revokeObjectURL(url)
      url = ''
      preview.removeAttribute('src')
      download.removeAttribute('href')
    }
    function replace(next, note = '') {
      releasePreview()
      clip = next
      file.value = ''
      if (next) {
        url = URL.createObjectURL(next)
        preview.src = download.href = url
        download.download = next.name
      }
      status.textContent = note
      setMode('idle')
      changed()
    }
    file.onchange = async () => {
      const next = file.files[0]
      if (!next) return
      if (next.size > 4000000 || !next.size || !/\.wav$/i.test(next.name)) {
        file.value = ''
        status.textContent = 'Choose a PCM WAV up to 4 MB.'
        return
      }
      const header = await next.slice(0, 12).text()
      if (file.files[0] !== next || !takes.has(card) || current) return
      if (!header.startsWith('RIFF') || !header.endsWith('WAVE')) {
        file.value = ''
        status.textContent = 'This file is not a WAV. Check its format or record a new take.'
        return
      }
      replace(new File([next], next.name, { type: 'audio/wav' }))
    }
    preview.onplay = () => {
      if (current) return preview.pause()
      stopPlayback(preview)
      active = preview
    }
    preview.onerror = () => {
      if (preview.getAttribute('src'))
        status.textContent = 'Preview unavailable. Record again or choose another WAV.'
    }

    function end(note = '') {
      if (current?.card !== card) return
      const session = current
      current = null
      clearTimeout(session.timeout)
      session.stream?.getTracks().forEach((track) => track.stop())
      session.worklet?.port.close()
      session.worklet?.disconnect()
      session.source?.disconnect()
      session.context?.close().catch(() => {})
      setMode('idle')
      status.textContent = note
      for (const el of session.locked) el.inert = false
      rounds.describeRound(checked($('#releaseItems')).length)
    }
    async function startRecording() {
      if (current) {
        if (current.card !== card) return
        record.disabled = true
        current.worklet.port.postMessage('stop')
        clearTimeout(current.timeout)
        current.timeout = setTimeout(() => end('Recording interrupted. Please try again.'), 1500)
        return
      }
      stopPlayback()
      const locked = Array.from(document.querySelectorAll('.checkRecorder')).filter(
        (el) => el !== root,
      )
      const session = { card, end, locked }
      current = session
      setMode('pending')
      status.textContent = 'Allow microphone access to begin.'
      message('')
      locked.push($('#backupChecks'), $('#checkSheet'), $('#addQuestion'), $('#removeQuestion'))
      for (const el of locked) el.inert = true
      $('#release').disabled = true
      session.timeout = setTimeout(
        () => end('Microphone unavailable. Try again or choose a WAV.'),
        45000,
      )
      try {
        // A 48 kHz mono take, even at 30 s, fits the 4 MB upload limit.
        const context = (session.context = new AudioContext({ sampleRate: 48000 }))
        await Promise.all([
          context.resume(),
          context.audioWorklet.addModule('/static/check-capture.js'),
        ])
        if (current !== session) return
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } })
        if (current !== session) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        session.stream = stream
        const interrupted = () => {
          if (current === session) end('Recording interrupted. Please try again.')
        }
        stream.getAudioTracks()[0].onended = interrupted
        session.source = context.createMediaStreamSource(stream)
        const worklet = (session.worklet = new AudioWorkletNode(context, 'check-capture', {
          channelCount: 1,
          channelCountMode: 'explicit',
        }))
        worklet.onprocessorerror = interrupted
        clearTimeout(session.timeout)
        session.timeout = setTimeout(interrupted, 32000)
        let loudest = 0
        worklet.port.onmessage = ({ data }) => {
          if (session !== current) return
          if (!data.samples) {
            if (meter.hidden) {
              setMode('live')
              status.textContent = 'Recording · Speak now'
            }
            loudest = Math.max(loudest, data.peak)
            meter.value = Math.min(1, Math.sqrt(data.peak))
            timer.textContent = data.seconds.toFixed(1) + ' / 30 s'
            return
          }
          const duration = data.samples.length / context.sampleRate
          if (duration < 0.3) return end('That was too short. Try again.')
          if (loudest < 0.0001) return end('No sound detected. Check the microphone and try again.')
          const name = $('#releaseLang').value.slice(0, 2) + '-check-' + index + '.wav'
          const wav = makeWav(data.samples, context.sampleRate)
          end()
          const note =
            loudest < 0.01
              ? 'Very quiet. Check the volume before saving.'
              : duration === 30
                ? 'Stopped at 30 seconds. Check that the ending is complete.'
                : 'Ready to review.'
          replace(new File([wav], name, { type: wav.type }), duration.toFixed(1) + ' s · ' + note)
        }
        session.source.connect(worklet).connect(context.destination)
      } catch (error) {
        if (session === current) end(micError(error))
      }
    }

    card.addEventListener('toggle', () => {
      if (!card.open) {
        end('Recording cancelled.')
        preview.pause()
      }
    })
    setMode('idle')
    takes.set(card, {
      replace,
      get file() {
        return clip
      },
      dispose() {
        end()
        releasePreview()
        clip = null
      },
    })
    return root
  }

  function pause() {
    current?.end('Recording cancelled. Tap Record to start again.')
    document.querySelectorAll('.checkRecorder audio').forEach((el) => el.pause())
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pause()
  })
  window.addEventListener('pagehide', pause)
  return {
    mount,
    pause,
    makeWav,
    get busy() {
      return !!current
    },
    file: (card) => takes.get(card)?.file,
    restore: (card, file) => takes.get(card).replace(file, 'Restored from draft.'),
    dispose: (card) => {
      takes.get(card)?.dispose()
      takes.delete(card)
    },
  }
})()
