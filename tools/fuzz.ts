/** Plays games with random and rule-of-thumb moves and checks after each move that nothing broke.
 *  usage: node tools/fuzz.ts [games] [first seed] [deck,deck,...] */
import { DECKS, createGame, eventsSince, view } from '../src/index.ts'
import { apply, clone, legal } from '../src/core.ts'
import { chooseMove, random } from '../src/bot.ts'
import type { Game } from '../src/types.ts'

const games = +(process.argv[2] ?? 200), from = +(process.argv[3] ?? 1), names = (process.argv[4] ?? Object.keys(DECKS).join()).split(',')
function check(g: Game) {
  const all: number[] = [...g.limbo]
  for (const p of g.pl) { all.push(...p.deck, ...p.eggs, ...p.hand, ...p.sec, ...p.trash); for (const x of p.raise ? [...p.area, p.raise] : p.area) { if (!x.stack.length) throw new Error('empty stack'); all.push(...x.stack, ...x.links) } }
  if (all.length !== g.defs.length || new Set(all).size !== g.defs.length) throw new Error(`cards lost or doubled: ${all.length} of ${g.defs.length}`)
  for (const s of [0, 1] as const) for (const z of ['deck', 'hand', 'sec', 'trash'] as const) if (g.pl[s][z].some(c => (c < g.split ? 0 : 1) !== s)) throw new Error('card with the wrong owner in ' + z)
  if (g.winner === -1 && !legal(g).length) throw new Error('no legal move')
  if (g.stack.length > 60) throw new Error('stack too deep')
}
const flat = (g: Game) => JSON.stringify({ ...g, log: null })
const ends: Record<string, number> = {}
let turns = 0, moves = 0, bad = 0
for (let i = 0; i < games; i++) {
  const seed = from + i, r = random(seed), a = names[Math.floor(r() * names.length)], b = names[Math.floor(r() * names.length)]
  const g = createGame({ decks: [DECKS[a], DECKS[b]], seed, log: i % 10 === 0 })
  let n = 0, last = ''
  try {
    for (; g.winner === -1; n++) {
      if (n > 4000) throw new Error('too long')
      const m = chooseMove(g, i % 2 ? 'random' : 'greedy', { rnd: r })
      last = JSON.stringify(m)
      if (i % 10 === 0) { const c = clone(g); apply(c, m); apply(g, m); if (flat(c) !== flat(g)) throw new Error('a copy played differently'); JSON.stringify([view(g, 0), view(g, 1)]) } else apply(g, m)
      check(g)
    }
    if (g.log) eventsSince(g, 0)
    ends[g.reason!] = (ends[g.reason!] ?? 0) + 1
  } catch (e) { bad++; if (bad < 8) console.log(`seed ${seed} ${a} v ${b}, move ${n}, turn ${g.turn}, last ${last}:`, (e as Error).stack!.split('\n').slice(0, 4).join('\n')) }
  turns += g.turn; moves += n
}
console.log({ games, bad, ends, turns: +(turns / games).toFixed(1), moves: +(moves / games).toFixed(1) })
