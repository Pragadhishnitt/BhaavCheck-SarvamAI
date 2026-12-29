'use strict'

// A queue entry is the current approved wording, never a placeholder recording.
const creationQueue = (() => {
  let entries = [],
    chosen = null,
    highlight = ''
  const list = $('#pendingList'),
    filter = $('#pendingLanguage'),
    search = $('#pendingSearch')
  const language = (d) => data.languages[d.language]
  const matches = (a, b) => a?.id === b?.id && a?.revision === b?.revision
  const noVoice = (d) => !language(d)?.voices.length
  const byId = (d) => entries.find((item) => matches(item, d))
  // Keep only the owner's selection on this device. Approvals always come from Studio.
  const planKey = (d) => 'bhaavcheck.setup.' + d.id + '.' + d.revision
  function savedPlan(d) {
    try {
      const plan = JSON.parse(localStorage.getItem(planKey(d)))
      if (
        !plan ||
        !Array.isArray(plan.emotions) ||
        !plan.emotions.length ||
        !plan.emotions.every((e) => emotions.includes(e)) ||
        !['1', '2', '3', '4', '5'].includes(plan.takes) ||
        !['passage', 'sentence'].includes(plan.placement) ||
        !['single', 'pair', 'mix'].includes(plan.mode)
      )
        return
      const width = plan.mode === 'single' ? 1 : 2
      if (
        plan.emotions.every((e) => {
          const voices = plan.voices[e]
          return (
            Array.isArray(voices) &&
            voices.length === width &&
            new Set(voices).size === width &&
            voices.every((v) => language(d).voices.includes(v))
          )
        })
      )
        return plan
    } catch {} // A blocked browser store or removed voice still allows a fresh setup.
  }
  function restorePlan(d) {
    const plan = savedPlan(d)
    $('#takes').value = plan?.takes || '3'
    for (const input of $('#emotions').querySelectorAll('input'))
      input.checked = plan ? plan.emotions.includes(input.value) : input.value === 'happy'
    if (!plan) return
    $('#voicePlan').value = plan.mode
    $('#placement').value = plan.placement
    if (plan.mode === 'mix') {
      for (const row of $('#voicePairs').children) {
        const voices = plan.voices[row.dataset.mood]
        if (voices) row.querySelectorAll('select').forEach((el, i) => (el.value = voices[i]))
      }
    } else {
      const [first, second] = plan.voices[plan.emotions[0]]
      $('#voice').value = first
      if (second) $('#secondVoice').value = second
    }
  }
  $('#savePlan').onclick = () => {
    if (!chosen || !chosen.pending_creation || chosen.stale || chosen.needs_changes || busy) return
    const params = preview()
    if ($('#savePlan').disabled) return
    const voices =
      params.pairs || Object.fromEntries(params.emotions.map((e) => [e, [params.voice]]))
    const plan = {
      voices,
      emotions: Object.keys(voices),
      takes: $('#takes').value,
      mode: $('#voicePlan').value,
      placement: $('#placement').value,
    }
    try {
      localStorage.setItem(planKey(chosen), JSON.stringify(plan))
    } catch {
      return message('Could not save settings. Check browser storage for Studio.')
    }
    open(chosen)
    message('Setup saved in this browser. No audio generated.')
  }
  function selectPane(pending, archived = false) {
    archiveMode = archived
    $('#showArchive').setAttribute('aria-pressed', String(archived))
    $('#archiveNote').hidden = !archived
    $('#state').disabled = archived
    stopPlayback()
    $('#recordingPane').hidden = pending
    $('#pendingPane').hidden = !pending
    $('#showRecordings').setAttribute('aria-pressed', String(!pending && !archived))
    $('#showPending').setAttribute('aria-pressed', String(pending))
    if (pending) renderList()
  }
  function reviewBadge(d, unreviewed = 'Native review optional') {
    const label = d.stale
      ? 'Version changed'
      : d.needs_changes
        ? 'Changes requested'
        : d.native_reviewed
          ? '✓ Reviewed by a native speaker'
          : unreviewed
    const style = d.stale || d.needs_changes ? 'waiting' : d.native_reviewed ? 'verified' : ''
    return node('span', label, 'pill wordingReview ' + style)
  }
  function renderList() {
    list.replaceChildren()
    const q = search.value.trim().normalize('NFC').toLowerCase()
    const shown = entries.filter(
      (d) =>
        (!filter.value || filter.value === d.language) &&
        [language(d).name, language(d).native, d.wording, d.reference_text].some((text) =>
          text.normalize('NFC').toLowerCase().includes(q),
        ),
    )
    if (!shown.length) {
      const empty = node('div', '', 'panel pendingEmpty')
      empty.append(
        node('h3', entries.length ? 'No matching text' : 'Nothing waiting for creation'),
        node(
          'p',
          entries.length
            ? 'Try a different search or language.'
            : 'Approve an English comparison in Languages to add the translation here.',
        ),
      )
      if (entries.length)
        empty.append(
          button(
            'Clear filters',
            () => {
              filter.value = search.value = ''
              renderList()
            },
            'link',
          ),
        )
      else empty.append(button('Go to Languages', () => openTranslation(), 'link'))
      list.append(empty)
      return
    }
    for (const d of shown) {
      const card = node('article', '', 'panel pendingCard'),
        copy = node('div'),
        labels = node('div', '', 'tools')
      card.dataset.draft = d.id
      const name = node('b', language(d).name + ' · v' + d.revision)
      labels.append(name, reviewBadge(d))
      const wording = node('h3', d.wording)
      wording.lang = languageTag(d.language)
      copy.append(labels, wording, node('p', d.reference_text))
      const plan = savedPlan(d)
      if (plan && !d.needs_changes)
        copy.append(
          node(
            'p',
            'Saved setup · ' +
              quantity(plan.mode === 'single' ? 1 : 2, 'voice') +
              ' per emotion · ' +
              plan.emotions.map(title).join(', ') +
              ' · ' +
              quantity(Number(plan.takes), 'take') +
              ' each',
            'savedSetup',
          ),
        )
      if (noVoice(d))
        copy.append(
          node(
            'p',
            'Add a verified ' +
              language(d).name +
              ' voice to the private catalogue to generate audio.',
            'notice',
          ),
        )
      const actions = node('div', '', 'pendingActions')
      if (d.needs_changes)
        actions.append(button('Review wording', () => openTranslation(d), 'primary'))
      else {
        actions.append(button(plan ? 'Resume setup →' : 'Create →', () => configure(d), 'primary'))
        if (!d.native_reviewed)
          actions.append(button('Native review', () => openTranslation(d, true), 'link'))
      }
      card.append(copy, actions)
      if (d.id === highlight) {
        card.classList.add('selectedDraft')
        requestAnimationFrame(() => {
          if (card.isConnected) card.scrollIntoView({ block: 'nearest' })
        })
      }
      list.append(card)
    }
  }
  function sync(drafts) {
    entries = drafts.filter((d) => d.pending_creation && language(d))
    const prev = filter.value,
      langs = [...new Set(entries.map((d) => d.language))]
    filter.replaceChildren(
      new Option('All languages', ''),
      ...langs
        .sort((a, b) => data.languages[a].name.localeCompare(data.languages[b].name))
        .map((key) => new Option(data.languages[key].name, key)),
    )
    if (langs.includes(prev)) filter.value = prev
    $('#pendingCount').textContent = entries.length
    if (!$('#pendingPane').hidden) renderList()
    if (chosen) {
      const current = drafts.find((d) => matches(d, chosen))
      if (current?.english_reviewed && current.back_translation) chosen = current
      else chosen = { ...chosen, stale: true }
      draftInfo()
      preview()
    }
  }
  function open(d) {
    highlight = d?.id || ''
    filter.value = search.value = ''
    show('library')
    selectPane(true)
  }
  async function openTranslation(d, review = false) {
    await show('languages')
    if (tab !== 'languages') return
    if (d) {
      $('#sources').value = d.group_id
      displayGroup()
    }
    if (review) {
      $('#inviteLang').value = d.language
      $('#inviteKind').value = 'draft'
      assignment()
      $('[data-panel="invitePanel"]').click()
      const current = desk.drafts.find((x) => matches(x, d))
      const choice = Array.from($('#inviteItems').querySelectorAll('input')).find(
        (el) => el.value === d.id,
      )
      if (current && choice) choice.click()
      else message('This translation changed. Check its latest review status.')
    } else {
      $('[data-panel="draftPanel"]').click()
      if (d)
        Array.from($('#draftList').children)
          .find((el) => el.dataset.draft === d.id)
          ?.scrollIntoView({ block: 'center' })
    }
  }
  function draftInfo() {
    $('#draftInfo').hidden = !chosen
    $('#draftPlan').hidden = !chosen?.pending_creation || chosen.stale || chosen.needs_changes
    $('#language').disabled = $('#sentence').readOnly = !!chosen
    $('#sentenceVoice').hidden = !!chosen
    $('#sample').hidden = !!chosen || $('#language').value !== 'ta-IN'
    if (!chosen) return
    $('#reviewTranslation').hidden = chosen.stale || chosen.native_reviewed || chosen.needs_changes
    const label =
      language(chosen).name + ' · v' + chosen.revision + (chosen.stale ? '' : ' · English approved')
    $('#draftStatus').replaceChildren(label + ' ', reviewBadge(chosen))
    if (!chosen.native_reviewed && !chosen.stale && !chosen.needs_changes)
      $('#draftStatus').append(
        node('small', 'You can generate privately now. Native review is required for voting.'),
      )
  }
  function clear() {
    chosen = null
    draftInfo()
  }
  function configure(d) {
    if (busy) return message('Finish the current batch before preparing another.')
    clearDraft()
    selectLanguage(d.language)
    chosen = d
    $('#pair').value = ''
    $('#sentence').value = d.wording
    restorePlan(d)
    $('#stt').checked = false
    draftInfo()
    preview()
    show('new')
  }
  function blank() {
    if (!chosen) return
    clearDraft()
    $('#sentence').value = $('#pair').value = ''
    preview()
  }
  function blocker() {
    if (!chosen) return ''
    if (chosen.stale)
      return 'The translation changed. Open Languages to review its current version.'
    if (chosen.needs_changes) return 'A reviewer requested changes. Edit the wording in Languages.'
    return ''
  }
  function created(params) {
    if (!params.draft_id) return
    try {
      localStorage.removeItem(planKey({ id: params.draft_id, revision: params.draft_revision }))
    } catch {}
    const remaining = entries.filter(
      (d) => d.id !== params.draft_id || d.revision !== params.draft_revision,
    )
    clearDraft()
    $('#sentence').value = ''
    sync(remaining)
  }
  window.addEventListener('hashchange', () => {
    if (location.hash === '#pending-creation' && !$('#work').hidden) open()
  })
  $('#freshExperiment').addEventListener('click', blank)
  function openRecordings(archived) {
    if (archiveMode !== archived) resetFilters()
    selectPane(false, archived)
    render()
  }
  $('#showRecordings').onclick = () => openRecordings(false)
  $('#showArchive').onclick = () => openRecordings(true)
  $('#showPending').onclick = () => {
    highlight = ''
    selectPane(true)
  }
  $('#backToPending').onclick = () => open(chosen)
  $('#reviewTranslation').onclick = () => openTranslation(chosen, true)
  $('#editTranslation').onclick = () => openTranslation(chosen)
  $('#startBlank').onclick = blank
  $('#syncPending').onclick = async () => {
    const btn = $('#syncPending')
    btn.disabled = true
    try {
      const latest = await api('preparation')
      sync(latest.drafts)
      message('Creation queue updated.')
    } finally {
      btn.disabled = false
    }
  }
  search.oninput = filter.onchange = () => {
    highlight = ''
    renderList()
  }
  return {
    open,
    selectPane,
    sync,
    configure,
    clear,
    blocker,
    created,
    byId,
    reviewBadge,
    get selected() {
      return chosen
    },
    get count() {
      return entries.length
    },
  }
})()
