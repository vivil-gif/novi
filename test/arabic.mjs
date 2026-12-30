// Opens every window in Arabic, captures it, and reports text left in English, text cut off, and a wrong reading direction.
// node test/arabic.mjs <samples> <output folder> [wheel|image|video]
import { _electron as electron } from 'playwright-core'
import sharp from 'sharp'
import { copyFileSync, mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
const [samples, out] = process.argv.slice(2, 4).map((p) => path.resolve(p)), part = process.argv[4]
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true })
for (const f of ['photo.jpg', 'alpha.png', 'clip.mp4']) copyFileSync(path.join(samples, f), path.join(out, f))
const app = await electron.launch({ args: ['.', `--user-data-dir=${path.join(out, 'profile')}`, '--hidden'], executablePath: 'node_modules/electron/dist/electron.exe', env: { ...process.env, NOVI_HELPER: path.resolve('test/fake-helper.mjs'), NOVI_FEED: path.join(out, 'feed') } })
await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }) }) // nobody is there to press Leave without saving
app.context().setDefaultTimeout(15000)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const find = async (n) => { for (let i = 0; i < 100; i++) { const p = app.windows().find((w) => !w.isClosed() && w.url().includes(n)); if (p) return p; await sleep(80) } throw new Error('no ' + n) }
let bad = 0
const say = (w, m) => { bad++; console.log('FAIL', w, m) }
// Names, formats and codecs that stay in English.
const KEEP = /\b(NOVI|GitHub|PNG|JPE?G|WEBP|HEIC|HEVC|TIFF|AVIF|BMP|PDF|GIF|MP[34]|MOV|MKV|WEBM|AVI|M4A|WAV|FLAC|OPUS|AAC|MPEG-4|VP9|AV1|H\.26[45]|HDR|SDR|GPS|WebGL|FFmpeg|Apple|Microsoft|Windows|English|Escape|Esc|Ctrl|Control|Alt|Shift|Space|[KMGT]?B|kbps|\d+k|\d+p|4K|photo\S*|alpha\S*|clip\S*|Segoe UI|Arial|Georgia|Impact|Consolas|Comic Sans MS|mpeg|x|Lavc[\d.]+)\b/gi
const look = async (p, name, bg) => {
  const r = await p.evaluate(() => {
    const texts = [], cut = [], vis = (e) => e.checkVisibility?.({ opacityProperty: false }) ?? true
    for (const e of document.querySelectorAll('body *')) {
      if (e.closest('script, style, .meta, defs')) continue
      for (const a of ['title', 'aria-label', 'placeholder', 'aria-valuetext']) if (e.getAttribute(a)) texts.push(e.getAttribute(a))
      for (const n of e.childNodes) if (n.nodeType === 3 && n.data.trim()) texts.push(n.data.trim())
      if (vis(e) && e.matches('button, .choice button, h2, .btn, .export, .chip, .tool') && e.scrollWidth > e.clientWidth + 1) cut.push(e.innerText)
    }
    const segs = [...document.querySelectorAll('.seg')].map((g) => { const t = g.querySelector('text').getBoundingClientRect(), f = g.querySelector('.face').getBoundingClientRect(); return t.left < f.left + 3 || t.right > f.right - 3 ? g.querySelector('text').textContent : '' }).filter(Boolean)
    return { texts: [...new Set([document.title, ...texts])], cut: [...cut, ...segs], dir: document.documentElement.dir }
  })
  if (r.dir !== 'rtl') say(name, 'direction is ' + r.dir)
  const en = r.texts.filter((x) => /[a-z]{2,}/i.test(x.replace(/#[0-9a-f]{6}/gi, '').replace(KEEP, '')))
  if (en.length) say(name, 'still English: ' + JSON.stringify(en)); if (r.cut.length) say(name, 'cut off: ' + JSON.stringify(r.cut))
  const b = await p.screenshot({ omitBackground: !!bg }); await (bg ? sharp(b).flatten({ background: bg }) : sharp(b)).png().toFile(path.join(out, name + '.png'))
}
const wheel = await find('wheel.html'), f = (n) => path.join(out, n), D = '#1b1e26'
await wheel.evaluate(() => { novi.openSettings() }); const set = await find('settings.html'); await set.waitForSelector('.plate')
await set.getByRole('button', { name: 'العربية' }).click(); await sleep(400) // switching happens live, in every open window
await look(set, 'settings-1'); await set.locator('.about').scrollIntoViewIfNeeded(); await sleep(150); await look(set, 'settings-2')
const say2 = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => w.getTitle())); console.log(say2.join(' | '))
await set.evaluate(() => window.close())
const open = async (...x) => { await wheel.evaluate((y) => { novi.openFiles(y) }, x); await sleep(250); await wheel.waitForFunction(() => document.querySelector('.facts') && !document.querySelector('.thumb.blank')); await sleep(550) }
const seg = (l) => wheel.getByRole('menuitem', { name: l + '.' })
if (!part || part === 'wheel') {
await wheel.evaluate(() => { novi.openFiles([]) }); await sleep(600); await look(wheel, 'w-home', D)
await open(f('photo.jpg')); await seg('إزالة الخلفية').hover(); await sleep(250); await look(wheel, 'w-image', D)
await seg('تحويل').click(); await sleep(600); await look(wheel, 'w-formats', D)
await seg('PNG').click(); await wheel.waitForSelector('.badge'); await sleep(600); await look(wheel, 'w-done', D)
await open(f('clip.mp4')); await look(wheel, 'w-video', D)
for (const [l, n] of [['السرعة', 'speed'], ['استخراج', 'extract'], ['تدوير', 'rotate']]) { await open(f('clip.mp4')); await seg(l).click(); await sleep(600); await look(wheel, 'w-' + n, D) }
await open(f('photo.jpg'), f('alpha.png'), f('clip.mp4')); await look(wheel, 'w-mixed', D)
await wheel.evaluate(() => { novi.openFiles(['C:\\Windows']) }); await sleep(900); await look(wheel, 'w-failed', D)
}
for (const [file, tools] of [['photo.jpg', ['edit', 'resize', 'crop', 'compress', 'convert', 'metadata', 'redact', 'annotate', 'addbg']], ['clip.mp4', ['edit', 'trim', 'gif', 'resize', 'compress', 'crop', 'convert', 'extract', 'annotate', 'metadata', 'speed']]]) {
  if (part && part !== (file === 'clip.mp4' ? 'video' : 'image')) continue
  for (const tool of tools) {
    await open(f(file))
    await wheel.evaluate(([t, x, v]) => { novi.openTool(t, [{ id: x, path: x, name: x.split(/[\\/]/).pop(), kind: v ? 'video' : 'image', format: v ? 'mp4' : 'jpeg', size: 900000, width: 0, height: 0 }]) }, [tool, f(file), file.endsWith('mp4')])
    const ed = await find('editor.html'); await ed.waitForSelector('.export'); await sleep(tool === 'compress' ? 3500 : 1300)
    await look(ed, `${file[0]}-${tool}`)
    const more = { convert: ['PDF', 'AVIF', 'GIF'], redact: ['ضبابية', 'مربعات'], annotate: ['نص', 'مستطيل'], addbg: ['لون', 'بلا'], resize: ['نسبة مئوية'], compress: ['حجم محدد'], metadata: ['بلا موقع', 'حذف الكل'] }[tool] ?? []
    for (const m of more) { const b = ed.getByRole('button', { name: m, exact: true }); if (await b.count()) { await b.first().click(); await sleep(250); await look(ed, `${file[0]}-${tool}-${m}`) } }
    await ed.evaluate(() => { novi.editorClose() }).catch(() => {}); await sleep(350)
  }
}
await wheel.evaluate(() => { novi.setSettings({ language: 'en' }) }); await sleep(300)
if (await wheel.evaluate(() => document.documentElement.dir) !== 'ltr') say('wheel', 'did not switch back to English')
console.log(bad ? `${bad} problems` : 'arabic: every window checked, no problems')
await app.evaluate(({ app }) => app.quit()).catch(() => {}); process.exitCode = bad ? 1 : 0
