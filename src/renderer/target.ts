import './target.css'
import type { Api } from '../main/preload'
import { t as text } from '../shared/i18n'
import { applyLang } from './lang'
declare const novi: Api

const t = document.getElementById('t')!
t.innerHTML = '<img src="logo.png" alt="" draggable="false">'

const tongue = (s: any) => { applyLang(s.language); t.setAttribute('aria-label', text('NOVI drop target')) }
novi.on('settings', tongue); novi.getSettings().then(tongue)

novi.on('dragging', (on: boolean) => document.body.classList.toggle('dragging', on))
let entered = false
addEventListener('dragenter', (e) => { e.preventDefault(); if (!entered) { entered = true; novi.send('target-enter'); setTimeout(() => (entered = false), 900) } })
addEventListener('dragover', (e) => { e.preventDefault(); e.dataTransfer!.dropEffect = 'copy' })
addEventListener('drop', (e) => { // let go before the wheel took over
  e.preventDefault()
  const files = [...e.dataTransfer!.files].map((f) => novi.pathOf(f)).filter(Boolean)
  if (files.length) novi.openFiles(files)
})

// Drag the target itself to move it; a plain click opens the wheel.
let from: { x: number; y: number } | null = null, moved = false
t.addEventListener('pointerdown', (e) => { from = { x: e.screenX, y: e.screenY }; moved = false; t.setPointerCapture(e.pointerId); novi.send('move-start') })
t.addEventListener('pointermove', (e) => { if (!from) return; if (Math.hypot(e.screenX - from.x, e.screenY - from.y) > 4) moved = true; if (moved) novi.send('move') })
t.addEventListener('pointerup', () => { if (!from) return; from = null; if (moved) novi.send('move-end'); else novi.send('target-click') })
