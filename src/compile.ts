/** Turns the effect data of a card (src/data/effects.json) into a Script the engine can run.
 *  Every field is checked. A field this file does not know makes the card unsupported, never silently wrong. */
import effectData from './data/effects.json' with { type: 'json' }
import { KW, KX } from './types.ts'
import type { CardDef, Game, LeaveTo, Mod, On, Perm, Seat } from './types.ts'
import {
  AGAIN, activate, assemblies, CARD_LIST, canUse, link, linkCost, overflow, permOrRaise, trashLink, FILTERS, STOP, addMod, ask, attackOf, attackTargets, canAttack, def, deDigivolve, digivolve, dnaDigivolve, dnaPairs, fight, dpOf, draw, enter, evoCost, fire, has, hatch,
  leave, leaving, log, memory, mill, nextTurnOf, opp, ownerOf, perm, pickMaterial, playCost, popSec, recover, removeFrom, save, scriptOf, setCompiler, shuffle, startAttack, stats, suspend, toHand, toTrash,
  topCard, topDef, trashSecurity, trashUnderCard, unsuspend, unuse,
} from './core.ts'
import type { Cont, Ctx, Eff, Script, Step } from './core.ts'
import { Unsupported, amount, cardFilter, condition, keywordBit, lateCondition, matches, matching, no, only, permFilter, scaling, seats } from './filters.ts'
import type { CardPred, Cond, Ir, Num, PermFilter, V } from './filters.ts'

type Side = 'mine' | 'opponent' | 'any'
const DATA = effectData as unknown as Record<string, Ir>

// ---------- durations ----------

function until(d: string): (g: Game, p: Seat) => number {
  switch (d) {
    case 'forTheTurn': return g => g.turn
    case 'forTheAttack': case 'forThisAttack': case 'untilEndOfAttack': return () => -1
    case 'untilYourTurnEnd': return (g, p) => (g.tp === p ? g.turn : g.turn + 1)
    case 'untilOpponentTurnEnd': case 'endOfOpponentTurn': return (g, p) => (g.tp === p ? g.turn + 1 : g.turn)
    case 'untilOpponentNextTurnEnd': case 'untilOpponentNextUnsuspendPhase': return (g, p) => nextTurnOf(g, opp(p))
    default: return no('duration ' + d)
  }
}
const RESTRICT: Record<string, number> = {
  attack: KW.noAttack, block: KW.noBlock, attackOrBlock: KW.noAttack | KW.noBlock, attackPlayers: KW.noAttackPlayer, cantAttackDigimon: KW.noAttackDigimon,
  cantBeBlocked: KW.unblockable, unsuspend: KW.noUnsuspend, beReturned: KW.noReturn, unsuspendDuringOwnUnsuspendPhase: KW.noUnsuspend, beDeletedInBattle: KW.noBattleDelete,
  suspend: KW.noSuspend, digivolve: KW.noDigivolve, cantBeDeDigivolved: KW.noDeDigivolve, cannotActivateWhenDigivolving: KX.noEvoFx,
}
const CANT: Record<string, string> = {
  attack: "can't attack", block: "can't block", attackOrBlock: "can't attack or block", attackPlayers: "can't attack players", cantAttackDigimon: "can't attack Digimon", cantBeBlocked: "can't be blocked",
  unsuspend: "can't unsuspend", unsuspendDuringOwnUnsuspendPhase: "can't unsuspend", beDeletedInBattle: "can't be deleted in battle", suspend: "can't suspend", digivolve: "can't digivolve",
  cantBeDeDigivolved: "can't be de-digivolved", beReturned: "can't be returned to hand or deck", cannotActivateWhenDigivolving: "can't use [When Digivolving] effects",
}
const FOE_RESTRICT: Record<string, number> = { beReturned: KX.foeNoReturn, cantBeDeDigivolved: KX.foeNoDeDigivolve }
const GRANT: Record<string, number> = { unblockable: KW.unblockable }
const LEAVE_CAUSE: Record<string, (x: Ctx) => boolean> = {
  any: () => true,
  byBattle: x => x.ev.cause === 'battle', otherThanBattle: x => x.ev.cause !== 'battle', byEffect: x => x.ev.cause === 'effect',
  opponentEffect: x => x.ev.cause === 'effect' && x.ev.by === opp(x.p), byOpponentEffect: x => x.ev.cause === 'effect' && x.ev.by === opp(x.p),
  otherThanYourEffect: x => !(x.ev.cause === 'effect' && x.ev.by === x.p),
}

// ---------- steps ----------

