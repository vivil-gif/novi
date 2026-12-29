/* Runs the chat on this PC, for looking at it and testing it. Node stands in for Cloudflare: node:sqlite for its database, and its WebSockets and alarms are imitated.
   The same test also runs on Cloudflare's own runtime on GitHub. node chat/local.mjs [port] */
import { build } from 'esbuild'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { createRequire } from 'node:module'
import path from 'node:path'
const { wsServer } = createRequire(import.meta.url)('playwright-core/lib/utilsBundle')
const out = await build({ entryPoints: [path.join(import.meta.dirname, 'src/worker.js')], bundle: true, write: false, format: 'esm', loader: { '.html': 'text' }, plugins: [{ name: 'cloudflare', setup(b) { b.onResolve({ filter: /^cloudflare:/ }, () => ({ path: 'x', namespace: 'cf' })); b.onLoad({ filter: /.*/, namespace: 'cf' }, () => ({ contents: 'export class DurableObject { constructor(ctx, env) { this.ctx = ctx; this.env = env } }' })) } }] })
const sockets = new Set(), wss = new wsServer({ noServer: true })
class End { attach = null; serializeAttachment(a) { this.attach = structuredClone(a) } deserializeAttachment() { return structuredClone(this.attach) } send(s) { this.ws.send(s) } close(c, r) { sockets.delete(this); this.ws?.close(c, r) } }
globalThis.WebSocketPair = class { constructor() { this[0] = {}; this[1] = new End(); this[0].end = this[1] } }
const Real = globalThis.Response; globalThis.Response = class extends Real { constructor(b, i) { if (i?.webSocket) { super(null, { status: 200 }); this.webSocket = i.webSocket } else super(b, i) } static json(o, i) { return new Response(JSON.stringify(o), { ...i, headers: { 'content-type': 'application/json', ...i?.headers } }) } static redirect(u, s) { return new Response(null, { status: s, headers: { location: u } }) } }
const mod = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'))
const db = new DatabaseSync(process.env.DB ?? ':memory:'); let alarm = null, clock, running = false, desk
const set = () => { clearTimeout(clock); if (alarm !== null) clock = setTimeout(async () => { if (running) return; running = true; alarm = null; try { await desk.alarm() } catch (e) { console.error(e); alarm = Date.now() + 2000 } running = false; set() }, Math.max(0, alarm - Date.now())) }
const ctx = { storage: { sql: { exec: (q, ...a) => { if (!a.length && /;\s*\S/.test(q)) { db.exec(q); return { toArray: () => [] } } const rows = db.prepare(q).all(...a); return { toArray: () => rows } } }, getAlarm: async () => alarm, setAlarm: async (t) => { alarm = t; set() } }, acceptWebSocket: (s) => sockets.add(s), getWebSockets: () => [...sockets] }
const env = { SITE: 'http://localhost:4173', OWNER_EMAIL: 'owner@example.com', FROM: 'NOVI <support@example.com>', ...process.env }
env.DESK = { idFromName: (n) => n, get: () => desk }; desk = new mod.Desk(ctx, env)
const ask = async (q) => { const chunks = []; if (q.method === 'POST') for await (const c of q) chunks.push(c); return new Request('http://' + q.headers.host + q.url, { method: q.method, headers: Object.entries(q.headers).filter(([k]) => k !== 'connection'), body: q.method === 'POST' ? Buffer.concat(chunks) : undefined }) }
const port = +(process.argv[2] ?? 8787)
createServer(async (q, r) => { try { const a = await mod.default.fetch(await ask(q), env); r.writeHead(a.status, Object.fromEntries(a.headers)); r.end(Buffer.from(await a.arrayBuffer())) } catch (e) { console.error(e); r.writeHead(500).end() } })
  .on('upgrade', async (q, s, head) => { const a = await mod.default.fetch(new Request('http://' + q.headers.host + q.url, { headers: { origin: q.headers.origin ?? '', cookie: q.headers.cookie ?? '', upgrade: 'websocket' } }), env); if (!a.webSocket) return s.end(`HTTP/1.1 ${a.status} No\r\n\r\n`)
    wss.handleUpgrade(q, s, head, (ws) => { const e = a.webSocket.end; e.ws = ws; ws.on('message', (m) => desk.webSocketMessage(e, String(m))); ws.on('close', (c) => { sockets.delete(e); desk.webSocketClose(e, c) }) }) })
  .listen(port, '127.0.0.1', () => console.log('http://localhost:' + port))
