'use strict'
async function guestUsage() {
  const banner = document.getElementById('guestUsage')
  if (!banner || (document.getElementById('login') && !window.guestCounterEnabled)) return
  try {
    const res = await fetch('/api/explore/usage')
    if (!res.ok) throw Error()
    const data = await res.json()
    banner.hidden = data.calls <= 50
    banner.textContent =
      'Past guest usage · ' +
      data.calls +
      ' previous 105B call attempts. Public investigations now use counts only.'
    return data
  } catch {
    banner.textContent =
      'Guest AI usage is temporarily unavailable. Check remaining Sarvam credits before running more investigations.'
    banner.hidden = false
  }
}
