// Turns a pressed key into the name Electron uses for it. keyCode is Windows' own number for the key, so it is the same in Arabic and in English.
const NAMED: Record<number, string> = {
  8: 'Backspace', 9: 'Tab', 13: 'Enter', 20: 'Capslock', 27: 'Escape', 32: 'Space', 33: 'PageUp', 34: 'PageDown', 35: 'End', 36: 'Home', 37: 'Left', 38: 'Up', 39: 'Right', 40: 'Down', 44: 'PrintScreen', 45: 'Insert', 46: 'Delete',
  106: 'nummult', 107: 'numadd', 109: 'numsub', 110: 'numdec', 111: 'numdiv', 144: 'Numlock', 145: 'Scrolllock', 173: 'VolumeMute', 174: 'VolumeDown', 175: 'VolumeUp', 176: 'MediaNextTrack', 177: 'MediaPreviousTrack', 178: 'MediaStop', 179: 'MediaPlayPause',
  186: ';', 187: '=', 188: ',', 189: '-', 190: '.', 191: '/', 192: '`', 219: '[', 220: '\\', 221: ']', 222: "'",
}
type Press = { key: string; code: string; keyCode: number; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; metaKey: boolean }
const main = ({ keyCode: k, code }: Press) => k >= 65 && k <= 90 || k >= 48 && k <= 57 ? String.fromCharCode(k) : k >= 96 && k <= 105 ? 'num' + (k - 96) : k >= 112 && k <= 135 ? 'F' + (k - 111)
  : NAMED[k] ?? /^(?:Key|Digit)(.)$/.exec(code)?.[1] ?? '' // the last one is for typing helpers that hide the number

export const isMod = (key: string) => ['Control', 'Alt', 'AltGraph', 'Shift', 'Meta'].includes(key)
export const modsOf = (e: Omit<Press, 'key' | 'code' | 'keyCode'>) => [e.ctrlKey && 'Control', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean) as string[]
/** The shortcut for this key press, or '' when Electron cannot use the key. */
export const shortcutOf = (e: Press) => { const k = main(e); return k && [...modsOf(e), k].join('+') }
/** One key, or a key with one helper, usually has another job that it loses. */
export const isGreedy = (s: string) => s.split('+').length < 3
const SHOW: Record<string, string> = { Control: 'Ctrl', Super: 'Win', nummult: 'Num *', numadd: 'Num +', numsub: 'Num -', numdec: 'Num .', numdiv: 'Num /' }
export const pretty = (s: string) => s.split('+').map((k) => SHOW[k] ?? k.replace(/^num(\d)$/, 'Num $1')).join(' + ')
