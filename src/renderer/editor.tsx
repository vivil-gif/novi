import './editor.css'
import './original-editor.css'
import './shapes.css'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { ArrowLeft, Circle, Highlighter, Minus, MousePointer2, MoveUpRight, Pencil, Redo2, Square, Type, Undo2 } from 'lucide-react'
import type { Adjust, Destination, FileInfo, Rect } from '../shared/types'
import { IMAGE_FORMATS, LOSSY_FORMATS, ALPHA_FORMATS, VIDEO_FORMATS, FORMAT_EXT, canCopy, extOf, fmtSize, fmtTime, parseTime } from '../shared/formats'
import { NEUTRAL } from '../shared/adjust'
import { t } from '../shared/i18n'
import { applyLook } from './lang'
import { Shapes } from './shapes'
import { Check, Choice, Colors, Num, Plate, Slider, api, clamp, drag, useFit, useHistory, useImage, useSettled, type History } from './ui'
import { Player, useClip, type Clip } from './player'
import { Preview } from './gl'
import { boundsOf, drawMark, rasterize, type Mark, type MarkType } from './marks'

interface Request { op?: string; params: any; ready?: boolean; label: string }
interface ToolProps { files: FileInfo[]; f: FileInfo; video: boolean; preset: any; quality: number; shell: (p: { stage: ReactNode; under?: ReactNode; controls: ReactNode; request: Request | (() => Promise<Request>); history?: History; label?: string; ready?: boolean }) => ReactNode }

const many = (n: number, video: boolean) => (n > 1 ? `${n} ${video ? 'videos' : 'images'}` : video ? 'video' : 'image')

// ---------------------------------------------------------------- stages

function Still({ f, children, src, over }: { f: FileInfo; children?: ReactNode; src?: string; over?: ReactNode }) {
  const im = useImage(f), { ref, box } = useFit(f.width, f.height)
  return <div className="stage" ref={ref}>
    <div className={`frame ${f.hasAlpha ? 'alpha' : ''}`} style={{ width: box.w, height: box.h }}>{(src ?? im.url) && <img src={src ?? im.url} alt={f.name} draggable={false} />}{im.url && children}</div>
    {!im.url && <div className="wait">{t(im.error || 'Opening the image')}</div>}{over}
  </div>
}
function Movie({ f, clip, children, hide }: { f: FileInfo; clip: Clip; children?: ReactNode; hide?: boolean }) {
  const { ref, box } = useFit(f.width, f.height), s = clip.status
  return <div className="stage" ref={ref}>
    <div className="frame" style={{ width: box.w, height: box.h }}><video {...clip.bind} style={hide ? { position: 'absolute', opacity: 0 } : undefined} />{clip.ready && children}</div>
    {!clip.ready && <div className="wait">{s.error ? t(`No preview: ${s.error} You can still export.`) : s.proxy !== null ? <><span>{t('Preparing a preview. This format cannot be played directly.')}</span><progress value={s.proxy} /></> : t('Opening the video')}</div>}
  </div>
}
/** Same stage for either kind; tools that only draw on top need not care which it is. */
function useStage(f: FileInfo, video: boolean, range?: { start: number; end: number }) {
  const clip = useClip(video ? f : NO_CLIP, range)
  return { clip, stage: (over: ReactNode) => (video ? <Movie f={f} clip={clip}>{over}</Movie> : <Still f={f}>{over}</Still>), under: video ? <Player f={f} clip={clip} /> : undefined }
}
const NO_CLIP = { path: '', format: 'mp4', vcodec: 'h264', duration: 0 } as FileInfo

// ---------------------------------------------------------------- tools

function Edit({ files, f, video, shell }: ToolProps) {
  const h = useHistory<Adjust>(NEUTRAL), a = h.value
  const canvas = useRef<HTMLCanvasElement>(null), gl = useRef<Preview | null>(null), img = useRef<HTMLImageElement | null>(null)
  const im = useImage(video ? { ...f, path: f.path } : f), clip = useClip(video ? f : NO_CLIP), { ref, box } = useFit(f.width, f.height)
  const [compare, setCompare] = useState(false), [error, setError] = useState(''), [shown, setShown] = useState(false)
  const src = () => (video ? clip.video.current : img.current)
  const paint = useCallback(() => { const s = video ? clip.video.current : img.current; if (gl.current && s) { gl.current.source(s); gl.current.draw(); setShown(true) } }, [video])

  useEffect(() => { if (canvas.current && !gl.current) try { gl.current = new Preview(canvas.current) } catch (e: any) { setError(e.message) } }, [])
  useEffect(() => { gl.current?.adjust(compare ? NEUTRAL : a); if (src()) gl.current?.draw() }, [a, compare])
  useEffect(() => { if (video || !im.url) return; const i = new Image(); i.onload = () => { img.current = i; paint() }; i.src = im.url }, [im.url, video, paint])
  useEffect(() => {
    const v = clip.video.current
    if (!video || !v || !clip.ready) return
    let id = 0
    const loop = () => { paint(); id = v.requestVideoFrameCallback(loop) }
    paint(); id = v.requestVideoFrameCallback(loop)
    return () => v.cancelVideoFrameCallback(id)
  }, [video, clip.ready, clip.url, paint])

  const S = (label: string, k: keyof Adjust) => <Slider key={k} label={label} value={a[k]} onStart={h.mark} onChange={(v) => h.draft((o) => ({ ...o, [k]: v }))} />
  const changed = Object.values(a).some(Boolean)
  return shell({
    stage: <div className="stage" ref={ref}>
      <div className={`frame ${f.hasAlpha ? 'alpha' : ''}`} style={{ width: box.w, height: box.h }}>{video && <video {...clip.bind} style={{ position: 'absolute', opacity: 0 }} />}<canvas ref={canvas} style={{ position: 'relative' }} /></div>
      {!shown && <div className="wait">{t(error || im.error || clip.status.error) || (clip.status.proxy !== null ? <><span>{t('Preparing a preview. This format cannot be played directly.')}</span><progress value={clip.status.proxy} /></> : t('Opening'))}</div>}
    </div>,
    under: video ? <Player f={f} clip={clip} /> : undefined, history: h,
    controls: <>
      <Plate title="Light">{S('Exposure', 'exposure')}{S('Brightness', 'brightness')}{S('Contrast', 'contrast')}{S('Highlights', 'highlights')}{S('Shadows', 'shadows')}</Plate>
      <Plate title="Color">{S('Saturation', 'saturation')}{S('Temperature', 'temperature')}{S('Tint', 'tint')}</Plate>
      <Plate title="Detail">{S('Sharpness', 'sharpness')}</Plate>
      <Plate><div className="row"><button className="btn" onPointerDown={() => setCompare(true)} onPointerUp={() => setCompare(false)} onPointerLeave={() => setCompare(false)}>{t('Hold to compare')}</button><button className="btn" disabled={!changed} onClick={() => h.set(NEUTRAL)}>{t('Reset')}</button></div></Plate>
    </>,
    request: { params: a, ready: changed, label: `Save edited ${many(files.length, video)}` },
  })
}

