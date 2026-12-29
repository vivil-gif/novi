import './wheel.css'
import './original-wheel.css'
import './shapes.css'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, Check, Settings2, TriangleAlert, X } from 'lucide-react'
import type { Api } from '../main/preload'
import type { FileInfo } from '../shared/types'
import { fmtSize, fmtTime } from '../shared/formats'
import { t } from '../shared/i18n'
import { applyLook } from './lang'
import { ring } from './geometry'
import { PAGES, PARENT, menu, type Act, type Item, type MenuId, type Result } from './menus'
declare const novi: Api

const R = 270, R1 = 259, R0 = 109, HOLE = 99
// The first look is made of glass: light along the edges, a shining rim and two sparks.
const EDGE = [58, 50, 43, 37, 31, 26, 21, 17, 13, 9, 6, 3] // stacked thin strokes make a soft light along the inside of a segment
const SHINE = [[0, -R, 150], [-215, -163, 150], [232, 138, 130], [75, 259, 130], [0, -HOLE, 90]] as const // where light catches the rim, then the hub
const Spark = ({ x, y, s }: { x: number; y: number; s: number }) => <path transform={`translate(${x} ${y}) scale(${s})`} fill="#8db2ff" stroke="#8db2ff" strokeOpacity=".35" strokeWidth=".18" d="M0-1.7C.09-.3.3-.12 1.4 0 .3.12.09.3 0 1.7-.09.3-.3.12-1.4 0-.3-.12-.09-.3 0-1.7Z" />
interface JobState { state: string; progress?: number; op?: string; count?: number; names?: string[]; message?: string; outputs?: Result[]; errors?: { src: string; message: string }[]; warnings?: string[] }

const rootMenu = (f: FileInfo[]): MenuId => (!f.length ? 'home' : f.every((x) => x.kind === 'image') ? 'image' : f.every((x) => x.kind === 'video') ? 'video' : 'mixed')
const DOING: Record<string, string> = { mute: 'Removing the sound', convert: 'Converting', compress: 'Compressing', resize: 'Resizing', crop: 'Cropping', trim: 'Trimming', gif: 'Making the GIF', edit: 'Applying edits', annotate: 'Drawing', redact: 'Hiding areas', addbg: 'Adding the background', cutout: 'Removing the background', metadata: 'Writing metadata', speed: 'Changing speed', rotate: 'Rotating', extract: 'Extracting' }

