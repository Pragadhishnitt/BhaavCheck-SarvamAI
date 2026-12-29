'use strict'
const guide = document.getElementById('how')
document.getElementById('guide').addEventListener('click', (event) => {
  if (!guide.showModal) return
  event.preventDefault()
  guide.showModal()
})
document.getElementById('close').onclick = () => {
  if (guide.open) guide.close()
  else location.hash = ''
}
guide.addEventListener('click', (event) => {
  if (event.target !== guide) return
  const box = guide.getBoundingClientRect()
  if (
    event.clientX < box.left ||
    event.clientX > box.right ||
    event.clientY < box.top ||
    event.clientY > box.bottom
  )
    guide.close()
})