function Resize({ files, f, video, shell }: ToolProps) {
  const [mode, setMode] = useState<'px' | 'percent'>('px'), [lock, setLock] = useState(true), [percent, setPercent] = useState(50), [w, setW] = useState(f.width), [h, setH] = useState(f.height), [side, setSide] = useState<'w' | 'h'>('w')
  const { stage, under } = useStage(f, video), batch = files.length > 1
  const k = mode === 'percent' ? percent / 100 : lock ? (side === 'w' ? w / f.width : h / f.height) : 0
  const ev = (v: number) => (video ? Math.max(16, 2 * Math.round(v / 2)) : Math.max(1, Math.round(v)))
  const out = k ? [ev(f.width * k), ev(f.height * k)] : [ev(w), ev(h)]
  const presets: [string, number][] = video ? [['4K', 2160], ['1080p', 1080], ['720p', 720], ['480p', 480]] : [['3840', 3840], ['1920', 1920], ['1280', 1280], ['640', 640]]
  const params = mode === 'percent' ? { mode, percent } : lock ? { mode, lock, ...(side === 'w' ? { width: w } : { height: h }) } : { mode, lock, width: w, height: h }
  return shell({
    stage: stage(null), under,
    controls: <>
      <Plate title="Size"><Choice value={mode} options={[['px', 'Pixels'], ['percent', 'Percent']]} onChange={setMode} />
        {mode === 'percent' ? <><Slider label="Scale" min={1} max={200} value={percent} show={`${percent}%`} onChange={setPercent} /><Num label="Percent" unit="%" min={1} max={1000} value={percent} onChange={setPercent} /></>
          : <><div className="row"><Num label="Width" value={lock && side === 'h' ? Math.round((h / f.height) * f.width) : w} min={1} max={60000} unit="wide" onChange={(v) => { setW(v); setSide('w') }} /><Num label="Height" value={lock && side === 'w' ? Math.round((w / f.width) * f.height) : h} min={1} max={60000} unit="high" onChange={(v) => { setH(v); setSide('h') }} /></div>
            <Check on={lock} onChange={(v) => { if (!v) { setW(out[0]); setH(out[1]) } setLock(v) }} note={lock ? undefined : 'The picture will be stretched to fit.'}>Keep proportions</Check></>}
      </Plate>
      <Plate title={video ? 'Common resolutions' : 'Longest side'}><Choice value={'' as string} options={presets.map(([l]) => [l, l])} onChange={(l) => {
        const v = presets.find((p) => p[0] === l)![1], wide = f.width >= f.height; setMode('px'); setLock(true)
        if (video ? !wide : wide) { setW(v); setSide('w') } else { setH(v); setSide('h') }
      }} /></Plate>
      <Plate title="Result"><div className="big">{out[0]} × {out[1]}</div><p>{[`From ${f.width} × ${f.height}.`, k > 1 || out[0] > f.width ? 'Larger than the original, so it will look softer.' : '', batch ? 'Each file gets the same setting and keeps its own shape.' : ''].filter(Boolean).map(t).join(' ')}</p></Plate>
    </>,
    request: { params, ready: files.length > 1 || out[0] !== ev(f.width) || out[1] !== ev(f.height), label: `Resize ${many(files.length, video)}` },
  })
}

const RATIOS: [string, number | null | 'own'][] = [['Free', null], ['Original', 'own'], ['1:1', 1], ['4:3', 4 / 3], ['3:2', 3 / 2], ['16:9', 16 / 9], ['4:5', 4 / 5], ['9:16', 9 / 16]]

function Crop({ files, f, video, shell }: ToolProps) {
  const h = useHistory<{ rect: Rect; name: string }>({ rect: { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }, name: 'Free' }), { rect: r, name } = h.value
  const { stage, under } = useStage(f, video), svg = useRef<SVGSVGElement>(null)
  const raw = RATIOS.find((x) => x[0] === name)![1], ratio = raw === 'own' ? f.width / f.height : raw
  const nr = ratio ? ratio * (f.height / f.width) : null // the ratio in 0..1 space
  const min = 16 / Math.min(f.width, f.height)
  const pick = (n: string) => {
    const v = RATIOS.find((x) => x[0] === n)![1], q = v === 'own' ? 1 : v ? v * (f.height / f.width) : null
    if (!q) return h.set((s) => ({ ...s, name: n }))
    let w = 0.9, hh = w / q; if (hh > 0.9) { hh = 0.9; w = hh * q }
    h.set({ name: n, rect: { x: (1 - w) / 2, y: (1 - hh) / 2, w, h: hh } })
  }
  const down = (e: React.PointerEvent, hx: number, hy: number) => {
    e.stopPropagation(); h.mark()
    const s = { ...r }, p0 = drag(e, svg.current!, (p) => {
      const dx = p.x - p0.x, dy = p.y - p0.y
      if (!hx && !hy) return h.draft((o) => ({ ...o, rect: { ...s, x: clamp(s.x + dx, 0, 1 - s.w), y: clamp(s.y + dy, 0, 1 - s.h) } }))
      let x0 = s.x, y0 = s.y, x1 = s.x + s.w, y1 = s.y + s.h
      if (hx < 0) x0 = clamp(x0 + dx, 0, x1 - min); if (hx > 0) x1 = clamp(x1 + dx, x0 + min, 1)
      if (hy < 0) y0 = clamp(y0 + dy, 0, y1 - min); if (hy > 0) y1 = clamp(y1 + dy, y0 + min, 1)
      if (nr) { // anchor the opposite corner and shrink until it fits
        let w = x1 - x0, hh = y1 - y0
        if (!hx || (hy && w / hh > nr)) w = hh * nr; else hh = w / nr
        const mw = hx < 0 ? x1 : hx > 0 ? 1 - x0 : 1, mh = hy < 0 ? y1 : hy > 0 ? 1 - y0 : 1, k = Math.min(1, mw / w, mh / hh); w *= k; hh *= k
        if (hx < 0) x0 = x1 - w; else if (!hx) x0 = clamp(s.x + (s.w - w) / 2, 0, 1 - w)
        if (hy < 0) y0 = y1 - hh; else if (!hy) y0 = clamp(s.y + (s.h - hh) / 2, 0, 1 - hh)
        x1 = x0 + w; y1 = y0 + hh
      }
      h.draft((o) => ({ ...o, rect: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } }))
    })
  }
  const nudge = (e: React.KeyboardEvent) => {
    const d = ({ ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] } as any)[e.key]
    if (!d) return
    e.preventDefault(); const k = e.shiftKey ? 10 : 1
    h.set((o) => { const q = o.rect; return { ...o, rect: e.altKey && !nr ? { ...q, w: clamp(q.w + (d[0] * k) / f.width, min, 1 - q.x), h: clamp(q.h + (d[1] * k) / f.height, min, 1 - q.y) } : { ...q, x: clamp(q.x + (d[0] * k) / f.width, 0, 1 - q.w), y: clamp(q.y + (d[1] * k) / f.height, 0, 1 - q.h) } } })
  }
  const W = Math.round(r.w * f.width), H = Math.round(r.h * f.height), X = r.x * 100, Y = r.y * 100, RW = r.w * 100, RH = r.h * 100
  return shell({
    history: h, under,
    stage: stage(<svg className="over" ref={svg}>
      <g fill="rgba(8,8,11,.66)" shapeRendering="crispEdges"><rect width="100%" height={`${Y}%`} /><rect y={`${Y + RH}%`} width="100%" height={`${100 - Y - RH}%`} /><rect y={`${Y}%`} width={`${X}%`} height={`${RH}%`} /><rect x={`${X + RW}%`} y={`${Y}%`} width={`${100 - X - RW}%`} height={`${RH}%`} /></g>
      <rect x={`${X}%`} y={`${Y}%`} width={`${RW}%`} height={`${RH}%`} fill="transparent" stroke="#fff" strokeWidth="1.5" tabIndex={0} aria-label={t('Crop area. Arrow keys move it, Alt and arrow keys resize it.')} style={{ cursor: 'move' }} onKeyDown={nudge} onPointerDown={(e) => down(e, 0, 0)} />
      {[1, 2].map((i) => <g key={i} stroke="rgba(255,255,255,.4)" pointerEvents="none"><line x1={`${X + (RW * i) / 3}%`} x2={`${X + (RW * i) / 3}%`} y1={`${Y}%`} y2={`${Y + RH}%`} /><line y1={`${Y + (RH * i) / 3}%`} y2={`${Y + (RH * i) / 3}%`} x1={`${X}%`} x2={`${X + RW}%`} /></g>)}
      {[-1, 0, 1].flatMap((hy) => [-1, 0, 1].map((hx) => (hx || hy) ? <g key={`${hx}${hy}`} style={{ cursor: hx && hy ? (hx === hy ? 'nwse-resize' : 'nesw-resize') : hx ? 'ew-resize' : 'ns-resize' }} onPointerDown={(e) => down(e, hx, hy)}>
        <circle cx={`${X + (RW * (hx + 1)) / 2}%`} cy={`${Y + (RH * (hy + 1)) / 2}%`} r="15" fill="transparent" /><circle cx={`${X + (RW * (hx + 1)) / 2}%`} cy={`${Y + (RH * (hy + 1)) / 2}%`} r={hx && hy ? 6.5 : 4.5} fill="#fff" stroke="var(--act)" strokeWidth="2.5" /></g> : null))}
    </svg>),
    controls: <>
      <Plate title="Shape"><Choice value={name} options={RATIOS.map(([n]) => [n, n])} onChange={pick} /></Plate>
      <Plate title="Result"><div className="big">{W} × {H}</div>
        <div className="row"><Num label="Crop width" unit="wide" min={1} max={f.width} value={W} onChange={(v) => h.set((o) => { const w = v / f.width, hh = nr ? Math.min(1, w / nr) : o.rect.h; return { ...o, rect: { x: clamp(o.rect.x, 0, 1 - w), y: clamp(o.rect.y, 0, 1 - hh), w, h: hh } } })} /><Num label="Crop height" unit="high" min={1} max={f.height} value={H} onChange={(v) => h.set((o) => { const hh = v / f.height, w = nr ? Math.min(1, hh * nr) : o.rect.w; return { ...o, rect: { x: clamp(o.rect.x, 0, 1 - w), y: clamp(o.rect.y, 0, 1 - hh), w, h: hh } } })} /></div>
        {files.length > 1 && <p>{t(ratio ? 'Every file is cropped to this shape around the same spot.' : 'Every file keeps the same part of its own frame.')}</p>}</Plate>
    </>,
    request: { params: { rect: r, ratio }, label: `Crop ${many(files.length, video)}` },
  })
}

