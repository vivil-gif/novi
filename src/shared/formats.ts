export const IMAGE_EXTS = ['jpg', 'jpeg', 'jfif', 'png', 'webp', 'avif', 'heic', 'heif', 'tif', 'tiff', 'bmp', 'gif']
export const VIDEO_EXTS = ['mp4', 'm4v', 'mov', 'mkv', 'webm', 'avi', 'wmv', 'flv', 'mpg', 'mpeg', 'ts', 'mts', 'm2ts', '3gp']

export const extOf = (p: string) => (/\.([^.\\/]+)$/.exec(p)?.[1] ?? '').toLowerCase()
export const kindOf = (p: string): 'image' | 'video' | null => {
  const e = extOf(p)
  return IMAGE_EXTS.includes(e) ? 'image' : VIDEO_EXTS.includes(e) ? 'video' : null
}

export const IMAGE_FORMATS = ['png', 'webp', 'heic', 'tiff', 'avif', 'bmp', 'pdf', 'jpeg'] as const
export const VIDEO_FORMATS = ['mp4', 'mov', 'mkv', 'webm', 'avi', 'gif'] as const
export const FORMAT_EXT: Record<string, string> = { jpeg: 'jpg', tiff: 'tiff', heic: 'heic' }
export const ALPHA_FORMATS = ['png', 'webp', 'heic', 'tiff', 'avif', 'gif']
export const LOSSY_FORMATS = ['webp', 'heic', 'avif', 'jpeg', 'pdf']

/** Codecs each container can carry without re-encoding. */
export const CONTAINER_CODECS: Record<string, { v: string[]; a: string[] }> = {
  mp4: { v: ['h264', 'hevc', 'av1', 'mpeg4'], a: ['aac', 'mp3', 'ac3', 'eac3'] },
  mov: { v: ['h264', 'hevc', 'prores', 'mpeg4', 'mjpeg'], a: ['aac', 'mp3', 'ac3', 'pcm_s16le', 'pcm_s24le', 'alac'] },
  mkv: { v: ['h264', 'hevc', 'av1', 'vp8', 'vp9', 'mpeg4', 'mjpeg', 'prores', 'mpeg2video'], a: ['aac', 'mp3', 'ac3', 'eac3', 'opus', 'vorbis', 'flac', 'pcm_s16le', 'pcm_s24le'] },
  webm: { v: ['vp8', 'vp9', 'av1'], a: ['opus', 'vorbis'] },
  avi: { v: ['mpeg4', 'mjpeg', 'msmpeg4v3'], a: ['mp3', 'ac3', 'pcm_s16le'] },
}

export function canCopy(format: string, vcodec?: string, acodecs: string[] = []) {
  const c = CONTAINER_CODECS[format]
  return !!c && !!vcodec && c.v.includes(vcodec) && acodecs.every((a) => c.a.includes(a))
}

export const fmtSize = (n: number) => {
  if (n < 1000) return `${n} B`
  const u = ['KB', 'MB', 'GB', 'TB']
  let i = -1
  do { n /= 1024; i++ } while (n >= 1000 && i < 3)
  return `${n < 10 ? n.toFixed(2) : n < 100 ? n.toFixed(1) : Math.round(n)} ${u[i]}`
}

export const fmtTime = (s: number, precise = false) => {
  s = Math.max(0, s)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  const sec = precise ? r.toFixed(2).padStart(5, '0') : String(Math.floor(r)).padStart(2, '0')
  return (h ? `${h}:${String(m).padStart(2, '0')}` : `${m}`) + ':' + sec
}

export function parseTime(t: string): number | null {
  if (!/^\s*(\d+:){0,2}\d+(\.\d+)?\s*$/.test(t)) return null
  return t.trim().split(':').reduce((a, p) => a * 60 + parseFloat(p), 0)
}
