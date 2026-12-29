'use strict'
let reportSeq = 0,
  activeView = 'Overview',
  reportData,
  focusTarget = 'sad',
  rawNumbers = false
const chartNames = [...emotions, 'unsure']
const ink = '#20223b',
  sea = '#14765f',
  rust = '#c4481d',
  stone = '#aaa6ba'
const labelOf = (k) => (k === 'unsure' ? 'Can’t tell' : title(k))
const langName = (k) => data.languages[k + '-IN']?.name || k
const rate = (n, d) => (d ? ((100 * n) / d).toFixed(1) + '%' : '—')
function pauseResults() {
  reportSeq++
  document.querySelectorAll('#report audio,#inspectEvidence audio').forEach((a) => a.pause())
  $('#inspectEvidence').close()
}
$('#closeInspect').onclick = () => $('#inspectEvidence').close()
$('#inspectEvidence').onclose = () =>
  document.querySelectorAll('#inspectEvidence audio').forEach((a) => a.pause())
function saveFile(name, blob) {
  const link = node('a')
  link.download = name
  link.href = URL.createObjectURL(blob)
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}
function card(heading, description, cls = 'panel') {
  const el = node('div', '', cls)
  if (heading) el.append(node('h2', heading))
  if (description) el.append(node('p', description, 'sub'))
  return el
}
function rowBar(key, pieces, denom, description, action) {
  const b = button('', action, 'rline'),
    line = node('span', '', 'trackBar')
  b.disabled = !action
  for (const [n, color] of pieces) {
    const segment = node('i')
    segment.style.width = denom ? (100 * n) / denom + '%' : '0%'
    segment.style.background = color
    line.append(segment)
  }
  b.append(node('span', key), line, node('small', description))
  return b
}
function scoreCards(rows) {
  const el = node('div', '', 'measurements')
  for (const [label, n] of rows) {
    const item = node('div')
    item.append(node('small', label), node('b', String(n)))
    el.append(item)
  }
  return el
}
function openRecording(cid) {
  const c = clips.find((x) => x.id === cid)
  if (!c) return message('Recording unavailable in this library.', true)
  pauseResults()
  resetFilters()
  selected = c.experiment_id
  emotion = c.intended_emotion
  show('library')
  const track = [...document.querySelectorAll('#experiment [data-clip]')].find(
    (t) => t.dataset.clip === cid,
  )
  if (track) {
    track.scrollIntoView({ block: 'center' })
    track.tabIndex = -1
    track.focus({ preventScroll: true })
  }
}
function sampleSize(r) {
  return quantity(r.votes, 'vote') + ' from ' + quantity(r.sessions, 'session')
}
const minLabel = (scope) =>
  (scope.min_votes ?? 10) + ' votes from ' + (scope.min_sessions ?? 5) + ' sessions'
const validSample = (v, n) =>
  Number.isInteger(v) && Number.isInteger(n) && v >= 3 && v <= 10000 && n >= 2 && n <= v
