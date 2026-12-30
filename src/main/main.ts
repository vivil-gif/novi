import { app, BrowserWindow, Menu, Notification, Tray, dialog, globalShortcut, ipcMain, nativeImage, protocol, screen, session, shell } from 'electron'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { promises as fs, createReadStream, readdirSync, rmSync, existsSync } from 'node:fs'
import { Readable } from 'node:stream'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import os from 'node:os'
import * as engine from './engine'
import { loadStore, saveStore } from './store'
import { startUpdates, updates, updateState } from './update'
import { DEFAULT_SETTINGS, type FileInfo, type JobRequest, type JobResult, type Settings, type UpdateState } from '../shared/types'
import type { TwitchItem } from '../shared/twitch'
import { IMAGE_EXTS, VIDEO_EXTS, kindOf } from '../shared/formats'
import { setLang, t } from '../shared/i18n'
import { theme } from '../shared/themes'

const TMP = path.join(os.tmpdir(), 'novi', String(process.pid))
process.env.NOVI_TMP = TMP // the processing engine inherits this
const WHEEL = { w: 640, h: 712, cy: 320 } // cy: distance from the window top to the middle of the wheel

protocol.registerSchemesAsPrivileged([{ scheme: 'novi', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }])
// Chromium follows every window and pointer movement on the PC to learn which windows are covered. That woke NOVI up to hundreds of times a second.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
// A Store app already has its own. A copy run from the code gets another one: Electron puts a shortcut with it in the Start menu, and Windows would show Electron's logo for the real NOVI.
if (!process.windowsStore) app.setAppUserModelId(app.isPackaged ? 'app.novi.desktop' : 'app.novi.desktop.test')
if (!app.requestSingleInstanceLock()) app.exit(0)

let wheel: BrowserWindow | null = null
let editor: BrowserWindow | null = null
let settingsWin: BrowserWindow | null = null
let twitchWin: BrowserWindow | null = null
let target: BrowserWindow | null = null
let badge: BrowserWindow | null = null
let tray: Tray | null = null
let helper: ChildProcess | null = null
let quitting = false

// ---------------------------------------------------------------- settings

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json')
let settings: Settings = DEFAULT_SETTINGS
const loadSettings = () => { settings = { ...DEFAULT_SETTINGS, ...loadStore(settingsFile()) }; setLang(settings.language) }
let shortcutError = ''

function saveSettings(patch: Partial<Settings>) {
  settings = { ...settings, ...patch }
  saveStore(settingsFile(), settings)
  if ('language' in patch) { setLang(settings.language); trayMenu() }
  if ('shortcut' in patch || 'shortcutOn' in patch) bindShortcut()
  if ('dropTarget' in patch) syncTarget()
  if ('launchAtLogin' in patch && process.windowsStore) void storeStartup(settings.launchAtLogin ? 'on' : 'off')
  else if ('launchAtLogin' in patch && app.isPackaged) app.setLoginItemSettings({ openAtLogin: settings.launchAtLogin, args: ['--hidden'] })
  if (['hold', 'holdAlt', 'holdDelay', 'badge'].some((k) => k in patch)) { configureHelper(); trayMenu() }
  if ('badge' in patch || 'badgePos' in patch) { dismissed.clear(); syncBadge() }
  if ('theme' in patch) for (const w of [editor, settingsWin, twitchWin]) { w?.setBackgroundColor(theme(settings.theme).bg); w?.setTitleBarOverlay(bar()) }
  if ('wheelScale' in patch && wheel) resizeWheel()
  sendSettings()
}
const bar = () => ({ color: '#00000000', symbolColor: theme(settings.theme).soft, height: 40 })
const sendSettings = () => { for (const w of [wheel, editor, settingsWin, twitchWin, badge, target]) w?.webContents.send('settings', settingsView()) }

// In the Store version Windows keeps the startup switch, and the person can also turn it off in Windows Settings. Windows' answer is the one shown.
let startupBlocked = false
async function storeStartup(what: 'get' | 'on' | 'off') {
  const state = await new Promise<string>((res) => execFile(helperPath(), ['startup', what], { windowsHide: true, timeout: 8000 }, (_e, out) => res(String(out ?? '').trim())))
  startupBlocked = state.startsWith('DisabledBy') && what !== 'off'
  settings = { ...settings, launchAtLogin: state.startsWith('Enabled') }
  sendSettings()
}
const settingsView = () => ({ ...settings, shortcutError, startupBlocked, packaged: app.isPackaged, version: app.getVersion() })

function bindShortcut() {
  globalShortcut.unregisterAll()
  shortcutError = ''
  if (!settings.shortcutOn) return
  let ok = false
  try { ok = globalShortcut.register(settings.shortcut, onShortcut) } catch { /* not a valid accelerator */ }
  if (!ok) shortcutError = 'Another program already uses this shortcut. Choose a different one.'
}

// While the settings window waits for new keys, the old ones rest. Otherwise pressing them would open the wheel and never reach the window.
let listening = false, heldUntil = 0 // the new keys are still held down from choosing them: that must not open the wheel
function listenShortcut(on: boolean) {
  heldUntil = 0; if (on === listening) return
  listening = on; if (on) globalShortcut.unregisterAll(); else bindShortcut()
}
/** Uses the new keys at once. If Windows refuses them, the old ones come back. */
function pickShortcut(keys: string) {
  globalShortcut.unregisterAll(); listening = false
  let ok = false
  try { ok = globalShortcut.register(keys, onShortcut) } catch { /* not a valid accelerator */ }
  if (!ok) { bindShortcut(); return false }
  heldUntil = Date.now() + 2000; saveSettings({ shortcut: keys }); return true
}

async function onShortcut() {
  if (Date.now() < heldUntil) return
  const files = (await selection()).filter(kindOf)
  if (!files.length) await folderFound()
  if (!files.length && view?.path) { // the file open in the viewer in front
    files.push(view.path)
    if (view.covered) { tell('clear'); await new Promise((r) => setTimeout(r, 250)) }
  }
  if (files.length) openFiles(files, { at: 'cursor' })
  else showWheel('cursor')
}

// ---------------------------------------------------------------- helper process

let selWaiters: ((f: string[]) => void)[] = []
let dragFiles: string[] = []

