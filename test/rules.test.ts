import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, createPosition, view } from '../src/index.ts'
import { def, digimon, dpOf, stats, topDef } from '../src/core.ts'
import { whyNot } from '../src/compile.ts'
import type { Side } from '../src/core.ts'
import type { Game, Seat } from '../src/types.ts'

// Plain cards: ST1-02 Biyomon (Lv3, 3000), ST1-04 Dracomon (Lv3, 4000), ST1-05 Birdramon (Lv4, 5000), ST1-10 Phoenixmon (Lv6, 12000), ST2-02 Gomamon (Lv3, 3000)
const DECK = Array<string>(12).fill('ST1-02')
const eq: (a: unknown, b: unknown) => void = assert.equal
const pos = (me: Side, foe: Side = {}, o: { memory?: number; active?: Seat; turn?: number; optionalTriggers?: boolean } = {}) =>
  createPosition({ players: [{ deck: DECK, ...me }, { deck: DECK, ...foe }], memory: 5, log: true, ...o })
const texts = (g: Game) => view(g, g.pend!.p).moves.map(m => m.text)
/** Play the first legal move whose text matches, for whoever has to act. */
function go(g: Game, ...want: (string | RegExp)[]) {
  for (const w of want) {
    const m = view(g, g.pend!.p).moves.find(x => (typeof w === 'string' ? x.text === w : w.test(x.text)))
    assert.ok(m, `no move ${w} in: ${g.pend ? texts(g).join(' | ') : 'game over'}`)
    act(g, m.id)
  }
  return g
}
const field = (g: Game, s: Seat) => digimon(g, s).map(p => topDef(g, p).no).join()
const mem = (g: Game, s: Seat) => view(g, s).memory

