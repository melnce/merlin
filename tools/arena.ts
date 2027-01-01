/** Bot against bot, each pair of games with the seats swapped. usage: node tools/arena.ts <level A> <level B> <games> [sims] [deck,deck,...] */
import { DECKS, createGame } from '../src/index.ts'
import { apply } from '../src/core.ts'
import { chooseMove, random } from '../src/bot.ts'
import type { Level } from '../src/bot.ts'

const [A = 'greedy', B = 'random', n = '200', sims = '12', d] = process.argv.slice(2), names = d ? d.split(',') : Object.keys(DECKS)
const t0 = performance.now(), deck: Record<string, [number, number]> = {}
let won = 0, first = 0, turns = 0, moves = 0
for (let i = 0; i < +n; i++) {
  const pair = i >> 1, r = random(pair * 7919 + 1), x = names[Math.floor(r() * names.length)], y = names[Math.floor(r() * names.length)], seatA = i & 1
  const g = createGame({ decks: [DECKS[x], DECKS[y]], seed: pair + 1 })
  while (g.winner === -1) { apply(g, chooseMove(g, (g.pend!.p === seatA ? A : B) as Level, { rnd: r, sims: +sims })); moves++ }
  if (g.winner === seatA) won++
  if (g.winner === g.first) first++
  turns += g.turn
  if (x !== y) [x, y].forEach((k, s) => { const e = (deck[k] ??= [0, 0]); e[1]++; if (g.winner === s) e[0]++ })
}
const s = (performance.now() - t0) / 1000
console.log(`${A} beat ${B} in ${won} of ${n} games (${(won / +n * 100).toFixed(1)}%). Going first won ${(first / +n * 100).toFixed(1)}%. ${(turns / +n).toFixed(1)} turns and ${(moves / +n).toFixed(0)} decisions a game, ${(+n / s).toFixed(1)} games a second.`)
console.log(Object.entries(deck).sort().map(([k, [w, c]]) => `${k} ${(w / c * 100).toFixed(0)}%`).join('  '))