const helperPath = () => path.join(__dirname, 'novi-helper.exe').replace(/app\.asar([\\/])/, 'app.asar.unpacked$1')

function startHelper() {
  const exe = helperPath()
  if (!existsSync(exe)) return
  const fake = !app.isPackaged && process.env.NOVI_HELPER // lets the tests play the part of the helper
  const p = spawn(fake ? 'node' : exe, fake ? [fake] : [String(process.pid)], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] })
  helper = p
  configureHelper()
  let buf = ''
  p.stdout!.setEncoding('utf8').on('data', (d: string) => {
    buf += d
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i); buf = buf.slice(i + 1)
      let m: any; try { m = JSON.parse(line) } catch { continue }
      if (m.sel) { selWaiters.forEach((f) => f(m.sel)); selWaiters = [] }
      else if (m.drag === true) onDragStart(m.files, m.held)
      else if (m.drag === false) onDragEnd()
      else if ('game' in m) rest(m.game)
      else if (m.hold) { pressed = true; void onHold(m.hold, m) }
      else if (m.scroll) { if (hold) wheel?.webContents.send('hold-scroll', m.scroll) }
      else if (m.release) { pressed = false; if (hold) { followPointer(); stopHold(); wheel?.webContents.send('hold-release', m.dragged) } }
      else if (m.cancel) { pressed = false; if (hold) { stopHold(); wheel?.webContents.send('hold-cancel') } }
      else if ('view' in m) onView(m.view)
      else if (m.viewer) { if (settings.badge && !badge && !quitting) createBadge() }
    }
  })
  p.stdin!.on('error', () => {})
  p.on('error', () => { helper = null })
  p.on('exit', () => { helper = null; onView(null); pressed = false; rest(false); syncBadge(); if (hold) { stopHold(); wheel?.hide() } if (!quitting) setTimeout(startHelper, 5000) })
}

const tell = (line: string) => { if (helper?.stdin?.writable) helper.stdin.write(line + '\n') }
const configureHelper = () => tell('cfg ' + JSON.stringify({ hold: settings.hold, alt: settings.holdAlt, delay: settings.holdDelay, badge: settings.badge }))

const selection = () => new Promise<string[]>((res) => {
  if (!helper) return res([])
  const t = setTimeout(() => res([]), 1500)
  selWaiters.push((f) => { clearTimeout(t); res(f) })
  helper.stdin!.write('sel\n')
})

function onDragStart(files: string[], held: boolean) {
  if (held || hold) return // the wheel is already open around the file
  dragFiles = files.filter(kindOf)
  if (!dragFiles.length || settings.dropTarget === 'off') return
  dragFiles.slice(0, 3).forEach((f) => probe(f).catch(() => {})) // so the preview is ready when the wheel opens
  clearTimeout(targetGone)
  if (!target) createTarget()
  if (settings.dropTarget === 'drag') { placeTarget(); target?.showInactive(); target?.setAlwaysOnTop(true, 'screen-saver') }
  target?.webContents.send('dragging', true)
}
function onDragEnd() {
  // The drop event reaches the wheel through the window system, slightly after the button is released.
  setTimeout(() => {
    dragFiles = []
    target?.webContents.send('dragging', false)
    if (settings.dropTarget === 'drag') { target?.hide(); clearTimeout(targetGone); targetGone = setTimeout(syncTarget, 60_000) }
    wheel?.webContents.send('drag-end')
  }, 250)
}

// ---------------------------------------------------------------- rest

/** While another program fills a screen, such as a game, nothing of NOVI lies over it and the hidden windows give their memory back.
    The shortcut and holding a file on a second screen still work: the wheel is then made anew. */
let resting = false, letGo: NodeJS.Timeout
function rest(on: boolean) {
  if (on === resting || quitting) return
  resting = on
  clearTimeout(letGo)
  syncTarget()
  for (const w of [editor, settingsWin, twitchWin]) w?.webContents.send('rest', on) // left open behind the game
  if (!on) { if (!wheel) createWheel(); return }
  engine.release()
  letGo = setTimeout(() => {
    engine.release()
    if (wheel && !wheel.isVisible() && !hold && !job && !editor) wheel.destroy()
    if (badge && !badge.isVisible()) badge.destroy()
  }, restAfter)
}
const restAfter = !app.isPackaged && process.env.NOVI_HELPER ? 300 : 20_000 // a short look at a full-screen video is not worth it

// ---------------------------------------------------------------- windows

const web = { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, spellcheck: false }

function harden(w: BrowserWindow) {
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (e) => e.preventDefault())
}

function createWheel() {
  wheel = new BrowserWindow({
    width: WHEEL.w, height: WHEEL.h, show: false, frame: false, transparent: true, resizable: false, maximizable: false, fullscreenable: false,
    hasShadow: false, alwaysOnTop: true, backgroundColor: '#00000000', title: 'NOVI', icon: iconPath(), webPreferences: web,
  })
  harden(wheel)
  wheel.loadURL('novi://wheel/wheel.html') // its own origin: zoom is shared between pages of one origin, and only the wheel scales
  setFactor(wheelFactor())
  wheel.on('hide', syncBadge); wheel.on('show', syncBadge)
  wheel.on('closed', () => { wheel = null })
  wheel.on('close', (e) => { if (!quitting) { e.preventDefault(); dismissWheel() } })
}

function wheelFactor() {
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  return Math.min(settings.wheelScale, area.height / WHEEL.h, area.width / WHEEL.w)
}
let factor = 1
/** Under a small wheel the words keep a size you can read, so they get more room. */
const tall = (f: number) => Math.max(WHEEL.h, 604 + 84 / f)
/** Set while the size is being changed in front of the person. The window is then as large as it may get and stays still; only the picture in it grows. */
let roomy: { base: number; at: { x: number; y: number }; b: Electron.Rectangle } | null = null
const wheelAt = () => { if (roomy) return roomy.at; const b = wheel!.getBounds(); return { x: b.x + b.width / 2, y: b.y + WHEEL.cy * factor } }
function setFactor(f: number) { factor = f; roomy = null; wheel?.webContents.setZoomFactor(f); wheel?.webContents.send('scale', { f }) }

