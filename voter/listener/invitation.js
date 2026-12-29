'use strict'

// Review and pilot invitations are URL fragments. A different invitation in
// the same tab changes only the hash, so start a fresh page for the new item.
function readInvitation(field, slot) {
  const fromLink = () => new URLSearchParams(location.hash.slice(1)).get(field)
  window.addEventListener('hashchange', () => {
    if (fromLink() !== null) location.reload()
  })
  const key = fromLink()
  if (key !== null) history.replaceState(null, '', location.pathname + location.search)
  if (!slot) return ''
  try {
    if (key !== null) sessionStorage.setItem(slot, key)
    return key ?? sessionStorage.getItem(slot) ?? ''
  } catch {
    // Browsers with storage disabled can still use this invitation once.
    return key || ''
  }
}