test('playing past 0 memory passes the turn with that memory', () => {
  const g = go(pos({ hand: ['ST1-09'] }, {}, { memory: 5 }), 'Play MetalGreymon')
  eq(g.tp, 1); eq(mem(g, 1), 2); eq(field(g, 0), 'ST1-09')
})
test('a cost that would pass 10 on the other side cannot be paid', () => {
  assert.ok(!texts(pos({ hand: ['ST1-11'] }, {}, { memory: 1 })).includes('Play WarGreymon'))
  assert.ok(texts(pos({ hand: ['ST1-11'] }, {}, { memory: 2 })).includes('Play WarGreymon'))
})
test('passing gives the opponent 3 memory and they draw', () => {
  const g = go(pos({}, {}), 'End the turn')
  eq(g.tp, 1); eq(mem(g, 1), 3); eq(g.pl[1].hand.length, 1)
})
test('a Digimon cannot attack on the turn it is played, but can after digivolving', () => {
  const g = go(pos({ hand: ['ST1-02', 'ST1-05'] }), 'Play Biyomon')
  assert.ok(!texts(g).some(t => /attacks/.test(t)))
  const h = go(pos({ hand: ['ST1-05'], area: [['ST1-02']] }), /^Digivolve/)
  assert.ok(texts(h).includes('Birdramon attacks the player')); eq(h.pl[0].hand.length, 1)
})
test('digivolving needs the right colour and level', () => {
  eq(texts(pos({ hand: ['ST2-05', 'ST1-08', 'ST1-05'], area: [['ST1-02']] })).filter(t => /^Digivolve/.test(t)).join(), 'Digivolve Biyomon into Birdramon')
})
test('only suspended Digimon can be attacked', () => {
  const g = pos({ area: [['ST1-05']] }, { sec: ['ST1-02'], area: [['ST1-02'], { stack: ['ST2-02'], suspended: true }] })
  assert.deepEqual(texts(g).filter(t => /attacks/.test(t)), ['Birdramon attacks the player', 'Birdramon attacks Gomamon'])
})
test('a battle deletes the lower DP, and both on a tie', () => {
  let g = go(pos({ area: [['ST1-05']] }, { area: [{ stack: ['ST1-02'], suspended: true }] }), 'Birdramon attacks Biyomon')
  eq(field(g, 0), 'ST1-05'); eq(field(g, 1), ''); eq(g.pl[1].trash.length, 1)
  g = go(pos({ area: [['ST1-02']] }, { area: [{ stack: ['ST2-02'], suspended: true }] }), 'Biyomon attacks Gomamon')
  eq(field(g, 0) + field(g, 1), '')
})
test('attacking a player with no security wins, a last security card only gets checked', () => {
  let g = go(pos({ area: [['ST1-05']] }, { sec: ['ST1-02'] }), 'Birdramon attacks the player')
  eq(g.winner, -1); eq(g.pl[1].sec.length, 0); eq(g.pl[1].trash.length, 1)
  g = go(pos({ area: [['ST1-05']] }), 'Birdramon attacks the player')
  eq(g.winner, 0); eq(g.reason, 'attack')
})
test('two checks on one card do not win the game', () => {
  const g = go(pos({ area: [['ST1-07', 'ST1-09']] }, { sec: ['ST1-02'] }), /attacks the player/)
  eq(g.winner, -1); eq(g.pl[1].sec.length, 0)
})
test('a security Digimon with the same DP deletes the attacker and stops its other checks', () => {
  const g = go(pos({ area: [['ST1-07', 'ST1-08']] }, { sec: ['ST1-10', 'ST1-02'] }), /attacks the player/)
  eq(field(g, 0), ''); eq(g.pl[1].sec.length, 1); eq(g.pl[0].trash.length, 2)
})
test('Jamming survives security battles', () => {
  eq(field(go(pos({ area: [['ST8-08']] }, { sec: ['ST1-10'] }), /attacks the player/), 0), 'ST8-08')
})
test('drawing from an empty deck loses', () => {
  const g = go(createPosition({ players: [{ deck: DECK }, {}], memory: 1 }), 'End the turn')
  eq(g.winner, 0); eq(g.reason, 'deckout')
})
test('blocking suspends the blocker and redirects the attack (ST1-06)', () => {
  const g = go(pos({ area: [['ST1-10']] }, { sec: ['ST1-02'], area: [['ST1-06']] }), /attacks the player/)
  eq(g.pend!.p, 1)
  const h = go(g, 'Block with Coredramon')
  eq(field(h, 1), ''); eq(h.pl[1].sec.length, 1)
})
test('Q604: the inherited effect of ST1-09 gives memory when blocked, not when attacking a Digimon', () => {
  let g = go(pos({ area: [['ST1-09', 'ST1-10']] }, { sec: ['ST1-02'], area: [['ST1-06']] }), /attacks the player/, 'Block with Coredramon')
  eq(mem(g, 0), 8)
  g = go(pos({ area: [['ST1-09', 'ST1-10']] }, { area: [{ stack: ['ST1-02'], suspended: true }] }), /attacks Biyomon/)
  eq(mem(g, 0), 5)
})
test('Q602: losing memory from an attack ends the turn only after the attack', () => {
  const g = go(pos({ area: [['ST1-06']] }, { sec: ['ST1-02'] }, { memory: 0 }), /attacks the player/)
  eq(g.pl[1].sec.length, 0); eq(g.tp, 1); eq(mem(g, 1), 2)
})
test('Q601 and ST1-03: inherited DP counts on your own turn only', () => {
  const g = pos({ area: [['ST1-01', 'ST1-03', 'ST1-05', 'ST1-08', 'ST1-10']] }), p = g.pl[0].area[0]
  eq(dpOf(g, p), 14000)
  go(g, 'End the turn'); eq(dpOf(g, p), 12000)
})
test('Q605: ST1-11 gets one check for every two digivolution cards', () => {
  const g = pos({ area: [['ST1-02', 'ST1-05', 'ST1-08', 'ST1-11'], ['ST1-02', 'ST1-05', 'ST1-07', 'ST1-08', 'ST1-11']] })
  eq(stats(g, g.pl[0].area[0]).sa, 2); eq(stats(g, g.pl[0].area[1]).sa, 4)      // the second also inherits one from Greymon
})
test('Q606: two Tai Kamiya add up, and do nothing on the opponent\'s turn', () => {
  const g = pos({ area: [['ST1-02'], ['ST1-12'], ['ST1-12']] })
  eq(dpOf(g, g.pl[0].area[0]), 5000); go(g, 'End the turn'); eq(dpOf(g, g.pl[0].area[0]), 3000)
})
test('ST1-12 in security is played for free', () => {
  const g = go(pos({ area: [['ST1-05']] }, { sec: ['ST1-12'] }), /attacks the player/)
  eq(g.pl[1].area.length, 1); eq(g.pl[1].trash.length, 0); eq(mem(g, 0), 5)
})
test('Q607: the security effect of ST1-13 also covers Digimon that come later', () => {
  const g = go(pos({ area: [['ST1-05']] }, { sec: ['ST1-13'], hand: ['ST1-02'] }), /attacks the player/, 'End the turn', 'Play Biyomon')
  eq(stats(g, g.pl[1].area[0]).sa, 2)
  go(g, 'End the turn'); eq(stats(g, g.pl[1].area[0]).sa, 1)
})
test('options need their colour on the field, and go to the trash after use', () => {
  assert.ok(!texts(pos({ hand: ['ST1-16'], area: [['ST2-02']] })).includes('Use Gaia Force'))
  const g = go(pos({ hand: ['ST1-16'], area: [['ST1-02']] }, { area: [['ST2-02', 'ST2-05']] }), 'Use Gaia Force')
  eq(field(g, 1), ''); eq(g.pl[1].trash.length, 2); eq(g.pl[0].trash.length, 1); eq(g.tp, 1); eq(mem(g, 1), 3)
})
test('ST1-15 may take two small Digimon and can be used from security', () => {
  const g = go(pos({ area: [['ST1-10'], ['ST1-02'], ['ST1-04']] }, { sec: ['ST1-15'] }), 'Phoenixmon attacks the player')
  eq(g.pend!.p, 1)
  go(g, 'Biyomon', 'Dracomon'); eq(field(g, 0), 'ST1-10')
})
test('ST2-12 gives memory only for a Digimon without digivolution cards in the battle area', () => {
  const start = (me: Side) => mem(go(pos(me, { area: [['ST2-12']] }), 'End the turn'), 1)
  eq(start({ area: [['ST1-02']] }), 4); eq(start({ area: [['ST1-01', 'ST1-02']] }), 3); eq(start({}), 3); eq(start({ raise: ['ST1-01'] }), 3)
})
test('Q616: ST2-11 unsuspends once a turn', () => {
  const g = go(pos({ area: [['ST2-11']] }, { sec: ['ST1-02', 'ST1-02', 'ST1-02'] }), /attacks the player/)
  eq(g.pl[0].area[0].suspended, false)
  go(g, /attacks the player/); eq(g.pl[0].area[0].suspended, true); eq(g.pl[1].sec.length, 1)
})
test('Q612: ST2-08 adds a check once the last digivolution card is gone', () => {
  const g = go(pos({ area: [['ST2-03', 'ST2-08', 'ST2-10']] }, { sec: ['ST1-02', 'ST1-02', 'ST1-02'], area: [['ST1-01', 'ST1-02']] }), /attacks the player/)
  eq(g.pl[1].area[0].stack.length, 1); eq(g.pl[1].sec.length, 1)
})
test('ST2-13 from security gives the defender memory, and the turn ends after the attack', () => {
  const g = go(pos({ area: [['ST1-07', 'ST1-10']] }, { sec: ['ST2-13', 'ST1-02', 'ST1-02'] }, { memory: 1 }), /attacks the player/)
  eq(g.pl[1].sec.length, 1); eq(g.tp, 1); eq(mem(g, 1), 1)
})
test('Q626 and Q627: ST2-15 plays a digivolution card unsuspended, never a Digi-Egg', () => {
  const g = go(pos({ hand: ['ST2-15'], area: [{ stack: ['ST2-01', 'ST2-02', 'ST2-05', 'ST2-10'], suspended: true }] }), 'Use Kaiser Nail')
  assert.deepEqual(texts(g), ['Gomamon', 'Ikkakumon'])
  go(g, 'Ikkakumon'); eq(field(g, 0), 'ST2-10,ST2-05'); eq(g.pl[0].area[1].suspended, false); eq(g.pl[0].area[0].stack.length, 3)
})
test('ST2-16 returns the top card and trashes the rest', () => {
  const g = go(pos({ hand: ['ST2-16'], area: [['ST2-02']] }, { area: [['ST1-02', 'ST1-05']] }), 'Use Cocytus Breath')
  eq(g.pl[1].trash.length, 1); eq(g.pl[1].hand.length, 2)            // the returned card and the draw for the turn
})
test('ST3-11 and ST3-04: 0 DP deletes before the battle, and each Patamon gives its memory once', () => {
  const g = go(pos({ area: [['ST3-04', 'ST3-11'], ['ST3-04', 'ST3-06']] }, { sec: ['ST1-02'], area: [{ stack: ['ST1-04'], suspended: true }] }), 'Seraphimon attacks Dracomon', /./)
  eq(field(g, 1), ''); eq(mem(g, 0), 7); eq(g.pl[1].sec.length, 1); eq(field(g, 0), 'ST3-11,ST3-06')
})
test('ST3-09 recovers only at 3 security or less', () => {
  for (const n of [3, 4]) eq(go(pos({ hand: ['ST3-09'], sec: DECK.slice(0, n), area: [['ST3-06']] }), /^Digivolve/).pl[0].sec.length, 4)
})
test('ST3-12 raises Security Digimon on the opponent\'s turn', () => {
  eq(field(go(pos({ area: [['ST1-05']] }, { sec: ['ST1-04'], area: [['ST3-12']] }), /attacks the player/), 0), '')
})
test('ST3-15 takes checks away: an attack with none neither checks nor wins', () => {
  const g = go(pos({ hand: ['ST3-15'], area: [['ST3-02']] }, { area: [['ST1-07', 'ST1-09']] }), 'Use Holy Flame', 'End the turn', /attacks the player/)
  eq(g.winner, -1)
})
test('ST4-13: Digi-Burst needs two cards, and Piercing checks after the battle', () => {
  assert.ok(!texts(pos({ area: [['ST4-09', 'ST4-13']] })).some(t => /effect/.test(t)))
  const g = go(pos({ area: [['ST4-02', 'ST4-07', 'ST4-09', 'ST4-13']] }, { sec: ['ST1-02'], area: [['ST1-05']] }), /effect/, 'Floramon', 'Kuwagamon')
  eq(g.pl[1].area[0].suspended, true); eq(g.pl[0].area[0].stack.length, 2)
  go(g, 'HerculesKabuterimon attacks Birdramon'); eq(field(g, 1), ''); eq(g.pl[1].sec.length, 0)
})
test('ST4-14: the Tamer can turn a suspended Digimon into memory', () => {
  const g = go(pos({ hand: ['ST4-15'], area: [['ST4-14']] }, { area: [['ST1-02']] }), 'Use Needle Spray', 'Yes')
  eq(mem(g, 0), 4); eq(g.pl[0].area[0].suspended, true)
})
test('ST5-04 draws only if the opponent did not attack', () => {
  const g = pos({ area: [['ST1-02']] }, { sec: DECK.slice(0, 2), area: [['ST5-04', 'ST5-07']] })
  eq(go(g, 'End the turn').pl[1].hand.length, 2)
  const h = pos({ area: [['ST1-02']] }, { sec: ['ST1-01'], area: [['ST5-04', 'ST5-07']] })
  eq(go(h, /attacks the player/, 'End the turn').pl[1].hand.length, 1)
})
test('ST5-12: Reboot unsuspends in the opponent\'s unsuspend phase', () => {
  const g = go(pos({ hand: ['ST5-12'], area: [{ stack: ['ST5-10'], suspended: true }] }), /^Digivolve/, 'End the turn')
  eq(g.pl[0].area[0].suspended, false)
})
test('ST5-14: after blocking, the Tamer unsuspends a Digimon', () => {
  const g = go(pos({ area: [['ST1-02']] }, { area: [['ST5-08'], ['ST5-14']] }), /attacks the player/, 'Block with DarkTyrannomon', 'Yes')
  eq(g.pl[1].area[0].suspended, false); eq(field(g, 0), '')
})
test('ST5-15: De-Digivolve stops at level 3', () => {
  const g = go(pos({ hand: ['ST5-15'], area: [['ST5-02']] }, { area: [['ST1-01', 'ST1-02', 'ST1-05'], ['ST1-01', 'ST1-02']] }), 'Use Laser Eye', 'Birdramon', /./)
  eq(field(g, 1), 'ST1-02,ST1-02'); eq(g.pl[1].trash.length, 1)
})
test('ST6-12: Retaliation deletes the winner of the battle', () => {
  const g = pos({ hand: ['ST6-12'], area: [['ST6-09'], { stack: ['ST6-02'], suspended: true }] }, { area: [['ST1-10']] })
  go(g, /^Digivolve/, 'DemiDevimon', 'Done', 'End the turn', 'Phoenixmon attacks DemiDevimon')
  eq(field(g, 0), 'ST6-12'); eq(field(g, 1), '')
})
test('ST6-15 needs a Digimon of your own, ST6-16 plays without [On Play] effects', () => {
  let g = go(pos({ hand: ['ST6-15'], area: [['ST6-02']] }, { area: [['ST1-05']] }), 'Use Death Claw', 'DemiDevimon')
  eq(field(g, 0) + field(g, 1), '')
  g = go(pos({ hand: ['ST6-16'], area: [['ST6-14']], trash: ['ST6-04', 'ST6-07', 'ST6-15'] }), 'Use Nail Bone', 'Dracmon', 'Youkomon')
  eq(field(g, 0), 'ST6-04,ST6-07'); eq(g.pl[0].hand.length, 0)
})
test('ST7-06 comes out of security after the battle', () => {
  const g = go(pos({ area: [['ST1-10'], ['ST1-02']] }, { sec: ['ST7-06'] }), 'Phoenixmon attacks the player')
  eq(field(g, 1), 'ST7-06'); eq(field(g, 0), 'ST1-10')
})
test('ST7-03 digivolves straight into Gallantmon against a level 6', () => {
  const at = (foe: string) => view(pos({ hand: ['ST7-09'], area: [['ST7-03']] }, { area: [[foe]] }), 0).moves.find(m => m.type === 'digivolve')?.cost
  eq(at('ST1-10'), 4); eq(at('ST1-08'), undefined)
})
test('ST7-09 gets +3000 only if it deleted nothing', () => {
  const dp = (foe: string) => { const g = go(pos({ area: [['ST7-09']] }, { sec: DECK.slice(0, 5), area: [[foe]] }), /attacks the player/); return [dpOf(g, g.pl[0].area[0]), field(g, 1)].join() }
  eq(dp('ST1-04'), '11000,'); eq(dp('ST1-05'), '14000,ST1-05')
})
test('ST7-12 chooses Digimon up to 8000 DP in total', () => {
  const g = go(pos({ hand: ['ST7-12'], area: [['ST1-02']] }, { area: [['ST1-05'], ['ST1-04'], ['ST1-02']] }), 'Use Atomic Blaster', 'Birdramon')
  assert.deepEqual(texts(g), ['Biyomon', 'Skip'])
  eq(field(go(g, 'Biyomon'), 1), 'ST1-04')
})
test('with optional triggers on, a player may decline to lose 2 memory (15-4-2-3)', () => {
  const g = go(pos({ area: [['ST1-06']] }, { sec: ['ST1-02'] }, { memory: 3, optionalTriggers: true }), /attacks the player/, 'Skip')
  eq(mem(g, 0), 3); eq(g.pl[1].sec.length, 0)
})
test('hidden cards stay hidden', () => {
  const g = pos({ hand: ['ST1-02'] }, { hand: ['ST1-16'], sec: ['ST1-15'] }), v = JSON.stringify(view(g, 0))
  assert.ok(!v.includes('ST1-16') && !v.includes('ST1-15')); eq(view(g, 0).players[1].handCount, 1); eq(view(g, 1).moves.length, 0)
})

