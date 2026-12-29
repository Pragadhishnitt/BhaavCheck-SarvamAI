'use strict'

// Both studios plot the same five requested emotions and six possible responses.
// Only the page-specific callback knows how to open the underlying evidence.
const emotionCharts = (() => {
  const ink = '#20223b'
  const label = (key) => (key === 'unsure' ? 'Can’t tell' : key[0].toUpperCase() + key.slice(1))
  const color = (group, key) =>
    group === key ? '#10634f' : key === 'unsure' ? '#54516b' : '#a83a15'
  const rate = (n, total) => ((100 * n) / total).toFixed(1) + '%'

  function shape(tag, attrs = {}, value) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag)
    for (const [key, val] of Object.entries(attrs)) node.setAttribute(key, val)
    if (value !== undefined) node.textContent = value
    return node
  }

  function mark(node, row, key, onInspect) {
    const n = row.heard[key]
    const desc =
      label(row.group) +
      ' heard as ' +
      label(key) +
      ' · ' +
      n +
      ' of ' +
      row.votes +
      ' · ' +
      rate(n, row.votes)
    node.setAttribute('aria-label', desc)
    node.setAttribute('role', 'button')
    node.setAttribute('tabindex', 0)
    node.append(shape('title', {}, desc))
    node.onclick = () => onInspect(row, key, n)
    node.onkeydown = (event) => {
      if (['Enter', ' '].includes(event.key)) {
        event.preventDefault()
        node.onclick()
      }
    }
  }

  function matrix(svg, rows, keys, { showRates, onInspect }) {
    for (const key of keys)
      svg.append(shape('text', { class: 'column', y: 22, 'text-anchor': 'middle' }, label(key)))
    rows.forEach((row, i) => {
      const y = 35 + i * 51
      svg.append(
        shape('text', { class: 'rowLabel', y: y + 19, 'text-anchor': 'end' }, label(row.group)),
        shape(
          'text',
          { class: 'rowLabel', y: y + 36, fill: '#635e70', 'text-anchor': 'end' },
          'n = ' + row.votes,
        ),
      )
      for (const key of keys) {
        const n = row.heard[key]
        const fraction = row.votes ? n / row.votes : 0
        const value = row.votes ? (showRates ? rate(n, row.votes) : n) : '—'
        const cell = shape('g', { class: 'cell' })
        // Keep dark text on pale cells and light text on saturated ones.
        const strong = fraction >= 0.5
        const opacity = strong ? 0.8 + 0.2 * fraction : 0.06 + 0.6 * Math.sqrt(fraction)
        cell.append(
          shape('rect', {
            y,
            height: 47,
            rx: 6,
            fill: color(row.group, key),
            'fill-opacity': opacity,
          }),
          shape(
            'text',
            {
              y: y + 28,
              'text-anchor': 'middle',
              fill: strong ? 'white' : ink,
              'font-weight': 600,
            },
            value,
          ),
        )
        if (row.votes) mark(cell, row, key, onInspect)
        svg.append(cell)
      }
    })
  }

  function flow(svg, rows, keys, { onInspect }) {
    const total = rows.reduce((sum, r) => sum + r.votes, 0)
    // Reserve 220 vertical units for votes and 100 for gaps on both sides.
    const unit = 220 / (total || 1)
    const right = shape('g', { class: 'responses' })
    svg.append(shape('text', { x: 98, y: 17, 'text-anchor': 'end' }, 'Requested'), right)
    right.append(shape('text', { x: 487, y: 17 }, 'Heard'))
    let end = 40
    const offsets = keys.map((key) => {
      const votes = rows.reduce((sum, r) => sum + r.heard[key], 0)
      const y = end,
        height = votes * unit
      right.append(
        shape('text', { x: 487, y: y + height / 2 + 4 }, label(key) + ' ' + votes),
        shape('rect', { x: 471, y, width: 7, height }),
      )
      end += height + 100 / (keys.length - 1)
      return y
    })
    let start = 40
    for (const row of rows) {
      const height = unit * row.votes
      svg.append(
        shape(
          'text',
          { x: 98, y: start + height / 2 + 4, 'text-anchor': 'end' },
          label(row.group) + ' ' + row.votes,
        ),
        shape('rect', { x: 107, y: start, width: 7, height }),
      )
      keys.forEach((key, j) => {
        const thickness = unit * row.heard[key]
        if (!thickness) return
        const a = start,
          b = offsets[j]
        const d = `M114 ${a} C270 ${a} 315 ${b} 471 ${b} V${b + thickness} C315 ${b + thickness} 270 ${a + thickness} 114 ${a + thickness} Z`
        const curve = shape('path', { d, fill: color(row.group, key), 'fill-opacity': 0.56 })
        mark(curve, row, key, onInspect)
        svg.append(curve)
        start += thickness
        offsets[j] += thickness
      })
      start += 100 / Math.max(1, rows.length - 1)
    }
  }

  // Resize existing elements so keyboard focus survives a resize. Flow labels
  // stay fixed in size while the ribbons shorten to accommodate a narrow panel.
  function fit(svg, available) {
    const isFlow = svg.classList.contains('flow')
    const width = Math.min(isFlow ? 615 : 585, Math.max(isFlow ? 345 : 364, Math.round(available)))
    svg.setAttribute('viewBox', `0 0 ${width} ${isFlow ? 382 : 300}`)
    svg.setAttribute('width', width)
    if (isFlow) {
      const shift = 615 - width
      svg.querySelector('.responses').setAttribute('transform', `translate(${-shift} 0)`)
      const transform = `translate(114 0) scale(${(357 - shift) / 357} 1) translate(-114 0)`
      for (const path of svg.querySelectorAll('path')) path.setAttribute('transform', transform)
      return
    }
    const labels = svg.querySelectorAll('.column')
    const left = width < 460 ? 55 : 80
    const step = (width - left) / labels.length
    svg.setAttribute('font-size', Math.min(13, step / 4.7))
    const center = (i) => left + (i + 0.5) * step
    labels.forEach((el, i) => el.setAttribute('x', center(i)))
    for (const el of svg.querySelectorAll('.rowLabel')) el.setAttribute('x', left - 7)
    svg.querySelectorAll('.cell').forEach((cell, i) => {
      const x = center(i % labels.length)
      const rect = cell.querySelector('rect')
      rect.setAttribute('x', x - step / 2 + 2)
      rect.setAttribute('width', step - 4)
      cell.querySelector('text').setAttribute('x', x)
    })
  }

  function draw(rows, keys, options) {
    const svg = shape('svg', {
      height: options.flow ? 382 : 300,
      class: 'graphic heat ' + (options.flow ? 'flow' : 'matrix'),
      'font-family': 'system-ui',
      'font-size': 13,
      fill: ink,
      role: 'group',
      'aria-label': options.flow ? 'Flow from target to response' : 'Judgments by target',
    })
    if (options.flow) flow(svg, rows, keys, options)
    else matrix(svg, rows, keys, options)
    fit(svg, 615)
    new ResizeObserver(([entry]) => {
      if (entry.contentRect.width) fit(svg, entry.contentRect.width)
    }).observe(svg)
    return svg
  }

  async function exportImage(original, format, caption, source) {
    const svg = original.cloneNode(true)
    fit(svg, 615)
    const { width, height } = svg.viewBox.baseVal
    const fullHeight = height + 58
    svg.setAttribute('height', fullHeight)
    svg.setAttribute('viewBox', `0 0 ${width} ${fullHeight}`)
    svg.prepend(shape('rect', { width, height: fullHeight, fill: '#fffefa' }))
    svg.append(
      shape('line', { x1: 8, x2: width - 8, y1: height, y2: height, stroke: '#dddbe0' }),
      shape('text', { x: 8, y: height + 21 }, caption),
      shape('text', { x: 8, y: height + 42, fill: '#625e73', 'font-size': 11 }, source),
    )
    const file = new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml' })
    if (format === 'svg') return file
    const image = new Image(),
      url = URL.createObjectURL(file)
    try {
      image.src = url
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = width * 3
      canvas.height = fullHeight * 3
      canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
      if (!blob) throw Error('Could not export the chart. Try SVG instead.')
      return blob
    } finally {
      URL.revokeObjectURL(url)
    }
  }

  return { draw, exportImage }
})()
