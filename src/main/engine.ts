import { app, utilityProcess, type UtilityProcess } from 'electron'
import os from 'node:os'
import path from 'node:path'

interface Pending { resolve: (v: any) => void; reject: (e: Error) => void; progress?: (f: number) => void }
export class CancelledError extends Error {}

let proc: UtilityProcess | null = null
let seq = 0
let idle: NodeJS.Timeout | undefined
const pending = new Map<number, Pending>()

function start() {
  const p = utilityProcess.fork(path.join(__dirname, 'engine.js'), [], { serviceName: 'NOVI processing', stdio: app.isPackaged ? 'ignore' : 'inherit' })
  // Games and everything else in front go first. The programs it starts, such as FFmpeg, take over this priority.
  p.on('spawn', () => { try { os.setPriority(p.pid!, os.constants.priority.PRIORITY_BELOW_NORMAL) } catch { /* works at the usual priority */ } })
  p.on('message', (m: any) => {
    const c = pending.get(m.id)
    if (!c) return
    if (m.progress !== undefined) return c.progress?.(m.progress)
    pending.delete(m.id)
    if (m.ok) c.resolve(m.value)
    else c.reject(m.cancelled ? new CancelledError('Cancelled') : new Error(m.error))
    rest()
  })
  p.on('exit', () => {
    if (proc === p) proc = null
    for (const c of pending.values()) c.reject(new Error('Processing stopped unexpectedly. The file may need more memory than is free right now.'))
    pending.clear()
  })
  return p
}

/** The engine holds native libraries and models, so it is let go when nothing has needed it for a while. */
function rest() {
  clearTimeout(idle)
  if (!pending.size) idle = setTimeout(() => { if (!pending.size) stop() }, 90_000)
}
/** Lets go at once if it has nothing to do. */
export const release = () => { if (!pending.size) stop() }
export function stop() { clearTimeout(idle); proc?.kill(); proc = null }

export function call<T = any>(name: string, args: any, progress?: (f: number) => void): { id: number; result: Promise<T> } {
  clearTimeout(idle)
  proc ??= start()
  const id = ++seq
  const result = new Promise<T>((resolve, reject) => pending.set(id, { resolve, reject, progress }))
  proc.postMessage({ id, call: name, args })
  return { id, result }
}
export const cancel = (id: number) => { if (pending.has(id)) proc?.postMessage({ cancel: id }) }
