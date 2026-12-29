import './settings.css'
import './shapes.css'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import type { Settings, UpdateState } from '../shared/types'
import { t } from '../shared/i18n'
import { isGreedy, isMod, modsOf, pretty, shortcutOf } from '../shared/keys'
import { applyLook } from './lang'
import { Shapes } from './shapes'
import { THEMES, type ThemeName } from '../shared/themes'
import { Check, Choice, Slider, api } from './ui'
import { FolderDown, Gift, Hand, Inbox, Info, Keyboard, Languages, Palette, Star } from 'lucide-react'

/** The parts of the page: the icon, the plain name for finding it, and the title. */
const ROOMS = [
  ['language', Languages, 'Language', 'Which one do we speak?'],
  ['look', Palette, 'Colors', 'What color are we feeling?'],
  ['hold', Hand, 'Press and hold', 'Hold a file, get a wheel!'],
  ['badge', Star, 'NOVI logo', 'A tiny star beside your files'],
  ['keys', Keyboard, 'Shortcut', 'The secret handshake'],
  ['drop', Inbox, 'Drop spot', 'Drag it, drop it, done!'],
  ['results', FolderDown, 'Saving', 'Where do your new files go?'],
  ['update', Gift, 'Updates', 'Got anything new?'],
  ['app', Info, 'NOVI itself', 'All about me'],
] as const
type Room = (typeof ROOMS)[number][0]

/** The button that waits for new keys. It always stops waiting: after a key, a click elsewhere, Escape, or when the window loses the keyboard. */
function Keys({ now, on, error }: { now: string; on: boolean; error: string }) {
  const [rec, setRec] = useState(false), [held, setHeld] = useState(''), [tip, setTip] = useState(''), btn = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (!on) setRec(false) }, [on])
  useEffect(() => {
    if (!rec) return
    let down = '', done = false, picked = false // the app itself stops listening when it gets the new keys
    const hold = (s: string) => { down = s; setHeld(s) }, stop = () => { done = true; setRec(false); setHeld('') }
    const use = async (e: KeyboardEvent) => {
      const keys = shortcutOf(e); if (!keys) return setTip('I can’t use that key. Try another one!')
      picked = true; stop(); setTip('')
      addEventListener('keyup', () => api.listenShortcut(false), { capture: true, once: true }) // let go: from now on the keys open the wheel
      if (!(await api.pickShortcut(keys))) setTip('Windows or another program already uses those keys. Try others!')
    }
    const press = (e: KeyboardEvent) => {
      e.preventDefault(); e.stopPropagation(); if (done || e.repeat) return
      if (isMod(e.key)) { setTip(''); return hold(modsOf(e).join('+')) }
      if (e.key === 'Escape' && !modsOf(e).length) { setTip(''); return stop() }
      void use(e)
    }
    const release = (e: KeyboardEvent) => {
      if (done) return
      e.preventDefault(); if (e.key === 'PrintScreen') return void use(e) // Windows only tells when it is let go
      if (isMod(e.key) && down) { const left = modsOf(e).join('+'); hold(left); if (!left) setTip('Press one more key with it! If nothing happens, Windows or another program already uses those keys.') }
    }
    const away = () => { if (down) setTip('Windows or another program already uses those keys. Try others!'); stop() }
    const click = (e: PointerEvent) => { if (!btn.current?.contains(e.target as Node)) { setTip(''); stop() } }
    void api.listenShortcut(true)
    addEventListener('keydown', press, true); addEventListener('keyup', release, true); addEventListener('blur', away); addEventListener('pointerdown', click, true)
    return () => { removeEventListener('keydown', press, true); removeEventListener('keyup', release, true); removeEventListener('blur', away); removeEventListener('pointerdown', click, true); if (!picked) void api.listenShortcut(false) }
  }, [rec])
  const say = tip || (rec ? 'Any key works! Click somewhere else to keep the old ones.' : on && !error && isGreedy(now) ? 'While I’m on, these keys only call me. They won’t do anything else.' : '')
  return <><div className="row tall"><span>{t('The magic keys')}{say && <small role="status">{t(say)}</small>}</span><button ref={btn} className={`btn keys ${rec ? 'rec' : ''}`} disabled={!on} onClick={() => { setTip(''); setRec(!rec) }}>{held ? <bdi dir="ltr">{pretty(held)} + …</bdi> : rec ? t('Press your new keys!') : <bdi dir="ltr">{pretty(now)}</bdi>}</button></div>
    {on && error && !rec && <p className="oops" role="alert">{t(error)}</p>}</>
}

