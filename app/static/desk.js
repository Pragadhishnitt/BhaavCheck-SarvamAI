'use strict'
// Translation, wording approval and invitations for fluent reviewers.
let desk,
  draftId = null,
  draftRevision = null,
  group
function languageOptions(el, all = false) {
  const prev = el.value
  el.replaceChildren()
  if (all) {
    el.add(new Option('All · Listening checks', 'all'))
    el.add(new Option('All · Self-reported', 'self'))
  }
  for (const [key, v] of Object.entries(data.languages))
    el.add(
      new Option(
        v.name === v.native ? v.name : v.name + ' · ' + v.native,
        all ? key.slice(0, 2) : key,
      ),
    )
  if (prev) el.value = prev
}
function selectLanguage(lang) {
  $('#language').value = lang
  const names = data.languages[lang].voices
  $('#voice').replaceChildren(...names.map((v) => new Option(voiceName(v), v)))
  if (!names.length) $('#voice').add(new Option('Configure a verified voice first', ''))
  configureVoices(lang)
  $('#sentence').lang = languageTag(lang)
  $('#sample').hidden = lang !== 'ta-IN'
  $('#sentence').placeholder =
    lang === 'ta-IN'
      ? 'தமிழில் ஒரு வாக்கியத்தை எழுதுங்கள்…'
      : 'Enter one line in ' + data.languages[lang].name
  $('#cue').textContent = ''
}
function configureLanguages() {
  for (const el of [
    '#language',
    '#sourceLang',
    '#inviteLang',
    '#releaseLang',
    '#studyLanguage',
    '#sceneLang',
  ])
    if ($(el)) languageOptions($(el), el === '#studyLanguage')
  setupTextDictation()
  $('#sourceLang').onchange()
  selectLanguage($('#language').value)
}
function clearDraft() {
  creationQueue.clear()
  draftId = null
  draftRevision = null
  $('#draftStatus').textContent = $('#cue').textContent = ''
}
$('#sentence').addEventListener('input', clearDraft)
$('#sample').addEventListener('click', clearDraft)
$('#language').onchange = () => {
  clearDraft()
  selectLanguage($('#language').value)
  preview()
}
let checkingWording = false
$('#prism').onclick = async () => {
  const sentence = $('#sentence').value.trim(),
    language = $('#language').value
  if (
    !sentence ||
    !(await confirmCost(
      'Screen this text?',
      sentence + '\nUp to 1 Prism call. No audio or emotion is sent.',
      'Run check',
    ))
  )
    return
  checkingWording = true
  $('#prism').disabled = true
  try {
    const r = await api('cue', { sentence, language, confirm_calls: 1 })
    if ($('#sentence').value.trim() === sentence && $('#language').value === language)
      $('#cue').textContent =
        'Word cue · ' +
        r.prediction +
        ' — ' +
        Object.entries(JSON.parse(r.probabilities))
          .map(([k, v]) => k + ' ' + Math.round(100 * v) + '%')
          .join(' · ')
  } finally {
    checkingWording = false
    preview()
  }
}
for (const b of document.querySelectorAll('#deskTabs button'))
  b.onclick = () => {
    checkRecorder.pause()
    if (['listeningPanel', 'launchPanel'].includes(b.dataset.panel)) listeningDesk.refresh()
    for (const el of document.querySelectorAll('#deskTabs button')) {
      $('#' + el.dataset.panel).hidden = el !== b
      el.classList.toggle('selected', el === b)
      el.setAttribute('aria-pressed', el === b)
    }
  }
