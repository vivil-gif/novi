// The live chat on the support page. A message stays in this browser until the chat service says it is stored, so closing the page or losing the internet loses nothing.
const box = document.querySelector('.chat'), $ = (s) => box.querySelector(s), S = JSON.parse(box.dataset.say), API = box.dataset.chat
const keep = (() => { try { localStorage.x = 1; delete localStorage.x; return localStorage } catch { return {} } })() // some private windows have none
const read = (k, d) => { try { return JSON.parse(keep['novi-' + k] ?? '') ?? d } catch { return d } }, write = (k, v) => { try { if (v === null) delete keep['novi-' + k]; else keep['novi-' + k] = JSON.stringify(v) } catch { /* full */ } }
const make = (t, o) => Object.assign(document.createElement(t), o), random = () => [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')
let me = read('chat', null), out = read('out', []), msgs = [], here = null, ws, tries = 0, timer, busy = false, again, wrong = ''

const call = async (path, body) => {
  const r = await fetch(API + '/api/' + path, body ? { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, signal: AbortSignal.timeout(15000) } : { signal: AbortSignal.timeout(15000) })
  const j = await r.json(); if (!r.ok) throw Object.assign(new Error(j.error), { code: j.error, status: r.status }); return j
}
const add = (m) => { if (!msgs.some((x) => x.n === m.n)) msgs.push(m); msgs.sort((a, b) => a.n - b.n) }
const time = (t) => new Date(t).toLocaleString(document.documentElement.lang === 'ar' ? 'ar-u-nu-latn' : 'en', Date.now() - t < 72e6 ? { timeStyle: 'short' } : { dateStyle: 'medium', timeStyle: 'short' })

function draw() {
  $('.start').hidden = !!me; $('.talk').hidden = !me
  $('.who').classList.toggle('on', here === true); $('.who span').textContent = here === null ? S.checking : here ? S.here : S.away
  if (!me) return
  const log = $('.log'), low = log.scrollHeight - log.scrollTop - log.clientHeight < 60 || log.dataset.n !== String(msgs.length + out.length)
  const wait = out.filter((o) => !msgs.some((m) => m.id === o.id))
  log.replaceChildren(...[...msgs, ...wait.map((o) => ({ ...o, who: 'visitor', wait: true }))].flatMap((m, i, a) => {
    const last = i === a.length - 1 || a[i + 1].who !== m.who || m.wait
    return [make('p', { className: m.who, textContent: m.text, dir: 'auto' }), ...(last ? [make('small', { textContent: m.wait ? (wrong ? S.failed : S.sending) : time(m.at) + (m.who === 'visitor' ? ' ' + S.sent : '') })] : [])]
  }))
  log.dataset.n = String(msgs.length + out.length); if (low) log.scrollTop = log.scrollHeight
  $('.mail b').textContent = me.email; $('.note').textContent = wrong
}

async function flush() {
  clearTimeout(again); if (busy || !me || !out.length) return
  busy = true; const o = out[0]
  try {
    const r = await call('send', { token: me.token, name: me.name, email: me.email, lang: document.documentElement.lang, id: o.id, text: o.text })
    add(r.msg); out = out.filter((x) => x.id !== o.id); write('out', out); here = r.here; wrong = ''; tries = 0; busy = false; me.made = true; write('chat', me); draw(); if (!ws) live(); return flush()
  } catch (e) {
    busy = false
    if (e.code === 'email') { const t = o.text, m = me; stop(); $('[name=name]').value = m.name; $('[name=email]').value = m.email; $('.start textarea').value = t; $('.start .err').textContent = S.badMail; $('[name=email]').focus(); return }
    wrong = e.code === 'slow' ? S.slow : S.offline; again = setTimeout(flush, e.code === 'slow' ? 60000 : Math.min(60000, 2000 * 2 ** tries++)); draw()
  }
}
function say(text) { out.push({ id: crypto.randomUUID?.() ?? random().slice(0, 36), text }); write('out', out); draw(); flush() }
function stop() { me = null; out = []; msgs = []; wrong = ''; write('chat', null); write('out', null); clearTimeout(timer); clearTimeout(again); const w = ws; ws = null; w?.close(); draw() }

function live() {
  clearTimeout(timer); if (!me?.made) return
  const w = ws = new WebSocket(API.replace(/^http/, 'ws') + '/api/live'); let beat
  w.onopen = () => { w.send(JSON.stringify({ type: 'hello', token: me.token })); beat = setInterval(() => w.readyState === 1 && w.send('{"type":"ping"}'), 45000) }
  w.onmessage = (e) => {
    const m = JSON.parse(e.data); if (w !== ws) return
    if (m.type === 'all') { msgs = m.msgs; me.email = m.email; write('chat', me); here = m.here; live.tries = 0; out = out.filter((o) => !msgs.some((x) => x.id === o.id)); write('out', out); flush() }
    else if (m.type === 'msg') add(m.msg); else if (m.type === 'here') here = m.here; else if (m.type === 'gone') return stop()
    draw()
  }
  w.onclose = (e) => { clearInterval(beat); if (w !== ws) return; ws = null; if (e.code === 4004) return stop(); here = null; draw(); timer = setTimeout(live, Math.min(30000, 1000 * 2 ** (live.tries = (live.tries ?? 0) + 1))) }
}

$('.start').onsubmit = (e) => {
  e.preventDefault(); const f = new FormData(e.target), email = f.get('email').trim(), text = f.get('text').trim(), err = $('.start .err')
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { err.textContent = S.badMail; $('[name=email]').focus(); return }
  if (!text) { err.textContent = S.noText; $('.start textarea').focus(); return }
  err.textContent = ''; me = { token: random(), name: f.get('name').trim(), email }; write('chat', me); e.target.reset(); say(text); $('.talk textarea').focus()
}
$('.send').onsubmit = (e) => { e.preventDefault(); const t = $('.send textarea'), x = t.value.trim(); if (!x) return; t.value = ''; say(x); t.focus() }
$('.send textarea').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); $('.send').requestSubmit() } }
$('.change').onclick = () => { $('.fix').hidden = !$('.fix').hidden; if (!$('.fix').hidden) { $('.fix input').value = me.email; $('.fix input').focus() } }
$('.fix').onsubmit = async (e) => {
  e.preventDefault(); const v = $('.fix input').value.trim()
  try { if (me.made) me.email = (await call('email', { token: me.token, email: v })).email; else me.email = v; write('chat', me); $('.fix').hidden = true; wrong = ''; draw(); flush() } catch (x) { $('.note').textContent = x.code === 'email' ? S.badMail : S.offline }
}
$('.leave').onclick = () => { if (confirm(S.leaveAsk)) stop() }
addEventListener('online', () => { flush(); if (!ws) live() }); document.addEventListener('visibilitychange', () => { if (!document.hidden) { flush(); if (!ws) live() } })
addEventListener('storage', (e) => { if (e.key === 'novi-chat' && !e.newValue && me) stop() }) // left in another tab
box.hidden = false; draw(); if (me?.made) live(); else if (!me) call('status').then((r) => { here = r.here; draw() }, () => { here = false; draw() }); flush()