function Compress({ files, f, video, shell }: ToolProps) {
  const [mode, setMode] = useState<'quality' | 'size'>('quality'), [quality, setQ] = useState(video ? 60 : 75), [mb, setMb] = useState(() => +(Math.max(f.size / 2, 20000) / 1048576).toFixed(f.size > 2e7 ? 0 : 2) || 1)
  const [format, setFormat] = useState('keep'), [max, setMax] = useState(0), [codec, setCodec] = useState('auto'), [audio, setAudio] = useState(128), [rate, setRate] = useState(0), [split, setSplit] = useState(false)
  const target = mode === 'size' ? { targetBytes: Math.round(mb * 1048576) } : {}
  const params = video ? { quality, codec, maxHeight: max || undefined, abitrate: audio * 1000, vbitrate: mode === 'quality' && rate ? rate * 1000 : undefined, ...target } : { quality, format, maxEdge: max || undefined, ...target }
  const est = useSettled<any>(() => api.engine(video ? 'estimateVideo' : 'estimateImage', { path: f.path, params }, 'estimate'), [f.path, JSON.stringify(params)], video ? 600 : 250)
  const clip = useClip(video ? f : NO_CLIP)
  const v = est.value, less = v ? 1 - v.size / f.size : 0
  return shell({
    stage: video ? <Movie f={f} clip={clip} /> : <Still f={f} src={!split ? v?.preview : undefined} over={est.busy ? <div className="busy">{t('Compressing a preview')}</div> : null} />,
    under: video ? <Player f={f} clip={clip} /> : undefined,
    controls: <>
      <Plate title={video ? 'Estimated size' : 'Resulting size'} dim={est.busy && !!v}>
        <div className="big">{t(v ? (video && mode === 'quality' ? 'About ' : '') + fmtSize(v.size) : est.error ? 'Not possible' : 'Measuring')}</div>
        <p>{t(est.error || (v ? less > 0.005 ? `${Math.round(less * 100)}% smaller than ${fmtSize(f.size)}` : `Not smaller than the original ${fmtSize(f.size)}. Lower the quality.` : `Original is ${fmtSize(f.size)}`))}</p>
        {!video && <button className="btn" onPointerDown={() => setSplit(true)} onPointerUp={() => setSplit(false)} onPointerLeave={() => setSplit(false)}>{t('Hold to see the original')}</button>}
      </Plate>
      <Plate title="Aim for"><Choice value={mode} options={[['quality', 'A quality'], ['size', 'A file size']]} onChange={setMode} />
        {mode === 'quality' ? <Slider label="Quality" min={5} max={100} value={quality} onChange={(q) => { setQ(q); setRate(0) }} /> : <Num label="Target size in megabytes" unit="MB" min={0.01} max={100000} step={0.1} value={mb} onChange={setMb} />}
        {!video && mode === 'size' && v && <p>{t(`Reached at quality ${v.quality}.`)}</p>}
      </Plate>
      {video ? <>
        <Plate title="Resolution"><Choice value={max} options={[[0, 'Keep'], [1080, '1080p'], [720, '720p'], [480, '480p']]} onChange={setMax} /></Plate>
        <Plate title="Codec"><Choice value={codec} options={[['auto', 'Auto'], ['h264', 'H.264'], ['hevc', 'H.265'], ['av1', 'AV1'], ['vp9', 'VP9']]} onChange={setCodec} /><p>{t({ auto: 'Keeps the container and its usual codec.', h264: 'Plays everywhere.', hevc: 'About a third smaller. Some browsers and older PCs cannot play it.', av1: 'Smallest. Needs a recent player.', vp9: 'For the web. Slow to encode, saved as WEBM.' }[codec] ?? '')}</p></Plate>
        <Plate title="Bitrate">{mode === 'quality' && <Num label="Video bitrate" unit="kbps" min={0} max={200000} step={100} value={rate} onChange={setRate} />}{mode === 'quality' && <p>{t(rate ? 'Quality is ignored while a bitrate is set.' : 'Leave at 0 to go by quality.')}</p>}{f.acodec && <><span>{t('Sound')}</span><Choice label="Audio bitrate" value={audio} options={[[64, '64k'], [128, '128k'], [192, '192k'], [256, '256k']]} onChange={setAudio} /></>}</Plate>
      </> : <>
        <Plate title="Format"><Choice value={format} options={[['keep', `Keep ${files.length > 1 ? 'each' : f.format.toUpperCase()}`], ['webp', 'WEBP'], ['avif', 'AVIF'], ['jpeg', 'JPEG']]} onChange={setFormat} />{format === 'jpeg' && files.some((x) => x.hasAlpha) && <p>{t('JPEG cannot keep transparency. Clear areas turn white.')}</p>}</Plate>
        <Plate title="Longest side at most"><Choice value={max} options={[[0, 'Keep'], [3840, '3840'], [1920, '1920'], [1280, '1280']]} onChange={setMax} /><p>{t('Camera details are left out to save space.')}</p></Plate>
      </>}
    </>,
    request: { params, ready: !est.error, label: `Compress ${many(files.length, video)}` },
  })
}

function Convert({ files, f, video, shell, quality: q0 }: ToolProps) {
  const [format, setFormat] = useState<string>(video ? 'mp4' : 'png'), [quality, setQ] = useState(q0), [lossless, setLossless] = useState(false), [matte, setMatte] = useState('#ffffff'), [combine, setCombine] = useState(files.length > 1)
  const [codec, setCodec] = useState('auto'), [fps, setFps] = useState(15), [gw, setGw] = useState(640)
  const { stage, under } = useStage(f, video)
  const alpha = files.some((x) => x.hasAlpha) && !ALPHA_FORMATS.includes(format), copy = video && codec === 'auto' && files.every((x) => canCopy(format, x.vcodec, x.acodecs))
  const codecs: Record<string, [string, string][]> = { mp4: [['auto', 'Auto'], ['h264', 'H.264'], ['hevc', 'H.265'], ['av1', 'AV1']], mov: [['auto', 'Auto'], ['h264', 'H.264'], ['hevc', 'H.265']], mkv: [['auto', 'Auto'], ['h264', 'H.264'], ['hevc', 'H.265'], ['av1', 'AV1'], ['vp9', 'VP9']], webm: [['auto', 'Auto'], ['vp9', 'VP9'], ['av1', 'AV1']] }
  const about: Record<string, string> = { png: 'Lossless. Large for photos.', webp: 'Small, and every current browser opens it.', heic: 'Very small. Windows Photos needs Microsoft\'s HEVC extension to open it.', tiff: 'Lossless, for print and archives.', avif: 'The smallest files. Older programs may not open it.', bmp: 'Uncompressed and very large.', pdf: 'A document with one image per page.', jpeg: 'Opens everywhere.' }
  const params = video ? (format === 'gif' ? { format, fps, width: gw } : { format, codec, quality }) : { format, quality, lossless: lossless && ['webp', 'avif'].includes(format), matte, combine: format === 'pdf' && combine }
  return shell({
    stage: stage(null), under,
    controls: <>
      <Plate title="Format"><Choice value={format} options={(video ? VIDEO_FORMATS : IMAGE_FORMATS).map((x) => [x as string, x.toUpperCase()])} onChange={(x) => { setFormat(x); setCodec('auto') }} />
        <p>{t(video ? format === 'gif' ? 'A silent, looping animation. Large for long clips.' : copy ? 'Nothing is re-encoded, so it takes a moment and loses no quality.' : 'The video is re-encoded, which costs a little quality.' : about[format])}</p></Plate>
      {video && codecs[format] && <Plate title="Codec"><Choice value={codec} options={codecs[format]} onChange={setCodec} /></Plate>}
      {video && format === 'gif' && <Plate title="Animation"><Slider label="Frames a second" min={5} max={30} value={fps} onChange={setFps} /><Num label="Width" unit="px wide" min={64} max={1920} value={gw} onChange={setGw} /></Plate>}
      {(video ? !copy && format !== 'gif' : LOSSY_FORMATS.includes(format) && !(lossless && ['webp', 'avif'].includes(format))) && <Plate title="Quality"><Slider label={quality > 92 ? 'Near original' : quality > 70 ? 'High' : quality > 45 ? 'Medium' : 'Low'} min={5} max={100} value={quality} onChange={setQ} /></Plate>}
      {!video && ['webp', 'avif'].includes(format) && <Plate><Check on={lossless} onChange={setLossless} note="Every pixel is kept. Files are larger.">Lossless</Check></Plate>}
      {alpha && <Plate title="Fill clear areas with"><p>{t(`${format.toUpperCase()} cannot store transparency.`)}</p><Colors value={matte} onChange={setMatte} colors={['#ffffff', '#000000', '#e5e7e9', '#ff3b30', '#2a78f0']} /></Plate>}
      {!video && format === 'pdf' && files.length > 1 && <Plate><Check on={combine} onChange={setCombine} note="Pages follow the order the files were opened in.">{`One document with ${files.length} pages`}</Check></Plate>}
    </>,
    request: { params, label: `Convert ${many(files.length, video)} to ${format.toUpperCase()}` },
  })
}