function resizeWheel() {
  if (!wheel) return
  const f = wheelFactor(), at = wheelAt()
  if (!inSight() || hold) { setFactor(f); placeWheel(at); return }
  const a = screen.getDisplayNearestPoint(at).workArea, clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v)), first = !roomy
  if (!roomy) {
    const most = Math.max(factor, Math.min(1.3, a.height / WHEEL.h, a.width / WHEEL.w)), width = Math.round(WHEEL.w * most), height = Math.round(Math.max(WHEEL.h * most, tall(factor) * factor))
    roomy = { base: factor, at, b: { width, height, x: Math.round(clamp(at.x - width / 2, a.x, a.x + a.width - width)), y: Math.round(clamp(at.y - WHEEL.cy * most, a.y, a.y + a.height - height)) } }
  }
  const { base, b } = roomy, to = { x: clamp(roomy.at.x, a.x + 320 * f, a.x + a.width - 320 * f), y: clamp(roomy.at.y, a.y + WHEEL.cy * f, a.y + a.height - (tall(f) - WHEEL.cy) * f) }
  const inside = (p: { x: number; y: number }) => ({ x: (p.x - b.x) / base, y: (p.y - b.y) / base })
  wheel.webContents.send('scale', { f, k: f / base, ...inside(to), from: first ? inside(at) : undefined })
  if (first) wheel.setBounds(b)
}
/** Before the window itself moves it goes back to fitting around the wheel. */
function settleWheel() { if (roomy) { const at = roomy.at; setFactor(wheelFactor()); placeWheel(at) } }

function placeWheel(at?: { x: number; y: number }) {
  if (!wheel) return
  const c = at ?? wheelAt()
  const area = screen.getDisplayNearestPoint(c).workArea
  const width = Math.round(WHEEL.w * factor), height = Math.round(tall(factor) * factor)
  const clamp = (v: number, lo: number, hi: number) => Math.round(Math.max(lo, Math.min(hi, v)))
  wheel.setBounds({ width, height, x: clamp(c.x - width / 2, area.x, area.x + area.width - width), y: clamp(c.y - WHEEL.cy * factor, area.y, area.y + area.height - height) })
}

const wheelReady = () => new Promise<void>((r) => { if (!wheel!.webContents.isLoading()) r(); else wheel!.webContents.once('did-finish-load', () => r()) })

async function showWheel(at?: 'cursor' | 'center', focus = true) {
  if (!wheel) createWheel()
  await wheelReady()
  clearTimeout(fading)
  const here = inSight(), was = wheelAt()
  leaving = false
  const fresh = !here || !!roomy || factor !== wheelFactor()
  if (fresh) setFactor(wheelFactor())
  if (at === 'cursor') placeWheel(screen.getCursorScreenPoint())
  else if (at === 'center' || !here) {
    const a = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
    placeWheel({ x: a.x + a.width / 2, y: a.y + a.height / 2 })
  } else if (fresh) placeWheel(was)
  wheel!.setIgnoreMouseEvents(false)
  wheel!.setSkipTaskbar(false)
  wheel!.webContents.send('shown', !here || !!at)
  if (focus) { wheel!.show(); wheel!.focus() } else wheel!.showInactive()
  wheel!.setAlwaysOnTop(true, 'pop-up-menu')
}

/** The picture fades first and the window goes after it, so nothing vanishes in one step and nothing old flashes up next time. */
let leaving = false
const inSight = () => !!wheel?.isVisible() && !leaving
function hideWheel() {
  if (!wheel || !inSight()) return
  leaving = true
  wheel.setIgnoreMouseEvents(true) // what lies behind can be used at once
  wheel.webContents.send('leave')
  clearTimeout(fading); fading = setTimeout(() => { leaving = false; wheel?.hide() }, 170)
}

function dismissWheel() {
  if (!job && !settings.background && !editor?.isVisible() && !settingsWin && !twitchWin) return quit()
  hideWheel()
}

// ---------------------------------------------------------------- press and hold

/** While the button is held Explorer keeps the mouse, so the wheel is told where the pointer is. */
let hold: { timer: NodeJS.Timeout; last: string } | null = null
let pressed = false // the helper saw a file being held and has not seen it let go
let fading: NodeJS.Timeout
/** The wheel wraps the file, so it is smaller than when opened on its own, but a small one does not shrink further. */
const holdSize = (s: number) => Math.max(Math.min(s, 0.4), s * 0.72)

function followPointer() {
  if (!hold || !wheel) return
  const c = screen.getCursorScreenPoint(), b = wheel.getBounds(), key = `${c.x},${c.y}`
  if (key === hold.last) return
  hold.last = key
  wheel.webContents.send('hold-move', { x: (c.x - b.x) / factor, y: (c.y - b.y) / factor })
}
function stopHold() { if (hold) clearInterval(hold.timer); hold = null }

async function onHold(paths: string[], at: { x: number; y: number }) {
  const files = paths.filter(kindOf)
  if (!files.length || job) return tell('end')
  if (!wheel) createWheel()
  if (wheel!.webContents.isLoading()) { await wheelReady(); if (!pressed || job) return } // just after a rest
  if (!wheel) return tell('end')
  stopHold(); clearTimeout(fading); leaving = false
  if (settings.dropTarget === 'drag') target?.hide()
  const c = screen.screenToDipPoint(at), area = screen.getDisplayNearestPoint(c).workArea
  setFactor(Math.min(holdSize(settings.wheelScale), area.height / 560, area.width / 560))
  const r = 274 * factor, clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v)) // only the disc has to fit on the screen
  const x = clamp(c.x, area.x + r, area.x + area.width - r), y = clamp(c.y, area.y + r, area.y + area.height - r)
  const bounds = { x: Math.round(x - (WHEEL.w / 2) * factor), y: Math.round(y - WHEEL.cy * factor), width: Math.round(WHEEL.w * factor), height: Math.round(tall(factor) * factor) }
  wheel.setBounds(bounds)
  // Details arrive a moment later; the wheel does not wait for them.
  const quick: FileInfo[] = files.map((p) => ({ id: p, path: p, name: path.basename(p), kind: kindOf(p)!, format: path.extname(p).slice(1).toLowerCase().replace('jpg', 'jpeg'), size: 0, width: 0, height: 0, acodec: '?' }))
  wheel.setIgnoreMouseEvents(false)
  wheel.setSkipTaskbar(true) // a taskbar button coming and going would shift the others
  wheel.webContents.send('shown', true)
  wheel.webContents.send('hold', { files: quick, first: settings.holdFirst })
  wheel.showInactive()
  wheel.setAlwaysOnTop(true, 'screen-saver')
  if (wheel.getBounds().width !== bounds.width) wheel.setBounds(bounds) // moving to a display with another scale can resize the window
  hold = { last: '', timer: setInterval(followPointer, 12) }
  const seq = ++openSeq
  const update = () => { if (seq === openSeq) wheel?.webContents.send('hold-info', quick) }
  nativeImage.createThumbnailFromPath(files[0], { width: 256, height: 256 }).then((t) => { if (!quick[0].thumb) { quick[0] = { ...quick[0], thumb: t.toDataURL() }; update() } }, () => {})
  files.slice(0, 40).forEach((p, i) => probe(p).then((f) => { quick[i] = f; if (i < 3 || i === files.length - 1) update() }, () => {}))
}

