'use strict'
// All charts and exports use released aggregates only.
let chartMode = 'matrix',
  showRates = false,
  compare = '',
  reviewFile = ''
const states = new Map()
const responseLabel = (k) => (k === 'unsure' ? 'Can’t tell' : label(k))
const rowFor = (k) => group().find((r) => r.target === k)
const released = (k) => rowFor(k)?.recognized != null
function otherOptions(input, primary, previous, optional) {
  const options = moods.filter(
    (k) => k !== primary && released(k) && (!optional || rowFor(k).research_ready),
  )
  input.replaceChildren()
  if (optional || !options.length)
    input.add(new Option(optional ? 'One emotion only' : 'No second rate', ''))
  for (const k of options) input.add(new Option(label(k), k))
  if (options.includes(previous)) input.value = previous
  input.disabled = !options.length
  return input.value
}
function difference(a, b) {
  const gap = 100 * (a.recognized / a.votes - b.recognized / b.votes)
  return (
    (Math.abs(gap) < 0.05
      ? 'Rates are equal to one decimal place.'
      : label(a.target) +
        ' was ' +
        Math.abs(gap).toFixed(1) +
        ' percentage points ' +
        (gap > 0 ? 'higher' : 'lower') +
        ' than ' +
        label(b.target) +
        '.') + ' Sessions can overlap. This comparison is descriptive.'
  )
}
function pairView() {
  const a = $('emotionA'),
    b = $('emotionB'),
    delta = $('delta')
  a.replaceChildren(
    ...moods.map((k) => new Option(label(k) + (released(k) ? '' : ' · no votes'), k)),
  )
  a.value = target
  otherOptions(b, target, compare || b.value, false)
  const supported = !!(selected()?.research_ready && rowFor(b.value)?.research_ready)
  $('investigatePair').disabled = !supported
  $('investigatePair').textContent = supported
    ? 'Investigate comparison →'
    : 'More votes needed for research'
  delta.replaceChildren()
  for (const k of [target, b.value].filter(Boolean)) {
    const r = rowFor(k),
      box = el('div', '')
    box.append(
      el('b', label(k) + ' · ' + (released(k) ? pct(r) : 'No votes')),
      el(
        'small',
        r
          ? (released(k) ? r.recognized + ' of ' : '') +
              r.votes +
              ' votes · ' +
              r.sessions +
              ' sessions'
          : 'No released evidence',
      ),
    )
    delta.append(box)
  }
  delta.append(
    el(
      'p',
      released(target) && b.value
        ? difference(selected(), rowFor(b.value))
        : 'Choose two emotions with responses to compare their recognition rates.',
    ),
  )
}
function saveBlob(name, blob) {
  const a = el('a', '')
  a.download = 'BhaavCheck-' + name
  a.href = URL.createObjectURL(blob)
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 3000)
}
function releaseRows() {
  return moods.map((k) => {
    const row = rowFor(k)
    const cells = [...moods, 'unsure'].map((heard) => {
      return row ? row.breakdown[heard] : null
    })
    return { target: k, row, cells }
  })
}
function inspectGuestCell(r, k, n) {
  const box = $('cellInfo')
  const what = label(r.target) + ' → ' + responseLabel(k)
  box.replaceChildren(
    el(
      'b',
      what + ' · ' + n + ' of ' + r.votes + ' votes (' + ((100 * n) / r.votes).toFixed(1) + '%)',
    ),
    el(
      'p',
      r.sessions +
        ' sessions contributed to this row. ' +
        (r.research_ready ? '' : 'Small sample. Treat this result as preliminary.'),
    ),
    action(
      (r.research_ready ? 'Investigate ' : 'View results for ') + label(r.target) + ' →',
      () => {
        compare = ''
        selectMood(r.target)
        go(r.research_ready ? 'research' : 'results')
      },
    ),
    fold('View published row', {
      source,
      snapshot: data.snapshot,
      captured: data.results.captured,
      ...r,
    }),
  )
}
function plotEmotions() {
  const plot = $('plot'),
    rows = releaseRows(),
    cols = [...moods, 'unsure']
  const flow = chartMode === 'flow',
    table = chartMode === 'table'
  const visible = rows.filter((r) => r.row?.recognized != null)
  const total = visible.reduce((s, x) => s + x.row.votes, 0)
  const percent = (n, r) =>
    n === null ? 'No votes' : showRates ? ((100 * n) / r.votes).toFixed(1) + '%' : String(n)
  const context = names[lang] + ' · ' + total + ' votes · Cleared sessions'
  for (const button of $('chartModes').children)
    button.setAttribute('aria-pressed', button.dataset.mode === chartMode)
  plot.replaceChildren()
  $('chartScope').textContent = context + ' · Snapshot ' + data.snapshot
  $('cellInfo').textContent = flow
    ? 'Select a ribbon to inspect its source.'
    : 'Select any count to inspect its source. Each row adds up to its vote total.'
  $('legend').textContent =
    'Teal = matched · Orange = a different emotion · Slate = can’t tell. ' +
    (visible.some((x) => !x.row.research_ready) ? 'Small samples are preliminary.' : '')
  $('units').hidden = flow
  $('units').textContent = showRates ? 'Show counts' : 'Show percentages'
  $('png').hidden = $('svg').hidden = table || !group().length || (flow && !total)
  $('csv').disabled = !group().length
  if (!group().length || (flow && !total)) {
    plot.append(
      el('p', 'No eligible votes yet for ' + names[lang] + '.'),
      action('View Tamil →', () => chooseLanguage('ta')),
    )
    $('cellInfo').textContent = 'Completed, cleared sessions will appear here automatically.'
    return
  }
  const keys = ['requested', 'votes', 'sessions', ...cols]
  if (table) {
    const grid = el('table', ''),
      header = grid.insertRow()
    for (const k of keys) header.append(el('th', responseLabel(k)))
    for (const { target: k, row: r, cells } of rows) {
      const tr = grid.insertRow()
      tr.append(el('th', label(k)), el('td', r?.votes ?? '—'), el('td', r?.sessions ?? '—'))
      cells.forEach((n, i) => {
        const cell = tr.insertCell()
        if (n == null) cell.textContent = percent(n, r)
        else cell.append(action(percent(n, r), () => inspectGuestCell(r, cols[i], n)))
      })
    }
    plot.append(grid)
  } else {
    const series = rows.map(({ target, row }) => ({
      group: target,
      votes: row?.votes ?? 0,
      heard: row?.breakdown ?? Object.fromEntries(cols.map((k) => [k, 0])),
      row,
    }))
    const svg = emotionCharts.draw(series, cols, {
      flow,
      showRates,
      onInspect: ({ row }, key, n) => inspectGuestCell(row, key, n),
    })
    plot.append(svg)
    $('svg').onclick = () => exportPlot(svg, context, 'svg')
    $('png').onclick = () => exportPlot(svg, context, 'png')
  }
  $('csv').onclick = () => {
    const lines = [
      ['snapshot', 'language', ...keys],
      ...rows.map(({ target: k, row: r, cells }) => [
        data.snapshot,
        lang,
        k,
        r?.votes ?? 'pending',
        r?.sessions ?? 'pending',
        ...cells.map((n) => n ?? 'no votes'),
      ]),
    ]
    saveBlob(
      lang + '-matrix.csv',
      new Blob([lines.map((row) => row.join(',')).join('\r\n')], { type: 'text/csv' }),
    )
  }
}
async function exportPlot(svg, context, format) {
  const filename = lang + '-' + chartMode + '.' + format
  const mode = chartMode === 'flow' ? 'Requested → Heard' : showRates ? 'Row percentages' : 'Counts'
  const caption = 'BhaavCheck · ' + context + ' · ' + mode
  const details = 'Snapshot ' + data.snapshot + ' · ' + date(data.results.captured)
  saveBlob(filename, await emotionCharts.exportImage(svg, format, caption, details))
}