let sample = { min_votes: 3, min_sessions: 2 }
try {
  const stored = JSON.parse(localStorage.getItem('bc.evidenceMinimum'))
  if (validSample(stored?.min_votes, stored?.min_sessions))
    sample = { min_votes: stored.min_votes, min_sessions: stored.min_sessions }
} catch {}
function fillSample(v, n) {
  $('#minVotes').value = v
  $('#minSessions').value = n
  $('#minSessions').setCustomValidity('')
}
fillSample(sample.min_votes, sample.min_sessions)
$('#sampleLabel').textContent = minLabel(sample)
$('#sampleDemo').onclick = () => fillSample(3, 2)
$('#sampleStandard').onclick = () => fillSample(10, 5)
$('#sampleForm').oninput = () => $('#minSessions').setCustomValidity('')
$('#sampleForm').onsubmit = (e) => {
  e.preventDefault()
  const v = $('#minVotes').valueAsNumber,
    n = $('#minSessions').valueAsNumber
  if (!validSample(v, n)) {
    $('#minSessions').setCustomValidity('The session minimum cannot exceed the vote minimum.')
    $('#minSessions').reportValidity()
    return
  }
  if (
    $('.noteArea textarea')?.value.trim() &&
    !confirm('Changing settings clears the draft note. Continue?')
  )
    return
  sample = { min_votes: v, min_sessions: n }
  try {
    localStorage.setItem('bc.evidenceMinimum', JSON.stringify(sample))
  } catch {}
  $('#sampleLabel').textContent = minLabel(sample)
  $('#sampleSettings').open = false
  findings(true)
}
function shortfall(r, scope = reportData.workbench.scope) {
  const votes = scope.min_votes ?? 10,
    sessions = scope.min_sessions ?? 5
  const needs = []
  if (r.votes < votes) needs.push(quantity(votes - r.votes, 'more vote'))
  if (r.sessions < sessions) needs.push(quantity(sessions - r.sessions, 'more session'))
  return needs.length ? 'Needs ' + needs.join(' and ') : 'Meets sample minimum'
}
function examineClip(clip, blind = false, scope = reportData.workbench.scope) {
  const wrap = node('details', '', 'clipEvidence')
  const audio = node('audio')
  audio.controls = true
  audio.preload = 'none'
  audio.onplay = () => stopPlayback(audio)
  const body = node('div')
  wrap.append(
    node(
      'summary',
      blind
        ? 'Listen to recording'
        : 'Text ' + clip.wording + ' · Take ' + clip.take_no + ' · ' + sampleSize(clip),
    ),
    audio,
    body,
  )
  wrap.ontoggle = () => {
    if (!wrap.open) {
      audio.pause()
      return
    }
    if (!audio.getAttribute('src'))
      audio.src = '/api/admin/clips/' + encodeURIComponent(clip.group) + '/audio'
  }
  const describe = () => {
    const counts = node('div', '', 'heardCounts')
    for (const k of chartNames) {
      const count = clip.heard[k]
      const cell = node(
        'span',
        '',
        !count
          ? 'zero'
          : k === clip.intended_emotion
            ? 'match'
            : k === 'unsure'
              ? 'uncertain'
              : 'other',
      )
      cell.append(node('small', labelOf(k)), node('strong', String(count)))
      counts.append(cell)
    }
    const facts = node('dl', '', 'takeFacts')
    for (const [name, value] of [
      ['Voice', voiceName(clip.voice)],
      ['Length', clip.duration.toFixed(1) + ' s'],
      ['Emotion tag', clip.per_sentence ? 'Per sentence' : 'Whole passage'],
      [
        'Playback',
        clip.protocols.map((x) => (x === '2' ? 'Early answers' : 'Full playback')).join(', '),
      ],
      [
        'Review',
        clip.bulk
          ? 'Bulk approved · individual check unverified'
          : clip.reviewed
            ? 'Owner reviewed'
            : 'Review pending',
      ],
    ])
      facts.append(node('dt', name), node('dd', value))
    const trace = node('dd')
    trace.append(node('code', clip.request_id || 'Trace unavailable'))
    if (clip.request_id)
      trace.append(
        button(
          'Copy',
          async (e) => {
            const btn = e.currentTarget
            try {
              await navigator.clipboard.writeText(clip.request_id)
              btn.textContent = 'Copied'
            } catch {
              btn.textContent = 'Select the ID to copy'
            }
          },
          'link',
        ),
      )
    facts.append(node('dt', 'Request ID'), trace)
    body.replaceChildren(
      node(
        'small',
        langName(clip.study_language) + ' · Text ' + clip.wording + ' · Take ' + clip.take_no,
        'kicker',
      ),
      node('p', clip.sentence, 'takeSentence'),
      node(
        'b',
        labelOf(clip.intended_emotion) +
          ' requested · ' +
          clip.correct +
          ' of ' +
          clip.votes +
          ' recognized',
      ),
      node('p', sampleSize(clip)),
      counts,
      node(
        'small',
        clip.supported
          ? 'Meets the minimum of ' + minLabel(scope)
          : shortfall(clip, scope) +
              ' to reach ' +
              minLabel(scope) +
              '. Treat this take as preliminary.',
        clip.supported ? 'sampleOk' : 'sampleLow',
      ),
      facts,
      button('Open in Library →', () => openRecording(clip.group), 'link'),
    )
  }
  if (blind) body.append(button('Reveal details', describe, 'link'))
  else
    wrap.addEventListener('toggle', () => {
      if (wrap.open && !body.childElementCount) describe()
    })
  return wrap
}
// The fragment carries only public selections. Owner counts are fetched again.
function resumeGuestResearch() {
  const prefix = '#from-explore?'
  if (!location.hash.startsWith(prefix)) return
  const params = new URLSearchParams(location.hash.slice(prefix.length))
  history.replaceState(null, '', '/results')
  const language = params.get('language'),
    target = params.get('target'),
    compare = params.get('compare') || '',
    mode = params.get('mode')
  if (
    !Object.hasOwn(data.languages, language + '-IN') ||
    !emotions.includes(target) ||
    (compare && (!emotions.includes(compare) || compare === target)) ||
    !['quick', 'deep'].includes(mode)
  )
    return
  $('#studyLanguage').value = language
  for (const selector of ['#audience', '#protocol', '#cohort']) $(selector).value = 'all'
  focusTarget = target
  activeView = 'Research Agent'
  window.initialInvestigation = {
    tool: compare ? 'get_confusion_matrix' : 'get_emotion_breakdown',
    compare,
    mode: mode === 'deep' ? 'agent' : 'quick',
  }
}
function investigate(target, tool = 'get_emotion_breakdown', heard = '') {
  focusTarget = target
  $('#inspectEvidence').close()
  window.initialInvestigation = { tool, heard }
  showReport('Research Agent')
}
function inspectCell(w, row, heard) {
  const dialog = $('#inspectEvidence'),
    body = dialog.querySelector('div')
  const recordings = Object.values(w.details).filter(
    (c) => c.intended_emotion === row.group && (!heard || c.heard[heard]),
  )
  body.replaceChildren(
    node('small', 'OWNER EVIDENCE · ' + row.ref, 'kicker'),
    node(
      'h2',
      labelOf(row.group) +
        (heard ? ' → ' + labelOf(heard) : '') +
        ' · ' +
        (heard ? row.heard[heard] + ' of ' : '') +
        row.votes +
        ' votes',
    ),
    node(
      'p',
      row.sessions +
        ' sessions for this target · ' +
        recordings.length +
        ' contributing takes. ' +
        (row.supported ? '' : shortfall(row) + '.'),
    ),
    button(
      'Investigate this pattern →',
      () => investigate(row.group, 'get_emotion_breakdown', heard),
      'primary',
    ),
  )
  for (const c of recordings) body.append(examineClip(c))
  dialog.showModal()
}
function recognition(w) {
  const panel = card(
    'How often was the emotion heard?',
    'Recognition includes every eligible answer in the denominator.',
  )
  const legend = node('div', '', 'legend')
  for (const [name, color] of [
    ['Recognized', sea],
    ['Confused', rust],
    ['Can’t tell', stone],
  ]) {
    const tag = node('span', name),
      dot = node('i')
    dot.style.background = color
    tag.prepend(dot)
    legend.append(tag)
  }
  panel.append(legend)
  for (const r of w.matrix) {
    const b = rowBar(
      labelOf(r.group),
      [
        [r.correct, sea],
        [r.confused, rust],
        [r.unsure, stone],
      ],
      r.votes,
      r.votes
        ? rate(r.correct, r.votes) +
            ' · ' +
            quantity(r.votes, 'vote') +
            (r.supported ? '' : ' · preliminary')
        : 'No votes',
      () => inspectCell(w, r),
    )
    b.title = r.correct + ' recognized · ' + r.confused + ' confused · ' + r.unsure + ' uncertain'
    panel.append(b)
  }
  panel.append(
    node(
      'small',
      'Preliminary rows fall below ' + minLabel(w.scope) + '. Select a row to inspect recordings.',
    ),
  )
  return panel
}
function chartPanel(heading, svg, rows, keys, w) {
  const wrap = card(),
    top = node('div', '', 'chartTitle'),
    actions = node('div', '', 'tools')
  const canvas = node('div', '', 'chartBox'),
    tabular = node('div')
  canvas.append(svg)
  tabular.hidden = true
  const selected = (id) => $(id).selectedOptions[0].textContent
  const context = [
    selected('#studyLanguage'),
    selected('#audience'),
    w.total.votes + ' votes',
  ].join(' · ')
  const filters = [selected('#protocol'), selected('#cohort')].join(' · ')
  const source = node('div', '', 'chartSource'),
    details = node('details')
  details.append(
    node('summary', 'Source details'),
    node('div', filters),
    node('code', 'Snapshot ' + w.snapshot),
  )
  source.append(node('span', context), details)
  table(tabular, 'Data', rows, keys)
  const toggle = button(
    'Table',
    () => {
      canvas.hidden = !canvas.hidden
      tabular.hidden = !canvas.hidden
      toggle.textContent = canvas.hidden ? 'Chart' : 'Table'
    },
    'link',
  )
  const exportSvg = async (ext) => {
    const image = await emotionCharts.exportImage(
      svg,
      ext,
      context,
      'BhaavCheck · ' + filters + ' · Snapshot ' + w.snapshot,
    )
    saveFile(heading + '.' + ext, image)
  }
  actions.append(
    toggle,
    ...['svg', 'png'].map((x) => button(x.toUpperCase() + ' ↓', () => exportSvg(x), 'link')),
  )
  top.append(node('h2', heading), actions)
  wrap.append(top, canvas, tabular, source)
  return wrap
}
function matrixChart(w, flow = false) {
  const svg = emotionCharts.draw(w.matrix, chartNames, {
    flow,
    showRates: !rawNumbers,
    onInspect: (row, key) => inspectCell(w, row, key),
  })
  const panel = chartPanel(
    flow ? 'Where judgments flow' : 'Requested ↓   Heard →',
    svg,
    w.matrix.map((r) => ({ target: r.group, votes: r.votes, ...r.heard })),
    ['target', 'votes', ...chartNames],
    w,
  )
  if (!flow)
    panel.append(
      button(
        rawNumbers ? 'Show percentages' : 'Show counts',
        () => {
          rawNumbers = !rawNumbers
          showReport(activeView)
        },
        'link',
      ),
    )
  panel.append(
    node(
      'p',
      'Teal = recognized · Orange = another emotion · Slate = uncertain. Select a mark to inspect evidence.',
      'sub',
    ),
  )
  return panel
}
function coverage(w) {
  const panel = card(
    'Research coverage',
    'Votes by language · Goal of ' + w.scope.min_votes + ' votes per take',
  )
  const max = Math.max(1, ...w.coverage.map((c) => c.votes))
  for (const c of w.coverage) {
    const btn = rowBar(
      langName(c.group),
      [[c.votes, ink]],
      max,
      c.votes ? c.votes + ' votes' : 'Awaiting votes',
      () => {
        $('#studyLanguage').value = c.group
        $('#cohort').value = 'all'
        findings()
      },
    )
    panel.append(
      btn,
      node(
        'small',
        (c.paused ? 'Paused · ' : '') +
          c.ready +
          ' of ' +
          c.selected +
          ' takes at ' +
          w.scope.min_votes +
          '+ · ' +
          c.gap +
          ' judgments needed in this slice',
      ),
    )
  }
  if (w.scope.language !== 'all' && w.scope.language !== 'self') {
    const deficits = w.coverage[0]?.deficits || []
    if (deficits.length) {
      const fold = node('details')
      fold.append(node('summary', 'Which recordings need votes? · ' + deficits.length))
      for (const d of deficits.slice().sort((x, y) => y.needed - x.needed)) {
        const c = clips.find((x) => x.id === d.clip)
        if (c)
          fold.append(
            button(
              title(c.intended_emotion) +
                ' · ' +
                c.sentence.slice(0, 32) +
                ' · Take ' +
                c.take_no +
                ' · ' +
                d.needed +
                ' needed ↗',
              () => openRecording(d.clip),
              'link',
            ),
          )
      }
      panel.append(fold)
    }
  }
  if (!w.coverage.length) panel.append(node('p', 'No registered selection in this scope.'))
  return panel
}
function timeline(w) {
  const panel = card('Study activity', 'Eligible votes by session completion date · India time')
  const peak = Math.max(...w.timeline.map((r) => r.votes), 1)
  for (const r of w.timeline)
    panel.append(rowBar(r.group, [[r.votes, rust]], peak, r.sessions + ' sessions · ' + r.votes))
  return panel
}
function overview(w) {
  const grid = node('div', '', 'rgrid'),
    t = w.total
  const leader = w.matrix
    .filter((r) => r.supported)
    .sort((a, b) => b.confused / b.votes - a.confused / a.votes)[0]
  const single = !['all', 'self'].includes(w.scope.language)
  const feature = card('', '', 'feature')
  feature.append(node('small', single ? 'RESEARCH NOTE' : 'START EXPLORING', 'kicker'))
  if (single && w.matrix.every((r) => r.supported) && leader?.confused) {
    const ties = w.matrix.filter((r) => r.confused * leader.votes === leader.confused * r.votes)
    feature.append(
      node(
        'h2',
        ties.map((r) => labelOf(r.group)).join(' & ') +
          (ties.length === 1 ? ' was' : ' were') +
          ' most often heard as another emotion.',
      ),
      node(
        'p',
        leader.confused +
          ' of ' +
          leader.votes +
          ' ' +
          leader.group +
          ' judgments · ' +
          leader.unsure +
          ' uncertain. This is an observation within this sample.',
      ),
      button('Investigate ' + leader.group + ' →', () => investigate(leader.group)),
    )
  } else {
    feature.append(
      node('h2', single ? 'We need more evidence.' : 'Which feelings come through?'),
      node(
        'p',
        single
          ? 'Aim for ' + minLabel(w.scope) + ' for each requested emotion.'
          : 'Select a language to investigate its most common confusions. Pooled results reflect the number of votes, not equal weights per language.',
      ),
      button('Explore emotions →', () => showReport('Emotions')),
    )
  }
  grid.append(feature, coverage(w), matrixChart(w), recognition(w))
  const map = card(
    'Coverage by requested emotion',
    'A check marks at least ' + minLabel(w.scope) + '. Numbers are votes.',
  )
  table(
    map,
    'Language coverage',
    w.coverage.map((c) =>
      Object.fromEntries([
        ['language', langName(c.group)],
        ...c.targets.map((t) => [t.group, t.votes + (t.supported ? ' ✓' : '')]),
      ]),
    ),
    ['language', ...emotions],
  )
  const low = node('div', '', 'rgrid')
  low.append(timeline(w), map)
  const languages = node('div', '', 'languageIndex')
  for (const flag of [true, false]) {
    const column = node('div')
    column.append(node('small', flag ? 'Listening checks' : 'Self-reported understanding'))
    for (const x of w.index.filter((x) => x.checked === flag)) {
      const b = button('', () => {
        $('#studyLanguage').value = x.language
        for (const selector of ['#audience', '#cohort', '#protocol']) $(selector).value = 'all'
        findings()
      })
      b.append(
        node('b', langName(x.language)),
        node('small', x.votes ? x.votes + ' votes' : x.published ? 'Awaiting votes' : 'No study'),
      )
      b.setAttribute('aria-pressed', w.scope.language === x.language)
      column.append(b)
    }
    languages.append(column)
  }
  const navigator = node('details', '', 'studyIndex')
  navigator.open = !single
  navigator.append(
    node(
      'summary',
      'All ' + w.index.length + ' languages · overall participation · choosing one clears filters',
    ),
    languages,
  )
  $('#report').append(
    navigator,
    scoreCards([
      ['Eligible votes', t.votes],
      ['Sessions', t.sessions],
      ['Recognition', rate(t.correct, t.votes)],
      ['Can’t tell', rate(t.unsure, t.votes)],
    ]),
    grid,
    low,
  )
}
function axis(items, current, action) {
  const box = node('div', '', 'axis')
  for (const key of items) {
    const btn = button(title(key), () => action(key))
    btn.setAttribute('aria-pressed', key === current)
    box.append(btn)
  }
  return box
}
const compareHelp = {
  check_take_consistency:
    'Same experiment, voice and text. Does the emotion come through consistently across separate recordings?',
  compare_voices: 'Same text and generation settings. Compare the voices within each matched set.',
  compare_voice_languages:
    'Group voices by their ID language tag, such as ta for Tamil. Voice identity and style can also differ.',
  compare_languages:
    'Linked translations of the same source. Choose an all-language view to compare. Voices may differ.',
  compare_wordings:
    'Each W code groups one exact text in one language. Other factors such as voice may vary.',
  analyze_text_cues:
    'Prism predicts emotion from the words alone. Compare this with how the recordings were heard.',
  analyze_naturalness:
    'Reported means the listener flagged robotic speech on that vote. The bar measures emotion recognition.',
  analyze_word_errors:
    'Reported means the listener flagged a word error. Unflagged means no error was reported on that vote.',
  analyze_duration:
    'Compare recognition for clips under 10 seconds and longer clips. Duration alone cannot explain a difference.',
  analyze_fading:
    'Needs matched 1, 2, 4 and 6 sentence clips, each at least 10 seconds with full playback. Fading requires a separate question about the ending.',
  compare_audiences:
    'Matched means the listener reported the study language as their first language.',
}
function groupLabel(tool, key) {
  if (tool === 'check_take_consistency') return 'Take ' + key
  if (tool === 'compare_languages' || tool === 'compare_voice_languages') return langName(key)
  if (tool === 'compare_wordings') return 'Text ' + key
  if (tool === 'analyze_fading') return quantity(Number(key), 'sentence')
  return key
}
function comparisons(w, view) {
  const tools = w.tools[focusTarget],
    box = $('#report')
  const guide = card(
    'How often did listeners hear ' + labelOf(focusTarget) + '?',
    'Each bar shows the share of votes matching the requested emotion. Select a row to inspect the evidence. One session can include several votes.',
  )
  if (view === 'Voices & Takes')
    guide.append(
      node(
        'p',
        'W11 means the 11th text in this filtered snapshot. Take 3 is the third recording for that experiment and emotion. Compare takes within the same set.',
      ),
    )
  guide.append(
    node(
      'p',
      'Each group needs at least ' +
        minLabel(w.scope) +
        '. Smaller samples are preliminary. Meeting the minimum does not establish a cause.',
      'sub',
    ),
    axis(emotions, focusTarget, (k) => {
      focusTarget = k
      showReport(view)
    }),
  )
  box.append(guide)
  const grid = node('div', '', 'rgrid')
  for (const name of view === 'Voices & Takes'
    ? [
        'check_take_consistency',
        'compare_voices',
        'compare_voice_languages',
        'compare_languages',
        'compare_wordings',
        'analyze_text_cues',
      ]
    : [
        'analyze_naturalness',
        'analyze_word_errors',
        'analyze_duration',
        'analyze_fading',
        'compare_audiences',
      ]) {
    const list = tools[name],
      panel = card(w.names[name], compareHelp[name])
    if (!list.length) panel.append(node('p', 'No matching groups for these filters.', 'sampleLow'))
    else if (list.length === 1)
      panel.append(
        node('p', 'Only one group has votes. A comparison needs at least two.', 'sampleLow'),
      )
    else if (list.some((r) => !r.supported))
      panel.append(
        node(
          'small',
          'Groups meeting the minimum · ' +
            list.filter((r) => r.supported).length +
            ' of ' +
            list.length,
          'sampleLow',
        ),
      )
    const renderRow = (r) => {
      const el = node('div', '', 'compareRow')
      const label = groupLabel(name, r.group)
      const b = rowBar(
        label,
        [[r.correct, r.supported ? sea : '#ab651f']],
        r.votes,
        rate(r.correct, r.votes),
        () => {
          const dialog = $('#inspectEvidence'),
            body = dialog.querySelector('div')
          body.replaceChildren(
            node('small', w.names[name] + ' · ' + labelOf(focusTarget) + ' requested', 'kicker'),
            node('h2', label + ' · ' + r.correct + ' of ' + r.votes + ' recognized'),
            node('p', sampleSize(r) + ' · ' + shortfall(r)),
            node(
              'p',
              'These takes show all their votes in the current filters. The selected group may include only some of those votes.',
            ),
            ...r.clips.map((cid) => examineClip(w.details[cid])),
            node('small', 'Snapshot ' + w.snapshot),
          )
          dialog.showModal()
        },
      )
      b.append(
        node(
          'small',
          r.correct +
            ' of ' +
            quantity(r.votes, 'vote') +
            ' recognized · ' +
            quantity(r.sessions, 'session'),
          'compareCounts',
        ),
      )
      if (!r.supported) b.append(node('small', shortfall(r), 'sampleLow'))
      el.append(b)
      return el
    }
    if (list.some((r) => r.block)) {
      for (const id of new Set(list.map((r) => r.block))) {
        const group = list.filter((r) => r.block === id),
          fold = node('details')
        const recordings = group.flatMap((r) => r.clips.map((cid) => w.details[cid]))
        const first = recordings[0]
        const text =
          name === 'compare_languages'
            ? 'Linked translations'
            : langName(first.study_language) + ' · Text ' + first.wording
        fold.append(
          node(
            'summary',
            'Set ' +
              id +
              ' · ' +
              text +
              ' · ' +
              quantity(recordings.length, 'take') +
              (group.every((r) => r.supported) ? '' : ' · Preliminary'),
          ),
          node('p', first.sentence),
          node(
            'small',
            name === 'check_take_consistency' ? voiceName(first.voice) : 'Compare within this set',
          ),
        )
        const blind = node('div')
        blind.append(
          button(
            'Blind compare',
            () => {
              const shuffled = recordings.slice()
              for (let i = shuffled.length - 1; i > 0; i--) {
                const j = Math.floor(Math.random() * (i + 1))
                ;[shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]]
              }
              blind.replaceChildren(...shuffled.map((r) => examineClip(r, true)))
            },
            'link',
          ),
        )
        fold.append(blind, ...group.map(renderRow))
        panel.append(fold)
      }
    } else for (const r of list) panel.append(renderRow(r))
    if (list.length)
      panel.append(button('Investigate →', () => investigate(focusTarget, name), 'link'))
    grid.append(panel)
  }
  box.append(grid)
}
function revealActiveView() {
  const list = $('#views')
  const pill = list.querySelector('[aria-pressed=true]')
  if (!pill || list.scrollWidth <= list.clientWidth) return
  const x = pill.offsetLeft - list.scrollLeft
  if (x < 0 || x + pill.offsetWidth > list.clientWidth) {
    list.scrollLeft = pill.offsetLeft - (list.clientWidth - pill.offsetWidth) / 2
  }
}
new ResizeObserver(revealActiveView).observe($('#views'))

