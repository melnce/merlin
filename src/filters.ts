/** Filters, conditions and counts from the card data, turned into functions. Anything not understood throws, so a card is never half right. */
import { KW, KX } from './types.ts'
import type { CardDef, Game, KwName, Perm, Seat } from './types.ts'
import { CARD_LIST, attackOf, def, dpOf, has, opp, perm, permOrRaise, stats, topCard, topDef } from './core.ts'
import type { Ctx } from './core.ts'

export class Unsupported extends Error {}
export const no = (what: string): never => { throw new Unsupported(what) }
export type Ir = Record<string, any>
export function only(o: Ir, allowed: string[], what: string) {
  for (const k in o) if (o[k] !== undefined && !allowed.includes(k)) no(`${what}.${k}`)
}
/** The running effect's stored answers, when there is one. */
export type V = Record<string, number[]> | undefined
export type Cond = (g: Game, x: Ctx, v?: V) => boolean
export type Num = (g: Game, x: Ctx, v?: V) => number
export type CardPred = (d: CardDef) => boolean
export type PP = (g: Game, t: Perm, x: Ctx, v?: V) => boolean
/** Names that earlier steps of the same effect stored their choice under. */
export type Binds = Map<string, string>

export const cmp = (op: string, a: number, b: number): boolean =>
  op === 'gte' ? a >= b : op === 'lte' ? a <= b : op === 'eq' ? a === b : op === 'gt' ? a > b : op === 'lt' ? a < b : no('op ' + op)

const KEYWORDS: Record<string, KwName> = {
  Blocker: 'blocker', Piercing: 'piercing', Jamming: 'jamming', Reboot: 'reboot', Retaliation: 'retaliation', Rush: 'rush', Raid: 'raid',
  Alliance: 'alliance', Evade: 'evade', Barrier: 'barrier', Fortitude: 'fortitude', 'Armor Purge': 'armorPurge', Collision: 'collision',
  Vortex: 'vortex', Scapegoat: 'scapegoat', IceClad: 'iceclad',
}
const KEYWORDS2: Record<string, number> = { Execute: KX.execute, Ascension: KX.ascension, Decode: KX.decode, Engage: KX.engage, Partition: KX.partition, Fragment: KX.fragment, Succession: KX.succession }
export const keywordBit = (k: string): number => KEYWORDS[k] ? KW[KEYWORDS[k]] : KEYWORDS2[k] ?? no('keyword ' + k)

// ---------- cards ----------

const lower = (a: string[]) => a.map(s => s.toLowerCase())
/** x in lower case. [Rule] names count too. */
export const nameIs = (d: CardDef, x: string) => d.name.toLowerCase() === x || !!d.aka?.some(a => a.toLowerCase() === x)
export const nameHas = (d: CardDef, x: string) => (d.name.toLowerCase().includes(x) && !d.notName?.some(a => a.toLowerCase() === x)) || !!d.aka?.some(a => a.toLowerCase().includes(x)) || !!d.nameHas?.some(a => a.toLowerCase().includes(x))
export const allTraits = (d: CardDef) => [...d.traits, ...d.form, ...d.attribute]
type Ref = { tokens: string[]; match: string; negate?: boolean; orPrevious?: boolean }
function refPred(r: Ref): CardPred {
  only(r, ['tokens', 'match', 'negate', 'orPrevious'], 'nameOrTrait')
  const t = lower(r.tokens)
  const name = (d: CardDef) => t.some(x => nameHas(d, x)), trait = (d: CardDef) => lower(allTraits(d)).some(y => t.includes(y))
  const f: CardPred =
    r.match === 'name' ? name : r.match === 'nameExact' ? d => t.some(x => nameIs(d, x)) : r.match === 'trait' ? trait :
    r.match === 'text' || r.match === 'any' ? d => name(d) || lower(allTraits(d)).some(y => t.some(x => y.includes(x))) || r.tokens.some(x => d.txt?.includes(x)) :
    r.match === 'traitContains' ? d => lower(allTraits(d)).some(y => t.some(x => y.includes(x))) : no('match ' + r.match)
  return r.negate ? d => !f(d) : f
}
const refs = (l: Ref[]): CardPred => { const p = l.map(refPred); return d => p.some(f => f(d)) }
const KIND: Record<string, string> = { Digimon: 'digimon', Tamer: 'tamer', Option: 'option', DigiEgg: 'egg' }

