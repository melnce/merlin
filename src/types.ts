export type Seat = 0 | 1
export type Kind = 'egg' | 'digimon' | 'tamer' | 'option'
export interface CardDef {
  no: string; name: string; kind: Kind; colors: string[]; level: number | null; dp: number | null; cost: number | null
  evo: { color: string; level: number; cost: number }[]
  traits: string[]; form: string[]; attribute: string[]; rarity: string; max: number
  inh?: 1                    // has an inherited effect
  dual?: Kind; special?: string[]
}

// Keyword bits, and "can't ..." states that work the same way
const names = ['blocker', 'piercing', 'jamming', 'reboot', 'retaliation', 'unblockable', 'noAttack', 'noBlock', 'noAttackPlayer',
  'rush', 'raid', 'alliance', 'evade', 'barrier', 'fortitude', 'armorPurge', 'collision', 'vortex', 'scapegoat', 'iceclad',
  'noUnsuspend', 'noBattleDelete', 'noEffectDelete', 'immune', 'noReturn', 'hitUnsuspended', 'noSuspend', 'noDigivolve', 'noAttackDigimon', 'noDeDigivolve'] as const
export type KwName = typeof names[number]
export const KW = Object.fromEntries(names.map((n, i) => [n, 1 << i])) as Record<KwName, number>

/** A lasting change on a permanent or a player. Gone when turn `until` has ended. */
export interface Mod { t: 'dp' | 'sa' | 'kw'; v: number; until: number }   // until -1 = end of this attack
/** A change to all of a player's Digimon that match filter `fl`, also ones that arrive later. */
export interface WideMod extends Mod { fl: number; c: number; u: number; p: Seat; ev: Ev }

export interface Perm {
  uid: number; owner: Seat; kind: 'D' | 'T' | 'O'   // Digimon, Tamer, Option left in the battle area
  stack: number[]            // card ids, bottom first, top last
  suspended: boolean
  entered: number            // turn it was played, 0 if it may attack (hatched)
  mods: Mod[]
  used: number[]             // once-per-turn effects already used this turn
}
export interface Player {
  deck: number[]; eggs: number[]; hand: number[]; sec: number[]; trash: number[]   // deck, eggs, sec: top = last element
  raise: Perm | null; area: Perm[]
  wide: WideMod[]
  secMods: Mod[]             // changes to all of this player's Security Digimon
}

export type On = 'play' | 'evo' | 'attack' | 'startTurn' | 'startMain' | 'endTurn' | 'endAttack' | 'deletion' | 'moved' | 'blocked'   // about itself, or the turn
  | 'anyPlayed' | 'anyEvo' | 'anyAttack' | 'anyDeleted' | 'anySuspended' | 'anyUnsuspended' | 'anyMoved' | 'blockerUsed' | 'battleWon'
  | 'secRemoved' | 'secAdded' | 'optionUsed' | 'handTrashed' | 'underTrashed' | 'switched' | 'underAdded'
  | 'would'                                   // may stop a Digimon from leaving
export type Where = 'top' | 'inh' | 'main' | 'sec' | 'after' | 'key'

/** Event data a trigger carries. */
export interface Ev { uid?: number; owner?: Seat; cause?: string; target?: number; c?: number; by?: number; cards?: number[] }
export interface Trigger { c: number; u: number; e: number; w: Where; p: Seat; ev: Ev }

/** Everything that is still going on. Plain data, so a game can be copied in the middle of an effect. */
export type Frame =
  | { k: 'setup'; pc: number; v: Record<string, number[]> }
  | { k: 'turn'; pc: number; v: Record<string, number[]> }
  | { k: 'eff'; pc: number; c: number; u: number; e: number; w: Where; p: Seat; ev: Ev; v: Record<string, number[]> }
  | { k: 'trigs'; list: Trigger[]; pc: number; v: Record<string, number[]> }
  | { k: 'option'; pc: number; c: number; p: Seat }
  | { k: 'attack'; pc: number; a: number; t: number; done: number; free: boolean; v: Record<string, number[]> }
  | { k: 'check'; pc: number; c: number; a: number; p: Seat }
  /** Permanents about to leave the battle area. saved/tried/no are kept in v. */
  | { k: 'leave'; pc: number; uids: number[]; to: LeaveTo; cause: 'battle' | 'effect' | 'zero'; by: number; foes: number[]; list: Trigger[]; v: Record<string, number[]> }
export type LeaveTo = 'trash' | 'hand' | 'deckTop' | 'deckBottom' | 'security'
export type EffFrame = Extract<Frame, { k: 'eff' }>

export type PromptKind = 'mulligan' | 'breeding' | 'main' | 'block' | 'perm' | 'card' | 'choice' | 'order' | 'would' | 'attack'
export interface Pending {
  p: Seat; kind: PromptKind; text: string; src: number
  opts: number[]; min: number; max: number; chosen: number[]
  key: string                // where the answer goes in the top frame
}

/** Compact move. Fields: c = card id, u = permanent uid, t = target uid (-1 = player), i = option number. */
export type Mv =
  | { t: 'play' | 'option'; c: number; cost: number }
  | { t: 'evo'; c: number; u: number; cost: number }
  | { t: 'attack'; u: number; to: number }
  | { t: 'act'; c: number; u: number; e: number }
  | { t: 'pass' }
  | { t: 'pick'; o: number }
  | { t: 'done' }

export type Phase = 'mulligan' | 'unsuspend' | 'draw' | 'breeding' | 'main' | 'end' | 'over'
export interface LogEvent { n: number; e: string; p: Seat; hide?: Seat; [k: string]: unknown }

export interface Game {
  rng: number; turn: number; tp: Seat; first: Seat; phase: Phase
  mem: number                // from the turn player's side; below 0 = the opponent's side
  defs: number[]             // card id -> index in CARD_LIST
  split: number              // ids below this belong to seat 0
  nextUid: number
  pl: [Player, Player]
  stack: Frame[]; trig: Trigger[]; pend: Pending | null
  limbo: number[]            // cards being resolved, checked or revealed
  neg: boolean               // some Digimon may be at 0 DP
  minus: boolean             // a card in these decks changes others' DP all the time
  inhAura: boolean           // a card in these decks has an inherited effect on other Digimon
  attacked: boolean          // the turn player attacked with a Digimon this turn
  battle: [number, number] | null
  may: boolean               // every triggered effect can be declined (rule 15-4-2-3 read literally)
  winner: Seat | -1; reason: null | 'attack' | 'deckout' | 'concede'
  log: LogEvent[] | null
}
