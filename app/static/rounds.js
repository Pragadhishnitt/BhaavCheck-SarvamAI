'use strict'

// Public round status, private pilot selections and phone previews.
const rounds = (() => {
  function renderPublications() {
    const list = $('#liveCards')
    const published = desk.releases.filter((r) => r.public_url)
    list.replaceChildren()
    $('#publicRounds').hidden = !published.length
    for (const r of published) {
      const locale = r.language + '-IN',
        { name, native } = data.languages[locale]
      const card = node('article', '', 'liveCard'),
        top = node('div', '', 'between')
      card.dataset.language = r.language
      top.append(
        node('h3', name),
        node('span', r.paused ? 'Paused' : 'Live', 'liveStatus' + (r.paused ? ' paused' : '')),
      )
      const link = node('a', r.public_url.replace(/^https:\/\//, ''), 'publicLink')
      link.href = r.public_url
      link.target = '_blank'
      link.rel = 'noopener noreferrer'
      const actions = node('div', '', 'liveActions')
      const copy = button(
        'Copy link',
        async () => {
          try {
            await navigator.clipboard.writeText(r.public_url)
            message(name + ' public link copied.')
          } catch {
            const range = document.createRange()
            range.selectNodeContents(link)
            const selection = getSelection()
            selection.removeAllRanges()
            selection.addRange(range)
            message('Copy the selected public link.')
          }
        },
        'primary',
      )
      const test = button('Test on phone', () => {
        checkRecorder.pause()
        $('#releaseLang').value = locale
        releasePool()
        $('#showPilot').click()
      })
      test.disabled = !desk.pilots?.includes(r.language)
      if (test.disabled) test.title = 'No private phone test configured'
      actions.append(copy, test)
      const verb = r.paused ? 'Resume' : 'Pause'
      const toggle = button(
        verb,
        async () => {
          const note = r.paused
            ? 'The same link will accept votes again. Saved answers and the selected recordings will stay in place.'
            : 'This hides ' +
              name +
              ' from the language picker and stops public answers, including sessions in progress. Saved answers and private tests are kept.'
          if (!(await confirmCost(verb + ' ' + name + ' voting?', note, verb + ' voting'))) return
          toggle.disabled = true
          try {
            const update = await api(
              'publication/' + r.language,
              { paused: !r.paused, version: r.version },
              'PUT',
            )
            Object.assign(r, update)
            renderPublications()
            message(name + ' voting ' + (update.paused ? 'paused.' : 'resumed.'))
          } catch (error) {
            message(error.message, true)
            await refreshPublications()
          } finally {
            toggle.disabled = false
          }
        },
        'link',
      )
      toggle.setAttribute('aria-label', verb + ' ' + name + ' voting')
      const foot = node('div', '', 'between')
      foot.append(node('small', native === name ? 'English' : native), toggle)
      card.append(top, node('p', r.round_size + ' per listener · ' + r.pool_size + ' recordings'))
      if (r.self_reported) card.append(node('small', 'Self-reported language · No scored checks'))
      card.append(link, actions, foot)
      list.append(card)
    }
  }
  async function refreshPublications() {
    const btn = $('#refreshRounds')
    btn.disabled = true
    try {
      Object.assign(desk, await api('publications'))
      renderPublications()
      releasePool()
    } finally {
      btn.disabled = false
    }
  }
  $('#refreshRounds').onclick = refreshPublications

  function releasePool() {
    const lang = $('#releaseLang').value
    const { draft, sameLanguage } = checkEditor.takeDraft(lang)
    const scenes = new Set(
      clips.filter((x) => x.scene_id && x.language === lang).map((x) => x.scene_id),
    )
    $('#releasePool').replaceChildren(
      new Option('Study', ''),
      ...[...scenes].map((x) => new Option('Scene · ' + x.slice(0, 8), x)),
    )
    const saved = desk.releases.find((x) => x.language === lang.slice(0, 2))
    $('#roundSize').disabled = $('#releasePool').disabled = !!saved?.owner_clips
    $('#showPilot').hidden =
      !!saved?.public_url ||
      !(saved?.check_count || saved?.self_reported) ||
      !desk.pilots?.includes(saved.language)
    $('#selectionTitle').textContent = saved?.owner_clips
      ? 'Published selection'
      : 'Prepare a private round'
    $('#privateEditor').hidden = $('#selectionHint').hidden = !!saved?.owner_clips
    const metrics = desk.pilot_counts?.find((x) => x.language === lang.slice(0, 2))
    $('#pilotMetrics').hidden = !metrics
    $('#pilotProgress').textContent = metrics
      ? [
          metrics.joined + ' joined',
          saved?.self_reported ? 'Self-reported' : metrics.passed + ' passed checks',
          metrics.finished + ' finished',
          quantity(metrics.votes, 'vote') + ' saved',
          saved?.self_reported ? null : metrics.failed + ' failed checks',
          metrics.held + ' held',
        ]
          .filter(Boolean)
          .join(' · ')
      : ''
    if (!sameLanguage) {
      $('#roundSize').value = draft?.size || String(saved?.per_listener || 15)
      checkEditor.setupChecks(saved, lang, draft)
    }
    listeningDesk.choiceForPilot()
    if (draft && scenes.has(draft.pool)) $('#releasePool').value = draft.pool
    $('#selfReportMode').checked = draft?.selfReport ?? Boolean(saved?.self_reported)
    displayMethod()
    $('#savedRelease').textContent = !saved
      ? 'No round saved yet.'
      : saved.invalid
        ? 'Previous selection needs review.'
        : saved.owner_clips
          ? 'Published round · ' +
            saved.round_size +
            ' per listener from ' +
            saved.pool_size +
            ' clips. Phone tests stay separate from public votes.'
          : 'Last saved · ' +
            saved.round_size +
            ' per listener from ' +
            saved.pool_size +
            ' clips · ' +
            new Date(saved.updated_at).toLocaleString()
    if (saved?.self_reported) $('#savedRelease').textContent += ' · Self-reported language'
    if (!saved?.owner_clips) {
      $('#selectionHint').textContent =
        'Private pilots can include active, owner-reviewed direct recordings. Public voting requires separate approval.'
      if (saved?.check_count && !desk.pilots?.includes(saved.language))
        $('#savedRelease').textContent += ' · Phone access is not configured yet.'
    }
    releaseItems()
    if (!saved?.owner_clips && !draft && saved?.private_clips) {
      for (const box of $('#releaseItems').querySelectorAll('input'))
        box.checked = saved.private_clips.includes(box.value)
      $('#releaseItems').onchange()
    }
    if (!saved?.owner_clips && draft && draft.pool === $('#releasePool').value) {
      for (const box of $('#releaseItems').querySelectorAll('input'))
        box.checked = draft.selected.has(box.value)
      $('#releaseItems').onchange()
    }
  }
  // Generate the QR locally. Keep the invitation out of the address bar, logs and DOM at rest.
  async function openPhonePilot() {
    const lang = location.hash.match(/^#pilot-([a-z]{2})$/)?.[1]
    if (!lang || $('#work').hidden || !data.languages[lang + '-IN']) return
    $('#releaseLang').value = lang + '-IN'
    await show('languages')
    if (location.hash !== '#pilot-' + lang || tab !== 'languages') return
    $('[data-panel=launchPanel]').click()
    const card = $('#liveCards [data-language="' + lang + '"]')
    ;(card || $('#launchPanel')).scrollIntoView({ block: 'center' })
  }
  window.addEventListener('hashchange', openPhonePilot)
  $('#showPilot').onclick = async () => {
    const btn = $('#showPilot'),
      dialog = $('#phonePilot'),
      canvas = $('#pilotCode')
    const lang = $('#releaseLang').value,
      manual = $('#pilotManual')
    btn.disabled = true
    try {
      const { matrix, link, size } = await api('pilot/' + lang.slice(0, 2), {})
      if (lang !== $('#releaseLang').value || $('#launchPanel').hidden || tab !== 'languages')
        return
      $('#pilotTitle').textContent = data.languages[lang].name + ' · Private phone test'
      const selfReport = desk.releases.find((r) => r.language === lang.slice(0, 2))?.self_reported
      $('#pilotSummary').textContent =
        'Scan with your phone camera. ' +
        (selfReport
          ? 'Confirm your language, then listen to '
          : 'Answer two listening questions, then listen to ') +
        size +
        ' clips.'
      const scale = 6,
        ctx = canvas.getContext('2d')
      canvas.width = canvas.height = matrix.length * scale
      ctx.fillStyle = 'white'
      ctx.fillRect(0, 0, canvas.width, canvas.height)
      ctx.fillStyle = 'black'
      matrix.forEach((row, y) =>
        row.forEach((bit, x) => {
          if (bit) ctx.fillRect(x * scale, y * scale, scale, scale)
        }),
      )
      const copy = $('#copyPilot')
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(link)
          if (dialog.open) $('#pilotStatus').textContent = 'Private link copied.'
        } catch {
          if (!dialog.open) return
          manual.value = link
          manual.hidden = false
          manual.select()
          $('#pilotStatus').textContent = 'Copy the selected private link.'
        }
      }
      dialog.showModal()
      const timeout = setTimeout(() => dialog.close(), 120000)
      dialog.onclose = () => {
        clearTimeout(timeout)
        canvas.width = canvas.height = 0
        manual.hidden = true
        manual.value = ''
        copy.onclick = null
        dialog.onclose = null
        $('#pilotStatus').textContent = ''
      }
    } finally {
      btn.disabled = false
    }
  }
  $('#hidePilot').onclick = () => $('#phonePilot').close()
  window.addEventListener('pagehide', () => $('#phonePilot').close())
  function roundInfo(count) {
    const requested = Number($('#roundSize').value)
    const size = $('#releasePool').value ? Math.min(count, requested) : requested
    return { size, needed: Math.max(0, Math.max(1, size) - count) }
  }
  function describeRound(count) {
    const { size, needed } = roundInfo(count)
    $('#roundSummary').textContent =
      needed > 0
        ? 'Select ' + quantity(needed, 'more clip') + ' to prepare this round.'
        : ($('#selfReportMode').checked
            ? 'Listeners confirm their language, then hear '
            : 'Each listener hears two short checks, then ') +
          quantity(size, 'clip') +
          ' from ' +
          count +
          ' selected.'
    const live = desk.releases.find(
      (r) => r.language === $('#releaseLang').value.slice(0, 2),
    )?.owner_clips
    $('#release').disabled =
      !data.remote || checkRecorder.busy || needed > 0 || count > 100 || !!live
    $('#localPilotHint').hidden = !!data.remote
    if (live)
      $('#roundSummary').textContent =
        'The published selection is locked. Use Test on phone for a separate test session.'
    if (count > 100) $('#roundSummary').textContent = 'Choose up to 100 recordings.'
  }
  $('#roundSize').onchange = () => describeRound(checked($('#releaseItems')).length)
  function releaseItems() {
    const lang = $('#releaseLang').value
    const live = desk.releases.find((r) => r.language === lang.slice(0, 2))?.owner_clips
    if (live) {
      const list = $('#releaseItems')
      checklist(
        list,
        clips.filter((c) => live.includes(c.id)),
        describeRound,
      )
      for (const input of list.querySelectorAll('input')) input.checked = true
      list.onchange()
      for (const button of list.querySelectorAll('button')) button.hidden = true
      for (const input of list.querySelectorAll('input')) input.disabled = true
      return
    }
    checklist(
      $('#releaseItems'),
      clips.filter(
        (c) =>
          c.language === lang &&
          c.active &&
          ['studio', 'audition'].includes(c.source) &&
          c.status === 'ready' &&
          c.duration <= 30 &&
          emotions.includes(c.intended_emotion) &&
          !/[<[]/.test(c.sentence) &&
          (c.scene_id || '') === $('#releasePool').value &&
          (!c.draft_id ||
            desk.drafts.some(
              (d) =>
                d.id === c.draft_id &&
                d.revision === c.draft_revision &&
                d.english_reviewed &&
                d.native_reviewed,
            )) &&
          ((c.reviewed &&
            !c.draft_id &&
            !c.scene_id &&
            !desk.items.some((x) => x.target === c.id && x.decision === 'revise')) ||
            (c.source === 'studio' &&
              ((lang === 'ta-IN' && c.reviewed) ||
                desk.items.find((x) => x.target === c.id && x.decision)?.decision === 'approved'))),
      ),
      describeRound,
    )
  }
  $('#releaseLang').onchange = () => {
    if (desk) releasePool()
  }
  function displayMethod() {
    const enabled =
      desk.self_report_languages?.includes($('#releaseLang').value.slice(0, 2)) &&
      !$('#releasePool').value
    $('#selfReportLabel').hidden = !enabled
    if (!enabled) $('#selfReportMode').checked = false
    $('#checkedMode').hidden = $('#selfReportMode').checked
  }
  $('#selfReportMode').onchange = () => {
    checkRecorder.pause()
    displayMethod()
    describeRound(checked($('#releaseItems')).length)
  }
  $('#releasePool').onchange = () => {
    displayMethod()
    releaseItems()
  }
  $('#release').onclick = async () => {
    if (checkRecorder.busy) return message('Stop recording before saving.')
    const ids = checked($('#releaseItems'))
    const { size, needed } = roundInfo(ids.length)
    if (needed > 0 || ids.length > 100) return message('Check the number of selected recordings.')
    const self_reported = $('#selfReportMode').checked
    if (!self_reported && !$('#humanOK').checked)
      return message('Confirm that a fluent speaker reviewed the language checks.')
    const per_listener = Number($('#roundSize').value),
      reuse_checks = !self_reported && $('#reuseChecks').checked
    const language = $('#releaseLang').value.slice(0, 2),
      scene = $('#releasePool').value || null
    const save = $('#release')
    const controls = $('#launchPanel')
    controls.inert = true
    save.disabled = true
    try {
      const listening_id =
        !self_reported && $('#hostedChecks').checked ? $('#hostedChecks').value : undefined
      const checks =
        self_reported || reuse_checks || listening_id ? null : await checkEditor.readAll()
      if (
        !confirm(
          'Replace the private ' +
            language +
            ' selection? Each listener ' +
            (self_reported ? 'confirms their language and hears ' : 'gets two checks and ') +
            size +
            ' of ' +
            ids.length +
            ' clips.',
        )
      )
        return
      save.textContent = 'Saving privately…'
      await api('release', {
        language,
        listening_id,
        per_listener,
        reuse_checks,
        checks,
        ids,
        human_reviewed: !self_reported,
        ...(self_reported ? { self_reported } : {}),
        scene,
      })
      if (!self_reported && !reuse_checks && !listening_id) {
        checkEditor.clearCurrent()
      }
      message('Saved private selection. Launch permissions are unchanged.')
      await refreshDesk()
    } finally {
      controls.inert = false
      save.textContent = 'Save private selection'
      describeRound(checked($('#releaseItems')).length)
    }
  }

  return { renderPublications, releasePool, openPhonePilot, describeRound }
})()
