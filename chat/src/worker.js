/* NOVI's support chat. One Durable Object, the desk, keeps every conversation in its own database.
   A message is stored before the sender is told it was sent. Emails wait in the database too, and are tried again until they go out. */
import { DurableObject } from 'cloudflare:workers'
import inbox from './inbox.html'

const MIN = 60e3, DAY = 86400e3, KEEP = 180 * DAY, MAX = 4000
const EMAIL = /^[^\s@<>"',;:\\()[\]]{1,64}@[^\s@<>"',;:\\()[\]]+\.[^\s@<>"',;:\\()[\]]{2,}$/
const hex = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('')
const random = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')
const clean = (s, max) => (typeof s === 'string' ? s.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029]/g, '').trim().slice(0, max) : '')
const line = (s, max) => clean(s, max).replace(/\s+/g, ' ')
const html = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
class Refuse extends Error { constructor(status, code) { super(code); this.status = status } }

export default {
  async fetch(req, env) {
    const url = new URL(req.url)
    if (url.pathname === '/') return Response.redirect(env.SITE + '/support', 302)
    if (url.pathname === '/inbox' && req.method === 'GET') {
      const nonce = random()
      return new Response(inbox.replaceAll('%NONCE%', nonce), { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex', 'referrer-policy': 'no-referrer', 'x-content-type-options': 'nosniff', 'strict-transport-security': 'max-age=31536000',
        'content-security-policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; img-src data:; connect-src 'self' ${url.protocol === 'https:' ? 'wss' : 'ws'}://${url.host}; form-action 'self'; frame-ancestors 'none'; base-uri 'none'` } })
    }
    if (!/^\/(api|inbox)\//.test(url.pathname)) return new Response('Not found', { status: 404 })
    return env.DESK.get(env.DESK.idFromName('desk')).fetch(req)
  },
}

export class Desk extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env); this.sql = ctx.storage.sql
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS chats (id TEXT PRIMARY KEY, name TEXT, email TEXT, lang TEXT, made INTEGER, last INTEGER, read INTEGER DEFAULT 0, mailed_owner INTEGER DEFAULT 0, mailed_visitor INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS msgs (n INTEGER PRIMARY KEY AUTOINCREMENT, chat TEXT, id TEXT, who TEXT, text TEXT, at INTEGER, UNIQUE (chat, id));
      CREATE TABLE IF NOT EXISTS mail (chat TEXT, who TEXT, due INTEGER, first INTEGER, tries INTEGER DEFAULT 0, upto INTEGER, error TEXT, PRIMARY KEY (chat, who));
      CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, until INTEGER);
      CREATE TABLE IF NOT EXISTS hits (id TEXT PRIMARY KEY, n INTEGER, until INTEGER);
      CREATE TABLE IF NOT EXISTS facts (id TEXT PRIMARY KEY, v TEXT);`)
  }
  all(q, ...a) { return this.sql.exec(q, ...a).toArray() }
  one(q, ...a) { return this.all(q, ...a)[0] }

  async fetch(req) {
    const url = new URL(req.url), origin = req.headers.get('origin'), mine = url.pathname.startsWith('/inbox/')
    // The website may use /api. The inbox answers only itself, so no other page can use the owner's sign-in.
    const allowed = mine ? origin === url.origin : origin === this.env.SITE
    const cors = mine ? {} : { 'access-control-allow-origin': this.env.SITE, vary: 'Origin' }
    const reply = (o, status = 200, more = {}) => Response.json(o, { status, headers: { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...cors, ...more } })
    try {
      if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...cors, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type, authorization', 'access-control-max-age': '86400' } })
      const live = url.pathname.endsWith('/live')
      if (!allowed && (origin || live || req.method !== 'GET')) throw new Refuse(403, 'origin')
      let body = {}
      if (req.method === 'POST') {
        const raw = await req.text(); if (raw.length > 40000) throw new Refuse(413, 'long')
        try { body = JSON.parse(raw) } catch { throw new Refuse(400, 'json') }
        if (!body || typeof body !== 'object') throw new Refuse(400, 'json')
      }
      const who = await this.caller(req)
      if (this.home !== url.origin) { this.home = url.origin; this.sql.exec("INSERT OR REPLACE INTO facts VALUES ('home', ?)", url.origin) } // for the link in the owner's emails
      switch (req.method + ' ' + url.pathname) {
        case 'GET /api/status': return reply({ here: this.here() })
        case 'GET /api/chat': return reply(this.view(await this.chatOf(req.headers.get('authorization')?.replace(/^Bearer /, ''))))
        case 'POST /api/send': return reply(await this.visitorSays(body, who))
        case 'POST /api/email': return reply(await this.newEmail(body, who))
        case 'GET /api/live': return this.socket(req, { who: 'new', since: Date.now() })
        case 'POST /inbox/login': return await this.login(body, who, reply)
      }
      if (!mine) throw new Refuse(404, 'nothing here')
      const session = await this.signedIn(req)
      switch (req.method + ' ' + url.pathname) {
        case 'GET /inbox/live': return this.socket(req, { who: 'owner', here: false, session })
        case 'GET /inbox/data': return reply(this.list())
        case 'GET /inbox/chat': return reply(this.thread(url.searchParams.get('id')))
        case 'POST /inbox/reply': return reply(this.ownerSays(body))
        case 'POST /inbox/read': this.sql.exec('UPDATE chats SET read = MAX(read, ?) WHERE id = ?', Number(body.n) || 0, String(body.chat)); this.tell('owner', { type: 'list' }); return reply({ ok: true })
        case 'POST /inbox/retry': this.sql.exec('UPDATE mail SET due = ?, tries = 0 WHERE chat = ?', Date.now(), String(body.chat)); await this.wake(); return reply({ ok: true })
        case 'POST /inbox/delete': return reply(this.remove(String(body.chat)))
        case 'POST /inbox/logout':
          this.sql.exec('DELETE FROM sessions WHERE id = ?', session)
          for (const s of this.ctx.getWebSockets()) if (s.deserializeAttachment()?.session === session) s.close(4001, 'signed out')
          return reply({ ok: true }, 200, { 'set-cookie': 'novi=; Path=/inbox; HttpOnly; Secure; SameSite=Strict; Max-Age=0' })
      }
      throw new Refuse(404, 'nothing here')
    } catch (e) {
      if (e instanceof Refuse) return reply({ error: e.message }, e.status)
      console.error(e.stack ?? e); return reply({ error: 'broken' }, 500)
    }
  }

  // ---- who is asking, and how often. Addresses are never stored: only a scrambled form that changes every day.
  async caller(req) {
    const day = String(Math.floor(Date.now() / DAY)); let f = this.one("SELECT v FROM facts WHERE id = 'salt'")
    if (!f || !f.v.startsWith(day + ':')) { f = { v: `${day}:${random()}` }; this.sql.exec("INSERT OR REPLACE INTO facts VALUES ('salt', ?)", f.v) }
    const ip = req.headers.get('cf-connecting-ip') ?? 'local'
    return (await hex(f.v + (ip.includes(':') ? ip.split(':').slice(0, 4).join(':') : ip))).slice(0, 24)
  }
  limit(id, max, ms) {
    const now = Date.now(), h = this.one('SELECT n, until FROM hits WHERE id = ?', id)
    if (!h || h.until < now) { this.sql.exec('INSERT OR REPLACE INTO hits VALUES (?, 1, ?)', id, now + ms); return }
    if (h.n >= max) throw new Refuse(429, 'slow')
    this.sql.exec('UPDATE hits SET n = n + 1 WHERE id = ?', id)
  }

  // ---- visitors. The page makes a long random token and only this browser has it; the desk keeps its fingerprint.
  async idOf(token) { if (!/^[0-9a-f]{64}$/.test(token ?? '')) throw new Refuse(400, 'token'); return (await hex('chat:' + token)).slice(0, 32) }
  async chatOf(token) { const c = this.one('SELECT * FROM chats WHERE id = ?', await this.idOf(token)); if (!c) throw new Refuse(404, 'chat'); return c }
  view(c) { return { email: c.email, here: this.here(), msgs: this.all('SELECT n, id, who, text, at FROM msgs WHERE chat = ? ORDER BY n', c.id) } }
  email(s) { const e = line(s, 200); if (!EMAIL.test(e)) throw new Refuse(422, 'email'); return e }

  async visitorSays(b, who) {
    const id = await this.idOf(b.token), text = clean(b.text, MAX), mid = line(b.id, 60)
    if (!text) throw new Refuse(422, 'empty'); if (!mid || mid.startsWith('o:')) throw new Refuse(400, 'id')
    const old = this.one('SELECT n, id, who, text, at FROM msgs WHERE chat = ? AND id = ?', id, mid)
    if (old) return { msg: old, here: this.here() } // sent twice because the first answer got lost
    const c = this.one('SELECT id FROM chats WHERE id = ?', id), now = Date.now()
    if (!c) {
      const email = this.email(b.email)
      this.limit('new:' + who, 6, 60 * MIN); this.limit('new', 200, DAY)
      this.sql.exec('INSERT INTO chats (id, name, email, lang, made, last) VALUES (?, ?, ?, ?, ?, ?)', id, line(b.name, 60), email, b.lang === 'ar' ? 'ar' : 'en', now, now)
    }
    this.limit('say:' + who, 20, MIN); this.limit('chat:' + id, 300, DAY)
    const msg = this.store(id, mid, 'visitor', text)
    this.queue(id, 'owner', this.here() ? 2 * MIN : 10e3); await this.wake()
    this.tell('owner', { type: 'msg', chat: id, msg })
    return { msg, here: this.here() }
  }
  async newEmail(b, who) {
    const c = await this.chatOf(b.token), email = this.email(b.email); this.limit('email:' + who, 10, 60 * MIN)
    this.sql.exec('UPDATE chats SET email = ? WHERE id = ?', email, c.id)
    this.sql.exec("UPDATE mail SET due = ?, tries = 0, error = NULL WHERE chat = ? AND who = 'visitor'", Date.now(), c.id); await this.wake()
    this.tell('owner', { type: 'list' }); return { email }
  }
  store(chat, id, who, text) {
    const at = Date.now(); this.sql.exec('INSERT INTO msgs (chat, id, who, text, at) VALUES (?, ?, ?, ?, ?)', chat, id, who, text, at)
    this.sql.exec('UPDATE chats SET last = ? WHERE id = ?', at, chat)
    return this.one('SELECT n, id, who, text, at FROM msgs WHERE chat = ? AND id = ?', chat, id)
  }

  // ---- the owner's inbox
  async login(b, who, reply) {
    if ((this.env.OWNER_KEY ?? '').length < 12) throw new Refuse(503, 'setup') // no weak or missing password
    this.limit('login:' + who, 8, 15 * MIN); this.limit('login', 60, 15 * MIN)
    const [x, y] = await Promise.all([hex('key:' + b.key), hex('key:' + this.env.OWNER_KEY)]) // fingerprints, so the time taken says nothing
    if (x !== y) throw new Refuse(401, 'key')
    const s = random(); this.sql.exec('INSERT INTO sessions VALUES (?, ?)', await hex(s + this.env.OWNER_KEY), Date.now() + 30 * DAY)
    return reply({ ok: true }, 200, { 'set-cookie': `novi=${s}; Path=/inbox; HttpOnly; Secure; SameSite=Strict; Max-Age=${30 * 86400}` })
  }
  async signedIn(req) {
    const s = /(?:^|; )novi=([0-9a-f]{64})/.exec(req.headers.get('cookie') ?? '')?.[1], id = s && await hex(s + this.env.OWNER_KEY) // a new password signs everyone out
    if (!id || !this.one('SELECT id FROM sessions WHERE id = ? AND until > ?', id, Date.now())) throw new Refuse(401, 'sign in')
    return id
  }
  list() {
    return { site: this.env.SITE, mail: !!this.env.RESEND_KEY, chats: this.all(`SELECT c.id, c.name, c.email, c.lang, c.last, (SELECT text FROM msgs WHERE chat = c.id ORDER BY n DESC LIMIT 1) text, (SELECT who FROM msgs WHERE chat = c.id ORDER BY n DESC LIMIT 1) who,
      (SELECT COUNT(*) FROM msgs WHERE chat = c.id AND who = 'visitor' AND n > c.read) unread FROM chats c ORDER BY c.last DESC LIMIT 300`) }
  }
  thread(id) {
    const c = this.one('SELECT * FROM chats WHERE id = ?', String(id)); if (!c) throw new Refuse(404, 'chat')
    const m = this.one("SELECT tries, error FROM mail WHERE chat = ? AND who = 'visitor'", c.id)
    return { ...this.view(c), id: c.id, name: c.name, lang: c.lang, online: this.sockets().some(([, a]) => a.chat === c.id), mailed: c.mailed_visitor, waiting: !!m, error: m?.error ?? null }
  }
  ownerSays(b) {
    const chat = String(b.chat), text = clean(b.text, MAX), mid = 'o:' + line(b.id, 60)
    if (!this.one('SELECT id FROM chats WHERE id = ?', chat)) throw new Refuse(404, 'chat'); if (!text) throw new Refuse(422, 'empty')
    const old = this.one('SELECT n, id, who, text, at FROM msgs WHERE chat = ? AND id = ?', chat, mid); if (old) return { msg: old }
    const msg = this.store(chat, mid, 'owner', text)
    this.queue(chat, 'visitor', 30e3); void this.wake() // answers written one after another go out as one email
    this.tell(chat, { type: 'msg', msg }); this.tell('owner', { type: 'msg', chat, msg }); return { msg }
  }
  remove(chat) {
    for (const t of ['msgs', 'mail']) this.sql.exec(`DELETE FROM ${t} WHERE chat = ?`, chat); this.sql.exec('DELETE FROM chats WHERE id = ?', chat)
    this.tell(chat, { type: 'gone' }); this.tell('owner', { type: 'list' }); return { ok: true }
  }

  // ---- open pages
  socket(req, about) {
    if (req.headers.get('upgrade')?.toLowerCase() !== 'websocket') throw new Refuse(426, 'websocket')
    if (this.ctx.getWebSockets().length > 2000) throw new Refuse(503, 'busy')
    const [page, desk] = Object.values(new WebSocketPair()); this.ctx.acceptWebSocket(desk); desk.serializeAttachment(about)
    return new Response(null, { status: 101, webSocket: page })
  }
  sockets() { return this.ctx.getWebSockets().map((s) => [s, s.deserializeAttachment() ?? {}]) }
  here() { return this.sockets().some(([, a]) => a.who === 'owner' && a.here) }
  /** To the owner's inbox ('owner'), to every visitor ('visitors'), or to one conversation. */
  tell(to, o) { const s = JSON.stringify(o); for (const [w, a] of this.sockets()) if (to === 'owner' ? a.who === 'owner' : to === 'visitors' ? a.chat : a.chat === to) try { w.send(s) } catch { /* it just left */ } }
  async webSocketMessage(ws, raw) {
    const a = ws.deserializeAttachment() ?? {}; let m; try { if (raw.length > 2000) throw 0; m = JSON.parse(raw) } catch { return ws.close(4000, 'message') }
    if (m?.type === 'ping') return ws.send('{"type":"pong"}')
    if (a.who === 'owner' && m?.type === 'here') {
      const before = this.here(); ws.serializeAttachment({ ...a, here: !!m.here }); if (this.here() !== before) this.tell('visitors', { type: 'here', here: this.here() })
    } else if (a.who === 'new' && m?.type === 'hello') {
      try { const c = await this.chatOf(m.token); ws.serializeAttachment({ who: 'visitor', chat: c.id }); ws.send(JSON.stringify({ type: 'all', ...this.view(c) })); this.tell('owner', { type: 'online', chat: c.id, online: true }) } catch { ws.close(4004, 'chat') }
    }
  }
  webSocketClose(ws, code) {
    const a = ws.deserializeAttachment() ?? {}; ws.serializeAttachment({}); try { ws.close(code === 1005 || code === 1006 ? 1000 : code) } catch { /* closed already */ }
    if (a.who === 'owner' && a.here && !this.here()) this.tell('visitors', { type: 'here', here: false })
    if (a.chat && !this.sockets().some(([, b]) => b.chat === a.chat)) this.tell('owner', { type: 'online', chat: a.chat, online: false })
  }
  webSocketError(ws) { this.webSocketClose(ws, 1000) }

  // ---- emails
  queue(chat, who, wait) {
    const now = Date.now(), m = this.one('SELECT * FROM mail WHERE chat = ? AND who = ?', chat, who)
    if (!m) this.sql.exec('INSERT INTO mail (chat, who, due, first) VALUES (?, ?, ?, ?)', chat, who, now + wait, now)
    else if (!m.tries && !m.upto) this.sql.exec('UPDATE mail SET due = ? WHERE chat = ? AND who = ?', Math.min(now + wait, m.first + 2 * MIN), chat, who)
  }
  async wake() {
    const m = this.one('SELECT MIN(due) t FROM mail').t ?? Infinity, at = Math.max(Date.now() + 50, Math.min(m, Date.now() + DAY)), set = await this.ctx.storage.getAlarm()
    if (set === null || at < set) await this.ctx.storage.setAlarm(at)
  }
  async alarm() {
    const now = Date.now()
    for (const m of this.all('SELECT * FROM mail WHERE due <= ? ORDER BY who DESC, due LIMIT 20', now)) await this.post(m)
    // Conversations that have been quiet for half a year are deleted.
    for (const c of this.all('SELECT id FROM chats WHERE last < ? LIMIT 50', now - KEEP)) this.remove(c.id)
    this.sql.exec('DELETE FROM hits WHERE until < ?', now); this.sql.exec('DELETE FROM sessions WHERE until < ?', now)
    await this.wake()
  }
  async post(m) {
    const c = this.one('SELECT * FROM chats WHERE id = ?', m.chat), key = [m.chat, m.who], drop = () => this.sql.exec('DELETE FROM mail WHERE chat = ? AND who = ?', ...key); if (!c) return drop()
    const toOwner = m.who === 'owner', col = toOwner ? 'mailed_owner' : 'mailed_visitor', from = toOwner ? Math.max(c.mailed_owner, c.read) : c.mailed_visitor
    const upto = m.upto ?? this.one('SELECT MAX(n) n FROM msgs WHERE chat = ?', c.id).n
    const news = this.all('SELECT * FROM msgs WHERE chat = ? AND who = ? AND n > ? AND n <= ? ORDER BY n', c.id, toOwner ? 'visitor' : 'owner', from, upto)
    if (!news.length) return drop() // already read in the inbox
    this.sql.exec('UPDATE mail SET upto = ? WHERE chat = ? AND who = ?', upto, ...key)
    let error = null, wait = 0
    try {
      if (!this.env.RESEND_KEY) throw new Error('Email is not set up yet (RESEND_KEY is missing)')
      const body = JSON.stringify(toOwner ? this.ownerMail(c, news) : this.visitorMail(c, news))
      // The same key and text again is never sent twice, even if an earlier answer got lost.
      const r = await fetch((this.env.RESEND_URL ?? 'https://api.resend.com') + '/emails', { method: 'POST', headers: { authorization: 'Bearer ' + this.env.RESEND_KEY, 'content-type': 'application/json', 'idempotency-key': (await hex(body)).slice(0, 48) + '-' + upto }, body, signal: AbortSignal.timeout(20000) })
      if (!r.ok) { error = `${r.status} ${(await r.text()).slice(0, 300)}`; if (r.status === 429) wait = 10 * MIN } else await r.body?.cancel()
    } catch (e) { error = String(e.message ?? e) }
    if (error) {
      const tries = m.tries + 1; console.error('email', m.who, error)
      this.sql.exec('UPDATE mail SET tries = ?, error = ?, due = ? WHERE chat = ? AND who = ?', tries, error, Date.now() + Math.max(wait, Math.min(6 * 60 * MIN, 30e3 * 2 ** Math.min(tries, 12))), ...key)
    } else {
      drop(); this.sql.exec(`UPDATE chats SET ${col} = MAX(${col}, ?) WHERE id = ?`, upto, c.id)
      if (this.one('SELECT n FROM msgs WHERE chat = ? AND who = ? AND n > ? LIMIT 1', c.id, toOwner ? 'visitor' : 'owner', upto)) this.queue(c.id, m.who, 10e3) // written while this one was on its way
    }
    if (!toOwner) this.tell('owner', { type: 'mail', chat: c.id })
  }
  mail(to, back, subject, lang, intro, news, end) {
    const rtl = lang === 'ar'
    return { from: this.env.FROM, to: [to], reply_to: back, subject, text: [intro, ...news.map((x) => x.text), end].join('\n\n'),
      html: `<div dir="${rtl ? 'rtl' : 'ltr'}" lang="${lang}" style="font:16px/1.6 'Segoe UI',Arial,sans-serif;color:#17191c;max-width:560px"><p>${html(intro)}</p>${news.map((x) => `<div dir="auto" style="background:#eceff1;border-radius:16px;padding:12px 18px;margin:10px 0;white-space:pre-wrap">${html(x.text)}</div>`).join('')}<p style="color:#5d6165;font-size:14px;white-space:pre-wrap">${html(end)}</p></div>` }
  }
  visitorMail(c, news) {
    return c.lang === 'ar'
      ? this.mail(c.email, this.env.OWNER_EMAIL, 'رد من نوفي', 'ar', c.name ? `هلا ${c.name}! وصلك رد من نوفي:` : 'هلا! وصلك رد من نوفي:', news, `تبا ترد؟ رد على هذا الإيميل، أو ارجع للمحادثة من نفس المتصفح: ${this.env.SITE}/ar/support`)
      : this.mail(c.email, this.env.OWNER_EMAIL, 'A reply from NOVI', 'en', c.name ? `Hi ${c.name}! NOVI answered you:` : 'Hi! NOVI answered you:', news, `Want to answer? Reply to this email, or go back to the chat in the same browser: ${this.env.SITE}/support`)
  }
  ownerMail(c, news) {
    const box = this.one("SELECT v FROM facts WHERE id = 'home'")?.v ?? ''
    return this.mail(this.env.OWNER_EMAIL, c.email, `NOVI support: ${c.name || c.email}`, 'en', `${c.name ? c.name + ' (' + c.email + ')' : c.email} wrote to you:`, news, `Reply to this email and it goes straight to ${c.email}.${box ? ` Or answer in your inbox: ${box}/inbox` : ' Or answer in your NOVI inbox.'}`)
  }
}