function Metadata({ files, f, video, shell }: ToolProps) {
  const { stage, under } = useStage(f, video)
  const [m, setM] = useState<any>(null), [err, setErr] = useState(''), [edits, setEdits] = useState<Record<string, string>>({}), [remove, setRemove] = useState<'none' | 'location' | 'all'>('none')
  useEffect(() => { let live = true; setM(null); setErr(''); api.engine('meta', { path: f.path, kind: f.kind, format: f.format }).then((x) => live && setM(x), (e) => live && setErr(e.message)); return () => { live = false } }, [f.path])
  const batch = files.length > 1, F = (k: string, label: string, area?: boolean, type = 'text') => {
    const p = { value: edits[k] ?? (batch || remove === 'all' ? '' : m?.fields[k] ?? ''), placeholder: batch ? t('Leave as it is') : '', dir: 'auto' as const, onChange: (e: any) => setEdits((o) => ({ ...o, [k]: e.target.value })) }
    return <label className="field">{t(label)}{area ? <textarea {...p} /> : <input type={type} step={type === 'text' ? undefined : 1} {...p} />}</label>
  }
  const off = m && !m.writable
  return shell({
    stage: stage(null), under,
    controls: err ? <Plate><p>{t(err)}</p></Plate> : <>
      {off && <Plate><p>{t(`${f.format.toUpperCase()} files have no editable metadata. Convert to PNG or JPEG first.`)}</p></Plate>}
      <Plate title="Privacy" dim={off}><Choice value={remove} options={[['none', 'Keep all'], ['location', 'No location'], ['all', 'Remove all']]} onChange={(v) => { setRemove(v); if (v === 'all') setEdits({}) }} />
        <p>{t(remove === 'all' ? 'Removes camera, dates, location, author and embedded thumbnails.' : remove === 'location' ? 'Removes GPS position and place names.' : m ? m.hasLocation ? 'This file contains the location where it was taken.' : 'No location is stored in this file.' : 'Reading')}</p></Plate>
      <Plate title={remove === 'all' ? 'Add back' : 'Details'} dim={off}>{F('title', 'Title')}{F('description', 'Description', true)}{F('author', 'Author')}{F('copyright', 'Copyright')}{F('keywords', 'Keywords, separated by commas')}{F('date', 'Date taken', false, 'datetime-local')}</Plate>
      {m && <Plate title="Everything in this file"><div className="meta" dir="ltr">{m.groups.map((g: any) => <details key={g.name}><summary>{g.name} ({g.rows.length})</summary>{g.rows.map(([k, v]: [string, string], i: number) => <div key={i}><span>{k}</span><span>{v}</span></div>)}</details>)}</div></Plate>}
    </>,
    request: { params: { fields: edits, remove }, ready: !off && !err && (remove !== 'none' || Object.keys(edits).length > 0), label: remove === 'all' && !Object.keys(edits).length ? `Clean ${many(files.length, video)}` : `Save metadata` },
  })
}

interface Region extends Rect { id: number; style: 'solid' | 'pixelate' | 'blur'; color: string }
function Redact({ files, f, shell }: ToolProps) {
  const h = useHistory<Region[]>([]), [sel, setSel] = useState<number | null>(null), [style, setStyle] = useState<Region['style']>('solid'), [color, setColor] = useState('#000000')
  const svg = useRef<SVGSVGElement>(null), seq = useRef(1), im = useImage(f)
  const cur = h.value.find((r) => r.id === sel)
  const change = (p: Partial<Region>) => { if (cur) h.set((l) => l.map((r) => (r.id === sel ? { ...r, ...p } : r))) }
  const draw = (e: React.PointerEvent) => {
    if (e.button) return
    const id = seq.current++; h.mark(); setSel(id)
    const a = drag(e, svg.current!, (p) => { const x = clamp(p.x), y = clamp(p.y); h.draft((l) => [...l.filter((r) => r.id !== id), { id, style, color, x: Math.min(a.x, x), y: Math.min(a.y, y), w: Math.abs(x - a.x), h: Math.abs(y - a.y) }]) },
      () => h.draft((l) => l.filter((r) => r.id !== id || (r.w * f.width > 3 && r.h * f.height > 3))))
  }
  const move = (e: React.PointerEvent, r: Region) => { e.stopPropagation(); setSel(r.id); setStyle(r.style); setColor(r.color); h.mark(); const a = drag(e, svg.current!, (p) => h.draft((l) => l.map((q) => (q.id === r.id ? { ...q, x: clamp(r.x + p.x - a.x, 0, 1 - r.w), y: clamp(r.y + p.y - a.y, 0, 1 - r.h) } : q)))) }
  const size = (e: React.PointerEvent, r: Region) => { e.stopPropagation(); h.mark(); drag(e, svg.current!, (p) => h.draft((l) => l.map((q) => (q.id === r.id ? { ...q, w: clamp(p.x - r.x, 0.005, 1 - r.x), h: clamp(p.y - r.y, 0.005, 1 - r.y) } : q)))) }
  useDelete(sel, () => { h.set((l) => l.filter((r) => r.id !== sel)); setSel(null) })
  return shell({
    history: h,
    stage: <Still f={f}><svg className="over" ref={svg} style={{ cursor: 'crosshair' }} viewBox={`0 0 ${f.width} ${f.height}`} onPointerDown={draw}>
      {h.value.map((r) => { const b = { x: r.x * f.width, y: r.y * f.height, width: r.w * f.width, height: r.h * f.height }, u = Math.max(f.width, f.height) / 900
        return <g key={r.id} onPointerDown={(e) => move(e, r)} style={{ cursor: 'move' }}>
          {r.style === 'solid' ? <rect {...b} fill={r.color} /> : im.url ? <Mosaic url={im.url} r={r} f={f} /> : <rect {...b} fill="#888" />}
          {r.id === sel && <><rect {...b} fill="none" stroke="var(--pick)" strokeWidth={2 * u} /><circle cx={b.x + b.width} cy={b.y + b.height} r={7 * u} fill="#fff" stroke="var(--act)" strokeWidth={2.5 * u} style={{ cursor: 'nwse-resize' }} onPointerDown={(e) => size(e, r)} /></>}
        </g> })}
    </svg></Still>,
    controls: <>
      <Plate title="Cover with"><Choice value={style} options={[['solid', 'Solid'], ['pixelate', 'Pixelate'], ['blur', 'Blur']]} onChange={(v) => { setStyle(v); change({ style: v }) }} />
        {style === 'solid' ? <><Colors value={color} colors={['#000000', '#ffffff', '#6c7075', '#ff3b30', '#2a78f0']} onChange={(c) => { setColor(c); change({ color: c }) }} /><p>{t('The safest choice: nothing of the original remains.')}</p></> : <p>{t(`Fine for faces. For text and numbers use Solid, because software can sometimes guess what was behind ${style === 'blur' ? 'a blur' : 'pixels'}.`)}</p>}</Plate>
      <Plate title={h.value.length ? `${h.value.length} area${h.value.length > 1 ? 's' : ''} hidden` : 'Drag over anything private'}><p>{t('Areas are burned into the saved copy. Its metadata is removed too.')}</p>
        <button className="btn" disabled={!cur} onClick={() => { h.set((l) => l.filter((r) => r.id !== sel)); setSel(null) }}>{t('Remove selected area')}</button>
        {files.length > 1 && <p>{t(`The same areas are hidden in all ${files.length} images, so check that they line up.`)}</p>}</Plate>
    </>,
    request: { params: { regions: h.value }, ready: h.value.length > 0, label: `Redact ${many(files.length, false)}` },
  })
}
/** Mirrors the exporter: average the area into a few cells, then draw them hard or soft. */
function Mosaic({ url, r, f }: { url: string; r: Region; f: FileInfo }) {
  const [src, setSrc] = useState('')
  useEffect(() => {
    const i = new Image()
    i.onload = () => {
      const w = r.w * f.width, h = r.h * f.height, cell = Math.max(12, Math.min(w, h) / 5, Math.max(f.width, f.height) / 90), cw = Math.max(1, Math.round(w / cell)), ch = Math.max(1, Math.round(h / cell))
      const c = document.createElement('canvas'); c.width = cw; c.height = ch
      const x = c.getContext('2d')!; x.imageSmoothingQuality = 'high'
      x.drawImage(i, r.x * i.width, r.y * i.height, Math.max(1, r.w * i.width), Math.max(1, r.h * i.height), 0, 0, cw, ch); setSrc(c.toDataURL())
    }
    i.src = url
  }, [url, r.x, r.y, r.w, r.h])
  return <image href={src} x={r.x * f.width} y={r.y * f.height} width={r.w * f.width} height={r.h * f.height} preserveAspectRatio="none" style={{ imageRendering: r.style === 'pixelate' ? 'pixelated' : 'auto' }} />
}
function useDelete(sel: number | null, fn: () => void) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (sel !== null && (e.key === 'Delete' || e.key === 'Backspace') && !(e.target as HTMLElement).closest('input, textarea')) { e.preventDefault(); fn() } }
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  })
}

