/** Simple bots. They need no training: a rule of thumb, and a search that tries every move and plays the next turns out with that rule of thumb. */
import { KW } from './types.ts'
import type { Game, Mv, Perm, Seat } from './types.ts'
import { apply, clone, def, dpOf, legal, opp, perm, redeal, stats, topDef } from './core.ts'
import { cardWorth, planOf, planValue } from './plans.ts'

export type Level = 'random' | 'greedy' | 'search'
/** sims = how often it plays out each move (default 40). ms = stop early after about this long, so a slow phone does not wait for ages. */
export interface BotOptions { sims?: number; rnd?: () => number; ms?: number }

/** How good the position looks for `me`. About one point per card. */
export function evaluate(g: Game, me: Seat): number {
  if (g.winner !== -1) return g.winner === me ? 1000 : -1000
  let v = (me === g.tp ? g.mem : -g.mem) * 0.35
  const plan = planOf(g, me), board = plan ? plan.board ?? 0.45 : 1     // simple decks live by their board, tournament decks remove it every turn
  for (const s of [me, opp(me)]) {
    const p = g.pl[s]
    let x = p.hand.length * 0.9 + [0, 4, 7, 9.5, 11.5, 13][Math.min(5, p.sec.length)] + Math.max(0, p.sec.length - 5)
    for (const q of p.area) {
      if (q.kind !== 'D') { x += board * (q.kind === 'T' ? 2.5 : 1); continue }
      const t = stats(g, q)
      x += board * (1 + t.dp / 2500 + (q.stack.length - 1) * 0.35 + (t.sa - 1) * 1.2 + (t.kw & KW.blocker ? 0.6 : 0) - (q.suspended ? 0.7 : 0))
    }
    if (p.raise) x += (topDef(g, p.raise).level ?? 2) * 0.8 + p.raise.stack.length * 0.2 - 1
    if (p.deck.length < 5) x -= (5 - p.deck.length) * 1.5
    x += planValue(g, s)
    v += s === me ? x : -x
  }
  return v
}

const worth = (g: Game, p: Perm) => (topDef(g, p).level ?? 2) + dpOf(g, p) / 3000 + p.stack.length * 0.3

function mainScore(g: Game, m: Mv): number {
  const p = g.tp, foe = g.pl[opp(p)], over = (cost: number) => Math.max(0, cost - g.mem) * 1.1
  switch (m.t) {
    case 'pass': return 1.2
    case 'act': return 5
    case 'option': return 4.5 - over(m.cost) - m.cost * 0.2
    case 'dna': return 11 - over(m.cost)
    case 'link': return 4.5 + (def(g, m.c).linkDp ?? 0) / 3000 - (g.pl[p].hand.includes(m.c) ? 0 : 6) - m.cost * 0.5 - over(m.cost)
    case 'evo': { const lv = def(g, m.c).level ?? 3; return 7 + lv * 0.5 - m.cost * 0.7 - over(m.cost) + (g.pl[p].raise?.uid === m.u ? 1 : 0) }
    case 'play': {
      const d = def(g, m.c)
      if (d.kind === 'tamer') return 6 - over(m.cost)
      return (m.asm !== undefined ? 3 : 0) + (d.level === 3 ? 4.5 - g.pl[p].area.length * 0.6 : 3 + (d.level ?? 3) - m.cost * 0.45) - over(m.cost)
    }
    case 'attack': {
      const a = perm(g, m.u)!, s = stats(g, a)
      if (m.to < 0) {
        const guard = foe.area.some(x => x.kind === 'D' && !x.suspended && stats(g, x).kw & KW.blocker)
        if (!foe.sec.length) return guard ? 20 : 100
        return 4 + s.dp / 3000 + s.sa - worth(g, a) * (s.kw & KW.jamming ? 0.1 : 0.45) + (5 - foe.sec.length) * 0.4 - (guard ? 1 : 0)
      }
      const t = perm(g, m.to)!, dp = dpOf(g, t)
      return s.dp > dp ? 5 + worth(g, t) * 0.6 : s.dp === dp ? 2 + worth(g, t) - worth(g, a) : -5
    }
  }
  return 0
}

const LOSS = /to (delete|suspend|return|trash|place on top of security)/
/** How good it is to choose this card for what the question asks. */
function cardScore(g: Game, p: Seat, c: number, text: string): number {
  const mine = (c < g.split ? 0 : 1) === p, lv = (def(g, c).level ?? 3) * 0.2
  if (!mine) return 2 + lv
  const w = cardWorth(g, p, c), held = g.pl[p].hand.includes(c)
  if (/to trash$/.test(text)) return 4.5 + w.trash * 2 - (held ? w.hand : 1 + w.under)
  if (/to place under/.test(text)) return 3.5 + w.under * 2 - (held ? w.hand * 0.5 : w.trash)
  if (/hand$/.test(text)) return 2 + lv + (w.hand - 1.3) * 1.5
  return 2 + lv + w.top * 0.5
}