/** Holding the star for the chosen time shows what that time feels like. Nothing is saved. */
function TryHold({ ms }: { ms: number }) {
  const [st, setSt] = useState<'' | 'on' | 'won' | 'early'>(''), timer = useRef(0)
  const start = () => { clearTimeout(timer.current); setSt('on'); timer.current = window.setTimeout(() => setSt('won'), ms) }
  const end = () => { clearTimeout(timer.current); setSt((s) => (s === 'on' ? 'early' : s)) }
  useEffect(() => () => clearTimeout(timer.current), [])
  return <div className="try"><button className={`hug ${st}`} style={{ '--ms': `${ms}ms` } as any} aria-label={t('Try it on me!')} onPointerDown={start} onPointerUp={end} onPointerLeave={() => st === 'on' && end()} onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) start() }} onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') end() }}>
    <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="46" /><circle className="fill" cx="50" cy="50" r="46" pathLength="100" /></svg><img src="logo-small.png" alt="" draggable={false} /></button>
    <span role="status">{t(st === 'on' ? 'Keep holding…' : st === 'won' ? 'Tadaaa! That’s the one!' : st === 'early' ? 'Aww, too quick! Hold a bit longer.' : 'Try it on me!')}</span></div>
}

const PLAIN = (Object.keys(THEMES) as ThemeName[]).filter((k) => k !== 'original'), STARRY = (Object.keys(THEMES) as ThemeName[]).filter((k) => k !== 'simple')
/** One group of looks to choose from. */
const Looks = ({ title, note, names, stars, on, pick }: { title: string; note: string; names: ThemeName[]; stars?: boolean; on: ThemeName | null; pick: (n: ThemeName) => void }) => <div className="looks" role="group" aria-label={t(title)}><h3>{t(title)}</h3><p>{t(note)}</p>
  <div className="themes">{names.map((k) => { const c = THEMES[k]; return <button key={k} aria-pressed={on === k} onClick={() => pick(k)}><i aria-hidden="true" className={stars ? 'starry' : ''} style={{ background: k === 'simple' ? '#5d6165' : c.bg }}><b style={{ background: k === 'simple' ? '#c5ccd1' : c.act }} /><b style={{ background: c.pick }} /></i>{t(c.name)}</button> })}</div></div>

/** What the updater is doing, in one line, one note and one button. */
function Update({ u, version }: { u: UpdateState; version: string }) {
  const go = (what: string) => () => api.updates(what), v = u.version
  const [line, note, button, act]: [string, string?, string?, (() => void)?] =
    u.status === 'checking' ? ['Hmm, let me look…', undefined, 'Check for updates']
    : u.status === 'latest' ? ['You have the newest NOVI. Yay!', undefined, 'Check for updates', go('check')]
    : u.status === 'available' ? [`NOVI ${v} is here!`, ...(u.installed ? ['One click! I download what changed, close for a moment, and come back new. Your settings stay.', 'Update now', go('get')] : ['This copy of NOVI was not installed, so it can’t update itself. Get the new one from the website.', 'Open the website', () => api.getNovi()]) as [string, string, () => void]]
    : u.status === 'downloading' ? [`Bringing you NOVI ${v}…`, 'You can keep using me meanwhile.', 'Cancel', go('cancel')]
    : u.status === 'ready' ? [`NOVI ${v} is ready!`, u.busy ? 'You still have something open. Finish it first, then restart me. If you quit instead, I update on my way out.' : 'If you quit instead, I update on my way out.', 'Restart NOVI', go('restart')]
    : u.status === 'installing' ? ['See you in a moment!', undefined]
    : u.status === 'failed' && u.failed === 'download' ? ['Oh no, the update didn’t finish.', 'Nothing changed, so NOVI still works. Check your internet and free space, then try again.', 'Try again', go('get')]
    : u.status === 'failed' ? ['Hmm, I couldn’t check.', 'Is the internet on? Try again in a little while.', 'Try again', go('check')]
    : [`You have NOVI ${version}`, undefined, 'Check for updates', go('check')]
  return <div className="fresh"><div className="row"><span role="status">{t(line)}{note && <small>{t(note)}</small>}</span>{button && <button className="btn" disabled={!act} onClick={act}>{t(button)}</button>}</div>
    {u.status === 'downloading' && <div className="bar" role="progressbar" aria-label={t(line)} aria-valuemin={0} aria-valuemax={100} aria-valuenow={u.percent}><i style={{ transform: `scaleX(${(u.percent ?? 0) / 100})` }} /></div>}</div>
}

