'use strict'
let sceneSelection = location.pathname.startsWith('/scene/') ? location.pathname.split('/')[2] : ''
const scriptLines = () =>
  $('#scriptText')
    .value.split('\n')
    .map((s) => s.trim())
    .filter(Boolean)
function configureSounds() {
  const text = $('#scriptText')
  $('#soundTools').replaceChildren(
    node('small', 'Insert sound'),
    ...(data.sounds || []).map((marker) =>
      button(
        marker,
        () => {
          text.setRangeText(marker, text.selectionStart, text.selectionStart, 'end')
          text.focus()
          syncScript()
        },
        'link',
      ),
    ),
  )
  syncScript(true)
}
function sceneLinePreview(text, style) {
  const prefix = style === 'neutral' ? '' : '<' + style + '>',
    close = '</' + style + '>'
  const plain = (data.sounds || []).reduce((s, m) => s.replaceAll(m, ' '), text)
  const [start, ...rest] = text.split(close)
  const boundary = /(?<=[.!?।॥…])(\s+)(?=\S)/gu
  const spoken = prefix ? plain.replace(close, '') : plain
  const tagged =
    prefix + start.replace(boundary, '$1' + prefix) + (rest.length ? close + rest.join(close) : '')
  const count = Array.from(tagged.normalize('NFC')).length
  let error = ''
  if (/[<>[\]]/.test(spoken))
    error = 'Check the sound spelling or closing tag. Opening styles are automatic.'
  else if (
    !/\p{L}/u.test(spoken) ||
    (rest.length && plain.split(close).some((s) => !/\p{L}/u.test(s)))
  )
    error = 'Include spoken words in each part of the line.'
  else if (count > 500 || [...spoken.trim().matchAll(boundary)].length > 1)
    error = 'Split into shorter lines of one or two sentences.'
  return { tagged, count, error }
}
let suggesting = false
function sceneReadiness() {
  const box = $('#scriptLines'),
    rows = Array.from(box.children)
  const count = scriptLines().length,
    takes = Number($('#sceneTakes').value)
  const language = data.languages[$('#sceneLang').value]
  const invalid = rows.findIndex((row) => row.querySelector('.invalid'))
  const missing = rows.findIndex((row) => !row.querySelector('input').value.trim())
  const problem = !count
    ? 'Enter your script. Editable lines will appear automatically.'
    : count > 50
      ? 'Split your scene into scripts of up to 50 lines.'
      : !language.voices.length
        ? 'No voice configured for ' +
          language.name +
          '. Add a verified voice or choose another language.'
        : invalid >= 0
          ? 'Line ' + (invalid + 1) + ' · ' + rows[invalid].querySelector('.invalid').textContent
          : missing >= 0
            ? 'Enter a speaker for line ' + (missing + 1) + '.'
            : !data.tts
              ? 'Live speech generation is disabled in Studio.'
              : suggesting
                ? 'Waiting for speaker and emotion suggestions…'
                : busy
                  ? 'Wait for the current generation to finish.'
                  : ''
  $('#manual').disabled = !rows.length
  const canSuggest = data.preparation_tools?.includes('CHAT')
  $('#suggest').disabled = !canSuggest || suggesting || busy || !count || count > 50
  $('#suggest').textContent = canSuggest
    ? 'Suggest speakers & emotions · 105B'
    : 'Speaker suggestions are off in Studio settings'
  $('#sceneCreate').disabled = !!problem
  const name = $('#sceneName')
  name.setCustomValidity(name.value.trim() ? '' : 'Enter a title for this scene.')
  const status = $('#sceneStatus')
  status.textContent =
    problem ||
    (!name.value.trim() ? 'Add a title before generating. ' : '') +
      quantity(count, 'line') +
      ' × ' +
      quantity(takes, 'take') +
      ' · ' +
      quantity(count * takes, 'synthesis call') +
      '. You’ll confirm before spending credits.'
  status.classList.toggle('invalid', !!problem && !!count && !busy && !suggesting)
}
function makeLine() {
  const { voices, suggestions = {} } = data.languages[$('#sceneLang').value]
  const el = node('div', '', 'stack'),
    tools = node('div', '', 'fields')
  const speaker = node('input'),
    mood = node('select'),
    voice = node('select')
  speaker.value = 'Narrator'
  speaker.maxLength = 50
  speaker.ariaLabel = 'Speaker'
  mood.ariaLabel = 'Emotion'
  voice.ariaLabel = 'Voice'
  mood.replaceChildren(...(data.scene_styles || emotions).map((x) => new Option(title(x), x)))
  mood.value = 'neutral'
  voice.replaceChildren(...voiceOptions(voices))
  for (const [name, input] of [
    ['Speaker', speaker],
    ['Emotion', mood],
    ['Voice', voice],
  ]) {
    const label = node('label', name)
    label.append(input)
    tools.append(label)
  }
  const wording = node('strong'),
    tagged = node('code'),
    hint = node('small')
  const apply = button(
    'Use suggested voice',
    () => {
      voice.value = suggestions[mood.value][0]
    },
    'link',
  )
  function update() {
    const suggestion = suggestions[mood.value]?.[0],
      text = wording.textContent
    apply.hidden = !suggestion
    if (suggestion) apply.textContent = 'Try ' + voiceName(suggestion)
    const { tagged: request, count, error } = sceneLinePreview(text, mood.value)
    tagged.textContent = request
    hint.classList.toggle('invalid', !!error)
    hint.textContent =
      error ||
      count +
        ' / 500 characters' +
        (/\p{Nd}/u.test(text) ? ' · Consider spelling out numbers.' : '')
  }
  el.setLine = (text, settings) => {
    wording.textContent = text
    if (settings) {
      speaker.value = settings.speaker
      mood.value = settings.emotion
      if (voices.includes(settings.voice)) voice.value = settings.voice
    }
    update()
  }
  el.readLine = () => ({
    text: wording.textContent,
    speaker: speaker.value.trim(),
    emotion: mood.value,
    voice: voice.value,
  })
  speaker.oninput = sceneReadiness
  mood.onchange = () => {
    update()
    sceneReadiness()
  }
  el.append(wording, tools, apply, tagged, hint)
  return el
}
function syncScript(reloadVoices = false) {
  const box = $('#scriptLines'),
    texts = scriptLines().slice(0, 50),
    rows = Array.from(box.children)
  // Keep the existing controls while typing or inserting sounds. Slide unchanged
  // trailing lines along when a line is added or deleted in the middle.
  let start = 0,
    end = 0
  while (
    start < Math.min(rows.length, texts.length) &&
    rows[start].readLine().text === texts[start]
  )
    start++
  while (
    end < Math.min(rows.length, texts.length) - start &&
    rows.at(-1 - end).readLine().text === texts.at(-1 - end)
  )
    end++
  const next = texts.map((text, i) => {
    const previous =
      i >= texts.length - end
        ? rows[i + rows.length - texts.length]
        : i < rows.length - end
          ? rows[i]
          : null
    if (reloadVoices || !previous) {
      const row = makeLine()
      row.setLine(text, previous?.readLine())
      return row
    }
    if (i >= start && i < texts.length - end) previous.setLine(text)
    return previous
  })
  if (reloadVoices || rows.length !== next.length) box.replaceChildren(...next)
  $('#suggestStatus').textContent = ''
  sceneReadiness()
}
$('#scriptText').oninput = () => syncScript()
$('#sceneLang').onchange = () => syncScript(true)
$('#sceneName').oninput = $('#sceneTakes').onchange = sceneReadiness
$('#manual').onclick = () => $('#scriptLines input')?.focus()
$('#suggest').onclick = async () => {
  const script = $('#scriptText').value,
    lang = $('#sceneLang').value,
    box = $('#scriptLines')
  if (
    !script.trim() ||
    suggesting ||
    !(await confirmCost(
      'Suggest speakers and emotions?',
      'Up to 2 chat calls including one retry. No synthesis.',
      'Use credits',
    ))
  )
    return
  const rows = Array.from(box.children),
    before = rows.map((row) => row.readLine())
  const status = $('#suggestStatus')
  status.textContent = 'Asking 105B for suggestions…'
  suggesting = true
  sceneReadiness()
  try {
    const lines = await api('suggest', { script, confirm_calls: 2 })
    if (
      script !== $('#scriptText').value ||
      lang !== $('#sceneLang').value ||
      rows.some(
        (row, i) =>
          row !== box.children[i] || JSON.stringify(before[i]) !== JSON.stringify(row.readLine()),
      )
    ) {
      status.textContent = 'Your edits were kept. Suggestions for the earlier draft were skipped.'
      return
    }
    if (lines.length !== rows.length || lines.some((line, i) => line.text !== before[i].text))
      throw Error('Suggestions did not match the script.')
    rows.forEach((row, i) => row.setLine(before[i].text, { ...lines[i], voice: before[i].voice }))
    status.textContent =
      '105B suggestions applied. Check each speaker, emotion and voice before generating.'
  } catch (err) {
    status.textContent =
      err.message + ' Your lines are ready to edit manually without another chat call.'
  } finally {
    suggesting = false
    sceneReadiness()
  }
}
$('#sceneCreate').onclick = async () => {
  sceneReadiness()
  if ($('#sceneCreate').disabled || !$('#sceneName').reportValidity()) return
  const lines = Array.from($('#scriptLines').children, (row) => row.readLine())
  const takes = Number($('#sceneTakes').value),
    confirm_calls = takes * lines.length
  const payload = {
    title: $('#sceneName').value.trim(),
    script: $('#scriptText').value,
    language: $('#sceneLang').value,
    takes,
    lines,
    confirm_calls,
  }
  if (
    !(await confirmCost(
      'Generate a scene?',
      lines.length +
        ' lines × ' +
        takes +
        ' takes = ' +
        confirm_calls +
        ' synthesis calls. Zero transcription calls.',
      'Use credits',
    ))
  )
    return
  setBusy(true)
  try {
    const scene = await api('scenes', payload)
    sceneSelection = scene.id
    clips.unshift(...scene.clips)
    $('#scriptBox').open = false
    // The API returns takes in script order. Keep one progress count and stop
    // the entire scene if a call fails before spending any more credits.
    await generate(scene.clips, false)
    if (scene.clips.every((clip) => clip.status === 'ready')) show('scenes')
  } finally {
    setBusy(false)
  }
}
async function loadScenes() {
  const list = await api('scenes')
  if (tab !== 'scenes') return
  $('#sceneList').disabled = !list.length
  $('#sceneList').replaceChildren(
    ...(list.length
      ? list.map((x) => new Option(x.title + ' · ' + x.language, x.id))
      : [new Option('No saved scenes yet', '')]),
  )
  if (list.some((x) => x.id === sceneSelection)) $('#sceneList').value = sceneSelection
  if (!list.length) $('#scriptBox').open = true
  await sceneView()
}
async function sceneView() {
  stopPlayback()
  const sid = (sceneSelection = $('#sceneList').value),
    box = $('#sceneLines')
  box.replaceChildren()
  if (!sid) return
  const r = await api('scenes/' + sid)
  if (sid !== sceneSelection) return
  for (const line of r.lines) {
    const p = node('div', '', 'panel stack'),
      first = line.rows[0]
    const choose = node('select')
    choose.ariaLabel = 'Take for line ' + first.line_order
    const manual = !emotions.includes(first.intended_emotion) || /[<[]/.test(first.sentence)
    choose.add(new Option(manual ? 'Choose a take to stitch' : 'Automatic selection', ''))
    p.append(
      node('b', first.line_order + ' · ' + first.speaker + ' · ' + title(first.intended_emotion)),
      node('h3', first.sentence),
    )
    for (const take of line.rows) {
      const name = 'Take ' + take.take_no + (line.winner === take.id ? ' · Selected' : '')
      p.append(
        node(
          'p',
          manual
            ? name + ' · Manual selection'
            : name +
                ' · ' +
                (take.recognition == null ? '—' : take.recognition + '%') +
                ' · ' +
                take.listeners +
                ' listeners · ' +
                take.votes +
                ' votes · ' +
                take.caution,
        ),
      )
      const c = clips.find((x) => x.id === take.id)
      if (c && take.status === 'ready' && take.active) {
        p.append(player(c), trace(c))
        choose.add(new Option('Override · Take ' + take.take_no, take.id))
      }
    }
    choose.value = first.override_clip || ''
    choose.onchange = async () => {
      await api('scenes/' + sid + '/' + first.line_order + '/override?clip=' + choose.value, {})
      await sceneView()
    }
    p.append(choose)
    box.append(p)
  }
  const stitch = button(
    'Stitch best takes',
    async () => {
      stitch.disabled = true
      try {
        await api('scenes/' + sid + '/stitch', {})
        await sceneView()
      } finally {
        stitch.disabled = false
      }
    },
    'primary',
  )
  stitch.disabled = !data.remote || !r.lines.length || r.lines.some((x) => !x.winner)
  if (stitch.disabled)
    box.append(
      node(
        'p',
        'Needs private Supabase storage and a winner per line. Each non-neutral winner needs five eligible votes or a manual selection. Plain neutral defaults to take 1. Expressive lines always need a manual pick.',
      ),
    )
  box.append(stitch)
  if (r.current) {
    const player = node('audio'),
      a = node('a', 'Download scene ↓')
    player.onplay = () => stopPlayback(player)
    player.src = a.href = '/api/admin/scenes/' + sid + '/audio'
    player.controls = true
    a.download = 'scene.wav'
    const out = node('div', '', 'panel stack')
    out.append(player, a)
    box.append(out)
  }
}
$('#sceneList').onchange = sceneView