/** Rule of thumb. Quick, with a little chance in it. */
export function heuristic(g: Game, rnd: () => number): Mv {
  const list = legal(g), q = g.pend!, p = q.p
  if (list.length === 1) return list[0]
  const best = (score: (m: Mv) => number, noise: number) => {
    let top = list[0], v = -Infinity
    for (const m of list) { const s = score(m) + rnd() * noise; if (s > v) { v = s; top = m } }
    return top
  }
  const pick = (m: Mv) => (m.t === 'pick' ? m.o : undefined)
  switch (q.kind) {
    case 'main': { const plan = planOf(g, p)?.move; return best(m => mainScore(g, m) + (plan ? plan(g, m, p) : 0), 2) }
    case 'mulligan': { const lv = g.pl[p].hand.map(c => def(g, c).level); return list[lv.includes(3) && lv.includes(4) ? 0 : 1] }
    case 'breeding': {
      const x = g.pl[p].raise
      if (!x) return list[list.length - 1]
      const grow = g.pl[p].hand.some(c => def(g, c).evo.some(e => e.level === topDef(g, x).level))
      return list[grow && (topDef(g, x).level ?? 0) < 5 && rnd() < 0.8 ? 0 : 1]
    }
    case 'block': {
      const at = g.stack.find(f => f.k === 'attack'), a = at && perm(g, at.a), dp = a ? dpOf(g, a) : 0
      return best(m => { const o = pick(m); if (o === undefined) return g.pl[p].sec.length ? 0 : -50; const x = perm(g, o)!, mine = dpOf(g, x); return mine > dp ? 5 : mine === dp ? 1 : -worth(g, x) * 0.5 }, 1)
    }
    case 'perm': case 'attack':
      return best(m => { const o = pick(m); if (o === undefined) return 1; if (o < 0) return g.pl[opp(p)].sec.length ? 2 : 50; const x = perm(g, o); return !x ? 0 : x.owner !== p ? 3 + worth(g, x) : LOSS.test(q.text) ? 3 - worth(g, x) * 0.5 : 3 + worth(g, x) * 0.3 + (x.suspended && /unsuspend$/.test(q.text) ? 3 : 0) }, 2)
    case 'choice': case 'would': { const more = q.src < 0 ? 0 : planOf(g, p)?.yes?.(g, p, q.text, def(g, q.src).no) ?? 0; return best(m => { const o = pick(m); return o === undefined || o === 0 ? 0 : 1 + more }, 1.5) }
    case 'card': return best(m => { const o = pick(m); return o === undefined ? 1 : cardScore(g, p, o, q.text) }, 1.5)
    default: return list[Math.floor(rnd() * list.length)]
  }
}

/** Small random generator, so that a bot never touches the game's own. */
export function random(seed: number): () => number {
  let a = seed | 0
  return () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), a | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}

function search(g: Game, sims: number, rnd: () => number, ms: number): Mv {
  const list = legal(g), me = g.pend!.p
  if (list.length === 1) return list[0]
  const end = ms < Infinity ? Date.now() + ms : Infinity
  const sum = list.map(() => 0), n = list.map(() => 0), turn = g.turn
  let live = list.map((_, i) => i)
  const round = (k: number) => {
    for (let j = 0; j < k && (n[live[0]] < 2 || Date.now() < end); j++) {
      const base = clone(g)
      base.rng = (rnd() * 2 ** 32) | 0
      redeal(base, me)
      const seed = (rnd() * 2 ** 32) | 0
      for (const i of live) {                              // every move meets the same hidden cards
        const h = clone(base), r = random(seed)
        apply(h, list[i])
        for (let s = 0; h.winner === -1 && s < 400 && (h.turn <= turn + 1 || h.stack.length > 1); s++) apply(h, heuristic(h, r))
        sum[i] += Math.max(-60, Math.min(60, evaluate(h, me)))
        n[i]++
      }
    }
  }
  // Drop the worse half again and again, so the time goes to the moves that matter.
  const stages = Math.max(1, Math.ceil(Math.log2(list.length)))
  for (let s = 0; s < stages; s++) {
    round(Math.max(2, Math.round((sims * list.length) / (stages * live.length))))
    live.sort((a, b) => sum[b] / n[b] - sum[a] / n[a])
    live = live.slice(0, Math.max(1, Math.ceil(live.length / 2)))
  }
  return list[live[0]]
}

/** Choose a move for the player to act. Uses only what that player may know, plus the opponent's deck list. */
export function chooseMove(g: Game, level: Level, o: BotOptions = {}): Mv {
  const rnd = o.rnd ?? Math.random
  if (level === 'random') { const l = legal(g); return l[Math.floor(rnd() * l.length)] }
  return level === 'greedy' ? heuristic(g, rnd) : search(g, o.sims ?? 40, rnd, o.ms ?? Infinity)
}
