import cardData from './data/cards.json' with { type: 'json' }
import { KW, KX } from './types.ts'
import type { CardDef, EffFrame, Ev, Frame, Game, LeaveTo, Mod, Mv, On, Pending, Perm, Player, PromptKind, Seat, Trigger, Where, WideMod } from './types.ts'

export const CARD_LIST = cardData as unknown as CardDef[]

// ---------- card scripts ----------

export interface Stats { dp: number; sa: number; kw: number; kx: number; ln: number; foe: number }   // ln = how many link cards it can have, foe = kinds of changes the opponent made
export interface Ctx { c: number; u: number; p: Seat; ev: Ev }
/** One step of an effect. It may ask a question, whose answer is in f.v at the next step. */
export type Step = (g: Game, f: EffFrame) => void | typeof AGAIN | typeof STOP
export const AGAIN = 1, STOP = 2
export interface Eff {
  on?: On                                   // trigger; none = [Main] effect activated by hand
  once?: number                             // times per turn
  /** Checked once, when the event happens. s = the permanent the event is about. */
  when?: (g: Game, x: Ctx, s?: Perm) => boolean
  /** "If ...": must hold when it activates. */
  cond?: (g: Game, x: Ctx) => boolean
  steps: Step[]
  saves?: boolean                           // it only keeps something from leaving
  always?: boolean                          // works wherever its card is by then
  share?: number                            // effects with the same number share their once per turn
}
/** A continuous effect. self = only changes its own Digimon. late = its condition reads DP or keywords. */
export interface Cont {
  self: boolean; late?: boolean
  on: (g: Game, src: Perm, tgt: Perm) => boolean
  dp?: (g: Game, src: Perm) => number; sa?: (g: Game, src: Perm) => number; kw?: number; ln?: number
}
export interface Script {
  top: Eff[]; inh: Eff[]                    // own effects and inherited effects
  main?: Eff; sec?: Eff; after?: Eff        // option [Main], [Security], and "[Security] at the end of the battle"
  cont: Cont[]; inhCont: Cont[]
  secDp?: (g: Game, src: Perm) => number    // continuous DP change for the owner's Security Digimon
  altEvo?: ((g: Game, base: Perm, into: CardDef) => number | null)[]   // digivolutions this Digimon grants
  reqs?: ((g: Game, base: Perm) => number | null)[]                    // extra ways to digivolve into this card
  noColor?: (g: Game, p: Seat) => boolean   // colour requirement waived
  upCont?: Cont[]; up?: Eff[]               // while face up in security
  trash?: Eff[]                             // while in the trash
  playLess?: ((g: Game, p: Seat, c: number) => number)[]                                      // its own play cost goes down
  evoLess?: { inh: boolean; f: (g: Game, base: Perm, into: CardDef) => number }[]  // digivolving this Digimon costs less
  assembly?: Assembly[]; dna?: Dna[]
  link?: Eff[]; linkCont?: Cont[]           // while it is a link card
  linkReqs?: { cost: number; test: (d: CardDef) => boolean }[]
  useMore?: ((g: Game, p: Seat) => number)[]                                       // its use cost goes up
  colorAlso?: string[]                      // these also meet its colour requirements
  succ?: (d: CardDef) => boolean            // <Succession>: which digivolution card lends its effects
  dnaAs?: { into: string[]; name?: string; level?: number }[]                      // counts as another card for DNA digivolution into these
  blastDna?: boolean                        // <Blast DNA Digivolve> from the hand
  blast?: boolean                           // <Blast Digivolve> from the hand
  reqCost?: Map<number, (g: Game, p: Seat) => number>                              // digivolution requirement number -> cost
}
/** Cards from the trash that go under the card when it is played, for a lower cost. diff = what has to be different about them. */
export interface Assembly { less: number; groups: { n: number; test: (d: CardDef) => boolean; diff?: (d: CardDef) => string }[] }
export interface Dna { cost: number; a: (d: CardDef) => boolean; b: (d: CardDef) => boolean }
export const BY_NO = new Map(CARD_LIST.map((c, i) => [c.no, i]))
const SCRIPTS: (Script | undefined)[] = CARD_LIST.map(() => undefined)
let compiler: (i: number) => Script
export const setCompiler = (f: (i: number) => Script) => { compiler = f }
/** Compiles on first use. Throws when the engine can't play the card yet. */
export const scriptOf = (i: number): Script => SCRIPTS[i] ??= compiler(i)
/** Filters that lasting player-wide effects refer to by number. */
export type PermPred = (g: Game, t: Perm, x: Ctx) => boolean
/** For WideMod.fl. late = it reads DP or keywords, so it's left out while those are being worked out for another card. */
export const FILTERS: { test: PermPred; late: boolean }[] = [{ test: () => true, late: false }]

// ---------- lookups ----------

export const opp = (p: Seat): Seat => (1 - p) as Seat
export const ownerOf = (g: Game, c: number): Seat => (c < g.split ? 0 : 1)
export const def = (g: Game, c: number): CardDef => CARD_LIST[g.defs[c]]
const scr = (g: Game, c: number): Script => scriptOf(g.defs[c])
export const topCard = (p: Perm) => p.stack[p.stack.length - 1]
export const topDef = (g: Game, p: Perm) => def(g, topCard(p))

/** A permanent in a battle area. */
export function perm(g: Game, uid: number): Perm | undefined {
  for (const pl of g.pl) for (const p of pl.area) if (p.uid === uid) return p
}
export const permOrRaise = (g: Game, uid: number): Perm | undefined =>
  perm(g, uid) ?? (g.pl[0].raise?.uid === uid ? g.pl[0].raise : g.pl[1].raise?.uid === uid ? g.pl[1].raise : undefined)
export const digimon = (g: Game, p: Seat): Perm[] => g.pl[p].area.filter(x => x.kind === 'D')

/** The digivolution card whose effects this Digimon has through <Succession>, or -1. */
function lent(g: Game, p: Perm): number {
  const f = scr(g, topCard(p)).succ
  if (f) for (let i = p.stack.length - 2; i >= 0; i--) if (f(def(g, p.stack[i]))) return p.stack[i]
  return -1
}
let depth = 0
/** What an unaffected Digimon leaves out: 1 = all effects of the opponent, 2 = those of their Digimon, 4 = their DP reductions. */
export function stats(g: Game, p: Perm): Stats {
  const s = calc(g, p, 0)
  if (!s.foe) return s
  const skip = (s.kw & KW.immune ? 1 : 0) | (s.kx & -KX.immuneDigimon ? 2 : 0) | (s.kx & -KX.foeNoMinus ? 4 : 0)
  return skip & s.foe ? calc(g, p, skip) : s
}
function calc(g: Game, p: Perm, skip: number): Stats {
  const n = p.stack.length - 1, d = def(g, p.stack[n])
  const s: Stats = { dp: d.dp ?? 0, sa: 1, kw: 0, kx: 0, ln: 1, foe: 0 }
  const out = (by: Seat | undefined, dig: boolean | undefined, less: boolean) => {
    if (by === undefined || by === p.owner) return false
    const k = 1 | (dig ? 2 : 0) | (less ? 4 : 0)
    s.foe |= k
    return (k & skip) !== 0
  }
  const add = (c: Cont, src: Perm) => {
    if ((c.late && depth > 1) || !c.on(g, src, p)) return
    const dp = c.dp ? c.dp(g, src) : 0
    if (src.owner !== p.owner && out(src.owner, src.kind === 'D', dp < 0)) return
    if (c.kw) addKw(s, c.kw)
    s.dp += dp
    if (c.sa) s.sa += c.sa(g, src)
    if (c.ln) s.ln += c.ln
  }
  const mod = (m: Mod, by: Seat | undefined) => { if (!out(by, m.d, m.t === 'dp' && m.v < 0)) addStat(s, m) }
  for (const m of p.mods) mod(m, m.by)
  if (g.pl[0].raise === p || g.pl[1].raise === p) return s
  depth++
  for (const m of g.pl[p.owner].wide) if (p.kind === 'D' && !(FILTERS[m.fl].late && depth > 1) && FILTERS[m.fl].test(g, p, m)) mod(m, m.p)
  const l0 = lent(g, p)
  if (l0 >= 0) for (const c of scr(g, l0).cont) if (c.self) add(c, p)
  for (let i = n; i >= 0; i--) {
    const x = scr(g, p.stack[i])
    for (const c of i === n ? x.cont : x.inhCont) if (c.self) add(c, p)
  }
  for (const c of p.links) {
    if (d.dp !== null) s.dp += def(g, c).linkDp ?? 0
    for (const k of scr(g, c).linkCont ?? []) if (k.self) add(k, p)
  }
  for (const pl of g.pl) for (const q of pl.area) {
    for (const l of q.links) for (const c of scr(g, l).linkCont ?? []) if (!c.self) add(c, q)
    for (const c of scr(g, topCard(q)).cont) if (!c.self) add(c, q)
    const k = lent(g, q)
    if (k >= 0) for (const c of scr(g, k).cont) if (!c.self) add(c, q)
    if (g.inhAura) for (let i = q.stack.length - 2; i >= 0; i--) for (const c of scr(g, q.stack[i]).inhCont) if (!c.self) add(c, q)
  }
  for (const c of g.up) {
    const l = scr(g, c).upCont
    if (l) { const src: Perm = { uid: -1, owner: ownerOf(g, c), kind: def(g, c).kind === 'digimon' ? 'D' : 'O', stack: [c], suspended: false, entered: 0, links: [], mods: [], used: [] }; for (const k of l) add(k, src) }
  }
  depth--
  if (s.sa < 0) s.sa = 0
  return s
}
function addStat(s: Stats, m: Mod) {
  if (m.t === 'dp') s.dp += m.v
  else if (m.t === 'sa') s.sa += m.v
  else addKw(s, m.v)
}
function addKw(s: Stats, k: number) { if (k < 0) s.kx |= -k; else s.kw |= k }
export const dpOf = (g: Game, p: Perm) => stats(g, p).dp
export const has = (g: Game, p: Perm, k: number) => (k < 0 ? stats(g, p).kx & -k : stats(g, p).kw & k) !== 0

export function securityDp(g: Game, p: Seat, c: number): number {
  let dp = def(g, c).dp ?? 0
  for (const m of g.pl[p].secMods) dp += m.v
  for (const q of g.pl[p].area) { const l = lent(g, q); dp += (scr(g, topCard(q)).secDp?.(g, q) ?? 0) + (l >= 0 ? scr(g, l).secDp?.(g, q) ?? 0 : 0) }
  return dp
}

