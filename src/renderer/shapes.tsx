import { useEffect } from 'react'
const rnd = (i: number, n: number) => { const x = Math.sin(i * 91.7 + n * 47.3) * 9173; return x - Math.floor(x) }
/** Clouds, a moon and little stars behind a window. Only drawn when the person turned them on. They rest while another window is in use. */
export function Shapes({ n = 34 }: { n?: number }) {
  useEffect(() => { const f = () => document.body.classList.toggle('away', !document.hasFocus()); addEventListener('focus', f); addEventListener('blur', f); return () => { removeEventListener('focus', f); removeEventListener('blur', f); document.body.classList.remove('away') } }, [])
  return <div className="shapes" aria-hidden="true">{Array.from({ length: n }, (_, i) => <i key={i} style={{ left: `${rnd(i, 1) * 100}%`, top: `${rnd(i, 2) * 100}%`, '--s': `${2 + rnd(i, 3) ** 2 * 4}px`, animationDelay: `${-rnd(i, 4) * 7}s` } as any} />)}
    <img className="moon" src="world/moon.webp" alt="" draggable={false} /><img className="cloud one" src="world/cloud-a.webp" alt="" draggable={false} /><img className="cloud two" src="world/cloud-b.webp" alt="" draggable={false} /><img className="friend" src="world/star-happy.webp" alt="" draggable={false} /></div>
}
