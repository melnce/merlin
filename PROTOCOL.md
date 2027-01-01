# Engine protocol (v1)

TypeScript, no dependencies, runs in the browser and in Node 22+. All values are plain JSON.
One bundled ES module: `dist/engine.js` (`npm run build`). Source: `src/`. UI code goes in `ui/`.

```ts
import { createGame, createPosition, clone, view, act, eventsSince, botMove, DECKS, CARDS } from './engine/dist/engine.js'

const g = createGame({ decks: [DECKS.ST1, DECKS.ST2], seed: 1, log: true })
view(g, 0)            // what seat 0 may see, with seat 0's legal moves
act(g, moveId)        // plays one legal move for g's player to act, then runs until the next decision
botMove(g, 'search')  // returns a moveId for the player to act ('random' | 'greedy' | 'search')
eventsSince(g, 0, n)  // log events after number n, as seat 0 may see them
```

`act` handles one decision, also when the bot is the one to act, so call `botMove` and `act` in turn while `toAct` is the bot's seat.
`botMove(g, 'search', { sims: 40, ms: 1500 })`: how often it plays each move out, and after how many milliseconds it stops early. These are the defaults; more is better and slower. `botMove` never changes `g`.

**Decks.** `DECKS` has ST1 to ST8 and five tournament decks of the BT27 format: BEELSTAR, EXAMON, ALPHAMON, JUPITER, BRAVES.

**Undo.** `g` is plain data: `structuredClone(g)` keeps everything. `clone(g)` is much faster but drops the log (`log: null`). Saved games only load in the same page load; to keep a game longer, store the seed, decks and move ids and play them again.

**Set-up positions.** `createPosition({ players: [{ hand, deck, eggs, sec, trash, raise, area }, {...}], memory: 5, active: 0, turn: 5, log: true })`. Every list holds card numbers, `deck`, `eggs` and `sec` top card first. `area` holds stacks, bottom card first: `['ST1-01', 'ST1-03']` or `{ stack: [...], suspended: true, fresh: true }` (fresh = played this turn). The game starts in the main phase of `active`.

The table needs no rules knowledge. Targets, costs, blocks, mulligans and trigger order all arrive as `moves`.

```ts
type Seat = 0 | 1
interface CardRef { id: number; no: string }        // id = this physical card, no = "ST1-11" -> CARDS[no]
interface View {
  v: 1; me: Seat; turn: number; active: Seat        // active = whose turn
  phase: 'mulligan'|'unsuspend'|'draw'|'breeding'|'main'|'end'|'over'
  memory: number                                    // -10..10, positive = on MY side of the gauge
  toAct: Seat | null
  winner: Seat | null; reason: null | 'attack' | 'deckout' | 'concede'
  players: [PlayerView, PlayerView]                 // indexed by seat, not by "me first"
  attack: null | { attacker: number; target: number | 'player' }  // permanent ids
  resolving: CardRef[]                              // option in use, security card being checked, revealed cards, cards chosen for Assembly
  prompt: null | Prompt                             // why I'm asked (only when toAct === me)
  moves: Move[]                                     // empty unless toAct === me
  eventNo: number
}
interface PlayerView {
  seat: Seat
  hand: CardRef[] | null; handCount: number         // null for the opponent
  deckCount: number; eggCount: number
  security: { count: number; faceUp: { index: number; card: CardRef }[] }   // index 0 = top
  trash: CardRef[]                                  // last = newest
  breeding: PermView | null
  area: PermView[]                                  // Digimon and Tamers
}
interface PermView {
  uid: number; owner: Seat; kind: 'digimon' | 'tamer' | 'egg' | 'option'
  top: CardRef; under: CardRef[]                    // under[0] = directly below the top card
  links: CardRef[]                                 // link cards, plugged in sideways. Their DP is already in dp
  suspended: boolean; level: number | null
  dp: number | null; baseDp: number | null          // dp = after all effects
  securityAttack: number                            // number of checks, normally 1
  keywords: string[]                                // 'Blocker','Piercing','Jamming','Reboot','Retaliation','Unblockable','CannotAttack','CannotBlock','Rush','Raid','Alliance','Engage','Partition','Fragment','Succession','Unaffected','CannotSwitchTarget',...
  canAttack: boolean
}
interface Prompt { text: string; source: CardRef | null; kind: 'mulligan'|'breeding'|'main'|'block'|'perm'|'card'|'choice'|'order'|'would'|'attack'; min: number; max: number; chosen: number[] }
interface Move {
  id: string                                        // stable for this decision, pass to act()
  type: 'mulligan'|'keep'|'hatch'|'moveOut'|'skip'|'play'|'option'|'digivolve'|'dna'|'link'|'attack'|'activate'|'pass'|'block'|'noBlock'|'pick'|'done'
  text: string                                      // e.g. "Digivolve Greymon into MetalGreymon"
  card?: number                                     // card id it uses or picks
  perm?: number                                     // permanent uid it starts from
  target?: number | 'player'                        // permanent uid it aims at
  cost?: number; memoryAfter?: number               // memory on MY side afterwards, before effects
}
```

`digivolve` and `link` moves carry `perm` and `target` with the same uid. `dna` moves carry two Digimon: `perm` ends up on top, `target` below it; they become one new permanent with a new uid. A card can have several moves at once: a DUAL card has `play` and `option`, and a card with Assembly has two `play` moves (the text of one ends in "with Assembly", at a lower cost). A `link` move can also use the top card of a Digimon in play.
After using a DUAL card as an Option, a `perm` prompt offers Arts Digivolve (or `done` to trash it). When a player is attacked, a `would` prompt may offer a [Counter] effect, among them Blast Digivolve and Blast DNA Digivolve with a card from the hand (then the move has `card` and a `perm` of -1). In an `attack` prompt (an effect lets you attack) a pick has `target`. In a `would` prompt you may save something that is about to leave.

Choosing several things is a run of `pick` moves, ending at `max` or with `done`. `prompt.chosen` holds what is picked so far.
A `pick` with neither card nor perm is a plain choice (yes or no), use its `text`. Some effects ask such a choice before the cards: where revealed cards go, or which of two effects to use.
When one card has several effects waiting, the moves are called "X's effect 1", "X's effect 2" in the order they are printed; keyword effects carry the keyword's name ("X's Raid").

Events (`{ n, e, p, ...}`; `p` = seat it concerns; `card` is left out when the viewer may not see it):
`start, turn{turn}, phase{phase}, memory{value (on seat 0's side), delta}, draw{card?}, mulligan, hatch{uid,card}, moveOut{uid}, play{uid,card,cost,breeding?} (breeding = into the breeding area), option{card,cost}, digivolve{uid,card,cost}, dna{uid,from:[uid,uid],card,cost}, link{uid,card,cost}, trashLink{uid,card}, placeUnder{uid,card}, overflow{card}, effect{card,uid,part,key?,name}, attack{uid,target}, block{uid}, battle{a,b,dpA,dpB}, check{card}, securityBattle{uid,card,dpA,dpB}, suspend{uid}, unsuspend{uid}, delete{uid,card,cause,to}, leave{uid,card,cause,to}, trash{card}, toHand{card?}, toDeckBottom{card?}, toSecurity{card?,faceUp?}, securityTrash{card}, trashUnder{uid,card}, reveal{cards}, buff{uid,kind,value,until} (kind 'dp', 'sa' = security attack, 'kw' = keyword bits), buffAll{kind,value}, switch{uid,target}, trashTop{uid,card}, toDeckTop{card?}, pass{}, win{reason}`

New fields may be added. Existing ones keep their meaning within v1.
