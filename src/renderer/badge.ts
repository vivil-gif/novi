import './badge.css'
import type { Api } from '../main/preload'
import { t } from '../shared/i18n'
import { applyLang } from './lang'
declare const novi: Api

const b = document.getElementById('b')!, x = document.getElementById('x')!
b.innerHTML = '<img src="logo.png" alt="" draggable="false">'
x.innerHTML = '<svg width="8" height="8" viewBox="0 0 8 8"><path d="M1 1l6 6M7 1L1 7" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>'
let about: { name: string } | null = null
const say = () => { b.title = about ? t(`Open ${about.name} in NOVI`) : 'NOVI'; b.setAttribute('aria-label', b.title); x.title = t('Hide'); x.setAttribute('aria-label', t('Hide the logo')) }
const tongue = (s: any) => { applyLang(s.language); say() }
novi.on('about', (v: { name: string; kind: string }) => { about = v; say() })
novi.on('settings', tongue); novi.getSettings().then(tongue)

// A click opens the wheel. Dragging puts the logo somewhere else in the window, and it stays there next time.
let from: { x: number; y: number } | null = null, moved = false
b.addEventListener('pointerdown', (e) => { if (e.button) return; from = { x: e.screenX, y: e.screenY }; moved = false; b.setPointerCapture(e.pointerId); novi.send('move-start') })
b.addEventListener('pointermove', (e) => { if (!from) return; if (Math.hypot(e.screenX - from.x, e.screenY - from.y) > 4) moved = true; if (moved) novi.send('move') })
b.addEventListener('pointerup', () => { if (!from) return; from = null; novi.send(moved ? 'move-end' : 'badge-click') })
x.addEventListener('click', () => novi.send('badge-close'))