const FONTS = ['Segoe UI', 'Arial', 'Georgia', 'Impact', 'Consolas', 'Comic Sans MS']
function Annotate({ files, f, video, shell }: ToolProps) {
  const h = useHistory<Mark[]>([]), [tool, setTool] = useState<MarkType | 'select'>('arrow'), [color, setColor] = useState('#ff3b30'), [size, setSize] = useState(6), [font, setFont] = useState('Segoe UI'), [fill, setFill] = useState(false), [sel, setSel] = useState<number | null>(null)
  const { clip, stage, under } = useStage(f, video), svg = useRef<SVGSVGElement>(null), seq = useRef(1), text = useRef<HTMLTextAreaElement>(null)
  const cur = h.value.find((m) => m.id === sel), D = f.duration ?? 0
  const change = (p: Partial<Mark>) => { if (cur) h.set((l) => l.map((m) => (m.id === sel ? { ...m, ...p } : m))) }
  const pick = (m: Mark) => { setSel(m.id); setColor(m.color); setSize(m.size); if (m.font) setFont(m.font); setFill(!!m.fill) }
  const visible = (m: Mark) => !video || (clip.time >= (m.start ?? 0) - 0.02 && clip.time <= (m.end ?? D) + 0.02)
  const down = (e: React.PointerEvent) => {
    if (e.button) return
    const r = svg.current!.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * f.width, py = ((e.clientY - r.top) / r.height) * f.height
    const hit = [...h.value].reverse().find((m) => { const b = boundsOf(m, f.width, f.height); return visible(m) && px >= b.x && px <= b.x + b.w && py >= b.y && py <= b.y + b.h })
    if (tool === 'select' || (tool === 'text' && hit?.type === 'text')) {
      if (!hit) return setSel(null)
      pick(hit); h.mark()
      const a = drag(e, svg.current!, (p) => h.draft((l) => l.map((m) => (m.id === hit.id ? { ...m, pts: hit.pts.map(([x, y]) => [x + p.x - a.x, y + p.y - a.y]) } : m))))
      return
    }
    const id = seq.current++, base = { id, type: tool, color, size, font, fill }
    if (tool === 'text') { e.preventDefault(); h.set((l) => [...l, { ...base, pts: [[px / f.width, py / f.height - (size * 2.5 * Math.max(f.width, f.height)) / 1000 / f.height]], text: t('Text') }]); setSel(id); setTimeout(() => { text.current?.focus(); text.current?.select() }, 30); return }
    h.mark(); setSel(null)
    const free = tool === 'pen' || tool === 'marker', pts: [number, number][] = []
    const a = drag(e, svg.current!, (p, m) => {
      let q: [number, number] = [p.x, p.y]
      if (m.shiftKey && !free) { // hold Shift for straight lines, squares and circles
        const dx = (p.x - a.x) * f.width, dy = (p.y - a.y) * f.height
        if (tool === 'rect' || tool === 'ellipse') { const k = Math.max(Math.abs(dx), Math.abs(dy)); q = [a.x + (Math.sign(dx) * k) / f.width, a.y + (Math.sign(dy) * k) / f.height] }
        else { const l = Math.hypot(dx, dy), t = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4); q = [a.x + (Math.cos(t) * l) / f.width, a.y + (Math.sin(t) * l) / f.height] }
      }
      if (free) pts.push(q)
      h.draft((l) => [...l.filter((x) => x.id !== id), { ...base, pts: free ? [[a.x, a.y], ...pts] : [[a.x, a.y], q] } as Mark])
    }, () => setSel(id))
  }
  useDelete(sel, () => { h.set((l) => l.filter((m) => m.id !== sel)); setSel(null) })
  const request = async (): Promise<Request> => {
    if (!video) return { params: { overlays: Object.fromEntries(await Promise.all(files.map(async (x) => [x.path, await rasterize(h.value, x.width, x.height)]))) }, label: '' }
    const layers: Record<string, any[]> = {}
    for (const x of files) {
      const groups: { start: number; end: number; marks: Mark[] }[] = [], d = x.duration ?? 0
      for (const m of h.value) { const s = m.start ?? 0, e = m.end ?? d + 1, g = groups.at(-1); if (g && g.start === s && g.end === e) g.marks.push(m); else groups.push({ start: s, end: e, marks: [m] }) }
      layers[x.path] = await Promise.all(groups.map(async (g) => ({ start: g.start, end: g.end, png: await rasterize(g.marks, x.width, x.height) })))
    }
    return { params: { layers }, label: '' }
  }
  const b = cur && visible(cur) ? boundsOf(cur, f.width, f.height) : null, u = Math.max(f.width, f.height) / 900
  const I = 17
  return shell({
    history: h, under, label: `Save annotated ${many(files.length, video)}`, ready: h.value.length > 0, request,
    stage: stage(<svg className="over" ref={svg} viewBox={`0 0 ${f.width} ${f.height}`} style={{ cursor: tool === 'select' ? 'default' : tool === 'text' ? 'text' : 'crosshair', overflow: 'hidden' }} onPointerDown={down}>
      <rect width={f.width} height={f.height} fill="transparent" /><g dangerouslySetInnerHTML={{ __html: h.value.filter(visible).map((m) => drawMark(m, f.width, f.height)).join('') }} />
      {b && <rect x={b.x - 4 * u} y={b.y - 4 * u} width={b.w + 8 * u} height={b.h + 8 * u} fill="none" stroke="var(--pick)" strokeWidth={1.6 * u} strokeDasharray={`${6 * u} ${4 * u}`} pointerEvents="none" />}
    </svg>),
    controls: <>
      <Plate title="Tool"><Choice value={tool} options={[['select', <MousePointer2 size={I} />, 'Select and move'], ['pen', <Pencil size={I} />, 'Pen'], ['marker', <Highlighter size={I} />, 'Highlighter'], ['arrow', <MoveUpRight size={I} />, 'Arrow'], ['line', <Minus size={I} />, 'Line'], ['rect', <Square size={I} />, 'Rectangle'], ['ellipse', <Circle size={I} />, 'Ellipse'], ['text', <Type size={I} />, 'Text']]} onChange={(k) => { setTool(k); if (k !== 'select') setSel(null) }} /></Plate>
      <Plate title="Look"><Colors value={color} onChange={(c) => { setColor(c); change({ color: c }) }} /><Slider label={tool === 'text' || cur?.type === 'text' ? 'Text size' : 'Thickness'} min={1} max={30} value={size} onStart={() => cur && h.mark()} onChange={(v) => { setSize(v); if (cur) h.draft((l) => l.map((m) => (m.id === sel ? { ...m, size: v } : m))) }} />
        {(['rect', 'ellipse'].includes(tool) || cur?.type === 'rect' || cur?.type === 'ellipse') && <Check on={fill} onChange={(v) => { setFill(v); change({ fill: v }) }}>Filled</Check>}</Plate>
      {(tool === 'text' || cur?.type === 'text') && <Plate title="Text">{cur?.type === 'text' ? <label className="field">{t('Words')}<textarea dir="auto" ref={text} value={cur.text} onFocus={h.mark} onChange={(e) => h.draft((l) => l.map((m) => (m.id === sel ? { ...m, text: e.target.value } : m)))} /></label> : <p>{t(`Click the ${video ? 'video' : 'picture'} to place text.`)}</p>}
        <label className="field">{t('Font')}<select value={font} onChange={(e) => { setFont(e.target.value); change({ font: e.target.value }) }}>{FONTS.map((x) => <option key={x}>{x}</option>)}</select></label></Plate>}
      {video && <Plate title="When it shows">{cur ? <><p>{t(cur.start === undefined && cur.end === undefined ? 'For the whole video' : `From ${fmtTime(cur.start ?? 0, true)} to ${fmtTime(cur.end ?? D, true)}`)}</p>
        <div className="choice"><button onClick={() => change({ start: Math.min(clip.time, (cur.end ?? D) - 0.05) })}>{t('Start here')}</button><button onClick={() => change({ end: Math.max(clip.time, (cur.start ?? 0) + 0.05) })}>{t('End here')}</button><button onClick={() => change({ start: undefined, end: undefined })}>{t('Always')}</button></div></> : <p>{t('Select a mark, move the playhead, then set where it starts and ends.')}</p>}</Plate>}
      <Plate><div className="row"><button className="btn" disabled={!cur} onClick={() => { h.set((l) => l.filter((m) => m.id !== sel)); setSel(null) }}>{t('Delete mark')}</button><button className="btn" disabled={!h.value.length} onClick={() => { h.set([]); setSel(null) }}>{t('Clear all')}</button></div></Plate>
    </>,
  })
}