// ---------- log and randomness ----------

/** hide = the seat that may not see the `card` of this event. */
export function log(g: Game, e: string, p: Seat, data?: Record<string, unknown>, hide?: Seat) {
  if (g.log) g.log.push({ n: g.log.length, e, p, ...data, ...(hide === undefined ? null : { hide }) })
}
export function rand(g: Game, n: number): number {
  let t = (g.rng = (g.rng + 0x6d2b79f5) | 0)
  t = Math.imul(t ^ (t >>> 15), t | 1)
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
  return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n)
}
export function shuffle(g: Game, a: number[]) {
  for (let i = a.length - 1; i > 0; i--) { const j = rand(g, i + 1); const x = a[i]; a[i] = a[j]; a[j] = x }
}

// ---------- questions ----------

export interface Ask { key: string; kind: PromptKind; text: string; opts: number[]; min?: number; max?: number; p?: Seat; src?: number }
/** Ask a player to pick from opts. Skipped when there is nothing to decide. */
export function ask(g: Game, f: Frame & { v: Record<string, number[]> }, a: Ask) {
  const max = Math.min(a.max ?? 1, a.opts.length), min = Math.min(a.min ?? 1, max)
  if (max === 0 || (min === a.opts.length && (a.kind !== 'order' || min === 1))) { f.v[a.key] = a.opts.slice(0, max); return }
  g.pend = { p: a.p ?? ('p' in f ? f.p : g.tp), kind: a.kind, text: a.text, src: a.src ?? ('c' in f ? f.c : -1), opts: a.opts, min, max, chosen: [], key: a.key }
}

// ---------- triggers ----------

/** Effects that come with a keyword. Triggers refer to them with w = 'key'. */
export const KEY = { retaliation: 0, raid: 1, alliance: 2, fortitude: 3, vortex: 4, evade: 5, barrier: 6, armorPurge: 7, scapegoat: 8, execute: 9, ascension: 10, assembly: 11, blast: 12, engage: 13, executeEnd: 14, endMemory: 15, blastDna: 16 } as const
const others = (g: Game, x: { u: number; p: Seat }) => digimon(g, x.p).filter(q => q.uid !== x.u)
const raidTargets = (g: Game, p: Seat) => {
  const l = digimon(g, opp(p)).filter(q => !q.suspended), dp = l.map(q => dpOf(g, q)), max = Math.max(...dp)
  return l.filter((_, i) => dp[i] === max)
}
const KEYS: Eff[] = [
  { on: 'deletion', steps: [(g, f) => { const t = perm(g, f.ev.target!); if (t) leave(g, [t], { by: f.p }) }] },
  { steps: [
    (g, f) => ask(g, f, { key: 't', kind: 'perm', text: 'Raid: switch the attack to this Digimon?', opts: raidTargets(g, f.p).map(q => q.uid), min: 0 }),
    (g, f) => { if (f.v.t.length) switchAttack(g, f.v.t[0]) },
  ] },
  { steps: [
    (g, f) => ask(g, f, { key: 't', kind: 'perm', text: 'Alliance: suspend another Digimon to add its DP?', opts: others(g, f).filter(q => !q.suspended && !has(g, q, KW.noSuspend)).map(q => q.uid), min: 0 }),
    (g, f) => {
      const t = f.v.t.length ? perm(g, f.v.t[0]) : undefined, me = perm(g, f.u)
      if (!t || !me) return
      addMod(g, me, 'dp', dpOf(g, t), -1); addMod(g, me, 'sa', 1, -1); suspend(g, t)
    },
  ] },
  { on: 'deletion', steps: [(g, f) => { if (canPlay(g, f.p, f.c) && fromTrash(g, f.c)) enter(g, f.c, 0, f.p) }] },
  { steps: [
    (g, f) => ask(g, f, { key: 't', kind: 'perm', text: 'Vortex: attack a Digimon?', min: 0,
      opts: perm(g, f.u) && !perm(g, f.u)!.suspended && !(stats(g, perm(g, f.u)!).kw & (KW.noAttack | KW.noSuspend)) ? attackTargets(g, perm(g, f.u)!).filter(t => t >= 0) : [] }),
    (g, f) => { if (f.v.t.length) startAttack(g, f.u, f.v.t[0]) },
  ] },
  { steps: [(g, f) => { const t = perm(g, f.ev.uid!); if (t && !t.suspended) { suspend(g, t); save(g, t.uid) } }] },
  { steps: [(g, f) => { if (g.pl[f.p].sec.length) { trashSecurity(g, f.p, f.p); save(g, f.ev.uid!) } }] },
  { steps: [(g, f) => {
    const t = perm(g, f.ev.uid!)
    if (!t || t.stack.length < 2) return
    const c = t.stack.pop()!
    log(g, 'trashTop', t.owner, { uid: t.uid, card: c })
    toTrash(g, c)
    overflow(g, c)
    save(g, t.uid)
  }] },
  { steps: [
    (g, f) => ask(g, f, { key: 't', kind: 'perm', text: 'Scapegoat: delete which Digimon instead?', opts: others(g, f).map(q => q.uid) }),
    (g, f) => { const t = f.v.t.length ? perm(g, f.v.t[0]) : undefined; if (t) leave(g, [t], { by: f.p }) },
    (g, f) => { if (f.v.gone?.length) save(g, f.ev.uid!) },
  ] },
  { steps: [
    (g, f) => {
      const me = perm(g, f.u), s = me && stats(g, me)
      ask(g, f, { key: 't', kind: 'attack', text: 'Execute: attack, then delete this Digimon?', min: 0,
        opts: me && canAttack(g, me, s!) ? [...s!.kw & KW.noAttackPlayer ? [] : [-1], ...s!.kw & KW.noAttackDigimon ? [] : digimon(g, opp(f.p)).map(q => q.uid)] : [] })
    },
    (g, f) => { if (f.v.t.length && startAttack(g, f.u, f.v.t[0])) attackOf(g)!.v.ex = [1] },
  ] },
  { on: 'deletion', steps: [
    (g, f) => ask(g, f, { key: 't', kind: 'choice', text: 'Ascension: put this card on top of your security?', opts: [1, 0] }),
    (g, f) => { if (f.v.t[0] && fromTrash(g, f.c)) { g.pl[f.p].sec.push(f.c); log(g, 'toSecurity', f.p, { card: f.c }); fire(g, 'secAdded', { owner: f.p, by: f.p }) } },
  ] },
  // Playing a card with Assembly. ev.target = which one, ev.by = the cost.
  { steps: [
    (g, f) => { f.v.m = [] },
    (g, f) => pickMaterial(g, f, f.c, f.ev.target!, 'm'),
    (g, f) => {
      const p = f.p
      removeFrom(g.limbo, f.c)
      enter(g, f.c, f.ev.by!, -1, false, f.v.m)
      memory(g, p, -f.ev.by!)
    },
  ] },
  { steps: [
    (g, f) => ask(g, f, { key: 't', kind: 'perm', text: `Blast Digivolve into ${def(g, f.c).name}: choose a Digimon`, opts: blastBases(g, f.p, f.c).map(q => q.uid) }),
    (g, f) => { const t = f.v.t.length ? perm(g, f.v.t[0]) : undefined; if (t && removeFrom(g.pl[f.p].hand, f.c)) digivolve(g, t, f.c, 0, f.p) },
  ] },
  { steps: [
    (g, f) => { const me = perm(g, f.u); ask(g, f, { key: 't', kind: 'attack', text: 'Engage: attack?', min: 0, opts: me && canAttack(g, me) ? attackTargets(g, me) : [] }) },
    (g, f) => { if (f.v.t.length) startAttack(g, f.u, f.v.t[0]) },
  ] },
  { steps: [(g, f) => { const me = perm(g, f.u); if (me) leave(g, [me], { by: f.p }) }] },
  { always: true, steps: [(g, f) => memory(g, f.p, f.ev.by!)] },
  { steps: [
    (g, f) => ask(g, f, { key: 't', kind: 'perm', text: `Blast DNA digivolve into ${def(g, f.c).name}: choose a Digimon`, opts: [...new Set(blastPairs(g, f.p, f.c).map(q => q[0].uid))] }),
    (g, f) => ask(g, f, { key: 'h', kind: 'card', text: 'Choose the other card from your hand', opts: blastPairs(g, f.p, f.c).filter(q => q[0].uid === f.v.t[0]).map(q => q[1]) }),
    (g, f) => { if (f.v.h?.length) ask(g, f, { key: 'k', kind: 'choice', text: `Which card goes on top?\n${def(g, f.v.h[0]).name}\n${topDef(g, perm(g, f.v.t[0])!).name}`, opts: [10, 11] }) },
    (g, f) => {
      const t = perm(g, f.v.t[0] ?? -1), m = f.v.h?.[0]
      if (!t || m === undefined || !removeFrom(g.pl[f.p].hand, f.c)) return
      removeFrom(g.pl[f.p].hand, m)
      log(g, 'reveal', f.p, { cards: [m, f.c] })
      const x: Perm = { uid: g.nextUid++, owner: f.p, kind: 'D', stack: [m], suspended: false, entered: 0, links: [], mods: [], used: [] }
      g.pl[f.p].area.push(x)
      dnaDigivolve(g, f.v.k[0] === 10 ? x : t, f.v.k[0] === 10 ? t : x, f.c, 0, f.p)
    },
  ] },
]
/** A Digimon and a card in the hand that <Blast DNA Digivolve> can use. */
function blastPairs(g: Game, p: Seat, c: number): [Perm, number][] {
  const [a, b] = def(g, c).blastDna!, is = (d: CardDef, n: string) => d.name === n || !!d.aka?.includes(n), out: [Perm, number][] = []
  for (const x of digimon(g, p)) if (!has(g, x, KW.noDigivolve)) for (const d of asDna(g, x, c)) for (const m of g.pl[p].hand)
    if (m !== c && ((is(d, a) && is(def(g, m), b)) || (is(d, b) && is(def(g, m), a))) && scr(g, c).dna?.some(r => (r.a(d) && r.b(def(g, m))) || (r.b(d) && r.a(def(g, m)))) && !out.some(o => o[0] === x && o[1] === m)) out.push([x, m])
  return out
}
/** May this player's effects play this card? */
export const canPlay = (g: Game, p: Seat, c: number) => { const k = def(g, c).kind; return !(g.pl[p].noPlay[k === 'tamer' ? 1 : 0] >= g.turn) }
/** Is this effect the effect of a Digimon? [Security] effects of Digimon cards are (15-2). */
export const ofDigimon = (g: Game, x: { c: number; u: number; w: Where }): boolean => {
  if (x.w === 'main') return false
  const q = permOrRaise(g, x.u)
  return q ? q.kind === 'D' : def(g, x.c).kind === 'digimon' || def(g, x.c).kind === 'egg'
}
const blastBases = (g: Game, p: Seat, c: number) => digimon(g, p).filter(x => !has(g, x, KW.noDigivolve) && evoCost(g, x, c) !== null)
/** One step that repeats until all cards for the Assembly are chosen and taken from the trash. */
export function pickMaterial(g: Game, f: EffFrame, c: number, which: number, key: string): void | typeof AGAIN {
  const a = scr(g, c).assembly![which], p = ownerOf(g, c), got = f.v[key]
  if (f.v.pick) { const m = f.v.pick[0]; delete f.v.pick; fromTrash(g, m); g.limbo.push(m); got.push(m) }
  let i = 0, before = 0
  while (i < a.groups.length && got.length >= before + a.groups[i].n) before += a.groups[i++].n
  if (i === a.groups.length) { for (const m of got) removeFrom(g.limbo, m); return }
  const seen: string[] = [], opts = g.pl[p].trash.filter(m => {
    if (!fits(g, a, [...got, m], g.pl[p].trash.filter(x => x !== m)) || seen.includes(def(g, m).no)) return false
    seen.push(def(g, m).no)
    return true
  })
  ask(g, f, { key: 'pick', kind: 'card', text: `Assembly: choose card ${got.length + 1} of ${a.groups.reduce((n, q) => n + q.n, 0)}`, opts })
  return AGAIN
}
/** Can the Assembly be completed with these cards already chosen and these left? */
function fits(g: Game, a: Assembly, got: number[], left: number[]): boolean {
  let at = 0
  const rest: { n: number; i: number; used: string[] }[] = []
  for (let i = 0; i < a.groups.length; i++) {
    const q = a.groups[i], mine = got.slice(at, at + q.n), used: string[] = []
    at += q.n
    for (const m of mine) { const d = def(g, m); if (!q.test(d)) return false; if (q.diff) { const k = q.diff(d); if (used.includes(k)) return false; used.push(k) } }
    if (mine.length < q.n) rest.push({ n: q.n - mine.length, i, used })
  }
  const fill = (r: number, n: number, pool: number[], used: string[]): boolean => {
    if (r === rest.length) return true
    if (n === 0) return fill(r + 1, rest[r + 1]?.n ?? 0, pool, rest[r + 1]?.used ?? [])
    const q = a.groups[rest[r].i], ok = pool.filter(m => q.test(def(g, m)) && !(q.diff && used.includes(q.diff(def(g, m)))))
    if (r === rest.length - 1) return (q.diff ? new Set(ok.map(m => q.diff!(def(g, m)))).size : ok.length) >= n
    const tried = new Set<number>()
    return ok.some(m => { const d = g.defs[m]; if (tried.has(d)) return false; tried.add(d); return fill(r, n - 1, pool.filter(x => x !== m), q.diff ? [...used, q.diff(def(g, m))] : used) })
  }
  return fill(0, rest[0]?.n ?? 0, left, rest[0]?.used ?? [])
}
/** Which Assemblies of a card can be done now. */
export const assemblies = (g: Game, c: number): number[] =>
  (scr(g, c).assembly ?? []).flatMap((a, i) => (fits(g, a, [], g.pl[ownerOf(g, c)].trash) ? [i] : []))
