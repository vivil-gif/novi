// Builds the website into website/site. node website/build.mjs   Then look at it with: node website/serve.mjs
import { build } from 'esbuild'
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import path from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import * as L from 'lucide-react'
import * as text from './src/text.mjs'

// The GitHub repository, as owner/name. While it is empty the button says "Coming soon".
const repo = process.env.NOVI_REPO ?? '', { version } = JSON.parse(readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8'))
if (repo && !/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error('not a repository: ' + repo)
const home = repo && `https://github.com/${repo}`, installer = `${home}/releases/download/v${version}/NOVI-Setup-${version}.exe`

// Where the support chat runs (see chat/). While it is empty the support page shows only the email address.
const chat = process.env.NOVI_CHAT ?? '', mail = 'vibotspace@gmail.com'
if (chat && !/^(https:\/\/[\w.-]+|http:\/\/localhost:\d+)$/.test(chat)) throw new Error('not a chat address: ' + chat)

const here = import.meta.dirname, src = path.join(here, 'src'), out = path.join(here, 'site')
rmSync(out, { recursive: true, force: true }); mkdirSync(path.join(out, 'ar'), { recursive: true })
for (const d of ['img', 'fonts']) cpSync(path.join(src, d), path.join(out, d), { recursive: true })
for (const f of ['style.css', 'demo.js', ...(chat ? ['support.js'] : [])]) cpSync(path.join(src, f), path.join(out, f))
// Every version of these files gets its own address, so a browser never uses an old saved copy with a new page.
const at = (f) => `${f}?v=${createHash('sha256').update(readFileSync(path.join(src, f))).digest('hex').slice(0, 10)}`
// Tool names come from the app itself, so the site always says what the app says.
const tmp = path.join(out, 'i18n.mjs'); await build({ entryPoints: [path.join(here, '../src/shared/i18n.ts')], bundle: true, format: 'esm', outfile: tmp, logLevel: 'error' })
const i18n = await import('file:///' + tmp.replaceAll('\\', '/')); rmSync(tmp)

const pics = [['REMOVE BG', 'UserRoundX'], ['ADD BG', 'Image'], ['COMPRESS', 'Minimize2'], ['EDIT', 'SlidersHorizontal'], ['CROP', 'Crop'], ['RESIZE', 'Maximize2'], ['ANNOTATE', 'PenLine'], ['REDACT', 'EyeOff'], ['METADATA', 'Tag'], ['TWITCH', 'Emote']]
const vids = [['TRIM', 'Scissors'], ['GIF', 'Repeat'], ['COMPRESS', 'Minimize2'], ['SPEED', 'Gauge'], ['EXTRACT', 'ImageDown'], ['MUTE AUDIO', 'VolumeX'], ['ROTATE', 'RotateCw'], ['CROP', 'Crop'], ['RESIZE', 'Maximize2'], ['EDIT', 'SlidersHorizontal'], ['ANNOTATE', 'PenLine'], ['METADATA', 'Tag']]
// The app's own drawing for TWITCH: a chat bubble with a smile.
const emote = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.2h12a4 4 0 0 1 4 4v7a4 4 0 0 1-4 4h-4.6L9 21.6v-3.4H6a4 4 0 0 1-4-4v-7a4 4 0 0 1 4-4z"/><path d="M8.4 11.6a3.8 3.8 0 0 0 7.2 0M9 7.8v.4M15 7.8v.4"/></svg>'
const icon = (n) => { if (n === 'Emote') return emote; if (!L[n]) throw new Error('no icon ' + n); return renderToStaticMarkup(createElement(L[n], { size: 24, strokeWidth: 2, 'aria-hidden': true })) }
const esc = (s) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')
const words = (s) => s.replace(/[A-Z]{2,}( [A-Z]{2,})*/, (m) => m[0] + m.slice(1).toLowerCase()).replace(/ bg$/i, ' background') // the list reads as text, not as buttons

// The words in text.mjs carry little faces, emoji and {marks}. The page keeps the sad :( facing the same way in Arabic, and draws ✨, ⭐ and {marks} as stars in the site's silver.
// Until the page is written, a private character stands for each star (\uE000) and for the start and end of a {mark} (\uE001, \uE002).
const mark = '(?:[\\u2066-\\u2069]?:3[\\u2066-\\u2069]?|\\p{Extended_Pictographic}\\uFE0F?)', gone = (re, to) => [new RegExp(re, 'gu'), to]
const stars = (m) => '\uE000'.repeat((m.match(/[✨⭐]/gu) ?? []).length)
const plain = (s) => [...(/[.!?؟]/.test(s) ? [gone(`(?<=[\\p{L}\\p{M}]) *(?:${mark} *)+(?=$|\\s*[A-Z])`, (m) => `. ${stars(m)} `)] : []), gone(mark, stars), [/\{/g, '\uE001'], [/\}/g, '\uE002'], [/ +([!?.،؟])/g, '$1'], [/ {2,}/g, ' '], [/ (?=\uE000|:\()/g, '\u00A0'], [/:\(/g, '<bdi dir="ltr">:(</bdi>']].reduce((x, [re, to]) => x.replace(re, to), s).trim()
const star = (n) => renderToStaticMarkup(createElement(L[n], { size: '1em', fill: 'currentColor', strokeWidth: 2.5, 'aria-hidden': true }))
const starry = (html) => html.replace(/\uE000+/g, (m) => `<span class="stars">${star('Star').repeat(m.length)}</span>`).replaceAll('\uE001', '<span class="magic">').replaceAll('\uE002', star('Star') + star('Sparkle').repeat(2) + '</span>')
const plainAll = (x, k) => (k === 'saved' ? x : typeof x === 'string' ? plain(x) : Array.isArray(x) ? x.map((y) => plainAll(y)) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([n, y]) => [n, plainAll(y, n)])) : x)

for (const lang of ['en', 'ar']) {
  const s = plainAll(text[lang]), up = lang === 'en' ? '' : '../', to = (p) => (lang === 'en' ? 'ar/' : '../') + p.replace(/(index)?\.html$/, ''), t = (k) => { i18n.setLang(lang); const v = i18n.t(k); if (lang === 'ar' && v === k) throw new Error('no Arabic for ' + k); return v }
  const wheel = JSON.parse(readFileSync(path.join(src, `wheel-${lang}.json`), 'utf8'))
  // Two wheels share the page, so their ids must differ.
  const draw = (k) => wheel[k].svg.replace(/id="([^"]+)"/g, `id="${k}-$1"`).replace(/url\(#([^)]+)\)/g, `url(#${k}-$1)`).replace('class="disc"', `class="disc" data-page="${k}" role="menu" aria-label="${esc(k === 'tools' ? s.tools : s.saveAs)}"${k === 'tools' ? '' : ' hidden'}`)
  const cta = repo ? `<a class="cta" href="${installer}">${s.get}</a>` : `<span class="cta soon">${s.soon}</span>`
  const row = (d) => ([n, i], k) => `<li>${icon(i)}<div><b>${esc(n === 'GIF' ? n : lang === 'en' ? words(n) : t(n))}</b><span>${esc(d[k])}</span></div></li>`
  const art = (n, w, h, cls = '', lazy = true) => `<img class="${cls || n}" src="${up}img/world/${n}.webp" alt="" width="${w}" height="${h}" draggable="false"${lazy ? ' loading="lazy"' : ''}>`
  const sky = (inside) => `<div class="sky" aria-hidden="true">${inside}</div>`, bank = (k) => `<div class="bank ${k}" aria-hidden="true"></div>`
  const page = (file, title, desc, body, extra = '') => writeFileSync(path.join(out, lang === 'en' ? '' : 'ar', file), starry(`<!doctype html>
<html lang="${lang}" dir="${s.dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; font-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'${file === 'support.html' && chat ? `; connect-src ${chat} ${chat.replace(/^http/, 'ws')}` : ''}">
<title>${title}</title><meta name="description" content="${esc(desc)}"><meta property="og:title" content="${esc(title)}"><meta property="og:description" content="${esc(desc)}"><meta name="theme-color" content="#0d0e10">
<link rel="icon" href="${up}img/icon.png"><link rel="alternate" hreflang="${s.otherLang}" href="${to(file)}"><link rel="preload" href="${up}fonts/baloo-bhaijaan-2-${lang === 'ar' ? 'arabic' : 'latin'}-wght-normal.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="${up}${at('style.css')}">${extra}</head>
<body><a class="skip" href="#main">${s.skip}</a>
<header class="top"><a class="brand" href="./" aria-label="${s.home}"><img src="${up}img/logo-small.webp" alt="" width="40" height="40">NOVI</a>
<nav aria-label="${s.nav}"><a href="./#tools">${s.tools}</a><a href="privacy"${file === 'privacy.html' ? ' aria-current="page"' : ''}>${s.privacy}</a><a class="help" href="support"${file === 'support.html' ? ' aria-current="page"' : ''}>${s.sNav}</a><a lang="${s.otherLang}" href="${to(file)}">${s.other}</a></nav></header>
<main id="main">${body}</main>
<footer><p>${s.foot}${repo ? ` <a href="${home}">${s.code}</a>` : ''} <a href="support">${s.sNav}</a></p><p>${s.trade}</p></footer></body></html>`))

  page('index.html', s.title, s.desc, `
<section class="hero">${sky(art('cloud-b', 720, 268, 'drift one', false) + art('cloud-a', 720, 402, 'drift two', false))}<div class="say"><h1>${s.h1}</h1><p>${s.lead}</p>${cta}<small>${s.free}</small></div>
<div class="desk" data-say="${esc(JSON.stringify({ ...Object.fromEntries(['hint', 'aim', 'aimF', 'yours', 'open', 'formats', 'toolsBtn', 'saved', 'editor', 'cancelled'].map((k) => [k, s[k]])), img: up + 'img/', lang }))}" role="group" aria-label="${s.demo}">
  ${art('cloud-a', 720, 402, 'seat', false)}
  <div class="files"><button class="file" id="star" aria-label="${s.file}"><img src="${up}img/thumb.webp" alt="" width="180" height="135" draggable="false"><span dir="ltr">star.jpg</span></button>
  <div class="file made" hidden><img alt="" draggable="false"><span dir="ltr"></span><small dir="ltr"></small></div></div>
  <div class="wheel" hidden>${draw('tools')}${draw('formats')}<div class="hub"><img src="${up}img/thumb.webp" alt="" draggable="false"><span dir="ltr">star.jpg</span></div></div>
  <div class="win" hidden><img alt="" width="1100" height="606"></div>
  <div class="tell"><p aria-live="polite">${s.hint}</p><button class="small swap" hidden>${s.formats}</button><button class="small again" hidden>${s.again}</button></div>
</div></section>
${bank('back')}
<section class="bg"><div class="say"><h2>${s.bgH}</h2><p>${s.bgP}</p></div>
<div class="cmp" dir="ltr"><img src="${up}img/star-cutout.webp" alt="" width="1400" height="1050" loading="lazy"><img class="was" src="${up}img/star.webp" alt="" width="1400" height="1050" loading="lazy"><i></i><input type="range" min="0" max="100" value="52" aria-label="${s.bgLabel}"></div></section>
${bank('front')}
<section class="tools" id="tools"><h2>${s.tH}</h2><p class="under">${s.tP}</p>
<div class="lists"><div><h3>${s.pics}</h3><ul>${pics.map(row(s.picsD)).join('')}</ul><p class="fmt"><b>${s.saveAs}</b> ${s.fPics}</p></div><div><h3>${s.vids}</h3><ul>${vids.map(row(s.vidsD)).join('')}</ul><p class="fmt"><b>${s.saveAs}</b> ${s.fVids}</p></div></div></section>
${bank('flip')}
<section class="window"><h2>${s.wH}</h2><p class="under">${s.wP}</p><div class="show"><img src="${up}img/${lang}-trim.webp" alt="${esc(s.wAlt)}" loading="lazy">${art('cloud-b', 720, 268, 'puff one')}${art('cloud-a', 720, 402, 'puff two')}</div></section>
<section class="stay"><div><h2>${s.pH}</h2><p>${s.p1}</p><p>${s.p2}</p><a href="privacy">${s.pMore}</a></div></section>
<section class="good"><h2>${s.gH}</h2><dl>${s.good.map(([q, a]) => `<div><dt>${q}</dt><dd>${esc(a)}</dd></div>`).join('')}</dl></section>
<section class="end"><h2>${s.endH}</h2>${cta}<small>${s.free}</small></section>
${bank('back last')}`, `<script src="${up}${at('demo.js')}" defer></script>`)

  const c = s.chat, site = s.policy.findIndex(([h]) => h === s.policy.at(-3)[0]), policy = chat ? s.policy.flatMap((x, i) => (i === site ? [s.policyChat, [x[0], [s.policySite, ...x[1].slice(1)]]] : [x])) : s.policy
  const field = (n, label, input) => `<label for="chat-${n}">${label}</label>${input.replace('>', ` id="chat-${n}">`)}`
  page('support.html', s.sTitle, s.sDesc, `<section class="door"><div><h1>${s.sH}</h1><p>${chat ? s.sP : s.sP0}</p></div></section>${bank('front')}<section class="help-me">${chat ? `<div class="chat" hidden data-chat="${chat}" data-say="${esc(JSON.stringify(c.say))}" role="region" aria-label="${c.label}">
<p class="who" role="status"><i></i><span></span></p>
<form class="start" novalidate>${field('text', c.text, '<textarea name="text" rows="4" maxlength="4000" dir="auto" required></textarea>')}
<div class="two"><div>${field('email', c.email, '<input name="email" type="email" autocomplete="email" inputmode="email" maxlength="200" dir="ltr" required aria-describedby="chat-why">')}</div><div>${field('name', c.name, '<input name="name" autocomplete="name" maxlength="60" dir="auto">')}</div></div>
<small id="chat-why">${c.emailWhy}</small><p class="err" role="alert"></p><div class="row"><button class="small">${c.send}</button><a href="privacy">${c.privacy}</a></div></form>
<div class="talk" hidden><div class="log" role="log" aria-live="polite" tabindex="0" aria-label="${c.label}"></div>
<form class="send"><textarea rows="2" maxlength="4000" dir="auto" aria-label="${c.write}" placeholder="${c.write}"></textarea><button class="small">${c.send}</button></form><p class="note" role="status"></p>
<div class="row"><small class="mail">${c.to} <b dir="ltr"></b> <button class="change">${c.change}</button></small><button class="leave">${c.leave}</button></div>
<form class="fix" novalidate hidden><input type="email" dir="ltr" maxlength="200" aria-label="${c.email}"><button class="small">${c.save}</button></form></div></div>
<noscript><p>${c.noJs}</p></noscript>` : ''}<p class="write">${s.sMail} <a href="mailto:${mail}" dir="ltr">${mail}</a></p></section>`, chat ? `<script src="${up}${at('support.js')}" defer></script>` : '')

  page('privacy.html', s.pTitle, s.pDesc, `<section class="door"><div><h1>${s.ph1}</h1><p>${s.upd}</p></div></section>${bank('front')}<article class="policy"><p class="short">${s.short}</p>${policy.map(([h, ps]) => `<h2>${h}</h2>${ps.map((p) => `<p>${p}</p>`).join('')}`).join('')}</article>`)
}
// A short address for the installer: <website>/download starts the download from the locked GitHub release.
if (repo) {
  mkdirSync(path.join(out, 'download'))
  writeFileSync(path.join(out, 'download/index.html'), `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self'; font-src 'self'; style-src 'self'">
<meta http-equiv="refresh" content="1; url=${installer}"><title>NOVI</title><link rel="icon" href="../img/icon.png"><link rel="stylesheet" href="../${at('style.css')}"></head>
<body><header class="top"><a class="brand" href="../"><img src="../img/logo-small.webp" alt="" width="40" height="40">NOVI</a></header>
<main><section class="get"><h2>NOVI ${version}</h2><a class="cta" href="${installer}">${plain(text.en.get)} / <span lang="ar" dir="rtl">${plain(text.ar.get)}</span></a></section></main></body></html>`)
}
console.log('website built in ' + out)
