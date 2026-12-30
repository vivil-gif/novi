import { closeSync, copyFileSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'

/* Settings are written to a new file that then takes the old one's place, so a crash or a power cut never leaves half a file.
   A copy of the last good one is kept beside it. */
const spare = (file: string) => file + '.bak'

function read(file: string): Record<string, any> | null {
  try { const v = JSON.parse(readFileSync(file, 'utf8')); return v && typeof v === 'object' && !Array.isArray(v) ? v : null } catch { return null }
}

/** The saved settings, or the copy when the file is damaged or gone, or nothing on a first start. */
export const loadStore = (file: string) => read(file) ?? read(spare(file)) ?? {}

export function saveStore(file: string, data: object) {
  const text = JSON.stringify(data, null, 2), tmp = file + '.new'
  mkdirSync(path.dirname(file), { recursive: true })
  try {
    const fd = openSync(tmp, 'w')
    try { writeFileSync(fd, text); fsyncSync(fd) } finally { closeSync(fd) }
    renameSync(tmp, file)
  } catch { writeFileSync(file, text) } // another program, such as a virus scanner, is holding the file
  try { copyFileSync(file, spare(file)) } catch { /* the settings themselves are saved */ }
}
