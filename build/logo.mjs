// The NOVI logo, drawn entirely in code: a round sticker with a soft star that carries the name.
// svg(look, small) returns the picture; small leaves out the name, for icons too tiny to read it.
const n1 = (v) => +v.toFixed(1)
const INK = '#0a0b0c'
export const looks = {
  // The silver wheel's own colors: gray ring, near-black center, silver star.
  silver: { ring: '#5d6165', disc: '#17191c', star: '#c5ccd1', text: '#17191c' },
  deep: { ring: '#2a78f0', disc: '#1b2f66', star: '#cfe0ff', text: '#0d1838' },
  sky: { ring: '#2f7bff', disc: '#7fb0ff', star: '#f2f6ff', text: '#0d1838' },
  night: { ring: '#1b2f66', disc: '#2f7bff', star: '#cfe0ff', text: '#0d1838' },
}
/** Points of a star that is a little uneven, as if drawn by hand. */
const star = (cx, cy, ro, ri, turn) => 'M' + Array.from({ length: 10 }, (_, i) => {
  const wob = [1, 1, .98, 1.03, 1.01, 1, .99, .98, 1, 1.02][i], a = ((i * 36 + turn - 90) * Math.PI) / 180, r = (i % 2 ? ri : ro) * wob
  return `${n1(cx + r * Math.cos(a))} ${n1(cy + r * Math.sin(a))}`
}).join('L') + 'Z'
const spark = (x, y, s, line) => `<path transform="translate(${x} ${y})" d="M0 ${-s}Q${n1(s * .2)} ${n1(-s * .2)} ${n1(s * .8)} 0Q${n1(s * .2)} ${n1(s * .2)} 0 ${s}Q${n1(-s * .2)} ${n1(s * .2)} ${n1(-s * .8)} 0Q${n1(-s * .2)} ${n1(-s * .2)} 0 ${-s}Z" fill="#fff" stroke="${INK}" stroke-width="${line}" stroke-linejoin="round"/>`

export function svg(look = 'silver', small = false) {
  const c = looks[look], line = small ? 26 : 11
  const soft = small ? 96 : 84, body = small ? star(500, 520, 318, 172, 6) : star(500, 520, 338, 196, 6)
  const round = (w, color) => `<path d="${body}" fill="${color}" stroke="${color}" stroke-width="${w}" stroke-linejoin="round"/>`
  // N, O, V and I with a hand-lettered bounce.
  const name = `<g fill="none" stroke="${c.text}" stroke-width="37" stroke-linecap="round" stroke-linejoin="round">
    <path d="M311 587C309 548 311 505 316 462C338 500 365 545 394 580C398 540 399 498 397 457"/>
    <path d="M489 466C452 468 440 505 443 535C446 570 464 590 491 587C523 583 536 552 533 520C530 487 514 465 489 466Z"/>
    <path d="M571 464C583 508 597 548 615 584C635 545 652 505 664 459"/>
    <path d="M714 463C711 504 711 545 715 584"/></g>`
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 1000">
    <circle cx="500" cy="500" r="${490 - line / 2}" fill="${c.ring}" stroke="${INK}" stroke-width="${line}"/>
    <circle cx="500" cy="500" r="${small ? 350 : 336}" fill="${c.disc}" stroke="${INK}" stroke-width="${line}"/>
    ${round(soft + line * 2, INK)}${round(soft, c.star)}${small ? spark(790, 235, 150, 22) : name + spark(262, 236, 78, 10) + spark(716, 296, 54, 9) + spark(196, 640, 50, 9) + spark(794, 716, 74, 10)}</svg>`
}
