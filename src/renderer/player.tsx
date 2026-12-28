import { t } from '../shared/i18n'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Pause, Play, Rewind, SkipBack, SkipForward, Volume2, VolumeX } from 'lucide-react'
import type { FileInfo } from '../shared/types'
import { fmtTime } from '../shared/formats'
import { api, clamp, drag } from './ui'

export interface Clip { video: React.RefObject<HTMLVideoElement | null>; time: number; playing: boolean; ready: boolean; url: string; seek: (t: number) => void; toggle: () => void; status: { error: string; proxy: number | null }; bind: any }

/** Plays the original when the window can decode it, and a small converted copy when it cannot. */
export function useClip(f: FileInfo, range?: { start: number; end: number }, rate = 1): Clip {
  const video = useRef<HTMLVideoElement>(null)
  const [url, setUrl] = useState(''), [time, setTime] = useState(0), [playing, setPlaying] = useState(false), [ready, setReady] = useState(false)
  const [status, setStatus] = useState<{ error: string; proxy: number | null }>({ error: '', proxy: null })
  const tried = useRef(false), lim = useRef(range)
  lim.current = range

  const useProxy = useCallback(() => {
    if (tried.current) return
    tried.current = true; setReady(false); setStatus({ error: '', proxy: 0 })
    api.engine('proxy', { path: f.path }, 'proxy').then((r) => { if (r) { setUrl(r.url); setStatus({ error: '', proxy: null }) } }, (e) => setStatus({ error: e.message, proxy: null }))
  }, [f.path])

  useEffect(() => {
    let live = true
    tried.current = false; setReady(false); setTime(0); setStatus({ error: '', proxy: null }); setUrl('')
    if (!f.path) return // an image is open, so there is nothing to play
    const native = ['mp4', 'mov', 'm4v', 'webm', 'mkv'].includes(f.format) && ['h264', 'vp8', 'vp9', 'av1'].includes(f.vcodec ?? '') && !f.hdr
    if (native) api.mediaUrl(f.path).then((u) => live && setUrl(u)); else useProxy()
    const off = api.on('engine-progress', (slot: string, p: number) => slot === 'proxy' && live && setStatus((s) => (s.proxy === null ? s : { ...s, proxy: p })))
    return () => { live = false; off() }
  }, [f.path, useProxy])

  useEffect(() => { if (video.current) video.current.playbackRate = clamp(rate, 0.0625, 16) }, [rate, ready])
  useEffect(() => {
    if (!playing) return
    let id = 0
    const tick = () => {
      const v = video.current
      if (v) { const r = lim.current; if (r && v.currentTime >= r.end) v.currentTime = r.start; setTime(v.currentTime) }
      id = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(id)
  }, [playing])

  const seek = useCallback((to: number) => { const v = video.current; to = clamp(to, 0, f.duration ?? 0); setTime(to); if (v) v.currentTime = to }, [f.duration])
  const toggle = useCallback(() => {
    const v = video.current
    if (!v) return
    if (!v.paused) return v.pause()
    const r = lim.current
    if (r && (v.currentTime < r.start || v.currentTime >= r.end - 0.03)) v.currentTime = r.start
    else if (v.ended) v.currentTime = 0
    v.play().catch(() => {})
  }, [])
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input:not([type=range]), textarea, select, button')) return
      if (e.key === ' ') { e.preventDefault(); toggle() }
      const step = e.shiftKey ? 1 : 1 / (f.fps ?? 30)
      if (e.key === ',') seek((video.current?.currentTime ?? 0) - step)
      if (e.key === '.') seek((video.current?.currentTime ?? 0) + step)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [toggle, seek, f.fps])

  const bind = {
    ref: video, src: url || undefined, preload: 'auto', playsInline: true, crossOrigin: 'anonymous' as const,
    onLoadedData: () => { if (video.current!.videoWidth) setReady(true); else useProxy() }, onError: () => url && useProxy(),
    onPlay: () => setPlaying(true), onPause: () => setPlaying(false),
  }
  return { video, time, playing, ready, url, seek, toggle, status, bind }
}