function App() {
  const [files, setFiles] = useState<FileInfo[]>([])
  const [loading, setLoading] = useState<string[]>([])
  const [id, setId] = useState<MenuId>('home')
  const [job, setJob] = useState<JobState | null>(null)
  const [on, setOn] = useState<number | null>(null)
  const [down, setDown] = useState(false)
  const [toast, setToast] = useState('')
  const [quality, setQuality] = useState(85), [look, setLook] = useState<{ theme?: string; shapes?: boolean }>({}), [glow, setGlow] = useState({ x: 0, y: 0 })
  const [opened, setOpened] = useState(0)
  const [holding, setHolding] = useState(false), [gone, setGone] = useState(false), [leaving, setLeaving] = useState(false)
  const stage = useRef<HTMLDivElement>(null), place = useRef<HTMLDivElement>(null), at = useRef({ x: 320, y: 320, k: 1 }) // where the middle of the wheel is in the window, and how much it is enlarged
  const [size, setSize] = useState(1), small = size < 0.6 // so small that words in the petals could not be read
  const grip = useRef<{ from: { x: number; y: number } | null; at: { x: number; y: number }; moved: boolean; wait?: number } | null>(null) // set only while a file is held
  const tidy = useRef<number | undefined>(undefined)
  const quick = useRef(false) // a job started by a hold tidies itself away
  const dragMode = useRef(false)
  const spring = useRef<number | undefined>(undefined)
  const segs = useRef<(SVGGElement | null)[]>([])

  const results = job?.state === 'done' ? job.outputs! : []
  const running = job?.state === 'running'
  const items = useMemo(() => menu(id, files, quality, results).filter((it) => !holding || it.label !== 'CONVERT'), [id, files, quality, job, holding])
  const pages = PAGES[rootMenu(files)] ?? [], page = pages.findIndex((p) => p.id === id)
  const wedges = useMemo(() => ring(items.length, R0, R1, items.length > 10 ? 9 : 13, 28, 12), [items.length])

  const go = useCallback((m: MenuId) => { setId(m); setOn(null); setToast('') }, [])
  const reset = useCallback(() => { setFiles([]); setLoading([]); setJob(null); go('home') }, [go])

  useEffect(() => {
    const learn = (s: any) => { setQuality(s.quality); applyLook(s); setLook(s) }
    novi.getSettings().then(learn)
    const off = [
      novi.on('settings', learn),
      novi.on('shown', (enter: boolean) => { clearTimeout(tidy.current); if (enter) setOpened((n) => n + 1); setLeaving(false); setOn(null); setHolding(false); setGone(false); grip.current = null; quick.current = false }),
      novi.on('leave', () => setLeaving(true)),
      novi.on('ask', (m: string) => { reset(); setToast(m) }),
      novi.on('files', (m: any) => {
        dragMode.current = m.drag
        setJob(null); setLoading(m.loading); setFiles(m.files); setToast('')
        if (m.files.length) { setId(rootMenu(m.files)); setOn(null) } else if (m.loading.length) setId('home')
        if (m.errors.length) {
          if (m.files.length) setToast(`${m.errors.length === 1 ? m.errors[0].name : `${m.errors.length} files`} skipped. ${m.errors[0].message}`)
          else { setId('home'); setJob({ state: 'failed', message: `${m.errors[0].name}: ${m.errors[0].message}` }) }
        }
      }),
      novi.on('job', (j: JobState) => {
        if (j.state === 'idle' || j.state === 'cancelled') { setJob(null); if (j.state === 'cancelled') { setOn(null); setToast('Cancelled. Nothing was saved.') } return }
        if (j.state === 'done') { if (j.outputs!.length) { setJob(j); go('done') } else setJob({ state: 'failed', message: j.errors?.[0]?.message }); return }
        if (j.op) { setToast(''); setOn(null) } // the segment under the pointer is gone, and so is its hint
        setJob((o) => (j.op || j.state !== 'running' ? j : { ...o, ...j }))
      }),
      novi.on('toast', (m: string) => setToast(m)),
      novi.on('busy', () => setToast('Still working on the last file. Finish or cancel it first.')),
      novi.on('drag-end', () => { if (dragMode.current) { dragMode.current = false; novi.hideWheel() } }),
    ]
    return () => off.forEach((f) => f())
  }, [go, reset])

  // One movement of the whole picture, which the graphics card does alone. The petals are not drawn again for every step of it.
  useLayoutEffect(() => {
    if (opened && !matchMedia('(prefers-reduced-motion: reduce)').matches) stage.current!.animate([{ opacity: 0, transform: 'scale(.88)' }, { opacity: 1, transform: 'none' }], { duration: grip.current ? 150 : 240, easing: 'cubic-bezier(.2, .8, .2, 1)' })
  }, [opened])

  // A new size. In front of the person the window gets its room first, then the picture glides to the size in it.
  useEffect(() => {
    let next: { x: number; y: number; k: number } | null = null, late = 0, waiting = false
    const put = (p: { x: number; y: number; k: number }, glide: boolean) => { const e = place.current!; at.current = p; e.classList.toggle('glide', glide); e.style.transform = p.k === 1 && p.x === 320 && p.y === 320 ? '' : `translate(${p.x - 320 * p.k}px, ${p.y - 320 * p.k}px) scale(${p.k})` }
    let from = { x: 320, y: 320, k: 1 }
    const begin = () => { if (!waiting) return; waiting = false; clearTimeout(late); put(from, false); void place.current!.offsetWidth; if (next) put(next, true) }
    const off = novi.on('scale', (m: { f: number; k?: number; x?: number; y?: number; from?: { x: number; y: number } }) => {
      setSize(m.f)
      if (m.k === undefined) { waiting = false; clearTimeout(late); return put({ x: 320, y: 320, k: 1 }, false) }
      next = { x: m.x!, y: m.y!, k: m.k }
      if (m.from) { from = { ...m.from, k: 1 }; waiting = true; clearTimeout(late); late = window.setTimeout(begin, 80) } else if (!waiting) put(next, true)
    })
    addEventListener('resize', begin)
    return () => { off(); removeEventListener('resize', begin); clearTimeout(late) }
  }, [])

  const act = useCallback(async (a: Act, list = files, held = false) => {
    setToast('')
    try {
      switch (a.do) {
        case 'menu': go(a.id); break
        case 'tool': await novi.openTool(a.tool, list, a.preset, held); break
        case 'run': await novi.run({ op: a.op, files: list.map((f) => f.path), params: a.params, dest: {} }); break
        case 'only': { const f = list.filter((x) => x.kind === a.kind); setFiles(f); go(rootMenu(f)); break }
        case 'twitch': await novi.openTwitch(list.map((f) => f.path)); break
        case 'pick': await novi.pickFiles(); break
        case 'selection': await novi.useSelection(); break
        case 'settings': await novi.openSettings(); await novi.hideWheel(); break
        case 'hide': await novi.hideWheel(); tidy.current = window.setTimeout(reset, 260); break
        case 'open': await novi.openPath(results[0].path); break
        case 'reveal': await novi.reveal(results[0].path); break
        case 'undo': await novi.undo(results.map((r) => r.path)); setJob(null); go(rootMenu(list)); setToast(results.length > 1 ? 'Undone. The new files are in the Recycle Bin.' : 'Undone. The new file is in the Recycle Bin.'); break
        case 'continue': { const f = results.map((r) => r.info).filter(Boolean) as FileInfo[]; setFiles(f); setJob(null); go(rootMenu(f)); break }
        case 'home': reset(); break
      }
    } catch (e: any) { if (held) novi.send('hold-keep'); setGone(false); setToast(e.message) }
  }, [files, results, go, reset])

  const back = useCallback(() => {
    if (running) return
    if (job) { setJob(null); go(rootMenu(files)); return }
    const p = PARENT[id]
    if (p) go(p); else act({ do: 'hide' })
  }, [running, job, id, files, go, act])

  // Clicks in the empty corners belong to whatever is behind the window.
  useEffect(() => {
    let last = false
    const move = (e: MouseEvent) => {
      const el = document.elementFromPoint(e.clientX, e.clientY)
      const out = !el || el === document.documentElement || el === document.body || el.id === 'root' || el.classList.contains('stage') || el.classList.contains('place') || el.classList.contains('foot') || (el as SVGElement).classList.contains('disc')
      if (out !== last) { last = out; novi.send('ignore-mouse', out) }
    }
    const shown = novi.on('shown', () => { last = false })
    addEventListener('mousemove', move)
    return () => { removeEventListener('mousemove', move); shown() }
  }, [])

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const n = items.length
      if (e.key === 'Escape' || e.key === 'Backspace') { e.preventDefault(); return back() }
      if (running) return
      const focus = (i: number) => { const j = (i + n) % n; setOn(j); if (glass) setGlow({ x: wedges[j].cx, y: wedges[j].cy }); segs.current[j]?.focus() }
      if (['ArrowRight', 'ArrowDown'].includes(e.key)) { e.preventDefault(); return focus((on ?? -1) + 1) }
      if (['ArrowLeft', 'ArrowUp'].includes(e.key)) { e.preventDefault(); return focus((on ?? 1) - 1) }
      if ((e.key === 'Enter' || e.key === ' ') && on !== null && !(document.activeElement instanceof HTMLButtonElement)) { e.preventDefault(); if (!items[on].off) act(items[on].act); return }
      if (/^[a-z0-9\u0620-\u064a]$/i.test(e.key) && !e.ctrlKey && !e.altKey) { // type a letter to jump between matching segments
        for (let k = 1; k <= n; k++) { const j = ((on ?? -1) + k) % n; if ([items[j].label, t(items[j].label)].some((x) => x.toLowerCase().startsWith(e.key.toLowerCase()))) return focus(j) }
      }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [items, wedges, on, running, back, act])

  // ---- dropping files on the wheel, or straight onto a segment

  const local = (e: { clientX: number; clientY: number }) => ({ x: (e.clientX - at.current.x) / at.current.k, y: (e.clientY - at.current.y) / at.current.k })
  const hit = (e: { clientX: number; clientY: number }) => {
    const { x, y } = local(e), r = Math.hypot(x, y)
    if (r < HOLE + 4 || r > R || running) return null
    const n = items.length
    return Math.floor((((Math.atan2(x, -y) * 180) / Math.PI + 360 + 180 / n) % 360) / (360 / n))
  }
  // ---- press and hold: the pointer arrives from the main process, the choice is made on release

  const drop = () => { setGone(true); clearTimeout(tidy.current); tidy.current = window.setTimeout(reset, 400) } // nothing was chosen, so forget the file
  const letGo = () => {
    const g = grip.current
    if (!g) return
    grip.current = null; clearTimeout(g.wait); clearTimeout(spring.current)
    const i = g.moved ? hit({ clientX: g.at.x, clientY: g.at.y }) : null, it = i === null ? null : items[i]
    if (!it || it.off) { drop(); novi.send('hold-done'); return }
    setHolding(false); setOn(null)
    quick.current = it.act.do === 'run'
    if (it.act.do === 'tool' || it.act.do === 'twitch') { setGone(true); novi.send('hold-done') } else if (quick.current) { setGone(true); novi.send('hold-work') } else novi.send('hold-keep')
    act(it.act, files, true)
  }
  useEffect(() => {
    const aim = (i: number | null) => {
      if (i === on) return
      setOn(i); clearTimeout(spring.current)
      const a = i !== null && items[i]?.act
      if (a && a.do === 'menu') spring.current = window.setTimeout(() => go(a.id), 550)
    }
    const off = [
      novi.on('hold', (m: { files: FileInfo[]; first: string }) => {
        const root = rootMenu(m.files), p = PAGES[root]!
        grip.current = { from: null, at: { x: 320, y: 320 }, moved: false }
        setJob(null); setLoading([]); setFiles(m.files); setHolding(true); setGone(false)
        go(m.first === 'tools' ? root : p[0].id)
      }),
      novi.on('hold-info', (f: FileInfo[]) => setFiles((old) => (old.length === f.length && old[0]?.path === f[0].path ? [...f] : old))),
      novi.on('hold-move', (p: { x: number; y: number }) => {
        const g = grip.current
        if (!g) return
        g.at = p; g.from ??= p
        if (!g.moved && Math.hypot(p.x - g.from.x, p.y - g.from.y) > Math.max(14, 8 / size)) g.moved = true // near a screen edge the wheel can open with a segment already under the pointer
        const start = Math.hypot(g.from.x - 320, g.from.y - 320) // in a corner of the screen the wheel moves aside, and the pointer can begin outside it
        if (Math.hypot(p.x - 320, p.y - 320) > Math.max(R * 1.16, start + 50)) { grip.current = null; clearTimeout(spring.current); drop(); novi.send('hold-out'); return }
        if (glass) setGlow({ x: p.x - 320, y: p.y - 320 })
        aim(g.moved ? hit({ clientX: p.x, clientY: p.y }) : null)
      }),
      novi.on('hold-scroll', (d: number) => { if (grip.current) { clearTimeout(spring.current); step(d) } }),
      // When Windows is dragging the file its drop decides; it comes right after the button goes up.
      novi.on('hold-release', (drag: boolean) => { if (!drag) letGo(); else if (grip.current) grip.current.wait = window.setTimeout(letGo, 350) }),
      novi.on('hold-cancel', () => { clearTimeout(spring.current); if (grip.current) { grip.current = null; drop(); novi.send('hold-done') } }),
    ]
    return () => off.forEach((f) => f())
  })
  const step = (d: number) => { if (pages.length > 1) go(pages[((page < 0 ? 0 : page + d) + pages.length) % pages.length].id) }
  const turned = useRef({ sum: 0, at: 0, last: 0 })
  useEffect(() => { // the same scrolling while the wheel stays open; during a hold the helper reports it instead
    const scroll = (e: WheelEvent) => {
      if (e.ctrlKey) return e.preventDefault() // would zoom the page
      if (grip.current || holding || gone || job || loading.length || pages.length < 2) return
      const w = turned.current, now = e.timeStamp
      if (now - w.last > 200) w.sum = 0
      w.last = now; w.sum += e.deltaMode ? e.deltaY * 40 : e.deltaY
      if (Math.abs(w.sum) < 50 || now - w.at < 140) return // one notch is one step, and a touchpad swipe does not race through
      step(Math.sign(w.sum)); w.sum = 0; w.at = now
    }
    addEventListener('wheel', scroll, { passive: false }); return () => removeEventListener('wheel', scroll)
  })
  // After a hold the wheel vanishes at once and the new file simply appears. It returns only for work that takes a while, or to explain a problem.
  const unhide = () => { setGone(false); novi.send('hold-keep') }
  useEffect(() => {
    if (job?.state !== 'running' || !quick.current || !gone) return
    const t = window.setTimeout(unhide, 900); return () => clearTimeout(t)
  }, [job?.state])
  useEffect(() => {
    if (!quick.current || (job?.state !== 'done' && job?.state !== 'failed')) return
    quick.current = false
    const clean = job.state === 'done' && !job.errors?.length && !job.warnings?.length
    if (gone) { if (clean) { act({ do: 'hide' }); return } unhide() }
    if (job.state === 'failed') return
    const t = window.setTimeout(() => act({ do: 'hide' }), 4500), stay = () => clearTimeout(t)
    const late = window.setTimeout(() => addEventListener('pointermove', stay, { once: true }), 250)
    return () => { clearTimeout(t); clearTimeout(late); removeEventListener('pointermove', stay) }
  }, [job])

  useEffect(() => {
    const over = (e: DragEvent) => {
      e.preventDefault()
      const i = hit(e)
      if (grip.current || gone) { e.dataTransfer!.dropEffect = !gone && i !== null && !items[i].off ? 'copy' : 'none'; return }
      e.dataTransfer!.dropEffect = running ? 'none' : 'copy'
      if (glass) setGlow(local(e))
      if (i === on) return
      setOn(i); clearTimeout(spring.current)
      const a = i !== null && items[i]?.act
      if (a && a.do === 'menu') spring.current = window.setTimeout(() => go(a.id), 550) // hold over CONVERT to open it mid-drag
    }
    const leave = (e: DragEvent) => { if (!e.relatedTarget && !grip.current) { setOn(null); clearTimeout(spring.current); if (dragMode.current) novi.hideWheel() } }
    const drop = async (e: DragEvent) => {
      e.preventDefault(); clearTimeout(spring.current)
      if (gone) return
      if (grip.current) { grip.current.at = { x: e.clientX, y: e.clientY }; return letGo() }
      dragMode.current = false
      const paths = [...e.dataTransfer!.files].map((f) => novi.pathOf(f)).filter(Boolean)
      if (!paths.length || running) return
      const i = hit(e), same = files.length > 0 && files.every((f) => paths.includes(f.path)) && !results.length
      if (i !== null && same && !items[i].off) return act(items[i].act)
      if (!same) novi.openFiles(paths)
    }
    addEventListener('dragover', over); addEventListener('dragleave', leave); addEventListener('drop', drop)
    return () => { removeEventListener('dragover', over); removeEventListener('dragleave', leave); removeEventListener('drop', drop) }
  })

  const grab = (e: React.PointerEvent) => { // the hub and the charcoal ring move the wheel
    if (e.button) return
    const el = e.currentTarget as HTMLElement, x = e.screenX, y = e.screenY
    let moving = false
    const move = (m: PointerEvent) => { if (!moving && Math.hypot(m.screenX - x, m.screenY - y) > 4) { moving = true; novi.send('move-start'); el.setPointerCapture(e.pointerId) } if (moving) novi.send('move') }
    const up = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); if (moving) { novi.send('move-end'); const eat = (c: Event) => c.stopPropagation(); addEventListener('click', eat, true); setTimeout(() => removeEventListener('click', eat, true), 50) } }
    addEventListener('pointermove', move); addEventListener('pointerup', up)
  }

  const shown = results.length ? (results.map((r) => r.info).filter(Boolean) as FileInfo[]) : files
  const cur = on !== null ? items[on] : null
  const showRing = !running && !loading.length
  const pct = Math.round((job?.progress ?? 0) * 100)
  const tag = (l: Item) => (!l.icon || ((simple || small) && /Convert$/.test(id)) ? 'word' : /Convert$/.test(id) ? 'big' : items.length > 10 ? 'tight' : '')

  const gear = <button aria-label={t('Settings')} title={t('Settings')} onClick={() => novi.openSettings()}><Settings2 size={16} strokeWidth={2.2} /></button>
  const glass = look.theme === 'original', simple = !look.theme || look.theme === 'simple'
  return (
    <div className="place" ref={place}><div className={`stage ${holding ? 'held' : ''} ${gone ? 'gone' : ''} ${leaving ? 'leaving' : ''} ${small ? 'small' : ''}`} ref={stage} style={{ '--u': `${1 / size}px` } as any}>
      <div className="shade" />
      <svg className="disc" viewBox="-300 -300 600 600">
        {glass && <defs>
          <linearGradient id="face" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#4f5f80" /><stop offset=".45" stopColor="#2f3b54" /><stop offset=".65" stopColor="#313e5a" /><stop offset="1" stopColor="#4b629a" /></linearGradient>
          <linearGradient id="silver" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#e2eaff" /><stop offset="1" stopColor="#9db1de" /></linearGradient>
          <radialGradient id="plate" cx="0" cy="0" r={R} gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#0d1424" /><stop offset=".9" stopColor="#121b31" /><stop offset="1" stopColor="#22315a" /></radialGradient>
          <radialGradient id="well" cx="0" cy="60" r="140" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#1d2c57" /><stop offset="1" stopColor="#0c1428" /></radialGradient>
          <linearGradient id="orbitR" x1="224" y1="-157" x2="255" y2="-35" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#2c417c" /><stop offset=".55" stopColor="#5577c4" /><stop offset=".78" stopColor="#d6e6ff" /><stop offset="1" stopColor="#3f61c0" /></linearGradient>
          <linearGradient id="orbitL" x1="-300" y1="60" x2="-160" y2="170" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#4b66ac" /><stop offset=".5" stopColor="#6f96f0" /><stop offset=".64" stopColor="#e4efff" /><stop offset="1" stopColor="#33509c" stopOpacity=".2" /></linearGradient>
          {SHINE.map(([x, y, r], i) => <radialGradient key={i} id={`shine${i}`} cx={x} cy={y} r={r} gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#fff" /><stop offset=".3" stopColor="#a9ccff" stopOpacity=".95" /><stop offset="1" stopColor="#3f74ff" stopOpacity="0" /></radialGradient>)}
          <radialGradient id="glow" cx={glow.x} cy={glow.y} r="110" gradientUnits="userSpaceOnUse"><stop offset="0" stopColor="#a9ccff" stopOpacity=".8" /><stop offset=".45" stopColor="#5b93ff" stopOpacity=".45" /><stop offset="1" stopColor="#3f74ff" stopOpacity="0" /></radialGradient>
        </defs>}
        <g className="ringplate" onPointerDown={grab}>
          {glass ? <>
          <circle r={R} fill="url(#plate)" stroke="#5d78bf" strokeWidth="1.6" />
          <circle r={R - 6} fill="none" stroke="#6f8bd4" strokeOpacity=".28" strokeWidth="1" />
          <circle r={HOLE} fill="url(#well)" stroke="#6d8bd8" strokeWidth="1.6" />
          <g pointerEvents="none" fill="none">
            {SHINE.map((_, i) => <g key={i} stroke={`url(#shine${i})`}><circle r={R} strokeWidth="7" opacity=".3" /><circle r={R} strokeWidth="2.6" /></g>)}
            <circle r={HOLE} stroke="url(#shine4)" strokeWidth="2.4" />
            {!look.shapes && <>
            <path fill="url(#orbitR)" d="M224-157C258-168 316-166 316-125 316-92 288-58 255-35 282-62 303-97 303-124 303-158 258-162 224-157Z" />
            <path fill="url(#orbitL)" d="M-266 58C-296 76-317 108-316 136-314 168-286 176-258 174-215 171-175 158-140 141-185 160-225 166-255 166-285 166-304 152-304 130-304 108-290 78-266 58Z" />
            <Spark x={236} y={-192} s={10} /><Spark x={-291} y={44} s={8.5} />
            </>}
          </g>
          </> : <><path className="disk" fillRule="evenodd" d={`M0-${R}A${R} ${R} 0 1 1 0 ${R}A${R} ${R} 0 1 1 0-${R}ZM0-${HOLE}A${HOLE} ${HOLE} 0 1 1 0 ${HOLE}A${HOLE} ${HOLE} 0 1 1 0-${HOLE}Z`} /><circle className="well" r={HOLE} /></>}
        </g>
        {!showRing && ring(48, 176, 246, 6, 4, 4).map((w, i) => <path key={i} className={`tick ${running && i < (job!.progress ?? 0) * 48 ? 'lit' : ''}`} d={w.path} pointerEvents="none" />)}
      </svg>
      {showRing && <svg className="disc petals" key={id} viewBox="-300 -300 600 600" role="menu" aria-label={t('Actions')}>
          {items.map((it, i) => {
            const w = wedges[i], I = tag(it) === 'word' ? undefined : it.icon, z = small ? Math.min(66, 600 / items.length) : /Convert$/.test(id) ? 46 : items.length > 10 ? 29 : 36, label = t(it.label), s = Math.sin(w.mid), c = -Math.cos(w.mid)
            return (
              <g key={it.label} ref={(el) => { segs.current[i] = el }} className={`seg ${tag(it)} ${on === i ? 'on' : ''} ${on === i && down ? 'down' : ''} ${it.off ? 'off' : ''}`}
                style={{ '--i': i, '--px': `${s * 3}px`, '--py': `${c * 3}px` } as any} role="menuitem" tabIndex={i === (on ?? 0) ? 0 : -1} aria-disabled={it.off} aria-label={`${t(it.label)}. ${t(it.hint)}`}
                onPointerEnter={() => setOn(i)} onPointerMove={(e) => glass && setGlow(local(e))} onPointerLeave={() => { setOn(null); setDown(false) }}
                onPointerDown={() => setDown(true)} onPointerUp={() => setDown(false)} onFocus={() => { setOn(i) }} onClick={() => !it.off && act(it.act)}>
                <path className="face" d={w.path} />
                {glass && <><clipPath id={`w${i}`}><path d={w.path} /></clipPath><g className="edge" clipPath={`url(#w${i})`}>{EDGE.map((n) => <path key={n} d={w.path} strokeWidth={n} />)}</g><path className="tint" d={w.path} /><path className="glow" d={w.path} fill={on === i ? 'url(#glow)' : 'none'} /></>}
                <path className="focus" d={w.path} />
                <g className="body" pointerEvents="none">
                  {I && <g className="pic" style={{ transform: `translate(${w.cx}px, ${w.cy - (small ? 0 : 9)}px) scale(${z / 36})` }}><I x={-18} y={-18} width={36} height={36} strokeWidth={z > 40 && !small ? 1.7 : 2} /></g>}
                  <text x={w.cx} y={w.cy + (!I ? (small ? 12 : 6) : z > 40 ? 35 : z > 30 ? 28 : 24)} style={small && !I ? { fontSize: Math.min(40, 1560 / items.length / Math.max(3, label.length)) } : undefined}>{label}</text>
                </g>
              </g>)
          })}
      </svg>}

      {look.shapes && <div className="charms" aria-hidden="true"><img className="moon" src="world/moon.webp" alt="" draggable={false} /><img className="puff" src="world/cloud-a.webp" alt="" draggable={false} />{[1, 2, 3].map((k) => <i key={k} className={`star s${k}`} />)}</div>}
      {(() => {
        const inner = running ? <>
          <div className="pct" role="progressbar" aria-valuenow={pct} aria-label={t(DOING[job!.op!] ?? 'Working')}>{pct}%</div>
          <div className="sub">{t(DOING[job!.op!] ?? 'Working')}</div>
        </> : loading.length ? <>
          <div className="thumbs"><div className="thumb blank" /></div><Name text={loading.length > 1 ? t(`${loading.length} files`) : loading[0]} />
        </> : shown.length ? <>
          <div className="thumbs">
            {shown.length > 2 && <Thumb f={shown[2]} c="b2" />}{shown.length > 1 && <Thumb f={shown[1]} c="b1" />}<Thumb f={shown[0]} out={results.length === 1 ? results[0].path : undefined} />
            {results.length > 0 && <div className="badge"><Check size={16} strokeWidth={3} /></div>}
            {job?.state === 'failed' && <div className="badge bad"><TriangleAlert size={14} strokeWidth={2.6} /></div>}
          </div>
          <Name text={shown.length > 1 ? t(`${shown.length} files`) : shown[0].name} />
          {holding && pages.length > 1 ? <div className="dots" aria-hidden="true">{pages.map((p, i) => <i key={p.id} className={i === page ? 'lit' : ''} />)}</div> : <div className="facts">{shown[0].width ? facts(shown) : '\u00a0'}</div>}
        </> : results.length ? <>
          <div className="lead">{t('Saved')}</div><div className="sub">{results.length > 1 ? t(`${results.length} files`) : name(results[0].path)}</div>
        </> : <img className="logo" src="logo.png" alt="NOVI" draggable={false} />
        const aim = cur && !running && !loading.length && (holding ? shown.length > 0 && !(small && tag(cur) === 'word') : small && tag(cur) !== 'word') && <div className={`aim ${cur.off ? 'no' : ''}`}>{t(cur.label)}</div>
        const sub = !!PARENT[id] && !job && !holding
        return sub ? <button className="hub" aria-label={t('Back')} onClick={back} onPointerDown={grab}>{inner}{aim}<ArrowLeft className="backmark flip" size={34} strokeWidth={2.4} /></button> : <div className="hub" onPointerDown={grab}>{inner}{aim}</div>
      })()}

      {!holding && <div className="side r">
        <button aria-label={t('Close')} title={t(running ? 'Hide and keep working' : 'Close')} onClick={() => (running ? novi.hideWheel() : act({ do: 'hide' }))}><X size={17} strokeWidth={2.4} /></button>
        {!small && gear}
      </div>}
      {small && !holding && !running && !PARENT[id] && !job && <div className="side l">{gear}</div>}
      {!running && !holding && (PARENT[id] || job) && <div className="side l"><button aria-label={t('Back')} title={t('Back')} onClick={back}><ArrowLeft className="flip" size={17} strokeWidth={2.4} /></button></div>}

      <div className="foot" aria-live="polite">
        {running ? <>
          <div className="note">{job!.count! > 1 ? t(`${job!.count} files`) : <bdi>{job!.names?.[0]}</bdi>}{toast && <small>{t(toast)}</small>}</div>
          <div className="chips"><button className="chip" onClick={() => novi.cancelJob()}>{t('Cancel')}</button><button className="chip" onClick={() => novi.hideWheel()}>{t('Hide and keep working')}</button></div>
        </> : cur ? <div className="note">{t(cur.hint)}</div>
          : holding ? <div className="note">{pages.length > 1 ? t(`Scroll for ${pages[(Math.max(page, 0) + 1) % pages.length].name}`) + '. ' : ''}{t('Let go in the middle to cancel.')}</div>
          : toast ? <div className="note">{t(toast)}</div>
          : job?.state === 'failed' ? <div className="note"><b>{t('That did not work.')}</b> {failed(job.message)}</div>
          : results.length ? <Summary job={job!} />
          : !job && !loading.length && !files.length ? <div className="note">{t('Drop images or videos here')}</div>
          : !job && !loading.length && pages.length > 1 ? <div className="note">{t(`Scroll for ${pages[page < 0 ? 0 : (page + 1) % pages.length].name}`)}</div>
          : null}
        {!job && !holding && (id === 'imageConvert' || id === 'videoConvert') && <div className="chips"><button className="chip" onClick={() => act({ do: 'tool', tool: 'convert' })}>{t('Quality and more options')}</button></div>}
      </div>
    </div></div>
  )
}

/** Some messages carry the file name in front. */
const failed = (m = '') => { const i = m.indexOf(': '); return i > 0 && t(m) === m && t(m.slice(i + 2)) !== m.slice(i + 2) ? <><bdi>{m.slice(0, i)}</bdi>: {t(m.slice(i + 2))}</> : t(m) }
const name = (p: string) => p.split(/[\\/]/).pop()!
const facts = (f: FileInfo[]) => f.length > 1 ? t(fmtSize(f.reduce((a, x) => a + x.size, 0)) + ' in total') : f[0].duration !== undefined ? `${fmtTime(f[0].duration)} · ${Math.min(f[0].width, f[0].height)}p · ${fmtSize(f[0].size)}` : `${f[0].width} × ${f[0].height} · ${fmtSize(f[0].size)}`

/** Long names lose their middle, never their extension. */
const Name = ({ text }: { text: string }) => { const dot = text.lastIndexOf('.'), cut = dot > 0 && text.length > 20 ? Math.max(dot - 3, 1) : text.length; return <div className="pill" title={text}><span>{text.slice(0, cut)}</span><span>{text.slice(cut)}</span></div> }

const Thumb = ({ f, c = '', out }: { f: FileInfo; c?: string; out?: string }) => f.thumb
  ? <img className={`thumb ${c} ${f.hasAlpha ? 'alpha' : ''}`} src={f.thumb} alt="" draggable={!!out} title={out ? t('Drag this into another app') : undefined} onPointerDown={(e) => out && e.stopPropagation()} onDragStart={(e) => { e.preventDefault(); if (out) novi.send('drag-out', out) }} />
  : <div className={`thumb blank ${c}`} style={{ animation: 'none' }} />

function Summary({ job }: { job: JobState }) {
  const o = job.outputs!, a = o.reduce((s, r) => s + r.size, 0), b = o.reduce((s, r) => s + r.srcSize, 0)
  const change = job.op === 'compress' ? t(`${fmtSize(b)} to ${fmtSize(a)}, ${Math.round((1 - a / b) * 100)}% smaller`) : fmtSize(a)
  const extra = [...(job.errors!.length ? [t(`${job.errors!.length} not saved. ${name(job.errors![0].src)}: ${job.errors![0].message}`)] : []), ...job.warnings!.map(t)]
  return <div className="note"><b>{o.length > 1 ? t(`${o.length} files saved`) : <bdi>{name(o[0].path)}</bdi>}</b> · <bdi>{change}</bdi>{extra.length > 0 && <small>{extra.join(' ')}</small>}</div>
}

createRoot(document.getElementById('root')!).render(<App />)