function effOf(g: Game, t: { c: number; e: number; w: Where }): Eff {
  if (t.w === 'key') return KEYS[t.e]
  const s = scr(g, t.c)
  return t.w === 'top' ? s.top[t.e] : t.w === 'inh' ? s.inh[t.e] : t.w === 'main' ? s.main! : t.w === 'sec' ? s.sec! : t.w === 'up' ? s.up![t.e] : t.w === 'link' ? s.link![t.e] : t.w === 'trash' ? s.trash![t.e] : s.after!
}
const onceKey = (x: Eff, t: { c: number; e: number; w: Where }) => t.c * 128 + (x.share ?? t.e) * 8 + (t.w === 'inh' ? 1 : t.w === 'up' ? 2 : t.w === 'trash' ? 3 : t.w === 'link' ? 4 : 0)
const usedUp = (p: { used: number[] }, x: Eff, t: { c: number; e: number; w: Where }) => {
  if (!x.once) return false
  const k = onceKey(x, t)
  let n = 0
  for (const u of p.used) if (u === k) n++
  return n >= x.once
}

/** An "If ..." counts when the effect activates, not when it triggers (Q7190). These are asked about at once, or look at a Digimon that is about to be gone. */
const early = (on: On) => on === 'would' || on === 'counter' || on === 'deletion' || on === 'discarded'
function collect(g: Game, p: Perm, on: On, ev: Ev, subj: Perm | undefined, out = g.trig) {
  const n = p.stack.length - 1
  if (on === 'evo' && has(g, p, KX.noEvoFx)) return
  for (let i = n; i >= 0; i--) {
    const c = p.stack[i], s = scr(g, c), list = i === n ? s.top : s.inh
    for (let e = 0; e < list.length; e++) {
      const x = list[e]
      if (x.on !== on) continue
      const t: Trigger = { c, u: p.uid, e, w: i === n ? 'top' : 'inh', p: p.owner, ev }
      if (usedUp(p, x, t) || (x.when && !x.when(g, t, subj)) || (x.cond && early(on) && !x.cond(g, t))) continue
      out.push(t)
    }
  }
  const l = lent(g, p)
  if (l >= 0) scr(g, l).top.forEach((x, e) => {
    const t: Trigger = { c: l, u: p.uid, e, w: 'top', p: p.owner, ev }
    if (x.on === on && !usedUp(p, x, t) && (!x.when || x.when(g, t, subj)) && (!x.cond || !early(on) || x.cond(g, t))) out.push(t)
  })
  for (const c of p.links) {
    const list = scr(g, c).link
    if (!list || (on === 'linking' && c !== ev.c)) continue
    list.forEach((x, e) => {
      const t: Trigger = { c, u: p.uid, e, w: 'link', p: p.owner, ev }
      if (x.on === on && !usedUp(p, x, t) && (!x.when || x.when(g, t, subj)) && (!x.cond || !early(on) || x.cond(g, t))) out.push(t)
    })
  }
}
/** Effects of cards that are not in play. */
function collectFrom(g: Game, cards: number[], w: 'up' | 'trash', on: On, ev: Ev, subj?: Perm) {
  for (const c of cards) {
    const list = scr(g, c)[w]
    if (list) list.forEach((x, e) => {
      const t: Trigger = { c, u: -1, e, w, p: ownerOf(g, c), ev }
      if (x.on === on && !usedUp({ used: g.usedUp }, x, t) && (!x.when || x.when(g, t, subj)) && (!x.cond || !early(on) || x.cond(g, t))) g.trig.push(t)
    })
  }
}
const keyTrig = (g: Game, p: Perm, e: number, ev: Ev): Trigger => ({ c: topCard(p), u: p.uid, e, w: 'key', p: p.owner, ev })
/** Something happened. Collects what triggers: on one permanent if `only` is given, else on everything in play. */
export function fire(g: Game, on: On, ev: Ev, subj?: Perm, only?: Perm) {
  if (only) { collect(g, only, on, ev, subj); return }
  for (const pl of g.pl) for (const p of pl.area) collect(g, p, on, ev, subj)
  if (g.up.length) collectFrom(g, g.up, 'up', on, ev, subj)
  if (g.trashFx) for (const pl of g.pl) collectFrom(g, pl.trash, 'trash', on, ev, subj)
}
function stillValid(g: Game, t: Trigger): boolean {
  const x = effOf(g, t)
  if (x.always) return true
  if (x.on === 'deletion' || x.on === 'discarded') return g.pl[ownerOf(g, t.c)].trash.includes(t.c)      // gone from there, it can't activate any more (Q6396, Q6819)
  if (t.w === 'up' || t.w === 'trash') return (t.w === 'up' ? g.up : g.pl[t.p].trash).includes(t.c) && !usedUp({ used: g.usedUp }, x, t)
  const p = perm(g, t.u)
  if (!p) return false
  if (x.on === 'evo' && has(g, p, KX.noEvoFx)) return false
  if (t.w === 'link' ? !p.links.includes(t.c) : t.w === 'inh' ? topCard(p) === t.c || !p.stack.includes(t.c) : topCard(p) !== t.c && lent(g, p) !== t.c) return false
  return !usedUp(p, x, t)
}
/** Its "If ..." holds right now. */
const ready = (g: Game, t: Trigger): boolean => { const x = effOf(g, t); return early(x.on!) || !x.cond || x.cond(g, t) }

/** Effects with one timing that another effect may use now. */
export function usableEffects(g: Game, p: Perm, on: On, by: Seat): Trigger[] {
  const out: Trigger[] = [], ev: Ev = { uid: p.uid, owner: p.owner, by }, l = lent(g, p)
  if (on === 'evo' && has(g, p, KX.noEvoFx)) return out
  const from = (c: number, w: 'top' | 'inh') => scr(g, c)[w].forEach((x, e) => { const t: Trigger = { c, u: p.uid, e, w, p: by, ev }; if (x.on === on && !usedUp(p, x, t) && (!x.cond || x.cond(g, t))) out.push(t) })
  p.stack.forEach(c => from(c, c === topCard(p) ? 'top' : 'inh'))
  if (l >= 0) from(l, 'top')
  return out
}

// ---------- changes to the game ----------