// ---------------------------------------------------------------- logo beside open pictures and videos

interface View { id: number; kind: 'image' | 'video'; app: string; name: string; path: string | null; looking?: boolean; covered?: boolean; l: number; t: number; r: number; b: number }
let view: View | null = null
const dismissed = new Set<string>()
const viewKey = (v: View) => settings.badgeAgain === 'restart' ? 'all' : settings.badgeAgain === 'window' ? `w${v.id}` : `${v.id}|${v.path ?? v.name}`
/** The logo appears as soon as the name is known; the folder may follow a moment later. */
let finders: (() => void)[] = []
function onView(v: View | null) {
  if (v && view && v.id === view.id && !view.path && v.path && (view.looking || v.name.startsWith(view.name)) && dismissed.has(viewKey(view))) dismissed.add(viewKey(v)) // still the file whose logo was hidden
  view = v; syncBadge()
  if (!v?.looking) { finders.forEach((f) => f()); finders = [] }
}
const folderFound = () => new Promise<void>((res) => { if (!view?.looking) return res(); finders.push(res); setTimeout(res, 1500) })
const BADGE = 58
// Room taken by each program's own title bar and controls, so the logo never sits on a button.
const INSETS: Record<string, [top: number, bottom: number]> = { photos: [92, 62], 'microsoft.media.player': [56, 132], 'video.ui': [56, 132], vlc: [64, 96], wmplayer: [72, 88] }

function createBadge() {
  badge = new BrowserWindow({
    width: BADGE, height: BADGE, show: false, frame: false, transparent: true, resizable: false, skipTaskbar: true, focusable: false, hasShadow: false,
    alwaysOnTop: true, backgroundColor: '#00000000', title: 'NOVI logo', webPreferences: web,
  })
  harden(badge)
  badge.on('closed', () => { badge = null })
  badge.loadURL('novi://app/badge.html')
  badge.webContents.once('did-finish-load', () => { if (view) badge?.webContents.send('about', view) }) // the first file arrives before the page can listen
}
/** The part of the viewer window the logo may use. */
function badgeArea() {
  const r = screen.screenToDipRect(null as any, { x: view!.l, y: view!.t, width: view!.r - view!.l, height: view!.b - view!.t })
  const [top, bottom] = INSETS[view!.app.toLowerCase()] ?? [64, 64]
  return { x: r.x + 14, y: r.y + top, width: r.width - 28 - BADGE, height: r.height - top - bottom - BADGE }
}
function syncBadge() {
  if (quitting) return // the windows are closing one after another
  const busy = wheel?.isVisible() || editor?.isVisible() || settingsWin?.isVisible() || twitchWin?.isVisible()
  const a = settings.badge && view && !view.covered && !busy && !dismissed.has(viewKey(view)) ? badgeArea() : null
  if (!a || a.width < 160 || a.height < 90) { badge?.hide(); return }
  if (!badge) createBadge()
  badge!.setBounds({ x: Math.round(a.x + settings.badgePos.x * a.width), y: Math.round(a.y + settings.badgePos.y * a.height), width: BADGE, height: BADGE })
  badge!.webContents.send('about', view)
  if (badge!.isVisible()) return // only the name or place changed
  badge!.showInactive()
  badge!.setAlwaysOnTop(true, 'screen-saver') // set after showing: Windows drops the flag from a window that cannot take focus
}
let clicked = false // a double click while the folder is still being looked up opens the wheel once
async function onBadge() {
  if (clicked) return
  clicked = true; await folderFound(); clicked = false
  const v = view
  if (!v) return
  if (v.path) return openFiles([v.path], { at: 'cursor' })
  await showWheel('cursor')
  wheel!.webContents.send('ask', `Windows does not say which folder ${v.name} is in. Drop the file here or choose OPEN FILES.`)
}

function createTarget() {
  target = new BrowserWindow({
    width: 92, height: 92, show: false, frame: false, transparent: true, resizable: false, skipTaskbar: true, focusable: false, hasShadow: false,
    alwaysOnTop: true, backgroundColor: '#00000000', title: 'NOVI drop target', webPreferences: web,
  })
  harden(target)
  target.on('closed', () => { target = null })
  target.loadURL('novi://app/target.html')
  target.webContents.once('did-finish-load', () => { if (dragFiles.length) target?.webContents.send('dragging', true) })
  target.setAlwaysOnTop(true, 'screen-saver')
}
let targetGone: NodeJS.Timeout
function placeTarget() {
  if (!target) return
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const p = settings.targetPos ?? { x: 1, y: 0.5 } // kept as a fraction, so it fits whichever display the drag is on
  target.setBounds({ x: Math.round(area.x + 12 + p.x * (area.width - 116)), y: Math.round(area.y + 12 + p.y * (area.height - 116)), width: 92, height: 92 })
}
function syncTarget() {
  clearTimeout(targetGone)
  if (settings.dropTarget !== 'always' || resting) { if (!dragFiles.length) { target?.destroy(); target = null } return } // made when a drag starts
  if (!target) createTarget()
  placeTarget(); target!.showInactive()
}

