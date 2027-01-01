/** Game plans for the tournament decks, written by hand: which cards matter where, and what the deck tries to build.
 *  They only steer the bot's guesses. The search still plays every move out before it picks one.
 *  They follow how strong players pilot the decks. */
import type { Game, Mv, Perm, Seat } from './types.ts'
import { CARD_LIST, def, perm, topCard } from './core.ts'

export interface Plan {
  name: string
  cards: string[]                                   // a deck with most of these gets this plan
  board?: number                                    // how much Digimon and Tamers in play count against cards and security, normally 0.45
  hand?: Record<string, number>                     // when choosing cards: extra worth of a card in hand,
  trash?: Record<string, number>                    // in the trash,
  top?: Record<string, number>                      // and in play, as the top card
  under?: (no: string, p: Perm) => number           // worth of one digivolution card
  state?: (g: Game, me: Seat) => number             // anything else about the position
  move?: (g: Game, m: Mv, me: Seat) => number       // added to the rule of thumb in the main phase
  yes?: (g: Game, me: Seat, text: string, src: string) => number   // added to saying yes to a question, src = the card that asks
}

const no = (g: Game, c: number) => CARD_LIST[g.defs[c]].no
const topNo = (g: Game, p: Perm) => no(g, topCard(p))
const inPlay = (g: Game, s: Seat, ...l: string[]) => g.pl[s].area.filter(p => l.includes(topNo(g, p)))
const holds = (g: Game, cards: number[], ...l: string[]) => cards.some(c => l.includes(no(g, c)))
const buried = (g: Game, p: Perm, ...l: string[]) => p.stack.some((c, i) => i < p.stack.length - 1 && l.includes(no(g, c)))

// ---------- BeelStarmon: load Options under a Digimon, LadyDevimon uses Fly Bullet from the trash and becomes BeelStarmon ----------
const SHOTS = ['P-180', 'EX7-070', 'EX7-071', 'BT25-085', 'LM-067'], LADY = 'BT25-083', STAR = 'BT25-085', STAR_X = 'EX7-073'
const beelstar: Plan = {
  name: 'BeelStarmon',
  cards: [STAR, STAR_X, LADY, 'BT25-082', 'BT24-088', 'BT25-092', 'EX7-071', 'P-180', 'EX7-051', 'BT21-071'],
  hand: { 'BT25-082': 0.3, 'EX7-071': 0.1, 'P-180': 0.1 },
  trash: { 'LM-067': 0.4 },
  top: { [STAR]: 2, [STAR_X]: 2, 'LM-067': 1, [LADY]: 0.5 },
  under: n => (SHOTS.includes(n) ? 0.7 : 0),
  move: (g, m, me) => {
    if (m.t === 'evo') {
      const n = no(g, m.c), x = perm(g, m.u)
      if (n === LADY) return holds(g, g.pl[me].trash, STAR) && g.pl[me].area.some(p => buried(g, p, ...SHOTS)) ? 4 : 0
      if (n === STAR_X) return x && x.stack.filter(c => SHOTS.includes(no(g, c))).length >= 3 ? 3 : -2     // it needs cards under it to shoot with
    }
    return 0
  },
}

// ---------- Examon: a Coredramon attacks, pieces come in and climb during the attack, and at the end of the turn they DNA digivolve ----------
const GREEN = ['BT20-042', 'EX13-041', 'EX13-044'], BLUE = ['EX13-021', 'EX13-024', 'EX3-024'], EXAMON = ['EX13-045', 'BT23-047'], CORES = ['EX13-018', 'EX13-039']
const FUSES = ['EX13-008', 'BT21-046'], BEBY = 'EX13-005'      // as digivolution cards: DNA digivolve at the end of the turn, and play a piece while attacking
const examon: Plan = {
  name: 'Examon',
  cards: [...EXAMON, 'BT20-042', 'EX13-021', 'EX13-018', 'EX13-039', 'BT21-046', 'EX13-008', 'EX3-037', 'EX13-024'],
  hand: { 'EX13-045': 0.8, 'BT20-042': 0.3, 'EX13-021': 0.3 },
  top: { 'EX13-045': 3, 'BT23-047': 3, 'EX13-024': 1 },
  state: (g, me) => {
    const a = inPlay(g, me, ...GREEN).length > 0, b = inPlay(g, me, ...BLUE).length > 0
    return a && b ? (holds(g, g.pl[me].hand, ...EXAMON) ? 4 : 1.5) : 0
  },
  move: (g, m, me) => {
    const hand = g.pl[me].hand, late = (u: number) => { const x = perm(g, u); return x && !x.suspended && x.entered !== g.turn && buried(g, x, ...FUSES) }
    if (m.t === 'attack') {
      const x = perm(g, m.u)!, climbs = CORES.includes(topNo(g, x)) && buried(g, x, BEBY) && holds(g, hand, ...GREEN, ...BLUE)
      return climbs ? 4 : holds(g, hand, ...EXAMON) && late(m.u) && inPlay(g, me, ...GREEN).length && inPlay(g, me, ...BLUE).length ? 3 : 0
    }
    if (m.t === 'evo') { const n = no(g, m.c); return (GREEN.includes(n) && !inPlay(g, me, ...GREEN).length) || (BLUE.includes(n) && !inPlay(g, me, ...BLUE).length) ? 2 : 0 }
    return 0
  },
}