/** Filter fields that only need the printed card. Returns the rest untouched. */
const CARD: Record<string, (v: any) => CardPred> = {
  kind: (v: string[]) => { const k = v.map(x => KIND[x] ?? no('kind ' + x)); return d => k.includes(d.kind) || (!!d.dual && k.includes(d.dual)) },
  excludeKind: (v: string[]) => { const k = v.map(x => KIND[x] ?? no('kind ' + x)); return d => !k.includes(d.kind) },
  colors: (v: string[]) => d => d.colors.some(c => v.includes(c)),
  colorsAll: (v: string[]) => d => v.every(c => d.colors.includes(c)),
  excludeColors: (v: string[]) => d => !d.colors.some(c => v.includes(c)),
  multicolor: (v: boolean) => d => (d.colors.length > 1) === v,
  singleColor: (v: boolean) => d => (d.colors.length === 1) === v,
  colorCount: (v: number) => d => d.colors.length === v,
  levels: (v: number[]) => d => d.level !== null && v.includes(d.level),
  levelComparison: v => { only(v, ['op', 'value'], 'levelComparison'); return d => d.level !== null && cmp(v.op, d.level, v.value) },
  hasLevel: () => d => d.level !== null,
  playCostLte: (v: number) => d => d.cost !== null && d.cost <= v,
  playCostGte: (v: number) => d => d.cost !== null && d.cost >= v,
  playCostOneOf: (v: number[]) => d => d.cost !== null && v.includes(d.cost),
  dpAtMost: (v: number) => d => d.dp !== null && d.dp <= v,
  nameOrTrait: refs,
  excludeNameOrTrait: (v: Ref[]) => { const f = refs(v); return d => !f(d) },
  excludeNames: (v: string[]) => d => !v.some(n => nameHas(d, n.toLowerCase())),
  traits: (v: string[]) => refPred({ tokens: v, match: 'trait' }),
  trait: (v: string | string[]) => refPred({ tokens: [v].flat(), match: 'trait' }),
  traitContains: (v: string[]) => refPred({ tokens: v, match: 'traitContains' }),
  cardId: (v: string) => d => d.no === v,
  excludeToken: () => () => true,                 // there are no tokens yet
  hasInheritedEffects: (v: boolean) => d => !!d.inh === v,
}
const IGNORED = new Set(['controller', 'controllerDefault', 'zone', 'position', 'printedTextOnly'])   // only printed text is looked at anyway

/** For cards outside the battle area. Here "dp" is the printed DP. */
export function cardFilter(f: Ir): CardPred {
  const all: CardPred[] = [], any: CardPred[] = []
  for (const k in f) {
    const v = f[k]
    if (v === undefined || IGNORED.has(k)) continue
    if (k === 'dp') { only(v, ['op', 'value'], 'dp'); all.push(d => d.dp !== null && cmp(v.op, d.dp, v.value)) }
    else if (k === 'or' || k === 'orFilters') any.push(...(v as Ir[]).map(cardFilter))
    else if (k in CARD) all.push(CARD[k](v))
    else no('card filter ' + k)
  }
  if (!any.length) return all.length === 1 ? all[0] : d => all.every(p => p(d))
  if (!all.length) return d => any.some(p => p(d))
  return f.orFilters ? d => all.every(p => p(d)) || any.some(p => p(d)) : d => all.every(p => p(d)) && any.some(p => p(d))
}

// ---------- permanents ----------

/** late = it reads DP or keywords, which continuous effects can change. */
export interface PermFilter { test: PP; late: boolean; pool?: (g: Game, l: Perm[]) => Perm[]; seat: 'mine' | 'opponent' | 'any' }
const KINDP: Record<string, string> = { Digimon: 'D', Tamer: 'T', Option: 'O' }
const under = (p: Perm) => p.stack.length - 1
const SUPER: Record<string, [number, (g: Game, p: Perm) => number | null]> = {
  highestPlayCost: [1, (g, p) => topDef(g, p).cost], lowestPlayCost: [-1, (g, p) => topDef(g, p).cost],
  highestDP: [1, dpOf], lowestDP: [-1, dpOf],
  highestLevel: [1, (g, p) => topDef(g, p).level], lowestLevel: [-1, (g, p) => topDef(g, p).level],
  highestDigivolutionCards: [1, (_, p) => under(p)], lowestDigivolutionCards: [-1, (_, p) => under(p)],
}

