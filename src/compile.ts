/** Turns the effect data of a card (src/data/effects.json) into a Script the engine can run.
 *  Every field is checked. A field this file does not know makes the card unsupported, never silently wrong. */
import effectData from './data/effects.json' with { type: 'json' }
import { KW } from './types.ts'
import type { Game, LeaveTo, Mod, On, Perm, Seat } from './types.ts'
import {
  AGAIN, CARD_LIST, FILTERS, STOP, addMod, ask, attackOf, attackTargets, canAttack, def, deDigivolve, digivolve, dpOf, draw, enter, evoCost, fire, has,
  leave, log, memory, mill, nextTurnOf, opp, ownerOf, perm, recover, removeFrom, save, setCompiler, shuffle, startAttack, stats, suspend, toHand, toTrash,
  topCard, topDef, trashSecurity, trashUnderCard, unsuspend,
} from './core.ts'
import type { Cont, Ctx, Eff, Script, Step } from './core.ts'
import { Unsupported, amount, cardFilter, condition, keywordBit, lateCondition, matches, matching, no, only, permFilter, seats } from './filters.ts'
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
  cantBeBlocked: KW.unblockable, unsuspend: KW.noUnsuspend, unsuspendDuringOwnUnsuspendPhase: KW.noUnsuspend, beDeletedInBattle: KW.noBattleDelete,
  suspend: KW.noSuspend, digivolve: KW.noDigivolve, cantBeDeDigivolved: KW.noDeDigivolve,
}
const GRANT: Record<string, number> = { unblockable: KW.unblockable }
const LEAVE_CAUSE: Record<string, (x: Ctx) => boolean> = {
  any: () => true,
  byBattle: x => x.ev.cause === 'battle', otherThanBattle: x => x.ev.cause !== 'battle', byEffect: x => x.ev.cause === 'effect',
  opponentEffect: x => x.ev.cause === 'effect' && x.ev.by === opp(x.p), byOpponentEffect: x => x.ev.cause === 'effect' && x.ev.by === opp(x.p),
  otherThanYourEffect: x => !(x.ev.cause === 'effect' && x.ev.by === x.p),
}

// ---------- steps ----------

type Label = { pc: number }
const TARGET = ['filter', 'count', 'isSelf', 'upTo', 'minimum', 'orFilters', 'sameTarget', 'fromSelectionRef', 'bindAs', 'chooser', 'totalDpCap', 'allowUnaffectableChoice', 'forceSelection', 'sourceRef', 'controller', 'allowZero', 'source', 'distinctNames']
const SELF_FILTER = ['isSelfRef', 'controller', 'controllerDefault', 'zone', 'kind', 'digivolutionCards']
const isSelf = (t: Ir | undefined) => !t || t.isSelf === true || t.filter?.isSelfRef === true
/** An opponent's effect does nothing to a Digimon that isn't affected by it. */
const affects = (g: Game, p: Seat, t: Perm) => t.owner === p || !has(g, t, KW.immune)

/** Takes a card out of wherever it is. */
function take(g: Game, c: number): boolean {
  const pl = g.pl[ownerOf(g, c)]
  if (removeFrom(pl.hand, c) || removeFrom(pl.trash, c) || removeFrom(g.limbo, c)) return true
  for (const q of g.pl) for (const p of q.area) if (topCard(p) !== c && removeFrom(p.stack, c)) { log(g, 'trashUnder', p.owner, { uid: p.uid, card: c, moved: true }); return true }
  return removeFrom(pl.sec, c) || removeFrom(pl.deck, c)
}

/** A short name for an action, for choices between effects. */
function say(a: Ir): string {
  const n = a.amount ?? a.keyword?.amount, whose = a.target?.filter?.controller === 'opponent' ? " (opponent's)" : ''
  return (a.keyword?.keyword ?? a.kind).replace(/([a-z])([A-Z])/g, '$1 $2') + (typeof n === 'number' ? ` ${n > 0 && /DP|Security/.test(a.kind + a.keyword?.keyword) ? '+' : ''}${n}` : '') + whose
}

