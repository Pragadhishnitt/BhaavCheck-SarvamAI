// Browser routes are intercepted. Use the actual server-rendered language labels and links.
const { execFileSync } = require('node:child_process')
const path = require('node:path')
const { codes, pages } = JSON.parse(
  execFileSync(process.env.TEST_PYTHON || 'python', [path.join(__dirname, 'listener.py')], {
    encoding: 'utf8',
    maxBuffer: 2 * 1024 * 1024,
  }),
)
function servePage(route) {
  const url = new URL(route.request().url())
  const body = pages[url.pathname + url.search]
  if (!body) throw new Error('Unexpected listener page ' + url.pathname)
  return route.fulfill({ body, contentType: 'text/html' })
}
module.exports = { codes, servePage }