export function permFilter(f: Ir, binds?: Binds): PermFilter {
  const all: PP[] = [], any: PermFilter[] = []
  let late = false, pool: PermFilter['pool']
  for (const k in f) {
    const v = f[k]
    if (v === undefined || k === 'controller' || k === 'controllerDefault' || k === 'printedTextOnly') continue
    switch (k) {
      case 'zone': if (v !== 'battleArea') no('permanent zone ' + v); break
      case 'kind': { const ks = (v as string[]).map(x => KINDP[x] ?? no('kind ' + x)); all.push((_, t) => ks.includes(t.kind)); break }
      case 'isSelfRef': if (v) all.push((_, t, x) => t.uid === x.u); break
      case 'excludeSelf': if (v) all.push((_, t, x) => t.uid !== x.u); break
      case 'isTriggerSource': if (v) all.push((_, t, x) => t.uid === x.ev.uid); break
      case 'suspended': case 'isSuspended': all.push((_, t) => t.suspended === v); break
      case 'unsuspended': all.push((_, t) => t.suspended !== v); break
      case 'digivolutionCards':
        all.push(v === 'none' || v === 'hasNone' ? (_, t) => under(t) === 0 : v === 'hasAny' ? (_, t) => under(t) > 0 : no('digivolutionCards ' + v)); break
      case 'hasDigivolutionCards': all.push((_, t) => under(t) > 0 === v); break
      case 'digivolutionCardsAtMost': all.push((_, t) => under(t) <= v); break
      case 'digivolutionCardsAtLeast': all.push((_, t) => under(t) >= v); break
      case 'digivolutionCardsCompareToSource': all.push((g, t, x) => { const me = perm(g, x.u); return !!me && cmp(v, under(t), under(me)) }); break
      case 'digivolutionStackKind': { const ks = (v as string[]).map(x => KIND[x] ?? no('kind ' + x)); all.push((g, t) => t.stack.slice(0, -1).some(c => ks.includes(def(g, c).kind))); break }
      case 'digivolutionStackNameOrTrait': {
        if (v.some((r: Ref) => r.negate)) { const r = refs(v.map((q: Ref) => (q.negate ? { ...q, negate: undefined } : no('digivolution cards with and without')))); all.push((g, t) => !t.stack.slice(0, -1).some(c => r(def(g, c)))); break }   // has none
        const r = refs(v); all.push((g, t) => t.stack.slice(0, -1).some(c => r(def(g, c)))); break }
      case 'dp':
        late = true
        if (v.relativeToSource) { only(v, ['op', 'relativeToSource'], 'dp'); all.push((g, t, x) => { const me = perm(g, x.u); return !!me && t.kind === 'D' && cmp(v.op, dpOf(g, t), dpOf(g, me)) }) }
        else if (v.relativeToFilter) {             // "as much DP as 1 of your Digimon or less"
          only(v, ['op', 'relativeToFilter'], 'dp')
          const q = permFilter(v.relativeToFilter, binds)
          if (v.op !== 'lte' || q.pool) no('dp compared to others')
          all.push((g, t, x, a) => t.kind === 'D' && matching(g, q, x, a).some(y => y.kind === 'D' && dpOf(g, t) <= dpOf(g, y)))
        }
        else { only(v, ['op', 'value'], 'dp'); all.push((g, t) => t.kind === 'D' && cmp(v.op, dpOf(g, t), v.value)) }
        break
      case 'keywords': { late = true; const bits = (v as string[]).map(keywordBit); all.push((g, t) => bits.every(b => has(g, t, b))); break }
      case 'excludeKeywords': { late = true; const bits = (v as string[]).map(keywordBit); all.push((g, t) => bits.every(b => !has(g, t, b))); break }
      case 'superlative': {
        late = true
        const s = SUPER[v] ?? no('superlative ' + v)
        pool = (g, l) => {
          const n = l.map(p => s[1](g, p)), best = Math.max(...n.filter(a => a !== null).map(a => a! * s[0]))
          return l.filter((_, i) => n[i] !== null && n[i]! * s[0] === best)
        }
        break
      }
      case 'boundRef': { const key = binds?.get(v) ?? no('unknown binding'); all.push((_, t, _x, a) => !!a?.[key]?.includes(t.uid)); break }
      case 'or': case 'orFilters': any.push(...(v as Ir[]).map(o => permFilter(o, binds))); break
      default:
        if (!(k in CARD)) no('filter ' + k)
        const p = CARD[k](v)
        all.push((g, t) => p(topDef(g, t)))
    }
  }
  if (any.some(a => a.pool)) no('superlative inside or')
  if (any.some(a => a.late)) late = true
  const base: PP = all.length === 1 ? all[0] : (g, t, x, v) => all.every(p => p(g, t, x, v))
  const test: PP = !any.length ? base : f.orFilters
    ? (g, t, x, v) => base(g, t, x, v) || any.some(p => p.test(g, t, x, v))
    : (g, t, x, v) => base(g, t, x, v) && any.some(p => p.test(g, t, x, v))
  return { test, late, pool, seat: f.controller ?? f.controllerDefault ?? 'any' }
}
export const seats = (s: 'mine' | 'opponent' | 'any' | string, p: Seat): Seat[] =>
  s === 'mine' ? [p] : s === 'opponent' ? [opp(p)] : s === 'any' || s === 'both' ? [p, opp(p)] : no('seat ' + s)