const PAIRS = [['#5b7cfa', '#b06ab3'], ['#ff7e5f', '#feb47b'], ['#11998e', '#38ef7d'], ['#232526', '#5b6067'], ['#f7f8fa', '#cfd6de']]
function AddBg({ files, f, shell }: ToolProps) {
  const [p, set] = useState<any>({ background: 'gradient', color: PAIRS[0][0], color2: PAIRS[0][1], imagePath: '', bgBlur: 0, removeBg: false, padding: f.hasAlpha ? 0 : 8, radius: f.hasAlpha ? 0 : 6, shadow: f.hasAlpha ? 0 : 50, ratio: null })
  const up = (x: any) => set((o: any) => ({ ...o, ...x }))
  const need = p.background === 'image' && !p.imagePath
  const pv = useSettled<any>(() => (need ? Promise.resolve(null) : api.engine('previewBg', { path: f.path, params: p }, 'bg')), [f.path, JSON.stringify(p)], 90)
  const choose = async () => { const i = await api.pickImage(); if (i) up({ imagePath: i, background: 'image' }) }
  const [dim, setDim] = useState({ w: f.width, h: f.height }), { ref, box } = useFit(dim.w, dim.h)
  return shell({
    stage: <div className="stage" ref={ref}>
      <div className={`frame ${p.background === 'none' ? 'alpha' : ''}`} style={{ width: box.w, height: box.h }}>{pv.value?.url && <img src={pv.value.url} alt={t('Preview')} draggable={false} onLoad={(e) => setDim({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })} />}</div>
      {pv.busy && <div className="busy">{t(p.removeBg ? 'Finding the subject' : 'Updating')}</div>}{!pv.value && !pv.busy && <div className="wait">{t(pv.error || 'Choose a background image')}</div>}
    </div>,
    controls: <>
      <Plate title="Subject"><Check on={p.removeBg} onChange={(v) => up({ removeBg: v, ...(v ? { padding: 0, radius: 0, shadow: 0 } : {}) })} note="Runs on this PC; nothing is uploaded. Works best with one clear subject.">Remove the current background</Check></Plate>
      <Plate title="Background"><Choice value={p.background} options={[['color', 'Color'], ['gradient', 'Gradient'], ['image', 'Image'], ['none', 'None']]} onChange={(v) => { up({ background: v }); if (v === 'image' && !p.imagePath) choose() }} />
        {p.background === 'color' && <Colors value={p.color} onChange={(c) => up({ color: c })} colors={['#ffffff', '#000000', '#e5e7e9', '#5b7cfa', '#ff7e5f', '#11998e']} />}
        {p.background === 'gradient' && <><div className="swatches">{PAIRS.map(([a, b]) => <button key={a} aria-label={t(`Gradient ${a} to ${b}`)} aria-pressed={p.color === a && p.color2 === b} style={{ background: `linear-gradient(135deg, ${a}, ${b})` }} onClick={() => up({ color: a, color2: b })} />)}</div><div className="row"><span>{t('Your own')}</span><div className="swatches"><input type="color" aria-label={t('First color')} className="own" style={{ "--c": p.color } as any} value={p.color} onChange={(e) => up({ color: e.target.value })} /><input type="color" aria-label={t('Second color')} className="own" style={{ "--c": p.color2 } as any} value={p.color2} onChange={(e) => up({ color2: e.target.value })} /></div></div></>}
        {p.background === 'image' && <><button className="btn" onClick={choose}>{t(p.imagePath ? 'Choose another image' : 'Choose an image')}</button><Slider label="Blur" min={0} value={p.bgBlur} onChange={(v) => up({ bgBlur: v })} /></>}
        {p.background === 'none' && <p>{t('Clear areas stay transparent. Formats without transparency are saved as PNG.')}</p>}</Plate>
      <Plate title="Layout"><Slider label="Padding" min={0} max={40} value={p.padding} show={`${p.padding}%`} onChange={(v) => up({ padding: v })} />{!p.removeBg && <Slider label="Rounded corners" min={0} max={100} value={p.radius} onChange={(v) => up({ radius: v })} />}<Slider label="Shadow" min={0} max={100} value={p.shadow} onChange={(v) => up({ shadow: v })} />
        <Choice label="Shape" value={p.ratio} options={[[null, 'Fit'], [1, '1:1'], [4 / 3, '4:3'], [16 / 9, '16:9'], [9 / 16, '9:16']]} onChange={(v) => up({ ratio: v })} /></Plate>
    </>,
    request: { params: p, ready: !need && !pv.error, label: p.removeBg && p.background === 'none' ? `Cut out ${many(files.length, false)}` : `Save ${many(files.length, false)}` },
  })
}