// ---------- Chronicle Alphamon: attack low and climb during the attack, then fuse Alphamon and Ouryumon ----------
const CLIMB = ['BT27-009', 'EX13-055'], FIVES = ['BT20-053', 'EX13-057', 'BT27-013'], ALPHA = 'EX13-060', OURYU = 'BT27-015', KEN = ['BT27-103', 'BT20-060']
const alphamon: Plan = {
  name: 'Chronicle Alphamon',
  cards: [ALPHA, OURYU, 'BT27-103', 'EX13-055', 'BT27-009', 'EX13-057', 'BT27-087', 'P-204', 'EX13-049', 'BT27-008'],
  hand: { [ALPHA]: 0.3, [OURYU]: 0.3, 'BT27-103': 0.5 },
  trash: { 'EX13-057': 0.4, 'BT27-013': 0.4, [ALPHA]: 0.4, [OURYU]: 0.4 },   // several effects also digivolve into cards in the trash
  top: { 'BT27-103': 3, 'BT20-060': 2, [ALPHA]: 1, [OURYU]: 1, 'P-204': 1 },
  state: (g, me) => (inPlay(g, me, ALPHA).length && inPlay(g, me, OURYU).length && holds(g, g.pl[me].hand, ...KEN) ? 3 : 0),
  move: (g, m, me) => {
    const x = m.t === 'attack' || m.t === 'evo' ? perm(g, m.u) : undefined
    if (!x) return 0
    const climbs = CLIMB.includes(topNo(g, x)) && (holds(g, g.pl[me].hand, ...FIVES) || holds(g, g.pl[me].trash, ...FIVES))
    if (m.t === 'attack') return climbs ? 4 : 0
    return climbs && !x.suspended && x.entered !== g.turn ? -4 : 0
  },
}

// ---------- Jupitermon: use up your own security for value, but never end on none ----------
const AEGIO = ['BT24-034', 'BT25-033'], JUPITER = 'BT24-101', INORI = 'BT24-084'
const jupitermon: Plan = {
  name: 'Jupitermon',
  cards: [JUPITER, 'BT26-103', 'BT26-033', INORI, ...AEGIO, 'BT25-025', 'BT26-029', 'BT24-031', 'BT25-030'],
  hand: { [INORI]: 0.4, 'BT24-034': 0.3, 'BT25-033': 0.3, 'BT25-025': 0.3, [JUPITER]: 0.5 },
  top: { [JUPITER]: 3, 'BT26-103': 3, 'BT26-033': 1.5, [INORI]: 0.8 },
  board: 0.7,
  yes: (g, me, text, src) => (/top security card/.test(text) && src !== JUPITER && g.pl[me].sec.length <= 1 ? -3 : 0),
}

// ---------- Toho Braves: fill the trash with different names, keep a level 5 with a replacement, finish with Susanoomon ----------
const SUSANOO = 'EX12-076', ARRIVAL = 'EX12-070'
const braves: Plan = {
  name: 'Toho Braves',
  cards: [SUSANOO, ARRIVAL, 'EX12-047', 'EX12-065', 'EX12-046', 'EX12-063', 'EX12-026', 'EX12-009', 'EX12-004', 'BT26-012'],
  hand: { [SUSANOO]: 0.8, 'EX12-046': 0.3, 'EX12-047': 0.3, 'EX12-065': 0.3 },
  top: { [SUSANOO]: 2, 'EX12-065': 1.5, 'BT26-012': 0.7, 'EX12-046': 0.5 },
  state: (g, me) => {
    const names = new Set(g.pl[me].trash.filter(c => def(g, c).traits.includes('Shambala') && no(g, c) !== SUSANOO).map(c => def(g, c).name)).size
    const five = g.pl[me].area.some(x => x.kind === 'D' && (def(g, topCard(x)).level ?? 0) >= 5)
    return Math.min(8, names) * (holds(g, g.pl[me].hand, SUSANOO) ? 0.5 : 0.25) + (five && inPlay(g, me, ARRIVAL).length ? 1.5 : 0)
  },
  move: (_, m) => (m.t === 'play' && m.asm !== undefined ? 3 : 0),
}

export const PLANS: Plan[] = [beelstar, examon, alphamon, jupitermon, braves]

const known = new WeakMap<number[], [Plan | null, Plan | null]>()
/** The plan for this player's deck, or null. */
export function planOf(g: Game, s: Seat): Plan | null {
  let p = known.get(g.defs)
  if (!p) {
    const find = (from: number, to: number) => { const has = new Set(g.defs.slice(from, to).map(i => CARD_LIST[i].no)); return PLANS.find(x => x.cards.filter(n => has.has(n)).length >= x.cards.length * 0.6) ?? null }
    known.set(g.defs, p = [find(0, g.split), find(g.split, g.defs.length)])
  }
  return p[s]
}

/** What the plan adds to how good the position looks for player s. */
export function planValue(g: Game, s: Seat): number {
  const plan = planOf(g, s)
  if (!plan) return 0
  let v = plan.state?.(g, s) ?? 0
  if (plan.under) for (const x of g.pl[s].area) { let u = 0; for (let i = 0; i < x.stack.length - 1; i++) u += plan.under(no(g, x.stack[i]), x); v += Math.min(3, u) }
  return v
}

/** How much player s wants to keep this card in hand, and how much it is worth in the trash. */
export function cardWorth(g: Game, s: Seat, c: number): { hand: number; trash: number; top: number; under: number } {
  const d = def(g, c), plan = planOf(g, s), n = d.no, same = g.pl[s].hand.filter(x => g.defs[x] === g.defs[c]).length
  return { hand: (d.kind === 'tamer' ? 1.6 : d.kind === 'option' ? 1.5 : 2.35 - (d.level ?? 3) * 0.25) + (plan?.hand?.[n] ?? 0) - (same > 1 ? 0.5 : 0), trash: plan?.trash?.[n] ?? 0, top: plan?.top?.[n] ?? 0, under: plan?.under?.(n, g.pl[s].area[0]) ?? 0 }
}