function showReport(view) {
  pauseResults()
  const box = $('#report'),
    r = reportData,
    w = r.workbench
  activeView = view
  $('#views').replaceChildren(
    ...[
      'Overview',
      'Emotions',
      'Voices & Takes',
      'Quality',
      'Research Agent',
      'Findings',
      'Data & Exports',
    ].map((key) => {
      const btn = button(key, () => showReport(key))
      btn.setAttribute('aria-pressed', key === view)
      return btn
    }),
  )
  revealActiveView()
  const method =
    r.method === 'self_reported'
      ? 'Self-reported · no listening checks'
      : 'Two listening checks passed'
  box.replaceChildren(
    node(
      'span',
      method +
        '  /  ' +
        new Date(w.captured).toLocaleString() +
        '  /  ' +
        w.protocols
          .map((x) => (x.group === '2' ? 'Early answers' : 'Full playback') + ' ' + x.votes)
          .join(' · '),
      'stamp',
    ),
  )
  if (!w.total.votes) box.append(node('p', 'No eligible votes in this selection yet.'))
  else if (!w.total.supported)
    box.append(
      node(
        'p',
        'Preliminary sample · ' + shortfall(w.total) + ' to reach ' + minLabel(w.scope) + '.',
      ),
    )
  if (view === 'Overview') overview(w)
  if (view === 'Emotions') {
    const grid = node('div', '', 'rgrid')
    grid.append(matrixChart(w), recognition(w))
    box.append(grid, matrixChart(w, true))
    if (w.matrix.every((r) => r.supported)) researchBrief(box, r.brief)
  }
  if (view === 'Voices & Takes') {
    comparisons(w, view)
    const lookup = card('Inspect a recording')
    const input = node('input')
    input.type = 'search'
    input.placeholder = 'Search W code, text, voice or request ID'
    input.ariaLabel = input.placeholder
    const list = node('div')
    const choices = Object.values(w.details).map((x) => ({
      x,
      key: [x.wording, x.voice, x.sentence, x.request_id].join(' ').toLowerCase(),
    }))
    input.oninput = () => {
      const query = input.value.toLowerCase()
      const hits = choices.filter((c) => c.key.includes(query))
      let count = 0
      list.replaceChildren(node('small', quantity(hits.length, 'recording')))
      const more = button('Show more', append, 'link')
      function append() {
        more.remove()
        list.append(...hits.slice(count, count + 30).map((c) => examineClip(c.x)))
        count += 30
        if (count < hits.length) list.append(more)
      }
      append()
    }
    lookup.append(input, list)
    input.oninput()
    box.append(lookup)
  }
  if (view === 'Quality') {
    const g = r.generation
    box.append(
      scoreCards([
        ['Robotic flags', w.total.robotic],
        ['Word errors', w.total.wrong_word],
        ['Generation failures', g.errors],
        ['Mean generation', g.latency == null ? '—' : g.latency + ' ms'],
      ]),
      node(
        'p',
        'Generation covers all study takes in this language. Flags reflect the vote filters. Neither measures playback latency.',
        'sub',
      ),
    )
    const annotations = card(
      'Owner annotations',
      'Current study takes in the Library · excluded from listener votes',
    )
    const ids = new Set(
      r.takes.map((t) => t.experiment + '-' + t.intended_emotion + '-' + t.take_no),
    )
    const reviewed = clips.filter(
      (c) => c.reviewed && ids.has(c.experiment_id + '-' + c.intended_emotion + '-' + c.take_no),
    )
    for (const flag of data.flags) {
      const count = reviewed.filter((c) => c.flags.includes(flag)).length
      annotations.append(
        rowBar(flag, [[count, rust]], reviewed.length, count + ' / ' + reviewed.length),
      )
    }
    box.append(annotations)
    table(box, 'Playback device', r.devices, [
      'group',
      'votes',
      'recognition',
      'robotic',
      'wrong_word',
      'caution',
    ])
    comparisons(w, view)
  }
  if (view === 'Data & Exports') {
    const detail = node('div')
    box.append(detail)
    renderTables(detail, r)
  }
  if (view === 'Research Agent' || view === 'Findings') researchAgent.open(view, box, w)
}
// Cache navigation only. Agent verification, explicit refresh and exports read fresh data.
const reports = new Map()
window.clearReports = () => reports.clear()
function snapshotFor(path, force = false) {
  const previous = reports.get(path)
  if (!force && previous && performance.now() - previous.created < 30000) return previous.result
  reports.delete(path)
  const entry = { created: performance.now(), result: api(path + '&workbench=true') }
  reports.set(path, entry)
  if (reports.size > 5) reports.delete(reports.keys().next().value)
  entry.result.catch(() => {
    if (reports.get(path) === entry) reports.delete(path)
  })
  return entry.result
}
function reportPath() {
  return (
    'results?' +
    new URLSearchParams({
      ...sample,
      language: $('#studyLanguage').value,
      audience: $('#audience').value,
      protocol: $('#protocol').value,
      cohort: $('#cohort').value,
    })
  )
}
window.prepareOverview = () => snapshotFor(reportPath())
async function findings(force = false) {
  const seq = ++reportSeq,
    box = $('#report')
  const path = reportPath()
  for (const id of ['#csv', '#md']) $(id).removeAttribute('href')
  $('#views').replaceChildren()
  box.replaceChildren(node('p', 'Loading results…'))
  try {
    const result = await snapshotFor(path, force === true)
    if (seq !== reportSeq || tab !== 'results') return
    for (const ext of ['csv', 'md']) $('#' + ext).href = '/api/admin/' + path + '&download=' + ext
    if (!result.workbench) return renderTables(box, result)
    reportData = result
    const cohort = $('#cohort'),
      prior = cohort.value
    cohort.replaceChildren(
      new Option('All rounds', 'all'),
      ...result.workbench.rounds.map((k) => new Option('Round ' + k.slice(0, 7), k)),
    )
    if ([...cohort.options].some((o) => o.value === prior)) cohort.value = prior
    showReport(activeView)
  } catch (e) {
    if (seq !== reportSeq) return
    box.replaceChildren(
      node('p', e.message),
      button('Retry', () => findings(true), 'link'),
    )
  }
}
for (const id of ['#audience', '#studyLanguage', '#protocol', '#cohort'])
  $(id).onchange = () => {
    if (['#audience', '#studyLanguage'].includes(id)) $('#cohort').value = 'all'
    findings()
  }
$('#reloadResults').onclick = () => findings(true)
