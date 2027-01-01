/** Like fuzz.ts, but with random decks of one colour from all playable cards, to find effects that break the engine. usage: node tools/fuzz_cards.ts [games] [first seed] */
import { createGame, view } from '../src/index.ts'
import { CARD_LIST, apply, legal } from '../src/core.ts'
import { whyNot } from '../src/compile.ts'
import { chooseMove, random } from '../src/bot.ts'

const games = +(process.argv[2] ?? 1000), from = +(process.argv[3] ?? 0)
const cards = CARD_LIST.filter(c => !whyNot(c.no)), bad: Record<string, number[]> = {}, used = new Set<string>()
for (let i = from; i < from + games; i++) {
  const r = random(i + 5), colour = ['Red', 'Blue', 'Yellow', 'Green', 'Black', 'Purple'][Math.floor(r() * 6)]
  const pool = cards.filter(c => c.colors.includes(colour)), main = pool.filter(c => c.kind !== 'egg'), eggs = pool.filter(c => c.kind === 'egg')
  const deck = () => {
    const d: Record<string, number> = {}
    for (const [list, size, copies] of [[main, 50, 2], [eggs, 4, 1]] as const) for (let n = 0; n < size;) {
      const c = list[Math.floor(r() * list.length)]
      if (d[c.no] || ((c.level ?? 0) >= 6 && r() < 0.5)) continue
      d[c.no] = copies; n += copies; used.add(c.no)
    }
    return { name: 'random', cards: d }
  }
  try {
    const g = createGame({ decks: [deck(), deck()], seed: i })
    for (let n = 0; g.winner === -1; n++) {
      if (!legal(g).length) throw new Error('no legal move')
      if (n > 3000) throw new Error('the game does not end')
      apply(g, chooseMove(g, i % 2 ? 'random' : 'greedy', { rnd: r }))
      if (n % 10 === 0) view(g, g.pend?.p ?? 0)
      const all = [...g.limbo, ...g.pl.flatMap(p => [...p.deck, ...p.eggs, ...p.hand, ...p.sec, ...p.trash, ...(p.raise ? [...p.area, p.raise] : p.area).flatMap(x => [...x.stack, ...x.links])])]
      if (all.length !== g.defs.length || new Set(all).size !== all.length) throw new Error('cards lost or doubled')
    }
  } catch (e) { (bad[(e as Error).stack!.split('\n').slice(0, 4).join(' | ')] ??= []).push(i) }
}
console.log({ games, cards: used.size, bad })
if (Object.keys(bad).length) process.exit(1)
