'use strict'
const researchAgent = (() => {
  const prefix = 'research-agent/'
  function field(text, input) {
    const wrap = node('label', text)
    wrap.append(input)
    return wrap
  }
  function select(label, options, value) {
    const input = node('select')
    input.ariaLabel = label
    for (const [key, text] of Object.entries(options)) input.add(new Option(text, key))
    if (value in options) input.value = value
    return input
  }
  function design(result, clip) {
    const voices = data.languages[clip.study_language + '-IN'].voices
    if (result.design === 'voice' && voices.length < 2)
      return message('Configure two eligible voices before opening this comparison.', true)
    if ($('#sentence').value && !confirm('Replace the current Create draft?')) return
    clearDraft()
    const locale = clip.study_language + '-IN'
    selectLanguage(locale)
    $('#voicePlan').value = result.design === 'voice' ? 'pair' : 'single'
    $('#voice').value = clip.voice
    if (result.design === 'voice') $('#secondVoice').value = voices.find((v) => v !== clip.voice)
    $('#sentence').value = clip.sentence
    $('#placement').value = clip.per_sentence ? 'sentence' : 'passage'
    $('#pair').value = ''
    $('#takes').value = '3'
    const moods = [result.target]
    if (result.design === 'contrast')
      moods.push(
        result.alternative &&
          emotions.includes(result.alternative) &&
          result.alternative !== result.target
          ? result.alternative
          : result.target === 'neutral'
            ? 'sad'
            : 'neutral',
      )
    for (const option of $('#emotions').querySelectorAll('input'))
      option.checked = moods.includes(option.value)
    preview()
    show('new')
    message(
      $('#voice').value
        ? 'Draft only. Review the wording, placement and voices before generating.'
        : 'Original voice unavailable for this language. Choose an authorized voice.',
      true,
    )
  }
  function sourceView(item, ref, entry) {
    const r = entry.source,
      dialog = $('#inspectEvidence'),
      body = dialog.querySelector('div')
    const rows = item.recordings.filter((c) =>
      r.clips ? r.clips.includes(c.group) : r.group === 'All' || r.group === c.intended_emotion,
    )
    body.replaceChildren(
      node('small', item.snapshot + ' / ' + ref, 'kicker'),
      node('h2', reportData.workbench.names[entry.tool]),
      node(
        'p',
        langName(item.scope.language) +
          ' · ' +
          item.scope.method.replaceAll('_', ' ') +
          ' · ' +
          item.scope.audience +
          ' · ' +
          item.scope.protocol +
          ' · round ' +
          item.scope.cohort,
      ),
    )
    if (r.heard) {
      body.append(node('h3', r.group + ' · ' + r.votes + ' votes from ' + r.sessions + ' sessions'))
      for (const [k, n] of Object.entries(r.heard)) {
        const b = rowBar(
          labelOf(k),
          [[n, sea]],
          r.votes,
          n + ' / ' + r.votes + ' · ' + rate(n, r.votes),
        )
        body.append(b)
      }
      body.append(
        node('p', 'Robotic flags · ' + r.robotic + '   /   Word errors · ' + r.wrong_word),
      )
    }
    if (r.coverage) table(body, 'Exposure gaps', r.coverage, ['group', 'selected', 'ready', 'gap'])
    if (entry.shared)
      body.append(
        node('small', 'Exact aggregate sent to 105B'),
        node('pre', JSON.stringify(entry.shared, null, 2)),
      )
    if (rows.length)
      body.append(
        node('h3', 'Contributing recordings · ' + rows.length),
        node(
          'small',
          'Each recording shows its full counts in this snapshot. Group counts above may be a subset.',
        ),
        ...rows.map((c) => examineClip(c, false, item.scope)),
      )
    dialog.showModal()
  }
  function render(el, item, w, runId, notes) {
    const takes = item.recordings.filter((c) => c.intended_emotion === item.target)
    const panel = card(item.barriers.length ? 'More evidence needed' : 'Exploratory finding')
    panel.append(
      node(
        'small',
        item.engine +
          ' · ' +
          item.calls +
          ' model calls · ' +
          new Date(item.captured).toLocaleString(),
      ),
      node(
        'p',
        langName(item.scope.language) +
          ' · ' +
          minLabel(item.scope) +
          ' minimum · ' +
          w.names[item.tool] +
          ' · ' +
          item.ref,
        'sub',
      ),
    )
    if (item.snapshot !== w.snapshot)
      panel.append(node('b', 'Historical snapshot · different from the current selection'))
    const focus = item.sources[item.ref].source
    const proof = node('div', '', 'findingProof')
    const response = item.alternative
    proof.append(
      node('small', 'OBSERVED  /  ' + langName(item.scope.language).toUpperCase()),
      node(
        'h2',
        labelOf(item.target) +
          (response ? ' → ' + labelOf(response) : '') +
          ' · ' +
          (response ? focus.heard[response] : focus.correct) +
          ' of ' +
          focus.votes,
      ),
      node('p', item.observed),
    )
    const distribution = node('div')
    for (const k of chartNames) {
      const n = focus.heard[k]
      distribution.append(
        rowBar(
          labelOf(k),
          [[n, k === item.target ? sea : k === 'unsure' ? stone : rust]],
          focus.votes,
          n + ' · ' + rate(n, focus.votes),
          () => {
            const subset = item.recordings.filter(
              (c) => c.intended_emotion === item.target && c.heard[k],
            )
            const dialog = $('#inspectEvidence')
            dialog
              .querySelector('div')
              .replaceChildren(
                node('small', item.ref),
                node(
                  'h2',
                  labelOf(item.target) + ' → ' + labelOf(k) + ' · ' + n + ' of ' + focus.votes,
                ),
                node(
                  'p',
                  subset.length +
                    ' contributing takes · ' +
                    focus.sessions +
                    ' sessions for the requested emotion',
                ),
                ...subset.map((c) => examineClip(c, false, item.scope)),
              )
            dialog.showModal()
          },
        ),
      )
    }
    const split = node('div', '', 'rgrid')
    split.append(proof, distribution)
    panel.append(split)
    const links = node('div', '', 'tools')
    for (const id of new Set([item.ref, ...item.refs])) {
      const entry = item.sources[id]
      links.append(
        button(
          id === item.ref ? 'Verify counts ↗' : id + ' · ' + w.names[entry.tool] + ' ↗',
          () => sourceView(item, id, entry),
          'link',
        ),
      )
    }
    panel.append(links)
    if (item.tool === 'get_confusion_matrix' || item.tool === 'get_coverage') {
      for (const r of item.matrix)
        panel.append(
          rowBar(
            labelOf(r.group),
            [[r.confused, rust]],
            r.votes,
            r.confused + ' / ' + r.votes + ' confused',
            () => sourceView(item, r.ref, { source: r, tool: item.tool }),
          ),
        )
    }
    if (item.tool === 'get_coverage_gaps')
      table(panel, 'Current selection', item.coverage, ['group', 'selected', 'ready', 'gap'])
    for (const reason of item.barriers) panel.append(node('b', reason + ' '))
    if (item.groups.length) {
      panel.append(node('h3', 'Supporting groups · select to verify'))
      item.groups.forEach((r, i) =>
        panel.append(
          rowBar(
            'G' +
              (i + 1) +
              ' · ' +
              (r.block ? 'Set ' + r.block + ' · ' : '') +
              groupLabel(item.tool, r.group),
            [[r.correct, sea]],
            r.votes,
            r.correct +
              ' / ' +
              r.votes +
              ' recognized · ' +
              quantity(r.sessions, 'session') +
              (r.supported ? '' : ' · ' + shortfall(r, item.scope)),
            () => sourceView(item, 'G' + (i + 1), { source: r, tool: item.tool }),
          ),
        ),
      )
    }
    panel.append(
      node('h3', 'Limitations'),
      node('p', item.limits.join(' ')),
      node('h3', 'Hypothesis'),
      node('p', item.hypothesis),
      node('h3', 'Next experiment'),
      node('p', item.experiment),
    )
    if (!item.barriers.length && item.design !== 'coverage') {
      panel.append(
        node(
          'p',
          'Keep language and playback rules fixed. Randomize exposure across fresh sessions. Measure recognition and uncertainty per condition, including every eligible answer. Review at least ' +
            minLabel(item.scope) +
            ' per condition before interpreting descriptive rates.',
          'sub',
        ),
      )
    }
    const evidence = node('details')
    evidence.append(node('summary', 'Inspect evidence · ' + takes.length + ' takes'))
    for (const c of takes) evidence.append(examineClip(c, false, item.scope))
    panel.append(evidence)
    const steps = node('details')
    steps.append(
      node('summary', 'Investigation history · ' + item.engine),
      node('p', item.steps.map((k) => w.names[k]).join(' → ')),
    )
    if (item.refs.length)
      steps.append(
        node('p', 'Cited · ' + item.refs.join(', ')),
        node('pre', JSON.stringify(item.issued, null, 2)),
      )
    panel.append(steps)
    if (takes.length && !item.barriers.length && item.design !== 'coverage') {
      const pick = select(
        'Source take',
        Object.fromEntries(
          takes.map((r, i) => [i, r.wording + ' · ' + voiceName(r.voice) + ' · Take ' + r.take_no]),
        ),
        0,
      )
      panel.append(
        field('Base a draft on', pick),
        button('Open draft in Create →', () => design(item, takes[pick.value]), 'link'),
      )
    }
    if (runId && !item.barriers.length) {
      const save = button(
        'Approve and save privately',
        async () => {
          if (!confirm('I reviewed the evidence and limitations. Save this snapshot?')) return
          save.disabled = true
          try {
            await api(prefix + 'findings', { token: runId, approved: true, notes: notes.value })
            showReport('Findings')
          } finally {
            save.disabled = false
          }
        },
        'primary',
      )
      panel.append(
        button('Review notes ↑', () => notes.focus(), 'link'),
        save,
      )
    } else if (runId) {
      panel.append(
        node(
          'p',
          'You can keep a private note. Approval stays locked until the evidence checks pass.',
        ),
        button('Go to notes ↑', () => notes.focus(), 'link'),
      )
    } else if (item.id) {
      if (item.notes) panel.append(node('p', item.notes))
      const bar = node('div', '', 'exportChoices')
      for (const [k, name, help] of [
        [
          'redacted',
          'Redacted JSON',
          'Share a reviewed summary without recordings, request IDs or private notes. Import it above in Findings to inspect the snapshot.',
        ],
        [
          'private',
          'Private reproduction file',
          'Keep with the study owner. Contains text, request IDs, recording metadata, private notes and citations for checking the original evidence. Audio stays in the Library.',
        ],
        [
          'cowork',
          'Cowork package',
          'Unzip into a private folder. Start with START-HERE.md. Use the included instructions, evidence tables and template to draft a prioritized research backlog.',
        ],
      ]) {
        const link = node('a', name + ' ↓'),
          option = node('div')
        link.href = '/api/admin/' + prefix + 'findings/' + item.id + '/export?format=' + k
        option.append(link, node('p', help))
        bar.append(option)
      }
      panel.append(
        node('h3', 'Use this finding'),
        bar,
        node(
          'small',
          'Inspect the files before sharing. Downloading a package never sends it to Cowork.',
        ),
      )
    }
    el.append(panel)
  }
  async function archive(box, w) {
    const area = card('Saved findings', 'Approved snapshots remain separate from the live report.')
    const importFile = node('input')
    importFile.type = 'file'
    importFile.accept = '.json'
    const imported = node('div')
    importFile.onchange = async () => {
      const f = importFile.files[0]
      if (!f) return
      if (f.size > 500000) return message('Choose a redacted snapshot under 500 KB.')
      let snapshot
      try {
        snapshot = JSON.parse(await f.text())
      } catch {
        return message('Choose a valid JSON snapshot exported from Findings.')
      }
      const x = await api(prefix + 'import', snapshot)
      imported.replaceChildren(
        node('h3', 'Imported · read only · ' + x.language + ' · ' + x.snapshot),
        node('p', 'Evidence minimum · ' + minLabel(x)),
        node('p', new Date(x.captured).toLocaleString() + ' · ' + x.method + ' · ' + x.audience),
        node('p', w.names[x.tool] + ' · ' + x.engine),
        node('p', x.cautions.join(' ')),
        node('p', x.hypothesis + ' ' + x.proposal),
      )
      if (x.response)
        imported.append(node('p', x.count + ' heard ' + x.target + ' as ' + x.response))
      for (const r of x.matrix)
        if (r.confused != null)
          imported.append(
            rowBar(
              title(r.target),
              [[r.confused, rust]],
              r.votes,
              rate(r.confused, r.votes) + ' confused',
            ),
          )
      table(imported, 'Supported targets · dashes are suppressed', x.matrix, [
        'target',
        'sessions',
        'votes',
        'correct',
        'confused',
        'unsure',
      ])
    }
    area.append(field('Explore redacted JSON from another installation', importFile), imported)
    box.append(area)
    const list = await api(prefix + 'findings')
    if (!list.length) {
      area.append(node('p', 'No approved investigations yet.'))
      return
    }
    const filter = node('input')
    filter.type = 'search'
    filter.placeholder = 'Search language, target, snapshot or note'
    filter.ariaLabel = 'Search saved findings'
    const rows = node('div')
    filter.oninput = () => {
      rows.replaceChildren()
      for (const x of list) {
        if (
          ![
            x.target,
            x.alternative,
            x.snapshot,
            x.notes,
            x.engine,
            w.names[x.tool],
            langName(x.scope.language),
          ]
            .join(' ')
            .toLowerCase()
            .includes(filter.value.trim().toLowerCase())
        )
          continue
        const fold = node('details')
        fold.open = !rows.childElementCount
        fold.append(
          node(
            'summary',
            langName(x.scope.language) +
              ' · ' +
              labelOf(x.target) +
              ' · ' +
              w.names[x.tool] +
              ' · ' +
              new Date(x.captured).toLocaleDateString(),
          ),
        )
        render(fold, x, w)
        rows.append(fold)
      }
      if (!rows.childElementCount) rows.append(node('p', 'No saved findings match.'))
    }
    area.append(filter, rows)
    filter.oninput()
  }
  function open(view, box, w) {
    if (view === 'Findings') return archive(box, w)
    const first = window.initialInvestigation || {}
    window.initialInvestigation = null
    const panel = card(
      'What should we test next?',
      'The model can choose read-only analyses and a follow-up. Counts always come from the selected research snapshot.',
    )
    const tool = select('Research question', w.names, first.tool || 'get_confusion_matrix')
    const target = select(
      'Requested emotion',
      Object.fromEntries(emotions.map((k) => [k, title(k)])),
      focusTarget,
    )
    const heard = select(
      'Response',
      {
        '': 'Most common alternative',
        ...Object.fromEntries(chartNames.map((k) => [k, labelOf(k)])),
      },
      first.heard,
    )
    const mode = select(
      'Mode',
      { offline: 'Offline', quick: 'Quick', agent: 'Deep' },
      data.research && first.mode ? first.mode : 'offline',
    )
    if (first.mode) {
      const selected = [focusTarget, first.compare].filter(Boolean).map((key) => {
        const row = w.matrix.find((r) => r.group === key)
        return (
          title(key) +
          (row?.votes ? ' · ' + row.correct + '/' + row.votes + ' matched' : ' · no votes')
        )
      })
      panel.append(
        node(
          'p',
          'From Explore · ' +
            langName(w.scope.language) +
            ' · ' +
            selected.join(' vs ') +
            (first.compare ? '. Owner analysis compares all five requested emotions.' : '.') +
            ' Check the current evidence before confirming a paid run.',
          'notice',
        ),
      )
    }
    const modeHelp = node('small', '', 'analysisHint')
    const explain = () => {
      modeHelp.textContent =
        {
          offline: 'Offline · Explore the evidence locally for free.',
          quick: 'Quick · Sarvam 105B checks the selected question in one paid call.',
          agent: 'Deep · Sarvam 105B can explore related evidence in up to four paid calls.',
        }[mode.value] + ' Preview is free.'
    }
    mode.onchange = explain
    explain()
    if (!data.research) {
      mode.options[1].disabled = mode.options[2].disabled = true
      panel.append(
        node(
          'p',
          'Quick and Deep are unavailable. Check the local API key, live mode, CHAT and RESEARCH settings.',
        ),
      )
    }
    const search = node('input')
    search.placeholder = 'e.g. Why does sadness sound neutral?'
    const prompt = node(
      'small',
      'Only approved aggregate evidence and scope can leave Studio. Your question stays on this device.',
    )
    search.oninput = () => {
      const t = search.value.toLowerCase()
      const matches = emotions
        .filter((k) => t.includes(k))
        .sort((a, b) => t.indexOf(a) - t.indexOf(b))
      if (matches.length) target.value = matches[0]
      heard.value = matches[1] || ''
      const topics = [
        ['voice origin|cross.language voice', 'compare_voice_languages'],
        ['language|translation', 'compare_languages'],
        ['take|repeat|consistent', 'check_take_consistency'],
        ['voice|speaker', 'compare_voices'],
        ['word error|pronunci', 'analyze_word_errors'],
        ['word|sentence', 'compare_wordings'],
        ['robot', 'analyze_naturalness'],
        ['prism|cue', 'analyze_text_cues'],
        ['long|duration', 'analyze_duration'],
        ['fad', 'analyze_fading'],
        ['native|audience', 'compare_audiences'],
        ['gap|need|recruit', 'get_coverage_gaps'],
        ['most|worst|matrix', 'get_confusion_matrix'],
        ['test|experiment', 'design_followup'],
      ]
      const topic = topics.find(([pattern]) => new RegExp(pattern).test(t))
      tool.value = topic?.[1] || 'get_emotion_breakdown'
      prompt.textContent =
        'Local suggestion · ' + w.names[tool.value] + '. Only selected options are used.'
    }
    const controls = node('div', '', 'scopeFilters')
    controls.append(
      field('Question', tool),
      field('Target', target),
      field('Heard', heard),
      field('Analysis', mode),
    )
    const noteArea = card(
      'Private review notes',
      'Type or dictate at any time. Your note stays in this view until you download it or approve a finding. Changing tabs or study filters clears the draft.',
    )
    noteArea.classList.add('noteArea')
    const notes = node('textarea')
    notes.maxLength = 2000
    notes.rows = 2
    notes.placeholder = 'What did you notice? What should we test next?'
    notes.ariaLabel = 'Private review notes'
    noteArea.append(notes)
    if (window.dictation) window.dictation(noteArea, notes)
    const download = button(
      'Download private note ↓',
      () => {
        const content = [
          'BhaavCheck · ' + w.snapshot,
          $('#studyLanguage').selectedOptions[0].textContent,
          notes.value,
        ].join('\n')
        saveFile(
          'private-note-' + w.snapshot + '.txt',
          new Blob([content], { type: 'text/plain;charset=utf-8' }),
        )
      },
      'link',
    )
    notes.oninput = () => {
      download.disabled = !notes.value.trim()
    }
    notes.oninput()
    noteArea.append(download)
    const result = node('div'),
      action = button(
        'Preview investigation →',
        async () => {
          const input = {
            scope: w.scope,
            snapshot: w.snapshot,
            tool: tool.value,
            target: target.value,
            heard: heard.value,
            mode: mode.value,
          }
          const response = await api(prefix + 'preview', input)
          if (
            !panel.isConnected ||
            tool.value !== input.tool ||
            target.value !== input.target ||
            heard.value !== input.heard ||
            mode.value !== input.mode
          )
            return
          result.replaceChildren()
          const { token, budget, preview } = response
          const summary = card('Evidence check', preview.observed)
          if (preview.barriers.length || (!budget && input.mode !== 'offline')) {
            const guide = node('div', '', 'evidenceAdvice'),
              list = node('ul')
            guide.append(
              node(
                'b',
                input.mode === 'offline'
                  ? 'Exploration only · approval locked'
                  : 'No 105B call will be made',
              ),
              list,
            )
            for (const reason of preview.barriers) list.append(node('li', reason))
            if (preview.rows.length || input.tool in w.tools[input.target]) {
              const rows = preview.rows,
                ready = rows.filter((r) => r.supported).length
              if (!rows.length) list.append(node('li', 'No matching groups with these filters.'))
              else if (rows.length < 2 || ready < rows.length)
                list.append(
                  node(
                    'li',
                    'Groups meeting the minimum · ' +
                      ready +
                      ' of ' +
                      rows.length +
                      '. Every group in this comparison must qualify.',
                  ),
                )
              if (input.mode !== 'offline' && rows.length > 12)
                list.append(
                  node(
                    'li',
                    '105B can receive at most 12 comparison groups. This selection has ' +
                      rows.length +
                      '.',
                  ),
                )
            }
            if (
              !preview.barriers.length &&
              !(input.tool in preview.safe) &&
              preview.rows.length <= 12
            )
              list.append(
                node(
                  'li',
                  'This question has no shareable aggregate. You can inspect the counts offline.',
                ),
              )
            if (input.tool in preview.safe && !budget && input.mode !== 'offline')
              list.append(
                node(
                  'li',
                  'The live model is unavailable. Check local live mode, API key, CHAT and RESEARCH settings.',
                ),
              )
            if (['all', 'self'].includes(w.scope.language) && input.tool !== 'compare_languages') {
              guide.append(
                button(
                  'Choose a study language ↑',
                  () => {
                    $('#studyLanguage').focus()
                    $('#studyLanguage').scrollIntoView({ block: 'center' })
                  },
                  'link',
                ),
              )
            }
            if (input.tool !== 'get_emotion_breakdown') {
              guide.append(
                button(
                  'Try a single emotion instead',
                  () => {
                    tool.value = 'get_emotion_breakdown'
                    search.value = ''
                    prompt.textContent =
                      'Trace the requested emotion across this selection. Preview again to check eligibility.'
                    result.replaceChildren()
                    tool.focus()
                  },
                  'link',
                ),
              )
            }
            guide.append(node('p', 'Offline exploration and private notes are still available.'))
            summary.append(guide)
          }
          if (budget) {
            const out = node('details')
            out.append(
              node('summary', 'Inspect allowed evidence before sending'),
              node('pre', JSON.stringify({ scope: w.scope, tools: preview.safe }, null, 2)),
            )
            summary.append(
              out,
              node(
                'p',
                'Maximum ' +
                  budget +
                  ' calls · 1,200 output tokens each · no retries. Pricing depends on your Sarvam plan.',
              ),
            )
          }
          const launch = button(
            budget
              ? budget === 1
                ? 'Confirm Quick · 1 paid call'
                : 'Confirm Deep · up to 4 paid calls'
              : 'Run offline',
            async () => {
              launch.disabled = action.disabled = true
              for (const el of [search, tool, target, heard, mode]) el.disabled = true
              try {
                const execution = api(prefix + 'runs', { token, confirm_calls: budget })
                let failure
                if (response.hosted)
                  execution.catch((e) => {
                    failure = e
                  })
                const id = response.hosted ? token : (await execution).id
                const status = node('p'),
                  cancel = button(
                    'Stop further calls',
                    () => api(prefix + 'runs/' + id + '/cancel', {}),
                    'link',
                  )
                summary.replaceChildren(status, cancel)
                while (true) {
                  if (failure) throw failure
                  if (!result.isConnected) {
                    await api(prefix + 'runs/' + id + '/cancel', {})
                    break
                  }
                  const run = await api(prefix + 'runs/' + id)
                  status.textContent =
                    run.status +
                    ' · ' +
                    run.calls +
                    ' requests · ' +
                    run.events.map((k) => w.names[k]).join(' → ')
                  if (!['running', 'checking'].includes(run.status)) {
                    cancel.remove()
                    if (response.hosted && run.status === 'failed') {
                      await execution
                      status.textContent =
                        'Investigation failed. Refresh the evidence before trying again.'
                    }
                    if (run.warning) summary.append(node('p', run.warning))
                    if (run.result) render(result, run.result, w, id, notes)
                    break
                  }
                  await new Promise((resolve) => setTimeout(resolve, 1000))
                }
              } finally {
                action.disabled = false
                for (const el of [search, tool, target, heard, mode]) el.disabled = false
              }
            },
            'primary',
          )
          summary.append(launch)
          result.append(summary)
          summary.scrollIntoView({ block: 'nearest' })
        },
        'primary',
      )
    controls.onchange = () => result.replaceChildren()
    search.addEventListener('input', () => result.replaceChildren())
    panel.append(
      field('Ask in your own words · matched locally', search),
      prompt,
      controls,
      modeHelp,
      action,
      button('Review notes ↓', () => notes.focus(), 'link'),
    )
    box.append(panel, noteArea, result)
    if (first.mode) {
      tool.focus({ preventScroll: true })
      $('#views').scrollIntoView({ block: 'start' })
    }
  }
  return { open }
})()