/** Everything in play that matches. */
export function matching(g: Game, f: PermFilter, x: Ctx, v?: V): Perm[] {
  const out: Perm[] = []
  for (const s of seats(f.seat, x.p)) for (const t of g.pl[s].area) if (f.test(g, t, x, v)) out.push(t)
  return f.pool && out.length ? f.pool(g, out) : out
}
/** The same, as a test for one permanent. */
export function matches(g: Game, f: PermFilter, t: Perm, x: Ctx, v?: V): boolean {
  if (!seats(f.seat, x.p).includes(t.owner) || !f.test(g, t, x, v)) return false
  return !f.pool || matching(g, f, x, v).includes(t)
}

// ---------- counts ----------

const underCards = (g: Game, x: Ctx) => permOrRaise(g, x.u)?.stack.slice(0, -1) ?? []
export function zoneSize(g: Game, s: Seat, zone: string): number {
  const p = g.pl[s]
  return zone === 'hand' ? p.hand.length : zone === 'trash' ? p.trash.length : zone === 'security' ? p.sec.length : zone === 'deck' ? p.deck.length : no('zone ' + zone)
}
/** "for each", "for every 2". Returns how many times. */
export function scaling(s: Ir | undefined, binds?: Binds): Num {
  if (!s) return () => 1
  only(s, ['per', 'filter', 'unit', 'bonus', 'countSource', 'floor'], 'scaling')
  const f: Ir = s.filter ?? {}
  let n: Num
  switch (s.unit) {
    case 'digivolutionCards': {
      const p = cardFilter(Object.fromEntries(Object.entries(f).filter(([k]) => k !== 'isSelfRef')))
      n = (g, x) => underCards(g, x).filter(c => p(def(g, c))).length; break
    }
    case 'digivolutionCardColors': n = (g, x) => new Set(underCards(g, x).flatMap(c => def(g, c).colors)).size; break
    case 'cards': case 'distinctNames': case 'colors': {
      const p = permFilter(f, binds)
      n = s.unit === 'cards' ? (g, x, v) => matching(g, p, x, v).length : s.unit === 'colors'
        ? (g, x, v) => new Set(matching(g, p, x, v).flatMap(t => topDef(g, t).colors)).size
        : (g, x, v) => new Set(matching(g, p, x, v).map(t => topDef(g, t).name)).size
      break
    }
    case 'security': { only(f, ['controller', 'controllerDefault', 'zone'], 'scaling filter'); const c = f.controller ?? f.controllerDefault ?? 'mine'; n = (g, x) => seats(c, x.p).reduce<number>((a, q) => a + g.pl[q].sec.length, 0); break }
    case 'trash': { const c = f.controller ?? f.controllerDefault ?? 'mine', p = cardFilter(f); n = (g, x) => seats(c, x.p).reduce<number>((a, q) => a + g.pl[q].trash.filter(i => p(def(g, i))).length, 0); break }
    case 'memory': { only(f, ['controller'], 'scaling filter'); const foe = f.controller === 'opponent'; n = (g, x) => Math.max(0, mem(g, foe ? opp(x.p) : x.p)); break }
    case 'deletedThisEffect': n = (_g, _x, v) => v?.gone?.length ?? 0; break
    case 'namedCount': { const key = binds?.get(s.countSource) ?? no('unknown count'); n = (_g, _x, v) => v?.[key]?.[0] ?? 0; break }
    default: no('scaling by ' + s.unit)
  }
  const per = s.per ?? 1, floor = s.floor ?? 0
  return (g, x, v) => Math.max(floor, Math.floor(n(g, x, v) / per))
}
/** amount, times or plus the scaling. */
export function amount(base: number, s: Ir | undefined, binds?: Binds): Num {
  if (!s) return () => base
  const n = scaling(s, binds)
  return s.bonus !== undefined ? (g, x, v) => base + s.bonus * n(g, x, v) : (g, x, v) => base * n(g, x, v)
}