// Words for questions. A verb is an order ("Delete"), or starts with "get ", "gain " or "can't ", said about the Digimon.
const ENDS: Record<string, string> = { Attack: 'to attack with', 'Place under': 'to place it under', Return: 'to return to the hand', Use: 'to use', Battle: 'to battle', Choose: '', 'Trash digivolution cards': 'to trash digivolution cards from' }
const ending = (verb: string) => ENDS[verb] ?? (/^(can't|may) /.test(verb) ? `. It ${verb}` : 'to ' + (verb.startsWith('De-') ? verb : verb[0].toLowerCase() + verb.slice(1)))
const asked = (verb: string, t: Ir | undefined) => /^(get|gain|can't|may) /.test(verb)
  ? (isSelf(t) ? `This Digimon ${verb.replace(/^(get|gain) /, '$1s ')}?` : `These Digimon ${verb}?`) : isSelf(t) ? `${verb.startsWith('Trash digi') ? verb : verb.startsWith('Return to') ? verb.replace('Return', 'Return this card') : verb === 'Attack' ? 'Attack with this Digimon' : verb + ' this card'}?` : `${verb}?`
const KINDS: Record<string, string> = { Digimon: 'Digimon', Tamer: 'Tamer', Option: 'Option card', DigiEgg: 'Digi-Egg' }
/** "1 of your opponent's Digimon", seen by the player who chooses. */
function things(t: Ir, n: number, by: boolean, zones?: string[]): string {
  const f: Ir = t.filter ?? {}, c = f.controller ?? f.controllerDefault ?? t.controller ?? (zones ? 'mine' : undefined)
  const whose = c === 'mine' || c === 'opponent' ? ((c === 'mine') === by ? "your opponent's" : 'your') : ''
  const kinds = [...new Set([f, ...(t.orFilters ?? [])].flatMap((x: Ir) => x.kind ?? []))] as string[]
  const what = kinds.length && !(zones && kinds.length > 1) ? kinds.map(k => KINDS[k] + (n > 1 && k !== 'Digimon' ? 's' : '')).join(' or ') : ''
  if (!zones) return (whose ? `${n} of ${whose} ${kinds.map(k => KINDS[k] + (k === 'Digimon' ? '' : 's')).join(' or ') || 'cards'}` : `${n} ${what || (n > 1 ? 'cards' : 'card')}`)
  const from = zones.map(z => z.startsWith('digivolutionCards') ? (isSelf({ filter: f }) || f.hostFilter?.isSelfRef || t.source ? 'under this Digimon' : 'under a Digimon') : `from ${whose || 'a'} ${z}`)
  return `${n} ${what ? what.replace(/^(Digimon|Tamers?)$/, n > 1 ? '$1 cards' : '$1 card') : n > 1 ? 'cards' : 'card'} ${from.join(' or ').replace(/(from .*) or \1/, '$1').replace(/from (your opponent's|your) (\w+) or from \1 /, 'from $1 $2 or ')}`
}

type Label = { pc: number }
const TARGET = ['filter', 'count', 'isSelf', 'upTo', 'minimum', 'orFilters', 'sameTarget', 'fromSelectionRef', 'bindAs', 'chooser', 'totalDpCap', 'allowUnaffectableChoice', 'forceSelection', 'sourceRef', 'controller', 'allowZero', 'source', 'distinctNames']
const SELF_FILTER = ['isSelfRef', 'controller', 'controllerDefault', 'zone', 'kind', 'digivolutionCards']
const isSelf = (t: Ir | undefined) => !t || t.isSelf === true || t.filter?.isSelfRef === true
/** An opponent's effect does nothing to a Digimon that isn't affected by it. */
const affects = (g: Game, p: Seat, t: Perm) => t.owner === p || !has(g, t, KW.immune)

/** Takes a card out of wherever it is. */
function take(g: Game, c: number): boolean {
  return takeFrom(g, c) !== ''
}
/** The same, and says from where. 'under' = it was a digivolution card or a link card. */
function takeFrom(g: Game, c: number): '' | 'under' | 'other' {
  const pl = g.pl[ownerOf(g, c)]
  if (removeFrom(pl.hand, c) || removeFrom(pl.trash, c) || removeFrom(g.limbo, c)) return 'other'
  for (const q of g.pl) for (const p of q.area) if (removeFrom(p.links, c) || (topCard(p) !== c && removeFrom(p.stack, c))) { log(g, 'trashUnder', p.owner, { uid: p.uid, card: c, moved: true }); return 'under' }
  removeFrom(g.up, c)
  return removeFrom(pl.sec, c) || removeFrom(pl.deck, c) ? 'other' : ''
}

/** A short name for an action, for choices between effects. */
function say(a: Ir): string {
  const n = a.amount ?? a.keyword?.amount, whose = a.target?.filter?.controller === 'opponent' ? " (opponent's)" : ''
  return (a.keyword?.keyword ?? a.kind).replace(/([a-z])([A-Z])/g, '$1 $2') + (typeof n === 'number' ? ` ${n > 0 && /DP|Security/.test(a.kind + a.keyword?.keyword) ? '+' : ''}${n}` : '') + whose
}

/** The card being compiled has a "By ..., you may ...". */
let mayAfterCost = false

class Builder {
  steps: Step[] = []
  binds = new Map<string, string>()
  last: string | undefined                       // slot with the permanents the previous action chose
  end: Label = { pc: -1 }
  kept: Label | undefined                        // where to go when a declined effect keeps its once per turn
  saves: PermFilter | undefined                  // "they don't leave": all of these
  private n = 0
  card: number
  main?: Ir[]
  /** For effects activated by hand: whether the first cost can be paid, so that a useless activation is not offered. */
  pre: Cond | undefined
  wantPre = false
  constructor(card: number, main?: Ir[]) { this.card = card; this.main = main }

  slot() { return 's' + this.n++ }
  add(s: Step) { this.steps.push(s) }
  jump(l: Label, when: Cond) { this.add((g, f) => { if (when(g, f, f.v)) f.pc = l.pc }) }
  /** Like jump, for a cost that can't be paid. */
  lacks(l: Label, when: Cond) { if (this.wantPre && !this.n) { const p = this.pre; this.pre = (g, x, v) => !when(g, x, v) && (!p || p(g, x, v)) } this.jump(l, when) }
  mark(l: Label) { l.pc = this.steps.length }
  cond(c: Ir): Cond { return condition(c, this.binds) }
  finish(): Step[] {
    if (this.kept) { this.jump(this.end, () => true); this.mark(this.kept); this.add(unuse) }
    this.mark(this.end)
    return this.steps
  }

  // ----- choosing -----

  /** Resolve a target to permanents in the battle area. Returns the slot that will hold their uids. */
  perms(t: Ir, verb: string, o: { min0?: boolean; also?: (g: Game, p: Perm, x: Ctx, v: V) => boolean } = {}): string {
    only(t, TARGET, 'target')
    if (t.distinctNames || t.source || t.allowZero) no('target option')
    const s = this.slot()
    if (t.bindAs) this.binds.set(t.bindAs, s)
    if (t.sameTarget || t.fromSelectionRef) {
      const from = t.sameTarget ? this.last : this.binds.get(t.fromSelectionRef)
      if (!from) no('unknown earlier target')
      this.add((g, f) => { f.v[s] = (f.v[from!] ?? []).filter(u => perm(g, u)) })
      return (this.last = s)
    }
    if (t.sourceRef) {
      if (t.sourceRef !== 'triggerSubject') no('sourceRef ' + t.sourceRef)
      this.add((g, f) => { f.v[s] = perm(g, f.ev.uid ?? -1) ? [f.ev.uid!] : [] })
      return (this.last = s)
    }
    if (isSelf(t)) {
      const { isSelfRef: _, ...rest } = t.filter ?? {}, p = permFilter({ ...rest, controller: undefined, controllerDefault: undefined }, this.binds)
      this.add((g, f) => { const me = perm(g, f.u); f.v[s] = me && p.test(g, me, f, f.v) && (!o.also || o.also(g, me, f, f.v)) ? [f.u] : [] })
      return (this.last = s)
    }
    const main = permFilter(t.controller ? { ...t.filter, controller: t.controller } : t.filter ?? {}, this.binds), alts = ((t.orFilters ?? []) as Ir[]).map(a => permFilter(a, this.binds))
    const pool = (g: Game, x: Ctx, v: V) => {
      let l = matching(g, main, x, v)
      for (const a of alts) for (const p of matching(g, a, x, v)) if (!l.includes(p)) l.push(p)
      if (o.also) l = l.filter(p => o.also!(g, p, x, v))
      return l
    }
    const by = t.chooser === 'opponent'
    if (t.totalDpCap !== undefined) {
      this.add((_, f) => { f.v[s] = [] })
      this.add((g, f) => {
        if (f.v.more) {
          const m = f.v.more
          delete f.v.more
          if (!m.length) return
          f.v[s].push(m[0])
        }
        const left = t.totalDpCap - f.v[s].reduce((a, u) => a + dpOf(g, perm(g, u)!), 0)
        const opts = pool(g, f, f.v).filter(p => !f.v[s].includes(p.uid) && dpOf(g, p) <= left).map(p => p.uid)
        if (!opts.length) return
        ask(g, f, { key: 'more', kind: 'perm', text: `Choose Digimon ${ending(verb)}, with up to ${left} DP in total`, opts, min: 0 })
        return AGAIN
      })
      return (this.last = s)
    }
    if (t.count === 'all') { this.add((g, f) => { f.v[s] = pool(g, f, f.v).map(p => p.uid) }); return (this.last = s) }
    const n: number = t.count ?? 1
    const min = o.min0 ? 0 : t.minimum ?? (t.upTo ? 0 : n), text = `Choose ${t.upTo ? 'up to ' : ''}${things(t, n, by)} ${ending(verb)}`.trim().replace(' . It', n > 1 ? '. They' : '. It')
    this.add((g, f) => ask(g, f, { key: s, kind: 'perm', text, opts: pool(g, f, f.v).map(p => p.uid), min, max: n, p: by ? opp(f.p) : f.p }))
    return (this.last = s)
  }

  /** Where cards outside the battle area can be taken from. */
  cardPool(filter: Ir, zones: string[], t: Ir = {}): (g: Game, x: Ctx, v: V) => number[] {
    const { hostFilter, isSelfRef, excludeSameNameAsOwnTamers, ...rest } = filter
    const pred = cardFilter(rest), alts = ((t.orFilters ?? []) as Ir[]).map(cardFilter), ok: CardPred = d => pred(d) || alts.some(a => a(d))
    const side: Side = filter.controller ?? filter.controllerDefault ?? 'mine'
    if (rest.faceUp !== undefined || rest.faceDown !== undefined) no('face-up cards')
    let host: PermFilter | undefined
    const own = isSelfRef || hostFilter?.isSelfRef || t.source === 'thisDigimon'
    if (hostFilter && !own) host = permFilter(hostFilter, this.binds)
    for (const z of zones) if (!['hand', 'trash', 'digivolutionCards', 'digivolutionCardsOrLinkCards'].includes(z)) no('cards from ' + z)
    if (rest.position) no('card position')
    return (g, x, v) => {
      const out: number[] = []
      for (const s of seats(side, x.p)) for (const z of zones) {
        if (z.startsWith('digivolutionCards')) {
          for (const p of g.pl[s].area) if (own ? p.uid === x.u : !host || host.test(g, p, x, v)) { out.push(...p.stack.slice(0, -1)); if (z !== 'digivolutionCards') out.push(...p.links) }
        } else out.push(...(z === 'hand' ? g.pl[s].hand : g.pl[s].trash))
      }
      const tamers = excludeSameNameAsOwnTamers ? g.pl[x.p].area.filter(p => p.kind === 'T').map(p => topDef(g, p).name) : []
      return out.filter(c => ok(def(g, c)) && !tamers.includes(def(g, c).name))
    }
  }
  zonesOf(a: Ir, fallback: string): string[] {
    const z = a.from ?? a.target?.from ?? a.target?.filter?.zone ?? fallback
    return [z].flat()
  }
  cards(t: Ir, zones: string[], verb: string, o: { min0?: boolean; also?: (g: Game, c: number, x: Ctx) => boolean; chooser?: string } = {}): string {
    only(t, ['filter', 'count', 'upTo', 'minimum', 'orFilters', 'bindAs', 'chooser', 'source', 'from', 'controller'], 'card target')
    if (t.source !== undefined && t.source !== 'thisDigimon') no('card source ' + t.source)
    const s = this.slot(), pool = this.cardPool(t.controller ? { ...t.filter, controller: t.controller } : t.filter, zones, t), by = (t.chooser ?? o.chooser) === 'opponent'
    if (t.bindAs) this.binds.set(t.bindAs, s)
    const all = (g: Game, x: Ctx, v: V) => o.also ? pool(g, x, v).filter(c => o.also!(g, c, x)) : pool(g, x, v)
    if (t.count === 'all') { this.add((g, f) => { f.v[s] = all(g, f, f.v) }); return s }
    const n: number = t.count ?? 1, min = o.min0 ? 0 : t.minimum ?? (t.upTo ? 0 : n), text = `Choose ${t.upTo ? 'up to ' : ''}${things(t, n, by, zones)} ${ending(verb)}`
    this.add((g, f) => ask(g, f, { key: s, kind: 'card', text, opts: all(g, f, f.v), min, max: n, p: by ? opp(f.p) : f.p }))
    return s
  }
  /** Yes or no. Jumps to `l` on no. */
  confirm(text: string, l: Label) {
    const s = this.slot()
    this.add((g, f) => { delete f.v[s]; ask(g, f, { key: s, kind: 'choice', text, opts: [1, 0] }) })
    this.jump(l, (_g, _x, v) => v![s][0] !== 1)
  }

  // ----- costs -----

  /** Adds a cost. Jumps to `l` if it can't be paid or is declined. */
  cost(c: Ir, l: Label, forced = false) {
    const t: Ir = c.target ?? {}
    only(c, ['kind', 'target', 'memory', 'controller', 'costs', 'to', 'bindResultAs', 'trackCount', 'destination', 'position', 'host', 'count', 'optional', 'trackColors', 'underFilter', 'bindHostAs'], 'cost ' + c.kind)
    if (c.destination || c.position || c.host) if (c.kind !== 'place') no('cost option')
    const n: number = t.count === 'all' ? no('cost all') : t.count ?? 1
    const exact = (s: string) => this.jump(l, (_g, _x, v) => v![s].length < (t.upTo ? 1 : n))
    const choose = (pool: (g: Game, x: Ctx, v: V) => number, pick: (min0: boolean) => string): string => {
      this.lacks(l, (g, x, v) => pool(g, x, v) < (t.upTo ? 1 : n))
      if (n > 1 && !t.upTo && !forced) this.confirm('Pay the cost?', l)
      const s = pick(!forced && (n === 1 || !!t.upTo))
      exact(s)
      return s
    }
    const track = (s: string) => {
      if (c.bindResultAs) this.binds.set(c.bindResultAs, s)
      if (c.trackColors) { const k = this.slot(); this.binds.set(c.trackColors, k); this.add((g, f) => { f.v[k] = [new Set(f.v[s].flatMap(i => def(g, i).colors)).size] }) }
      if (c.trackCount) { const k = this.slot(); this.binds.set(c.trackCount, k); this.add((_, f) => { f.v[k] = [f.v[s].length] }) }
    }
    const choosePerms = (verb: string, also?: (g: Game, p: Perm) => boolean): string => {
      if (isSelf(t)) {
        this.lacks(l, (g, x) => { const me = perm(g, x.u); return !me || (!!also && !also(g, me)) })
        if (!forced) this.confirm(asked(verb, t), l)
        return this.perms({ isSelf: true }, verb)
      }
      const keep = this.last, p = permFilter(t.filter ?? {}, this.binds), alts = ((t.orFilters ?? []) as Ir[]).map(a => permFilter(a, this.binds))
      const s = choose((g, x, v) => new Set([p, ...alts].flatMap(q => matching(g, q, x, v)).filter(q => !also || also(g, q))).size, min0 => this.perms(t, verb, { min0, also }))
      this.last = keep
      return s
    }
    const chooseCards = (verb: string, zones: string[]): string => {
      const pool = this.cardPool(t.filter ?? {}, zones, t)
      return choose((g, x, v) => pool(g, x, v).length, min0 => this.cards(t, zones, verb, { min0 }))
    }
    switch (c.kind) {
      case 'compound': for (const k of c.costs as Ir[]) this.cost(k, l, forced); return
      case 'suspend': { const s = choosePerms('Suspend', (g, p) => !p.suspended && !has(g, p, KW.noSuspend)); this.add((g, f) => { for (const u of f.v[s]) suspend(g, perm(g, u)!) }); track(s); return }
      case 'unsuspend': { const s = choosePerms('Unsuspend', (_, p) => p.suspended); this.add((g, f) => { for (const u of f.v[s]) unsuspend(g, perm(g, u)!) }); return }
      case 'deleteOwn': {
        const s = choosePerms('Delete')
        this.add((g, f) => { f.v.hold = f.v.gone ?? []; f.v.gone = []; leave(g, f.v[s].map(u => perm(g, u)!), { by: f.p }) })
        this.add((_, f) => { const paid = f.v.gone.length; f.v.gone = f.v.hold; if (!paid) f.pc = l.pc })
        track(s)
        return
      }
      case 'trash': {
        if (t.filter?.zone === 'security') {
          only(t.filter, ['zone', 'controller', 'controllerDefault', 'position'], 'security cost')
          if (t.filter.position !== 'top') no('security cost')
          this.cost({ kind: 'trashSecurityTop', controller: t.filter.controller, count: n }, l, forced); return
        }
        const zones = [t.filter?.zone ?? t.from ?? (t.filter?.isSelfRef ? 'self' : no('trash cost without a zone'))].flat() as string[]
        if (zones[0] === 'self') {
          const s = choosePerms('Trash')
          this.add((g, f) => leave(g, f.v[s].map(u => perm(g, u)!), { by: f.p }))
          return
        }
        const s = chooseCards('Trash', zones)
        this.trashCards(s)
        track(s)
        return
      }
      case 'return': {
        const zones = [t.filter?.zone ?? t.from ?? 'battleArea'].flat() as string[], to = c.to ?? (zones[0] === 'trash' ? t.filter?.controller === 'opponent' ? 'deckBottom' : no('return cost without a place') : 'hand')
        if (zones[0] === 'battleArea') {
          const s = choosePerms('Return to the ' + (to === 'hand' ? 'hand' : 'deck'))
          if (to === 'deckTopOrBottom') no('return to top or bottom')
          this.add((g, f) => leave(g, f.v[s].map(u => perm(g, u)!), { to, by: f.p }))
          return
        }
        const s = chooseCards('Return to the ' + (to === 'hand' ? 'hand' : 'deck'), zones)
        this.moveCards(s, to)
        track(s)
        return
      }
      case 'payMemory': {
        const m: number = c.memory ?? no('payMemory')
        this.lacks(l, (g, x) => (x.p === g.tp ? g.mem : -g.mem) - m < -10)
        if (!forced) this.confirm(`Pay ${m} memory?`, l)
        this.add((g, f) => memory(g, f.p, -m))
        return
      }
      case 'trashSecurityTop': {
        const k: number = c.count ?? 1
        if (c.controller && c.controller !== 'mine') no('cost on the opponent')
        this.lacks(l, (g, x) => g.pl[x.p].sec.length < k)
        if (!forced) this.confirm('Trash your top security card?', l)
        this.add((g, f) => { for (let i = 0; i < k; i++) trashSecurity(g, f.p, f.p) })
        return
      }
      case 'securityToHand': {
        const k: number = c.count ?? 1
        if (c.controller && c.controller !== 'mine') no('cost on the opponent')
        this.lacks(l, (g, x) => g.pl[x.p].sec.length < k)
        if (!forced) this.confirm('Add your top security card to your hand?', l)
        this.add((g, f) => { for (let i = 0; i < k; i++) { const x = popSec(g, f.p)!; toHand(g, x, true); fire(g, 'secRemoved', { owner: f.p, by: f.p, cards: [x] }) } })
        return
      }
      case 'place': {
        if (c.destination !== 'digivolutionStack' || (c.position ?? 'bottom') !== 'bottom') no('place cost')
        const under = c.underFilter, zones = [t.from ?? t.filter?.zone ?? 'hand'].flat() as string[]
        const host: Ir = c.host === 'self' ? { isSelf: true } : c.host === 'target' ? { filter: under ?? no('place host'), count: 1 } : typeof c.host === 'object' ? c.host : under ? { filter: under, count: 1 } : no('place host')
        const hp = isSelf(host) ? undefined : permFilter(host.filter ?? {}, this.binds)
        this.lacks(l, (g, x, v) => (hp ? !matching(g, hp, x, v).length : !perm(g, x.u)))
        const s = chooseCards('Place under a Digimon', zones), keep = this.last, h = this.perms(host, 'Place under')
        if (c.bindHostAs) this.binds.set(c.bindHostAs, h)
        this.last = keep
        this.placeUnder(s, h)
        track(s)
        return
      }
      default: no('cost ' + c.kind)
    }
  }
  /** Cards in slot s go to the bottom of the Digimon in slot h. */
  placeUnder(s: string, h: string) {
    this.add((g, f) => {
      const p = perm(g, f.v[h][0] ?? -1)
      if (!p) return
      const put: number[] = []
      for (const c of f.v[s]) if (ownerOf(g, c) === p.owner && take(g, c)) { p.stack.unshift(c); put.push(c); log(g, 'placeUnder', p.owner, { uid: p.uid, card: c }) }
      if (put.length) { fire(g, 'underAdded', { uid: p.uid, owner: p.owner, by: f.p, cards: put }, p); f.v.acted = [1] }
    })
  }
  trashCards(s: string) {
    this.add((g, f) => {
      const hand = [0, 0]
      for (const c of f.v[s]) {
        const o = ownerOf(g, c)
        if (g.pl[o].hand.includes(c)) hand[o]++
        const all = g.pl.flatMap(p => p.area), host = all.find(p => p.stack.includes(c)), plugged = all.find(p => p.links.includes(c))
        if (plugged) { trashLink(g, plugged, c); continue }
        if (host) { trashUnderCard(g, host, c); fire(g, 'underTrashed', { uid: host.uid, owner: host.owner, by: f.p, c }, host) }
        else if (take(g, c)) toTrash(g, c)
      }
      for (const o of [0, 1] as Seat[]) if (hand[o]) fire(g, 'handTrashed', { owner: o, by: f.p, cards: f.v[s] })
      if (f.v[s].length) f.v.acted = [1]
    })
  }
  moveCards(s: string, to: string) {
    if (to === 'hand') this.add((g, f) => { for (const c of f.v[s]) { const secret = !g.pl[ownerOf(g, c)].trash.includes(c); const from = takeFrom(g, c); if (from) { toHand(g, c, secret); if (from === 'under') overflow(g, c); f.v.acted = [1] } } })
    else if (to === 'deckBottom' || to === 'deckTop') {
      if (to === 'deckBottom') this.order(s, 'Put on the bottom of the deck, first card on top')
      this.add((g, f) => {
        for (const c of f.v[s]) {
          const from = takeFrom(g, c)
          if (!from) continue
          if (from === 'under') overflow(g, c)
          const o = ownerOf(g, c), pl = g.pl[o]
          if (def(g, c).kind === 'egg') pl.eggs.unshift(c); else if (to === 'deckTop') pl.deck.push(c); else pl.deck.unshift(c)
          log(g, to === 'deckTop' ? 'toDeckTop' : 'toDeckBottom', o, { card: c })
          f.v.acted = [1]
        }
      })
    } else no('return to ' + to)
  }
  order(s: string, text: string) {
    this.add((g, f) => { const l = f.v[s]; ask(g, f, { key: s, kind: 'order', text, opts: l, min: l.length, max: l.length }) })
  }

  // ----- actions -----

  actions(list: Ir[]) { for (const a of list) this.action(a) }

  action(a: Ir) {
    const skip: Label = { pc: -1 }, decline = a.preserveOncePerTurnOnDecline ? (this.kept ??= { pc: -1 }) : a.abortOnDecline ? this.end : skip
    for (const k of ['scalingSource', 'allowCostWithoutTarget', 'requiresDelayArmed', 'costOptions']) if (a[k] && k !== 'allowCostWithoutTarget') no('action.' + k)
    if (a.condition) { const c = this.cond(a.condition); this.jump(skip, (g, x, v) => !c(g, x, v)) }
    this.add((_, f) => { f.v.acted = [0] })
    const costs: Ir[] = [a.cost, a.additionalCost, ...(a.additionalCosts ?? [])].filter(Boolean)
    for (const c of costs) this.cost(c, decline)
    if (costs.length && a.payCostBeforeOptional === true && a.optional) no('optional after the cost')
    const { condition: _c, cost: _k, additionalCost: _1, additionalCosts: _2, abortOnDecline: _a, optional: _o, payCostBeforeOptional: _p, allowCostWithoutTarget: _w, preserveOncePerTurnOnDecline: _q, ...body } = a
    // "By ..., you may ...": after the cost the player can still say no to the rest.
    const again = costs.length > 0 && mayAfterCost && ['PlayWithoutCost', 'UseOptionWithoutCost', 'Digivolve', 'DnaDigivolve', 'Attack', 'Link'].includes(a.kind)
    this.body(body, { min0: !!a.optional && (!costs.length || again), decline: costs.length ? skip : decline, skip })
    this.mark(skip)
  }

  /** o.min0 = the player may decline. */
  body(a: Ir, o: { min0: boolean; decline: Label; skip: Label }) {
    const ok = (...k: string[]) => only(a, ['kind', ...k], a.kind)
    const t: Ir = a.target ?? { isSelf: true }
    const mayPick = o.min0 && !isSelf(t) && t.count !== 'all' && !t.sameTarget && !t.fromSelectionRef && t.totalDpCap === undefined
    const pickPerms = (verb: string, also?: (g: Game, p: Perm, x: Ctx, v: V) => boolean): string => {
      if (o.min0 && !mayPick) this.confirm(asked(verb, t), o.decline)
      const s = this.perms(t, verb, { min0: mayPick, also })
      if (mayPick) this.jump(o.decline, (_g, _x, v) => !v![s].length)
      return s
    }
    const each = (s: string, fn: (g: Game, p: Perm, f: Parameters<Step>[1]) => void) => this.add((g, f) => {
      for (const u of f.v[s]) { const p = perm(g, u); if (p && affects(g, f.p, p)) { fn(g, p, f); f.v.acted = [1] } }
    })
    /** A lasting change: on chosen Digimon, or on all that match now and later. */
    const change = (verb: string, t2: Mod['t'], val: Num, dur: string) => {
      const u = until(dur)
      if (t.count === 'all' || a.playerWide || a.playerScoped) {
        if (o.min0) this.confirm(asked(verb, t), o.decline)
        const { controller, controllerDefault, ...rest } = t.filter ?? {}
        const side: Side = a.playerScopedController ?? controller ?? controllerDefault ?? 'any', p = permFilter(rest, this.binds)
        if (t.orFilters || p.pool || t.count !== 'all') no('wide change')
        const fl = FILTERS.push((g, q, x) => p.test(g, q, x)) - 1
        if (rest.boundRef || rest.kind?.some((k: string) => k !== 'Digimon')) no('wide change')
        this.add((g, f) => {
          const v = val(g, f, f.v)
          for (const s of seats(side, f.p)) {
            g.pl[s].wide.push({ t: t2, v, until: u(g, f.p), fl, c: f.c, u: f.u, p: f.p, ev: {} })
            log(g, 'buffAll', s, { kind: t2, value: v })
          }
          if (t2 === 'dp' && v < 0) g.neg = true
          f.v.acted = [1]
        })
        return
      }
      const s = pickPerms(verb)
      each(s, (g, p, f) => addMod(g, p, t2, val(g, f, f.v), u(g, f.p)))
    }
    const plain = (text: string) => { if (o.min0) this.confirm(text, o.decline) }

    switch (a.kind) {
      case 'ModifyDP':
        ok('target', 'amount', 'duration', 'scaling', 'playerWide')
        change(`get ${a.amount < 0 ? '' : '+'}${a.amount} DP`, 'dp', amount(a.amount, a.scaling, this.binds), a.duration); return
      case 'GainKeyword': {
        ok('target', 'keyword', 'duration', 'scaling', 'playerWide', 'playerScoped', 'playerScopedController')
        only(a.keyword, ['keyword', 'amount'], 'keyword')
        if (a.keyword.keyword === 'Recovery') { if (!isSelf(t) || a.scaling) no('Recovery'); plain('Recovery?'); this.add((g, f) => { recover(g, f.p, a.keyword.amount ?? 1); f.v.acted = [1] }); return }
        if (a.keyword.keyword === 'SecurityAttack') change(`get Security Attack ${a.keyword.amount > 0 ? '+' : ''}${a.keyword.amount}`, 'sa', amount(a.keyword.amount, a.scaling, this.binds), a.duration)
        else { if (a.scaling || a.keyword.amount) no('keyword amount'); const b = keywordBit(a.keyword.keyword); change('gain ' + a.keyword.keyword, 'kw', () => b, a.duration) }
        return
      }
      case 'Restrict': {
        ok('target', 'restriction', 'duration', 'byOpponentEffectsOnly', 'whileMatchesTargetFilter')
        const b = a.byOpponentEffectsOnly ? FOE_RESTRICT[a.restriction] ?? no('restriction only for effects') : RESTRICT[a.restriction] ?? no('restriction ' + a.restriction)
        if (a.whileMatchesTargetFilter && t.count !== 'all') no('restriction while matching')
        change(CANT[a.restriction] ?? "can't do something", 'kw', () => b, a.duration); return
      }
      case 'GrantStatic': { ok('target', 'grant', 'duration', 'tokens'); const b = GRANT[a.grant] ?? no('grant ' + JSON.stringify(a.grant)); if (a.tokens?.length) no('grant tokens'); change("can't be blocked", 'kw', () => b, a.duration ?? no('grant duration')); return }
      case 'GrantCanAttackUnsuspended': ok('target', 'duration'); change('may attack unsuspended Digimon', 'kw', () => KW.hitUnsuspended, a.duration); return
      case 'ModifySecurityDP': {
        ok('controller', 'amount', 'duration', 'scaling')
        const u = until(a.duration), n = amount(a.amount, a.scaling, this.binds)
        plain('Change Security Digimon DP?')
        this.add((g, f) => { for (const s of seats(a.controller ?? 'mine', f.p)) g.pl[s].secMods.push({ t: 'dp', v: n(g, f, f.v), until: u(g, f.p) }); f.v.acted = [1] }); return
      }
      case 'Delete': { ok('target', 'controller', 'additionalSimultaneousTargets'); if (a.controller) t.controller ??= a.controller; const l = [pickPerms('Delete'), ...((a.additionalSimultaneousTargets ?? []) as Ir[]).map(q => this.perms(q, 'Delete'))]; this.add((g, f) => leave(g, [...new Set(l.flatMap(s => f.v[s]))].map(u => perm(g, u)!), { by: f.p })); this.add((_, f) => { f.v.acted = [f.v.gone?.length ? 1 : 0] }); return }
      case 'Return': {
        ok('target', 'to', 'from', 'bindResultAs', 'trackCount', 'order')
        const zones = this.zonesOf(a, 'battleArea')
        let s: string
        if (zones[0] === 'battleArea') {
          s = pickPerms('Return to the ' + (a.to === 'hand' ? 'hand' : 'deck'))
          this.add((g, f) => { f.v.hold = f.v.gone ?? []; f.v.gone = []; leave(g, f.v[s].map(u => perm(g, u)!), { to: a.to as LeaveTo, by: f.p }) })
          this.add((_, f) => { f.v.acted = [f.v.gone.length ? 1 : 0]; f.v.gone = f.v.hold })   // being returned is not being deleted
        } else {
          s = this.cards(t, zones, 'Return to the ' + (a.to === 'hand' ? 'hand' : 'deck'), { min0: o.min0 })
          if (o.min0) this.jump(o.decline, (_g, _x, v) => !v![s].length)
          this.moveCards(s, a.to)
        }
        if (a.bindResultAs) this.binds.set(a.bindResultAs, s)
        if (a.trackCount) { const k = this.slot(); this.binds.set(a.trackCount, k); this.add((_, f) => { f.v[k] = [f.v.acted[0] ? f.v[s].length : 0] }) }
        return
      }
      case 'Suspend': { ok('target', 'bindResultAs'); const s = pickPerms('Suspend'); each(s, (g, p) => { if (!has(g, p, KW.noSuspend)) suspend(g, p) }); if (a.bindResultAs) this.binds.set(a.bindResultAs, s); return }
      case 'Unsuspend': { ok('target'); const s = pickPerms('Unsuspend'); each(s, unsuspend); return }
      case 'DeDigivolve': {
        ok('target', 'amount', 'stopAtLevel', 'scaling')
        if (a.stopAtLevel !== undefined && a.stopAtLevel !== 3) no('stopAtLevel')
        const s = pickPerms(`De-Digivolve ${a.amount}`), k = this.slot(), n = amount(a.amount, a.scaling, this.binds)
        this.add((g, f) => { const m = n(g, f, f.v); f.v[k] = [m]; if (m > 1 && f.v[s].length) ask(g, f, { key: k, kind: 'choice', text: 'De-Digivolve by how many?', opts: Array.from({ length: m }, (_, i) => m - i) }) })
        each(s, (g, p, f) => { if (!has(g, p, KW.noDeDigivolve) && !(f.p !== p.owner && has(g, p, KX.foeNoDeDigivolve))) deDigivolve(g, p, f.v[k][0]) })
        return
      }
      case 'TrashDigivolution': {
        ok('target', 'amount', 'fromTop', 'choose', 'scaling', 'upTo', 'scope')
        const all = a.amount === 'all' || a.amount >= 99, n = all ? () => 99 : amount(a.amount, a.scaling, this.binds)
        if (a.scope) {                             // "any 4 digivolution cards from your opponent's Digimon"
          if (a.scope !== 'acrossDigimon' || a.fromTop || t.count !== 1 || isSelf(t)) no('TrashDigivolution scope')
          const p = permFilter(t.filter ?? {}, this.binds), k = this.slot(), from = (g: Game, x: Ctx, v: V) => matching(g, p, x, v).filter(q => affects(g, x.p, q)).flatMap(q => q.stack.slice(0, -1))
          this.jump(o.decline, (g, x, v) => !from(g, x, v).length)
          if (o.min0 && !a.upTo) this.confirm('Trash digivolution cards?', o.decline)
          this.add((g, f) => { const m = n(g, f, f.v); ask(g, f, { key: k, kind: 'card', text: `Choose ${a.upTo ? 'up to ' : ''}${m} digivolution cards to trash`, opts: from(g, f, f.v), min: a.upTo ? 0 : m, max: m }) })
          this.trashCards(k)
          return
        }
        // "Trash 2 of this Digimon's digivolution cards" (Digi-Burst) needs all of them.
        const need = a.choose && !a.upTo && !all && isSelf(t) ? a.amount as number : 1
        if (isSelf(t) && t.filter?.zone === 'digivolutionCards') t.filter = { ...t.filter, zone: undefined }
        if (need > 1) this.lacks(o.decline, (g, x) => (perm(g, x.u)?.stack.length ?? 0) <= need)
        const s = pickPerms('Trash digivolution cards', (_, p) => p.stack.length > need)
        if (a.choose) {
          const k = this.slot()
          this.add((g, f) => { const p = perm(g, f.v[s][0] ?? -1), m = n(g, f, f.v); f.v[k] = []; if (p) ask(g, f, { key: k, kind: 'card', text: `Choose ${a.upTo ? 'up to ' : ''}${m} digivolution ${m > 1 ? 'cards' : 'card'} to trash`, opts: p.stack.slice(0, -1), min: a.upTo ? 0 : m, max: m }) })
          this.trashCards(k)
          this.jump(o.decline, (_g, _x, v) => v![k].length < (a.upTo || all ? 0 : a.amount))
          return
        }
        each(s, (g, p, f) => {
          const list = a.fromTop ? p.stack.slice(0, -1).reverse() : p.stack.slice(0, -1)
          const cut = list.slice(0, n(g, f, f.v))
          for (const c of cut) trashUnderCard(g, p, c)
          if (cut.length) fire(g, 'underTrashed', { uid: p.uid, owner: p.owner, by: f.p, cards: cut }, p)
        })
        return
      }
      case 'GainMemory': { ok('amount', 'scaling'); plain(`Gain ${a.amount} memory?`); const n = amount(a.amount, a.scaling, this.binds); this.add((g, f) => { const m = n(g, f, f.v); if (m) { memory(g, f.p, m); f.v.acted = [1] } }); return }
      case 'SetMemory': { ok('value', 'controller'); if (a.controller === 'opponent') no('SetMemory opponent'); plain(`Set memory to ${a.value}?`); this.add((g, f) => { const now = f.p === g.tp ? g.mem : -g.mem; memory(g, f.p, a.value - now); f.v.acted = [1] }); return }
      case 'Draw': { ok('controller', 'amount', 'scaling'); plain(`Draw ${a.amount}?`); const n = amount(a.amount, a.scaling, this.binds); this.add((g, f) => { for (const s of seats(a.controller ?? 'mine', f.p)) if (draw(g, s, n(g, f, f.v))) f.v.acted = [1] }); return }
      case 'TrashTopDeck': { ok('controller', 'amount', 'scaling'); plain(`Trash the top ${a.amount} cards of the deck?`); const n = amount(a.amount, a.scaling, this.binds); this.add((g, f) => { for (const s of seats(a.controller ?? 'mine', f.p)) { if (g.pl[s].deck.length) f.v.acted = [1]; mill(g, s, n(g, f, f.v)) } }); return }
      case 'Recover': { ok('amount', 'controller'); plain('Recovery?'); this.add((g, f) => { recover(g, f.p, a.amount ?? 1); f.v.acted = [1] }); return }
      case 'SecurityManipulation': this.security(a, ok, plain); return
      case 'Trash': {
        ok('target', 'chooser', 'trackCount', 'bindResultAs')
        const zones = this.zonesOf(a, 'battleArea')
        if (zones[0] === 'battleArea') no('trash from the battle area')
        const s = this.cards(t, zones, 'Trash', { min0: o.min0, chooser: a.chooser })
        if (o.min0) this.jump(o.decline, (_g, _x, v) => !v![s].length)
        this.trashCards(s)
        if (a.bindResultAs) this.binds.set(a.bindResultAs, s)
        if (a.trackCount) { const k = this.slot(); this.binds.set(a.trackCount, k); this.add((_, f) => { f.v[k] = [f.v[s].length] }) }
        return
      }
      case 'SelectBind': { ok('target', 'chooser'); if (a.chooser === 'opponent') t.chooser = 'opponent'; if (!t.bindAs) no('SelectBind'); pickPerms('Choose'); return }
      case 'ActivateMain': { ok(); if (!this.main) no('no [Main] effect'); this.actions(this.main!); return }
      case 'AddToHandSelf': ok(); plain('Add this card to the hand?'); this.add((g, f) => { if (take(g, f.c)) { toHand(g, f.c); f.v.acted = [1] } }); return
      case 'PlaceInBattleAreaSelf': {
        ok()
        plain('Place this card in the battle area?')
        this.add((g, f) => { if (take(g, f.c)) { enter(g, f.c, 0, f.p); f.v.acted = [1] } }); return
      }
      case 'RevealAdd': this.reveal(a, ok, plain); return
      case 'PlayWithoutCost': this.play(a, t, ok, o); return
      case 'PlaceUnder': {
        ok('target', 'underFilter', 'position')
        if (a.position && a.position !== 'bottom') no('place on top')
        const self1 = isSelf(t)
        const host = permFilter(a.underFilter ?? no('place under what'), this.binds)
        this.jump(o.decline, (g, x, v) => !matching(g, host, x, v).length)
        let s: string
        if (self1) { if (o.min0) this.confirm('Place this card under a Digimon?', o.decline); s = this.slot(); this.add((_, f) => { f.v[s] = [f.c] }) }
        else { s = this.cards(t, this.zonesOf(a, 'hand'), 'Place under a Digimon', { min0: o.min0 }); this.jump(o.decline, (_g, _x, v) => !v![s].length) }
        this.placeUnder(s, this.perms({ filter: a.underFilter, count: 1 }, 'Place under'))
        return
      }
      case 'UseOptionWithoutCost': {
        ok('target', 'filter', 'from', 'payCost', 'reduceCostBy')
        const zones = [a.from ?? 'hand'].flat() as string[], own = a.target?.source === 'thisDigimon', { ...filter } = a.filter ?? a.target?.filter ?? no('which option')
        const price = (g: Game, c: number) => (a.payCost ? Math.max(0, playCost(g, c) - (a.reduceCostBy ?? 0)) : 0)
        const s = this.cards({ filter, count: 1, ...(own ? { source: 'thisDigimon' } : {}) }, zones, 'Use', { min0: o.min0, also: (g, c, x) => usable(g, c) && canUse(g, x.p, c) && (x.p === g.tp ? g.mem : -g.mem) - price(g, c) >= -10 })
        this.jump(o.decline, (_g, _x, v) => !v![s].length)
        this.add((g, f) => {
          const c = f.v[s][0], n = price(g, c)
          if (!take(g, c)) return
          useOption(g, f.p, c, n)
          f.v.acted = [1]
        })
        return
      }
      case 'Link': {
        ok('target', 'recipient', 'from', 'payCost', 'costDelta', 'allowBreedingRecipient')
        const self1 = isSelf(t) && !a.from, zones = this.zonesOf(a, ''), host: Ir = a.recipient ?? (self1 || !a.from ? no('link to what') : { isSelf: true })
        only(host, ['filter', 'count', 'isSelf', 'orFilters'], 'link to')
        if (!self1 && ((t.count ?? 1) !== 1 || t.upTo)) no('link several cards')
        if ((host.count ?? 1) !== 1 || (a.costDelta ?? 0) > 0) no('link')
        const alts = ((host.orFilters ?? []) as Ir[]), raise = alts.some(x => x.zone === 'breeding')
        if (raise !== !!a.allowBreedingRecipient || alts.some(x => x.zone !== 'breeding')) no('link to')
        const p = permFilter(isSelf(host) ? {} : host.filter ?? {}, this.binds), q = alts.map(({ zone: _, ...x }) => permFilter(x, this.binds))
        if (p.pool) no('link to')
        const price = (g: Game, r: Perm, c: number) => { const n = linkCost(g, r, c); return n === null ? null : a.payCost === false ? 0 : Math.max(0, n + (a.costDelta ?? 0)) }
        const hosts = (g: Game, c: number, x: Ctx, v: V): Perm[] => {
          const l = isSelf(host) ? [perm(g, x.u)].filter(y => !!y) : matching(g, p, x, v), b = g.pl[x.p].raise
          if (b && q.some(f => f.test(g, b, x, v))) l.push(b)
          return l.filter(r => r.owner === x.p && ((n: number | null) => n !== null && (x.p === g.tp ? g.mem : -g.mem) - n >= -10)(price(g, r, c)))
        }
        let s: string
        if (self1) { s = this.slot(); this.add((_, f) => { f.v[s] = [f.c] }); this.jump(o.decline, (g, x, v) => !hosts(g, x.c, x, v).length) }
        else { const { hasLinkRequirement: _, ...f } = t.filter ?? {}; s = this.cards({ ...t, filter: f }, zones, 'Link', { min0: o.min0, also: (g, c, x) => hosts(g, c, x, undefined).length > 0 }); this.jump(o.decline, (_g, _x, v) => !v![s].length) }
        const k = this.slot()
        this.add((g, f) => { const c = f.v[s][0]; ask(g, f, { key: k, kind: 'perm', text: `Link ${def(g, c).name} to which Digimon?`, opts: hosts(g, c, f, f.v).map(r => r.uid), min: self1 && o.min0 ? 0 : 1 }) })
        this.jump(o.decline, (_g, _x, v) => !v![k].length)
        this.add((g, f) => {
          const c = f.v[s][0], r = permOrRaise(g, f.v[k][0]), n = r && price(g, r, c)
          if (!r || n === null || n === undefined || !take(g, c)) return
          if (n) memory(g, f.p, -n)
          link(g, r, c, n, f.p)
          f.v.acted = [1]
        })
        return
      }
      case 'trashSecurityTop': ok('controller', 'count'); this.security({ kind: a.kind, op: 'trashTop', controller: a.controller, amount: a.count }, (...k) => only(a, ['kind', 'controller', 'count', ...k], a.kind), plain); return
      case 'Hatch': ok(); plain('Hatch a Digi-Egg?'); this.add((g, f) => { if (hatch(g, f.p)) f.v.acted = [1] }); return
      case 'Battle': {
        ok('attacker', 'target')
        if (!isSelf(a.attacker)) no('battle between others')
        this.jump(o.decline, (g, x) => !perm(g, x.u))
        const s = pickPerms('Battle')
        this.add((g, f) => { const me = perm(g, f.u), d = perm(g, f.v[s][0] ?? -1); if (me && d) { fight(g, me, d); f.v.acted = [1] } })
        return
      }
      case 'DnaDigivolve': {
        ok('materials', 'into', 'payCost')
        const m = permFilter(a.materials?.filter ?? {}, this.binds), { zone, controller: _c, controllerDefault: _d, ...rest } = a.into, p = cardFilter(rest)
        if (a.materials?.count !== 2 || m.pool || (zone && zone !== 'hand')) no('DNA digivolve')
        const pairs = (g: Game, x: Ctx, v: V, c: number) => dnaPairs(g, x.p, c).filter(([q, r, n]) => matches(g, m, q, x, v) && matches(g, m, r, x, v) && (!a.payCost || (x.p === g.tp ? g.mem : -g.mem) - n >= -10))
        const s = this.slot(), k1 = this.slot(), k2 = this.slot()
        this.add((g, f) => ask(g, f, { key: s, kind: 'card', text: 'Choose a card to DNA digivolve into', opts: g.pl[f.p].hand.filter(c => p(def(g, c)) && pairs(g, f, f.v, c).length > 0), min: o.min0 ? 0 : 1 }))
        this.jump(o.decline, (_g, _x, v) => !v![s].length)
        this.add((g, f) => ask(g, f, { key: k1, kind: 'perm', text: 'DNA digivolve: choose the Digimon that goes on top', opts: [...new Set(pairs(g, f, f.v, f.v[s][0]).map(q => q[0].uid))] }))
        this.add((g, f) => ask(g, f, { key: k2, kind: 'perm', text: 'DNA digivolve: choose the other Digimon', opts: pairs(g, f, f.v, f.v[s][0]).filter(q => q[0].uid === f.v[k1][0]).map(q => q[1].uid) }))
        this.add((g, f) => {
          const c = f.v[s][0], q = pairs(g, f, f.v, c).find(q => q[0].uid === f.v[k1][0] && q[1].uid === f.v[k2][0])
          if (!q || !take(g, c)) return
          if (a.payCost) memory(g, f.p, -q[2])
          dnaDigivolve(g, q[0], q[1], c, a.payCost ? q[2] : 0, f.p)
          f.v.acted = [1]
        })
        return
      }
      case 'ActivateForeignEffect': {
        ok('zone', 'fromTriggers', 'filter', 'count')
        if ((a.zone ?? 'battleArea') !== 'battleArea' || (a.count ?? 1) !== 1) no('activate another effect')
        const ons = (a.fromTriggers as string[]).map(x => TIMED[x]?.[0] ?? no('activate ' + x)), { zone: _z, ...rest } = a.filter, p = permFilter(rest, this.binds)
        const list = (g: Game, x: Ctx, q: Perm) => {
          const out: number[][] = []
          q.stack.forEach((c, i) => { const inh = i < q.stack.length - 1, sc = scriptOf(g.defs[c]); (inh ? sc.inh : sc.top).forEach((y, e) => { if (ons.includes(y.on!) && (!y.cond || y.cond(g, { c, u: q.uid, p: x.p, ev: {} }))) out.push([c, e, inh ? 1 : 0]) }) })
          return out
        }
        const s = this.slot(), k = this.slot()
        this.add((g, f) => ask(g, f, { key: s, kind: 'perm', text: 'Use an effect of which Digimon?', opts: matching(g, p, f, f.v).filter(q => list(g, f, q).length).map(q => q.uid), min: o.min0 ? 0 : 1 }))
        this.jump(o.decline, (_g, _x, v) => !v![s].length)
        this.add((g, f) => { const l = list(g, f, perm(g, f.v[s][0])!); ask(g, f, { key: k, kind: 'choice', text: 'Which effect?\n' + l.map(([c], i) => `${i + 1}: ${def(g, c).name}`).join('\n'), opts: l.map((_, i) => i + 10) }) })
        this.add((g, f) => { const q = perm(g, f.v[s][0]); if (!q) return; const [c, e, inh] = list(g, f, q)[f.v[k][0] - 10]; f.v.acted = [1]; activate(g, { c, u: q.uid, e, w: inh ? 'inh' : 'top', p: f.p, ev: { uid: q.uid, owner: q.owner, by: f.p } }) })
        return
      }
      case 'CostGatedBlock': ok('actions'); this.actions(a.actions); return
      case 'Modal': {
        ok('choose', 'options', 'labels')
        if (a.choose !== 1) no('choose several')
        const k = this.slot(), opts = a.options as Ir[][]
        const labels = opts.map(x => (Array.isArray(x) ? x : (x as Ir).actions).map(say).join(', then '))
        this.add((g, f) => { delete f.v[k]; ask(g, f, { key: k, kind: 'choice', text: 'Choose an effect\n' + labels.join('\n'), opts: opts.map((_, i) => i + 10), min: o.min0 ? 0 : 1 }) })
        this.jump(o.decline, (_g, _x, v) => !v![k].length)
        const done: Label = { pc: -1 }
        opts.forEach((x, i) => {
          const next: Label = { pc: -1 }
          this.jump(next, (_g, _x, v) => v![k][0] !== i + 10)
          this.actions(Array.isArray(x) ? x : (x as Ir).actions)
          this.jump(done, () => true)
          this.mark(next)
        })
        this.mark(done)
        return
      }
      case 'Digivolve': this.evolve(a, t, ok, o); return
      case 'Attack': {
        ok('target', 'withoutSuspending', 'attackTargetScope', 'mandatory')
        if (a.attackTargetScope && typeof a.attackTargetScope !== 'string') no('attack scope')
        const scope = a.attackTargetScope, free = !!a.withoutSuspending
        if (scope && !['any', 'player', 'digimon'].includes(scope)) no('attack scope ' + scope)
        const targets = (g: Game, p: Perm) => attackTargets(g, p).filter(u => (scope === 'player' ? u < 0 : scope === 'digimon' ? u >= 0 : true))
        const can = (g: Game, p: Perm) => !attackOf(g) && p.kind === 'D' && !has(g, p, KW.noAttack) && (free || !p.suspended) && (p.entered !== g.turn || has(g, p, KW.rush)) && targets(g, p).length > 0
        const s = pickPerms('Attack', can), k = this.slot()
        this.add((g, f) => { const p = perm(g, f.v[s][0] ?? -1); f.v[k] = []; if (p) ask(g, f, { key: k, kind: 'attack', text: 'Attack what?', opts: targets(g, p) }) })
        this.add((g, f) => { if (f.v[k].length) { startAttack(g, f.v[s][0], f.v[k][0], free); f.v.acted = [1] } })
        return
      }
      case 'Prevent': {
        ok('mode')
        const all = this.saves
        if (all) { this.add((g, f) => { for (const u of leaving(g)?.uids ?? []) { const q = perm(g, u); if (q && matches(g, all, q, f)) save(g, u) } f.v.acted = [1] }); return }
        if (a.mode !== undefined && !['leavePlay', 'delete'].includes(a.mode)) no('prevent ' + a.mode); this.add((g, f) => { save(g, f.ev.uid!); f.v.acted = [1] }); return
      }
      default: no('action ' + a.kind)
    }
  }

  security(a: Ir, ok: (...k: string[]) => void, plain: (t: string) => void) {
    ok('op', 'controller', 'amount', 'source', 'from', 'toTop', 'faceUp', 'faceDown', 'scaling', 'position')
    if (a.faceUp && (a.op !== 'placeAsSecurity' || a.source)) no('face-up security')
    if (a.position && a.op !== 'toHand') no('security position')
    const side: Side = a.controller ?? 'mine', n = amount(a.amount ?? 1, a.scaling, this.binds)
    const deck = (a.source === undefined || a.source === 'deck') && (a.from === undefined || a.from[0] === 'deck')
    switch (a.op) {
      case 'trashTop': case 'trash': if (a.source || a.from || (a.op === 'trash' && a.toTop !== true)) no('trashTop source'); plain('Trash the top security card?'); this.add((g, f) => { for (const s of seats(side, f.p)) for (let i = n(g, f, f.v); i > 0 && g.pl[s].sec.length; i--) { trashSecurity(g, s, f.p); f.v.acted = [1] } }); return
      case 'addTop': case 'placeFromDeck': {
        if (a.op === 'placeFromDeck' && a.toTop === false) no('security from the deck to the bottom')
        if (!deck) no('security addTop source')
        plain('Recovery?')
        this.add((g, f) => { for (const s of seats(side, f.p)) { recover(g, s, n(g, f, f.v)); f.v.acted = [1] } }); return
      }
      case 'toHand': {
        if (a.source || a.from || ![undefined, 'top', 'bottom'].includes(a.position)) no('security toHand source')
        const low = a.toTop === false || a.position === 'bottom'
        plain(`Add the ${low ? 'bottom' : 'top'} security card to the hand?`)
        this.add((g, f) => { for (const s of seats(side, f.p)) for (let i = n(g, f, f.v); i > 0 && g.pl[s].sec.length; i--) { const shown = g.up.includes(g.pl[s].sec[low ? 0 : g.pl[s].sec.length - 1]), c = popSec(g, s, low)!; toHand(g, c, !shown); fire(g, 'secRemoved', { owner: s, by: f.p, cards: [c] }); f.v.acted = [1] } }); return
      }
      case 'shuffle': this.add((g, f) => { for (const s of seats(side, f.p)) shuffle(g, g.pl[s].sec) }); return
      case 'placeAsSecurity': {
        if (!a.source) {           // this card
          plain('Place this card in security?')
          this.add((g, f) => { if (take(g, f.c)) { const o = ownerOf(g, f.c); if (a.toTop === false) g.pl[o].sec.unshift(f.c); else g.pl[o].sec.push(f.c); if (a.faceUp) g.up.push(f.c); log(g, 'toSecurity', o, { card: f.c, faceUp: !!a.faceUp }); fire(g, 'secAdded', { owner: o, by: f.p }); f.v.acted = [1] } })
          return
        }
        if (typeof a.source === 'object' && !a.from && !a.amount && a.toTop !== false && (a.source.filter?.kind ?? []).join() === 'Digimon' && !a.source.filter.zone) {   // a Digimon in play
          const s = this.perms(a.source, 'Place on top of security')
          this.add((g, f) => { const l = f.v[s].map(u => perm(g, u)!); if (l.length) f.v.acted = [1]; leave(g, l, { to: 'security', by: f.p }) })
          return
        }
        if (typeof a.source !== 'object' || !a.from || a.amount) no('placeAsSecurity source')
        const s = this.cards(a.source, a.from, 'Place in security')
        this.add((g, f) => { for (const c of f.v[s]) { const from = takeFrom(g, c); if (!from) continue; if (from === 'under') overflow(g, c); const o = ownerOf(g, c); if (a.toTop === false) g.pl[o].sec.unshift(c); else g.pl[o].sec.push(c); log(g, 'toSecurity', o, { card: c }); fire(g, 'secAdded', { owner: o, by: f.p }); f.v.acted = [1] } })
        return
      }
      default: no('security ' + a.op)
    }
  }

  reveal(a: Ir, ok: (...k: string[]) => void, plain: (t: string) => void) {
    ok('revealCount', 'add', 'rest', 'controller', 'trackCount')
    if (a.controller && a.controller !== 'mine') no('reveal the opponent\'s deck')
    plain(`Reveal the top ${a.revealCount} cards?`)
    const r = this.slot(), got = this.slot()
    this.add((g, f) => {
      const pl = g.pl[f.p], l: number[] = []
      for (let i = 0; i < a.revealCount && pl.deck.length; i++) l.push(pl.deck.pop()!)
      g.limbo.push(...l)
      f.v[r] = l; f.v[got] = [0]
      log(g, 'reveal', f.p, { cards: l.slice() })
    })
    for (const d of a.add as Ir[]) {
      only(d, ['filter', 'orFilters', 'count', 'to', 'optional', 'upTo', 'payCost', 'orDispositions'], 'reveal add')
      if (d.orDispositions) {                      // "add 1 ... to the hand, or you may place 1 ... under this Digimon"
        const o = d.orDispositions[0] as Ir, s = this.slot(), k = this.slot(), h = this.slot()
        only(o, ['to', 'filter', 'underFilter'], 'reveal or')
        if (d.orDispositions.length !== 1 || o.to !== 'placeUnder' || !isSelf({ filter: o.underFilter }) || (d.to ?? 'hand') !== 'hand' || d.count !== 1 || d.orFilters || d.optional || d.upTo) no('reveal or')
        const p = cardFilter(d.filter), q = cardFilter(o.filter)
        this.add((g, f) => { const main = f.v[r].filter(c => p(def(g, c))), host = !!perm(g, f.u); ask(g, f, { key: s, kind: 'card', text: 'Choose a card to add to your hand or place under this Digimon', opts: f.v[r].filter(c => main.includes(c) || (host && q(def(g, c)))), min: main.length ? 1 : 0 }) })
        this.add((g, f) => {
          const c = f.v[s][0]
          f.v[k] = [0]
          if (c === undefined) return
          const a1 = p(def(g, c)), b1 = q(def(g, c)) && !!perm(g, f.u)
          if (a1 && b1) ask(g, f, { key: k, kind: 'choice', text: 'What to do with it?\nAdd it to your hand\nPlace it under this Digimon', opts: [10, 11] }); else f.v[k] = [b1 ? 11 : 10]
        })
        this.add((g, f) => {
          const c = f.v[s][0]
          f.v[h] = [f.u]
          if (c === undefined) return
          removeFrom(f.v[r], c)
          if (f.v[k][0] === 10) { removeFrom(g.limbo, c); toHand(g, c); f.v[got][0]++; f.v.acted = [1]; f.v[s] = [] }
        })
        this.placeUnder(s, h)
        continue
      }
      const to = d.to ?? 'hand', s = this.slot(), p = cardFilter(d.filter), alts = ((d.orFilters ?? []) as Ir[]).map(cardFilter)
      if (!['hand', 'trash', 'play', 'security'].includes(to) || d.payCost) no('reveal to ' + to)
      const n: number = d.count === 'all' ? 99 : d.count
      this.add((g, f) => ask(g, f, { key: s, kind: 'card', text: `Choose ${d.upTo || n > 9 ? 'cards' : n > 1 ? n + ' cards' : '1 card'} ${to === 'hand' ? 'to add to your hand' : to === 'play' ? 'to play' : to === 'trash' ? 'to trash' : 'to place in your security'}`,
        opts: f.v[r].filter(c => p(def(g, c)) || alts.some(q => q(def(g, c)))), min: d.optional || d.upTo ? 0 : n, max: n }))
      this.add((g, f) => {
        for (const c of f.v[s]) {
          removeFrom(f.v[r], c); removeFrom(g.limbo, c)
          if (to === 'hand') { toHand(g, c); f.v[got][0]++ } else if (to === 'trash') toTrash(g, c)
          else if (to === 'play') enter(g, c, 0, f.p)
          else { g.pl[f.p].sec.push(c); log(g, 'toSecurity', f.p, { card: c }); fire(g, 'secAdded', { owner: f.p, by: f.p }) }
          f.v.acted = [1]
        }
      })
    }
    if (a.trackCount) this.binds.set(a.trackCount, got)
    if (a.rest === 'trash') this.add((g, f) => { for (const c of f.v[r]) { removeFrom(g.limbo, c); toTrash(g, c) } })
    else if (a.rest === 'deckBottom' || a.rest === 'deckBottomAnyOrder' || a.rest === 'deckTop') {
      const top = a.rest === 'deckTop'
      this.order(r, top ? 'Put back on top, first card ends on top' : 'Put on the bottom of the deck, first card on top')
      this.add((g, f) => {
        const l = f.v[r], pl = g.pl[f.p]
        for (const c of l) removeFrom(g.limbo, c)
        if (top) pl.deck.push(...l.slice().reverse()); else for (const c of l) pl.deck.unshift(c)
        if (l.length) log(g, top ? 'toDeckTop' : 'toDeckBottom', f.p, { count: l.length })
      })
    } else no('reveal rest ' + a.rest)
  }

  play(a: Ir, t: Ir, ok: (...k: string[]) => void, o: { min0: boolean; decline: Label }) {
    ok('target', 'from', 'payCost', 'suppressOnPlayEffects', 'suspended', 'reduceCostBy', 'fromOwnDigivolutionStack', 'bindResultAs', 'playedByDecode')
    const price = (g: Game, c: number) => (a.payCost ? Math.max(0, playCost(g, c) - (a.reduceCostBy ?? 0)) : 0)
    const playable = (g: Game, c: number, x: Ctx) => ['digimon', 'tamer'].includes(def(g, c).kind) && (!a.payCost || (x.p === g.tp ? g.mem : -g.mem) - price(g, c) >= -10)
    let s: string
    if (isSelf(t) && !t.filter?.zone && !a.fromOwnDigivolutionStack) {
      if (o.min0) this.confirm('Play this card?', o.decline)
      s = this.slot()
      this.add((g, f) => { f.v[s] = [f.c] })
    } else {
      const zones = a.fromOwnDigivolutionStack ? ['digivolutionCards'] : this.zonesOf(a, 'hand')
      const tt = a.fromOwnDigivolutionStack ? { ...t, filter: { ...t.filter, zone: undefined, isSelfRef: true } } : t
      s = this.cards(tt, zones, 'Play', { min0: o.min0, also: playable })
      if (o.min0) this.jump(o.decline, (_g, _x, v) => !v![s].length)
    }
    const k = this.slot()
    if (a.bindResultAs) this.binds.set(a.bindResultAs, k)
    // Assembly also works when an effect plays the card.
    const asm = this.slot(), mats = this.slot(), noAsm: Label = { pc: -1 }
    this.add((g, f) => {
      f.v[mats] = []; f.v[asm] = []
      const c = f.v[s][0], l = f.v[s].length === 1 && c !== undefined && scriptOf(g.defs[c]).assembly ? assemblies(g, c).filter(() => !g.pl[ownerOf(g, c)].trash.includes(c)) : []
      if (l.length) ask(g, f, { key: asm, kind: 'choice', text: 'Use Assembly?', opts: [1, 0] })
    })
    this.jump(noAsm, (_g, _x, v) => v![asm][0] !== 1)
    this.add((g, f) => pickMaterial(g, f, f.v[s][0], assemblies(g, f.v[s][0])[0] ?? 0, mats))
    this.mark(noAsm)
    this.add((g, f) => {
      f.v[k] = []
      for (const c of f.v[s]) {
        const cost = Math.max(0, price(g, c) - (a.payCost && f.v[mats].length ? scriptOf(g.defs[c]).assembly![0].less : 0))
        if (!take(g, c)) continue
        if (cost) memory(g, f.p, -cost)
        const p = enter(g, c, cost, f.p, !!a.suppressOnPlayEffects, f.v[mats])
        if (a.suspended) p.suspended = true
        f.v[k].push(p.uid)
        f.v.acted = [1]
      }
    })
    this.last = k
  }

  evolve(a: Ir, t: Ir, ok: (...k: string[]) => void, o: { min0: boolean; decline: Label }) {
    ok('target', 'into', 'from', 'payCost', 'ignoreRequirements', 'costOverride', 'reduceCost', 'costDelta')
    if (!a.into) no('digivolve into')
    const filter: Ir = a.into.filter ?? a.into
    if (a.into.filter) only(a.into, ['filter', 'count'], 'digivolve into')
    if (a.costDelta && a.costDelta > 0) no('digivolve at a higher cost')
    const pool = this.cardPool(filter, a.from ?? ['hand']), less = a.reduceCost ?? -(a.costDelta ?? 0)
    if (typeof less !== 'number') no('digivolve reduction')
    const price = (g: Game, p: Perm, c: number): number | null => {
      if (def(g, c).kind !== 'digimon') return null
      const base = a.ignoreRequirements ? (a.payCost ? a.costOverride ?? no('cost when ignoring requirements') : 0) : evoCost(g, p, c)
      if (base === null) return null
      return a.payCost ? Math.max(0, (a.costOverride ?? base) - less) : 0
    }
    const opts = (g: Game, p: Perm, x: Ctx, v: V) => has(g, p, KW.noDigivolve) ? [] : pool(g, x, v).filter(c => { const n = price(g, p, c); return n !== null && (x.p === g.tp ? g.mem : -g.mem) - n >= -10 })
    const may = o.min0 && !isSelf(t)
    const s = this.perms(t, 'Digivolve', { min0: may && !t.sameTarget && !t.fromSelectionRef, also: (g, p, x, v) => opts(g, p, x, v).length > 0 }), k = this.slot()
    this.add((g, f) => { const p = perm(g, f.v[s][0] ?? -1); f.v[k] = []; if (p) ask(g, f, { key: k, kind: 'card', text: 'Choose a card to digivolve into', opts: opts(g, p, f, f.v), min: o.min0 ? 0 : 1 }) })
    this.jump(o.decline, (_g, _x, v) => !v![k].length)
    this.add((g, f) => {
      const p = perm(g, f.v[s][0])!, c = f.v[k][0], n = price(g, p, c) ?? 0
      take(g, c)
      if (n) memory(g, f.p, -n)
      digivolve(g, p, c, n, f.p)
      f.v.acted = [1]
    })
  }
}

// ---------- whole effects ----------

const TIMED: Record<string, [On, 'mine' | 'opponent' | undefined]> = {
  OnPlay: ['play', undefined], WhenDigivolving: ['evo', undefined], WhenAttacking: ['attack', undefined], OnDeletion: ['deletion', undefined], EndOfAttack: ['endAttack', undefined],
  Counter: ['counter', undefined], WhenLinking: ['linking', undefined], WhenMoving: ['moved', undefined], WhenBlocked: ['blocked', undefined],
  StartOfYourTurn: ['startTurn', 'mine'], StartOfOpponentsTurn: ['startTurn', 'opponent'], StartOfYourMainPhase: ['startMain', 'mine'], StartOfOpponentsMainPhase: ['startMain', 'opponent'],
  EndOfYourTurn: ['endTurn', 'mine'], EndOfOpponentsTurn: ['endTurn', 'opponent'], EndOfAllTurns: ['endTurn', undefined],
}
const TURN: Record<string, 'mine' | 'opponent' | undefined> = { YourTurn: 'mine', OpponentsTurn: 'opponent', AllTurns: undefined, Static: undefined }
/** Events a "when ..." effect can wait for. side = whose cards they are about when the data doesn't say. */
const EVENT: Record<string, [On, Side]> = {
  whenPlayed: ['anyPlayed', 'any'], whenSuspended: ['anySuspended', 'any'], whenUnsuspended: ['anyUnsuspended', 'any'], onDeletionOf: ['anyDeleted', 'any'],
  whenOneOfYoursDigivolves: ['anyEvo', 'mine'], whenAnyDigivolves: ['anyEvo', 'any'], whenOpponentAttacks: ['anyAttack', 'opponent'], whenAttacking: ['anyAttack', 'mine'],
  whenDeletesInBattle: ['battleWon', 'mine'], whenBattleWon: ['battleWon', 'mine'], whenBlockerActivated: ['blockerUsed', 'mine'], whenMovedFromBreeding: ['anyMoved', 'mine'],
  onAddDigivolutionCards: ['underAdded', 'mine'], whenLinked: ['anyLinked', 'mine'],
  onDigivolutionCardDiscarded: ['discarded', 'mine'], onDigivolutionCardsDiscardedBatch: ['discarded', 'mine'],
  whenAttackTargetSwitched: ['switched', 'any'], whenSecurityRemoved: ['secRemoved', 'any'], whenAddSecurity: ['secAdded', 'any'],
}
const turnIs = (w: 'mine' | 'opponent' | undefined) => (w === 'mine' ? (g: Game, p: Seat) => g.tp === p : w === 'opponent' ? (g: Game, p: Seat) => g.tp !== p : () => true)
const EFFECT = ['sharedUseKey', 'isFromTrash', 'trigger', 'actions', 'keywords', 'isInherited', 'isSecurity', 'isLinked', 'isFromHand', 'condition', 'frequency', 'optional', 'cost', 'timing', 'turnCondition']
const once = (e: Ir) => (e.frequency === 'OncePerTurn' ? 1 : e.frequency === 'TwicePerTurn' ? 2 : undefined)
const both = (a: Cond | undefined, b: Cond | undefined): Cond | undefined => (a && b ? (g, x) => a(g, x) && b(g, x) : a ?? b)

/** Continuous effects. Returns false if this action is not one. */
function continuous(s: Script, e: Ir, a: Ir, turn: (g: Game, p: Seat) => boolean): void {
  const out = e.isSecurity ? (s.upCont ??= []) : e.isLinked ? (s.linkCont ??= []) : e.isInherited ? s.inhCont : s.cont
  const gate = lateCondition(e.condition), c1 = lateCondition(a.condition), c2 = lateCondition(a.while)
  const late = gate.late || c1.late || c2.late
  const t: Ir = a.target ?? { isSelf: true }
  const open = (g: Game, src: Perm) => {
    if (!turn(g, src.owner)) return false
    const x: Ctx = { c: topCard(src), u: src.uid, p: src.owner, ev: {} }
    return (!gate.test || gate.test(g, x)) && (!c1.test || c1.test(g, x)) && (!c2.test || c2.test(g, x))
  }
  const ctx = (src: Perm): Ctx => ({ c: topCard(src), u: src.uid, p: src.owner, ev: {} })
  const put = (what: Pick<Cont, 'dp' | 'sa' | 'kw' | 'ln'>) => {
    only(t, ['filter', 'count', 'isSelf', 'orFilters'], 'continuous target')
    if (isSelf(t)) {
      const { isSelfRef: _, controller: _1, controllerDefault: _2, ...rest } = t.filter ?? {}, p = permFilter(rest)
      out.push({ self: true, late: late || p.late, on: (g, src, tgt) => open(g, src) && p.test(g, tgt, ctx(src)), ...what })
      return
    }
    if (t.count !== 'all') no('continuous effect on a chosen target')
    const fs = [t.filter ?? {}, ...(t.orFilters ?? [])].map((f: Ir) => permFilter(f))
    if (fs.some(f => f.pool)) no('continuous superlative')
    out.push({ self: false, late: late || fs.some(f => f.late), on: (g, src, tgt) => open(g, src) && fs.some(f => matches(g, f, tgt, ctx(src))), ...what })
  }
  const num = (base: number, sc: Ir | undefined) => { const n = amount(base, sc); return (g: Game, src: Perm) => n(g, ctx(src)) }
  const keyword = (k: Ir, sc?: Ir) => {
    only(k, ['keyword', 'amount'], 'keyword')
    if (k.keyword === 'SecurityAttack') put({ sa: num(k.amount, sc) })
    else if (k.keyword === 'Link') { if (sc || e.isSecurity) no('Link keyword'); put({ ln: k.amount }) }
    else { if (sc) no('keyword scaling'); put({ kw: keywordBit(k.keyword) }) }
  }
  const ok = (...k: string[]) => only(a, ['kind', 'condition', 'target', 'duration', ...k], 'continuous ' + a.kind)
  switch (a.kind) {
    case 'ModifyDP': ok('amount', 'scaling', 'continuous'); put({ dp: num(a.amount, a.scaling) }); return
    case 'GainKeyword': ok('keyword', 'scaling'); keyword(a.keyword, a.scaling); return
    case 'Restrict': ok('restriction', 'while', 'whileMatchesTargetFilter'); put({ kw: RESTRICT[a.restriction] ?? no('restriction ' + a.restriction) }); return
    case 'GrantStatic': ok('grant', 'tokens'); if (a.tokens?.length) no('grant ' + a.grant); put({ kw: GRANT[a.grant] ?? no('grant ' + JSON.stringify(a.grant)) }); return
    case 'GrantCanAttackUnsuspended': ok(); put({ kw: KW.hitUnsuspended }); return
    case 'Aura': {
      ok('effect', 'while', 'scaling')
      const f: Ir = a.effect
      if (f.kind === 'modifyDP') put({ dp: num(f.amount, a.scaling) })
      else if (f.kind === 'keyword') keyword(f.keyword, a.scaling)
      else if (f.kind === 'securityAttack') put({ sa: num(f.amount, a.scaling) })
      else if (f.kind === 'restriction') put({ kw: RESTRICT[f.restriction] ?? no('restriction ' + f.restriction) })
      else no('aura ' + f.kind)
      return
    }
    case 'ModifySecurityDP': {
      ok('controller', 'amount')
      if (e.isInherited || (a.controller ?? 'mine') !== 'mine' || s.secDp) no('security DP')
      s.secDp = (g, src) => (open(g, src) ? a.amount : 0)
      return
    }
    case 'Digivolve': {
      ok('into', 'payCost', 'from', 'costOverride', 'ignoreRequirements', 'optional')
      if (!isSelf(t) || e.isInherited || !a.ignoreRequirements || a.costOverride === undefined || !a.payCost) no('continuous digivolve')
      const p = cardFilter(a.into.filter ?? a.into);
      (s.altEvo ??= []).push((g, base, into) => (open(g, base) && p(into) ? a.costOverride : null))
      return
    }
    case 'WaiveColorRequirement': {
      ok()
      if (!isSelf(t)) no('waive for others')
      const w = a.condition ? condition(a.condition) : () => true
      s.noColor = (g, p) => w(g, { c: -1, u: -1, p, ev: {} })
      return
    }
    default: no('continuous ' + a.kind)
  }
}

function subTrigger(s: Script, e: Ir, a: Ir, turn: (g: Game, p: Seat) => boolean) {
  only(a, ['kind', 'event', 'sourceFilter', 'triggerFilter', 'fireCondition', 'activationCondition', 'condition', 'actions', 'cost', 'optional', 'abortOnDecline', 'notSimultaneous', 'oncePerTurnKey', 'turnScope', 'hostFilter', 'requireByEffect', 'addedDigivolutionCardFilter', 'linkedCardFilter'], 'when')
  const [on, side] = EVENT[a.event] ?? no('event ' + a.event)
  const sf: Ir | undefined = a.sourceFilter && a.triggerFilter ? { ...a.sourceFilter, ...a.triggerFilter } : a.sourceFilter ?? a.triggerFilter
  if (on === 'discarded' && (Object.keys(a.sourceFilter ?? {}).join() !== 'isSelfRef' || a.triggerFilter || !e.isInherited)) no('event about other digivolution cards')
  if (a.requireByEffect && on !== 'discarded') no('when.requireByEffect')
  if (a.addedDigivolutionCardFilter && on !== 'underAdded' || a.linkedCardFilter && on !== 'anyLinked') no('when: added card')
  const added = a.addedDigivolutionCardFilter && cardFilter(a.addedDigivolutionCardFilter), plugged = a.linkedCardFilter && cardFilter(a.linkedCardFilter)
  const b = new Builder(0), secEvent = on === 'secRemoved' || on === 'secAdded'
  let who: PermFilter | undefined
  if (sf) { if (secEvent) only(sf, ['controller', 'controllerDefault', 'zone'], 'security event'); else who = permFilter({ ...sf, controller: sf.controller ?? sf.controllerDefault ?? side }) }
  const secSide: Side = secEvent ? sf?.controller ?? sf?.controllerDefault ?? side : 'any'
  const host = a.hostFilter && permFilter(a.hostFilter)
  const c1 = e.condition && condition(e.condition), c2 = a.condition && condition(a.condition), c3 = a.activationCondition && condition(a.activationCondition)
  const fc = a.fireCondition && condition(a.fireCondition)
  const scope = turnIs(a.turnScope === 'yourTurn' ? 'mine' : a.turnScope === 'opponentsTurn' ? 'opponent' : undefined)
  const eff: Eff = {
    on, once: once(e), cond: both(both(c1, c2), c3),
    when: (g, x, subj) => {
      if (!turn(g, x.p) || !scope(g, x.p)) return false
      if (secEvent && !seats(secSide, x.p).includes(x.ev.owner!)) return false
      if (!secEvent && (who ? !subj || !seats(who.seat, x.p).includes(subj.owner) || !who.test(g, subj, x) : side !== 'any' && subj?.owner !== (side === 'mine' ? x.p : opp(x.p)))) return false
      if (host && !host.test(g, perm(g, x.u)!, x)) return false
      if (added && !x.ev.cards?.some(c => added(def(g, c)))) return false
      if (plugged && !plugged(def(g, x.ev.c!))) return false
      return !fc || fc(g, x)
    },
    steps: [],
  }
  if (who?.pool) no('superlative event')
  gate(b, e)
  if (a.cost || a.optional) { if (a.cost) b.cost(a.cost, b.end); else b.confirm('Use this effect?', b.end) }
  b.actions(a.actions)
  eff.steps = b.finish()
  home(s, e).push(eff)
}
/** Where an effect lives: on top, as an inherited effect, face up in security or in the trash. */
const home = (s: Script, e: Ir): Eff[] => (e.isSecurity ? (s.up ??= []) : e.isFromTrash ? (s.trash ??= []) : e.isLinked ? (s.link ??= []) : e.isInherited ? s.inh : s.top)

/** "You may" and "By ..." in front of a whole effect. */
function gate(b: Builder, e: Ir) {
  if (e.cost) b.cost(e.cost, b.end)
  else if (e.optional) b.confirm('Use this effect?', b.end)
}

/** "When it would leave the battle area, you may ..." */
function replacement(s: Script, e: Ir, a: Ir, turn: (g: Game, p: Seat) => boolean) {
  only(a, ['kind', 'event', 'mode', 'sourceFilter', 'target', 'leaveCause', 'cost', 'optional', 'actions', 'condition', 'abortOnDecline', 'exceptDigiXros', 'additionalCosts', 'affectsAll', 'into', 'amount'], 'would')
  if (a.event === 'wouldDigivolve' || a.event === 'wouldBePlayed') { cheaper(s, e, a, turn); return }
  if (a.into || a.amount) no('would: into')
  if (!['wouldBeDeleted', 'wouldLeavePlay', 'wouldLeaveBattleArea'].includes(a.event)) no('event ' + a.event)
  if (a.mode !== undefined && a.mode !== 'prevent' && a.mode !== 'instead') no('would: ' + a.mode)
  const f = a.sourceFilter ?? a.target?.filter, p = permFilter(f ?? { isSelfRef: true }), cause = LEAVE_CAUSE[a.leaveCause ?? 'any'] ?? no('cause ' + a.leaveCause)
  if (p.pool) no('would: superlative')
  const c = both(e.condition && condition(e.condition), a.condition && condition(a.condition))
  const b = new Builder(0)
  if (a.affectsAll) b.saves = p
  // "By ..., it doesn't leave": the cost belongs to the question.
  const act: Ir | undefined = a.actions?.length === 1 && a.actions[0].kind === 'Prevent' && a.actions[0].cost ? a.actions[0] : undefined
  if (act) a = { ...a, mode: 'prevent', cost: act.cost, condition: a.condition ?? act.condition, actions: undefined }
  if (e.delay) delayed(b)
  // Choosing it in the "prevent?" question already says yes.
  const costs: Ir[] = [e.cost, a.cost, ...(a.additionalCosts ?? [])].filter(Boolean)
  for (const k of costs) b.cost(k, b.end, true)
  if (a.actions) b.actions(a.actions)
  if (a.mode === 'prevent') b.body({ kind: 'Prevent' }, { min0: false, decline: b.end, skip: b.end })
  else if (!a.actions?.length) no('would: nothing to do')
  const eff: Eff = {
    on: 'would', once: once(e), cond: e.delay ? both(c, armed) : c,
    when: (g, x, subj) => turn(g, x.p) && !!subj && (a.event !== 'wouldBeDeleted' || x.ev.target === 1) && cause(x) && matches(g, p, subj, x) && (!costs.length || payable(g, x, costs)),
    steps: b.finish(),
  }
  home(s, e).push(eff)
}
/** "When this would digivolve into ..., reduce the cost by 1" and "When this card would be played, reduce the cost by 5". */
function cheaper(s: Script, e: Ir, a: Ir, turn: (g: Game, p: Seat) => boolean) {
  const q: Ir = a.mode ? a : a.actions?.length === 1 ? a.actions[0] : no('would: cost')
  if (q !== a) only(q, ['kind', 'event', 'mode', 'amount', 'condition'], 'would: cost')
  if (q.kind !== 'Replacement' || q.mode !== 'reduceCost' || typeof q.amount !== 'number' || a.cost || a.optional || e.cost || e.optional || e.frequency || e.isSecurity) no('would: cost')
  if (a.sourceFilter?.isSelfRef !== true || Object.keys(a.sourceFilter).length !== 1) no('would: cost of others')
  const c = both(both(e.condition && condition(e.condition), a.condition && condition(a.condition)), q !== a && q.condition ? condition(q.condition) : undefined)
  if (a.event === 'wouldBePlayed') {
    if (a.into || e.isInherited) no('would: played into');
    (s.playLess ??= []).push((g, p) => (turn(g, p) && (!c || c(g, { c: -1, u: -1, p, ev: {} })) ? q.amount : 0))
    return
  }
  const into = cardFilter(a.into ?? {});
  (s.evoLess ??= []).push({ inh: !!e.isInherited, f: (g, base, d) => (turn(g, base.owner) && into(d) && (!c || c(g, { c: topCard(base), u: base.uid, p: base.owner, ev: {} })) ? q.amount : 0) })
}
/** <Delay>: trash this card first, and not on the turn it was placed. */
function delayed(b: Builder) {
  b.add((g, f) => { const me = perm(g, f.u); if (me) leave(g, [me], { by: f.p }) })
  b.add((g, f) => (perm(g, f.u) ? STOP : undefined))
}
const armed: Cond = (g, x) => { const me = perm(g, x.u); return !!me && me.entered !== g.turn }
/** Can this Option card be used by an effect at all? */
const usable = (g: Game, c: number) => !!scriptOf(g.defs[c]).main
export function useOption(g: Game, p: Seat, c: number, cost: number) {
  g.limbo.push(c)
  log(g, 'option', p, { card: c, cost })
  if (cost) memory(g, p, -cost)
  g.stack.push({ k: 'option', pc: 0, c, p, v: {} })
}
/** Rough check, so that a prevention that can't be paid is not offered. */
function payable(g: Game, x: Ctx, costs: Ir[]): boolean {
  const me = perm(g, x.u)
  return costs.every(c => c.kind === 'trashSecurityTop' ? g.pl[x.p].sec.length > 0 : c.kind === 'suspend' && isSelf(c.target) ? !!me && !me.suspended : true)
}

export function compileCard(i: number): Script {
  const d = CARD_LIST[i], ir = DATA[d.no]
  const s: Script = { top: [], inh: [], cont: [], inhCont: [] }
  mayAfterCost = !!d.byMay
  if (!ir) return no('its effects are written as code in Aegis')
  if (d.dual && !d.optColors) no('DUAL card without Option colours')
  if (d.linkDp !== undefined && !ir.linkRequirement) no('link card without its requirement')
  only(ir, ['effects', 'digivolutionRequirement', 'assemblyRequirement', 'dnaDigivolveRequirement', 'keywords', 'cardId', 'baseGrantedDigivolve', 'linkRequirement'], 'card')
  const mains = (ir.effects as Ir[]).filter(e => e.trigger === 'Main' && !e.isInherited)
  for (const k of ir.keywords ?? []) continuous(s, {}, { kind: 'GainKeyword', keyword: k }, () => true)
  const counts = () => [s.top, s.inh, s.up ?? [], s.trash ?? [], s.link ?? []].map(l => l.length)
  const shares = new Map<string, number>()
  let before = counts(), last: Ir | undefined
  /** Effects made from one printed effect, or sharing a key, count together for once per turn. */
  const share = () => {
    if (!last?.frequency) return
    const key = last.sharedUseKey as string | undefined, n = counts();
    [s.top, s.inh, s.up ?? [], s.trash ?? [], s.link ?? []].forEach((l, i) => {
      for (let j = before[i]; j < n[i]; j++) { const id = key ? shares.get(key + i) ?? before[i] : before[i]; if (key) shares.set(key + i, id); l[j].share = id }
    })
  }
  for (const e0 of [...ir.effects as Ir[], null]) {
    share()
    if (!e0) break
    const e: Ir = e0
    before = counts(); last = e
    only(e, EFFECT, 'effect')
    if (e.trigger === 'Rule') {          // extra traits were added to the card itself
      if ((e.actions as Ir[]).some(a => a.kind !== 'GrantStatic' || a.grant !== 'trait' || !isSelf(a.target))) no('timing Rule')
      continue
    }
    const keys: Ir[] = e.keywords ?? [], acts: Ir[] = e.actions, sec = e.trigger === 'Security' || e.isSecurity
    if (e.isFromHand) {
      if (e.trigger !== 'Counter' || acts.length || keys.length !== 1 || keys[0].keyword !== 'BlastDigivolve' || e.condition) no('effect from the hand')
      s.blast = true
      continue
    }
    if (e.isLinked && (e.isInherited || sec)) no('link effect')
    const list = e.isLinked ? (s.link ??= []) : e.isInherited ? s.inh : s.top
    if (e.trigger === 'WhenLinking' && !e.isLinked) no('[When Linking] on a Digimon')
    if (sec && e.trigger !== 'Security' && !(e.trigger in TURN)) no('security effect with another timing')
    if (e.isFromTrash && (e.trigger !== 'Trash' || keys.length || acts.some(a => a.kind !== 'SubTrigger'))) no('effect in the trash')
    if (sec && e.trigger === 'Security') {
      if (e.trigger !== 'Security' || keys.length) no('security effect with another timing')
      const after = acts.length === 1 && acts[0].kind === 'SubTrigger' && acts[0].event === 'whenSecurityBattleEnded'
      if (!after && e.timing) no('security timing')
      if (after) only(acts[0], ['kind', 'event', 'once', 'actions'], 'after the battle')
      const b = new Builder(i, mains[0]?.actions)
      const c = e.condition && condition(e.condition)
      if (c) b.jump(b.end, (g, x, v) => !c(g, x, v))
      gate(b, e)
      b.actions(after ? acts[0].actions : acts)
      if (after ? s.after : s.sec) no('two security effects')
      s[after ? 'after' : 'sec'] = { steps: b.finish() }
      continue
    }
    if (e.timing) no('timing')
    if (e.trigger === 'Main') {
      const names = keys.map(k => k.keyword), delay = names.includes('Delay')
      if (names.some(k => !['DigiBurst', 'Delay'].includes(k))) no('[Main] keyword ' + names)
      const b = new Builder(i), c = e.condition && condition(e.condition)
      if (e.isLinked) no('[Main] link effect')
      if ((d.kind === 'option' || d.dual === 'option') && !delay && !e.isInherited) {
        if (s.main) no('two [Main] effects')
        if (c) b.jump(b.end, (g, x, v) => !c(g, x, v))
        gate(b, e)
        b.actions(acts)
        s.main = { steps: b.finish() }
        continue
      }
      if (e.isInherited) no('inherited [Main] effect')
      if (delay) {
        delayed(b)
      }
      b.wantPre = !!e.cost || acts.length === 1 || !!acts[0]?.abortOnDecline
      gate(b, e)
      b.actions(acts)
      // A Delay card can't be used on the turn it was placed.
      s.top.push({ once: once(e), cond: both(both(c, b.pre), delay ? armed : undefined), steps: b.finish() })
      continue
    }
    if (e.trigger in TIMED) {
      const [on, side] = TIMED[e.trigger], b = new Builder(i), turn = turnIs(side), blitz = keys.some(k => k.keyword === 'Blitz')
      if (keys.some(k => k.keyword !== 'Blitz')) no(`keyword ${keys[0].keyword} with ${e.trigger}`)
      gate(b, e)
      b.actions(acts)
      if (blitz) {
        b.add((g, f) => {
          const me = perm(g, f.u)
          f.v.bz = []
          if (me && (g.tp === f.p ? g.mem < 0 : g.mem > 0) && canAttack(g, Object.assign({}, me, { entered: 0 }), stats(g, me))) ask(g, f, { key: 'bz', kind: 'attack', text: 'Blitz: attack?', opts: attackTargets(g, me), min: 0 })
        })
        b.add((g, f) => { if (f.v.bz.length) startAttack(g, f.u, f.v.bz[0]) })
      }
      list.push({ on, once: once(e), cond: e.condition && condition(e.condition), when: side ? (g, x) => turn(g, x.p) : undefined, steps: b.finish() })
      continue
    }
    if (!(e.trigger in TURN) && !e.isFromTrash) no('timing ' + e.trigger)
    if (keys.length === 1 && keys[0].keyword === 'Delay') {
      if (acts.some(a => a.kind !== 'Replacement')) no('keyword Delay')
      for (const a of acts) replacement(s, { ...e, delay: true }, a, turnIs(TURN[e.trigger]))
      continue
    }
    const turn = turnIs(TURN[e.trigger])
    for (const k of keys) continuous(s, e, { kind: 'GainKeyword', keyword: k }, turn)
    for (const a of acts) {
      if (a.kind === 'SubTrigger') subTrigger(s, e, a, turn)
      else if (a.kind === 'Replacement') replacement(s, e, a, turn)
      else if (a.kind === 'CostModifier') scaledCost(s, ir, a)
      else continuous(s, e, a, turn)
    }
  }
  ;((ir.digivolutionRequirement ?? []) as Ir[]).forEach((r, i) => requirement(s, r, s.reqCost?.get(i)))
  for (const r of (ir.linkRequirement ?? []) as Ir[]) { only(r, ['traits', 'cost'], 'link requirement'); (s.linkReqs ??= []).push({ cost: r.cost, test: cardFilter({ traits: r.traits }) }) }
  if (d.dual === 'option' && !s.main) no('DUAL card without a [Main] effect')
  for (const r of (ir.dnaDigivolveRequirement ?? []) as Ir[]) {
    only(r, ['cost', 'materials'], 'DNA digivolution')
    if (r.materials.length !== 2) no('DNA digivolution of more than two');
    (s.dna ??= []).push({ cost: r.cost ?? 0, a: material(r.materials[0]), b: material(r.materials[1]) })
  }
  for (const r of (ir.assemblyRequirement ?? []) as Ir[]) {
    only(r, ['materials', 'reduceCost'], 'Assembly')
    const diff = (m: Ir) => (m.differentNames ? (x: CardDef) => x.name : m.differentLevels ? (x: CardDef) => String(x.level) : m.differentCardNumbers ? (x: CardDef) => x.no : undefined);
    (s.assembly ??= []).push({ less: r.reduceCost, groups: (r.materials as Ir[]).map(m => ({ n: m.count ?? 1, test: material(m), diff: diff(m) })) })
  }
  for (const r of (ir.baseGrantedDigivolve ?? []) as Ir[]) {
    // The same grant is also written as a continuous Digivolve action; that one is used.
    if (!s.altEvo) no('granted digivolution')
    void r
  }
  if (s.top.length > 15 || s.inh.length > 15) no('too many effects')
  return s
}

/** What a card has to be to be used for DNA digivolution or Assembly. */
function material(m: Ir): CardPred {
  only(m, ['count', 'color', 'colors', 'level', 'levelMax', 'levelMin', 'names', 'namesExact', 'namesInText', 'nameOrTrait', 'traits', 'kinds', 'differentNames', 'differentLevels', 'differentCardNumbers'], 'material')
  const any: Ir[] = [...m.nameOrTrait ?? []]
  if (m.names) any.push({ tokens: m.names, match: 'name' })
  if (m.namesExact) any.push({ tokens: m.namesExact, match: 'nameExact' })
  if (m.namesInText) any.push({ tokens: m.namesInText, match: 'text' })
  if (m.traits) any.push({ tokens: m.traits, match: 'trait' })
  const p = cardFilter({ ...(any.length ? { nameOrTrait: any } : {}), ...(m.color ? { colors: [m.color] } : m.colors ? { colors: m.colors } : {}), ...(m.kinds ? { kind: m.kinds } : {}) })
  return d => p(d) && (m.level === undefined || d.level === m.level) && (m.levelMax === undefined || (d.level !== null && d.level <= m.levelMax)) && (m.levelMin === undefined || (d.level !== null && d.level >= m.levelMin))
}
/** "Cost 1 for each of your security cards". */
function scaledCost(s: Script, ir: Ir, a: Ir) {
  only(a, ['kind', 'costType', 'mode', 'amount', 'target', 'sourceFilter', 'duration', 'requirementIndex', 'scaling', 'residentZones'], 'cost')
  if (a.costType !== 'digivolve' || a.mode !== 'set' || a.requirementIndex === undefined || !a.scaling || !isSelf(a.target) || !ir.digivolutionRequirement?.[a.requirementIndex]) no('continuous CostModifier')
  const n = scaling(a.scaling);
  (s.reqCost ??= new Map()).set(a.requirementIndex, (g: Game, p: Seat) => a.amount + n(g, { c: -1, u: -1, p, ev: {} }))
}

function requirement(s: Script, r: Ir, cost?: (g: Game, p: Seat) => number) {
  only(r, ['level', 'levelMin', 'levelMax', 'names', 'namesExact', 'traits', 'traitSubstrings', 'colors', 'baseColors', 'cost', 'isAlternate', 'texts', 'excludeTraits'], 'digivolution requirement')
  const not = r.excludeTraits && cardFilter({ traits: r.excludeTraits })
  if (r.texts && (r.names || r.namesExact)) no('digivolution requirement with text and name')
  const f: Ir = {}
  const any: Ir[] = []
  if (r.names) any.push({ tokens: r.names, match: 'name' })
  if (r.namesExact) any.push({ tokens: r.namesExact, match: 'nameExact' })
  if (r.texts) any.push({ tokens: r.texts, match: 'text' })
  if (any.length) f.nameOrTrait = any
  if (r.traits) f.traits = r.traits
  if (r.traitSubstrings) f.traitContains = r.traitSubstrings
  if (r.colors || r.baseColors) f.colors = r.colors ?? r.baseColors
  const p = cardFilter({ kind: ['Digimon', 'DigiEgg'], ...f });
  (s.reqs ??= []).push((g, base) => {
    const d = topDef(g, base)
    if (r.level !== undefined && d.level !== r.level) return null
    if (r.levelMin !== undefined && (d.level ?? -1) < r.levelMin) return null
    if (r.levelMax !== undefined && (d.level ?? 99) > r.levelMax) return null
    if (not && not(d)) return null
    return p(d) ? (cost ? cost(g, base.owner) : r.cost) : null
  })
}

// "[Rule] Trait: Has ..." is part of the card, wherever it is.
for (const d of CARD_LIST) for (const e of (DATA[d.no]?.effects ?? []) as Ir[]) if (e.trigger === 'Rule')
  for (const a of e.actions as Ir[]) if (a.kind === 'GrantStatic' && a.grant === 'trait') for (const t of a.tokens) if (!d.traits.includes(t)) d.traits.push(t)

setCompiler(compileCard)

/** Why the engine can't play a card yet, or null if it can. */
export function whyNot(no: string): string | null {
  const i = CARD_LIST.findIndex(c => c.no === no)
  if (i < 0) return 'unknown card'
  try { compileCard(i); return null } catch (e) { if (e instanceof Unsupported) return e.message; throw e }
}