export function memory(g: Game, p: Seat, n: number) {
  const before = g.mem
  g.mem = Math.max(-10, Math.min(10, g.mem + (p === g.tp ? n : -n)))
  if (g.log && g.mem !== before) log(g, 'memory', p, { value: g.tp === 0 ? g.mem : -g.mem || 0, delta: n })
}
export function draw(g: Game, p: Seat, n: number): number {
  const pl = g.pl[p]
  let k = 0
  for (; k < n && pl.deck.length; k++) { const c = pl.deck.pop()!; pl.hand.push(c); log(g, 'draw', p, { card: c }, opp(p)) }
  return k
}
export function mill(g: Game, p: Seat, n: number) {
  const pl = g.pl[p]
  for (let i = 0; i < n && pl.deck.length; i++) toTrash(g, pl.deck.pop()!)
}
export function toTrash(g: Game, c: number) { const p = ownerOf(g, c); g.pl[p].trash.push(c); log(g, 'trash', p, { card: c }) }
/** secret: the opponent does not get to see which card it was. */
export function toHand(g: Game, c: number, secret = false) {
  const p = ownerOf(g, c)
  if (def(g, c).kind === 'egg') { g.pl[p].eggs.unshift(c); return }
  g.pl[p].hand.push(c)
  log(g, 'toHand', p, { card: c }, secret ? opp(p) : undefined)
}
export function removeFrom(a: number[], c: number): boolean {
  const i = a.indexOf(c)
  if (i < 0) return false
  a.splice(i, 1)
  return true
}
/** Takes a card out of the trash. Its effects that were waiting there can't activate any more, not even if it comes back. */
export function fromTrash(g: Game, c: number): boolean {
  if (!removeFrom(g.pl[ownerOf(g, c)].trash, c)) return false
  const stays = (t: Trigger) => t.c !== c || !(effOf(g, t).on === 'deletion' || effOf(g, t).on === 'discarded')
  g.trig = g.trig.filter(stays)
  for (const f of g.stack) if (f.k === 'trigs' && f.list.some(t => !stays(t))) { f.list = f.list.filter(stays); delete f.v.o }
  return true
}
export function recover(g: Game, p: Seat, n: number) {
  const pl = g.pl[p]
  let k = 0
  for (; k < n && pl.deck.length; k++) { pl.sec.push(pl.deck.pop()!); log(g, 'toSecurity', p) }
  if (k && g.turn) fire(g, 'secAdded', { owner: p })
}
/** Takes a security card off the stack. It is no longer face up. */
export function popSec(g: Game, p: Seat, bottom = false): number | undefined {
  const c = bottom ? g.pl[p].sec.shift() : g.pl[p].sec.pop()
  if (c !== undefined && g.up.length) removeFrom(g.up, c)
  return c
}
export function hatch(g: Game, p: Seat): boolean {
  const pl = g.pl[p]
  if (pl.raise || !pl.eggs.length) return false
  const c = pl.eggs.pop()!
  pl.raise = { uid: g.nextUid++, owner: p, kind: 'D', stack: [c], suspended: false, entered: 0, links: [], mods: [], used: [] }
  log(g, 'hatch', p, { uid: pl.raise.uid, card: c })
  return true
}
/** Trashes the top n security cards at the same time. */
export function trashSecurity(g: Game, p: Seat, by: number, n = 1): number {
  const cards: number[] = []
  while (cards.length < n && g.pl[p].sec.length) {
    const c = popSec(g, p)!
    log(g, 'securityTrash', p, { card: c })
    g.pl[p].trash.push(c)
    cards.push(c)
  }
  if (cards.length) fire(g, 'secRemoved', { owner: p, by, cards })
  return cards.length
}
export function suspend(g: Game, p: Perm) {
  if (p.suspended) return
  p.suspended = true
  log(g, 'suspend', p.owner, { uid: p.uid })
  fire(g, 'anySuspended', { uid: p.uid, owner: p.owner }, p)
}
export function unsuspend(g: Game, p: Perm) {
  if (!p.suspended) return
  p.suspended = false
  log(g, 'unsuspend', p.owner, { uid: p.uid })
  fire(g, 'anyUnsuspended', { uid: p.uid, owner: p.owner }, p)
}
export function addMod(g: Game, p: Perm, t: Mod['t'], v: number, until: number, by: Seat = p.owner, d = false) {
  p.mods.push(by === p.owner ? { t, v, until } : { t, v, until, by, d })
  if (t === 'dp' && v < 0) g.neg = true
  log(g, 'buff', p.owner, { uid: p.uid, kind: t, value: v, until })
}
/** Number of the turn in which seat's next turn ends. */
export const nextTurnOf = (g: Game, p: Seat) => g.turn + (p === g.tp ? 2 : 1)

/** Put a card into the battle area. The caller has already taken it out of its old zone. by = player whose effect did it, -1 = normal play. */
export function enter(g: Game, c: number, cost: number, by: number = -1, noOnPlay = false, under: number[] = []): Perm {
  const p = ownerOf(g, c), k = def(g, c).kind
  const x: Perm = { uid: g.nextUid++, owner: p, kind: k === 'tamer' ? 'T' : k === 'option' ? 'O' : 'D', stack: [...under.slice().reverse(), c], suspended: false, entered: g.turn, links: [], mods: [], used: [] }
  g.pl[p].area.push(x)
  log(g, 'play', p, { uid: x.uid, card: c, cost })
  const ev: Ev = { uid: x.uid, owner: p, by }
  if (!noOnPlay) fire(g, 'play', ev, x, x)
  if (k !== 'option') fire(g, 'anyPlayed', ev, x)
  return x
}

/** Play a Digimon into the empty breeding area. Nothing triggers there. */
export function enterRaise(g: Game, c: number, cost: number) {
  const p = ownerOf(g, c)
  g.pl[p].raise = { uid: g.nextUid++, owner: p, kind: 'D', stack: [c], suspended: false, entered: g.turn, links: [], mods: [], used: [] }
  log(g, 'play', p, { uid: g.pl[p].raise!.uid, card: c, cost, breeding: true })
}
/** Start removing permanents. Effects that prevent it get their chance first. The effect that asked finds the uids that really left in f.v.gone. */
export function leave(g: Game, perms: Perm[], o: { to?: LeaveTo; cause?: 'battle' | 'effect' | 'zero'; by?: number; foes?: Perm[] }) {
  const src = g.stack[g.stack.length - 1]
  if (perms.length) g.stack.push({ k: 'leave', d: src?.k === 'eff' && ofDigimon(g, src), pc: 0, uids: perms.map(p => p.uid), to: o.to ?? 'trash', cause: o.cause ?? 'effect', by: o.by ?? -1, foes: (o.foes ?? []).map(p => p.uid), list: [], v: { saved: [], no: [], tried: [] } })
}
type LeaveFrame = Extract<Frame, { k: 'leave' }>
export const leaving = (g: Game): LeaveFrame | undefined => { for (let i = g.stack.length - 1; i >= 0; i--) { const f = g.stack[i]; if (f.k === 'leave') return f } }
/** Called by a preventing effect. */
export function save(g: Game, uid: number) {
  for (let i = g.stack.length - 1; i >= 0; i--) { const f = g.stack[i]; if (f.k === 'leave' && f.uids.includes(uid)) { f.v.saved.push(uid); return } }
}
function protectedFrom(g: Game, p: Perm, f: LeaveFrame): boolean {
  if (f.cause === 'zero') return false
  const { kw, kx } = stats(g, p)
  if (f.cause === 'battle') return (kw & KW.noBattleDelete) !== 0
  if (f.by === opp(p.owner) && (kw & KW.immune || (f.d && kx & -KX.immuneDigimon))) return true
  if (kx & -KX.foeNoReturn && f.by === opp(p.owner) && ['hand', 'deckTop', 'deckBottom'].includes(f.to)) return true
  return (kw & (f.to === 'trash' ? KW.noEffectDelete : KW.noReturn)) !== 0
}
function preventers(g: Game, f: LeaveFrame, seat: Seat): Trigger[] {
  const out: Trigger[] = []
  for (const uid of f.uids) {
    const p = perm(g, uid)
    if (!p) continue
    const saved = f.v.saved.includes(uid)
    const ev: Ev = { uid, owner: p.owner, cause: f.cause, by: f.by, target: f.to === 'trash' ? 1 : 0 }, l: Trigger[] = []
    for (const q of g.pl[seat].area) collect(g, q, 'would', ev, p, l)
    // The rest has triggered all the same, so <Decode> still works after <Evade> (Q6789).
    out.push(...(saved ? l.filter(t => !effOf(g, t).saves) : l))
    if (saved || p.owner !== seat || f.to !== 'trash') continue
    const kw = stats(g, p).kw
    if (kw & KW.evade && !p.suspended) out.push(keyTrig(g, p, KEY.evade, ev))
    if (kw & KW.barrier && f.cause === 'battle' && g.pl[seat].sec.length) out.push(keyTrig(g, p, KEY.barrier, ev))
    if (kw & KW.armorPurge && p.stack.length > 1) out.push(keyTrig(g, p, KEY.armorPurge, ev))
    if (kw & KW.scapegoat && f.by !== seat && digimon(g, seat).length > 1) out.push(keyTrig(g, p, KEY.scapegoat, ev))
  }
  return out.filter(t => !f.v.tried.includes(tryKey(t)))
}
const tryKey = (t: Trigger) => (t.ev.uid! * 1000 + t.c) * 64 + t.e * 4 + (t.w === 'key' ? 2 : t.w === 'inh' ? 1 : t.w === 'link' ? 3 : 0)
function leaveStep(g: Game, f: LeaveFrame) {
  if (f.pc === 0) {
    f.uids = f.uids.filter(u => { const p = perm(g, u); return p && !protectedFrom(g, p, f) })
    f.pc = 1
  }
  if (f.v.o) {                                   // an answer came back
    const o = f.v.o
    delete f.v.o
    if (o.length) { const t = f.list[o[0]]; f.v.tried.push(tryKey(t)); start(g, t); return }
    f.v.no.push(f.v.seat[0])
  }
  for (const seat of [g.tp, opp(g.tp)]) {
    if (f.v.no.includes(seat)) continue
    f.list = preventers(g, f, seat)
    if (!f.list.length) continue
    f.v.seat = [seat]
    ask(g, f, { key: 'o', kind: 'would', text: 'Use an effect before it leaves?', opts: f.list.map((_, i) => i), min: 0, p: seat, src: f.list[0].c })
    return
  }
  g.stack.pop()
  const gone: Perm[] = []
  for (const u of f.uids) { const p = perm(g, u); if (p && !f.v.saved.includes(u)) gone.push(p) }
  const below = g.stack[g.stack.length - 1]
  if (below?.k === 'eff') {
    (below.v.gone ??= []).push(...gone.map(p => p.uid))
    below.v.goneLevel = gone.map(p => topDef(g, p).level ?? 0)
    below.v.goneDp = gone.map(p => dpOf(g, p))
  }
  const evs = gone.map((p): Ev => ({ uid: p.uid, owner: p.owner, cause: f.cause, by: f.by, c: topCard(p) }))
  if (f.to === 'trash') gone.forEach((p, i) => {
    collect(g, p, 'deletion', evs[i], p)
    const { kw, kx } = stats(g, p), foe = f.foes[f.uids.indexOf(p.uid)]
    if (f.cause === 'battle' && foe !== undefined && kw & KW.retaliation) g.trig.push(keyTrig(g, p, KEY.retaliation, { ...evs[i], target: foe }))
    if (kx & -KX.ascension) g.trig.push(keyTrig(g, p, KEY.ascension, evs[i]))
    if (kw & KW.fortitude && p.stack.length > 1) g.trig.push(keyTrig(g, p, KEY.fortitude, evs[i]))
  })
  for (const p of gone) {
    const a = g.pl[p.owner].area
    a.splice(a.indexOf(p), 1)
    const top = topCard(p), under = p.stack.slice(0, -1)
    log(g, f.to === 'trash' ? 'delete' : 'leave', p.owner, { uid: p.uid, card: top, cause: f.cause, to: f.to })
    const pl = g.pl[p.owner]
    pl.trash.push(...under, ...p.links)
    const egg = def(g, top).kind === 'egg'
    if (f.to === 'trash') pl.trash.push(top)
    else if (egg) pl.eggs.unshift(top)
    else if (f.to === 'hand') toHand(g, top)
    else if (f.to === 'deckTop') pl.deck.push(top)
    else if (f.to === 'deckBottom') pl.deck.unshift(top)
    else { pl.sec.push(top); fire(g, 'secAdded', { owner: p.owner, by: f.by }) }
    for (const c of [...p.stack, ...p.links]) overflow(g, c)
  }
  if (f.to === 'trash') gone.forEach((p, i) => {
    fire(g, 'anyDeleted', evs[i], p)
    const w = f.cause === 'battle' ? perm(g, f.foes[f.uids.indexOf(p.uid)]) : undefined
    const at = attackOf(g)
    if (w && at?.a === w.uid && has(g, w, KW.piercing)) at.v.pw = [1]
    if (w) fire(g, 'battleWon', { uid: w.uid, owner: w.owner, target: p.uid, c: topCard(p) }, w)
  })
}