// ---------- tournament decks: links, DUAL and ACE cards, counter timing ----------
// BT21-071 Scopemon (Lv4, link 2, +3000), BT21-074 Satellamon (Lv5, 7000, [Appmon]), BT25-083 LadyDevimon (Lv5), BT25-085 BeelStarmon (DUAL, Lv6)

test('linking costs memory, adds DP and uses [When Linking]; a second link card replaces the first', () => {
  const g = go(pos({ hand: ['BT21-071', 'BT21-071', 'ST1-02', 'ST1-02'], area: [['BT21-074']] }), 'Link Scopemon to Satellamon')
  eq(mem(g, 0), 3)
  const p = digimon(g, 0)[0]
  eq(dpOf(g, p), 10000); eq(p.links.length, 1)
  go(g, 'Biyomon', 'Biyomon')                       // drew 2, then trashes 2
  eq(g.pl[0].hand.length, 3)
  go(g, 'Link Scopemon to Satellamon')
  eq(p.links.length, 1); eq(dpOf(g, p), 10000); eq(view(g, 0).players[0].trash.filter(c => c.no === 'BT21-071').length, 1)
})
test('a Digimon already in play can be linked, and a link card goes when its requirement is no longer met', () => {
  const g = go(pos({ hand: ['BT25-085'], area: [['BT21-074'], ['BT21-071', 'BT21-071']] }), 'Link Scopemon to Satellamon')
  eq(digimon(g, 0).length, 1); eq(g.pl[0].trash.length, 1)
  go(g, 'Biyomon', 'Biyomon')
  go(g, 'Digivolve Satellamon into BeelStarmon')
  eq(topDef(g, digimon(g, 0)[0]).no, 'BT25-085'); eq(digimon(g, 0)[0].links.length, 0)
})
test('a DUAL card can be used as an Option and then digivolves onto a Digimon for free', () => {
  const me = { hand: ['BT25-085'], area: [['BT25-083']] }, foe = { area: [['ST1-05'], ['ST1-02']] }
  let g = go(pos(me, foe), 'Use BeelStarmon')
  eq(field(g, 1), 'ST1-02'); eq(mem(g, 1), 1)
  while (!/^Arts/.test(view(g, 0).prompt?.text ?? '')) go(g, 'Skip')
  go(g, 'LadyDevimon')
  eq(field(g, 0), 'BT25-085'); eq(g.pl[0].trash.length, 0); eq(mem(g, 1), 1)
  g = pos(me, foe)
  go(g, 'Use BeelStarmon'); while (g.pend!.kind !== 'main' && g.tp === 0) go(g, 'Skip')
  eq(field(g, 0), 'BT25-083'); eq(g.pl[0].trash.length, 1)
})
test('Blast Digivolve happens in the counter timing, one per attack', () => {
  const g = go(pos({ area: [['ST1-05']], sec: ['ST1-02'] }, { sec: ['ST1-02'], hand: ['BT14-014', 'BT14-014'], area: [['ST1-05'], ['ST1-05']] }), 'Birdramon attacks the player')
  eq(g.pend!.p, 1)
  go(g, /MetalGreymon/, 'Birdramon')
  eq(field(g, 1), 'BT14-014,ST1-05'); eq(field(g, 0), ''); eq(g.pl[1].hand.length, 2)   // its effect deleted the attacker
  eq(g.pend!.kind, 'main'); eq(g.pl[1].sec.length, 1)
})
test('an ACE card that leaves the field costs its owner memory (Overflow)', () => {
  const g = go(pos({ area: [['ST1-04', 'ST1-05', 'BT14-014']] }, { area: [{ stack: ['ST1-10'], suspended: true }] }), 'MetalGreymon attacks Phoenixmon')
  eq(mem(g, 0), 2)
})
test('EX7-071 gives memory when an effect trashes it from under a Digimon, not when the Digimon is deleted', () => {
  let g = go(pos({ hand: ['BT25-083'], area: [['EX7-071', 'BT21-071']] }), 'Digivolve Scopemon into LadyDevimon')
  while (g.pend!.kind !== 'main') { const t = texts(g); go(g, t.includes('Hurricane Screw Shot') && /to trash$/.test(view(g, 0).prompt!.text) ? 'Hurricane Screw Shot' : t.includes('Skip') ? 'Skip' : /./) }
  eq(mem(g, 0), 3)                                  // 5 - 3 + 1
  g = go(pos({ area: [['EX7-071', 'BT21-071']] }, { area: [{ stack: ['ST1-10'], suspended: true }] }), 'Scopemon attacks Phoenixmon')
  eq(mem(g, 0), 5)
})
test('Q2785: using an Option through an effect still needs its colours', () => {
  const at = (opt: string) => { const g = pos({ hand: ['BT17-035', opt], area: [['ST3-07']] }); return go(g, 'Digivolve Unimon into Taomon') }
  const offered = (opt: string) => { const g = at(opt); return g.pend!.kind !== 'main' }
  assert.ok(offered('ST3-13')); assert.ok(!offered('ST1-13'))
})
test('Assembly plays a card for less with cards from the trash under it', () => {
  const g = go(pos({ hand: ['EX12-063'], trash: ['EX12-061'] }, { area: [['ST1-02']] }), 'Play Karakurumon with Assembly')
  while (g.pend!.kind !== 'main') go(g, /./)
  eq(digimon(g, 0)[0].stack.length, 2); eq(mem(g, 0), 0)
})
test('DNA digivolution stacks two Digimon into a new one that is unsuspended and may attack', () => {
  const g = go(pos({ hand: ['BT18-041'], area: [{ stack: ['ST2-02', 'ST2-09'], suspended: true }, { stack: ['ST4-10'], fresh: true }] }, { sec: ['ST1-02'] }), /^DNA digivolve/)
  eq(field(g, 0), 'BT18-041'); eq(digimon(g, 0)[0].stack.length, 4); eq(mem(g, 0), 5)
  while (g.pend!.kind !== 'main') go(g, /./)
  go(g, 'MetalEtemon attacks the player')
})

