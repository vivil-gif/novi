import type { ThemeName } from './themes'
export type Kind = 'image' | 'video'

export interface FileInfo {
  id: string
  path: string
  name: string
  kind: Kind
  /** Real container/codec family, sniffed from the contents rather than the extension. */
  format: string
  size: number
  width: number
  height: number
  hasAlpha?: boolean
  animated?: boolean
  duration?: number
  fps?: number
  vcodec?: string
  acodec?: string
  /** The codec of every audio track. */
  acodecs?: string[]
  hdr?: boolean
  thumb?: string
}

export interface Destination {
  /** Folder for results; empty means next to the original. */
  dir?: string
  /** Exact path picked in a Save As dialog (single file only). */
  file?: string
}

export interface JobRequest {
  op: string
  files: string[]
  params: any
  dest: Destination
}

export interface Output { src: string; path: string; size: number; srcSize: number }
export interface JobResult {
  outputs: Output[]
  errors: { src: string; message: string }[]
  warnings: string[]
}

export interface Adjust {
  exposure: number; brightness: number; contrast: number; saturation: number
  highlights: number; shadows: number; temperature: number; tint: number; sharpness: number
}

/** Rectangle in 0..1 of the oriented frame. */
export interface Rect { x: number; y: number; w: number; h: number }

export interface Settings {
  language: 'en' | 'ar'
  theme: ThemeName
  /** Clouds, a moon and stars around the windows and the wheel. */
  shapes: boolean
  shortcut: string
  shortcutOn: boolean
  dropTarget: 'drag' | 'always' | 'off'
  background: boolean
  launchAtLogin: boolean
  destDir: string
  quality: number
  wheelScale: number
  targetPos: { x: number; y: number } | null
  /** Press and hold on a file in Explorer or on the desktop. */
  hold: boolean
  holdAlt: boolean
  holdDelay: number
  holdFirst: 'formats' | 'tools'
  /** The logo beside pictures and videos open in a viewer. Position is a fraction of the viewer window. */
  badge: boolean
  badgePos: { x: number; y: number }
  badgeAgain: 'next' | 'window' | 'restart'
  /** Look for new versions without being asked. */
  updates: boolean
  /** The newest version already announced, so each one is announced once. */
  updateTold: string
}

export interface UpdateState {
  status: 'idle' | 'checking' | 'latest' | 'available' | 'downloading' | 'ready' | 'installing' | 'failed'
  /** False for a copied program folder, which cannot replace itself. */
  installed: boolean
  version?: string
  percent?: number
  /** An editor or a file being saved keeps NOVI from restarting. */
  busy?: boolean
  failed?: 'check' | 'download'
}

export const DEFAULT_SETTINGS: Settings = {
  language: 'en',
  theme: 'simple',
  shapes: false,
  shortcut: 'Control+Alt+W',
  shortcutOn: true,
  dropTarget: 'drag',
  background: true,
  launchAtLogin: false,
  destDir: '',
  quality: 85,
  wheelScale: 0.4,
  targetPos: null,
  hold: true,
  holdAlt: false,
  holdDelay: 300,
  holdFirst: 'formats',
  badge: true,
  badgePos: { x: 1, y: 1 },
  badgeAgain: 'next',
  updates: true,
  updateTold: '',
}