/** <Overflow>: an ACE card left the field, or the place under a card. */
export function overflow(g: Game, c: number) { const n = def(g, c).overflow; if (n) { log(g, 'overflow', ownerOf(g, c), { card: c }); memory(g, ownerOf(g, c), -n) } }
/** An effect trashes a digivolution card. */
export function trashUnderCard(g: Game, p: Perm, c: number) {
  removeFrom(p.stack, c)
  g.pl[p.owner].trash.push(c)
  log(g, 'trashUnder', p.owner, { uid: p.uid, card: c })
  overflow(g, c)
  scr(g, c).inh.forEach((x, e) => { const t: Trigger = { c, u: p.uid, e, w: 'inh', p: p.owner, ev: { uid: p.uid, owner: p.owner } }; if (x.on === 'discarded' && (!x.when || x.when(g, t, p)) && (!x.cond || x.cond(g, t))) g.trig.push(t) })
}
export function trashLink(g: Game, p: Perm, c: number) {
  if (!removeFrom(p.links, c)) return
  g.pl[p.owner].trash.push(c)
  log(g, 'trashLink', p.owner, { uid: p.uid, card: c })
  overflow(g, c)
}
/** What linking this card to a Digimon costs, or null. */
export function linkCost(g: Game, p: Perm, c: number): number | null {
  let best: number | null = null
  if (p.kind === 'D' && topCard(p) !== c) for (const r of scr(g, c).linkReqs ?? []) if (r.test(topDef(g, p)) && (best === null || r.cost < best)) best = r.cost
  return best
}
/** Put a card, already taken from its place, sideways into a Digimon. Over the limit, the oldest link cards go. */
export function link(g: Game, p: Perm, c: number, cost: number, by: number = -1) {
  g.linked = true
  log(g, 'link', p.owner, { uid: p.uid, card: c, cost })
  const raise = g.pl[p.owner].raise === p, max = raise ? 1 : stats(g, p).ln
  while (p.links.length >= max && p.links.length) trashLink(g, p, p.links[0])
  p.links.push(c)
  if (raise) return
  const ev: Ev = { uid: p.uid, owner: p.owner, by, c }
  fire(g, 'linking', ev, p, p)
  fire(g, 'anyLinked', ev, p)
}
/** Rule check: link cards whose requirement is no longer met, or too many of them (17-1-3-2). */
function badLinks(g: Game): boolean {
  let some = false, any = false
  for (const pl of g.pl) for (const p of pl.raise ? [...pl.area, pl.raise] : pl.area) {
    for (const c of p.links.slice()) if (linkCost(g, p, c) === null) { trashLink(g, p, c); some = true }
    for (const max = p.links.length > 1 && p !== pl.raise ? stats(g, p).ln : 1; p.links.length > max;) { trashLink(g, p, p.links[0]); some = true }
    if (p.links.length) any = true
  }
  g.linked = any
  return some
}
export function deDigivolve(g: Game, p: Perm, n: number) {
  for (let i = 0; i < n && p.stack.length > 1 && (topDef(g, p).level ?? 0) > 3; i++) {
    const c = p.stack.pop()!
    g.pl[p.owner].trash.push(c)
    log(g, 'trashTop', p.owner, { uid: p.uid, card: c })
    overflow(g, c)
  }
}
/** Digivolve. The card is already out of its old zone and any cost is paid. */
export function digivolve(g: Game, x: Perm, c: number, cost: number, by: number = -1) {
  const raise = g.pl[x.owner].raise === x
  x.stack.push(c)
  x.kind = 'D'
  log(g, 'digivolve', x.owner, { uid: x.uid, card: c, cost })
  draw(g, x.owner, 1)
  if (raise) return
  const ev: Ev = { uid: x.uid, owner: x.owner, by }
  fire(g, 'evo', ev, x, x)
  fire(g, 'anyEvo', ev, x)
}

/** Two Digimon become one new Digimon, a's cards above b's. */
export function dnaDigivolve(g: Game, a: Perm, b: Perm, c: number, cost: number, by: number = -1): Perm {   // by = player whose effect did it
  for (const q of [a, b]) for (const l of q.links.slice()) trashLink(g, q, l)
  const area = g.pl[a.owner].area, x: Perm = { uid: g.nextUid++, owner: a.owner, kind: 'D', stack: [...b.stack, ...a.stack, c], suspended: false, entered: 0, links: [], mods: [], used: [] }
  area.splice(area.indexOf(a), 1); area.splice(area.indexOf(b), 1); area.push(x)
  log(g, 'dna', a.owner, { uid: x.uid, from: [a.uid, b.uid], card: c, cost })
  draw(g, a.owner, 1)
  const ev: Ev = { uid: x.uid, owner: x.owner, by, dna: true }
  fire(g, 'evo', ev, x, x)
  fire(g, 'anyEvo', ev, x)
  return x
}
/** What a Digimon counts as when it DNA digivolves into card c. */
function asDna(g: Game, x: Perm, c: number): CardDef[] {
  const d = topDef(g, x), l = lent(g, x), into = def(g, c).name
  return [d, ...[...scr(g, topCard(x)).dnaAs ?? [], ...(l >= 0 ? scr(g, l).dnaAs ?? [] : [])].filter(a => a.into.includes(into)).map(a => ({ ...d, name: a.name ?? d.name, level: a.level ?? d.level }))]
}
/** Every way to DNA digivolve into a card: [above, below, cost]. */
export function dnaPairs(g: Game, p: Seat, c: number): [Perm, Perm, number][] {
  const out: [Perm, Perm, number][] = [], l = scr(g, c).dna
  if (!l) return out
  const own = digimon(g, p).filter(x => !has(g, x, KW.noDigivolve))
  for (const d of l) for (const a of own) if (asDna(g, a, c).some(d.a)) for (const b of own) if (a !== b && asDna(g, b, c).some(d.b) && !out.some(o => o[0] === a && o[1] === b)) out.push([a, b, d.cost])
  return out
}

// ---------- attacks ----------

export const attackOf = (g: Game) => { for (let i = g.stack.length - 1; i >= 0; i--) { const f = g.stack[i]; if (f.k === 'attack') return f } }
export function switchAttack(g: Game, to: number) {
  const f = attackOf(g)
  const a = f && perm(g, f.a)
  if (!f || f.t === to || (a && has(g, a, KX.noSwitch))) return
  f.t = to
  log(g, 'switch', g.tp, { uid: f.a, target: to < 0 ? 'player' : to })
  fire(g, 'switched', { uid: f.a, target: to, owner: perm(g, f.a)?.owner }, perm(g, f.a))
}
/** Permanents the Digimon may attack, and -1 for the player. */
export function attackTargets(g: Game, x: Perm, s = stats(g, x)): number[] {
  const out: number[] = []
  if (!(s.kw & KW.noAttackPlayer)) out.push(-1)
  if (!(s.kw & KW.noAttackDigimon)) for (const y of g.pl[opp(x.owner)].area) if (y.kind === 'D' && (y.suspended || s.kw & KW.hitUnsuspended)) out.push(y.uid)
  return out
}
/** Declares an attack. The rest of it waits until the running effect and everything else that triggered is done (11-1-4),
 *  so its frame goes right above the turn. free = the attacker does not suspend. */
export function startAttack(g: Game, a: number, t: number, free = false): boolean {
  const x = perm(g, a)
  if (attackOf(g) || !x) return false            // no attack during another attack
  if (x.owner === g.tp) g.attacked = true
  g.stack.splice(1, 0, { k: 'attack', pc: 1, a, t, done: 0, free, list: [], v: {} })
  log(g, 'attack', x.owner, { uid: a, target: t < 0 ? 'player' : t })
  if (!free) suspend(g, x)
  const ev: Ev = { uid: a, target: t, owner: x.owner }
  fire(g, 'attack', ev, x, x)
  fire(g, 'anyAttack', ev, x)
  const kw = stats(g, x).kw
  if (kw & KW.raid) g.trig.push(keyTrig(g, x, KEY.raid, ev))
  if (kw & KW.alliance) g.trig.push(keyTrig(g, x, KEY.alliance, ev))
  return true
}

// ---------- legal moves ----------

export function playCost(g: Game, c: number): number {
  let n = def(g, c).cost ?? 0
  for (const f of scr(g, c).playLess ?? []) n -= f(g, ownerOf(g, c), c)
  return Math.max(0, n)
}
/** What using a card as an Option costs. */
export const useCost = (g: Game, c: number): number => (scr(g, c).useMore ?? []).reduce((n, f) => n + f(g, ownerOf(g, c)), playCost(g, c))