async function refreshDesk(id = $('#sources').value) {
  desk = await api('preparation')
  creationQueue.sync(desk.drafts)
  $('#products').textContent =
    'Live preparation tools · ' + (desk.enabled.join(', ') || 'none enabled')
  updateSourceAction()
  $('#sources').disabled = !desk.sources.length
  $('#sources').replaceChildren(
    ...(desk.sources.length
      ? desk.sources.map((s) => new Option(s.original.slice(0, 80), s.id))
      : [new Option('No saved lines yet', '')]),
  )
  if (desk.sources.some((s) => s.id === id)) $('#sources').value = id
  displayGroup()
  assignment()
  rounds.renderPublications()
  rounds.releasePool()
  if (!$('#listeningPanel').hidden || !$('#launchPanel').hidden) listeningDesk.refresh()
  renderInvitations()
}
function renderInvitations() {
  const byClip = new Map(clips.map((c) => [c.id, c]))
  const byDraft = new Map(desk.drafts.map((d) => [d.id, d]))
  const byInvite = new Map()
  for (const item of desk.items) {
    if (!byInvite.has(item.invite)) byInvite.set(item.invite, [])
    byInvite.get(item.invite).push(item)
  }
  $('#inviteHistory').replaceChildren()
  for (const inv of desk.invites) {
    const box = node('div', '', 'panel stack'),
      expired = inv.revoked || inv.expires * 1000 < Date.now()
    box.append(
      node(
        'b',
        inv.language +
          ' · ' +
          (expired ? 'Closed' : 'Expires ' + new Date(inv.expires * 1000).toLocaleString()),
      ),
    )
    for (const x of byInvite.get(inv.digest) || []) {
      const c = byClip.get(x.target)
      const draft = byDraft.get(x.target)
      const wording = draft?.revision === x.revision ? draft?.wording : ''
      box.append(
        node(
          'p',
          (c
            ? c.sentence + ' · Take ' + c.take_no
            : wording || 'Earlier revision · v' + x.revision) +
            ' · ' +
            (x.decision || 'Pending') +
            ' ' +
            (x.note || ''),
        ),
      )
    }
    if (!expired)
      box.append(
        button(
          'Revoke link',
          async () => {
            await api('invitations/' + inv.digest + '/revoke', {})
            await refreshDesk()
          },
          'link',
        ),
      )
    $('#inviteHistory').append(box)
  }
}
$('#syncDesk').onclick = () => refreshDesk()
let savingSource = false
function updateSourceAction() {
  const needsTranslation = $('#sourceLang').value !== 'en-IN'
  const unavailable = needsTranslation && !desk?.enabled.includes('MAYURA')
  const field = $('#sourceText')
  field.setCustomValidity(/[<>\r\n]/.test(field.value) ? 'Enter one line without tags.' : '')
  $('#addSource').disabled = savingSource || unavailable || !field.value.trim()
  $('#sourceHint').hidden = !unavailable
}
$('#sourceText').oninput = updateSourceAction
$('#sourceLang').onchange = () => {
  const lang = $('#sourceLang').value
  $('#sourceText').lang = languageTag(lang)
  updateSourceAction()
  $('#addSource').textContent = lang === 'en-IN' ? 'Save source' : 'Get English reference'
}
$('#addSource').onclick = async () => {
  if (!$('#sourceText').reportValidity()) return
  const language = $('#sourceLang').value,
    original = $('#sourceText').value
  const count = Number(language !== 'en-IN')
  if (
    count &&
    !(await confirmCost(
      'Create reference?',
      original + '\n1 Mayura call to English.',
      'Use credits',
    ))
  )
    return
  savingSource = true
  updateSourceAction()
  try {
    const source = await api('sources', { language, original, confirm_calls: count })
    // Keep any newer edit made while the translation was in flight.
    if ($('#sourceLang').value === language && $('#sourceText').value === original)
      $('#sourceText').value = ''
    await refreshDesk(source.id)
  } finally {
    savingSource = false
    updateSourceAction()
  }
}
$('#sources').onchange = displayGroup
function displayGroup() {
  group = desk.sources.find((s) => s.id === $('#sources').value)
  $('#referenceBox').hidden = !group
  $('#draftList').replaceChildren()
  $('#original').textContent = group?.original || 'Save a source to start.'
  if (!group) return
  $('#englishRef').value = group.reference_text
  $('#useEnglish').disabled = !group.confirmed
  $('#confirmRef').textContent = group.confirmed
    ? 'Reference approved · save edits'
    : 'Approve reference'
  $('#targets').replaceChildren()
  for (const [lang, item] of Object.entries(data.languages)) {
    if (lang === group.language || lang === 'en-IN') continue
    const el = choice(lang, false)
    el.lastChild.textContent = item.name
    $('#targets').append(el)
  }
  for (const d of desk.drafts.filter((d) => d.group_id === group.id)) {
    const box = node('div', '', 'panel stack'),
      grid = node('div', '', 'compare'),
      text = node('textarea')
    box.dataset.draft = d.id
    text.value = d.wording
    text.lang = languageTag(d.language)
    text.ariaLabel = data.languages[d.language].name + ' target draft'
    box.append(node('h2', data.languages[d.language].name + ' · v' + d.revision))
    for (const [key, val] of [
      ['Original', group.original],
      ['English reference', group.reference_text],
      ['Target draft', text],
      ['Back-translation', d.back_translation || 'Stale · select this language above to retry'],
    ]) {
      const col = node('div')
      col.append(node('b', key), typeof val === 'string' ? node('p', val) : val)
      grid.append(col)
    }
    const status = node('div', '', 'tools')
    status.append(
      node('span', 'English ' + (d.english_reviewed ? 'approved' : 'pending')),
      creationQueue.reviewBadge(d),
    )
    if (d.pending_creation) status.append(node('small', 'In Library → Pending creation'))
    box.append(grid, status)
    const save = button('Save changes', async () => {
      await api('drafts/' + d.id, { value: text.value, revision: d.revision }, 'PUT')
      await refreshDesk()
    })
    save.disabled = true
    const approve = button('Approve English comparison', async () => {
      approve.disabled = true
      try {
        await api(
          'drafts/' + d.id,
          { value: text.value, confirmed: true, revision: d.revision },
          'PUT',
        )
        await refreshDesk(d.group_id)
        if (creationQueue.byId(d))
          message(data.languages[d.language].name + ' added to Library → Pending creation.')
      } finally {
        if (approve.isConnected) text.oninput()
      }
    })
    const use = button(
      d.pending_creation ? 'View in Library →' : 'Create more takes',
      () => {
        if (d.pending_creation) creationQueue.open(d)
        else creationQueue.configure(d)
      },
      'primary',
    )
    use.hidden = !d.english_reviewed || !d.back_translation
    text.oninput = () => {
      const edited = text.value !== d.wording
      save.disabled = !edited
      approve.disabled = edited || d.english_reviewed || !d.back_translation
      use.disabled = edited || (!d.pending_creation && d.needs_changes)
    }
    text.oninput()
    const tools = node('div', '', 'tools')
    tools.append(save, approve, use)
    box.append(tools)
    $('#draftList').append(box)
  }
  estimate()
}
$('#useEnglish').onclick = () => {
  if (!group.confirmed || group.reference_text !== $('#englishRef').value) return
  clearDraft()
  selectLanguage('en-IN')
  $('#pair').value = ''
  $('#sentence').value = group.reference_text
  preview()
  show('new')
}
function estimate() {
  $('#useEnglish').disabled = !group.confirmed || group.reference_text !== $('#englishRef').value
  const langs = checked($('#targets'))
  let forward = 0,
    back = 0
  for (const lang of langs) {
    const d = desk.drafts.find((x) => x.group_id === group.id && x.language === lang)
    forward += Number(!d)
    back += Number(!d?.back_translation)
  }
  $('#calls').textContent =
    forward +
    ' forward + ' +
    back +
    ' English back-translation = ' +
    (forward + back) +
    (forward + back === 1 ? ' Mayura call' : ' Mayura calls')
  const available = desk.enabled.includes('MAYURA')
  if (!available) $('#calls').textContent += ' · Translation is off in Studio settings.'
  $('#translate').disabled =
    !available ||
    !group.confirmed ||
    $('#englishRef').value !== group.reference_text ||
    (!forward && !back)
  return { languages: langs, revision: group.revision, confirm_calls: forward + back }
}
$('#targets').onchange = $('#englishRef').oninput = estimate
$('#confirmRef').onclick = async () => {
  if (!confirm('Approve this English reference? Edits reset approval for every dependent draft.'))
    return
  await api(
    'sources/' + group.id,
    { revision: group.revision, value: $('#englishRef').value, confirmed: true },
    'PUT',
  )
  await refreshDesk()
}
$('#translate').onclick = async () => {
  const body = estimate(),
    id = group.id
  if (!(await confirmCost('Translate selected lines?', $('#calls').textContent, 'Use credits')))
    return
  $('#translate').disabled = true
  try {
    const result = await api('sources/' + id + '/translate', body)
    if (result.failed.length)
      message('Retry only these languages: ' + result.failed.join(', '), true)
  } finally {
    await refreshDesk(id)
  }
}
function checklist(el, rows, onSelect) {
  el.replaceChildren()
  const count = node('b')
  const update = () => {
    const selected = checked(el).length
    count.textContent = selected + ' of ' + rows.length + ' selected'
    if (onSelect) onSelect(selected)
  }
  const actions = node('div', '', 'tools')
  function setAll(value) {
    for (const input of el.querySelectorAll('input')) input.checked = value
    update()
  }
  actions.append(count)
  if (rows.length)
    actions.append(
      button('Select all', () => setAll(true), 'link'),
      button('Clear', () => setAll(false), 'link'),
    )
  el.append(actions)
  for (const c of rows) {
    const row = choice(c.id, false)
    row.lastChild.textContent =
      c.wording ||
      [
        title(c.intended_emotion),
        voiceName(c.voice),
        'Take ' + c.take_no,
        isLong(c) ? 'Long' : '',
        c.sentence,
      ]
        .filter(Boolean)
        .join(' · ')
    el.append(row)
  }
  el.onchange = update
  update()
}
function assignment() {
  const language = $('#inviteLang').value
  $('#inviteLink').hidden = true
  checklist(
    $('#inviteItems'),
    $('#inviteKind').value === 'draft'
      ? desk.drafts.filter((x) => x.language === language && x.english_reviewed)
      : clips.filter(
          (c) =>
            c.source === 'studio' && c.active && c.status === 'ready' && c.language === language,
        ),
    (count) => {
      $('#invite').disabled = !data.remote || !count || count > 100
      $('#inviteHint').textContent = !data.remote
        ? 'Private links require Supabase storage.'
        : count > 100
          ? 'Choose up to 100 items.'
          : !count
            ? 'Select at least one item to create a link.'
            : ''
    },
  )
}
$('#inviteLang').onchange = $('#inviteKind').onchange = assignment
$('#invite').onclick = async () => {
  const panel = $('#invitePanel')
  if (panel.inert) return
  panel.inert = true
  try {
    const r = await api('invitations', {
      language: $('#inviteLang').value,
      kind: $('#inviteKind').value,
      ids: checked($('#inviteItems')),
    })
    await refreshDesk()
    $('#inviteLink').hidden = false
    $('#inviteLink').value = r.link
  } finally {
    panel.inert = false
  }
  $('#inviteLink').select()
}
