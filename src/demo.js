// The wheel on the first screen: press, hold, move, let go, as in the app. A plain click or the keyboard opens it too.
(() => {
  const $ = (s, el = document) => el.querySelector(s), cmp = $('.cmp')
  $('input', cmp).addEventListener('input', (e) => cmp.style.setProperty('--at', e.target.value + '%'))

  const desk = $('.desk'), say = JSON.parse(desk.dataset.say), star = $('#star'), wheel = $('.wheel'), made = $('.made'), win = $('.win'), tell = $('.tell p'), swap = $('.swap'), again = $('.again')
  const pages = { tools: $('[data-page=tools]'), formats: $('[data-page=formats]') }
  const names = { tools: ['compress', 'metadata', 'edit', 'annotate', 'addbg', 'cutout', 'crop', 'resize', 'redact'], formats: ['png', 'webp', 'heic', 'tiff', 'avif', 'bmp', 'pdf'] }
  const sizes = { png: '977 KB', webp: '39 KB', heic: '175 KB', tiff: '760 KB', avif: '29 KB', bmp: '7 MB', pdf: '83 KB', cutout: '476 KB' } // what NOVI really wrote
  let page = 'tools', mode = '', on = -1, timer = 0, from = null, lastTurn = 0, held = false
  const segs = () => [...pages[page].querySelectorAll('.seg')]

  const aim = (i) => {
    if (i === on) return
    on = i
    segs().forEach((g, k) => g.classList.toggle('on', k === i))
    const t = i >= 0 && segs()[i].querySelector('text'), glow = pages[page].querySelector('[id$=-glow]')
    if (t && glow) { const b = t.getBBox(); glow.setAttribute('cx', b.x + b.width / 2); glow.setAttribute('cy', b.y + b.height / 2) }
  }
  const show = (p) => {
    aim(-1); page = p
    for (const k in pages) pages[k].toggleAttribute('hidden', k !== p)
    swap.textContent = p === 'tools' ? say.formats : say.toolsBtn
    tell.textContent = mode === 'hold' ? (p === 'tools' ? say.aim : say.aimF) : say.open
  }
  const open = (m) => {
    mode = m; held = m === 'hold'; win.hidden = true; made.hidden = true; again.hidden = true; wheel.hidden = false; desk.classList.add('held'); swap.hidden = m === 'hold'; show('tools')
    if (m === 'keys') segs()[0].focus()
  }
  const shut = (message) => { aim(-1); mode = ''; wheel.hidden = true; swap.hidden = true; desk.classList.remove('held'); tell.textContent = message }
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  const puff = (el, wide) => {
    if (calm) return
    const s = document.createElement('span'), b = el.getBoundingClientRect(), d = el.offsetParent.getBoundingClientRect(); s.className = 'burst'
    s.style.left = b.x - d.x + b.width / 2 + 'px'; s.style.top = b.y - d.y + b.height / 2 + 'px'
    for (let i = 0; i < 9; i++) { const p = document.createElement('i'); p.style.setProperty('--a', i * 40 - 90 + 'deg'); p.style.setProperty('--d', wide * (i % 2 ? 1 : .74) + 'px'); s.append(p) }
    el.offsetParent.append(s); setTimeout(() => s.remove(), 1000)
  }
  const pick = (i) => {
    const n = names[page][i]; again.hidden = false
    if (n === 'cutout' || page === 'formats') {
      const f = n === 'cutout' ? 'star-cutout.png' : 'star.' + n
      $('img', made).src = say.img + (n === 'cutout' ? 'thumb-cutout.webp' : 'thumb.webp'); $('span', made).textContent = f; $('small', made).textContent = sizes[n]
      made.hidden = false; puff(made, 170); shut(say.saved.replace('{f}', '\u2068' + f + '\u2069'))
    } else { $('img', win).src = say.img + say.lang + '-' + n + '.webp'; win.hidden = false; shut(say.editor) }
    if (document.activeElement === document.body || wheel.contains(document.activeElement)) again.focus({ preventScroll: true })
  }
  // Which part of the wheel a point is over: -1 is the middle or well outside.
  const at = (e) => {
    const b = wheel.getBoundingClientRect(), x = e.clientX - b.x - b.width / 2, y = e.clientY - b.y - b.height / 2, r = Math.hypot(x, y) / (b.width / 600), n = names[page].length
    return r < 100 || r > 400 ? -1 : Math.floor((Math.atan2(x, -y) / (2 * Math.PI) + 1 + .5 / n) * n) % n
  }

  // Shown once when the page opens, so the wheel is seen before anyone presses anything. The first touch or key ends it.
  let show1 = []
  const result = () => { $('img', made).src = say.img + 'thumb-cutout.webp'; $('span', made).textContent = 'star-cutout.png'; $('small', made).textContent = sizes.cutout; made.hidden = false; puff(made, 170); shut(say.yours) }
  const stop = () => { show1.forEach(clearTimeout); if (mode === 'show') shut(say.hint); show1 = [] }
  for (const e of ['pointerdown', 'keydown']) window.addEventListener(e, stop, { capture: true, once: true })
  if (calm) result()
  else show1 = [[700, () => { open('show'); swap.hidden = true; tell.textContent = say.hint }], [1900, () => aim(5)], [3300, result]].map(([t, f]) => setTimeout(f, t))

  for (const p of document.querySelectorAll('.pal, .wow, .peek')) p.addEventListener('click', () => { p.classList.remove('hop'); void p.offsetWidth; p.classList.add('hop'); puff(p, p.offsetWidth * .7) })
  // Skies you can't see stand still.
  const seen = new IntersectionObserver((l) => l.forEach((e) => e.target.classList.toggle('rest', !e.isIntersecting))); document.querySelectorAll('.sky').forEach((s) => seen.observe(s))

  star.addEventListener('contextmenu', (e) => e.preventDefault())
  star.addEventListener('dragstart', (e) => e.preventDefault())
  star.addEventListener('pointerdown', (e) => {
    if (e.button || mode) return
    held = false; from = e.pointerId; star.setPointerCapture(from); timer = setTimeout(() => open('hold'), 300)
  })
  star.addEventListener('pointermove', (e) => { if (mode === 'hold' && e.pointerId === from) aim(at(e)) })
  star.addEventListener('pointerup', (e) => {
    if (e.pointerId !== from) return
    clearTimeout(timer); from = null
    if (mode === 'hold') { const i = at(e); i < 0 ? shut(say.cancelled) : pick(i) }
  })
  star.addEventListener('pointercancel', () => { clearTimeout(timer); from = null; if (mode === 'hold') shut(say.hint) })
  star.addEventListener('click', (e) => { if (held) { held = false; return } if (!mode) open(e.detail ? 'click' : 'keys') })

  window.addEventListener('wheel', (e) => {
    if (mode !== 'hold') return
    e.preventDefault(); if (e.timeStamp - lastTurn < 220) return
    lastTurn = e.timeStamp; show(page === 'tools' ? 'formats' : 'tools')
  }, { passive: false })
  wheel.addEventListener('pointermove', (e) => { if (mode && mode !== 'hold' && mode !== 'show') aim(at(e)) })
  wheel.addEventListener('pointerleave', () => { if (mode && mode !== 'hold' && mode !== 'show') aim(-1) })
  wheel.addEventListener('click', (e) => { if (!mode || mode === 'hold') return; const i = at(e); i < 0 ? shut(say.cancelled) : pick(i) })
  wheel.addEventListener('focusin', (e) => { const i = segs().indexOf(e.target.closest('.seg')); if (i >= 0) aim(i) })
  document.addEventListener('keydown', (e) => {
    if (!mode) return
    if (e.key === 'Escape') { shut(say.hint); star.focus() }
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key], n = names[page].length
    if (step && mode !== 'hold') { e.preventDefault(); segs()[(on + step + n) % n].focus() }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('.seg')) { e.preventDefault(); pick(on) }
  })
  document.addEventListener('pointerdown', (e) => { if (mode && mode !== 'hold' && !wheel.contains(e.target) && !swap.contains(e.target)) shut(say.hint) })
  swap.addEventListener('click', () => { show(page === 'tools' ? 'formats' : 'tools'); if (mode === 'keys') segs()[0].focus() })
  again.addEventListener('click', () => { made.hidden = win.hidden = again.hidden = true; tell.textContent = say.hint; star.focus({ preventScroll: true }) })
})()