const canPay = (g: Game, cost: number) => g.mem - cost >= -10

export function evoCost(g: Game, p: Perm, c: number): number | null {
  const into = def(g, c), d = topDef(g, p)
  if (into.kind !== 'digimon') return null
  let best: number | null = null
  for (const e of into.evo) if (e.level === d.level && d.colors.includes(e.color) && (best === null || e.cost < best)) best = e.cost
  const alt = (v: number | null) => { if (v !== null && (best === null || v < best)) best = v }
  for (const f of scr(g, c).reqs ?? []) alt(f(g, p))
  if (g.pl[p.owner].raise === p) return best
  const l0 = lent(g, p)
  for (const c0 of l0 >= 0 ? [topCard(p), l0] : [topCard(p)]) for (const f of scr(g, c0).altEvo ?? []) alt(f(g, p, into))
  if (best !== null) for (const q of p.stack) for (const l of scr(g, q).evoLess ?? []) if (l.inh === (q !== topCard(p)) || (q === l0 && !l.inh)) best = Math.max(0, best - l.f(g, p, into))
  return best
}
export function canUse(g: Game, p: Seat, c: number): boolean {
  const d = def(g, c)
  return (d.kind === 'option' || d.dual === 'option') && (hasColors(g, p, d.optColors ?? d.colors, scr(g, c).colorAlso) || !!scr(g, c).noColor?.(g, p))
}
function hasColors(g: Game, p: Seat, colors: string[], also: string[] = []): boolean {
  const { area, raise } = g.pl[p], have = (raise ? [...area, raise] : area).flatMap(x => (x.kind !== 'O' ? topDef(g, x).colors : []))
  return colors.every(c => have.includes(c)) || also.some(c => have.includes(c))   // anywhere on the field, so the breeding area counts too (4-22-2, Q4066)
}
export function canAttack(g: Game, x: Perm, s = stats(g, x)): boolean {
  return x.kind === 'D' && !x.suspended && (x.entered !== g.turn || (s.kw & KW.rush) !== 0) && !(s.kw & (KW.noAttack | KW.noSuspend))
}
function mainMoves(g: Game): Mv[] {
  const p = g.tp, pl = g.pl[p], out: Mv[] = []
  const linkMoves = (c: number) => { if (scr(g, c).linkReqs) for (const x of pl.area) { const cost = linkCost(g, x, c); if (cost !== null && canPay(g, cost)) out.push({ t: 'link', c, u: x.uid, cost }) } }
  for (const c of pl.hand) {
    const d = def(g, c), cost = playCost(g, c)
    if (d.kind === 'option' || d.dual === 'option') { const n = useCost(g, c); if (canPay(g, n) && canUse(g, p, c)) out.push({ t: 'option', c, cost: n }) }
    if (d.kind !== 'option') {
      if (canPay(g, cost)) out.push({ t: 'play', c, cost })
      if (scr(g, c).assembly) for (const asm of assemblies(g, c)) { const less = Math.max(0, cost - scr(g, c).assembly![asm].less); if (canPay(g, less)) out.push({ t: 'play', c, cost: less, asm }) }
    }
    linkMoves(c)
    if (d.kind !== 'digimon') continue
    for (const x of pl.raise ? [...pl.area, pl.raise] : pl.area) {
      if (x.kind === 'O' || has(g, x, KW.noDigivolve)) continue
      const cost = evoCost(g, x, c)
      if (cost !== null && canPay(g, cost)) out.push({ t: 'evo', c, u: x.uid, cost })
    }
    if (scr(g, c).dna) for (const [a, b, cost] of dnaPairs(g, p, c)) if (canPay(g, cost)) out.push({ t: 'dna', c, u: a.uid, v: b.uid, cost })
  }
  for (const x of pl.area) {
    const c0 = topCard(x), l = lent(g, x)
    linkMoves(c0)
    for (const c of l >= 0 ? [c0, l] : [c0]) { const top = scr(g, c).top; for (let e = 0; e < top.length; e++)
      if (!top[e].on && !usedUp(x, top[e], { c, e, w: 'top' }) && (!top[e].cond || top[e].cond!(g, { c, u: x.uid, p, ev: {} }))) out.push({ t: 'act', c, u: x.uid, e }) }
    if (x.kind !== 'D') continue
    const s = stats(g, x)
    if (canAttack(g, x, s)) for (const to of attackTargets(g, x, s)) out.push({ t: 'attack', u: x.uid, to })
  }
  out.push({ t: 'pass' })
  return out
}
export function legal(g: Game): Mv[] {
  const q = g.pend
  if (!q) return []
  if (q.kind === 'main') return mainMoves(g)
  const out: Mv[] = []
  for (const o of q.opts) if (!q.chosen.includes(o)) out.push({ t: 'pick', o })
  if (q.chosen.length >= q.min) out.push({ t: 'done' })
  return out
}

// ---------- running the game ----------

/** Play a move returned by legal(), then run to the next question or the end of the game. */
export function apply(g: Game, m: Mv) {
  const q = g.pend!
  if (m.t === 'pick' || m.t === 'done') {
    if (m.t === 'pick') q.chosen.push(m.o)
    if (q.kind === 'order' && q.min === q.opts.length && q.chosen.length === q.min - 1) q.chosen.push(q.opts.find(o => !q.chosen.includes(o))!)   // the last one has only one place left
    if (m.t === 'pick' && q.chosen.length < q.max) return
    g.pend = null
    ;(g.stack[g.stack.length - 1] as Frame & { v: Record<string, number[]> }).v[q.key] = q.chosen
    run(g)
    return
  }
  g.pend = null
  const p = g.tp, pl = g.pl[p]
  switch (m.t) {
    case 'pass':
      g.mem = -3
      log(g, 'pass', p)
      log(g, 'memory', p, { value: p === 0 ? -3 : 3, delta: 0 })
      break
    case 'play':
      removeFrom(pl.hand, m.c)
      if (m.asm !== undefined) { g.limbo.push(m.c); g.stack.push({ k: 'eff', pc: 0, c: m.c, u: -1, e: KEY.assembly, w: 'key', p, ev: { target: m.asm, by: m.cost }, v: {} }); break }
      enter(g, m.c, m.cost)
      memory(g, p, -m.cost)
      break
    case 'option':
      removeFrom(pl.hand, m.c)
      g.limbo.push(m.c)
      log(g, 'option', p, { card: m.c, cost: m.cost })
      memory(g, p, -m.cost)
      g.stack.push({ k: 'option', pc: 0, c: m.c, p, v: {} })
      break
    case 'evo': {
      const x = permOrRaise(g, m.u)!
      removeFrom(pl.hand, m.c)
      memory(g, p, -m.cost)
      digivolve(g, x, m.c, m.cost)
      break
    }
    case 'dna':
      removeFrom(pl.hand, m.c)
      memory(g, p, -m.cost)
      dnaDigivolve(g, perm(g, m.u)!, perm(g, m.v)!, m.c, m.cost)
      break
    case 'link': {
      if (!removeFrom(pl.hand, m.c)) {             // from the battle area: what was under it is trashed
        const x = pl.area.find(q => topCard(q) === m.c)!
        pl.area.splice(pl.area.indexOf(x), 1)
        log(g, 'leave', p, { uid: x.uid, card: m.c, to: 'link' })
        for (const c of [...x.stack.slice(0, -1), ...x.links]) { pl.trash.push(c); overflow(g, c) }
      }
      memory(g, p, -m.cost)
      link(g, perm(g, m.u)!, m.c, m.cost)
      break
    }
    case 'attack':
      startAttack(g, m.u, m.to)
      break
    case 'act':
      start(g, { c: m.c, u: m.u, e: m.e, w: 'top', p, ev: {} })
      break
  }
  run(g)
}

export function win(g: Game, p: Seat, reason: NonNullable<Game['reason']>) {
  if (g.winner !== -1) return
  g.winner = p; g.reason = reason; g.phase = 'over'; g.pend = null
  log(g, 'win', p, { reason })
}

export function run(g: Game) {
  let n = 0
  while (g.winner === -1 && !g.pend) {
    if (++n > 20000) throw new Error('the game runs in circles')
    const f = g.stack[g.stack.length - 1]
    if (f.k !== 'eff' && f.k !== 'leave' && f.k !== 'option') {      // never in the middle of an effect, and a used Option goes first (9-1-5)
      if (g.linked && badLinks(g)) continue
      if (g.neg && zeroDp(g)) continue
      if (g.trig.length) {                       // new triggers resolve before older ones that are still waiting
        const list = g.trig
        g.trig = []
        g.stack.push({ k: 'trigs', list, pc: 0, v: {} })
        continue
      }
    }
    switch (f.k) {
      case 'eff': effStep(g, f); break
      case 'trigs': trigStep(g, f); break
      case 'turn': turnStep(g, f); break
      case 'attack': attackStep(g, f); break
      case 'check': checkStep(g, f); break
      case 'option': optionStep(g, f); break
      case 'leave': leaveStep(g, f); break
      case 'setup': setupStep(g, f); break
    }
  }
}

function zeroDp(g: Game): boolean {
  const dead: Perm[] = []
  let neg = false
  for (const p of [g.tp, opp(g.tp)]) for (const x of g.pl[p].area) {
    if (x.kind !== 'D') continue
    if (!neg) neg = x.mods.some(m => m.t === 'dp' && m.v < 0) || g.pl[p].wide.some(m => m.t === 'dp' && m.v < 0)
    if (stats(g, x).dp <= 0) dead.push(x)
  }
  g.neg = neg || g.minus
  if (dead.length) leave(g, dead, { cause: 'zero' })
  return dead.length > 0
}

function effStep(g: Game, f: EffFrame) {
  const x = effOf(g, f)
  if (f.pc === 0 && g.log) {
    const d = def(g, f.c)
    log(g, 'effect', f.p, { card: f.c, uid: f.u, part: f.w, key: f.w === 'key' ? Object.keys(KEY)[f.e] : undefined, name: d.name })
  }
  if (f.pc >= x.steps.length) {
    g.stack.pop()
    return
  }
  const r = x.steps[f.pc++](g, f)
  if (r === AGAIN) f.pc--
  else if (r === STOP) f.pc = 99
}

