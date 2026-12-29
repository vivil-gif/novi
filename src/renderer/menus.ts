import {
  UserRoundX, Activity, AudioLines, Camera, Check, Clapperboard, Crop, FileText, Globe, Layers, Repeat, Video, Eraser, EyeOff, File, FilePlus2, FlipHorizontal2, FlipVertical2, Film, FolderOpen, Gauge, Image, ImageDown, Images,
  Maximize2, Minimize2, MousePointerClick, PenLine, Power, RotateCcw, RotateCw, Scissors, Settings2, SlidersHorizontal, Tag, Undo2, VolumeX, RefreshCw, Repeat2, SquarePen,
  type LucideIcon,
} from 'lucide-react'
import { Bars, Corners, Emote, Hd, Picture, PlaySolid } from './icons'
import type { FileInfo, Output } from '../shared/types'
import { ALPHA_FORMATS, IMAGE_FORMATS, VIDEO_FORMATS, canCopy } from '../shared/formats'

export type Act =
  | { do: 'menu'; id: MenuId } | { do: 'tool'; tool: string; preset?: any } | { do: 'run'; op: string; params: any }
  | { do: 'only'; kind: 'image' | 'video' } | { do: 'pick' | 'selection' | 'settings' | 'hide' | 'open' | 'reveal' | 'undo' | 'continue' | 'home' | 'twitch' }
export interface Item { label: string; icon?: LucideIcon; hint: string; act: Act; off?: boolean }
export type MenuId = 'home' | 'image' | 'video' | 'mixed' | 'imageConvert' | 'videoConvert' | 'extract' | 'speed' | 'rotate' | 'done'
export type Result = Output & { info: FileInfo | null }

const FORMAT_ICONS: Record<string, LucideIcon> = { png: Picture, webp: Globe, heic: Hd, tiff: Bars, avif: PlaySolid, bmp: Corners, pdf: FileText, jpeg: Camera, mp4: PlaySolid, mov: Clapperboard, mkv: Layers, webm: Globe, avi: Video, gif: Repeat }
const tool = (t: string): Act => ({ do: 'tool', tool: t })
const run = (op: string, params: any): Act => ({ do: 'run', op, params })

