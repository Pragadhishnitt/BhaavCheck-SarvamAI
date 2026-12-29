'use strict'
const $ = (s) => document.querySelector(s),
  form = $('form'),
  audio = $('audio')
const token = readInvitation('invite', 'review')
async function call(operation, item = {}, extra = {}) {
  const response = await fetch('/api/review', {
    method: 'POST',
    cache: 'no-store',
    signal: AbortSignal.timeout?.(30000),
    headers: { 'Content-Type': 'application/json', 'X-Invitation': token || '' },
    body: JSON.stringify({ operation, target: item.target, kind: item.kind, ...extra }),
  })
  if (!response.ok) {
    if (response.status >= 500 || response.status === 429)
      throw Error('Review temporarily unavailable. Please try again.')
    throw Error(
      'This invitation may have expired or the item changed. Refresh or ask for a new link.',
    )
  }
  return operation === 'audio' ? response.blob() : response.json()
}
function warn(e) {
  $('#notice').textContent = e.message
  $('#notice').hidden = false
}
function releaseAudio() {
  audio.onended = audio.onerror = null
  audio.pause()
  if (audio.src) URL.revokeObjectURL(audio.src)
  audio.removeAttribute('src')
  audio.load()
}
const languageNames = new Intl.DisplayNames(['en'], { type: 'language' })
const retry = $('#retry')
async function display() {
  form.hidden = retry.hidden = $('#notice').hidden = $('#copyCheck').hidden = true
  releaseAudio()
  form.reset()
  $('h1').textContent = 'Language review'
  $('#intro').textContent = 'Loading your review…'
  try {
    await loadItem()
  } catch (error) {
    $('#intro').textContent = 'Couldn’t load the review.'
    warn(error)
    retry.hidden = false
  }
}
async function loadItem() {
  const { items, language } = await call('list')
  const code = language.slice(0, 2)
  const tag = code === 'od' ? 'or' : code
  const name = languageNames.of(tag)
  const item = items.find((x) => !x.decision)
  $('#position').textContent = name
  if (!item) {
    $('h1').textContent = 'Review complete'
    $('#intro').textContent =
      'No more items in this invitation. Your reviews are separate from listener votes.'
    return
  }
  const local = lexicon[code]
  $('#copyCheck').hidden = !local
  if (local)
    $('#copyCheck p').textContent =
      local.join(' · ') +
      ' — Happy / Sad / Angry / Fear / Neutral / Can’t tell. Include any wording issues in your notes.'
  const clip = item.kind === 'clip'
  $('#position').textContent = name + ' · ' + (items.indexOf(item) + 1) + ' of ' + items.length
  $('h1').textContent = clip ? 'Check this recording' : 'Check the wording'
  $('#intro').textContent = clip
    ? 'Check pronunciation, missing words and audio quality. Note weak emotion, but keep an intelligible recording even if it sounds different from the target.'
    : 'Check the meaning against the English reference, natural phrasing and emotional neutrality.'
  $('#reference').textContent = clip
    ? 'Requested emotion · ' + item.emotion
    : 'English reference · ' + item.reference
  $('h2').textContent = item.wording
  $('h2').lang = tag
  audio.hidden = !clip
  form.querySelectorAll('button').forEach((b) => (b.disabled = clip))
  if (clip) {
    audio.onerror = () => {
      warn(Error('Unable to play this recording. Try loading it again.'))
      retry.hidden = false
    }
    audio.src = URL.createObjectURL(await call('audio', item))
    audio.onended = () => form.querySelectorAll('button').forEach((b) => (b.disabled = false))
  }
  form.hidden = false
  form.onsubmit = async (e) => {
    e.preventDefault()
    if (form.inert || !e.submitter || e.submitter.disabled) return
    const decision = e.submitter.value,
      note = $('textarea').value.trim()
    if (decision === 'revise' && !note) return warn(Error('Please describe the change needed.'))
    form.inert = true
    try {
      await call('save', item, { decision, note })
      // Once saved, never resubmit this item if loading the next one fails.
      await display()
      window.scrollTo(0, 0)
    } catch (e) {
      warn(e)
    } finally {
      form.inert = false
    }
  }
}
retry.onclick = display
if (token) display()
else $('#intro').textContent = 'Open your private invitation link to start this review.'
