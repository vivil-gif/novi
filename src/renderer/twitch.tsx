import './twitch.css'
import './shapes.css'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Check as Tick, FolderDown, FolderOpen, ImagePlus, Plus, X } from 'lucide-react'
import type { FileInfo } from '../shared/types'
import { TWITCH, type TwitchKind, type TwitchMade } from '../shared/twitch'
import { fmtSize } from '../shared/formats'
import { t } from '../shared/i18n'
import { applyLook } from './lang'
import { Shapes } from './shapes'
import { Check, Choice, Slider, api } from './ui'

interface Item { id: number; file: FileInfo; kind: TwitchKind; name: string; fit: 'whole' | 'fill'; cut: boolean; frame: number; made?: TwitchMade; key?: string; error?: string }
const keyOf = (i: Item) => [i.kind, i.fit, i.cut, i.kind === 'badge' ? i.frame : 0].join()
const ready = (i: Item) => !!i.made && i.key === keyOf(i)
const make = (i: Item, slot: string): Promise<TwitchMade | null> => api.engine('twitch', { path: i.file.path, look: { kind: i.kind, fit: i.fit, cut: i.cut, frame: i.frame } }, slot)
const KINDS: TwitchKind[] = ['emote', 'badge'], TITLE = { emote: 'Emotes', badge: 'Badges' }, ONE = { emote: 'Emote', badge: 'Badge' }
let ids = 0

const Face = ({ size }: { size: number }) => <svg width={size} height={size} viewBox="0 0 112 112"><circle cx="56" cy="56" r="52" fill="var(--soft)" /><circle cx="38" cy="46" r="8" fill="var(--well)" /><circle cx="74" cy="46" r="8" fill="var(--well)" /><path d="M32 66a26 26 0 0 0 48 0z" fill="var(--well)" /></svg>
const Shot = ({ m, size }: { m: TwitchMade; size: number }) => { const f = m.files.find((x) => x.size === size)!; return <img src={f.url} width={size} height={size} alt={`${size} px`} draggable={false} /> }

/** The finished files at their real size, on Twitch's dark and light chat. */
function Preview({ i }: { i: Item }) {
  const sizes = TWITCH[i.kind].sizes, m = i.made, tiny = sizes[2]
  const mini = m && <img className="mini" src={m.files[2].url} srcSet={m.files.map((f) => `${f.url} ${f.size / tiny}x`).join()} width={tiny} height={tiny} alt="" draggable={false} />
  return <div className={`shots ${ready(i) || i.error ? '' : 'busy'}`} dir="ltr">{['dark', 'light'].map((c) => <figure key={c} className={c}>
    <div className="sizes">{sizes.map((s) => <span key={s}><i style={{ width: s, height: s }}>{m && <Shot m={m} size={s} />}</i><small>{s} px</small></span>)}</div>
    <p className="chat">{i.kind === 'badge' && mini}<b>NOVI</b>: <bdi>{t('hello!')}</bdi> {i.kind === 'emote' && mini}</p></figure>)}</div>
}