function TimeField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const [typed, setT] = useState<string | null>(null)
  const done = () => { const v = parseTime(typed ?? ''); if (v !== null) onChange(v); setT(null) }
  return <label className="field">{t(label)}<input dir="ltr" value={typed ?? fmtTime(value, true)} onChange={(e) => setT(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && done()} /></label>
}
function Trim({ f, shell }: ToolProps) {
  const D = f.duration ?? 0, h = useHistory({ start: 0, end: D }), r = h.value, [fast, setFast] = useState(false)
  const clip = useClip(f, r)
  const put = (x: Partial<typeof r>) => h.set((o) => { const n = { ...o, ...x }; const start = clamp(n.start, 0, D - 0.05), end = clamp(n.end, 0, D); return end - start < 0.05 ? o : { start, end } })
  useEffect(() => { const k = (e: KeyboardEvent) => { if ((e.target as HTMLElement).closest('input, textarea')) return; if (e.key === 'i') put({ start: clip.time }); if (e.key === 'o') put({ end: clip.time }) }; addEventListener('keydown', k); return () => removeEventListener('keydown', k) })
  return shell({
    history: h, stage: <Movie f={f} clip={clip} />, under: <Player f={f} clip={clip} trim={{ ...r, set: (v) => h.draft(v) }} />,
    controls: <>
      <Plate title="Section"><div className="row"><TimeField label="Start" value={r.start} onChange={(v) => put({ start: v })} /><TimeField label="End" value={r.end} onChange={(v) => put({ end: v })} /></div>
        <div className="choice"><button title="I" onClick={() => put({ start: clip.time })}>{t('Start at playhead')}</button><button title="O" onClick={() => put({ end: clip.time })}>{t('End at playhead')}</button></div></Plate>
      <Plate title="Length"><div className="big">{fmtTime(r.end - r.start, true)}</div><p>{t(`Of ${fmtTime(D, true)}. Playback loops over the section.`)}</p></Plate>
      <Plate><Check on={fast} onChange={setFast} note={fast ? 'Instant and lossless, but the start moves to the nearest keyframe, often up to a few seconds away.' : 'Off: cuts on the exact frame and re-encodes.'}>Cut without re-encoding</Check></Plate>
    </>,
    request: { params: { ...r, fast }, ready: r.start > 0.01 || r.end < D - 0.01, label: 'Trim video' },
  })
}

function Extract({ f, shell }: ToolProps) {
  const clip = useClip(f), [format, setFormat] = useState('png')
  return shell({
    stage: <Movie f={f} clip={clip} />, under: <Player f={f} clip={clip} />,
    controls: <>
      <Plate title="Frame at"><div className="big">{fmtTime(clip.time, true)}</div><p>{t(`Move the playhead, or step with the , and . keys. Saved at the full ${f.width} × ${f.height}.`)}</p></Plate>
      <Plate title="Format"><Choice value={format} options={[['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WEBP']]} onChange={setFormat} /></Plate>
    </>,
    request: { params: { what: 'frame', time: clip.time, format }, label: 'Save this frame' },
  })
}

function Speed({ files, f, shell }: ToolProps) {
  const [x, setX] = useState(1.5), [pitch, setPitch] = useState(true), [mute, setMute] = useState(false), clip = useClip(f, undefined, x)
  useEffect(() => { if (clip.video.current) clip.video.current.preservesPitch = pitch }, [pitch, clip.ready])
  return shell({
    stage: <Movie f={f} clip={clip} />, under: <Player f={f} clip={clip} />,
    controls: <>
      <Plate title="Speed"><div className="big">{x}×</div><Slider label="Slower to faster" min={-100} max={100} value={Math.round((Math.log2(x) / 4) * 100)} show="" onChange={(v) => setX(+Math.max(0.1, 2 ** ((v / 100) * 4)).toFixed(2))} /><Num label="Speed factor" unit="times" min={0.1} max={16} step={0.05} value={x} onChange={setX} /></Plate>
      <Plate title="New length"><div className="big">{fmtTime((f.duration ?? 0) / x, true)}</div><p>{t(`Was ${fmtTime(f.duration ?? 0, true)}. The preview plays at the new speed.`)}</p></Plate>
      {f.acodec && <Plate><Check on={!mute} onChange={(v) => setMute(!v)}>Keep the sound</Check>{!mute && <Check on={pitch} onChange={setPitch} note={pitch ? undefined : 'Voices get higher or deeper with speed.'}>Keep the pitch</Check>}</Plate>}
    </>,
    request: { params: { factor: x, keepPitch: pitch, mute }, ready: x !== 1, label: `Change speed of ${many(files.length, true)}` },
  })
}

/** Shows the finished GIF itself before anything is saved, so its look and size are never a guess. */
function Gif({ f, shell }: ToolProps) {
  const D = f.duration ?? 0, h = useHistory({ start: 0, end: Math.min(D, 6) }), r = h.value, top = Math.max(5, Math.min(30, Math.round(f.fps ?? 30))), wide = Math.min(1920, f.width)
  const [width, setWidth] = useState(Math.min(480, f.width)), [fps, setFps] = useState(Math.min(15, top)), [speed, setSpeed] = useState(1), [play, setPlay] = useState<'forward' | 'backward' | 'boomerang'>('forward')
  const [loop, setLoop] = useState(true), [colors, setColors] = useState(256), [view, setView] = useState<'video' | 'gif'>('video')
  const clip = useClip(f, r, speed), params = { ...r, width, fps, speed, play, loop, colors }
  const put = (x: Partial<typeof r>) => h.set((o) => { const n = { ...o, ...x }; const start = clamp(n.start, 0, D - 0.05), end = clamp(n.end, 0, D); return end - start < 0.05 ? o : { start, end } })
  const made = useSettled<any>(() => api.engine('previewGif', { path: f.path, params }, 'estimate'), [f.path, JSON.stringify(params)], 450), g = made.value
  const look = (v: 'video' | 'gif') => { if (v === 'gif') clip.video.current?.pause(); setView(v) }
  const sizes = [320, 480, 640].filter((x) => x < wide)
  return shell({
    history: h, under: <Player f={f} clip={clip} trim={{ ...r, set: (v) => h.draft(v) }} />,
    stage: <Movie f={f} clip={clip}>{view === 'gif' && <div className="real">{g?.preview && <img src={g.preview} alt={t('The finished GIF')} draggable={false} />}{(made.busy || !g?.preview) && <div className="busy">{t(made.busy ? 'Making the GIF' : made.error || 'Too big to show here, but you can still save it.')}</div>}</div>}</Movie>,
    controls: <>
      <Plate title="GIF size" dim={made.busy && !!g}><div className="big">{t(g ? (g.preview ? '' : 'About ') + fmtSize(g.size) : made.error ? 'Not possible' : 'Measuring')}</div>
        <p>{made.error ? t(made.error) : g && <><span dir="ltr">{g.width} × {g.height}</span>{t(', ')}{t(`${g.duration.toFixed(1)} seconds`)}</>}</p>{g && g.size > 15e6 && <p>{t('Whoa, chunky! A shorter part or a smaller size helps a lot.')}</p>}
        <Choice label="Show" value={view} options={[['video', 'Video'], ['gif', 'Finished GIF']]} onChange={look} /></Plate>
      <Plate title="Section"><div className="row"><TimeField label="Start" value={r.start} onChange={(v) => put({ start: v })} /><TimeField label="End" value={r.end} onChange={(v) => put({ end: v })} /></div>
        <div className="choice"><button onClick={() => put({ start: clip.time })}>{t('Start at playhead')}</button><button onClick={() => put({ end: clip.time })}>{t('End at playhead')}</button></div></Plate>
      <Plate title="Size"><Choice value={width} options={[...sizes.map((x): [number, string] => [x, String(x)]), [wide, 'Full']]} onChange={setWidth} /><Num label="Width" unit="px" min={16} max={wide} value={width} onChange={(x) => setWidth(Math.round(x))} /></Plate>
      <Plate title="Movement"><Choice value={play} options={[['forward', 'Forward'], ['backward', 'Backward'], ['boomerang', 'Boomerang']]} onChange={setPlay} />
        <Slider label="Frames a second" min={5} max={top} value={fps} onChange={setFps} /><span>{t('Speed')}</span><Choice label="Speed" value={speed} options={[[0.5, '0.5×'], [1, '1×'], [1.5, '1.5×'], [2, '2×']]} onChange={setSpeed} />
        <Check on={loop} onChange={setLoop} note={loop ? undefined : 'Plays once, then stops.'}>Loop forever</Check></Plate>
      <Plate title="Number of colors"><Choice value={colors} options={[[256, '256'], [128, '128'], [64, '64']]} onChange={setColors} /><p>{t('Fewer colors, smaller file. GIFs never have sound.')}</p></Plate>
    </>,
    request: { params, ready: !made.error, label: 'Save the GIF' },
  })
}

