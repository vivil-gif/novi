import { contextBridge, ipcRenderer, webUtils } from 'electron'

const invoke = (ch: string) => async (...a: any[]) => {
  try { return await ipcRenderer.invoke(ch, ...a) }
  catch (e: any) { throw new Error(String(e.message).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')) }
}
const api = {
  pathOf: (f: File) => webUtils.getPathForFile(f),
  on: (ch: string, fn: (...a: any[]) => void) => { const l = (_e: any, ...a: any[]) => fn(...a); ipcRenderer.on(ch, l); return () => { ipcRenderer.off(ch, l) } },
  send: (ch: string, ...a: any[]) => ipcRenderer.send(ch, ...a),
  openFiles: invoke('open-files'), pickFiles: invoke('pick-files'), useSelection: invoke('use-selection'), openTool: invoke('open-tool'), openSettings: invoke('open-settings'), openTwitch: invoke('open-twitch'), twitchInit: invoke('twitch-init'), twitchAdd: invoke('twitch-add'), twitchPick: invoke('twitch-pick'), twitchSave: invoke('twitch-save'), twitchStop: invoke('twitch-stop'),
  editorInit: invoke('editor-init'), editorClose: invoke('editor-close'), getSettings: invoke('settings-get'), setSettings: invoke('settings-set'), listenShortcut: invoke('shortcut-listen'), pickShortcut: invoke('shortcut-pick'),
  run: invoke('run'), cancelJob: invoke('cancel-job'), hideWheel: invoke('hide-wheel'), undo: invoke('undo'), openPath: invoke('open-path'), reveal: invoke('reveal'),
  mediaUrl: invoke('media-url'), pickFolder: invoke('pick-folder'), pickImage: invoke('pick-image'), saveAs: invoke('save-as'), updates: invoke('updates'), getNovi: invoke('get-novi'), engine: invoke('engine'),
}
export type Api = Record<Exclude<keyof typeof api, 'pathOf' | 'on' | 'send'>, (...a: any[]) => Promise<any>> & Pick<typeof api, 'pathOf' | 'on' | 'send'>
contextBridge.exposeInMainWorld('novi', api)
