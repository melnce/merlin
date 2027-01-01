export type Seat = 0 | 1
export type Kind = 'egg' | 'digimon' | 'tamer' | 'option'
export interface CardDef {
  no: string; name: string; kind: Kind; colors: string[]; level: number | null; dp: number | null; cost: number | null
  evo: { color: string; level: number; cost: number }[]
  traits: string[]; form: string[]; attribute: string[]; rarity: string; max: number
  inh?: 1                    // has an inherited effect
  dual?: Kind; optColors?: string[]   // a DUAL card: also an Option, with its own colour requirements
  byMay?: 1                  // its text has a "By ..., you may ..."
  linkDp?: number; overflow?: number
  aka?: string[]; nameHas?: string[]; notName?: string[]   // [Rule] also has these names, counts as having them in its name, or doesn't
  partition?: { top?: PartSpec[]; inh?: PartSpec[] }; blastDna?: [string, string]   // the cards these keywords name
  lacks?: string[]           // printed on the card but left out of the effect data, so the engine refuses it
  txt?: string[]             // which of the phrases that effects look for "in its text" it contains
}

export interface PartSpec { namesExact?: string[]; colors?: string[]; level?: number }

// Keyword bits, and "can't ..." states that work the same way
const names = ['blocker', 'piercing', 'jamming', 'reboot', 'retaliation', 'unblockable', 'noAttack', 'noBlock', 'noAttackPlayer',
  'rush', 'raid', 'alliance', 'evade', 'barrier', 'fortitude', 'armorPurge', 'collision', 'vortex', 'scapegoat', 'iceclad',
  'noUnsuspend', 'noBattleDelete', 'noEffectDelete', 'immune', 'noReturn', 'hitUnsuspended', 'noSuspend', 'noDigivolve', 'noAttackDigimon', 'noDeDigivolve'] as const
export type KwName = typeof names[number]
export const KW = Object.fromEntries(names.map((n, i) => [n, 1 << i])) as Record<KwName, number>

// A second word, for when the first is full. Written as negative numbers wherever a keyword number is passed around.
const names2 = ['execute', 'ascension', 'decode', 'noEvoFx', 'foeNoReturn', 'foeNoDeDigivolve',
  'engage', 'noSwitch', 'immuneDigimon', 'foeNoMinus', 'foeNoStackTrash', 'foeNoStackReturn', 'noUnsuspendPhase', 'partition', 'fragment', 'succession'] as const
export const KX = Object.fromEntries(names2.map((n, i) => [n, -(1 << i)])) as Record<typeof names2[number], number>

/** A lasting change on a permanent or a player. Gone when turn `until` has ended. An unaffected Digimon keeps it, but it does nothing meanwhile. */
export interface Mod { t: 'dp' | 'sa' | 'kw'; v: number; until: number; by?: Seat; d?: boolean }   // until -1 = end of this attack. by = whose effect it is, d = the effect of a Digimon
/** A change to all of a player's Digimon that match filter `fl`, also ones that arrive later. */
export interface WideMod extends Mod { fl: number; c: number; u: number; p: Seat; ev: Ev }

export interface Perm {
  uid: number; owner: Seat; kind: 'D' | 'T' | 'O'   // Digimon, Tamer, Option left in the battle area
  stack: number[]            // card ids, bottom first, top last
  links: number[]            // link cards, oldest first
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
  noPlay: [number, number]   // last turn in which this player's effects can't play Digimon, and Tamers
}

export type On = 'play' | 'evo' | 'attack' | 'startTurn' | 'startMain' | 'endTurn' | 'endAttack' | 'deletion' | 'moved' | 'blocked'   // about itself, or the turn
  | 'anyPlayed' | 'anyEvo' | 'anyAttack' | 'anyDeleted' | 'anySuspended' | 'anyUnsuspended' | 'anyMoved' | 'blockerUsed' | 'battleWon' | 'won'   // battleWon = deleted a Digimon in battle, won = won a battle, also in security
  | 'counter' | 'linking' | 'anyLinked' | 'discarded'   // linking, discarded = about this very card
  | 'secRemoved' | 'secAdded' | 'optionUsed' | 'handTrashed' | 'underTrashed' | 'switched' | 'underAdded'
  | 'would'                                   // may stop a Digimon from leaving
export type Where = 'top' | 'inh' | 'main' | 'sec' | 'after' | 'key' | 'up' | 'trash' | 'link'   // up = face up in security, trash = works from the trash

/** Event data a trigger carries. */
export interface Ev { uid?: number; owner?: Seat; cause?: string; target?: number; c?: number; by?: number; cards?: number[]; dna?: boolean }
export interface Trigger { c: number; u: number; e: number; w: Where; p: Seat; ev: Ev }

/** Everything that is still going on. Plain data, so a game can be copied in the middle of an effect. */
export type Frame =
  | { k: 'setup'; pc: number; v: Record<string, number[]> }
  | { k: 'turn'; pc: number; v: Record<string, number[]> }
  | { k: 'eff'; pc: number; c: number; u: number; e: number; w: Where; p: Seat; ev: Ev; v: Record<string, number[]> }
  | { k: 'trigs'; list: Trigger[]; pc: number; v: Record<string, number[]> }
  | { k: 'option'; pc: number; c: number; p: Seat; v: Record<string, number[]> }
  | { k: 'attack'; pc: number; a: number; t: number; done: number; free: boolean; list: Trigger[]; v: Record<string, number[]> }
  | { k: 'check'; pc: number; c: number; a: number; p: Seat }
  /** Permanents about to leave the battle area. saved/tried/no are kept in v. */
  | { k: 'leave'; pc: number; uids: number[]; to: LeaveTo; cause: 'battle' | 'effect' | 'zero'; by: number; d?: boolean; foes: number[]; list: Trigger[]; v: Record<string, number[]> }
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
  | { t: 'play'; c: number; cost: number; asm?: number }   // asm = which Assembly to use
  | { t: 'option'; c: number; cost: number }
  | { t: 'dna'; c: number; u: number; v: number; cost: number }   // u ends up above v
  | { t: 'evo'; c: number; u: number; cost: number }
  | { t: 'link'; c: number; u: number; cost: number }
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
  up: number[]               // face-up security cards
  usedUp: number[]           // once-per-turn effects used this turn by cards that are not permanents
  trashFx: boolean           // a card in these decks has an effect that works from the trash
  linked: boolean            // some Digimon has a link card
  limbo: number[]            // cards being resolved, checked or revealed
  neg: boolean               // some Digimon may be at 0 DP
  minus: boolean             // a card in these decks changes others' DP all the time
  inhAura: boolean           // a card in these decks has an inherited effect on other Digimon
  later: Trigger[]           // waits for the end of this turn
  attacked: boolean          // the turn player attacked with a Digimon this turn
  battle: [number, number] | null
  may: boolean               // every triggered effect can be declined (rule 15-4-2-3 read literally)
  winner: Seat | -1; reason: null | 'attack' | 'deckout' | 'concede'
  log: LogEvent[] | null
}