export function menu(id: MenuId, files: FileInfo[], quality: number, results: Result[]): Item[] {
  const n = files.length, one = n === 1 ? files[0] : null
  const all = n > 1 ? `all ${n}` : 'it'
  switch (id) {
    case 'home': return [
      { label: 'OPEN FILES', icon: FilePlus2, hint: 'Pick images or videos', act: { do: 'pick' } },
      { label: 'SELECTED', icon: MousePointerClick, hint: 'Use the files selected in File Explorer', act: { do: 'selection' } },
      { label: 'TWITCH', icon: Emote, hint: 'Make emotes and badges for Twitch', act: { do: 'twitch' } },
      { label: 'HIDE', icon: Power, hint: 'Keep NOVI in the tray', act: { do: 'hide' } },
      { label: 'SETTINGS', icon: Settings2, hint: 'Shortcut, drop target, where results go', act: { do: 'settings' } },
    ]
    case 'image': return [
      { label: 'COMPRESS', icon: Minimize2, hint: 'Make the file smaller and see the size first', act: tool('compress') },
      { label: 'CONVERT', icon: Repeat2, hint: 'Save in another format', act: { do: 'menu', id: 'imageConvert' } },
      { label: 'METADATA', icon: Tag, hint: 'Read, edit or remove what the file says about you', act: tool('metadata') },
      { label: 'EDIT', icon: SlidersHorizontal, hint: 'Light, color and sharpness', act: tool('edit') },
      { label: 'ANNOTATE', icon: PenLine, hint: 'Draw, point and write on the picture', act: tool('annotate') },
      { label: 'ADD BG', icon: Image, hint: 'Put a background behind it, or cut the subject out', act: tool('addbg') },
      { label: 'REMOVE BG', icon: UserRoundX, hint: 'Cut out the subject and save a transparent PNG', act: run('cutout', {}) },
      { label: 'CROP', icon: Crop, hint: 'Keep only part of the picture', act: tool('crop') },
      { label: 'RESIZE', icon: Maximize2, hint: 'Change the pixel size', act: tool('resize') },
      { label: 'REDACT', icon: EyeOff, hint: 'Hide private details for good', act: tool('redact') },
      { label: 'TWITCH', icon: Emote, hint: `Make ${all} into Twitch emotes or badges`, act: { do: 'twitch' } },
    ]
    case 'video': {
      const silent = files.every((f) => !f.acodec)
      return [
        { label: 'COMPRESS', icon: Minimize2, hint: 'Make the file smaller', act: tool('compress') },
        { label: 'TRIM', icon: Scissors, hint: n > 1 ? 'Trimming works on one video at a time' : 'Keep one section', act: tool('trim'), off: n > 1 },
        { label: 'GIF', icon: Repeat, hint: n > 1 ? 'One video at a time here. For many, use GIF among the formats' : 'Pick a part and turn it into a GIF', act: tool('gif'), off: n > 1 },
        { label: 'CONVERT', icon: Repeat2, hint: 'Save in another format', act: { do: 'menu', id: 'videoConvert' } },
        { label: 'METADATA', icon: Tag, hint: 'Read, edit or remove title, dates and location', act: tool('metadata') },
        { label: 'EDIT', icon: SlidersHorizontal, hint: 'Light, color and sharpness', act: tool('edit') },
        { label: 'SPEED', icon: Gauge, hint: 'Slow it down or speed it up', act: { do: 'menu', id: 'speed' } },
        { label: 'ANNOTATE', icon: PenLine, hint: 'Add text and shapes for part of the video', act: tool('annotate') },
        { label: 'EXTRACT', icon: ImageDown, hint: 'Take out a frame or the sound', act: { do: 'menu', id: 'extract' } },
        { label: 'MUTE AUDIO', icon: VolumeX, hint: silent ? 'There is no audio track to remove' : 'Remove the sound and leave the picture untouched', act: run('mute', {}), off: silent },
        { label: 'ROTATE', icon: RotateCw, hint: 'Turn or flip', act: { do: 'menu', id: 'rotate' } },
        { label: 'CROP', icon: Crop, hint: 'Keep only part of the frame', act: tool('crop') },
        { label: 'RESIZE', icon: Maximize2, hint: 'Change the resolution', act: tool('resize') },
      ]
    }
    case 'mixed': return [
      { label: 'COMPRESS', icon: Minimize2, hint: 'Shrink every file with balanced settings', act: run('compress', { byKind: { image: { quality: 75, format: 'keep' }, video: { quality: 60, codec: 'auto' } } }) },
      { label: 'VIDEOS', icon: Film, hint: 'Continue with only the videos', act: { do: 'only', kind: 'video' } },
      { label: 'HALF SIZE', icon: Maximize2, hint: 'Halve width and height of every file', act: run('resize', { mode: 'percent', percent: 50 }) },
      { label: 'CLEAN', icon: Eraser, hint: 'Remove all metadata from every file', act: run('metadata', { remove: 'all' }) },
      { label: 'IMAGES', icon: Images, hint: 'Continue with only the images', act: { do: 'only', kind: 'image' } },
    ]
    case 'imageConvert': {
      const alpha = files.some((f) => f.hasAlpha)
      const q = `quality ${quality}`
      const say: Record<string, string> = {
        png: 'Lossless, larger files', webp: `Small and widely supported, ${q}`, heic: `Very small, made for Apple devices, ${q}`, tiff: 'Lossless, for print and archives', avif: `Smallest files, ${q}`,
        bmp: 'Uncompressed and very large', pdf: n > 1 ? 'One document per image' : 'A one-page document', jpeg: `Opens everywhere, ${q}`,
      }
      // A JPEG gains nothing from being saved as JPEG again; the full options still offer it.
      return IMAGE_FORMATS.filter((f) => f !== 'jpeg' || !files.every((x) => x.format === 'jpeg')).map((f) => ({
        label: f.toUpperCase(), icon: FORMAT_ICONS[f],
        hint: alpha && !ALPHA_FORMATS.includes(f) ? `${f.toUpperCase()} cannot keep transparency. Clear areas turn white.`
          : one?.format === f ? `Already ${f.toUpperCase()}. This saves it again${['png', 'tiff', 'bmp'].includes(f) ? '' : ` at ${q}`}.` : say[f],
        act: run('convert', { format: f, quality, matte: '#ffffff' }),
      }))
    }
    case 'videoConvert': {
      const say: Record<string, string> = { mp4: 'Plays everywhere (H.264)', mov: 'For Apple editors (H.264)', mkv: 'Holds nearly anything', webm: 'For the web (VP9). Takes longer.', avi: 'For old players (MPEG-4). Larger files.', gif: 'A silent loop, 640 px wide, 15 frames a second' }
      return VIDEO_FORMATS.map((f) => ({
        label: f.toUpperCase(), icon: FORMAT_ICONS[f],
        hint: files.every((x) => canCopy(f, x.vcodec, x.acodec)) ? `Instant, with no quality loss: the video is only repackaged` : say[f],
        act: run('convert', { format: f, quality }),
      }))
    }
    case 'extract': {
      const silent = files.every((f) => !f.acodec)
      const a = (label: string, format: string, hint: string): Item => ({ label, icon: AudioLines, hint: silent ? 'This video has no audio track' : hint, act: run('extract', { what: 'audio', format }), off: silent })
      return [
        { label: 'FRAME', icon: ImageDown, hint: n > 1 ? 'Frames are picked one video at a time' : 'Pick a moment and save it as a picture', act: tool('extract'), off: n > 1 },
        a('MP3', 'mp3', 'Sound only, plays everywhere'), a('M4A', 'm4a', one?.acodec === 'aac' ? 'Sound only, copied without loss' : 'Sound only, AAC'), a('WAV', 'wav', 'Sound only, uncompressed'), a('FLAC', 'flac', 'Sound only, lossless and compact'), a('OPUS', 'opus', 'Sound only, smallest'),
      ]
    }
    case 'speed': return [
      ...[1.25, 1.5, 2, 4].map((f) => ({ label: `${f}×`, hint: 'Faster, voices keep their pitch', act: run('speed', { factor: f, keepPitch: true }) })),
      { label: 'CUSTOM', icon: Activity, hint: 'Any speed from 0.1× to 16×, with a preview', act: tool('speed') },
      ...[0.25, 0.5, 0.75].map((f) => ({ label: `${f}×`, hint: 'Slower, voices keep their pitch', act: run('speed', { factor: f, keepPitch: true }) })),
    ]
    case 'rotate': return [
      { label: '180°', icon: RefreshCw, hint: 'Turn upside down', act: run('rotate', { steps: ['half'] }) },
      { label: 'RIGHT', icon: RotateCw, hint: 'A quarter turn clockwise', act: run('rotate', { steps: ['right'] }) },
      { label: 'FLIP V', icon: FlipVertical2, hint: 'Mirror top to bottom', act: run('rotate', { steps: ['flipv'] }) },
      { label: 'FLIP H', icon: FlipHorizontal2, hint: 'Mirror left to right', act: run('rotate', { steps: ['fliph'] }) },
      { label: 'LEFT', icon: RotateCcw, hint: 'A quarter turn counterclockwise', act: run('rotate', { steps: ['left'] }) },
    ]
    case 'done': {
      const many = results.length > 1, editable = results.some((r) => r.info)
      return [
        { label: 'OPEN', icon: File, hint: many ? 'Open the first result' : `Open ${results[0]?.info?.name ?? 'the result'}`, act: { do: 'open' } },
        { label: 'KEEP GOING', icon: SquarePen, hint: editable ? `Do something else with ${many ? 'the results' : 'the result'}` : 'This kind of file cannot be edited further here', act: { do: 'continue' }, off: !editable },
        { label: 'DONE', icon: Check, hint: 'Close the wheel', act: { do: 'hide' } },
        { label: 'UNDO', icon: Undo2, hint: `Move ${many ? 'the new files' : 'the new file'} to the Recycle Bin`, act: { do: 'undo' } },
        { label: 'SHOW', icon: FolderOpen, hint: 'Show in File Explorer', act: { do: 'reveal' } },
      ]
    }
  }
}
/** What the mouse wheel steps through, open or during a hold. */
export const PAGES: Partial<Record<MenuId, { id: MenuId; name: string }[]>> = {
  image: [{ id: 'imageConvert', name: 'formats' }, { id: 'image', name: 'tools' }],
  video: [{ id: 'videoConvert', name: 'formats' }, { id: 'video', name: 'tools' }, { id: 'speed', name: 'speed' }, { id: 'extract', name: 'extract' }, { id: 'rotate', name: 'rotate' }],
  mixed: [{ id: 'mixed', name: 'tools' }],
}
export const PARENT: Partial<Record<MenuId, MenuId>> = { imageConvert: 'image', videoConvert: 'video', extract: 'video', speed: 'video', rotate: 'video' }