// ---------- conditions ----------

const self = (g: Game, x: Ctx) => permOrRaise(g, x.u)
const mem = (g: Game, s: Seat) => (s === g.tp ? g.mem : -g.mem)
/** Set while compiling a condition that reads DP or keywords. */
export const seen = { late: false }

export function condition(c: Ir, binds?: Binds): Cond {
  const ok = (...k: string[]) => only(c, ['kind', ...k], c.kind)
  const pf = (f: Ir) => { const p = permFilter(f ?? {}, binds); if (p.late) seen.late = true; return p }
  const count = (side: 'mine' | 'opponent' | 'any'): Num => {
    const zones = [c.filter?.zone ?? 'battleArea'].flat() as string[]
    if (zones[0] === 'security') {
      const { zone: _, faceUp, controller, controllerDefault, ...rest } = c.filter
      if (!faceUp) no('condition on face-down security')
      const p = cardFilter(rest), who = controller ?? controllerDefault ?? side
      return (g, x) => seats(who, x.p).reduce<number>((a, s) => a + g.up.filter(i => g.pl[s].sec.includes(i) && p(def(g, i))).length, 0)
    }
    if (zones.includes('breeding')) {
      const { zone: _, ...rest } = c.filter, p = pf({ ...rest, countMax: undefined, controller: rest.controller ?? side })
      if (zones.some(z => z !== 'battleArea' && z !== 'breeding') || p.pool || rest.distinctNames) no('condition zone')
      return (g, x, v) => (zones.includes('battleArea') ? matching(g, p, x, v).length : 0) + seats(p.seat, x.p).filter(s => g.pl[s].raise && p.test(g, g.pl[s].raise!, x, v)).length
    }
    const p = pf({ ...c.filter, countMax: undefined, distinctNames: undefined, controller: c.filter?.controller ?? side })
    return c.filter?.distinctNames ? (g, x, v) => new Set(matching(g, p, x, v).map(t => topDef(g, t).name)).size : (g, x, v) => matching(g, p, x, v).length
  }
  switch (c.kind) {
    case 'true': return () => true
    case 'not': { ok('condition'); const a = condition(c.condition, binds); return (g, x, v) => !a(g, x, v) }
    case 'allOf': { ok('conditions'); const l = (c.conditions as Ir[]).map(q => condition(q, binds)); return (g, x, v) => l.every(f => f(g, x, v)) }
    case 'anyOf': case 'orConditions': { ok('conditions'); const l = (c.conditions as Ir[]).map(q => condition(q, binds)); return (g, x, v) => l.some(f => f(g, x, v)) }
    case 'youHave': case 'opponentHas': case 'anyHas': {
      ok('filter', 'count', 'countMin', 'countMax')
      const n = count(c.kind === 'youHave' ? 'mine' : c.kind === 'opponentHas' ? 'opponent' : 'any'), max = c.countMax ?? c.filter?.countMax
      const min = c.countMin ?? c.count ?? 1
      return max !== undefined ? (g, x, v) => n(g, x, v) <= max : (g, x, v) => n(g, x, v) >= min
    }
    case 'youHaveNone': case 'opponentHasNone': { ok('filter'); const n = count(c.kind === 'youHaveNone' ? 'mine' : 'opponent'); return (g, x, v) => n(g, x, v) === 0 }
    case 'permanentCount': {
      ok('filter', 'seat', 'op', 'value')
      const n = count(c.seat ?? 'mine')
      return (g, x, v) => cmp(c.op, n(g, x, v), c.value)
    }
    case 'memoryAtLeast': case 'memoryAtMost': {
      ok('value', 'controller')
      const o = c.controller === 'opponent', up = c.kind === 'memoryAtLeast'
      return (g, x) => { const m = mem(g, o ? opp(x.p) : x.p); return up ? m >= c.value : m <= c.value }
    }
    case 'securityAtLeast': ok('value'); return (g, x) => g.pl[x.p].sec.length >= c.value
    case 'securityAtMost': ok('value'); return (g, x) => g.pl[x.p].sec.length <= c.value
    case 'handAtLeast': ok('value'); return (g, x) => g.pl[x.p].hand.length >= c.value
    case 'handAtMost': ok('value'); return (g, x) => g.pl[x.p].hand.length <= c.value
    case 'zoneCount': {
      ok('seat', 'zone', 'op', 'value')
      zoneSize({ pl: [{ hand: [], trash: [], sec: [], deck: [] }] } as unknown as Game, 0, c.zone)
      return (g, x) => cmp(c.op, seats(c.seat ?? 'mine', x.p).reduce<number>((a, s) => a + zoneSize(g, s, c.zone), 0), c.value)
    }
    case 'totalSecurityCount': ok('op', 'value'); return g => cmp(c.op, g.pl[0].sec.length + g.pl[1].sec.length, c.value)
    case 'securityCompare': ok('op'); return (g, x) => cmp(c.op, g.pl[x.p].sec.length, g.pl[opp(x.p)].sec.length)
    case 'handCompare': ok('op'); return (g, x) => cmp(c.op, g.pl[x.p].hand.length, g.pl[opp(x.p)].hand.length)
    case 'isDnaDigivolving': ok(); return (_g, x) => !!x.ev.dna
    case 'duringAttack': ok(); return g => !!attackOf(g)
    case 'isYourTurn': ok(); return (g, x) => g.tp === x.p
    case 'isOpponentsTurn': ok(); return (g, x) => g.tp !== x.p
    case 'selfDigivolutionCountAtLeast': ok('value'); return (g, x) => underCards(g, x).length >= c.value
    case 'selfDigivolutionCountExactly': ok('value'); return (g, x) => underCards(g, x).length === c.value
    case 'selfHasNoDigivolutionCards': ok(); return (g, x) => !!self(g, x) && underCards(g, x).length === 0
    case 'selfLevelAtLeast': ok('value'); return (g, x) => { const p = self(g, x); return !!p && (topDef(g, p).level ?? 0) >= c.value }
    case 'selfLevelIs': ok('value'); return (g, x) => { const p = self(g, x); return !!p && topDef(g, p).level === c.value }
    case 'selfIsSuspended': ok(); return (g, x) => !!self(g, x)?.suspended
    case 'selfUnsuspended': ok(); return (g, x) => self(g, x)?.suspended === false
    case 'selfIsInBattleArea': ok(); return (g, x) => !!perm(g, x.u)
    case 'selfHasKeyword': { ok('keyword'); seen.late = true; const b = keywordBit(c.keyword); return (g, x) => { const p = perm(g, x.u); return !!p && has(g, p, b) } }
    case 'selfDpAtLeast': ok('value'); seen.late = true; return (g, x) => { const p = perm(g, x.u); return !!p && dpOf(g, p) >= c.value }
    case 'selfColorCount': ok('op', 'value'); return (g, x) => { const p = self(g, x); return !!p && cmp(c.op ?? 'gte', topDef(g, p).colors.length, c.value) }
    case 'selfHasTrait': case 'selfHasName': {
      ok('filter', 'nameOrTrait', 'names')
      if (c.names) { const l = lower(c.names); return (g, x) => { const p = self(g, x); return !!p && l.some(t => nameIs(topDef(g, p), t)) } }   // "if this Digimon is [X]"
      const r = refs(c.nameOrTrait ?? c.filter?.nameOrTrait ?? no(c.kind))
      if (c.filter) only(c.filter, ['nameOrTrait'], c.kind + ' filter')
      return (g, x) => { const p = self(g, x); return !!p && r(topDef(g, p)) }
    }
    case 'selfHasNameContaining': {
      ok('names', 'excludeNames')
      const a = lower(c.names), b = lower(c.excludeNames ?? [])
      return (g, x) => { const p = self(g, x), d = p && topDef(g, p); return !!d && a.some(t => nameHas(d, t)) && !b.some(t => nameHas(d, t)) }
    }
    case 'selfDigivolutionStackHasTrait': case 'selfDigivolutionStackMatchesFilter': case 'selfHasInDigivolutionCards': case 'selfLacksInDigivolutionCards': case 'selfDigivolutionStackCountAtLeast': {
      ok('filter', 'nameOrTrait', 'count')
      const p = c.nameOrTrait ? refs(c.nameOrTrait) : cardFilter(c.filter ?? no(c.kind)), min = c.count ?? 1
      const f: Cond = (g, x) => underCards(g, x).filter(i => p(def(g, i))).length >= min
      return c.kind === 'selfLacksInDigivolutionCards' ? (g, x) => !f(g, x) : f
    }
    case 'selfDigivolutionStackDistinctColorCount': ok('op', 'value'); return (g, x) => cmp(c.op ?? 'gte', new Set(underCards(g, x).flatMap(i => def(g, i).colors)).size, c.value)
    case 'triggerPlayedOrDigivolvedByEffect': ok(); return (_g, x) => (x.ev.by ?? -1) >= 0
    case 'selfBattlesOpponentMatching': {
      ok('filter')
      const p = pf(c.filter)
      return (g, x) => { const b = g.battle; if (!b || !b.includes(x.u)) return false; const o = perm(g, b[0] === x.u ? b[1] : b[0]); return !!o && matches(g, p, o, x) }
    }
    case 'attackTargetsPlayer': ok(); return (_g, x) => x.ev.target === -1
    case 'attackTargetMatchesFilter': { ok('filter'); const p = pf(c.filter); return (g, x) => { const t = perm(g, x.ev.target ?? -1); return !!t && matches(g, p, t, x) } }
    case 'opponentDidNotAttackWithDigimonThisTurn': ok(); return g => !g.attacked
    case 'triggerDeletedByDpZero': ok(); return (_g, x) => x.ev.cause === 'zero'
    case 'triggerAttackerIsSelf': ok(); return (_g, x) => x.ev.uid === x.u
    case 'triggerSubjectMatchesFilter': { ok('filter'); const p = pf(c.filter); return (g, x) => { const t = perm(g, x.ev.uid ?? -1); return !!t && matches(g, p, t, x) } }
    case 'triggerSecurityIsYours': ok(); return (_g, x) => x.ev.owner === x.p
    case 'triggerSecurityIsOpponents': ok(); return (_g, x) => x.ev.owner !== x.p
    case 'triggerRemovedSecuritySeat': ok('seat'); return (_g, x) => x.ev.owner === (c.seat === 'opponent' ? opp(x.p) : x.p)
    case 'triggerRemovalCause': {
      ok('removalCause')
      return (_g, x) => c.removalCause === 'byBattle' ? x.ev.cause === 'battle' : c.removalCause === 'byEffect' ? x.ev.cause === 'effect' : x.ev.cause === 'zero'
    }
    case 'ifThisEffectActed': case 'ifThisEffectDigivolved': ok(); return (_g, _x, v) => !!v?.acted?.[0]
    case 'ifThisEffectDidNotAct': ok(); return (_g, _x, v) => !v?.acted?.[0]
    case 'ifThisEffectDidNotDelete': ok(); return (_g, _x, v) => !v?.gone?.length
    case 'bindingExists': { ok('ref'); const k = binds?.get(c.ref) ?? no('unknown binding'); return (_g, _x, v) => !!v?.[k]?.length }
    case 'notEnteredThisTurn': ok(); return (g, x) => { const p = perm(g, x.u); return !!p && p.entered !== g.turn }
    case 'namedCountAtLeast': { ok('countSource', 'count', 'value'); const k = binds?.get(c.countSource) ?? no('unknown count'); return (_g, _x, v) => (v?.[k]?.[0] ?? 0) >= (c.count ?? c.value ?? 1) }
    default: return no('condition ' + c.kind)
  }
}
/** Compile a condition and say whether it reads DP or keywords. */
export function lateCondition(c: Ir | undefined): { test?: Cond; late: boolean } {
  if (!c) return { late: false }
  const before = seen.late
  seen.late = false
  const test = condition(c), late = seen.late
  seen.late = before
  return { test, late }
}
export const cardNo = (i: number) => CARD_LIST[i].no
export { stats, topCard }
