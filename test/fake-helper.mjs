// Stands in for novi-helper.exe in the hold suite: passes on lines the test appends to a file, and records what the app says.
import { appendFileSync, readFileSync } from 'node:fs'
const feed = process.env.NOVI_FEED
let n = 0
setInterval(() => { const s = readFileSync(feed, 'utf8'), end = s.lastIndexOf('\n') + 1; if (end > n) { process.stdout.write(s.slice(n, end)); n = end } }, 10)
process.stdin.on('data', (d) => { appendFileSync(feed + '.in', d); if (/^sel$/m.test(String(d))) process.stdout.write('{"sel":[]}\n') }).on('end', () => process.exit())
