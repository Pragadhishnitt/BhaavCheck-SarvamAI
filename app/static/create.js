'use strict'

// Experiment setup, cost preview and sequential generation for studies and scenes.
$('#emotions').append(...emotions.map((e) => choice(e, e === 'happy')))
$('#sample').onclick = () => {
  $('#sentence').value = 'இது ஒரு சோதனை.'
  preview()
}
$('#all').onclick = () => {
  const all = checked($('#emotions')).length === emotions.length
  $('#emotions')
    .querySelectorAll('input')
    .forEach((i) => (i.checked = !all))
  preview()
}
function voiceOptions(names) {
  return names.map((v) => new Option(voiceName(v), v))
}
function configureVoices(lang) {
  const { voices, suggestions = {} } = data.languages[lang],
    plan = $('#voicePlan')
  for (const option of plan.options)
    option.disabled = option.value !== 'single' && voices.length < 2
  plan.value = voices.length >= 2 && lang !== 'ta-IN' ? 'pair' : 'single'
  $('#placement').value = lang === 'ta-IN' ? 'passage' : 'sentence'
  $('#secondVoice').replaceChildren(...voiceOptions(voices))
  $('#secondVoice').selectedIndex = 1
  $('#voicePairs').replaceChildren()
  for (const label of emotions) {
    const row = node('div', '', 'pairRow')
    row.dataset.mood = label
    row.append(node('b', title(label)))
    const grid = node('div', '', 'voiceGrid')
    const picks = suggestions[label] || voices.slice(0, 2)
    for (const [i, voice] of picks.entries()) {
      const input = node('select')
      input.ariaLabel = title(label) + ' voice ' + (i ? 'B' : 'A')
      input.replaceChildren(...voiceOptions(voices))
      input.value = voice
      grid.append(input)
    }
    row.append(grid)
    $('#voicePairs').append(row)
  }
}
function planSummary(params) {
  if (!params.pairs) return voiceName(params.voice) + ' · ' + params.emotions.map(title).join(', ')
  const [a, b] = Object.values(params.pairs)[0]
  if (Object.values(params.pairs).every((pair) => pair[0] === a && pair[1] === b)) {
    return (
      voiceName(a) + ' + ' + voiceName(b) + '\n' + Object.keys(params.pairs).map(title).join(', ')
    )
  }
  return Object.entries(params.pairs)
    .map(([e, pair]) => title(e) + ' · ' + pair.map(voiceName).join(' + '))
    .join('\n')
}
function preview() {
  const list = checked($('#emotions')),
    takes = Number($('#takes').value)
  const plan = $('#voicePlan').value,
    single = plan === 'single',
    mix = plan === 'mix'
  const total = list.length * takes * (single ? 1 : 2),
    pairs = {}
  const voice = $('#voice').value,
    language = $('#language').value
  $('#sharedVoices').hidden = mix
  $('#secondLabel').hidden = single
  $('#firstLabel').textContent = single ? 'Voice' : 'Voice A'
  $('#voicePairs').hidden = !mix
  for (const row of $('#voicePairs').children) {
    const label = row.dataset.mood
    row.hidden = !list.includes(label)
    if (!row.hidden && !single)
      pairs[label] = mix
        ? Array.from(row.querySelectorAll('select'), (s) => s.value)
        : [voice, $('#secondVoice').value]
  }
  const invalidPair = Object.values(pairs).some(([a, b]) => !a || !b || a === b)
  $('#voiceHint').textContent = !voice
    ? 'Add a verified voice for this language in the private catalogue.'
    : invalidPair
      ? 'Choose two different voices for each emotion.'
      : mix
        ? 'Suggested by style. Compare voices within each emotion. Switching speakers can affect comparisons across emotions.'
        : single
          ? 'Use a single voice for a quick audition.'
          : 'Both voices receive the same text, emotions and take count. Try one take first to check pronunciation.'
  const sentence = $('#sentence').value.trim().normalize('NFC')
  const per_sentence = $('#placement').value === 'sentence'
  const boundary = /(?<=[.!?।॥…])(\s+)(?=\S)/gu
  const long = per_sentence && [...sentence.matchAll(boundary)].length > 1
  let size = Array.from(sentence).length
  $('#taggedLines').replaceChildren()
  for (const e of sentence ? list : []) {
    const tag = e === 'neutral' ? '' : '<' + e + '>'
    const text = tag + (per_sentence ? sentence.replace(boundary, '$1' + tag) : sentence)
    size = Math.max(size, Array.from(text).length)
    $('#taggedLines').append(node('b', title(e)), node('code', text))
  }
  const problem =
    size > 500
      ? 'Shorten the line to fit the tags.'
      : long
        ? 'Use up to two sentences, or select the passage study in Study controls.'
        : /[<>[\]\r\n]/.test(sentence)
          ? 'Write one plain line. Use Scenes for sounds and closing tags.'
          : ''
  $('#sentence').setCustomValidity(problem)
  $('#prism').disabled =
    !data.preparation_tools?.includes('PRISM') || !sentence || !!problem || checkingWording
  $('#wordingTip').textContent =
    problem ||
    (/\p{Nd}/u.test(sentence)
      ? 'Write numbers in words to guide pronunciation. '
      : per_sentence
        ? 'Tag each sentence. '
        : 'One opening tag for the whole passage. ') + 'Neutral stays untagged.'
  $('#length').textContent = size + ' / 500 incl. tags'
  $('#total').textContent = quantity(total, 'take')
  $('#cost').textContent =
    quantity(single ? 1 : 2, 'voice') +
    ' × ' +
    quantity(list.length, 'emotion') +
    ' × ' +
    quantity(takes, 'take') +
    '\n' +
    quantity(total, 'synthesis call') +
    ' · ' +
    quantity(data.stt && $('#stt').checked ? total : 0, 'transcription call')
  const blocked = creationQueue.blocker()
  $('#explain').textContent =
    blocked ||
    (!data.tts
      ? 'Generation is disabled. Check the live speech settings on the server.'
      : !voice
        ? 'A configured voice is required for this language.'
        : invalidPair
          ? 'Choose two different voices.'
          : !total
            ? 'Select at least one emotion.'
            : problem || 'Uses Sarvam credits. You’ll confirm the exact batch before generation.')
  const invalid = busy || !total || !voice || invalidPair || !!problem || !sentence
  $('#savePlan').disabled = !!invalid
  $('#run').disabled = !!invalid || !data.tts || !!blocked
  $('#all').textContent = list.length === emotions.length ? 'Clear all' : 'Select all'
  return {
    sentence,
    draft_id: creationQueue.selected?.id || draftId,
    draft_revision: creationQueue.selected?.revision || draftRevision,
    pair_group: $('#pair').value,
    language,
    per_sentence,
    takes,
    live: true,
    confirm_calls: total,
    ...(single ? { voice, emotions: list } : { pairs }),
  }
}
$('#setup').oninput = preview
function setBusy(value) {
  busy = value
  $('#setup').inert = value
  sceneReadiness()
  $('#refresh').disabled = value
  $('#logout').disabled = value
  $('#progress').hidden = !value
  preview()
}
async function generate(rows, stt) {
  setBusy(true)
  resetFilters()
  selected = rows[0].experiment_id
  try {
    for (const [i, c] of rows.entries()) {
      if (i && selected === rows[i - 1].experiment_id) selected = c.experiment_id
      $('#progress').textContent =
        voiceName(c.voice) +
        ' · Generating ' +
        (i + 1) +
        ' of ' +
        rows.length +
        ' · ' +
        title(c.intended_emotion) +
        ' · Take ' +
        c.take_no +
        '. Keep this page open.'
      const prior = c.status
      c.status = 'generating'
      if (i === 0) show('library')
      else if (tab === 'library' && selected === c.experiment_id) render(true)
      const path = 'clips/' + c.id + '/'
      let result
      try {
        result = await api(path + 'generate?paid=true', {})
      } catch (err) {
        c.status = prior
        throw err
      }
      Object.assign(c, result, { status: result.error ? 'failed' : 'ready' })
      if (result.error) {
        message(result.error + ' Batch paused. Review before retrying.', true)
        return
      }
      counts()
      if (stt && c.duration <= 30) {
        $('#progress').textContent = 'Transcribing take ' + (i + 1) + ' of ' + rows.length + '…'
        const trans = await api(path + 'transcribe?paid=true', {})
        if (trans.error) c.stt_error = trans.error
        else Object.assign(c, trans)
      }
    }
    message('Saved ' + rows.length + (rows.length === 1 ? ' take.' : ' takes.'))
  } catch (err) {
    message(
      (err.message || 'Batch interrupted.') +
        ' Refresh the library before retrying any paid request.',
      true,
    )
  } finally {
    setBusy(false)
    counts()
    if (tab === 'library') render(true)
  }
}
$('#setup').onsubmit = async (e) => {
  e.preventDefault()
  if (busy || !data.tts) return
  const params = preview(),
    stt = data.stt && $('#stt').checked
  if ($('#run').disabled) return
  if (
    !(await confirmCost(
      'Generate ' +
        params.confirm_calls +
        ' paid take' +
        (params.confirm_calls === 1 ? '' : 's') +
        '?',
      params.sentence +
        '\n\n' +
        planSummary(params) +
        '\n' +
        $('#cost').textContent +
        '\n\nAudio will be saved ' +
        (data.remote ? 'in private Supabase.' : 'on this computer.'),
      'Use credits & generate',
    ))
  )
    return
  setBusy(true)
  $('#progress').textContent = 'Preparing your batch…'
  try {
    const batch = await api(params.pairs ? 'comparisons' : 'experiments', params)
    clips.unshift(...batch.clips)
    creationQueue.created(params)
    counts()
    await generate(batch.clips, stt)
  } finally {
    setBusy(false)
  }
}