const TOOLS: Record<string, [string, (p: ToolProps) => ReactNode]> = { edit: ['EDIT', Edit], resize: ['RESIZE', Resize], crop: ['CROP', Crop], compress: ['COMPRESS', Compress], convert: ['CONVERT', Convert], metadata: ['METADATA', Metadata], redact: ['REDACT', Redact], annotate: ['ANNOTATE', Annotate], addbg: ['ADD BG', AddBg], trim: ['TRIM', Trim], gif: ['GIF', Gif], extract: ['EXTRACT FRAME', Extract], speed: ['SPEED', Speed] }

// ---------------------------------------------------------------- window

/** A friendly line at the top of each tool's panel. */
const HELLO: Record<string, string> = { edit: 'Let’s make it shine!', crop: 'Snip snip! Keep the good part.', resize: 'Big star or tiny star?', compress: 'Squeeeeze! Smaller file coming up.', convert: 'Abracadabra, new format!', metadata: 'Psst, this is what your file says.', redact: 'Secrets? What secrets?', annotate: 'Scribble all you want!', addbg: 'New place, who dis?', trim: 'Snip! Only the best bit stays.', extract: 'Say cheeeese!', gif: 'Round and round it goes!', speed: 'Zoooom! Or slooow…' }

function resultExt(tool: string, p: any, f: FileInfo) {
  if (p.format && p.format !== 'keep') return FORMAT_EXT[p.format] ?? p.format
  if (tool === 'addbg' && p.background === 'none' && !ALPHA_FORMATS.includes(f.format)) return 'png'
  if (tool === 'compress' && f.kind === 'video') return p.codec === 'vp9' && f.format !== 'mkv' ? 'webm' : p.codec === 'av1' && f.format === 'mov' ? 'mp4' : ['mp4', 'mov', 'mkv', 'webm', 'avi'].includes(f.format) ? (['webm', 'avi'].includes(f.format) && !['auto', 'vp9'].includes(p.codec) ? 'mp4' : f.format) : 'mp4'
  if (tool === 'compress' && f.format === 'bmp') return f.hasAlpha ? 'webp' : 'jpg'
  if (f.kind === 'video' && !['mp4', 'mov', 'mkv', 'webm', 'avi', 'm4v'].includes(f.format)) return 'mp4'
  return extOf(f.path)
}

/** Tools where work is placed by hand. The others are a few switches, not worth a question. */
const WORK = ['edit', 'crop', 'redact', 'annotate', 'addbg', 'metadata', 'trim', 'gif']

function Shell({ init }: { init: any }) {
  const { files, tool, preset, settings } = init as { files: FileInfo[]; tool: string; preset: any; settings: any }
  const [i, setI] = useState(0), [look, setLook] = useState<{ shapes?: boolean; language?: string }>(settings), [dest, setDest] = useState<string>(settings.destDir ? 'dir:' + settings.destDir : 'beside'), [error, setError] = useState(''), [sending, setSending] = useState(false)
  const f = files[i], video = f.kind === 'video', [title, Tool] = TOOLS[tool], hist = useRef<History | undefined>(undefined)
  useEffect(() => api.on('settings', (s: any) => { applyLook(s); setLook(s); document.title = t(`NOVI: ${title}`) }), [title])
  useEffect(() => api.on('job-failed', (m: string) => { setSending(false); setError(m) }), [])
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('textarea, input:not([type=range]):not([type=checkbox])')
      if (e.key === 'Escape') { if (typing) (e.target as HTMLElement).blur(); else api.editorClose() }
      if (!e.ctrlKey || typing) return
      if (e.key === 'z' && !e.shiftKey) { e.preventDefault(); hist.current?.undo() } else if (e.key === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) { e.preventDefault(); hist.current?.redo() }
    }
    addEventListener('keydown', k); return () => removeEventListener('keydown', k)
  }, [])

  // NOVI asks before throwing work away. What a tool starts with, up to the first press or key, does not count as work.
  const touched = useRef(false), start = useRef(''), unsaved = useRef(false)
  useEffect(() => { const k = () => { touched.current = true }, all = ['pointerdown', 'keydown', 'input']; for (const e of all) addEventListener(e, k, true); return () => { for (const e of all) removeEventListener(e, k, true) } }, [])

  const shell: ToolProps['shell'] = ({ stage, under, controls, request, history, label, ready }) => {
    hist.current = history
    const now = typeof request === 'function' ? null : request, ok = (now ? now.ready ?? true : ready) && !sending
    const state = JSON.stringify(now ? now.params : !!ready)
    if (!touched.current) start.current = state
    const lost = WORK.includes(tool) && state !== start.current
    if (lost !== unsaved.current) { unsaved.current = lost; api.send('editor-unsaved', lost) }
    const go = async () => {
      setSending(true); setError('')
      try {
        document.querySelectorAll('video').forEach((v) => v.pause())
        const r = now ?? (await (request as () => Promise<Request>)())
        const d: Destination = dest === 'as' ? {} : dest.startsWith('dir:') ? { dir: dest.slice(4) } : { dir: '' }
        if (dest === 'as') { const p = await api.saveAs(f.path.replace(/\.[^.\\]+$/, `-${tool}.${resultExt(tool, r.params, f)}`)); if (!p) return setSending(false); d.file = p }
        if (dest === 'beside') d.dir = f.path.replace(/[\\/][^\\/]+$/, '\\')
        await api.run({ op: tool, files: files.map((x) => x.path), params: r.params, dest: d })
      } catch (e: any) { setError(e.message); setSending(false) }
    }
    return <div className="app">
      {look.shapes && <Shapes />}
      <header className="bar">
        <button className="icon" aria-label={t('Back to the wheel')} title={t('Back to the wheel (Esc)')} onClick={() => api.editorClose()}><ArrowLeft className="flip" size={17} /></button>
        <img className="logo" src="logo-small.png" alt="" /><span className="tool">{t(title)}</span><span className="file"><bdi>{files.length > 1 ? t(`${files.length} files`) : f.name}</bdi></span>
        {history && <><button className="icon" aria-label={t('Undo')} title={t('Undo (Ctrl+Z)')} disabled={!history.canUndo} onClick={history.undo}><Undo2 className="flip" size={16} /></button><button className="icon" aria-label={t('Redo')} title={t('Redo (Ctrl+Y)')} disabled={!history.canRedo} onClick={history.redo}><Redo2 className="flip" size={16} /></button></>}
      </header>
      <main className="main">{stage}{under}
        {files.length > 1 && <div className="strip" role="group" aria-label={t('Preview another file')}>{files.map((x, j) => <button key={x.path} aria-pressed={j === i} title={x.name} onClick={() => setI(j)}><img src={x.thumb} alt={x.name} /></button>)}</div>}
      </main>
      <aside className="side"><div className="hello"><p>{t(HELLO[tool])}</p>{look.shapes && <img src={`world/t-${tool}.webp`} alt="" draggable={false} />}</div><div className="scroll">{controls}</div>
        <div className="go">
          {error && <div className="error" role="alert">{t(error)}</div>}
          <div className="plate"><div className="row"><span>{t('Save to')}</span>
            <select aria-label={t('Save to')} value={dest} onChange={async (e) => { const v = e.target.value; if (v !== 'pick') return setDest(v); const d = await api.pickFolder(); if (d) setDest('dir:' + d) }}>
              <option value="beside">{t('Next to the original')}</option>{dest.startsWith('dir:') && <option value={dest}>{dest.slice(4).split('\\').pop() || dest.slice(4)}</option>}<option value="pick">{t('Choose a folder…')}</option>{files.length === 1 && <option value="as">{t('Name it when saving…')}</option>}
            </select></div></div>
          <button className="export" disabled={!ok} onClick={go}>{t(now?.label ?? label ?? '')}</button>
        </div>
      </aside>
    </div>
  }
  return <Tool key={tool} {...{ files, f, video, preset, quality: settings.quality, shell }} />
}

const root = createRoot(document.getElementById('root')!)
api.editorInit().then((init) => { if (init) { applyLook(init.settings); document.title = t(`NOVI: ${TOOLS[init.tool][0]}`); root.render(<Shell init={init} />) } })
