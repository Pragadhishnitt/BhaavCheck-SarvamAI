'use strict'

// Hindi and Marathi share Devanagari. The detected code chooses the language.
const wordingScripts = {
  ta: 'Tamil',
  hi: 'Devanagari',
  mr: 'Devanagari',
  bn: 'Bengali',
  pa: 'Gurmukhi',
  gu: 'Gujarati',
  od: 'Oriya',
  te: 'Telugu',
  kn: 'Kannada',
  ml: 'Malayalam',
  en: 'Latin',
}
function usesScript(text, lang) {
  const script = wordingScripts[lang.slice(0, 2)]
  if (!script) return false
  const native = new RegExp('\\p{Script=' + script + '}', 'u')
  const letters = text.match(/\p{L}/gu) || []
  return letters.length > 0 && letters.every((letter) => native.test(letter))
}
function setupTextDictation() {
  for (const [host, field, language] of [
    ['#sentenceVoice', '#sentence', '#language'],
    ['#sourceVoice', '#sourceText', '#sourceLang'],
  ]) {
    const parent = $(host)
    if (!parent.hasChildNodes()) window.dictation(parent, $(field), $(language))
  }
}

window.dictation = (parent, field, language = null) => {
  const writing = !!language
  const el = node('div', '', writing ? 'dictate voiceInput' : 'dictate')
  if (!data.dictate) {
    el.append(
      node(
        'small',
        writing
          ? 'Type one line · Dictate is off in Studio settings.'
          : 'Optional voice notes · Enable Dictate in local settings.',
      ),
    )
    parent.append(el)
    return
  }
  let stream,
    ctx,
    work,
    url,
    observer,
    serial = 0,
    player
  const status = node('small')
  status.setAttribute('role', 'status')
  const record = button(
    writing ? 'Dictate' : 'Dictate a note',
    start,
    writing ? 'micButton' : 'link',
  )
  if (writing) {
    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    icon.setAttribute('width', '17')
    icon.setAttribute('height', '20')
    icon.setAttribute('viewBox', '0 0 20 22')
    icon.setAttribute('aria-hidden', 'true')
    const path = document.createElementNS(icon.namespaceURI, 'path')
    path.setAttribute(
      'd',
      'M7 4.5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM3 10a7 7 0 0 0 14 0M10 17v4M7 21h6',
    )
    path.setAttribute('stroke', 'currentColor')
    path.setAttribute('stroke-width', '1.9')
    path.setAttribute('fill', 'none')
    path.setAttribute('stroke-linecap', 'round')
    icon.append(path)
    record.prepend(icon)
  }
  const stop = button('Stop', () => work?.port.postMessage('stop'), 'primary')
  const discard = button('Discard', reset, 'link')
  const content = node('div')
  function cleanup() {
    stream?.getTracks().forEach((t) => t.stop())
    stream = null
    work?.disconnect()
    work = null
    ctx?.close()
    ctx = null
  }
  function watch() {
    if (document.hidden || !el.isConnected || el.closest('[hidden],[inert]') || field.readOnly)
      reset()
  }
  function reset() {
    serial++
    observer?.disconnect()
    reviewEvents?.abort()
    document.removeEventListener('visibilitychange', watch)
    window.removeEventListener('pagehide', reset)
    cleanup()
    player?.pause()
    player = null
    if (url) URL.revokeObjectURL(url)
    url = null
    content.replaceChildren()
    status.textContent = writing ? 'Auto-detect · 11 languages' : ''
    stop.hidden = discard.hidden = true
    record.hidden = false
  }
  function append(next) {
    field.value = next
    field.dispatchEvent(new Event('input', { bubbles: true }))
    reset()
    field.focus()
  }
  function reviewNote(out) {
    player.removeAttribute('src')
    URL.revokeObjectURL(url)
    url = null
    status.textContent = out.degraded
      ? 'Finishing unavailable · verify the raw transcript.'
      : 'Check the text before appending. Save your review separately.'
    const edit = node('textarea')
    edit.value = out.text
    edit.ariaLabel = 'Editable transcript'
    content.replaceChildren(
      node('p', 'Heard · ' + out.raw),
      edit,
      button('Append to notes', () => {
        const next = [field.value, edit.value.trim()].filter(Boolean).join('\n')
        if (next.length > field.maxLength) {
          status.textContent = 'Shorten the note before appending.'
          return
        }
        append(next)
      }),
    )
  }
  function reviewText(out, automatic, choice, result) {
    result.replaceChildren()
    const code = out.language,
      info = data.languages[code]
    if (!info) {
      status.textContent =
        'Language unclear. Choose the spoken language and retry, or record again.'
      return
    }
    choice.value = code
    const name = info.name === info.native ? info.name : info.name + ' · ' + info.native
    const edit = node('textarea')
    edit.rows = 2
    edit.lang = languageTag(code)
    edit.ariaLabel = 'Edit ' + info.name + ' transcript'
    const nativeRaw = !usesScript(out.text, code) && usesScript(out.raw, code)
    edit.value = (nativeRaw ? out.raw : out.text).replace(/[\r\n]+/g, ' ').trim()
    const warning = node('small', '', 'scriptWarning')
    warning.setAttribute('role', 'status')
    const use = button(
      'Insert ' + info.name + ' text',
      () => {
        if (!validate() || field.readOnly || language.disabled) return
        if (language.value !== code) {
          language.value = code
          language.dispatchEvent(new Event('change', { bubbles: true }))
        }
        append(line())
      },
      'primary',
    )
    function line() {
      return [field.value.trimEnd(), edit.value.trim()].filter(Boolean).join(' ').normalize('NFC')
    }
    function validate() {
      const next = line()
      const issue =
        choice.value !== code
          ? 'Transcribe again to use the new language.'
          : !usesScript(edit.value, code)
            ? 'Use ' +
              info.name +
              ' letters throughout. Edit the text or retry with the correct language.'
            : /[<>[\]\r\n]/.test(edit.value)
              ? 'Use one line without tags.'
              : Array.from(next).length > 500
                ? 'Shorten the combined text to 500 characters.'
                : field.value.trim() && language.value !== code
                  ? 'Your existing text is in another language. Clear it first or copy this transcript.'
                  : ''
      warning.textContent = issue
      use.disabled = !!issue
      use.textContent = (field.value.trim() ? 'Append ' : 'Insert ') + info.name + ' text'
      return !issue
    }
    edit.oninput = choice.onchange = validate
    // The user can keep editing the destination while the review is open.
    field.addEventListener('input', validate, { signal: reviewEvents.signal })
    language.addEventListener('change', validate, { signal: reviewEvents.signal })
    const original = node('details')
    original.append(node('summary', 'Raw transcript'), node('p', out.raw))
    status.textContent =
      (out.degraded || nativeRaw ? 'Using raw speech recognition. ' : '') +
      'Check the language and words before inserting.'
    result.append(
      node('b', (automatic ? 'Detected ' : 'Selected ') + name),
      edit,
      warning,
      use,
      original,
    )
    validate()
  }
  let reviewEvents
  function review(samples, id) {
    cleanup()
    stop.hidden = true
    if (samples.length < 8000 || !samples.some((x) => Math.abs(x) > 0.0031)) {
      reset()
      status.textContent = 'No clear speech. Record at least half a second and try again.'
      return
    }
    const wav = checkRecorder.makeWav(samples, 16000)
    player = node('audio')
    player.controls = true
    player.setAttribute('aria-label', 'Local recording preview')
    player.src = url = URL.createObjectURL(wav)
    status.textContent = 'Local preview · Avoid names or confidential details.'
    const choice = node('select'),
      result = node('div', '', 'dictateResult')
    if (writing) {
      choice.ariaLabel = 'Spoken language'
      choice.add(new Option('Auto-detect language', 'auto'))
      for (const [code, lang] of Object.entries(data.languages))
        choice.add(new Option(lang.name, code))
    }
    const send = button(writing ? 'Transcribe' : 'Transcribe note', async () => {
      const code = choice.value
      const label =
        code === 'auto' ? 'Detect the language automatically' : data.languages[code]?.name
      const ok = writing
        ? await confirmCost(
            'Transcribe this recording?',
            label +
              ' · One paid Sarvam Dictate call. Only this recording is sent. Review the text before inserting.',
            'Transcribe recording',
          )
        : await confirmCost(
            'Send this note to Sarvam?',
            'One paid Dictate call. Audio is discarded locally. Review the transcript before appending.',
            'Send note',
          )
      if (!ok || id !== serial) return
      send.disabled = choice.disabled = result.inert = true
      player.pause()
      status.textContent = 'Transcribing…'
      try {
        const reader = new FileReader()
        const encoded = await new Promise((ok, fail) => {
          reader.onload = () => ok(reader.result.split(',')[1])
          reader.onerror = fail
          reader.readAsDataURL(wav)
        })
        if (id !== serial) return
        const out = await api('dictate', {
          wav: encoded,
          confirmed: true,
          ...(writing ? { language: code } : {}),
        })
        if (id !== serial) return
        if (!writing) return reviewNote(out)
        send.textContent = 'Transcribe again'
        reviewEvents?.abort()
        reviewEvents = new AbortController()
        reviewText(out, code === 'auto', choice, result)
      } catch (e) {
        if (id === serial) status.textContent = e.message
      } finally {
        send.disabled = choice.disabled = result.inert = false
      }
    })
    content.append(player)
    if (writing) content.append(choice)
    content.append(send, result)
  }
  async function start() {
    if (checkRecorder.busy || field.readOnly) return
    reset()
    const id = serial
    stopPlayback()
    observer = new MutationObserver(watch)
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'readonly', 'inert'],
    })
    document.addEventListener('visibilitychange', watch)
    window.addEventListener('pagehide', reset)
    record.hidden = true
    discard.hidden = false
    status.textContent = 'Waiting for microphone…'
    try {
      const input = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (id !== serial) {
        input.getTracks().forEach((t) => t.stop())
        return
      }
      stream = input
      ctx = new AudioContext({ sampleRate: 16000 })
      await ctx.audioWorklet.addModule('/static/check-capture.js')
      if (id !== serial) return
      work = new AudioWorkletNode(ctx, 'check-capture')
      work.port.onmessage = ({ data: x }) => {
        if (id !== serial) return
        if (x.samples) review(x.samples, id)
        else status.textContent = 'Recording · ' + Math.floor(x.seconds) + ' / 30 s'
      }
      ctx.createMediaStreamSource(stream).connect(work).connect(ctx.destination)
      stop.hidden = false
      await ctx.resume()
    } catch {
      if (id === serial) {
        reset()
        status.textContent = 'Microphone unavailable. Type instead or allow microphone access.'
      }
    }
  }
  el.append(record, stop, discard, status, content)
  parent.append(el)
  reset()
}