let unsaved = false // the editor holds work that would be lost
let asking: Promise<boolean> | null = null
/** Asks before unsaved work in the editor is thrown away. Yes at once when there is none. */
function mayLeave(): Promise<boolean> {
  if (asking) return asking
  if (!editor || !unsaved || job?.fromEditor) return Promise.resolve(true)
  front(editor)
  return asking = dialog.showMessageBox(editor, {
    type: 'warning', title: 'NOVI', message: t('Leave without saving?'), detail: t('What you changed in the editor will be lost.'),
    buttons: [t('Keep editing'), t('Leave without saving')], defaultId: 0, cancelId: 0, noLink: true,
  }).then((r) => { if (r.response === 1) unsaved = false; return r.response === 1 }).finally(() => { asking = null })
}

let editorInit: { tool: string; files: FileInfo[]; preset?: any; held?: boolean } | null = null
async function openEditor(tool: string, files: FileInfo[], preset?: any, held?: boolean) {
  if (editor && unsaved) { hideWheel(); if (!(await mayLeave())) return }
  if (files.some((f) => !f.width)) files = await Promise.all(files.map((f) => probe(f.path))) // picked during a hold, before the details were in
  editorInit = { tool, files, preset, held }
  hideWheel()
  unsaved = false
  if (editor) { editor.webContents.reload(); front(editor); return }
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea
  const width = Math.min(1180, area.width - 40), height = Math.min(850, area.height - 40)
  editor = new BrowserWindow({
    width, height, x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2), minWidth: 720, minHeight: 480, show: false,
    backgroundColor: theme(settings.theme).bg, title: 'NOVI', icon: iconPath(), titleBarStyle: 'hidden', titleBarOverlay: bar(), webPreferences: web,
  })
  harden(editor)
  editor.loadURL('novi://app/editor.html')
  editor.once('ready-to-show', () => { if (editor) front(editor); syncBadge() })
  editor.on('close', (e) => { if (quitting || !unsaved || job?.fromEditor) return; e.preventDefault(); void mayLeave().then((yes) => { if (yes) editor?.destroy() }) })
  editor.on('closed', () => {
    editor = null; unsaved = false; editorInit = null; syncBadge()
    if (!job && !quitting && !settings.background && !wheel?.isVisible() && !twitchWin) quit()
  })
}

/** Windows may refuse focus to a program that was not in front, so at least make sure the window is on top. */
function front(w: BrowserWindow) { w.setAlwaysOnTop(true); w.show(); w.focus(); w.setAlwaysOnTop(false); w.moveTop() }

function openSettings(room?: string) {
  if (process.windowsStore) void storeStartup('get')
  if (settingsWin) { settingsWin.show(); settingsWin.focus(); if (room) settingsWin.webContents.send('room', room); return }
  settingsWin = new BrowserWindow({
    width: 940, height: 700, minWidth: 420, minHeight: 420, show: false, maximizable: false, backgroundColor: theme(settings.theme).bg, title: t('NOVI settings'), icon: iconPath(),
    titleBarStyle: 'hidden', titleBarOverlay: bar(), webPreferences: web,
  })
  harden(settingsWin)
  settingsWin.loadURL('novi://app/settings.html' + (room ? '#' + room : ''))
  settingsWin.once('ready-to-show', () => settingsWin?.show())
  settingsWin.on('closed', () => { settingsWin = null; listenShortcut(false); syncBadge() })
}

// ---------------------------------------------------------------- Twitch emotes and badges

type Given = { files: FileInfo[]; errors: { name: string; message: string }[] }
let twitchFiles: Given = { files: [], errors: [] }
async function pictures(paths: string[]): Promise<Given> {
  const r: Given = { files: [], errors: [] }
  for (const p of [...new Set(paths)]) {
    try { if (kindOf(p) === 'video') throw new Error('This is a video. Turn it into a GIF first with GIF on the wheel.'); r.files.push(await probe(p)) } catch (e: any) { r.errors.push({ name: path.basename(p), message: e.message }) }
  }
  return r
}
async function openTwitch(paths: string[]) {
  const given = await pictures(paths)
  hideWheel()
  if (twitchWin) { twitchWin.webContents.send('twitch-files', given); front(twitchWin); return }
  twitchFiles = given
  const area = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea, width = Math.min(980, area.width - 40), height = Math.min(700, area.height - 40)
  const w = twitchWin = new BrowserWindow({
    width, height, x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2), minWidth: 640, minHeight: 480, show: false,
    backgroundColor: theme(settings.theme).bg, title: 'NOVI, Studio', icon: iconPath(), titleBarStyle: 'hidden', titleBarOverlay: bar(), webPreferences: web,
  })
  harden(w)
  w.loadURL('novi://app/twitch.html')
  w.once('ready-to-show', () => { if (twitchWin) front(twitchWin); syncBadge() })
  w.on('closed', () => {
    twitchWin = null; stopTwitch(); syncBadge()
    if (!job && !quitting && !settings.background && !wheel?.isVisible() && !editor && !settingsWin) quit()
  })
}
const stopTwitch = () => { for (const [k, id] of slots) if (k.startsWith('twitch')) engine.cancel(id) }
async function saveTwitch(items: TwitchItem[], how: 'zip' | 'dir') {
  const home = settings.destDir || app.getPath('downloads')
  let to: { zip?: string; dir?: string }
  if (how === 'zip') { const r = await dialog.showSaveDialog(twitchWin!, { title: t('Download ZIP'), defaultPath: path.join(home, 'NOVI Studio.zip'), filters: [{ name: 'ZIP', extensions: ['zip'] }] }); if (r.canceled || !r.filePath) return null; to = { zip: r.filePath } }
  else { const r = await dialog.showOpenDialog(twitchWin!, { title: t('Save as a folder'), defaultPath: home, properties: ['openDirectory', 'createDirectory'] }); if (!r.filePaths[0]) return null; to = { dir: r.filePaths[0] } }
  return engine.call<string>('twitchSave', { items, to }).result
}

const iconPath = () => path.join(__dirname, 'icon.ico')

