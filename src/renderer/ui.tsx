import { t } from '../shared/i18n'
import { tr } from './lang'
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Api } from '../main/preload'
import type { FileInfo } from '../shared/types'
declare const novi: Api
export const api = novi
// A window left open behind a game stops moving. Its video stays paused afterwards, so sound never starts by itself.
api.on('rest', (on: boolean) => { document.documentElement.toggleAttribute('data-rest', on); if (on) document.querySelectorAll('video').forEach((v) => v.pause()) })

export const Plate = ({ title, children, dim }: { title?: string; children: ReactNode; dim?: boolean }) => <section className={`plate ${dim ? 'dim' : ''}`}>{title && <h2>{t(title)}</h2>}{children}</section>

export function Slider({ label, value, min = -100, max = 100, step = 1, show, onChange, onStart }: { label: string; value: number; min?: number; max?: number; step?: number; show?: string; onChange: (v: number) => void; onStart?: () => void }) {
  const at = (v: number) => ((v - min) / (max - min)) * 100, zero = at(Math.max(min, 0)), here = at(value)
  return <label className="slider"><span>{t(label)}</span><output>{show ?? (min < 0 && value > 0 ? `+${value}` : value)}</output>
    <input type="range" aria-label={t(label)} aria-valuetext={show} {...{ min, max, step, value }} style={{ '--a': `${Math.min(zero, here)}%`, '--b': `${Math.max(zero, here)}%` } as any} onPointerDown={onStart} onDoubleClick={() => onChange(Math.max(min, 0))} onChange={(e) => onChange(+e.target.value)} /></label>
}
export const Choice = <T extends string | number | null>({ value, options, onChange, label }: { value: T; options: [T, ReactNode, string?][]; onChange: (v: T) => void; label?: string }) =>
  <div className={`choice ${options.some((o) => o[2]) ? 'icons' : ''} ${options.length > 4 ? (options.length === 8 || options.length === 7 ? 'c4' : options.length === 6 ? 'c3' : 'c5') : ''}`} role="group" aria-label={label && t(label)}>{options.map(([v, l, tip]) => <button key={String(v)} aria-pressed={v === value} aria-label={tip && t(tip)} title={tip && t(tip)} onClick={() => onChange(v)}>{tr(l)}</button>)}</div>
export const Check = ({ on, onChange, children, note }: { on: boolean; onChange: (v: boolean) => void; children: ReactNode; note?: string }) =>
  <label className="check"><input type="checkbox" role="switch" checked={on} onChange={(e) => onChange(e.target.checked)} /><span>{tr(children)}{note && <small>{t(note)}</small>}</span></label>

/** Keeps whatever is being typed until it parses, so clearing a field never snaps back mid-edit. */
export function Num({ value, onChange, min = 0, max = 1e9, unit, label, step = 1 }: { value: number | ''; onChange: (v: number) => void; min?: number; max?: number; unit?: string; label: string; step?: number }) {
  const [text, setText] = useState<string | null>(null)
  return <label className="unit"><input className="num" aria-label={t(label)} type="number" {...{ min, max, step }} value={text ?? value} onFocus={(e) => e.target.select()}
    onChange={(e) => { setText(e.target.value); const v = parseFloat(e.target.value); if (v >= min && v <= max) onChange(v) }} onBlur={() => setText(null)} />{unit && t(unit)}</label>
}
export const COLORS = ['#ff3b30', '#ff9f0a', '#ffd60a', '#30c552', '#2a78f0', '#ffffff', '#000000']
export const Colors = ({ value, onChange, colors = COLORS }: { value: string; onChange: (c: string) => void; colors?: string[] }) =>
  <div className="swatches" role="group" aria-label={t('Color')}>{colors.map((c) => <button key={c} style={{ background: c }} aria-label={c} aria-pressed={c === value} onClick={() => onChange(c)} />)}<input type="color" aria-label={t('Another color')} title={t('Another color')} value={value} onChange={(e) => onChange(e.target.value)} /></div>

export function useHistory<T>(initial: T) {
  const [h, setH] = useState({ past: [] as T[], now: initial, next: [] as T[] })
  const mark = useCallback(() => setH((s) => ({ past: [...s.past.slice(-60), s.now], now: s.now, next: [] })), []) // call once before a drag
  const draft = useCallback((v: T | ((o: T) => T)) => setH((s) => ({ ...s, now: typeof v === 'function' ? (v as any)(s.now) : v })), [])
  const set = useCallback((v: T | ((o: T) => T)) => setH((s) => ({ past: [...s.past.slice(-60), s.now], now: typeof v === 'function' ? (v as any)(s.now) : v, next: [] })), [])
  const undo = useCallback(() => setH((s) => (s.past.length ? { past: s.past.slice(0, -1), now: s.past.at(-1)!, next: [s.now, ...s.next] } : s)), [])
  const redo = useCallback(() => setH((s) => (s.next.length ? { past: [...s.past, s.now], now: s.next[0], next: s.next.slice(1) } : s)), [])
  return { value: h.now, set, draft, mark, undo, redo, canUndo: h.past.length > 0, canRedo: h.next.length > 0 }
}
export type History = Pick<ReturnType<typeof useHistory<any>>, 'undo' | 'redo' | 'canUndo' | 'canRedo'>

/** The largest box of the given shape that fits in the element. */
export function useFit(w: number, h: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState({ w: 0, h: 0 })
  useLayoutEffect(() => {
    const el = ref.current!
    const ro = new ResizeObserver(() => { const k = Math.min(el.clientWidth / w, el.clientHeight / h, Math.max(1, 480 / Math.max(w, h))); setBox({ w: Math.max(1, w * k), h: Math.max(1, h * k) }) })
    ro.observe(el)
    return () => ro.disconnect()
  }, [w, h])
  return { ref, box }
}

/** Runs an async call when inputs settle and ignores answers that arrive late. */
export function useSettled<T>(run: () => Promise<T | null>, deps: any[], delay = 200) {
  const [value, setValue] = useState<T | null>(null), [busy, setBusy] = useState(true), [error, setError] = useState('')
  const n = useRef(0)
  useEffect(() => {
    const id = ++n.current
    setBusy(true)
    const t = setTimeout(async () => {
      try { const v = await run(); if (id === n.current && v) { setValue(v); setError('') } }
      catch (e: any) { if (id === n.current) { setError(e.message); setValue(null) } }
      if (id === n.current) setBusy(false)
    }, delay)
    return () => clearTimeout(t)
  }, deps)
  return { value, busy, error }
}

export function useImage(f: FileInfo) {
  const [url, setUrl] = useState(''), [error, setError] = useState('')
  useEffect(() => { let live = true; setUrl(''); setError(''); if (f.kind !== 'image') return; api.engine('previewImage', { path: f.path }).then((r) => live && setUrl(r.url), (e) => live && setError(e.message)); return () => { live = false } }, [f.path])
  return { url, error }
}

/** Pointer drag in 0..1 coordinates of an element. */
export function drag(e: React.PointerEvent, el: Element, move: (p: { x: number; y: number }, m: PointerEvent) => void, done?: () => void) {
  const r = el.getBoundingClientRect()
  const at = (m: { clientX: number; clientY: number }) => ({ x: (m.clientX - r.left) / r.width, y: (m.clientY - r.top) / r.height })
  const mv = (m: PointerEvent) => move(at(m), m)
  const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up); removeEventListener('pointercancel', up); done?.() }
  addEventListener('pointermove', mv); addEventListener('pointerup', up); addEventListener('pointercancel', up)
  return at(e)
}
export const clamp = (v: number, a = 0, b = 1) => Math.max(a, Math.min(b, v))