class Builder {
  steps: Step[] = []
  binds = new Map<string, string>()
  last: string | undefined                       // slot with the permanents the previous action chose
  end: Label = { pc: -1 }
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
  finish(): Step[] { this.mark(this.end); return this.steps }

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
        ask(g, f, { key: 'more', kind: 'perm', text: `${verb}: choose Digimon with up to ${left} DP in total`, opts, min: 0 })
        return AGAIN
      })
      return (this.last = s)
    }
    if (t.count === 'all') { this.add((g, f) => { f.v[s] = pool(g, f, f.v).map(p => p.uid) }); return (this.last = s) }
    const n: number = t.count ?? 1
    const min = o.min0 ? 0 : t.minimum ?? (t.upTo ? 0 : n)
    this.add((g, f) => ask(g, f, { key: s, kind: 'perm', text: `${verb}: choose ${t.upTo ? 'up to ' : ''}${n}`, opts: pool(g, f, f.v).map(p => p.uid), min, max: n, p: by ? opp(f.p) : f.p }))
    return (this.last = s)
  }

  /** Where cards outside the battle area can be taken from. */
  cardPool(filter: Ir, zones: string[], t: Ir = {}): (g: Game, x: Ctx, v: V) => number[] {
    const { hostFilter, isSelfRef, ...rest } = filter
    const pred = cardFilter(rest), alts = ((t.orFilters ?? []) as Ir[]).map(cardFilter), ok: CardPred = d => pred(d) || alts.some(a => a(d))
    const side: Side = filter.controller ?? filter.controllerDefault ?? 'mine'
    if (rest.faceUp !== undefined || rest.faceDown !== undefined) no('face-up cards')
    let host: PermFilter | undefined
    const own = isSelfRef || t.source === 'thisDigimon'
    if (hostFilter && !own) host = permFilter(hostFilter, this.binds)
    for (const z of zones) if (!['hand', 'trash', 'digivolutionCards'].includes(z)) no('cards from ' + z)
    if (rest.position) no('card position')
    return (g, x, v) => {
      const out: number[] = []
      for (const s of seats(side, x.p)) for (const z of zones) {
        if (z === 'digivolutionCards') {
          for (const p of g.pl[s].area) if (own ? p.uid === x.u : !host || host.test(g, p, x, v)) out.push(...p.stack.slice(0, -1))
        } else out.push(...(z === 'hand' ? g.pl[s].hand : g.pl[s].trash))
      }
      return out.filter(c => ok(def(g, c)))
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
    const n: number = t.count ?? 1, min = o.min0 ? 0 : t.minimum ?? (t.upTo ? 0 : n)
    this.add((g, f) => ask(g, f, { key: s, kind: 'card', text: `${verb}: choose ${t.upTo ? 'up to ' : ''}${n}`, opts: all(g, f, f.v), min, max: n, p: by ? opp(f.p) : f.p }))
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
    only(c, ['kind', 'target', 'memory', 'controller', 'costs', 'to', 'bindResultAs', 'trackCount', 'destination', 'position', 'host', 'count'], 'cost ' + c.kind)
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
      if (c.trackCount) { const k = this.slot(); this.binds.set(c.trackCount, k); this.add((_, f) => { f.v[k] = [f.v[s].length] }) }
    }
    const choosePerms = (verb: string, also?: (g: Game, p: Perm) => boolean): string => {
      if (isSelf(t)) {
        this.lacks(l, (g, x) => { const me = perm(g, x.u); return !me || (!!also && !also(g, me)) })
        if (!forced) this.confirm(verb + ' this card?', l)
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
        const zones = [t.filter?.zone ?? t.from ?? 'battleArea'].flat() as string[], to = c.to ?? 'hand'
        if (zones[0] === 'battleArea') {
          const s = choosePerms('Return')
          if (to === 'deckTopOrBottom') no('return to top or bottom')
          this.add((g, f) => leave(g, f.v[s].map(u => perm(g, u)!), { to, by: f.p }))
          return
        }
        const s = chooseCards('Return', zones)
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
      default: no('cost ' + c.kind)
    }
  }
  trashCards(s: string) {
    this.add((g, f) => {
      const hand = [0, 0]
      for (const c of f.v[s]) {
        const o = ownerOf(g, c)
        if (g.pl[o].hand.includes(c)) hand[o]++
        const host = g.pl.flatMap(p => p.area).find(p => p.stack.includes(c))
        if (host) { trashUnderCard(g, host, c); fire(g, 'underTrashed', { uid: host.uid, owner: host.owner, by: f.p, c }, host) }
        else if (take(g, c)) toTrash(g, c)
      }
      for (const o of [0, 1] as Seat[]) if (hand[o]) fire(g, 'handTrashed', { owner: o, by: f.p, cards: f.v[s] })
      if (f.v[s].length) f.v.acted = [1]
    })
  }
  moveCards(s: string, to: string) {
    if (to === 'hand') this.add((g, f) => { for (const c of f.v[s]) { const secret = !g.pl[ownerOf(g, c)].trash.includes(c); if (take(g, c)) { toHand(g, c, secret); f.v.acted = [1] } } })
    else if (to === 'deckBottom' || to === 'deckTop') {
      if (to === 'deckBottom') this.order(s, 'Put on the bottom of the deck, first card on top')
      this.add((g, f) => {
        for (const c of f.v[s]) {
          if (!take(g, c)) continue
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
    const skip: Label = { pc: -1 }, decline = a.abortOnDecline ? this.end : skip
    for (const k of ['scalingSource', 'allowCostWithoutTarget', 'requiresDelayArmed', 'costOptions', 'preserveOncePerTurnOnDecline']) if (a[k] && k !== 'allowCostWithoutTarget') no('action.' + k)
    if (a.condition) { const c = this.cond(a.condition); this.jump(skip, (g, x, v) => !c(g, x, v)) }
    this.add((_, f) => { f.v.acted = [0] })
    const costs: Ir[] = [a.cost, a.additionalCost, ...(a.additionalCosts ?? [])].filter(Boolean)
    for (const c of costs) this.cost(c, decline)
    if (costs.length && a.payCostBeforeOptional === true && a.optional) no('optional after the cost')
    const { condition: _c, cost: _k, additionalCost: _1, additionalCosts: _2, abortOnDecline: _a, optional: _o, payCostBeforeOptional: _p, allowCostWithoutTarget: _w, ...body } = a
    this.body(body, { min0: !!a.optional && !costs.length, decline, skip })
    this.mark(skip)
  }

  /** o.min0 = the player may decline. */
  body(a: Ir, o: { min0: boolean; decline: Label; skip: Label }) {
    const ok = (...k: string[]) => only(a, ['kind', ...k], a.kind)
    const t: Ir = a.target ?? { isSelf: true }
    const mayPick = o.min0 && !isSelf(t) && t.count !== 'all' && !t.sameTarget && !t.fromSelectionRef && t.totalDpCap === undefined
    const pickPerms = (verb: string, also?: (g: Game, p: Perm, x: Ctx, v: V) => boolean): string => {
      if (o.min0 && !mayPick) this.confirm(verb + '?', o.decline)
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
        if (o.min0) this.confirm(verb + '?', o.decline)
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
        change(a.amount < 0 ? `${a.amount} DP` : `+${a.amount} DP`, 'dp', amount(a.amount, a.scaling, this.binds), a.duration); return
      case 'GainKeyword': {
        ok('target', 'keyword', 'duration', 'scaling', 'playerWide', 'playerScoped', 'playerScopedController')
        only(a.keyword, ['keyword', 'amount'], 'keyword')
        if (a.keyword.keyword === 'SecurityAttack') change(`Security Attack ${a.keyword.amount > 0 ? '+' : ''}${a.keyword.amount}`, 'sa', amount(a.keyword.amount, a.scaling, this.binds), a.duration)
        else { if (a.scaling || a.keyword.amount) no('keyword amount'); const b = keywordBit(a.keyword.keyword); change(a.keyword.keyword, 'kw', () => b, a.duration) }
        return
      }
      case 'Restrict': {
        ok('target', 'restriction', 'duration', 'byOpponentEffectsOnly', 'whileMatchesTargetFilter')
        const b = RESTRICT[a.restriction] ?? no('restriction ' + a.restriction)
        if (a.byOpponentEffectsOnly) no('restriction only for effects')
        if (a.whileMatchesTargetFilter && t.count !== 'all') no('restriction while matching')
        change('Restrict', 'kw', () => b, a.duration); return
      }
      case 'GrantStatic': { ok('target', 'grant', 'duration', 'tokens'); const b = GRANT[a.grant] ?? no('grant ' + JSON.stringify(a.grant)); if (a.tokens?.length) no('grant tokens'); change('Gain', 'kw', () => b, a.duration ?? no('grant duration')); return }
      case 'GrantCanAttackUnsuspended': ok('target', 'duration'); change('May attack unsuspended Digimon', 'kw', () => KW.hitUnsuspended, a.duration); return
      case 'ModifySecurityDP': {
        ok('controller', 'amount', 'duration', 'scaling')
        const u = until(a.duration), n = amount(a.amount, a.scaling, this.binds)
        plain('Change Security Digimon DP?')
        this.add((g, f) => { for (const s of seats(a.controller ?? 'mine', f.p)) g.pl[s].secMods.push({ t: 'dp', v: n(g, f, f.v), until: u(g, f.p) }); f.v.acted = [1] }); return
      }
      case 'Delete': { ok('target', 'controller'); if (a.controller) t.controller ??= a.controller; const s = pickPerms('Delete'); this.add((g, f) => leave(g, f.v[s].map(u => perm(g, u)!), { by: f.p })); this.add((_, f) => { f.v.acted = [f.v.gone?.length ? 1 : 0] }); return }
      case 'Return': {
        ok('target', 'to', 'from', 'bindResultAs', 'trackCount', 'order')
        const zones = this.zonesOf(a, 'battleArea')
        let s: string
        if (zones[0] === 'battleArea') {
          s = pickPerms('Return to ' + (a.to === 'hand' ? 'hand' : 'deck'))
          this.add((g, f) => { f.v.hold = f.v.gone ?? []; f.v.gone = []; leave(g, f.v[s].map(u => perm(g, u)!), { to: a.to as LeaveTo, by: f.p }) })
          this.add((_, f) => { f.v.acted = [f.v.gone.length ? 1 : 0]; f.v.gone = f.v.hold })   // being returned is not being deleted
        } else {
          s = this.cards(t, zones, 'Return to ' + (a.to === 'hand' ? 'hand' : 'deck'), { min0: o.min0 })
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
        each(s, (g, p, f) => { if (!has(g, p, KW.noDeDigivolve)) deDigivolve(g, p, f.v[k][0]) })
        return
      }
      case 'TrashDigivolution': {
        ok('target', 'amount', 'fromTop', 'choose', 'scaling', 'upTo')
        const all = a.amount === 'all' || a.amount >= 99, n = all ? () => 99 : amount(a.amount, a.scaling, this.binds)
        // "Trash 2 of this Digimon's digivolution cards" (Digi-Burst) needs all of them.
        const need = a.choose && !a.upTo && !all && isSelf(t) ? a.amount as number : 1
        if (isSelf(t) && t.filter?.zone === 'digivolutionCards') t.filter = { ...t.filter, zone: undefined }
        if (need > 1) this.lacks(o.decline, (g, x) => (perm(g, x.u)?.stack.length ?? 0) <= need)
        const s = pickPerms('Trash digivolution cards', (_, p) => p.stack.length > need)
        if (a.choose) {
          const k = this.slot()
          this.add((g, f) => { const p = perm(g, f.v[s][0] ?? -1), m = n(g, f, f.v); f.v[k] = []; if (p) ask(g, f, { key: k, kind: 'card', text: 'Trash digivolution cards', opts: p.stack.slice(0, -1), min: a.upTo ? 0 : m, max: m }) })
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
      case 'Prevent': ok('mode'); if (a.mode !== undefined && !['leavePlay', 'delete'].includes(a.mode)) no('prevent ' + a.mode); this.add((g, f) => { save(g, f.ev.uid!); f.v.acted = [1] }); return
      default: no('action ' + a.kind)
    }
  }

  security(a: Ir, ok: (...k: string[]) => void, plain: (t: string) => void) {
    ok('op', 'controller', 'amount', 'source', 'from', 'toTop', 'faceUp', 'faceDown', 'scaling')
    if (a.faceUp) no('face-up security')
    const side: Side = a.controller ?? 'mine', n = amount(a.amount ?? 1, a.scaling, this.binds)
    const deck = (a.source === undefined || a.source === 'deck') && (a.from === undefined || a.from[0] === 'deck')
    switch (a.op) {
      case 'trashTop': if (a.source || a.from) no('trashTop source'); plain('Trash the top security card?'); this.add((g, f) => { for (const s of seats(side, f.p)) for (let i = n(g, f, f.v); i > 0 && g.pl[s].sec.length; i--) { trashSecurity(g, s, f.p); f.v.acted = [1] } }); return
      case 'addTop': {
        if (!deck) no('security addTop source')
        plain('Recovery?')
        this.add((g, f) => { for (const s of seats(side, f.p)) { recover(g, s, n(g, f, f.v)); f.v.acted = [1] } }); return
      }
      case 'toHand': {
        if (a.source || a.from || (a.toTop === false)) no('security toHand source')
        plain('Add the top security card to the hand?')
        this.add((g, f) => { for (const s of seats(side, f.p)) for (let i = n(g, f, f.v); i > 0 && g.pl[s].sec.length; i--) { const c = g.pl[s].sec.pop()!; toHand(g, c, true); fire(g, 'secRemoved', { owner: s, by: f.p, cards: [c] }); f.v.acted = [1] } }); return
      }
      case 'shuffle': this.add((g, f) => { for (const s of seats(side, f.p)) shuffle(g, g.pl[s].sec) }); return
      case 'placeAsSecurity': {
        if (!a.source) {           // this card
          plain('Place this card in security?')
          this.add((g, f) => { if (take(g, f.c)) { const o = ownerOf(g, f.c); if (a.toTop === false) g.pl[o].sec.unshift(f.c); else g.pl[o].sec.push(f.c); log(g, 'toSecurity', o, { card: f.c }); fire(g, 'secAdded', { owner: o, by: f.p }); f.v.acted = [1] } })
          return
        }
        if (typeof a.source !== 'object' || !a.from || a.amount) no('placeAsSecurity source')
        const s = this.cards(a.source, a.from, 'Place in security')
        this.add((g, f) => { for (const c of f.v[s]) if (take(g, c)) { const o = ownerOf(g, c); if (a.toTop === false) g.pl[o].sec.unshift(c); else g.pl[o].sec.push(c); log(g, 'toSecurity', o, { card: c }); fire(g, 'secAdded', { owner: o, by: f.p }); f.v.acted = [1] } })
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
      only(d, ['filter', 'orFilters', 'count', 'to', 'optional', 'upTo', 'payCost'], 'reveal add')
      const to = d.to ?? 'hand', s = this.slot(), p = cardFilter(d.filter), alts = ((d.orFilters ?? []) as Ir[]).map(cardFilter)
      if (!['hand', 'trash', 'play', 'security'].includes(to) || d.payCost) no('reveal to ' + to)
      const n: number = d.count === 'all' ? 99 : d.count
      this.add((g, f) => ask(g, f, { key: s, kind: 'card', text: to === 'hand' ? 'Add to your hand' : to === 'play' ? 'Play' : to === 'trash' ? 'Trash' : 'Place in security',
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
    if (a.playedByDecode) no('Decode')
    const price = (g: Game, c: number) => (a.payCost ? Math.max(0, (def(g, c).cost ?? 0) - (a.reduceCostBy ?? 0)) : 0)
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
    this.add((g, f) => {
      f.v[k] = []
      for (const c of f.v[s]) {
        const cost = price(g, c)
        if (!take(g, c)) continue
        if (cost) memory(g, f.p, -cost)
        const p = enter(g, c, cost, f.p, !!a.suppressOnPlayEffects)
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
    this.add((g, f) => { const p = perm(g, f.v[s][0] ?? -1); f.v[k] = []; if (p) ask(g, f, { key: k, kind: 'card', text: 'Digivolve into', opts: opts(g, p, f, f.v), min: o.min0 ? 0 : 1 }) })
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
  WhenMoving: ['moved', undefined], WhenBlocked: ['blocked', undefined],
  StartOfYourTurn: ['startTurn', 'mine'], StartOfOpponentsTurn: ['startTurn', 'opponent'], StartOfYourMainPhase: ['startMain', 'mine'], StartOfOpponentsMainPhase: ['startMain', 'opponent'],
  EndOfYourTurn: ['endTurn', 'mine'], EndOfOpponentsTurn: ['endTurn', 'opponent'], EndOfAllTurns: ['endTurn', undefined],
}
const TURN: Record<string, 'mine' | 'opponent' | undefined> = { YourTurn: 'mine', OpponentsTurn: 'opponent', AllTurns: undefined, Static: undefined }
/** Events a "when ..." effect can wait for. side = whose cards they are about when the data doesn't say. */
const EVENT: Record<string, [On, Side]> = {
  whenPlayed: ['anyPlayed', 'any'], whenSuspended: ['anySuspended', 'any'], whenUnsuspended: ['anyUnsuspended', 'any'], onDeletionOf: ['anyDeleted', 'any'],
  whenOneOfYoursDigivolves: ['anyEvo', 'mine'], whenAnyDigivolves: ['anyEvo', 'any'], whenOpponentAttacks: ['anyAttack', 'opponent'], whenAttacking: ['anyAttack', 'mine'],
  whenDeletesInBattle: ['battleWon', 'mine'], whenBattleWon: ['battleWon', 'mine'], whenBlockerActivated: ['blockerUsed', 'mine'], whenMovedFromBreeding: ['anyMoved', 'mine'],
  whenAttackTargetSwitched: ['switched', 'any'], whenSecurityRemoved: ['secRemoved', 'any'], whenAddSecurity: ['secAdded', 'any'],
}
const turnIs = (w: 'mine' | 'opponent' | undefined) => (w === 'mine' ? (g: Game, p: Seat) => g.tp === p : w === 'opponent' ? (g: Game, p: Seat) => g.tp !== p : () => true)
const EFFECT = ['trigger', 'actions', 'keywords', 'isInherited', 'isSecurity', 'condition', 'frequency', 'optional', 'cost', 'timing', 'turnCondition']
const once = (e: Ir) => (e.frequency === 'OncePerTurn' ? 1 : e.frequency === 'TwicePerTurn' ? 2 : undefined)
const both = (a: Cond | undefined, b: Cond | undefined): Cond | undefined => (a && b ? (g, x) => a(g, x) && b(g, x) : a ?? b)

/** Continuous effects. Returns false if this action is not one. */
function continuous(s: Script, e: Ir, a: Ir, turn: (g: Game, p: Seat) => boolean): void {
  const out = e.isInherited ? s.inhCont : s.cont
  const gate = lateCondition(e.condition), c1 = lateCondition(a.condition), c2 = lateCondition(a.while)
  const late = gate.late || c1.late || c2.late
  const t: Ir = a.target ?? { isSelf: true }
  const open = (g: Game, src: Perm) => {
    if (!turn(g, src.owner)) return false
    const x: Ctx = { c: topCard(src), u: src.uid, p: src.owner, ev: {} }
    return (!gate.test || gate.test(g, x)) && (!c1.test || c1.test(g, x)) && (!c2.test || c2.test(g, x))
  }
  const ctx = (src: Perm): Ctx => ({ c: topCard(src), u: src.uid, p: src.owner, ev: {} })
  const put = (what: Pick<Cont, 'dp' | 'sa' | 'kw'>) => {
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
  only(a, ['kind', 'event', 'sourceFilter', 'triggerFilter', 'fireCondition', 'activationCondition', 'condition', 'actions', 'cost', 'optional', 'abortOnDecline', 'notSimultaneous', 'oncePerTurnKey', 'turnScope', 'hostFilter'], 'when')
  const [on, side] = EVENT[a.event] ?? no('event ' + a.event)
  const sf: Ir | undefined = a.sourceFilter ?? a.triggerFilter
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
      return !fc || fc(g, x)
    },
    steps: [],
  }
  if (who?.pool) no('superlative event')
  gate(b, e)
  if (a.cost || a.optional) { if (a.cost) b.cost(a.cost, b.end); else b.confirm('Use this effect?', b.end) }
  b.actions(a.actions)
  eff.steps = b.finish();
  (e.isInherited ? s.inh : s.top).push(eff)
}

/** "You may" and "By ..." in front of a whole effect. */
function gate(b: Builder, e: Ir) {
  if (e.cost) b.cost(e.cost, b.end)
  else if (e.optional) b.confirm('Use this effect?', b.end)
}

/** "When it would leave the battle area, you may ..." */
function replacement(s: Script, e: Ir, a: Ir, turn: (g: Game, p: Seat) => boolean) {
  only(a, ['kind', 'event', 'mode', 'sourceFilter', 'target', 'leaveCause', 'cost', 'optional', 'actions', 'condition', 'abortOnDecline', 'exceptDigiXros', 'additionalCosts'], 'would')
  if (!['wouldBeDeleted', 'wouldLeavePlay', 'wouldLeaveBattleArea'].includes(a.event)) no('event ' + a.event)
  if (a.mode !== undefined && a.mode !== 'prevent') no('would: ' + a.mode)
  const f = a.sourceFilter ?? a.target?.filter, p = permFilter(f ?? { isSelfRef: true }), cause = LEAVE_CAUSE[a.leaveCause ?? 'any'] ?? no('cause ' + a.leaveCause)
  if (p.pool) no('would: superlative')
  const c = both(e.condition && condition(e.condition), a.condition && condition(a.condition))
  const b = new Builder(0)
  // Choosing it in the "prevent?" question already says yes.
  const costs: Ir[] = [e.cost, a.cost, ...(a.additionalCosts ?? [])].filter(Boolean)
  for (const k of costs) b.cost(k, b.end, true)
  if (a.actions) b.actions(a.actions)
  if (a.mode === 'prevent') b.body({ kind: 'Prevent' }, { min0: false, decline: b.end, skip: b.end })
  else if (!a.actions?.length) no('would: nothing to do')
  const eff: Eff = {
    on: 'would', once: once(e), cond: c,
    when: (g, x, subj) => turn(g, x.p) && !!subj && (a.event !== 'wouldBeDeleted' || x.ev.target === 1) && cause(x) && matches(g, p, subj, x) && (!costs.length || payable(g, x, costs)),
    steps: b.finish(),
  };
  (e.isInherited ? s.inh : s.top).push(eff)
}
/** Rough check, so that a prevention that can't be paid is not offered. */
function payable(g: Game, x: Ctx, costs: Ir[]): boolean {
  const me = perm(g, x.u)
  return costs.every(c => c.kind === 'trashSecurityTop' ? g.pl[x.p].sec.length > 0 : c.kind === 'suspend' && isSelf(c.target) ? !!me && !me.suspended : true)
}

export function compileCard(i: number): Script {
  const d = CARD_LIST[i], ir = DATA[d.no]
  const s: Script = { top: [], inh: [], cont: [], inhCont: [] }
  if (!ir) return no('its effects are written as code in Aegis')
  if (d.dual || d.special) no('DUAL, ACE or link card')
  only(ir, ['effects', 'digivolutionRequirement', 'keywords', 'cardId', 'baseGrantedDigivolve'], 'card')
  const mains = (ir.effects as Ir[]).filter(e => e.trigger === 'Main' && !e.isInherited)
  for (const k of ir.keywords ?? []) continuous(s, {}, { kind: 'GainKeyword', keyword: k }, () => true)
  for (const e of ir.effects as Ir[]) {
    only(e, EFFECT, 'effect')
    const keys: Ir[] = e.keywords ?? [], acts: Ir[] = e.actions, sec = e.trigger === 'Security' || e.isSecurity
    const list = e.isInherited ? s.inh : s.top
    if (sec) {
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
      if (d.kind === 'option' && !delay && !e.isInherited) {
        if (s.main) no('two [Main] effects')
        if (c) b.jump(b.end, (g, x, v) => !c(g, x, v))
        gate(b, e)
        b.actions(acts)
        s.main = { steps: b.finish() }
        continue
      }
      if (e.isInherited) no('inherited [Main] effect')
      if (delay) {
        b.add((g, f) => { const me = perm(g, f.u); if (me) leave(g, [me], { by: f.p }) })
        b.add((g, f) => (perm(g, f.u) ? STOP : undefined))
      }
      b.wantPre = !!e.cost || acts.length === 1 || !!acts[0]?.abortOnDecline
      gate(b, e)
      b.actions(acts)
      // A Delay card can't be used on the turn it was placed.
      s.top.push({ once: once(e), cond: both(both(c, b.pre), delay ? (g, x) => { const me = perm(g, x.u); return !!me && me.entered !== g.turn } : undefined), steps: b.finish() })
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
    if (!(e.trigger in TURN)) no('timing ' + e.trigger)
    const turn = turnIs(TURN[e.trigger])
    for (const k of keys) continuous(s, e, { kind: 'GainKeyword', keyword: k }, turn)
    for (const a of acts) {
      if (a.kind === 'SubTrigger') subTrigger(s, e, a, turn)
      else if (a.kind === 'Replacement') replacement(s, e, a, turn)
      else continuous(s, e, a, turn)
    }
  }
  for (const r of (ir.digivolutionRequirement ?? []) as Ir[]) requirement(s, r)
  for (const r of (ir.baseGrantedDigivolve ?? []) as Ir[]) {
    // The same grant is also written as a continuous Digivolve action; that one is used.
    if (!s.altEvo) no('granted digivolution')
    void r
  }
  if (s.top.length > 7 || s.inh.length > 7) no('too many effects')
  return s
}

function requirement(s: Script, r: Ir) {
  only(r, ['level', 'levelMin', 'levelMax', 'names', 'namesExact', 'traits', 'traitSubstrings', 'colors', 'baseColors', 'cost', 'isAlternate'], 'digivolution requirement')
  const f: Ir = {}
  const any: Ir[] = []
  if (r.names) any.push({ tokens: r.names, match: 'name' })
  if (r.namesExact) any.push({ tokens: r.namesExact, match: 'nameExact' })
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
    return p(d) ? r.cost : null
  })
}

setCompiler(compileCard)

/** Why the engine can't play a card yet, or null if it can. */
export function whyNot(no: string): string | null {
  const i = CARD_LIST.findIndex(c => c.no === no)
  if (i < 0) return 'unknown card'
  try { compileCard(i); return null } catch (e) { if (e instanceof Unsupported) return e.message; throw e }
}