function App() {
  const [items, setItems] = useState<Item[]>([]), [kind, setKind] = useState<TwitchKind | null>(null), [sel, setSel] = useState(0)
  const [waiting, setWaiting] = useState<FileInfo[]>([]), [run, setRun] = useState<{ n: number; of: number } | null>(null), [done, setDone] = useState(false)
  const [saved, setSaved] = useState(''), [saving, setSaving] = useState(false), [note, setNote] = useState<{ name?: string; text: string } | null>(null), [over, setOver] = useState(''), [look, setLook] = useState<any>(null)
  const now = useRef(items); now.current = items
  const stop = useRef(false), last = useRef<Pick<Item, 'fit'>>({ fit: 'whole' }), kindNow = useRef(kind); kindNow.current = kind
  const patch = useCallback((id: number, p: Partial<Item>) => setItems((l) => l.map((i) => (i.id === id ? { ...i, ...p } : i))), [])

  const add = useCallback((files: FileInfo[], k: TwitchKind) => {
    const fresh = files.map((file): Item => ({ id: ++ids, file, kind: k, name: file.name.replace(/\.[^.]+$/, ''), fit: last.current.fit, cut: false, frame: 0 }))
    setKind(k); setDone(false); setSaved('')
    if (fresh.length) { setItems((l) => [...l, ...fresh]); setSel(fresh[0].id) }
  }, [])
  const take = useCallback((r: { files: FileInfo[]; errors: { name: string; message: string }[] } | null, k: TwitchKind | null) => {
    if (!r) return
    setNote(r.errors.length ? { name: r.errors[0].name, text: r.errors[0].message } : null)
    if (k) add(r.files, k); else setWaiting((w) => [...w, ...r.files])
  }, [add])
  const pick = async (k: TwitchKind) => take(await api.twitchPick(), k)
  const drop = (e: React.DragEvent, k: TwitchKind | null) => { e.preventDefault(); e.stopPropagation(); setOver(''); if (run) return; const p = [...e.dataTransfer.files].map(api.pathOf).filter(Boolean); if (p.length) api.twitchAdd(p).then((r: any) => take(r, k)) }

  useEffect(() => {
    const show = (s: any) => { applyLook(s); setLook(s) }, offs = [api.on('settings', show), api.on('twitch-files', (r) => take(r, kindNow.current))]
    api.twitchInit().then((r: any) => { show(r.settings); take(r, null) })
    return () => offs.forEach((f) => f())
  }, [])

  const mine = items.filter((i) => i.kind === kind), cur = mine.find((i) => i.id === sel) ?? mine[0]
  // The chosen one is made for real, so what is shown is what gets saved.
  const want = cur && !run && !done && !ready(cur) && !cur.error ? `${cur.id}|${keyOf(cur)}` : ''
  useEffect(() => {
    if (!want) return
    const i = cur!, key = keyOf(i), timer = setTimeout(() => make(i, 'twitch').then((made) => made && patch(i.id, { made, key, error: undefined }), (e) => patch(i.id, { error: e.message })), i.made ? 140 : 0)
    return () => clearTimeout(timer)
  }, [want])
  const set = (p: Partial<Item>) => { if (p.fit) last.current = { fit: p.fit }; patch(cur!.id, { ...p, ...('name' in p ? {} : { error: undefined }) }); setSaved('') }
  const remove = (id: number) => { const at = mine.findIndex((i) => i.id === id); setItems((l) => l.filter((i) => i.id !== id)); if (id === cur?.id) setSel((mine[at + 1] ?? mine[at - 1])?.id ?? 0); setSaved('') }

  const convert = async () => {
    stop.current = false; setNote(null); setSaved('')
    const todo = now.current.filter((i) => !ready(i)), of = now.current.length; let n = of - todo.length, next = 0
    setRun({ n, of })
    await Promise.all([0, 1].map(async (lane) => {
      while (!stop.current && next < todo.length) {
        const i = todo[next++]
        try { const made = await make(i, 'twitch-all' + lane); if (made) patch(i.id, { made, key: keyOf(i), error: undefined }) } catch (e: any) { patch(i.id, { error: e.message }) }
        setRun({ n: ++n, of })
      }
    }))
    setRun(null); if (!stop.current) setDone(true)
  }
  const good = items.filter(ready), bad = items.filter((i) => i.error)
  const save = async (how: 'zip' | 'dir') => {
    setNote(null); setSaving(true)
    try { const p = await api.twitchSave(good.map((i) => ({ name: i.name, kind: i.kind, files: i.made!.files.map(({ size, path }) => ({ size, path })) })), how); if (p) setSaved(p) } catch (e: any) { setNote({ text: e.message }) }
    setSaving(false)
  }
  if (!look) return null
  const oops = note && <p className="oops" role="alert">{note.name && <><bdi>{note.name}</bdi>: </>}{t(note.text)}</p>
  const guard = { onDragOver: (e: React.DragEvent) => e.preventDefault(), onDrop: (e: React.DragEvent) => drop(e, kind) }

  if (!kind) return <div className="room start" {...guard}>{look.shapes && <Shapes />}<header /><main>
    <h1>{t('What are we making?')}</h1>{waiting.length > 1 && <p className="lead">{t(`${waiting.length} files`)}</p>}
    <div className="pair" dir="ltr">{KINDS.map((k) => <button key={k} data-kind={k} className={`big ${over === k ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver(k) }} onDragLeave={() => setOver('')} onDrop={(e) => drop(e, k)}
      onClick={() => { add(waiting, k); setWaiting([]) }}>
      <span className="row3">{TWITCH[k].sizes.map((s) => (k === 'emote' ? <Face key={s} size={s} /> : <img key={s} src="logo-small.png" width={s} height={s} alt="" draggable={false} />))}</span>
      <strong dir="auto">{t(ONE[k])}</strong><small dir="auto">{t(k === 'emote' ? 'The little pictures people send in chat. Still or moving.' : 'The tiny picture beside a subscriber’s name. Always still.')}</small></button>)}</div>{oops}</main></div>

  if (done) return <div className="room done" {...guard}><header /><main>
    <h1>{t(good.length ? 'All ready!' : 'That did not work.')}</h1>{good.length > 0 && <p className="lead">{t('Every picture in all three sizes, sorted into one folder.')}</p>}
    <div className="results">{KINDS.map((k) => { const l = good.filter((i) => i.kind === k); return l.length > 0 && <section key={k}><h2>{t(TITLE[k])}</h2><ul>{l.map((i) => <li key={i.id} dir="ltr"><span className="row3">{TWITCH[k].sizes.map((s) => <Shot key={s} m={i.made!} size={s} />)}</span><bdi>{i.name}</bdi></li>)}</ul></section> })}
      {bad.map((i) => <p key={i.id} className="oops"><bdi>{i.name}</bdi>: {t(i.error!)}</p>)}</div>{oops}</main>
    <footer><button className="btn plain" onClick={() => setDone(false)}><Plus size={18} />{t('Add or change')}</button>
      <span className="said" role="status">{saved && <><Tick size={18} /><bdi>{saved.split('\\').pop()}</bdi><button className="btn plain" onClick={() => api.reveal(saved)}><FolderOpen size={18} />{t('Show it')}</button></>}</span>
      <button className="btn" disabled={!good.length || saving} onClick={() => save('dir')}>{t('Save as a folder')}</button>
      <button className="btn go" disabled={!good.length || saving} onClick={() => save('zip')}><FolderDown size={19} />{t('Download ZIP')}</button></footer></div>

  const m = cur?.made, rule = TWITCH[kind], still = !!cur && !cur.file.animated
  return <div className={`room work ${over ? 'over' : ''}`} onDragOver={(e) => { e.preventDefault(); setOver('all') }} onDragLeave={(e) => { if (!e.relatedTarget) setOver('') }} onDrop={(e) => drop(e, kind)}>
    <header><div className="choice" role="group" aria-label={t('What are we making?')} dir="ltr">{KINDS.map((k) => { const n = items.filter((i) => i.kind === k).length; return <button key={k} data-kind={k} aria-pressed={k === kind} disabled={!!run} onClick={() => { setKind(k); setNote(null) }}><span dir="auto">{t(TITLE[k])}</span>{n > 0 && <b>{n}</b>}</button> })}</div></header>
    <main>{!cur ? <button className="empty" onClick={() => pick(kind)}><ImagePlus size={44} strokeWidth={1.6} /><strong>{t(kind === 'emote' ? 'Add pictures or GIFs' : 'Add pictures')}</strong><small>{t('Click to choose, or drop them here. As many as you like.')}</small></button> : <>
      <ul className="strip" aria-label={t(TITLE[kind])}>{mine.map((i) => <li key={i.id} className={i.error ? 'bad' : ''}><button aria-pressed={i.id === cur.id} disabled={!!run} title={i.name} onClick={() => setSel(i.id)}><span>{(i.made?.files[0].url ?? i.file.thumb) && <img src={i.made?.files[0].url ?? i.file.thumb} alt="" draggable={false} />}</span><bdi>{i.name}</bdi></button><button className="x" disabled={!!run} aria-label={`${t('Remove')} ${i.name}`} onClick={() => remove(i.id)}><X size={13} strokeWidth={3} /></button></li>)}
        <li><button className="more" disabled={!!run} aria-label={t('Add more')} title={t('Add more')} onClick={() => pick(kind)}><span><Plus size={30} /></span><bdi>{t('Add more')}</bdi></button></li></ul>
      <div className="bench"><div className="see"><Preview i={cur} />
          <p className="facts">{cur.error ? null : !m ? <span>{t('Getting it ready…')}</span> : m.animated ? <><span>{t('Moving GIF')}</span><span>{t(`${m.frames} frames`)}</span><bdi dir="ltr">{fmtSize(m.files[0].bytes)}</bdi></> : <><span>PNG</span><bdi dir="ltr">{fmtSize(m.files[0].bytes)}</bdi></>}</p></div>
        <div className="side" key={cur.id}><fieldset disabled={!!run}>
          <label className="name"><span>{t('Name')}</span><input dir="auto" value={cur.name} maxLength={60} onChange={(e) => set({ name: e.target.value })} /></label>
          <div className="line"><span>{t('In the square')}</span><Choice value={cur.fit} options={[['whole', 'Whole picture'], ['fill', 'Fill it']]} onChange={(fit) => set({ fit })} label="In the square" /></div>
          {still && <Check on={cur.cut} onChange={(cut) => set({ cut })}>Remove the background</Check>}
          {!still && kind === 'badge' && <><Slider label="Which moment?" min={1} max={Math.max(2, m?.had ?? 2)} value={cur.frame + 1} onChange={(v) => set({ frame: v - 1 })} /><p>{t('Badges cannot move, so pick the best moment of your GIF.')}</p></>}
          {mine.length > 1 && <button className="btn plain" onClick={() => { setItems((l) => l.map((i) => (i.kind === kind ? { ...i, fit: cur.fit, cut: !i.file.animated && still ? cur.cut : i.cut, error: undefined } : i))) }}>{t('Use these for all of them')}</button>}
          {m && ready(cur) && <div className="tips">{m.opaque && <p>{t(still ? 'Emotes and badges need a see-through background. Turn on Remove the background above.' : 'Emotes and badges need a see-through background, and this GIF has none.')}</p>}
            {m.frames < m.had && m.animated && <p>{t(`An emote can have 60 frames at most. I kept ${m.frames} of ${m.had}, and the speed stays the same.`)}</p>}
            {m.small && <p>{t(`This picture is smaller than ${rule.sizes[0]} px, so the biggest size may look soft.`)}</p>}</div>}
          {cur.error && <p className="oops" role="alert">{t(cur.error)}</p>}</fieldset></div></div></>}{oops}</main>
    <footer>{run ? <><div className="bar" role="progressbar" aria-valuenow={run.n} aria-valuemax={run.of}><i style={{ transform: `scaleX(${run.n / run.of})` }} /></div><button className="btn" onClick={() => { stop.current = true; api.twitchStop() }}>{t('Cancel')}</button></>
      : <><span className="said" /><button className="btn go" disabled={!items.length} onClick={convert}>{t(items.length > 1 ? `Convert all ${items.length}` : 'Convert')}</button></>}</footer></div>
}
createRoot(document.getElementById('root')!).render(<App />)