// ---------- decks of the BT27 format ----------
// ST1-16 Gaia Force deletes a Digimon. EX8-055 Pyramidimon (Fragment 3), AD1-011 Paildramon (Partition), EX13-013 WarGrowlmon (Engage)
const shot = { hand: ['ST1-16'], area: [['ST1-02']] }

test('Fragment: trashing three digivolution cards keeps the Digimon, two are not enough', () => {
  const g = go(pos(shot, { area: [['ST1-02', 'ST1-03', 'ST1-04', 'EX8-055']] }), 'Use Gaia Force', /Pyramidimon/)
  eq(field(g, 1), 'EX8-055'); eq(g.pl[1].trash.length, 3)
  eq(field(go(pos(shot, { area: [['ST1-02', 'ST1-03', 'EX8-055']] }), 'Use Gaia Force'), 1), '')
})
test('Partition plays both named cards when an effect removes the Digimon, not when it loses a battle', () => {
  const g = go(pos(shot, { area: [['ST2-02', 'ST2-05', 'ST4-07', 'AD1-011']] }), 'Use Gaia Force', /Paildramon/)
  eq(field(g, 1), 'ST2-05,ST4-07'); eq(g.pl[1].trash.length, 2)
  eq(field(go(pos({ area: [['ST1-10']] }, { area: [{ stack: ['ST2-02', 'ST2-05', 'ST4-07', 'AD1-011'], suspended: true }] }), /attacks Paildramon/), 1), '')
})
test('Engage: one attack at the end of your turn, if the Digimon can suspend', () => {
  const sec = ['ST1-02', 'ST1-02', 'ST1-02'], g = go(pos({ area: [['EX13-013']] }, { sec }), 'End the turn', 'Attack the player')
  eq(g.pl[1].sec.length, 2); eq(g.tp, 1); eq(g.pend!.kind, 'main')
  eq(go(pos({ area: [{ stack: ['EX13-013'], suspended: true }] }, { sec }), 'End the turn').pl[1].sec.length, 3)
})
test('Succession lends the effects of the named card underneath', () => {
  const kw = (...stack: string[]) => view(pos({ area: [stack] }), 0).players[0].area[0].keywords
  assert.ok(['Succession', 'Raid', 'Alliance', 'Engage'].every(k => kw('BT26-033', 'BT26-103').includes(k)))
  assert.ok(!kw('ST1-10', 'BT26-103').includes('Raid'))
})
test('Blast DNA Digivolve uses one named Digimon and one named card from the hand', () => {
  const at = (card: string) => go(pos({ area: [['ST1-05']] }, { sec: ['ST1-02', 'ST1-02'], hand: ['BT20-045', card], area: [['EX13-024']] }), /attacks the player/)
  const g = go(at('EX13-044'), /Examon/, 'Breakdramon')
  eq(field(g, 1), 'BT20-045'); eq(g.pl[1].area[0].stack.length, 3); eq(field(g, 0), ''); eq(g.pl[1].sec.length, 2)
  eq(at('ST4-13').pend!.kind, 'block')
})
test('BT27-103 is not affected by the opponent\'s effects while it attacks, but it is at other times', () => {
  const foe = { sec: ['ST1-16', 'ST1-02', 'ST1-02'], area: [['ST1-05']] }
  eq(field(go(pos({ area: [['BT27-103']] }, foe), /attacks the player/, 'Skip'), 0), 'BT27-103')
  eq(field(go(pos(shot, { area: [['BT27-103']] }), 'Use Gaia Force'), 1), '')
})
test('BT27-087 plays a Digimon into the empty breeding area', () => {
  const g = go(pos({ hand: ['BT27-087', 'BT27-008'] }), 'Play Yuji Musya', /breeding area/, 'Ryudamon')
  eq(topDef(g, g.pl[0].raise!).no, 'BT27-008'); eq(field(g, 0), ''); eq(mem(g, 0), 1)
})
test('the Option side of BT26-033 costs 1 more for each security card', () => {
  const cost = (n: number) => view(pos({ hand: ['BT26-033'], sec: DECK.slice(0, n), area: [['BT25-033']] }), 0).moves.find(m => m.type === 'option')?.cost
  eq(cost(3)! - cost(0)!, 3)
})
test('EX13-049 puts the other revealed cards on top of the deck in the chosen order', () => {
  const g = go(pos({ hand: ['EX13-049'], deck: ['ST1-02', 'ST1-03', 'ST1-04', 'ST1-05'] }), 'Play Dorumon', 'On top of the deck', 'Dracomon', 'Biyomon')
  eq(g.pend!.kind, 'main')
  assert.deepEqual(g.pl[0].deck.slice().reverse().map(c => def(g, c).no), ['ST1-04', 'ST1-02', 'ST1-03', 'ST1-05'])
})
test('an attack made by an effect waits until that effect and the other triggers are done', () => {
  const g = go(pos({ area: [['EX13-013']] }, { sec: ['ST1-02'], area: [['ST1-02']] }), /attacks the player/)
  eq(field(g, 1), ''); eq(g.pl[1].sec.length, 0)
})
test('requirements the effect data left out are there', () => {
  const at = (me: Side) => view(pos(me), 0).moves.filter(m => m.card !== undefined).map(m => [m.type, m.cost].join(' '))
  assert.ok(at({ hand: ['BT26-014'], trash: ['BT26-013'], area: [['BT26-013']] }).includes('digivolve 3'))
  assert.ok(at({ hand: ['BT26-014'], trash: ['BT26-013'] }).includes('play 5'))
  assert.ok(at({ hand: ['BT20-060'], area: [['EX13-060'], ['BT27-015']] }).includes('dna 0'))
  eq(whyNot('ST19-12'), 'the data leaves out token')
})
test('the winning line of a regional final: LadyDevimon uses Fly Bullet from the trash, becomes BeelStarmon and uses a second Option', () => {
  const g = go(pos({ hand: ['BT25-083', 'EX7-071'], trash: ['BT25-085'], area: [['EX7-071', 'BT21-071']] }, { area: [['ST1-05'], ['ST1-04'], ['ST1-10']] }),
    /^Digivolve.*LadyDevimon/, /effect 2$/, 'Hurricane Screw Shot', 'BeelStarmon')
  eq(field(g, 1), 'ST1-05,ST1-04'); eq(mem(g, 0), -1)          // the memory for the trashed Option waits until Fly Bullet is done
  go(g, 'Skip', 'LadyDevimon', /^Hurricane/)
  eq(field(g, 0), 'BT25-085'); eq(mem(g, 0), 0)
  go(g, /effect 1$/, 'Hurricane Screw Shot'); eq(field(g, 1), '')
})
test('a [Main] effect is only offered when its condition holds', () => {
  const at = (n: number) => texts(pos({ area: [['BT19-088'], ['ST6-02']], trash: Array(n).fill('ST6-02') })).some(t => /effect/.test(t))
  assert.ok(at(20)); assert.ok(!at(19))
})

