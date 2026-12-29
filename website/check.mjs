// Opens every page in headless Edge at several widths and plays with the wheel. node website/check.mjs <folder for pictures>   (serve.mjs must be running)
import { chromium } from 'playwright-core'
import { mkdirSync } from 'node:fs'
const out = process.argv[2]; mkdirSync(out, { recursive: true })
const b = await chromium.launch({ channel: 'msedge' }), U = 'http://localhost:4173/'
let bad = 0; const ok = (v, m) => { console.log((v ? 'ok    ' : 'FAIL  ') + m); if (!v) bad++ }
await Promise.all(['', 'ar/'].flatMap((l) => ['index.html', 'privacy.html', 'support.html'].flatMap((p) => [1440, 1174, 1024, 768, 390, 340].map(async (w) => {
  const c = await b.newContext({ viewport: { width: w, height: w < 700 ? 800 : 900 }, reducedMotion: 'reduce' }), g = await c.newPage(), errs = [], n = `${l || 'en/'}${p} ${w}`
  g.on('console', (m) => m.type() === 'error' && errs.push(m.text())); g.on('pageerror', (e) => errs.push(e.message)); g.on('request', (r) => r.url().startsWith(U) || (process.env.NOVI_CHAT && p === 'support.html' && r.url().startsWith(process.env.NOVI_CHAT)) || errs.push('outside request ' + r.url()))
  await g.goto(U + l + p); await g.evaluate(async () => { for (const i of document.images) { i.loading = 'eager' } await Promise.all([...document.images].filter((i) => i.getAttribute('src')).map((i) => i.decode().catch(() => { throw new Error('picture ' + i.src) }))); await document.fonts.ready }).catch((e) => errs.push(e.message))
  const over = await g.evaluate(() => { const W = document.documentElement.clientWidth; return [...document.querySelectorAll('body *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && !e.closest('svg, .cmp, .skip, .sky') && (r.right > W + 1 || r.left < -1) }).map((e) => e.tagName + '.' + e.className).slice(0, 4) })
  if (await g.evaluate(() => [500, -500].some((x) => { scrollTo(x, 0); return scrollX !== 0 }))) errs.push('page scrolls sideways')
  if (over.length) errs.push('sticks out: ' + over); ok(!errs.length, n + ' ' + errs.join('; ')); await g.screenshot({ path: `${out}/${n.replace(/\W+/g, '-')}.png`, fullPage: true }); await c.close()
}))))
await Promise.all(['', 'ar/'].flatMap((l) => [1440, 1174, 390].map(async (w) => {
  const c = await b.newContext({ viewport: { width: w, height: 900 } }), g = await c.newPage(), n = (l || 'en/') + w; g.setDefaultTimeout(5000); await g.goto(U + l + 'index.html'); await g.waitForTimeout(2600); await g.screenshot({ path: `${out}/show-${n.replace(/\W/g, '-')}.png` }); await g.waitForTimeout(1300); ok(await g.locator('.made').isVisible(), n + ' shows itself once')
  await g.locator('#star').scrollIntoViewIfNeeded(); const hold = async () => { const s = await g.locator('#star').boundingBox(); await g.mouse.move(s.x + 60, s.y + 60); await g.mouse.down(); await g.waitForTimeout(600) }
  const seg = async (p, i) => { const q = await g.locator(`[data-page=${p}] .seg`).nth(i).locator('text').boundingBox(); await g.mouse.move(q.x + q.width / 2, q.y + q.height / 2, { steps: 4 }); await g.waitForTimeout(250) }
  await hold(); await seg('tools', 5); await g.screenshot({ path: `${out}/demo-${n.replace(/\W/g, '-')}-hold.png` }); await g.mouse.up(); await g.waitForTimeout(500); ok(await g.evaluate(() => [500, -500].every((x) => { scrollTo(x, scrollY); return scrollX === 0 })), n + ' stays put')
  ok(await g.locator('.made').innerText().then((x) => x.includes('star-cutout.png')), n + ' hold, REMOVE BG'); await g.screenshot({ path: `${out}/demo-${n.replace(/\W/g, '-')}-made.png` })
  await g.locator('.again').click(); await hold(); await g.mouse.wheel(0, 100); await g.waitForTimeout(300); await seg('formats', 1); await g.mouse.up(); ok((await g.locator('.made').innerText()).includes('star.webp'), n + ' hold, scroll, WEBP')
  await g.locator('.again').click(); await hold(); await seg('tools', 6); await g.mouse.up(); await g.waitForTimeout(500); ok(await g.locator('.win').isVisible(), n + ' hold, CROP'); await g.screenshot({ path: `${out}/demo-${n.replace(/\W/g, '-')}-win.png` })
  await g.locator('.again').click(); await hold(); await g.mouse.move(...(await g.locator('.wheel').boundingBox().then((q) => [q.x + q.width / 2, q.y + q.height / 2]))); await g.mouse.up(); ok(!(await g.locator('.wheel').isVisible()) && !(await g.locator('.made').isVisible()), n + ' letting go in the middle cancels')
  await g.locator('#star').focus(); await g.keyboard.press('Enter'); await g.keyboard.press('ArrowRight'); await g.keyboard.press('ArrowRight'); await g.keyboard.press('Enter'); ok(await g.locator('.win img').getAttribute('src').then((x) => x.endsWith('-edit.webp')), n + ' keyboard')
  await g.locator('.again').click(); await g.locator('#star').click(); await g.locator('.swap').click(); await seg('formats', 0); await g.mouse.down(); await g.mouse.up(); ok((await g.locator('.made').innerText()).includes('star.png'), n + ' plain click'); await c.close()
})))
await b.close(); process.exit(bad ? 1 : 0)
