/** What a player may see, and named moves. See PROTOCOL.md. */
import { KW, KX } from './types.ts'
import type { CardDef, Game, KwName, LogEvent, Mv, Perm, Seat, Trigger } from './types.ts'
import { CARD_LIST, KEY, apply, canAttack, def, legal, opp, permOrRaise, stats, topCard, topDef } from './core.ts'

export interface CardRef { id: number; no: string }
export interface PermView {
  uid: number; owner: Seat; kind: 'digimon' | 'tamer' | 'egg' | 'option'; top: CardRef; under: CardRef[]; links: CardRef[]
  suspended: boolean; level: number | null; dp: number | null; baseDp: number | null; securityAttack: number; keywords: string[]; canAttack: boolean
}
export interface PlayerView {
  seat: Seat; hand: CardRef[] | null; handCount: number; deckCount: number; eggCount: number
  security: { count: number; faceUp: { index: number; card: CardRef }[] }; trash: CardRef[]; breeding: PermView | null; area: PermView[]
}
export type MoveType = 'mulligan' | 'keep' | 'hatch' | 'moveOut' | 'skip' | 'play' | 'option' | 'digivolve' | 'dna' | 'link' | 'attack' | 'activate' | 'pass' | 'block' | 'noBlock' | 'pick' | 'done'
export interface Move { id: string; type: MoveType; text: string; card?: number; perm?: number; target?: number | 'player'; cost?: number; memoryAfter?: number }
export interface Prompt { text: string; source: CardRef | null; kind: string; min: number; max: number; chosen: number[] }
export interface View {
  v: 1; me: Seat; turn: number; active: Seat; phase: Game['phase']; memory: number; toAct: Seat | null; winner: Seat | null; reason: Game['reason']
  players: [PlayerView, PlayerView]; attack: null | { attacker: number; target: number | 'player' }
  resolving: CardRef[]; prompt: Prompt | null; moves: Move[]; eventNo: number
}
export const CARDS: Record<string, CardDef> = Object.fromEntries(CARD_LIST.map(c => [c.no, c]))

const KEYWORD: Partial<Record<KwName, string>> = {
  blocker: 'Blocker', piercing: 'Piercing', jamming: 'Jamming', reboot: 'Reboot', retaliation: 'Retaliation', unblockable: 'Unblockable', noAttack: 'CannotAttack', noBlock: 'CannotBlock',
  rush: 'Rush', raid: 'Raid', alliance: 'Alliance', evade: 'Evade', barrier: 'Barrier', fortitude: 'Fortitude', armorPurge: 'Armor Purge', collision: 'Collision', vortex: 'Vortex',
  scapegoat: 'Scapegoat', iceclad: 'Iceclad', noUnsuspend: 'CannotUnsuspend', immune: 'Unaffected', hitUnsuspended: 'AttacksUnsuspended', noAttackPlayer: 'CannotAttackPlayer',
}
const KEYWORD2: Partial<Record<keyof typeof KX, string>> = {
  execute: 'Execute', ascension: 'Ascension', decode: 'Decode', engage: 'Engage', partition: 'Partition', fragment: 'Fragment', succession: 'Succession',
  immuneDigimon: 'Unaffected', noUnsuspendPhase: 'CannotUnsuspend', noSwitch: 'CannotSwitchTarget',
}
const ref = (g: Game, c: number): CardRef => ({ id: c, no: def(g, c).no })
const name = (g: Game, c: number) => def(g, c).name
const permName = (g: Game, u: number) => { const p = permOrRaise(g, u); return p ? topDef(g, p).name : 'a Digimon' }

function permView(g: Game, p: Perm): PermView {
  const s = stats(g, p), d = topDef(g, p), raise = g.pl[p.owner].raise === p
  return {
    uid: p.uid, owner: p.owner, kind: p.kind === 'T' ? 'tamer' : p.kind === 'O' ? 'option' : d.kind === 'egg' ? 'egg' : 'digimon',
    top: ref(g, topCard(p)), under: p.stack.slice(0, -1).reverse().map(c => ref(g, c)), links: p.links.map(c => ref(g, c)),
    suspended: p.suspended, level: d.level, dp: d.dp === null ? null : s.dp, baseDp: d.dp, securityAttack: s.sa,
    keywords: (Object.keys(KEYWORD) as KwName[]).filter(k => s.kw & KW[k]).map(k => KEYWORD[k]!).concat((Object.keys(KEYWORD2) as (keyof typeof KX)[]).filter(k => s.kx & -KX[k]).map(k => KEYWORD2[k]!)).filter((k, i, l) => l.indexOf(k) === i),
    canAttack: !raise && canAttack(g, p, s),
  }
}
function playerView(g: Game, s: Seat, me: Seat): PlayerView {
  const p = g.pl[s]
  return {
    seat: s, hand: s === me ? p.hand.map(c => ref(g, c)) : null, handCount: p.hand.length, deckCount: p.deck.length, eggCount: p.eggs.length,
    security: { count: p.sec.length, faceUp: g.up.length ? p.sec.flatMap((c, i) => (g.up.includes(c) ? [{ index: p.sec.length - 1 - i, card: ref(g, c) }] : [])) : [] }, trash: p.trash.map(c => ref(g, c)),
    breeding: p.raise && permView(g, p.raise), area: p.area.map(x => permView(g, x)),
  }
}

