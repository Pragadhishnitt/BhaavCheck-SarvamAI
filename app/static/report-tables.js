'use strict'

// Tabular evidence, including the fallback report without a research workbench.
function table(parent, heading, rows, keys) {
  const wrap = node('div', '', 'panel reportBlock'),
    scroller = node('div', '', 'scrollTable')
  wrap.append(node('h2', heading))
  if (!rows.length) wrap.append(node('p', 'No data in this selection yet.'))
  else {
    const t = node('table'),
      tr = t.createTHead().insertRow(),
      body = t.createTBody()
    t.setAttribute('aria-label', heading)
    for (const k of keys) tr.append(node('th', title(k.replaceAll('_', ' '))))
    for (const r of rows) {
      const row = body.insertRow()
      for (const k of keys) {
        const cell = row.insertCell()
        cell.textContent = r[k] == null ? '—' : r[k] + (k === 'recognition' ? '%' : '')
        if (k === 'caution' && r[k]) cell.className = 'caution'
      }
    }
    scroller.tabIndex = 0
    scroller.setAttribute('role', 'region')
    scroller.setAttribute('aria-label', heading)
    scroller.append(t)
    wrap.append(scroller)
  }
  parent.append(wrap)
}
function researchBrief(box, b) {
  const panel = node('div', '', 'panel')
  panel.append(
    node(
      'small',
      'Offline analysis · cleared public studies · selection through ' +
        new Date(b.captured_at).toLocaleString() +
        ' · ' +
        b.language +
        ' / ' +
        b.audience,
    ),
    node('h3', 'Which target was most often heard as another emotion?'),
  )
  for (const row of b.evidence) {
    if (!b.leaders.includes(row.ref)) continue
    const detail = node('details')
    detail.append(
      node(
        'summary',
        row.target +
          ' · ' +
          row.confused +
          ' of ' +
          row.votes +
          ' votes (' +
          ((100 * row.confused) / row.votes).toFixed(1) +
          '%) · ' +
          row.sessions +
          ' sessions',
      ),
      node(
        'p',
        Object.entries(row.heard)
          .map(([k, n]) => (k === 'unsure' ? 'Can’t tell' : k) + ' ' + n)
          .join(' · '),
      ),
      node('small', 'Evidence ' + row.ref),
    )
    panel.append(detail)
  }
  panel.append(
    node('p', b.next),
    node(
      'small',
      'All votes count in the denominator. “Can’t tell” is separate from choosing another emotion. Sessions can contain repeated votes across takes. Wording and speaker mix may differ.',
    ),
  )
  box.append(panel)
}
function renderTables(box, r) {
  const cards = node('div', '', 'fields metrics')
  for (const [heading, value] of Object.entries({
    Sessions: r.total.listeners,
    Votes: r.total.votes,
    Recognition: r.total.votes ? r.total.recognition + '%' : '—',
  })) {
    const metric = node('div', '', 'panel')
    metric.append(node('small', heading), node('h2', String(value)))
    cards.append(metric)
  }
  box.replaceChildren(
    cards,
    node(
      'p',
      r.total.votes
        ? r.total.caution
        : 'No eligible votes yet. Pilot responses, owner reviews and scenes stay separate.',
    ),
  )
  if (r.method)
    box.prepend(
      node(
        'p',
        r.method === 'self_reported'
          ? 'Self-reported language understanding · No scored checks. These votes are analysed separately.'
          : 'Listening checks · Each included listener passed two questions.',
      ),
    )
  if (r.brief) researchBrief(box, r.brief)
  const summary = ['group', 'listeners', 'votes', 'recognition', 'caution']
  if (r.evidence.length)
    table(box, 'Takes to investigate · ' + minLabel(r), r.evidence, [
      'request_id',
      'language',
      'intended_emotion',
      'alternative',
      'heard',
      'recognition',
      'listeners',
      'votes',
      'robotic',
      'wrong_word',
    ])
  table(box, 'Intended emotion → heard emotion', r.confusion, [
    ...summary,
    ...emotions,
    'unsure',
    'robotic',
    'wrong_word',
  ])
  table(box, 'Language and voice', r.voices, summary)
  table(box, 'Playback device', r.devices, summary)
  table(box, 'Matched passages by sentence count', r.fading, summary)
  const g = r.generation
  box.append(
    node(
      'p',
      g.total +
        ' study takes · ' +
        g.errors +
        ' failures · ' +
        g.warnings +
        ' with warnings · ' +
        g.missing +
        ' missing-word flags · ' +
        (g.latency ?? '—') +
        ' ms mean latency. Generation metrics include all listener groups.',
    ),
  )
  table(box, 'Per-take evidence', r.takes, [
    'experiment',
    'take_no',
    'intended_emotion',
    'listeners',
    'votes',
    'recognition',
    'caution',
    'robotic',
    'wrong_word',
    'request_id',
    'prediction',
    'probabilities',
    'warnings',
    'missing_words_flag',
    'latency_ms',
    'error',
  ])
  table(box, 'Public session quality · all listener groups', r.quality, [
    'study_language',
    'quality_status',
    'reason',
    'sessions',
  ])
  for (const h of r.held) {
    const row = node('div', '', 'panel tools')
    row.append(
      node(
        'strong',
        h.study_language + ' · ' + h.early_attempts + ' early attempts · ' + h.id.slice(0, 8),
      ),
    )
    for (const value of ['cleared', 'excluded'])
      row.append(
        button(value === 'cleared' ? 'Clear' : 'Exclude', async () => {
          if (!confirm('Mark this session ' + value + '?')) return
          await api('quality/' + h.id + '?decision=' + value, {})
          await findings()
        }),
      )
    box.append(row)
  }
}
