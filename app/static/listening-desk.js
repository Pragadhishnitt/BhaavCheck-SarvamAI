'use strict'

// Authenticated Studio only. Fetch a bearer link solely on an explicit copy.
const listeningDesk = (() => {
  let banks = [],
    loading = null,
    lastRender = ''
  const panel = $('#listeningPanel'),
    list = $('#listeningList'),
    hosted = $('#hostedChecks')
  const live = (r) =>
    r && ['waiting', 'started'].includes(r.status) && r.expires * 1000 > Date.now()
  const status = {
    waiting: 'Awaiting review',
    started: 'In progress',
    revoked: 'Revoked',
    expired: 'Expired',
    flagged: 'Needs work',
    verified: 'Verified',
  }
  function choiceForPilot() {
    const lang = $('#releaseLang').value.slice(0, 2)
    const review = banks.find((b) => b.language === lang)?.history[0]
    const id = review?.status === 'verified' ? review.id : ''
    $('#hostedLabel').hidden = !id
    if (hosted.value !== id) {
      hosted.checked = false
      hosted.value = id
      $('#humanOK').checked = false
    }
    $('#checkEditor').hidden = $('#reuseChecks').checked || hosted.checked
  }
  hosted.onchange = () => {
    checkRecorder.pause()
    if (hosted.checked) $('#reuseChecks').checked = false
    choiceForPilot()
    checkEditor.editorChanged()
  }
  $('#reuseChecks').addEventListener('change', () => {
    if ($('#reuseChecks').checked) hosted.checked = false
    choiceForPilot()
  })
  function invitation(bank, link) {
    return (
      'Hey! Could you check ' +
      bank.total +
      ' short ' +
      bank.name +
      ' clips for BhaavCheck, my hackathon project? ' +
      'Play each clip fully, answer the English question in digits and tap Clear. If anything’s unclear, choose Needs work and add a note. No need to guess.\n\n' +
      'Tap Save and finish at the end. Please keep this link private and skip the ' +
      bank.name +
      ' blind vote later. Thank you!\n\n' +
      link
    )
  }
  async function copy(bank, box, includeMessage) {
    const review = bank.history[0]
    const { link } = await api('listening/' + review.id + '/link', {})
    if (!box.isConnected || !live(review))
      return message('Review changed. Please check the current invitation.')
    const text = includeMessage ? invitation(bank, link) : link
    box.querySelector('textarea')?.remove()
    try {
      await navigator.clipboard.writeText(text)
      message(
        bank.name +
          (includeMessage ? ' message and link' : ' link') +
          ' copied. Share privately with one fluent reviewer.',
      )
    } catch {
      const input = node('textarea')
      input.readOnly = true
      input.rows = includeMessage ? 7 : 3
      input.ariaLabel =
        bank.name + (includeMessage ? ' private message and link' : ' private review link')
      input.value = text
      input.onblur = () => input.remove()
      box.append(input)
      input.focus()
      input.select()
      message('Copy the selected text. Share privately with one fluent reviewer.')
    }
  }
  function renderItems(review) {
    const details = node('details', '', 'listenDetails')
    details.append(
      node('summary', status[review.status] + ' · ' + review.count + ' of ' + review.items.length),
    )
    review.items.forEach((q, index) => {
      const row = node('div', '', 'listenItem')
      row.append(node('b', index + 1 + ' · ' + q.question))
      const text =
        q.status === 'waiting'
          ? 'Waiting for answer'
          : (q.status === 'matched' ? 'Matched' : 'Check this line') +
            ' · Received ' +
            (q.answer || 'no number') +
            ' · Expected ' +
            q.expected
      row.append(node('p', text, q.status === 'flagged' ? 'notice' : ''))
      if (q.note) row.append(node('p', q.note, 'reviewNote'))
      details.append(row)
    })
    return details
  }
  function action(text, work, style = 'link') {
    const control = button(
      text,
      async () => {
        control.disabled = true
        try {
          await work()
        } finally {
          control.disabled = false
        }
      },
      style,
    )
    return control
  }
  function render() {
    const verified = banks.filter((b) => b.history[0]?.status === 'verified').length
    $('#listeningCount').textContent = banks.length
      ? verified + ' of ' + banks.length + ' languages verified'
      : 'No hosted checks prepared.'
    const key = JSON.stringify(banks.map((b) => [b, !!live(b.history[0])]))
    if (key === lastRender) return
    lastRender = key
    const open = new Set(Array.from(list.querySelectorAll('details[open]'), (el) => el.dataset.id))
    list.replaceChildren()
    for (const bank of banks) {
      const row = node('article', '', 'panel listenRow'),
        head = node('div', '', 'between')
      const latest = bank.history[0],
        active = live(latest)
      const title = node('div'),
        tools = node('div', '', 'tools')
      row.id = 'listening-' + bank.language
      row.classList.toggle('highlight', location.hash === '#' + row.id)
      title.append(node('h3', bank.name))
      title.append(
        node(
          'p',
          active
            ? 'Expires ' +
                new Date(latest.expires * 1000).toLocaleString([], {
                  month: 'short',
                  day: 'numeric',
                  hour: 'numeric',
                  minute: '2-digit',
                })
            : latest
              ? 'Link closed'
              : 'Ready for a reviewer',
        ),
      )
      head.append(title, tools)
      row.append(head)
      if (active) {
        tools.append(action('Copy message + link', () => copy(bank, row, true), 'primary'))
        tools.append(action('Copy link', () => copy(bank, row, false), ''))
        tools.append(
          action('Revoke', async () => {
            if (
              !confirm('Close this ' + bank.name + ' invitation now? Saved responses will be kept.')
            )
              return
            await api('listening/' + latest.id + '/revoke', {})
            await refresh()
          }),
        )
      } else if (latest?.status === 'verified') {
        tools.append(
          action(
            'Prepare pilot',
            () => {
              $('#releaseLang').value = bank.language + '-IN'
              rounds.releasePool()
              $('[data-panel=launchPanel]').click()
              $('#selfReportMode').checked = false
              $('#selfReportMode').onchange()
              hosted.checked = true
              hosted.onchange()
            },
            'primary',
          ),
        )
      } else {
        tools.append(
          action(
            latest ? 'New link' : 'Create link',
            async () => {
              await api('listening/' + bank.language + '/create', {})
              await refresh()
              message('Private link ready. Copy it when you are ready to share.')
            },
            'primary',
          ),
        )
      }
      if (desk?.self_report_languages?.includes(bank.language)) {
        const saved = desk.releases.find((r) => r.language === bank.language)
        title.append(
          node(
            'small',
            saved?.self_reported
              ? 'Self-reported round · Separate from this review'
              : 'Ready to prepare a self-reported pilot',
          ),
        )
        tools.append(
          action(saved?.owner_clips ? 'View round' : 'Prepare self-reported pilot', () => {
            checkRecorder.pause()
            $('#releaseLang').value = bank.language + '-IN'
            rounds.releasePool()
            $('[data-panel=launchPanel]').click()
            if (!saved?.owner_clips) {
              $('#releasePool').value = ''
              $('#releasePool').onchange()
              $('#selfReportMode').checked = true
              $('#selfReportMode').onchange()
            }
          }),
        )
      }
      for (const review of bank.history) {
        const details = renderItems(review)
        details.dataset.id = review.id
        details.open = open.has(review.id)
        row.append(details)
      }
      list.append(row)
    }
  }
  async function refresh() {
    if (!data?.remote) {
      $('#listeningCount').textContent =
        'Listening reviews require Supabase storage. You can record and download private drafts in Prepare pilot.'
      $('#listeningRefresh').hidden = true
      return
    }
    if (loading) return loading
    loading = api('listening')
      .then((result) => {
        banks = result.banks
        render()
        choiceForPilot()
      })
      .catch((error) => {
        $('#listeningCount').textContent = 'Could not load reviews. Use Refresh reviews to retry.'
        throw error
      })
      .finally(() => {
        loading = null
      })
    return loading
  }
  setInterval(() => {
    if (!document.hidden && !panel.hidden && !$('#languages').hidden)
      refresh().catch(() => {
        $('#listeningCount').textContent = 'Refresh failed. Checking again shortly.'
      })
  }, 20000)
  async function openInvitation() {
    const id = location.hash.slice(1)
    if (!/^listening-[a-z]{2}$/.test(id) || $('#work').hidden) return
    show('languages')
    $('[data-panel=listeningPanel]').click()
    await refresh()
    const row = document.getElementById(id)
    if (location.hash !== '#' + id) return
    for (const card of list.children) card.classList.toggle('highlight', card === row)
    if (row && !panel.hidden) row.scrollIntoView({ block: 'center' })
  }
  window.addEventListener('hashchange', openInvitation)
  return { refresh, choiceForPilot, openInvitation }
})()