// Official rulings about the cards of the five tournament decks
test('the breeding area counts for colour requirements and <Use Req.> (Q4066)', () => {
  const at = (raise: string, hand: string) => texts(pos({ raise: [raise], hand: [hand] })).some(t => /^Use/.test(t))
  assert.ok(at('ST1-03', 'ST1-13')); assert.ok(at('ST1-03', 'LM-034')); assert.ok(!at('ST1-03', 'ST2-13'))
  assert.ok(at('EX12-009', 'EX12-070')); assert.ok(!at('ST1-03', 'EX12-070'))
})
test('a waiting effect of a card that has left the trash is lost (Q6396)', () => {
  const g = go(pos({ hand: ['BT25-083'], area: [['EX7-071', 'BT21-071']] }, { area: [['ST1-05'], ['ST1-04']] }), /^Digivolve/, /effect 2$/, 'Hurricane Screw Shot', 'Hurricane Screw Shot')
  eq(mem(g, 0), -1)
})
test('"by A and B" can only be chosen when both are possible, and not half of it (Q6434)', () => {
  const at = (...hand: string[]) => pos({ area: [['BT25-092'], ['BT25-082']], hand })
  const asuna = /effect of Asuna/
  assert.ok(!texts(at('BT25-083')).some(t => asuna.test(t)))
  const g = go(at('BT25-083', 'EX7-071', 'EX7-071', 'ST1-16'), asuna, 'Yes')
  assert.deepEqual(texts(g).sort(), ['Gaia Force', 'Hurricane Screw Shot', 'Hurricane Screw Shot'])
})
test('an "if" counts when the effect activates: Kunlun can wait for the Digimon that Execute brings (Q7190)', () => {
  const g = go(pos({ area: [['EX12-009'], ['EX12-004', 'EX12-046'], ['BT26-104']], hand: ['EX12-074', 'EX12-047', 'EX12-070'] }, { sec: DECK.slice(0, 4) }),
    /^Use Genshi/, 'Skip', 'End the turn', 'Attack the player', 'Amaterasumon')
  eq(g.pend!.text, 'Suspend this card?'); eq(g.pl[1].sec.length, 4)
})
test('<Decode> can still be used after <Evade> kept the Digimon in play (Q6789)', () => {
  const g = go(pos(shot, { area: [['EX12-026', 'EX12-036']] }), 'Use Gaia Force', /Evade$/, /effect$/, 'Shellmon')
  eq(field(g, 1), 'EX12-036,EX12-026')
})
test('a Digimon that came back to hand with its own [On Deletion] effect finishes the effect (Q6969)', () => {
  const g = go(pos(shot, { hand: ['EX12-009'], area: [['BT26-014']] }), 'Use Gaia Force', 'Darumamon', 'Wankomon')
  eq(field(g, 1), 'EX12-009'); eq(g.pl[1].hand.length, 1)
})
test('a [Security] effect comes first, so Examon can trash the Memory Boost that was just placed (Q5315)', () => {
  const g = go(pos({ area: [['BT23-047']] }, { sec: ['P-035', 'ST1-02', 'ST1-02'] }), /attacks the player/)
  eq(g.pl[1].area.length, 0); eq(g.pl[1].trash.length, 2); eq(g.pl[1].sec.length, 1)
})
test('only one [Counter] effect per attack (Q7187)', () => {
  const g = go(pos({ area: [['BT20-060']] }, { sec: DECK.slice(0, 5), area: [['BT26-103'], ['EX7-071', 'BT25-085']] }), /attacks the player/, /Wrath Mode's effect/)
  assert.ok(g.pend!.kind !== 'would')
})
