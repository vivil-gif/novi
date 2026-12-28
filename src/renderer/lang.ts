import { isArabic, setLang, t } from '../shared/i18n'
import { THEMES, theme } from '../shared/themes'
/** The language, the colors and the shapes a window should show. */
export function applyLook(s: { language?: string; theme?: string; shapes?: boolean }) {
  applyLang(s.language)
  const e = document.documentElement, c = theme(s.theme)
  e.dataset.theme = s.theme && s.theme in THEMES ? s.theme : 'simple'; e.toggleAttribute('data-shapes', !!s.shapes)
  for (const [k, v] of Object.entries({ bg: c.bg, panel: c.panel, well: c.well, act: c.act, 'act-hi': c.actHi, pick: c.pick, 'pick-hi': c.pickHi, 'on-pick': c.onPick, text: c.text, soft: c.soft, clouds: c.clouds ?? 'none' })) e.style.setProperty('--' + k, v)
}
/** Switches the texts and the reading direction of a window. */
export function applyLang(l?: string) {
  setLang(l)
  document.documentElement.lang = isArabic() ? 'ar' : 'en'
  document.documentElement.dir = isArabic() ? 'rtl' : 'ltr'
}
/** Texts are translated; anything else, such as an icon or a file name in its own element, is left alone. */
export const tr = <T,>(x: T): T => (typeof x === 'string' ? (t(x) as T) : x)