function createTray() {
  tray = new Tray(nativeImage.createFromPath(iconPath()))
  trayMenu()
  tray.on('click', () => openSettings())
}
function trayMenu() {
  tray?.setToolTip(t('NOVI: click for settings'))
  const u = updateState(), fresh = u?.version && u.status !== 'installing'
  tray?.setContextMenu(Menu.buildFromTemplate([
    ...(fresh ? [{ label: t(`Update to NOVI ${u.version}`), click: () => openSettings('update') }, { type: 'separator' as const }] : []),
    { label: t('Settings'), click: () => openSettings() },
    { type: 'separator' },
    { label: t('Open NOVI'), click: () => showWheel('center') },
    { label: t('Open files…'), click: async () => { const f = await pickFiles(); if (f.length) openFiles(f, { at: 'center' }) } },
    { type: 'separator' },
    { label: t('Press and hold on files'), type: 'checkbox', checked: settings.hold, click: (i) => saveSettings({ hold: i.checked }) },
    { label: t('Logo beside open files'), type: 'checkbox', checked: settings.badge, click: (i) => saveSettings({ badge: i.checked }) },
    { type: 'separator' },
    { label: t('Quit NOVI'), click: quit },
  ]))
}

async function quit() { if (!(await mayLeave())) return; quitting = true; app.quit() }

// ---------------------------------------------------------------- files

const known = new Map<string, Promise<FileInfo>>()
const allowed = new Map<string, string>() // media token to path
const tokens = new Map<string, string>()

/** Only files opened in the app, and previews it made, can be loaded by its windows. */
function mediaUrl(p: string) {
  let t = tokens.get(p)
  if (!t) { t = randomUUID(); tokens.set(p, t); allowed.set(t, p) }
  return `novi://app/media/${t}`
}

async function probe(p: string): Promise<FileInfo> {
  const st = await fs.stat(p).catch(() => null)
  const key = `${p}|${st?.mtimeMs}|${st?.size}`
  let r = known.get(key)
  if (!r) {
    r = engine.call<FileInfo>('probe', { path: p }).result
    known.set(key, r)
    r.catch(() => known.delete(key))
    if (known.size > 200) known.delete(known.keys().next().value!)
  }
  return r
}

let openSeq = 0
async function openFiles(paths: string[], o: { at?: 'cursor' | 'center'; focus?: boolean; drag?: boolean } = {}) {
  await showWheel(o.at, o.focus ?? true)
  if (job) return wheel!.webContents.send('busy')
  const id = ++openSeq
  const list = [...new Set(paths)]
  wheel!.webContents.send('files', { loading: list.map((p) => path.basename(p)), files: [], errors: [], drag: !!o.drag })
  const files: (FileInfo | null)[] = [], errors: { name: string; message: string }[] = []
  let next = 0
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let i = next++; i < list.length; i = next++) {
      try { files[i] = await probe(list[i]) } catch (e: any) { files[i] = null; errors.push({ name: path.basename(list[i]), message: e.message }) }
    }
  }))
  if (id !== openSeq) return // something newer was opened meanwhile
  wheel?.webContents.send('files', { loading: [], files: files.filter(Boolean), errors, drag: !!o.drag })
}

async function pickFiles(parent?: BrowserWindow) {
  const opts = {
    title: t('Open images or videos'), properties: ['openFile', 'multiSelections'] as any,
    filters: [{ name: t('Images and videos'), extensions: [...IMAGE_EXTS, ...VIDEO_EXTS] }, { name: t('Images'), extensions: IMAGE_EXTS }, { name: t('Videos'), extensions: VIDEO_EXTS }],
  }
  const r = parent ? await dialog.showOpenDialog(parent, opts) : await dialog.showOpenDialog(opts)
  return r.canceled ? [] : r.filePaths
}

// ---------------------------------------------------------------- jobs

let job: { id: number; fromEditor: boolean } | null = null
const made = new Set<string>() // results from this run; the only files Undo may remove

async function runJob(req: JobRequest, fromEditor: boolean) {
  if (job) throw new Error('Another file is still being processed.')
  if (fromEditor) { editor?.hide(); await showWheel('center') }
  const send = (ch: string, v: any) => wheel?.webContents.send(ch, v)
  const dest = req.dest.file || req.dest.dir ? req.dest : { dir: settings.destDir || undefined }
  const c = engine.call<JobResult>('job', { ...req, dest }, (f) => { send('job', { state: 'running', progress: f }); wheel?.setProgressBar(f) })
  job = { id: c.id, fromEditor }
  send('job', { state: 'running', progress: 0, op: req.op, count: req.files.length, names: req.files.map((f) => path.basename(f)) })
  try {
    const r = await c.result
    job = null
    r.outputs.forEach((o) => made.add(o.path))
    const outputs = await Promise.all(r.outputs.map(async (o) => ({ ...o, info: await probe(o.path).catch(() => null) })))
    if (fromEditor && !r.outputs.length) { back(r.errors[0]?.message ?? 'Nothing was saved.'); return }
    send('job', { state: 'done', op: req.op, ...r, outputs })
    if (fromEditor) editor?.destroy()
    if (!inSight()) notify(r)
  } catch (e: any) {
    job = null
    const cancelled = e instanceof engine.CancelledError
    if (fromEditor) back(cancelled ? '' : e.message)
    else send('job', { state: cancelled ? 'cancelled' : 'failed', message: e.message })
  } finally { wheel?.setProgressBar(-1) }

  function back(message: string) { // return to the editor with every setting still in place
    send('job', { state: 'idle' })
    hideWheel()
    if (editor) { editor.show(); editor.webContents.send('job-failed', message) }
    else if (message) { showWheel('center'); send('job', { state: 'failed', message }) }
  }
}

function notify(r: JobResult) {
  if (!Notification.isSupported()) return
  const n = new Notification({ title: t(r.outputs.length ? 'Finished' : 'Could not finish'), body: r.outputs.length === 1 ? path.basename(r.outputs[0].path) : r.outputs.length ? t(`${r.outputs.length} files saved`) : t(r.errors[0]?.message ?? ''), icon: iconPath() })
  n.on('click', () => showWheel('center'))
  n.show()
}

// ---------------------------------------------------------------- ipc

