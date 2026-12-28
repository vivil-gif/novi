// Shows website/site on this PC only: http://localhost:4173
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
const root = path.join(import.meta.dirname, 'site'), type = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.txt': 'text/plain' }
createServer(async (q, r) => {
  let p = path.join(root, decodeURIComponent(new URL(q.url, 'http://x').pathname)); if (p.endsWith(path.sep)) p += 'index.html'; else if (!path.extname(p)) p += '.html' // as GitHub does
  try { if (!p.startsWith(root)) throw 0; const b = await readFile(p); r.writeHead(200, { 'content-type': type[path.extname(p)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(b) } catch { r.writeHead(404).end('Not found') }
}).listen(4173, '127.0.0.1', () => console.log('http://localhost:4173'))
