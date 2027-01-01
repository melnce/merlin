/** How many cards the engine can play, and what the rest still needs. usage: node tools/coverage.ts [set or card ...] */
import { CARD_LIST, } from '../src/core.ts'
import { whyNot } from '../src/compile.ts'
const pick = process.argv.slice(2), why = new Map<string, string[]>()
const list = CARD_LIST.filter(c => !pick.length || pick.some(p => c.no === p || c.no.startsWith(p + '-')))
let ok = 0
for (const c of list) { const w = whyNot(c.no); if (w === null) ok++; else why.set(w, [...(why.get(w) ?? []), c.no]) }
console.log(`${ok} of ${list.length} cards playable`)
for (const [w, n] of [...why].sort((a, b) => b[1].length - a[1].length).slice(0, 45)) console.log(String(n.length).padStart(5), w, n.slice(0, 4).join(' '))