const KEYNAME = Object.fromEntries(Object.entries(KEY).map(([k, n]) => [n, k])) as Record<number, string>
/** "Omnimon's Raid" for a keyword, "Omnimon's effect" for anything else. */
const effectName = (g: Game, t: Trigger) => {
  const k = t.w === 'key' ? KEYNAME[t.e] : ''
  return `${name(g, t.c)}'s ${!k || /[a-z](End|Memory|Dna)|assembly/.test(k) ? 'effect' : k === 'armorPurge' ? 'Armor Purge' : k === 'blast' ? 'Blast Digivolve' : k[0].toUpperCase() + k.slice(1)}`
}
const idOf = (m: Mv): string => Object.values(m).filter(x => x !== undefined).join(':')
/** The same move with words, for a button or a drag. */
function describe(g: Game, m: Mv): Move {
  const id = idOf(m), q = g.pend!, top = g.stack[g.stack.length - 1]
  const after = (cost: number) => ({ cost, memoryAfter: g.mem - cost })
  switch (m.t) {
    case 'play': return { id, type: 'play', text: `Play ${name(g, m.c)}${m.asm === undefined ? '' : ' with Assembly'}`, card: m.c, ...after(m.cost) }
    case 'option': return { id, type: 'option', text: `Use ${name(g, m.c)}`, card: m.c, ...after(m.cost) }
    case 'evo': return { id, type: 'digivolve', text: `Digivolve ${permName(g, m.u)} into ${name(g, m.c)}`, card: m.c, perm: m.u, target: m.u, ...after(m.cost) }
    case 'dna': return { id, type: 'dna', text: `DNA digivolve ${permName(g, m.u)} and ${permName(g, m.v)} into ${name(g, m.c)}`, card: m.c, perm: m.u, target: m.v, ...after(m.cost) }
    case 'link': return { id, type: 'link', text: `Link ${name(g, m.c)} to ${permName(g, m.u)}`, card: m.c, perm: m.u, target: m.u, ...after(m.cost) }
    case 'attack': return { id, type: 'attack', text: `${permName(g, m.u)} attacks ${m.to < 0 ? 'the player' : permName(g, m.to)}`, perm: m.u, target: m.to < 0 ? 'player' : m.to }
    case 'act': return { id, type: 'activate', text: `Use the effect of ${name(g, m.c)}`, card: m.c, perm: m.u }
    case 'pass': return { id, type: 'pass', text: 'End the turn', memoryAfter: -3 }
    case 'done': return q.kind === 'block' ? { id, type: 'noBlock', text: "Don't block" } : { id, type: 'done', text: q.chosen.length ? 'Done' : 'Skip' }
  }
  const o = m.o
  switch (q.kind) {
    case 'mulligan': return o ? { id, type: 'mulligan', text: 'Draw a new hand' } : { id, type: 'keep', text: 'Keep this hand' }
    case 'breeding': return o === 1 ? { id, type: 'hatch', text: 'Hatch a Digi-Egg' } : o === 2 ? { id, type: 'moveOut', text: `Move ${permName(g, g.pl[q.p].raise!.uid)} to the battle area`, perm: g.pl[q.p].raise!.uid } : { id, type: 'skip', text: 'Skip breeding' }
    case 'block': return { id, type: 'block', text: `Block with ${permName(g, o)}`, perm: o }
    case 'perm': return { id, type: 'pick', text: permName(g, o), perm: o }
    case 'attack': return { id, type: 'pick', text: o < 0 ? 'Attack the player' : `Attack ${permName(g, o)}`, target: o < 0 ? 'player' : o, ...(o < 0 ? null : { perm: o }) }
    case 'choice': return { id, type: 'pick', text: o >= 10 ? q.text.split('\n')[o - 9] : q.opts.includes(0) ? (o ? 'Yes' : 'No') : String(o) }
  }
  if ((q.kind === 'order' || q.kind === 'would') && (top.k === 'trigs' || top.k === 'leave' || top.k === 'attack')) { const t = top.list[o], text = effectName(g, t), same = top.list.filter(x => x.c === t.c && effectName(g, x) === text); return { id, type: 'pick', text: same.length > 1 ? `${text} ${same.indexOf(t) + 1}` : text, card: t.c, perm: t.u } }
  return { id, type: 'pick', text: name(g, o), card: o }
}

export const moves = (g: Game): Move[] => legal(g).map(m => describe(g, m))

export function view(g: Game, me: Seat): View {
  const q = g.pend, toAct = g.winner === -1 && q ? q.p : null, at = g.stack.find(f => f.k === 'attack')
  return {
    v: 1, me, turn: g.turn, active: g.tp, phase: g.phase, memory: (me === g.tp ? g.mem : -g.mem) || 0, toAct,
    winner: g.winner === -1 ? null : g.winner, reason: g.reason,
    players: [playerView(g, 0, me), playerView(g, 1, me)],
    attack: at ? { attacker: at.a, target: at.t < 0 ? 'player' : at.t } : null,
    resolving: g.limbo.map(c => ref(g, c)),
    prompt: toAct === me ? { text: q!.text.split('\n')[0], source: q!.src < 0 ? null : ref(g, q!.src), kind: q!.kind, min: q!.min, max: q!.max, chosen: q!.chosen.slice() } : null,
    moves: toAct === me ? moves(g) : [], eventNo: g.log ? g.log.length : 0,
  }
}

/** Play the move with this id for the player to act, then run to the next decision of either player. */
export function act(g: Game, id: string) {
  const m = legal(g).find(x => idOf(x) === id)
  if (!m) throw new Error(`illegal move ${id}`)
  apply(g, m)
}
export const moveId = idOf

/** Events after number n, without what this player may not see. */
export function eventsSince(g: Game, me: Seat, n = 0): Record<string, unknown>[] {
  return (g.log ?? []).slice(n).map((x: LogEvent) => {
    const { hide, card, cards, ...rest } = x as LogEvent & { card?: number; cards?: number[] }
    return { ...rest, ...(card !== undefined && hide !== me ? { card: ref(g, card) } : null), ...(cards ? { cards: cards.map(c => ref(g, c)) } : null) }
  })
}
export { opp }
