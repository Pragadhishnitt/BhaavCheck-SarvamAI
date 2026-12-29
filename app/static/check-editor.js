'use strict'

// Keep unsaved questions and microphone recordings scoped to this signed-in tab.
const checkEditor = (() => {
  const cards = () => Array.from($('#questions').children)
  const checkDrafts = new Map()
  let editLanguage = ''
  function takeDraft(lang) {
    const previous = {
      cards: cards(),
      selfReport: $('#selfReportMode').checked,
      reuse: $('#reuseChecks').checked,
      size: $('#roundSize').value,
      pool: $('#releasePool').value,
      selected: new Set(checked($('#releaseItems'))),
    }
    const sameLanguage = editLanguage === lang
    if (editLanguage && !sameLanguage) checkDrafts.set(editLanguage, previous)
    const draft = sameLanguage ? previous : checkDrafts.get(lang)
    checkDrafts.delete(lang)
    return { draft, sameLanguage }
  }
  function hasDraftAudio() {
    return (
      checkRecorder.busy ||
      cards().some(checkRecorder.file) ||
      [...checkDrafts.values()].some((draft) => draft.cards.some(checkRecorder.file))
    )
  }
  window.addEventListener('beforeunload', (event) => {
    if (hasDraftAudio()) {
      event.preventDefault()
      event.returnValue = true
    }
  })
  function clearCurrent() {
    cards().forEach(checkRecorder.dispose)
    $('#questions').replaceChildren()
    editLanguage = ''
  }
  function discardCheckDrafts() {
    for (const draft of checkDrafts.values()) draft.cards.forEach(checkRecorder.dispose)
    checkDrafts.clear()
    clearCurrent()
  }
  function editorChanged() {
    const ready = cards().filter(checkRecorder.file).length
    $('#recordingCount').textContent = ready + ' of ' + cards().length + ' recordings ready'
    $('#backupChecks').disabled = !ready
    $('#humanOK').checked = false
    $('#addQuestion').disabled = cards().length >= 8
    $('#removeQuestion').hidden = cards().length <= 4
  }
  // Keep provenance attached to the imported file. A retake is a new recording.
  const sourcedFiles = new WeakMap()
  // Preserve the exact source text for offline review matching and backups.
  function englishQuestion(text = '') {
    const split = text.indexOf(' · ')
    if (split < 0 || !/[\u0900-\u0dff]/u.test(text.slice(0, split))) return text
    return text.slice(split + 3).trim() || text
  }
  function addQuestion(item = {}) {
    const index = cards().length + 1
    const card = node('details', '', 'checkCard'),
      heading = node('summary'),
      body = node('div', '', 'stack')
    card.open = index === 1
    const script = node('label', 'Line to record · private'),
      line = node('textarea', '', 'promptLine')
    line.lang = languageTag(editLanguage)
    line.rows = 4
    line.maxLength = 1000
    line.value = item.line || ''
    const sourceNote = node('p', '', 'draftNote')
    script.append(line)
    body.append(sourceNote, script, checkRecorder.mount(card, index, update))
    if (item.fleurs)
      sourcedFiles.set(item.wav, {
        fleurs: item.fleurs,
        review: item.review,
        question: item.question,
      })
    const prompt = node('label', 'Question for listeners · English'),
      question = node('textarea', '', 'prompt')
    question.rows = 2
    question.maxLength = 160
    question.lang = 'en'
    question.value = englishQuestion(item.question)
    prompt.append(question)
    body.append(prompt)
    const format = node('label', 'Answer format'),
      kind = node('select', '', 'answerKind')
    kind.add(new Option('Number', 'number'))
    kind.add(new Option('Time', 'time'))
    kind.value = item.kind || 'number'
    format.append(kind)
    body.append(format)
    const label = node('label', 'Correct answer · private'),
      answer = node('input', '', 'answerKey')
    label.append(answer)
    body.append(label)
    function setKind(value) {
      const clock = kind.value === 'time'
      answer.type = clock ? 'time' : 'text'
      answer.inputMode = clock ? '' : 'numeric'
      answer.maxLength = 9
      answer.autocomplete = 'off'
      answer.required = true
      answer.pattern = /\p{Nd}{1,9}/u.source
      answer.value = value || ''
    }
    setKind(item.answer)
    kind.onchange = () => {
      setKind('')
      update()
    }
    function update() {
      const file = checkRecorder.file(card)
      const source = sourcedFiles.get(file)
      const matched =
        source?.review &&
        englishQuestion(source.review.question) === question.value.trim() &&
        kind.value === 'number' &&
        comparable(source.review.answer) === comparable(answer.value)
      sourceNote.hidden = !source
      sourceNote.textContent = source
        ? 'Google FLEURS · CC BY 4.0 · ' +
          (matched ? 'Review matched' : 'Needs a matching listening review')
        : ''
      script.hidden = !!source
      heading.textContent =
        'Question ' +
        index +
        ' · ' +
        (source && !matched ? 'Review needed' : file ? 'Ready' : 'Record a line')
      card.classList.toggle('hasTake', !!file)
      editorChanged()
    }
    question.autocomplete = 'off'
    card.oninput = update
    card.append(heading, body)
    $('#questions').append(card)
    if (item.wav) checkRecorder.restore(card, item.wav)
    else update()
  }
  function resetCards(items = Array.from({ length: 4 }, () => ({}))) {
    cards().forEach(checkRecorder.dispose)
    $('#questions').replaceChildren()
    items.forEach(addQuestion)
  }
  function setupChecks(saved, lang, draft) {
    checkRecorder.pause()
    editLanguage = lang
    const reuse = Boolean(saved?.check_count) && (draft?.reuse ?? true)
    $('#reuseCheckLabel').hidden = !saved?.check_count
    $('#reuseChecks').checked = reuse
    $('#checkEditor').hidden = reuse
    $('#checkSheet').value = ''
    $('#questions').replaceChildren(...(draft?.cards || []))
    if (!draft) resetCards()
    editorChanged()
  }
  $('#reuseChecks').onchange = () => {
    checkRecorder.pause()
    $('#checkEditor').hidden = $('#reuseChecks').checked
    editorChanged()
  }
  $('#addQuestion').onclick = () => {
    if (cards().length >= 8) return
    addQuestion()
    cards().at(-1).open = true
  }
  $('#removeQuestion').onclick = () => {
    if (cards().length > 4 && confirm('Remove the last question from this draft?')) {
      const card = cards().at(-1)
      checkRecorder.dispose(card)
      card.remove()
      editorChanged()
    }
  }
  // Restore a complete file before removing any existing cards. Never import approval.
  const draftFormat = 'bhaavcheck-audio-draft-v2'
  function readKey(item, draft, legacy) {
    const { choices, kind, answer } = item
    // Only a legacy sheet or a v1 backup has a one-based choice index.
    if (legacy) {
      if (
        !Array.isArray(choices) ||
        choices.length !== 4 ||
        !choices.every((value) => typeof value === 'string' && value.length <= 160) ||
        !([1, 2, 3, 4].includes(answer) || (draft && answer === null))
      )
        throw Error()
      const value = choices[answer - 1]?.trim() || ''
      const clock = value.match(/^([01]?\d|2[0-3])[:.]([0-5]\d)$/)
      if (clock) return { kind: 'time', answer: clock[1].padStart(2, '0') + ':' + clock[2] }
      return { kind: 'number', answer: /^\p{Nd}{1,9}$/u.test(value) ? value : '' }
    }
    if (choices !== undefined || !['number', 'time'].includes(kind) || typeof answer !== 'string')
      throw Error()
    const pattern = kind === 'time' ? /^(?:[01]\d|2[0-3]):[0-5]\d$/ : /^\p{Nd}{1,9}$/u
    if (!pattern.test(answer) && !(draft && !answer)) throw Error()
    return { kind, answer }
  }
  function draftWav(encoded, lang, index) {
    if (typeof encoded !== 'string' || encoded.length > 5333336) throw Error()
    const raw = atob(encoded)
    if (raw.length > 4000000 || raw.slice(0, 4) !== 'RIFF' || raw.slice(8, 12) !== 'WAVE')
      throw Error()
    const bytes = new Uint8Array(raw.length)
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
    return new File([bytes], lang + '-check-' + (index + 1) + '.wav', { type: 'audio/wav' })
  }
  function parseSheet(data, size) {
    if (data.format === 'bhaavcheck-listening-review-v1') {
      if (
        size > 64000 ||
        data.language !== $('#releaseLang').value.slice(0, 2) ||
        !Array.isArray(data.checks) ||
        data.checks.length < 4 ||
        data.checks.length > 8
      )
        throw Error()
      return { report: data.checks }
    }
    const oldDraft = data.format === 'bhaavcheck-audio-draft-v1'
    const draft = data.format === draftFormat || oldDraft
    if (!draft && data.format !== undefined) throw Error()
    const okText = (value) =>
      typeof value === 'string' && value.length <= 160 && (draft || value.trim())
    if (
      data.language !== $('#releaseLang').value.slice(0, 2) ||
      !Array.isArray(data.checks) ||
      data.checks.length < 4 ||
      data.checks.length > 8 ||
      (!draft && size > 64000)
    )
      throw Error()
    const legacy = oldDraft || (!draft && data.checks[0].choices !== undefined)
    const items = data.checks.map((item, i) => {
      const { line, question, recording } = item
      if (
        !okText(question) ||
        (!draft && recording !== undefined) ||
        (line !== undefined && (typeof line !== 'string' || line.length > 1000))
      )
        throw Error()
      const wav = draft && recording !== null ? draftWav(recording, data.language, i) : null
      const fleurs = item.fleurs
      if (
        fleurs !== undefined &&
        (!wav ||
          oldDraft ||
          item.kind !== 'number' ||
          fleurs.locale !==
            (data.language === 'en'
              ? 'en_us'
              : (data.language === 'od' ? 'or' : data.language) + '_in') ||
          !/^\d{1,24}\.wav$/.test(fleurs.file) ||
          !/^[a-f0-9]{64}$/.test(fleurs.sha256))
      )
        throw Error()
      return { line, question, wav, fleurs, ...readKey(item, draft, legacy) }
    })
    return { items, draft, legacy }
  }
  // Compare supported native digits with the owner's decimal key without sending either file.
  function comparable(value) {
    const zeroes = Array.from('0०০੦૦୦௦౦೦൦', (digit) => digit.codePointAt(0))
    return value
      .replace(/\p{Nd}/gu, (digit) => {
        const code = digit.codePointAt(0)
        const base = zeroes.find((z) => code >= z && code < z + 10)
        return base === undefined ? digit : String(code - base)
      })
      .replace(/^0+(?=\d+$)/, '')
  }
  $('#checkSheet').onchange = async (event) => {
    const picker = event.target,
      files = Array.from(picker.files)
    if (!files.length) return
    try {
      if (files.length > 2 || files.some((f) => f.size > 44000000)) throw Error()
      const sheets = await Promise.all(
        files.map(async (file) => parseSheet(JSON.parse(await file.text()), file.size)),
      )
      if (files.some((file, i) => picker.files[i] !== file)) return
      const paired = sheets.length === 2
      const { items, draft, legacy } = sheets.find((s) => s.draft) || sheets[0]
      const report = sheets.find((s) => s.report)?.report
      if (report) {
        if (!draft || legacy || !paired || items.length !== report.length)
          return message('Select the private FLEURS draft and matching review together.', true)
        const issues = []
        for (const [i, item] of items.entries()) {
          const review = report[i]
          if (
            !item.fleurs ||
            review?.clear !== true ||
            review.question !== item.question ||
            review.sha256 !== item.fleurs.sha256 ||
            typeof review.answer !== 'string' ||
            comparable(review.answer) !== comparable(item.answer)
          ) {
            issues.push(i + 1)
            continue
          }
          const digest = await crypto.subtle.digest('SHA-256', await item.wav.arrayBuffer())
          if (
            Array.from(new Uint8Array(digest), (x) => x.toString(16).padStart(2, '0')).join('') !==
            review.sha256
          )
            throw Error()
          item.review = {
            question: item.question,
            answer: review.answer,
            sha256: review.sha256,
            clear: true,
          }
        }
        if (issues.length) {
          const notes = issues
            .map((n) =>
              typeof report[n - 1]?.note === 'string' && report[n - 1].note.trim()
                ? 'Line ' + n + ' — ' + report[n - 1].note.slice(0, 250)
                : '',
            )
            .filter(Boolean)
          return message(
            'Review needs follow-up on line ' +
              issues.join(', ') +
              '. Your current draft is unchanged. ' +
              notes.join(' '),
            true,
          )
        }
      } else if (paired) {
        const reference = sheets.find((s) => !s.draft)?.items
        if (
          !reference ||
          !draft ||
          sheets.some((s) => s.legacy) ||
          reference.length !== items.length
        )
          return message('Select one new owner sheet and one matching speaker draft.', true)
        const issues = []
        items.forEach(({ line, question, kind, answer, wav }, i) => {
          const key = reference[i]
          if (
            !wav ||
            !answer ||
            line !== key.line ||
            question !== key.question ||
            kind !== key.kind ||
            comparable(answer) !== comparable(key.answer)
          )
            issues.push(i + 1)
        })
        if (issues.length)
          return message(
            'Check with the speaker before importing. Review line ' +
              issues.join(', ') +
              '. Your current draft is unchanged.',
            true,
          )
      }
      if (files.some((file, i) => picker.files[i] !== file)) return
      if (
        (checkRecorder.busy ||
          cards().some(
            (c) =>
              checkRecorder.file(c) ||
              c.querySelector('.prompt').value ||
              c.querySelector('.promptLine').value ||
              c.querySelector('.answerKey').value,
          )) &&
        !confirm('Replace these draft questions and discard their unsaved recordings?')
      )
        return
      resetCards(items)
      message(
        report
          ? 'Fluent review matches all recordings and answers. Confirm the reviewer before saving.'
          : items.some((item) => item.fleurs)
            ? 'FLEURS preview. Select this draft and the completed listening review together to prepare for saving.'
            : paired
              ? 'All answers and scripts match. Listen to each recording and confirm fluent review.'
              : legacy
                ? 'Older format loaded. Check or enter each number or time before saving.'
                : draft
                  ? 'Draft restored. Verify each recording and answer before saving.'
                  : 'Questions loaded. Record each line or choose a WAV.',
      )
    } catch {
      message('Choose a valid question sheet or draft for the selected language.', true)
    } finally {
      if (picker.files[0] === files[0]) picker.value = ''
    }
  }
  function encodeWav(file, index) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result.split(',')[1])
      reader.onerror = () => reject(Error('Could not read question ' + (index + 1) + '.'))
      reader.readAsDataURL(file)
    })
  }
  async function readCheck(card, index, draft = false) {
    const file = checkRecorder.file(card)
    const question = card.querySelector('.prompt').value.trim()
    const kind = card.querySelector('.answerKind').value
    const key = card.querySelector('.answerKey'),
      answer = key.value.trim()
    if (!draft && (!file || file.size > 4000000 || !question || !key.validity.valid || !answer)) {
      card.open = true
      card.scrollIntoView({ block: 'center' })
      throw Error(
        'Complete question ' +
          (index + 1) +
          ' with a recording, a question and a valid number or time.',
      )
    }
    const check = { question, kind, answer, recording: file ? await encodeWav(file, index) : null }
    const source = sourcedFiles.get(file)
    if (source) {
      check.fleurs = source.fleurs
      if (question === englishQuestion(source.question)) check.question = source.question
      if (!draft) {
        if (
          !source.review ||
          kind !== 'number' ||
          source.review.question !== check.question ||
          comparable(source.review.answer) !== comparable(answer)
        )
          throw Error('Question ' + (index + 1) + ' needs a matching FLEURS listening review.')
        check.review = source.review
      }
    }
    if (draft) check.line = card.querySelector('.promptLine').value.trim()
    return check
  }
  function readAll(draft = false) {
    return Promise.all(cards().map((card, i) => readCheck(card, i, draft)))
  }
  $('#backupChecks').onclick = async () => {
    if (checkRecorder.busy) return
    const language = $('#releaseLang').value.slice(0, 2)
    const checks = await readAll(true)
    const backup = JSON.stringify({ format: draftFormat, language, checks })
    const link = node('a')
    link.href = URL.createObjectURL(new Blob([backup], { type: 'application/json' }))
    link.download = 'BhaavCheck-' + language + '-private-draft.json'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }

  return {
    hasDraftAudio,
    discardCheckDrafts,
    clearCurrent,
    takeDraft,
    setupChecks,
    editorChanged,
    readAll,
  }
})()