const strips = new Map<string, Promise<string[]>>()
export function Player({ f, clip, children, trim }: { f: FileInfo; clip: Clip; children?: ReactNode; trim?: { start: number; end: number; set: (r: { start: number; end: number }) => void } }) {
  const [film, setFilm] = useState<string[]>([])
  const [vol, setVol] = useState(1)
  const line = useRef<HTMLDivElement>(null)
  const d = f.duration || 1, pos = (t: number) => `${clamp(t / d) * 100}%`
  useEffect(() => {
    let live = true
    setFilm([])
    if (!strips.has(f.path)) strips.set(f.path, api.engine('filmstrip', { path: f.path, count: 12 }))
    strips.get(f.path)!.then((x) => live && setFilm(x), () => strips.delete(f.path))
    return () => { live = false }
  }, [f.path])
  useEffect(() => { if (clip.video.current) { clip.video.current.volume = vol; clip.video.current.muted = vol === 0 } }, [vol, clip.ready])
  const scrub = (e: React.PointerEvent) => { const p = drag(e, line.current!, (q) => clip.seek(clamp(q.x) * d)); clip.seek(clamp(p.x) * d) }
  const min = Math.min(0.1, d / 4)
  const handle = (which: 'start' | 'end') => ({
    onPointerDown: (e: React.PointerEvent) => { e.stopPropagation(); clip.video.current?.pause(); drag(e, line.current!, (q) => move(which, clamp(q.x) * d)) },
    onKeyDown: (e: React.KeyboardEvent) => { const k = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0; if (k) { e.preventDefault(); move(which, trim![which] + k * (e.shiftKey ? 1 : 1 / (f.fps ?? 30))) } },
  })
  const move = (which: 'start' | 'end', t: number) => {
    t = which === 'start' ? clamp(t, 0, trim!.end - min) : clamp(t, trim!.start + min, d)
    trim!.set({ start: trim!.start, end: trim!.end, [which]: t }); clip.seek(which === 'end' ? Math.max(0, t - 0.02) : t)
  }
  return (
    <div className="player" dir="ltr">
      <div className="line" ref={line} onPointerDown={scrub}>
        <div className="film">{film.length ? film.map((s, i) => (s ? <img key={i} src={s} alt="" draggable={false} /> : <i key={i} />)) : null}</div>
        {trim && <><div className="cut" style={{ left: 0, width: pos(trim.start) }} /><div className="cut" style={{ left: pos(trim.end), right: 0 }} /><div className="span" style={{ left: pos(trim.start), width: `${((trim.end - trim.start) / d) * 100}%` }} /></>}
        <div className="head" style={{ left: pos(clip.time) }} />
        {trim && <><button className="handle" role="slider" aria-label={t('Start')} aria-valuenow={trim.start} aria-valuetext={fmtTime(trim.start, true)} style={{ left: pos(trim.start) }} {...handle('start')} /><button className="handle" role="slider" aria-label={t('End')} aria-valuenow={trim.end} aria-valuetext={fmtTime(trim.end, true)} style={{ left: pos(trim.end) }} {...handle('end')} /></>}
      </div>
      <div className="ctl">
        <button className="icon" aria-label={t('Go to start')} onClick={() => clip.seek(trim?.start ?? 0)}><Rewind size={16} /></button>
        <button className="icon" aria-label={t('Previous frame')} title={t('Previous frame (,)')} onClick={() => clip.seek(clip.time - 1 / (f.fps ?? 30))}><SkipBack size={15} /></button>
        <button className="icon play" aria-label={t(clip.playing ? 'Pause' : 'Play')} title={t('Play or pause (Space)')} onClick={clip.toggle}>{clip.playing ? <Pause size={17} fill="currentColor" /> : <Play size={17} fill="currentColor" />}</button>
        <button className="icon" aria-label={t('Next frame')} title={t('Next frame (.)')} onClick={() => clip.seek(clip.time + 1 / (f.fps ?? 30))}><SkipForward size={15} /></button>
        <time>{fmtTime(clip.time, true)} <i>/ {fmtTime(d, true)}</i></time>
        <div className="grow" />{children}
        {f.acodec && <><button className="icon" aria-label={t(vol ? 'Mute preview' : 'Unmute preview')} onClick={() => setVol(vol ? 0 : 1)}>{vol ? <Volume2 size={16} /> : <VolumeX size={16} />}</button>
          <input type="range" aria-label={t('Preview volume')} min={0} max={1} step={0.05} value={vol} style={{ '--b': `${vol * 100}%` } as any} onChange={(e) => setVol(+e.target.value)} /></>}
      </div>
    </div>
  )
}
