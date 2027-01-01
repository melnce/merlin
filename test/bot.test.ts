import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DECKS, createGame, createPosition, view } from '../src/index.ts'
import { CARD_LIST, apply } from '../src/core.ts'
import { chooseMove, evaluate, random } from '../src/bot.ts'
import { PLANS, planOf } from '../src/plans.ts'

test('each tournament deck gets its own plan, a starter deck none', () => {
  for (const [name, plan] of Object.entries({ BEELSTAR: 'BeelStarmon', EXAMON: 'Examon', ALPHAMON: 'Chronicle Alphamon', JUPITER: 'Jupitermon', BRAVES: 'Toho Braves' })) {
    const g = createGame({ decks: [DECKS[name], DECKS.ST1], seed: 1 })
    assert.equal(planOf(g, 0)?.name, plan); assert.equal(planOf(g, 1), null)
  }
})
test('every card named in a plan exists', () => {
  const all = new Set(CARD_LIST.map(c => c.no))
  for (const p of PLANS) for (const n of [...p.cards, ...Object.keys({ ...p.hand, ...p.trash, ...p.top })]) assert.ok(all.has(n), n)
})
test('the BeelStarmon plan likes Options under its Digimon', () => {
  const at = (under: string) => evaluate(createPosition({ players: [{ deck: [...PLANS[0].cards, 'BT25-078'], area: [[under, 'BT25-083']] }, { deck: ['ST1-02'] }], memory: 3 }), 0)
  assert.ok(at('EX7-071') > at('BT25-078'))
})
test('the search bot finishes a game it can win and never changes the game it looks at', () => {
  const g = createPosition({ players: [{ deck: ['ST1-02', 'ST1-02'], hand: ['ST1-02'], area: [['ST1-05']] }, { deck: ['ST1-02', 'ST1-02'] }], memory: 3 })
  const before = JSON.stringify(g), rnd = random(1)
  chooseMove(g, 'search', { sims: 4, rnd })
  assert.equal(JSON.stringify(g), before)
  while (g.winner === -1 && g.turn === 5) apply(g, chooseMove(g, 'search', { sims: 4, rnd }))
  assert.equal(g.winner, 0); assert.equal(view(g, 0).reason, 'attack')
})
test('the search finds the winning turn of a watched Alphamon game', () => {
  const n = (k: number, c = 'ST1-02') => Array<string>(k).fill(c)
  const g = createPosition({ memory: 4, players: [
    { hand: ['BT27-008', 'BT27-103', 'BT20-048', 'BT27-015', 'EX13-055', 'P-204', 'BT27-009'], trash: ['BT27-013', 'EX13-057', 'BT20-048', 'BT20-048', 'BT27-087'], raise: ['P-176', 'EX13-049'], sec: n(5),
      area: [['BT27-008', 'EX13-055'], ['EX13-057', 'EX13-060'], ['BT27-087'], ['BT27-087'], ['BT27-087']], deck: n(19, 'EX13-060') },
    { sec: n(3), deck: n(12), area: [['ST1-12']], raise: ['ST1-01', 'ST1-11'] }] })
  const rnd = random(1), turn = g.turn
  while (g.winner === -1 && g.turn === turn) apply(g, chooseMove(g, 'search', { rnd }))
  assert.equal(g.winner, 0)
})
