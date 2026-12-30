import { promises as fs } from 'node:fs'
import { exiftoolPath, FFMPEG, UserError, run, type Ctx } from './util'

const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t')

/** Arguments go through stdin as UTF-8, so any path or value works regardless of the system code page. */
async function exiftool(args: string[], file: string, signal?: AbortSignal) {
  const lines = ['-charset', 'filename=utf8', '-m', ...args, file].map((a) => (/[\\\n\t]/.test(a) ? '#[CSTR]' + esc(a) : a))
  return run(await exiftoolPath(), ['-@', '-'], { input: lines.join('\n') + '\n', signal })
}

export interface MetaView {
  fields: Record<string, string>
  groups: { name: string; rows: [string, string][] }[]
  hasLocation: boolean
  writable: boolean
}

const first = (o: any, ...keys: string[]) => {
  for (const k of keys) { const v = o[k]; if (v !== undefined && v !== '' && !String(v).startsWith('0000')) return Array.isArray(v) ? v.join(', ') : String(v) }
  return ''
}

/** Videos keep their date in UTC, and the editor shows and takes the time on this PC. A date that carries its own offset is already the time where it was filmed. */
function localDate(date: string, utc: boolean) {
  const m = /^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d(?::\d\d)?)/.exec(date)
  if (!m) return ''
  const plain = `${m[1]}-${m[2]}-${m[3]}T${m[4]}`, d = new Date(plain + 'Z')
  if (!utc || isNaN(+d)) return plain
  const n = (v: number, w = 2) => String(v).padStart(w, '0')
  return `${n(d.getFullYear(), 4)}-${n(d.getMonth() + 1)}-${n(d.getDate())}T${n(d.getHours())}:${n(d.getMinutes())}:${n(d.getSeconds())}`
}

export async function readMeta(file: string, kind: string, format: string): Promise<MetaView> {
  const { out } = await exiftool(['-j', '-G1', '-a', '-api', 'largefilesupport=1', '--ThumbnailImage', '-c', '%.5f', '--ICC_Profile:all'], file)
  const raw = JSON.parse(out.toString('utf8'))[0] ?? {}
  const flat: any = {}
  const groups = new Map<string, [string, string][]>()
  for (const [k, v] of Object.entries<any>(raw)) {
    const [g, t] = k.includes(':') ? k.split(/:(.*)/) : ['', k]
    flat[t] ??= v
    if (['', 'ExifTool'].includes(g) || ['Directory', 'FilePermissions', 'FileName'].includes(t)) continue
    const s = Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : String(v)
    if (s.startsWith('(Binary data')) continue
    if (!groups.has(g)) groups.set(g, [])
    groups.get(g)!.push([t.replace(/([a-z\d])([A-Z])/g, '$1 $2'), s.slice(0, 400)])
  }
  const date = first(flat, 'DateTimeOriginal', 'CreationDate', 'CreateDate', 'ContentCreateDate', 'DATE_RECORDED', 'Date')
  const utc = kind === 'video' && (/Z$/.test(date) || date === raw['QuickTime:CreateDate'])
  return {
    fields: {
      title: first(flat, 'Title', 'XPTitle', 'ObjectName', 'DisplayName'),
      description: first(flat, 'Description', 'ImageDescription', 'Caption-Abstract', 'Comment', 'UserComment'),
      author: first(flat, 'Artist', 'Creator', 'By-line', 'Author'),
      copyright: first(flat, 'Copyright', 'Rights', 'CopyrightNotice'),
      keywords: first(flat, 'Keywords', 'Subject'),
      date: localDate(date, utc),
    },
    groups: [...groups].map(([name, rows]) => ({ name, rows })),
    hasLocation: Object.keys(flat).some((k) => /^(GPS(Lat|Long|Pos|Coord)|Location(ISO|$))/i.test(k)),
    writable: kind === 'video' || !['bmp', 'gif'].includes(format),
  }
}