function installTools() {
  $('emotionA').onchange = () => {
    compare = ''
    selectMood($('emotionA').value)
  }
  $('emotionB').onchange = () => {
    compare = $('emotionB').value
    render()
  }
  $('investigatePair').onclick = () => {
    compare = $('emotionB').value
    render()
    go('research')
  }
  $('against').onchange = () => {
    compare = $('against').value
    render()
  }
  $('units').onclick = () => {
    showRates = !showRates
    plotEmotions()
  }
  for (const b of $('chartModes').children)
    b.onclick = () => {
      chartMode = b.dataset.mode
      if (data) plotEmotions()
    }
}

// Keep the encoded package, import file and host usage counter out of the evidence.
function publicEvidence(finding) {
  const result = { ...finding }
  delete result.cowork
  delete result.redacted
  delete result.total
  return result
}

function exportOptions(f) {
  const { cowork, redacted } = f
  const publicRun = publicEvidence(f)
  const box = el('div', '', 'handoff')
  const file = f.language + '-' + f.target + '-' + f.snapshot
  const zip = action(
    'Cowork package ↓',
    () => {
      const bytes = Uint8Array.from(atob(cowork), (c) => c.charCodeAt(0))
      saveBlob(file + '-cowork.zip', new Blob([bytes], { type: 'application/zip' }))
    },
    'zip',
  )
  box.append(
    zip,
    el(
      'p',
      'Unzip the 10 files and open START-HERE.md for the Cowork instructions, evidence tables and review checklist.',
    ),
    action('Redacted JSON ↓', () => download(file + '-redacted.json', redacted)),
    action('Public reproduction file ↓', () =>
      download(file + '-reproduction.json', {
        source,
        snapshot: f.snapshot,
        captured: f.captured,
        language: f.language,
        input: {
          language: f.language,
          target: f.target,
          compare: f.compare,
          mode: f.mode,
          snapshot: f.snapshot,
        },
        releasedCounts: redacted.matrix,
        run: publicRun,
        instructions:
          'Divide correct by votes per target. Omitted values are withheld. Live data may change. A rerun can return a different hypothesis.',
      }),
    ),
    el(
      'p',
      'The redacted snapshot can be imported in owner Findings. The reproduction file includes the public inputs and tool results. No private recordings or notes are included.',
    ),
  )
  return box
}
function guestReview(clip) {
  reviewFile = clip.file
  const changed = clip.lang !== lang
  if (changed) chooseLanguage(clip.lang)
  if (page === 'review') {
    if (!changed) reviewDesk()
    window.scrollTo(0, 0)
  } else go('review')
}
function reviewDesk() {
  const box = $('reviewDesk'),
    pool = localClips()
  box.querySelector('audio')?.pause()
  box.replaceChildren()
  if (!pool.length) {
    box.append(el('p', 'No public sample loaded for this language.'))
    return
  }
  const c =
    pool.find((x) => x.file === reviewFile) ||
    pool.find((x) => !states.get(x.file)?.done) ||
    pool[0]
  reviewFile = c.file
  const saved = states.get(c.file) || { flags: [], done: false }
  states.set(c.file, saved)
  const card = el('article', '', 'panel'),
    queue = el('article', '', 'panel')
  const sound = el('audio', '')
  sound.src = '/static/samples/' + c.file
  sound.preload = 'metadata'
  sound.controls = true
  const line = el('h3', c.sentence)
  line.lang = c.lang === 'od' ? 'or' : c.lang
  const flags = el('div', '', 'choices')
  const dirty = () => {
    if (saved.done) {
      saved.done = false
      updateQueue()
      save.textContent = 'Save & next →'
    }
  }
  for (const name of [
    'Missing word',
    'Extra word',
    'Unexpected sound',
    'Pronunciation issue',
    'Robotic delivery',
    'Weak emotion',
    'Audio artifact',
  ]) {
    const tag = el('label', ''),
      input = el('input', '')
    input.type = 'checkbox'
    input.checked = saved.flags.includes(name)
    input.onchange = () => {
      saved.flags = input.checked ? [...saved.flags, name] : saved.flags.filter((x) => x !== name)
      dirty()
    }
    tag.append(input, name)
    flags.append(tag)
  }
  const wrap = el('label', 'Review notes'),
    field = el('textarea', '')
  field.rows = 3
  field.maxLength = 2000
  field.placeholder = 'What did you hear?'
  field.value = notes[c.file] || ''
  field.oninput = () => {
    notes[c.file] = field.value
    dirty()
  }
  wrap.append(field)
  const next = () => {
    const index = samples.indexOf(c)
    const after = [...samples.slice(index + 1), ...samples.slice(0, index)]
    return after.find((x) => !states.get(x.file)?.done)
  }
  const save = action(
    saved.done ? 'Save changes' : 'Save & next →',
    () => {
      saved.done = true
      const x = next()
      if (x) guestReview(x)
      else reviewDesk()
    },
    'primary',
  )
  const controls = el('div', '', 'between')
  controls.append(
    action('Skip', () => guestReview(next() || samples[(samples.indexOf(c) + 1) % samples.length])),
    save,
  )
  card.append(
    el('div', names[c.lang] + ' · ' + label(c.target) + ' · Take ' + c.take_no, 'kicker'),
    line,
    el('p', c.voice + ' · ' + c.duration.toFixed(1) + ' s', 'voice'),
    sound,
    el('b', 'Anything to flag?'),
    flags,
    wrap,
    controls,
  )
  function updateQueue() {
    const completed = samples.filter((x) => states.get(x.file)?.done)
    const progress = el('progress', '')
    progress.max = samples.length
    progress.value = completed.length
    progress.setAttribute('aria-label', 'Samples reviewed')
    queue.replaceChildren(
      el('h2', completed.length + ' of ' + samples.length + ' samples reviewed'),
      progress,
      el('p', 'Across all languages · In this tab only'),
    )
    const dl = action('Download my reviews ↓', () =>
      download(
        'sample-reviews.json',
        samples
          .filter((x) => states.get(x.file)?.done)
          .map((x) => ({ ...x, flags: states.get(x.file).flags, notes: notes[x.file] || '' })),
      ),
    )
    dl.disabled = !completed.length
    queue.append(dl)
    for (const x of samples) {
      const status = states.get(x.file)
      const item = action(
        names[x.lang] + ' · ' + label(x.target),
        () => guestReview(x),
        'queueItem',
      )
      item.setAttribute('aria-current', x === c)
      item.append(
        el('small', status?.done ? (status.flags.length ? '✓ Flagged' : '✓ Reviewed') : 'Pending'),
      )
      queue.append(item)
    }
  }
  updateQueue()
  box.append(card, queue)
}