const slots = new Map<string, number>()
function wire() {
  const h = (name: string, fn: (e: Electron.IpcMainInvokeEvent, ...a: any[]) => any) => ipcMain.handle(name, fn)
  const from = (e: Electron.IpcMainInvokeEvent) => BrowserWindow.fromWebContents(e.sender) ?? undefined

  h('open-files', (_e, paths: string[], drag?: boolean) => { openFiles(paths, { focus: true, drag }) })
  h('pick-files', async (e) => { const f = await pickFiles(from(e)); if (f.length) openFiles(f) })
  h('use-selection', async () => { // the wheel itself is in front now, so step aside to reach Explorer
    hideWheel(); await new Promise((r) => setTimeout(r, 340))
    const f = (await selection()).filter(kindOf)
    if (f.length) openFiles(f); else { await showWheel(); wheel?.webContents.send('toast', 'Nothing is selected in File Explorer. Select images or videos there first.') }
  })
  h('open-tool', async (_e, tool, files, preset, held) => { try { await openEditor(tool, files, preset, held) } catch (e) { await showWheel('cursor'); throw e } })
  h('open-settings', () => openSettings())
  h('open-twitch', (_e, paths: string[]) => openTwitch(paths))
  h('twitch-init', () => { const g = twitchFiles; twitchFiles = { files: [], errors: [] }; return { ...g, settings: settingsView() } })
  h('twitch-add', (_e, paths: string[]) => pictures(paths))
  h('twitch-pick', async (e) => { const r = await dialog.showOpenDialog(from(e)!, { title: t('Add pictures or GIFs'), properties: ['openFile', 'multiSelections'], filters: [{ name: t('Images'), extensions: IMAGE_EXTS }] }); return r.canceled ? null : pictures(r.filePaths) })
  h('twitch-save', (_e, items: TwitchItem[], how) => saveTwitch(items, how))
  h('twitch-stop', () => stopTwitch())
  h('editor-init', () => editorInit && { ...editorInit, settings: settingsView() })
  h('editor-close', async () => { if (!(await mayLeave())) return; const back = editorInit && !editorInit.held; editor?.destroy(); if (back) showWheel('center') })
  h('settings-get', settingsView)
  h('updates', (_e, what) => updates(what))
  h('get-novi', () => shell.openExternal('https://novihere.com/'))
  h('settings-set', (_e, patch) => saveSettings(patch))
  h('shortcut-listen', (_e, on) => listenShortcut(on === true)); h('shortcut-pick', (_e, keys) => pickShortcut(String(keys)))
  h('run', (e, req: JobRequest) => runJob(req, !!editor && e.sender === editor.webContents))
  h('cancel-job', () => { if (job) engine.cancel(job.id) })
  h('hide-wheel', dismissWheel)
  h('undo', async (_e, paths: string[]) => { for (const p of paths) if (made.has(p)) { await shell.trashItem(path.normalize(p)); made.delete(p) } })
  h('open-path', async (_e, p: string) => { const m = await shell.openPath(p); if (m) throw new Error('Windows has no app set to open this kind of file.') })
  h('reveal', (_e, p: string) => shell.showItemInFolder(path.normalize(p)))
  h('media-url', (_e, p: string) => mediaUrl(p))
  h('pick-folder', async (e) => { const r = await dialog.showOpenDialog(from(e)!, { title: t('Save results in'), properties: ['openDirectory', 'createDirectory'] }); return r.filePaths[0] ?? null })
  h('pick-image', async (e) => { const r = await dialog.showOpenDialog(from(e)!, { title: t('Choose a background'), properties: ['openFile'], filters: [{ name: t('Images'), extensions: IMAGE_EXTS }] }); return r.filePaths[0] ?? null })
  h('save-as', async (e, defaultPath: string) => { const r = await dialog.showSaveDialog(from(e)!, { title: t('Save as'), defaultPath, filters: [{ name: path.extname(defaultPath).slice(1).toUpperCase(), extensions: [path.extname(defaultPath).slice(1)] }] }); return r.canceled ? null : r.filePath })

  // Previews and inspection. A newer call with the same slot cancels the one before it.
  h('engine', async (e, name: string, args: any, slot?: string) => {
    if (!['meta', 'previewImage', 'previewBg', 'estimateImage', 'estimateVideo', 'previewGif', 'filmstrip', 'proxy', 'twitch'].includes(name)) throw new Error('Unknown call')
    if (slot && slots.has(slot)) engine.cancel(slots.get(slot)!)
    const c = engine.call(name, args, (f) => { if (!e.sender.isDestroyed()) e.sender.send('engine-progress', slot, f) })
    if (slot) slots.set(slot, c.id)
    try {
      const v = await c.result
      if (name === 'previewImage' || name === 'previewBg' || name === 'proxy') return { url: mediaUrl(v) }
      if (name === 'twitch') return { ...v, files: v.files.map((f: any) => ({ ...f, url: mediaUrl(f.path) })) }
      if (v?.preview) return { ...v, preview: mediaUrl(v.preview) }
      return v
    } catch (err) { if (err instanceof engine.CancelledError) return null; throw err }
    finally { if (slot && slots.get(slot) === c.id) slots.delete(slot) }
  })

  ipcMain.on('editor-unsaved', (e, on: boolean) => { if (editor && e.sender === editor.webContents) unsaved = on === true })
  ipcMain.on('ignore-mouse', (_e, on: boolean) => { if (!leaving) wheel?.setIgnoreMouseEvents(on, { forward: true }) })
  let grab: { x: number; y: number } | null = null
  ipcMain.on('move-start', (e) => { const w = BrowserWindow.fromWebContents(e.sender)!; if (w === wheel) settleWheel(); const c = screen.getCursorScreenPoint(), b = w.getBounds(); grab = { x: c.x - b.x, y: c.y - b.y } })
  ipcMain.on('move', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w || !grab) return
    const c = screen.getCursorScreenPoint(), b = w.getBounds()
    w.setBounds({ ...b, x: c.x - grab.x, y: c.y - grab.y })
  })
  ipcMain.on('move-end', (e) => {
    grab = null
    if (badge && view && e.sender === badge.webContents) {
      const b = badge.getBounds(), a = badgeArea(), f = (v: number) => Math.max(0, Math.min(1, v))
      return saveSettings({ badgePos: { x: f((b.x - a.x) / a.width), y: f((b.y - a.y) / a.height) } })
    }
    if (!target || e.sender !== target.webContents) return
    const b = target.getBounds(), a = screen.getDisplayMatching(b).workArea
    const f = (v: number) => Math.max(0, Math.min(1, v))
    saveSettings({ targetPos: { x: f((b.x - a.x - 12) / (a.width - 116)), y: f((b.y - a.y - 12) / (a.height - 116)) } })
  })
  ipcMain.on('target-enter', () => { if (settings.dropTarget === 'drag') target?.hide(); if (dragFiles.length) openFiles(dragFiles, { at: 'cursor', focus: false, drag: true }); else showWheel('cursor', false) })
  ipcMain.on('hold-out', () => { stopHold(); tell('end'); hideWheel() }) // dragged past the wheel: an ordinary drag from here on
  ipcMain.on('hold-done', () => { stopHold(); clearTimeout(fading); fading = setTimeout(() => wheel?.hide(), 320) }) // already invisible; kept until the drop has landed so it cannot fall through to a folder
  ipcMain.on('hold-work', () => { stopHold(); clearTimeout(fading); fading = setTimeout(() => wheel?.setIgnoreMouseEvents(true), 320) }) // working unseen; the desktop below is free again
  ipcMain.on('hold-keep', () => { stopHold(); clearTimeout(fading); leaving = false; wheel?.setIgnoreMouseEvents(false); placeWheel(); wheel?.setSkipTaskbar(false); wheel?.focus() })
  ipcMain.on('badge-click', onBadge)
  ipcMain.on('badge-close', () => { if (view) dismissed.add(viewKey(view)); syncBadge() })
  ipcMain.on('target-click', () => showWheel('center'))
  ipcMain.on('drag-out', (e, p: string) => {
    if (!existsSync(p)) return
    e.sender.startDrag({ file: p, icon: nativeImage.createFromPath(iconPath()).resize({ width: 48, height: 48 }) })
  })
}