/** Carries capture data to a re-encoded file, leaving out thumbnails that would show the old picture. */
export async function copyMeta(src: string, dst: string, signal?: AbortSignal) {
  await exiftool(['-overwrite_original', '-q', '-q', '-TagsFromFile', src, '-EXIF:all', '-IPTC:all', '-XMP:all', '-GPS:all', '-ICC_Profile=',
    '--ThumbnailImage', '--PreviewImage', '--XMP-xmp:Thumbnails', '--XMP-GImage:all', '--XMP-GDepth:all', '--ExifImageWidth', '--ExifImageHeight',
    '-IFD0:Orientation#=1', '-IFD1:all=', '-XMP-tiff:Orientation='], dst, signal)
}

export interface MetaParams { fields?: Record<string, string>; remove?: 'none' | 'location' | 'all' }

export async function writeImageMeta(src: string, dst: string, p: MetaParams, format: string, ctx: Ctx) {
  await fs.copyFile(src, dst)
  await fs.chmod(dst, 0o666) // a read-only original must not make the copy unwritable
  if (['bmp', 'gif'].includes(format)) throw new UserError(`${format.toUpperCase()} files have no editable metadata. Convert to PNG or JPEG first.`)
  const a = ['-overwrite_original', '-q', '-q']
  if (p.remove === 'all') a.push('-all=', '-TagsFromFile', '@', '-ICC_Profile', '-IFD0:Orientation')
  if (p.remove === 'location')
    a.push('-GPS:all=', '-XMP:GPS*=', '-XMP-iptcExt:Location*=', '-XMP-photoshop:City=', '-XMP-photoshop:State=', '-XMP-photoshop:Country=', '-IPTC:City=', '-IPTC:Sub-location=', '-IPTC:Province-State=', '-IPTC:Country-PrimaryLocationName=')
  const f = p.fields ?? {}
  const both = (v: string | undefined, ...tags: string[]) => { if (v !== undefined) for (const t of tags) a.push(`-${t}=${v}`) }
  both(f.title, 'XMP-dc:Title', 'EXIF:XPTitle')
  both(f.description, 'XMP-dc:Description', 'EXIF:ImageDescription')
  both(f.author, 'XMP-dc:Creator', 'EXIF:Artist')
  both(f.copyright, 'XMP-dc:Rights', 'EXIF:Copyright')
  if (f.keywords !== undefined) {
    a.push('-XMP-dc:Subject=')
    for (const k of f.keywords.split(',').map((s) => s.trim()).filter(Boolean)) a.push(`-XMP-dc:Subject=${k}`)
  }
  if (f.date !== undefined) { const d = f.date.replace('T', ' ').replace(/-/g, ':'); both(d && d.length === 16 ? d + ':00' : d, 'EXIF:DateTimeOriginal', 'EXIF:CreateDate') }
  const { err } = await exiftool(['-charset', 'exif=utf8', ...a], dst, ctx.signal)
  if (/Error:/.test(err)) throw new Error(err)
}

export async function writeVideoMeta(src: string, dst: string, p: MetaParams, muxer: string, ctx: Ctx) {
  const a = ['-hide_banner', '-loglevel', 'error', '-y', '-i', src, '-map', '0:v', '-map', '0:a?', '-map', '0:s?', '-c', 'copy']
  if (p.remove === 'all') a.push('-map_metadata', '-1', '-map_metadata:s', '-1', '-map_chapters', '-1', '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact')
  if (p.remove === 'location') for (const k of ['location', 'location-eng', 'com.apple.quicktime.location.ISO6709', 'LOCATION']) a.push('-metadata', `${k}=`)
  const f = p.fields ?? {}
  const map: Record<string, string> = { title: 'title', author: 'artist', copyright: 'copyright', keywords: 'keywords' }
  for (const [k, t] of Object.entries(map)) if (f[k] !== undefined) a.push('-metadata', `${t}=${f[k]}`)
  if (f.description !== undefined) a.push('-metadata', `description=${f.description}`, '-metadata', `comment=${f.description}`)
  if (f.date !== undefined) a.push('-metadata', `creation_time=${f.date ? new Date(f.date).toISOString() : ''}`, '-metadata', `date=${f.date.slice(0, 10)}`)
  await run(FFMPEG, [...a, '-f', muxer, dst], { signal: ctx.signal })
}
