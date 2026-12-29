// Icons for the formats that the shared icon set does not have in this style. Same 24-unit grid and props as the others.
import type { LucideIcon } from 'lucide-react'
import type { ReactNode, SVGProps } from 'react'
const make = (body: ReactNode) => ((p: SVGProps<SVGSVGElement>) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" {...p}>{body}</svg>) as unknown as LucideIcon
export const Picture = make(<><rect x="1.5" y="3.2" width="21" height="17.6" rx="4" /><circle cx="16.4" cy="8.6" r="1.7" fill="currentColor" stroke="none" /><path d="M4.4 17.8l4.7-6.1 3.5 4 2.3-2.4 4.6 4.5z" fill="currentColor" strokeWidth="1" /></>)
export const Hd = make(<><rect x="1.5" y="4" width="21" height="16" rx="3.6" /><path d="M7 9v6M11 9v6M7 12h4M14 9v6h1.2a2.8 2.8 0 0 0 0-6z" /></>)
/** A chat bubble with a smile, for emotes. */
export const Emote = make(<><path d="M6 3.2h12a4 4 0 0 1 4 4v7a4 4 0 0 1-4 4h-4.6L9 21.6v-3.4H6a4 4 0 0 1-4-4v-7a4 4 0 0 1 4-4z" /><path d="M8.4 11.6a3.8 3.8 0 0 0 7.2 0M9 7.8v.4M15 7.8v.4" /></>)
export const Bars = make(<path d="M4.5 5.5h13M4.5 12h15.5M4.5 18.5h13" strokeWidth="3.6" />)
export const PlaySolid = make(<path d="M7 4.2l12.4 7.8L7 19.8z" fill="currentColor" />)
export const Corners = make(<path d="M2.5 8V5A2.5 2.5 0 0 1 5 2.5h3M16 2.5h3A2.5 2.5 0 0 1 21.5 5v3M21.5 16v3a2.5 2.5 0 0 1-2.5 2.5h-3M8 21.5H5A2.5 2.5 0 0 1 2.5 19v-3" strokeWidth="2.6" />)