function trigStep(g: Game, f: Extract<Frame, { k: 'trigs' }>) {
  const chosen = f.v.o
  if (chosen && !chosen.length) { const p = f.v.seat[0]; delete f.v.o; f.list = f.list.filter(t => t.p !== p); return }
  if (chosen) { delete f.v.o; start(g, f.list.splice(chosen[0], 1)[0]); return }
  f.list = f.list.filter(t => stillValid(g, t))
  if (!f.list.length) { g.stack.pop(); return }
  const p = f.list.some(t => t.p === g.tp) ? g.tp : opp(g.tp)
  // What can't be used now may become usable through the player's other effects, so it waits for those.
  if (!f.list.some(t => t.p === p && ready(g, t))) { f.list = f.list.filter(t => t.p !== p); return }
  f.v.seat = [p]
  const opts: number[] = [], seen: string[] = []
  f.list.forEach((t, i) => {
    if (t.p !== p || !ready(g, t)) return
    const key = `${g.defs[t.c]}/${t.e}/${t.w}/${t.u}`
    if (!seen.includes(key)) { seen.push(key); opts.push(i) }
  })
  ask(g, f, { key: 'o', kind: 'order', text: g.may ? 'Use which effect?' : 'Choose which effect resolves first', opts, min: g.may ? 0 : 1, p, src: f.list[opts[0]].c })
}
function start(g: Game, t: Trigger) {
  const x = effOf(g, t)
  if (x.once) (t.w === 'up' || t.w === 'trash' ? g.usedUp : permOrRaise(g, t.u)?.used)?.push(onceKey(x, t))
  g.stack.push({ k: 'eff', pc: 0, c: t.c, u: t.u, e: t.e, w: t.w, p: t.p, ev: t.ev, v: {} })
}

/** The player said no after all, so a once-per-turn effect is not used up. */
export function unuse(g: Game, f: EffFrame) {
  const l = f.w === 'up' || f.w === 'trash' ? g.usedUp : permOrRaise(g, f.u)?.used
  if (l) removeFrom(l, onceKey(effOf(g, f), f))
}
/** Use one effect of a Digimon as part of another effect. */
export const activate = (g: Game, t: Trigger) => start(g, t)

function optionStep(g: Game, f: Extract<Frame, { k: 'option' }>) {
  switch (f.pc++) {
    case 0: g.stack.push({ k: 'eff', pc: 0, c: f.c, u: -1, e: 0, w: 'main', p: f.p, ev: {}, v: {} }); return
    case 1:                                        // Arts Digivolve instead of trashing a DUAL card (4-20)
      f.v.t = []
      if (def(g, f.c).dual === 'option' && g.limbo.includes(f.c)) {
        const pl = g.pl[f.p]
        ask(g, f, { key: 't', kind: 'perm', text: `Arts Digivolve into ${def(g, f.c).name}?`, min: 0, opts: (pl.raise ? [...pl.area, pl.raise] : pl.area).filter(x => x.kind !== 'O' && !has(g, x, KW.noDigivolve) && evoCost(g, x, f.c) !== null).map(x => x.uid) })
      }
      return
    default: {
      g.stack.pop()
      if (!removeFrom(g.limbo, f.c)) return
      const x = f.v.t.length ? permOrRaise(g, f.v.t[0]) : undefined
      if (x) digivolve(g, x, f.c, 0); else toTrash(g, f.c)
    }
  }
}

function setupStep(g: Game, f: Extract<Frame, { k: 'setup' }>) {
  const order: Seat[] = [g.first, opp(g.first)]
  const settle = (p: Seat) => {
    if (!f.v.m[0]) return
    const pl = g.pl[p]
    pl.deck.push(...pl.hand)
    pl.hand = []
    log(g, 'mulligan', p)
    shuffle(g, pl.deck)
    draw(g, p, 5)
  }
  const offer = (p: Seat) => ask(g, f, { key: 'm', kind: 'mulligan', text: 'Keep this hand or draw a new one?', opts: [0, 1], p, src: -1 })
  switch (f.pc++) {
    case 0:
      for (const pl of g.pl) { shuffle(g, pl.deck); shuffle(g, pl.eggs) }
      log(g, 'start', g.first)
      for (const p of order) draw(g, p, 5)
      offer(order[0])
      break
    case 1: settle(order[0]); offer(order[1]); break
    case 2:
      settle(order[1])
      for (const p of order) recover(g, p, 5)
      g.stack.pop()
      g.stack.push({ k: 'turn', pc: 0, v: {} })
  }
}

/** Can't unsuspend in an unsuspend phase. */
const resting = (g: Game, x: Perm) => has(g, x, KW.noUnsuspend) || has(g, x, KX.noUnsuspendPhase)
function setPhase(g: Game, phase: Game['phase']) { g.phase = phase; log(g, 'phase', g.tp, { phase }) }

function turnStep(g: Game, f: Extract<Frame, { k: 'turn' }>) {
  const p = g.tp, pl = g.pl[p]
  if (g.mem < 0 && f.pc > 0 && f.pc < 7) f.pc = 7     // the turn can end in any phase (6-1-4)
  switch (f.pc++) {
    case 0:
      g.turn++
      g.attacked = false
      g.usedUp.length = 0
      for (const q of g.pl) for (const x of q.area) x.used.length = 0
      log(g, 'turn', p, { turn: g.turn })
      fire(g, 'startTurn', { owner: p })
      break
    case 1:
      setPhase(g, 'unsuspend')
      for (const x of pl.area) if (x.suspended && !resting(g, x)) unsuspend(g, x)
      for (const x of g.pl[opp(p)].area) if (x.suspended && has(g, x, KW.reboot) && !resting(g, x)) unsuspend(g, x)
      break
    case 2:
      setPhase(g, 'draw')
      if (g.turn > 1 && draw(g, p, 1) === 0) win(g, opp(p), 'deckout')
      break
    case 3: {
      setPhase(g, 'breeding')
      const opts = [0]
      if (!pl.raise && pl.eggs.length) opts.push(1)
      if (pl.raise && topDef(g, pl.raise).dp !== null) opts.push(2)
      f.v.b = [0]
      if (opts.length > 1) ask(g, f, { key: 'b', kind: 'breeding', text: 'Breeding phase', opts, src: -1 })
      break
    }
    case 4:
      if (f.v.b[0] === 1) {
        hatch(g, p)
      } else if (f.v.b[0] === 2) {
        pl.area.push(pl.raise!)
        log(g, 'moveOut', p, { uid: pl.raise!.uid })
        pl.raise = null
        const x = pl.area[pl.area.length - 1]
        fire(g, 'moved', { uid: x.uid, owner: p }, x, x)
        fire(g, 'anyMoved', { uid: x.uid, owner: p }, x)
      }
      break
    case 5: setPhase(g, 'main'); fire(g, 'startMain', { owner: p }); break
    case 6:
      f.pc = 6
      g.pend = { p, kind: 'main', text: 'Main phase', src: -1, opts: [], min: 1, max: 1, chosen: [], key: '' }
      break
    case 7:
      setPhase(g, 'end')
      fire(g, 'endTurn', { owner: p })
      for (const x of pl.area) if (x.kind === 'D' && has(g, x, KW.vortex)) g.trig.push(keyTrig(g, x, KEY.vortex, {}))
      for (const x of pl.area) if (x.kind === 'D' && has(g, x, KX.execute)) g.trig.push(keyTrig(g, x, KEY.execute, {}))
      for (const x of pl.area) if (x.kind === 'D' && has(g, x, KX.engage)) g.trig.push(keyTrig(g, x, KEY.engage, {}))
      g.trig.push(...g.later)
      g.later = []
      break
    case 8:
      if (g.mem >= 0) { g.phase = 'main'; f.pc = 6; break }     // memory came back, so the turn goes on
      for (const q of g.pl) {
        q.secMods = q.secMods.filter(m => m.until > g.turn)
        q.wide = q.wide.filter(m => m.until > g.turn)
        for (const x of q.area) if (x.mods.length) x.mods = x.mods.filter(m => m.until > g.turn)
      }
      g.tp = opp(p)
      g.mem = -g.mem
      f.pc = 0
  }
}

function attackStep(g: Game, f: Extract<Frame, { k: 'attack' }>) {
  const a = perm(g, f.a)
  if (!a && f.pc < 9 && f.pc !== 1 && f.pc !== 2) f.pc = 9   // the counter timing happens even so (11-1-5)
  const foe = opp(a?.owner ?? g.tp)
  switch (f.pc++) {
    case 1: {       // one [Counter] effect per attack (11-3-2)
      const ev: Ev = { uid: f.a, target: f.t, owner: opp(foe) }
      f.list = []
      for (const x of g.pl[foe].area) collect(g, x, 'counter', ev, a, f.list)
      for (const c of g.pl[foe].hand) if (scr(g, c).blast && blastBases(g, foe, c).length && !f.list.some(t => t.w === 'key' && g.defs[t.c] === g.defs[c])) f.list.push({ c, u: -1, e: KEY.blast, w: 'key', p: foe, ev })
      for (const c of g.pl[foe].hand) if (scr(g, c).blastDna && blastPairs(g, foe, c).length && !f.list.some(t => t.w === 'key' && g.defs[t.c] === g.defs[c])) f.list.push({ c, u: -1, e: KEY.blastDna, w: 'key', p: foe, ev })
      f.v.o = []
      if (f.list.length) ask(g, f, { key: 'o', kind: 'would', text: 'Counter: use an effect?', opts: f.list.map((_, i) => i), min: 0, p: foe, src: a ? topCard(a) : -1 })
      break
    }
    case 2:
      if (f.v.o.length) start(g, f.list[f.v.o[0]])
      f.list = []
      break
    case 3: {
      f.v.b = []
      const { kw, kx } = stats(g, a!), all = (kw & KW.collision) !== 0
      if (kw & KW.unblockable || kx & -KX.noSwitch) break
      const opts = digimon(g, foe).filter(x => {
        const k = stats(g, x).kw
        return !x.suspended && x.uid !== f.t && (all || k & KW.blocker) && !(k & (KW.noBlock | KW.noSuspend))
      }).map(x => x.uid)
      if (opts.length) ask(g, f, { key: 'b', kind: 'block', text: 'Block the attack?', opts, min: all ? 1 : 0, p: foe, src: topCard(a!) })
      break
    }
    case 4: {
      const b = f.v.b.length ? perm(g, f.v.b[0]) : undefined
      if (!b) break
      log(g, 'block', foe, { uid: b.uid })
      suspend(g, b)
      switchAttack(g, b.uid)
      fire(g, 'blockerUsed', { uid: b.uid, owner: foe }, b)
      fire(g, 'blocked', { uid: a!.uid, target: b.uid }, a, a)
      break
    }
    case 5: {
      if (f.t < 0) {
        // An attacker that can't check does not win (11-5-1-2-1).
        if (!g.pl[foe].sec.length && stats(g, a!).sa > 0) win(g, a!.owner, 'attack')
        f.pc = 7
        break
      }
      const d = perm(g, f.t)
      if (d) fight(g, a!, d)
      break
    }
    case 6: f.pc = f.v.pw ? 7 : 9; break         // Piercing counts for any battle won during the attack, but gives one set of checks
    case 7: {
      if (!g.pl[foe].sec.length || f.done >= stats(g, a!).sa) { f.pc = 9; break }
      f.done++
      f.pc = 7
      const c = popSec(g, foe)!
      g.limbo.push(c)
      log(g, 'check', foe, { card: c })
      g.stack.push({ k: 'check', pc: 0, c, a: a!.uid, p: foe })
      break
    }
    case 9: if (a) { fire(g, 'endAttack', { uid: f.a }, a, a); if (f.v.ex) g.trig.push(keyTrig(g, a, KEY.executeEnd, {})) } break
    default:
      for (const pl of g.pl) {
        for (const x of pl.area) if (x.mods.length) x.mods = x.mods.filter(m => m.until !== -1)
        pl.wide = pl.wide.filter(m => m.until !== -1)
      }
      g.stack.pop()
  }
}

