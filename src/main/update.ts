import { app, net } from 'electron'
import { NsisUpdater } from 'electron-updater'
import { CancellationToken } from 'electron-updater/node_modules/builder-util-runtime' // the updater's own copy; it does not pass it on
import { existsSync } from 'node:fs'
import path from 'node:path'
import type { UpdateState } from '../shared/types'

/* New versions come from NOVI's GitHub releases. A release carries latest.yml, which names the newest installer and its SHA-512, and a
   block map, so only the parts that changed are downloaded. The installer runs only if its SHA-512 matches. */

const test = app.isPackaged ? undefined : process.env.NOVI_UPDATES // the tests point this at a release on this PC
const EVERY = 12 * 3600e3
/** Installed with the installer. A copy of the program folder has no uninstaller and cannot replace itself. */
const installed = !!test || existsSync(path.join(path.dirname(process.execPath), 'Uninstall NOVI.exe'))

let state: UpdateState = { status: 'idle', installed }
let updater: NsisUpdater | null = null, token: CancellationToken | null = null
let looked = 0
let hooks: { changed: (s: UpdateState) => void; auto: () => boolean; busy: () => boolean }

const set = (s: Partial<UpdateState>) => { state = { ...state, ...s }; hooks.changed(state) }
export const updateState = () => (updater ? state : null)

export function startUpdates(h: typeof hooks) {
  hooks = h
  if (process.windowsStore || !(app.isPackaged || test)) return
  updater = new NsisUpdater()
  if (test) { updater.forceDevUpdateConfig = true; updater.updateConfigPath = test; updater.autoInstallOnAppQuit = false }
  updater.logger = null
  updater.autoDownload = false
  updater.disableWebInstaller = true
  // The library would send a random number that stays the same for this PC with every check. NOVI does not track anyone, so it sends zeros.
  Object.defineProperty(updater, 'stagingUserIdPromise', { value: { value: Promise.resolve('00000000-0000-0000-0000-000000000000') } })
  updater.on('error', () => {}) // every call below handles its own
  updater.on('download-progress', (p) => { const n = Math.min(99, Math.floor(p.percent)); if (state.status === 'downloading' && n !== state.percent) set({ percent: n }) })
  if (test) return
  const tick = () => { if (hooks.auto() && Date.now() - looked > EVERY && net.isOnline()) void check(true) }
  setTimeout(tick, 20e3); setInterval(tick, 15 * 60e3)
}

/** A check the person did not ask for stays silent when it fails. */
async function check(quiet = false) {
  if (!updater || !['idle', 'latest', 'available', 'failed'].includes(state.status)) return
  const before = state
  if (!quiet) set({ status: 'checking' })
  try {
    const r = await updater.checkForUpdates()
    looked = Date.now()
    if (state.status !== 'checking' && state !== before) return // something else was pressed meanwhile
    set(r?.isUpdateAvailable ? { status: 'available', version: r.updateInfo.version } : { status: 'latest', version: undefined })
  } catch { if (quiet) looked = Date.now() - EVERY + 3600e3; else set({ status: 'failed', failed: 'check' }) }
}

async function get() {
  if (!updater || !installed || !state.version || !['available', 'failed'].includes(state.status)) return
  token = new CancellationToken()
  set({ status: 'downloading', percent: 0 })
  try {
    await updater.checkForUpdates() // the newest one, even if the notice is days old
      .then((r) => { if (r?.isUpdateAvailable) set({ version: r.updateInfo.version }) })
    await updater.downloadUpdate(token)
    set({ status: 'ready', busy: hooks.busy() })
    if (!test && !hooks.busy()) restart()
  } catch { set(token.cancelled ? { status: 'available' } : { status: 'failed', failed: 'download' }) }
}

/** Closes NOVI, installs without questions and opens it again. Without this, a finished download is installed when NOVI is quit. */
function restart() {
  if (state.status !== 'ready') return
  if (hooks.busy()) return set({ busy: true })
  set({ status: 'installing' })
  setTimeout(() => updater!.quitAndInstall(true, true), 600) // long enough to read the goodbye
}

export function updates(what?: 'check' | 'get' | 'cancel' | 'restart') {
  if (what === 'check') void check()
  if (what === 'get') void get()
  if (what === 'cancel') token?.cancel()
  if (what === 'restart') restart()
  return updateState()
}