function serve() {
  const ui = path.join(__dirname, 'ui')
  const mime: Record<string, string> = { html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/x-matroska', webp: 'image/webp', gif: 'image/gif', png: 'image/png' }
  protocol.handle('novi', async (req) => {
    const u = new URL(req.url)
    const isMedia = u.pathname.startsWith('/media/')
    const file = isMedia ? allowed.get(u.pathname.slice(7)) : path.join(ui, path.normalize(u.pathname))
    if (!file || (!isMedia && !file.startsWith(ui))) return new Response(null, { status: 404 })
    const type = mime[path.extname(file).slice(1).toLowerCase()] ?? 'application/octet-stream'
    if (!isMedia) return new Response(await fs.readFile(file), {
      headers: { 'content-type': type, 'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; media-src 'self'" },
    })
    const st = await fs.stat(file).catch(() => null)
    if (!st) return new Response(null, { status: 404 })
    const m = /bytes=(\d+)-(\d*)/.exec(req.headers.get('range') ?? '') // seeking in video depends on ranges
    const start = m ? +m[1] : 0, end = m && m[2] ? Math.min(+m[2], st.size - 1) : st.size - 1
    if (start >= st.size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${st.size}` } })
    return new Response(Readable.toWeb(createReadStream(file, { start, end })) as any, {
      status: m ? 206 : 200,
      headers: { 'content-type': type, 'accept-ranges': 'bytes', 'content-length': String(end - start + 1), ...(m ? { 'content-range': `bytes ${start}-${end}/${st.size}` } : {}) },
    })
  })
}
/** Keeps the settings window and the tray up to date, and announces each new version once. */
let trayVersion: string | undefined
function onUpdate(u: UpdateState) {
  settingsWin?.webContents.send('update', u)
  if (trayVersion !== u.version) { trayVersion = u.version; trayMenu() }
  if (u.status !== 'available' || !u.version || settings.updateTold === u.version) return
  saveSettings({ updateTold: u.version })
  if (!settingsWin?.isFocused()) say(t(`NOVI ${u.version} is here!`), t(u.installed ? 'Click me and I update myself.' : 'Click me to see it.'))
}
function say(title: string, body: string) {
  if (!Notification.isSupported()) return
  const n = new Notification({ title, body, icon: iconPath() })
  n.on('click', () => openSettings('update'))
  n.show()
}

// ---------------------------------------------------------------- lifecycle

const argFiles = (argv: string[], cwd = process.cwd()) => argv.slice(app.isPackaged ? 1 : 2).filter((a) => !a.startsWith('-')).map((a) => path.resolve(cwd, a)).filter((p) => existsSync(p) && kindOf(p))

let queued: string[] = [], queueTimer: NodeJS.Timeout
app.on('second-instance', (_e, argv, cwd) => {
  // Explorer starts one process per selected file; gather them into a single batch.
  queued.push(...argFiles(argv, cwd))
  clearTimeout(queueTimer)
  queueTimer = setTimeout(() => { const f = queued; queued = []; if (f.length) openFiles(f, { at: 'cursor' }); else showWheel('center') }, 250)
})

/** Previews left behind by a crash. */
function sweep() {
  const root = path.dirname(TMP)
  for (const d of existsSync(root) ? readdirSync(root) : []) {
    try { process.kill(+d, 0) } catch { try { rmSync(path.join(root, d), { recursive: true, force: true }) } catch { /* in use */ } }
  }
}

app.whenReady().then(async () => {
  sweep()
  loadSettings(); if (process.windowsStore) void storeStartup('get')
  session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false))
  serve(); wire(); createTray(); createWheel(); startHelper(); syncTarget(); bindShortcut()
  startUpdates({ changed: onUpdate, auto: () => settings.updates && !resting, busy: () => !!(job || editor || twitchWin) })
  const updated = process.argv.includes('--updated') // the updater opened NOVI again
  if (updated) say(t(`I’m NOVI ${app.getVersion()} now!`), t('All fresh, and your settings are right where you left them.'))
  const files = argFiles(process.argv)
  if (files.length) openFiles(files, { at: 'center' })
  else if (!updated && !process.argv.includes('--hidden')) showWheel('center')
})
app.on('window-all-closed', () => {}) // lives in the tray until Quit
app.on('before-quit', () => { quitting = true })
app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  engine.stop()
  helper?.stdin?.end()
  try { rmSync(TMP, { recursive: true, force: true }) } catch { /* a preview may still be open */ }
})
