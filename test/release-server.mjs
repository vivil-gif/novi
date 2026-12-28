// Plays the part of a release page on this PC: serves a folder, whole or in ranges, and remembers what was asked for.
import { createServer } from 'node:http'
import { createReadStream, statSync } from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import { setTimeout as sleep } from 'node:timers/promises'
export async function serve(dir) {
  const s = { requests: [], bytes: 0, slow: 0, down: false }
  const server = createServer((q, r) => {
    const name = path.basename(new URL(q.url, 'http://x').pathname), file = path.join(dir, name); s.requests.push({ name, headers: q.headers })
    let size; try { if (s.down) throw 0; size = statSync(file).size } catch { r.writeHead(s.down ? 503 : 404).end(); return }
    const m = /^bytes=(\d+)-(\d*)$/.exec(q.headers.range ?? ''), from = m ? +m[1] : 0, to = m && m[2] ? Math.min(+m[2], size - 1) : size - 1
    r.writeHead(m ? 206 : 200, { 'content-length': to - from + 1, 'accept-ranges': 'bytes', ...(m && { 'content-range': `bytes ${from}-${to}/${size}` }) })
    pipeline(createReadStream(file, { start: from, end: to }), async function* (parts) { for await (const d of parts) { if (name.endsWith('.exe')) s.bytes += d.length; if (s.slow) await sleep(s.slow); yield d } }, r).catch(() => {}) // the other side may hang up
  })
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok))
  return Object.assign(s, { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close() } })
}