function App() {
  const [s, setS] = useState<(Settings & { shortcutError: string; startupBlocked: boolean; packaged: boolean; version: string }) | null>(null), [up, setUp] = useState<UpdateState | null>(null)
  const [room, setRoom] = useState<Room>('language'), list = useRef<HTMLDivElement>(null), going = useRef(0)
  useEffect(() => { const get = (x: any) => { applyLook(x); document.title = t('NOVI settings'); setS(x) }; api.getSettings().then(get); return api.on('settings', get) }, [])
  useEffect(() => { api.updates().then(setUp); return api.on('update', setUp) }, [])
  const go = (r: Room) => { setRoom(r); going.current = Date.now() + 900; list.current!.querySelector(`[data-room=${r}]`)!.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }) }
  // The notice and the tray open the page at the updates.
  const ready = !!(s && up); useEffect(() => { if (!ready) return; if (location.hash === '#update') go('update'); return api.on('room', go) }, [ready])
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape') window.close() }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) }, [])
  if (!s) return null
  const save = (p: Partial<Settings>) => { const next = { ...s, ...p }; if ('theme' in p || 'shapes' in p) applyLook(next); setS(next); api.setSettings(p) }
  const corner = [[0, 0], [1, 0], [0, 1], [1, 1]].findIndex(([x, y]) => Math.abs(s.badgePos.x - x) < 0.02 && Math.abs(s.badgePos.y - y) < 0.02)
  // The rooms are one long page. The menu follows the scrolling, and a click on it scrolls there.
  const follow = () => { const el = list.current!; if (going.current > Date.now()) return; const top = el.scrollTop + 150, rooms = [...el.children] as HTMLElement[]; setRoom((el.scrollTop + el.clientHeight > el.scrollHeight - 4 ? rooms.at(-1)! : rooms.findLast((r) => r.offsetTop <= top) ?? rooms[0]).dataset.room as Room) }
  const at = (r: Room, body: ReactNode) => { const [, , , title] = ROOMS.find((x) => x[0] === r)!; return <section className="plate" data-room={r} aria-labelledby={`h-${r}`}><h2 id={`h-${r}`}>{t(title)}</h2>{body}</section> }

  return <div className="home">
    <div className="menu"><header><img src="logo-small.png" alt="" /><h1>{t('NOVI’s cozy home')}</h1></header>
      <nav aria-label={t('Rooms')}>{ROOMS.filter(([r]) => r !== 'update' || up).map(([r, Icon, name]) => <button key={r} aria-current={r === room || undefined} title={t(name)} onClick={() => go(r)}><Icon size={19} strokeWidth={2.1} aria-hidden="true" /><span>{t(name)}</span>{r === 'update' && up?.version && <i className="dot" role="img" aria-label={t('New version')} />}</button>)}</nav>{s.shapes && <Shapes n={16} />}</div>

    <main ref={list} onScroll={follow}>
      {at('language', <><Choice label="Interface language" value={s.language} options={[['en', <span lang="en">English</span>], ['ar', <span lang="ar">العربية</span>]]} onChange={(v) => save({ language: v })} /><p>{t('I switch right away. Magic!')}</p></>)}
      {at('look', <><Looks title="Plain" note="Just the wheel, nothing around it." names={PLAIN} on={!s.shapes ? s.theme : null} pick={(theme) => save({ theme, shapes: false })} />
        <Looks title="With stars and clouds" note="Same colors, plus little friends floating around." names={STARRY} stars on={s.shapes || s.theme === 'original' ? s.theme : null} pick={(theme) => save({ theme, shapes: theme !== 'original' })} /></>)}
      {at('hold', <><Check on={s.hold} onChange={(v) => save({ hold: v })} note="Hold the mouse button on a picture or video, in File Explorer or on the desktop. Slide to what you want and let go! Scroll to see more. Changed your mind? Let go in the middle or press Escape.">Pop the wheel open when I hold a file</Check>
        <div className="row"><span>{t('How do you call it?')}</span><Choice value={s.holdAlt ? 'alt' : 'hold'} options={[['hold', 'Just hold'], ['alt', 'Alt + hold']]} onChange={(v) => save({ holdAlt: v === 'alt' })} /></div>
        <div className="row"><span>{t('What shows up first?')}</span><Choice value={s.holdFirst} options={[['formats', 'Formats'], ['tools', 'Tools']]} onChange={(v) => save({ holdFirst: v as Settings['holdFirst'] })} /></div>
        <div className="pair"><Slider label="How long to hold" min={200} max={800} step={50} value={s.holdDelay} show={t(`${(s.holdDelay / 1000).toFixed(2)} s`)} onChange={(v) => save({ holdDelay: v })} /><TryHold ms={s.holdDelay} /></div></>)}
      {at('badge', <><Check on={s.badge} onChange={(v) => save({ badge: v })} note="I pop up when a picture or video is open in Photos, Media Player and other viewers I know. Click me for the wheel! Store apps in full screen hide me, but the shortcut below still works there and minimizes the player.">Show my little star beside open files</Check>
        <div className="row tall"><span>{t('Where do I sit?')}<small>{t('Psst, you can drag me anywhere too!')}</small></span>
          <div className="screen" role="group" aria-label={t('Where do I sit?')}>{['Top left', 'Top right', 'Bottom left', 'Bottom right'].map((n, i) => <button key={n} aria-label={t(n)} title={t(n)} aria-pressed={corner === i} onClick={() => save({ badgePos: { x: i % 2, y: i > 1 ? 1 : 0 } })} />)}<img src="logo-small.png" alt="" style={{ left: `calc(${s.badgePos.x * 100}% + ${8 - s.badgePos.x * 44}px)`, top: `calc(${s.badgePos.y * 100}% + ${8 - s.badgePos.y * 44}px)` }} draggable={false} /></div></div>
        <div className="row wrap"><span>{t('If you hide me, I come back')}</span><Choice value={s.badgeAgain} options={[['next', 'With the next file'], ['window', 'With the next window'], ['restart', 'When NOVI restarts']]} onChange={(v) => save({ badgeAgain: v as Settings['badgeAgain'] })} /></div></>)}
      {at('keys', <><Check on={s.shortcutOn} onChange={(v) => save({ shortcutOn: v })} note="Works anywhere! Pick files in File Explorer or on the desktop, or open one in a viewer, then press the keys. The wheel pops up right at your mouse.">Call the wheel with my keyboard</Check>
        <Keys now={s.shortcut} on={s.shortcutOn} error={s.shortcutError} /></>)}
      {at('drop', <><div className="row"><span>{t('When do I show it?')}</span><Choice value={s.dropTarget} options={[['drag', 'While you drag'], ['always', 'All the time'], ['off', 'Nope, never']]} onChange={(v) => save({ dropTarget: v })} /></div>
        <p>{(s.dropTarget === 'off' ? ['Okay, no drop spot for now. It went to sleep!'] : ['A tiny wheel waits at the edge of your screen. Drag files onto it, the big wheel opens under your mouse, then drop them on what you want!', ...(s.dropTarget === 'drag' ? ['It only peeks out while you drag pictures or videos from File Explorer.', 'Wanna move it? Pick “All the time” first.'] : [])]).map(t).join(' ')}</p></>)}
      {at('results', <><div className="row"><span>{t('Put them')}</span><Choice value={s.destDir ? 'dir' : 'beside'} options={[['beside', 'Right beside the original'], ['dir', s.destDir ? <bdi>{s.destDir.split('\\').pop() || s.destDir}</bdi> : 'In a folder I pick']]} onChange={async (v) => { if (v === 'beside') return save({ destDir: '' }); const d = await api.pickFolder(); if (d) save({ destDir: d }) }} /></div>
        <Slider label="How pretty? (quality for one-move conversions)" min={30} max={100} value={s.quality} onChange={(v) => save({ quality: v })} /><p>{t('Your originals stay safe and sound. I never touch them!')}</p></>)}
      {up && at('update', <><Update u={up} version={s.version} />
        <Check on={s.updates} onChange={(v) => save({ updates: v })} note="When I start and about twice a day, I ask GitHub for the newest version number. I say nothing about you or your files.">Look for updates by myself</Check></>)}
      {at('app', <><div className="pair"><Slider label="How big is the wheel?" min={30} max={130} step={5} value={Math.round(s.wheelScale * 100)} show={`${Math.round(s.wheelScale * 100)}%`} onChange={(v) => save({ wheelScale: v / 100 })} />
        <div className="mini" aria-hidden="true"><svg viewBox="-50 -50 100 100" style={{ transform: `scale(${s.wheelScale / 1.3})` }}><circle r="48" />{Array.from({ length: 9 }, (_, i) => { const p = (r: number, a: number) => `${r * Math.sin(a)} ${-r * Math.cos(a)}`, a = (i - 0.44) * 0.698, b = (i + 0.44) * 0.698; return <path key={i} d={`M${p(20, a)}L${p(44, a)}A44 44 0 0 1 ${p(44, b)}L${p(20, b)}A20 20 0 0 0 ${p(20, a)}Z`} /> })}</svg></div></div>
        <Check on={s.background} onChange={(v) => save({ background: v })} note={s.background ? 'Press and hold and my little star work while I’m there. Wanna say bye? Quit from my tray icon.' : 'When you close the wheel, I go to sleep. Press and hold and my little star nap too.'}>Let me live in the tray, by the clock</Check>
        {s.packaged && <Check on={s.launchAtLogin} onChange={(v) => save({ launchAtLogin: v })} note={s.startupBlocked ? 'Windows said no to this one! Turn NOVI on in Windows Settings, under Apps, Startup.' : undefined}>Wake me up with Windows</Check>}
        <div className="about"><img src="logo.png" alt="" /><span>{t(`Version ${s.version}`)}</span></div></>)}
    </main></div>
}
createRoot(document.getElementById('root')!).render(<App />)