/** A battle between two Digimon. */
export function fight(g: Game, a: Perm, d: Perm) {
  g.battle = [a.uid, d.uid]
  const sa = stats(g, a), sd = stats(g, d)
  g.battle = null
  log(g, 'battle', a.owner, { a: a.uid, b: d.uid, dpA: sa.dp, dpB: sd.dp })
  const cards = (sa.kw | sd.kw) & KW.iceclad, va = cards ? a.stack.length : sa.dp, vd = cards ? d.stack.length : sd.dp
  const dead: Perm[] = [], foes: Perm[] = []
  if (va <= vd) { dead.push(a); foes.push(d) }
  if (vd <= va) { dead.push(d); foes.push(a) }
  leave(g, dead, { cause: 'battle', foes })
  if (va !== vd) { const w = va > vd ? a : d; fire(g, 'won', { uid: w.uid, owner: w.owner }, w) }   // waits until the loser is gone
}

function checkStep(g: Game, f: Extract<Frame, { k: 'check' }>) {
  const s = scr(g, f.c), eff = (w: 'sec' | 'after') => g.stack.push({ k: 'eff', pc: 0, c: f.c, u: -1, e: 0, w, p: f.p, ev: {}, v: {} })
  switch (f.pc++) {
    case 0:
      fire(g, 'secRemoved', { owner: f.p, by: -1, cards: [f.c] })
      if (s.sec) eff('sec')        // [Security] effects do not wait for other triggers (15-16-10-2)
      break
    case 1: {
      const a = perm(g, f.a)
      if (def(g, f.c).kind !== 'digimon' || !a || !g.limbo.includes(f.c)) break
      const sa = stats(g, a), dp = securityDp(g, f.p, f.c)
      log(g, 'securityBattle', a.owner, { uid: a.uid, card: f.c, dpA: sa.dp, dpB: dp })
      if (sa.dp <= dp && !(sa.kw & KW.jamming)) leave(g, [a], { cause: 'battle' })
      else if (sa.dp > dp) fire(g, 'won', { uid: a.uid, owner: a.owner }, a)
      break
    }
    case 2: if (removeFrom(g.limbo, f.c)) toTrash(g, f.c); break
    case 3: if (s.after) eff('after'); break
    default: g.stack.pop()
  }
}

// ---------- create and copy ----------

export interface Deck { name: string; cards: Record<string, number> }
export interface NewGame { decks: [Deck, Deck]; seed?: number; first?: Seat; log?: boolean; optionalTriggers?: boolean }

function flags(g: Game) {
  for (const i of new Set(g.defs)) {
    const s = scriptOf(i)
    if (s.inhCont.some(c => !c.self)) g.inhAura = true
    if (s.trash) g.trashFx = true
    if ([...s.cont, ...s.inhCont, ...s.upCont ?? [], ...s.linkCont ?? []].some(c => c.dp && !c.self)) g.minus = g.neg = true
  }
}
function blank(defs: number[], split: number, pl: Game['pl'], seed = 1, log = false): Game {
  const g: Game = {
    rng: seed | 0, turn: 0, tp: 0, first: 0, phase: 'mulligan', mem: 0, defs, split, nextUid: 1, pl,
    stack: [{ k: 'setup', pc: 0, v: {} }], trig: [], pend: null, limbo: [], neg: false, minus: false, up: [], usedUp: [], trashFx: false, linked: false, inhAura: false, attacked: false, later: [], battle: null, may: false,
    winner: -1, reason: null, log: log ? [] : null,
  }
  flags(g)
  return g
}

export function createGame(o: NewGame): Game {
  const defs: number[] = [], pl = [0, 1].map(() => ({ deck: [], eggs: [], hand: [], sec: [], trash: [], raise: null, area: [], wide: [], secMods: [], noPlay: [0, 0] })) as unknown as Game['pl']
  let split = 0
  o.decks.forEach((d, s) => {
    for (const [no, n] of Object.entries(d.cards)) {
      const i = BY_NO.get(no)
      if (i === undefined) throw new Error(`${d.name}: unknown card ${no}`)
      scriptOf(i)
      for (let k = 0; k < n; k++) { (CARD_LIST[i].kind === 'egg' ? pl[s].eggs : pl[s].deck).push(defs.length); defs.push(i) }
    }
    if (pl[s].deck.length !== 50 || pl[s].eggs.length > 5) throw new Error(`${d.name}: a deck needs 50 cards and up to 5 Digi-Eggs`)
    if (s === 0) split = defs.length
  })
  const g = blank(defs, split, pl, o.seed, o.log)
  g.may = !!o.optionalTriggers
  g.first = g.tp = o.first ?? (rand(g, 2) as Seat)
  run(g)
  return g
}

/** A card number, or several for a Digimon with digivolution cards (bottom first). */
export interface Side { hand?: string[]; deck?: string[]; eggs?: string[]; sec?: string[]; trash?: string[]; raise?: string[]; area?: (string[] | { stack: string[]; suspended?: boolean; fresh?: boolean })[] }
/** Start in the main phase of a position set up by hand. Lists with an order have the top card first. */
export function createPosition(o: { players: [Side, Side]; memory?: number; active?: Seat; turn?: number; seed?: number; log?: boolean; optionalTriggers?: boolean }): Game {
  const defs: number[] = [], tp = o.active ?? 0, turn = o.turn ?? 5
  const id = (no: string) => { const i = BY_NO.get(no) ?? (() => { throw new Error('unknown card ' + no) })(); scriptOf(i); return defs.push(i) - 1 }
  const ids = (l: string[] = []) => l.map(id)
  let uid = 1, split = 0
  const pl = o.players.map((s, k): Player => {
    const mk = (x: string[], suspended = false, fresh = false): Perm => {
      const stack = ids(x), kind = CARD_LIST[defs[stack[stack.length - 1]]].kind
      return { uid: uid++, owner: k as Seat, kind: kind === 'tamer' ? 'T' : kind === 'option' ? 'O' : 'D', stack, suspended, entered: fresh ? turn : 0, links: [], mods: [], used: [] }
    }
    const p: Player = {
      hand: ids(s.hand), deck: ids(s.deck).reverse(), eggs: ids(s.eggs).reverse(), sec: ids(s.sec).reverse(), trash: ids(s.trash),
      raise: s.raise ? mk(s.raise) : null, area: (s.area ?? []).map(x => Array.isArray(x) ? mk(x) : mk(x.stack, x.suspended, x.fresh)), wide: [], secMods: [], noPlay: [0, 0],
    }
    if (k === 0) split = defs.length
    return p
  }) as [Player, Player]
  const g = blank(defs, split, pl, o.seed, o.log)
  Object.assign(g, { nextUid: uid, may: !!o.optionalTriggers, turn, tp, mem: o.memory ?? 0, phase: 'main', stack: [{ k: 'turn', pc: 6, v: {} }] })
  flags(g)
  g.neg = true
  run(g)
  return g
}

const copyPerm = (p: Perm): Perm => ({ ...p, stack: p.stack.slice(), links: p.links.slice(), mods: p.mods.slice(), used: p.used.slice() })
const copyV = (v: Record<string, number[]>) => { const o: Record<string, number[]> = {}; for (const k in v) o[k] = v[k].slice(); return o }
function copyFrame(f: Frame): Frame {
  if (f.k === 'trigs' || f.k === 'leave' || f.k === 'attack') return { ...f, list: f.list.slice(), v: copyV(f.v) }
  return 'v' in f ? { ...f, v: copyV(f.v) } : { ...f }
}
/** An independent copy without the log. */
export function clone(g: Game): Game {
  const q: Pending | null = g.pend && { ...g.pend, chosen: g.pend.chosen.slice() }
  return {
    ...g, pend: q, log: null, stack: g.stack.map(copyFrame), trig: g.trig.slice(), later: g.later.slice(), up: g.up.slice(), usedUp: g.usedUp.slice(), limbo: g.limbo.slice(),
    pl: g.pl.map(x => ({
      deck: x.deck.slice(), eggs: x.eggs.slice(), hand: x.hand.slice(), sec: x.sec.slice(), trash: x.trash.slice(),
      raise: x.raise && copyPerm(x.raise), area: x.area.map(copyPerm), wide: x.wide.slice(), secMods: x.secMods.slice(), noPlay: [x.noPlay[0], x.noPlay[1]],
    })) as Game['pl'],
  }
}
/** Shuffle everything `me` cannot see, so a search cannot peek. Assumes the opponent's deck list is known. */
export function redeal(g: Game, me: Seat) {
  const a = g.pl[me], b = g.pl[opp(me)]
  const spread = (zones: number[][]) => {
    const all = zones.flat().filter(c => !g.up.includes(c))
    shuffle(g, all)
    let i = 0
    for (const z of zones) for (let k = 0; k < z.length; k++) if (!g.up.includes(z[k])) z[k] = all[i++]
  }
  spread([a.deck, a.sec]); spread([b.deck, b.sec, b.hand])
  spread([a.eggs]); spread([b.eggs])
}
