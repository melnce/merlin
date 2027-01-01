// One game against the bot: wraps the engine so the table gets one step (events + view) per decision.
import { createGame, createPosition, view, act, eventsSince, botMove, DECKS } from './engine.js';
import { CARDS } from './cards.js';
export { DECKS };
// The Digimon that stands for each deck.
export const COVER = { ST1: 'ST1-11', ST2: 'ST2-11', ST3: 'ST3-11', ST4: 'ST4-13', ST5: 'ST5-13', ST6: 'ST6-12', ST7: 'ST7-09', ST8: 'ST8-10', BEELSTAR: 'BT25-085', EXAMON: 'EX13-045', ALPHAMON: 'EX13-060', JUPITER: 'BT24-101', BRAVES: 'EX12-076' };
for (const d in DECKS) COVER[d] ??= Object.keys(DECKS[d].cards).sort((a, b) => (CARDS[b].level || 0) - (CARDS[a].level || 0))[0];      // a new deck shows its highest level until it gets one here
const many = (...xs) => xs.flatMap(([no, n]) => Array(n).fill(no));
const redDeck = many(['ST1-04', 1], ['ST1-02', 3], ['ST1-08', 3], ['ST1-03', 2], ['ST1-06', 3], ['ST1-09', 2], ['ST1-12', 2], ['ST1-14', 3], ['ST1-13', 2], ['ST1-05', 2], ['ST1-10', 1]);
const blueDeck = many(['ST2-04', 2], ['ST2-02', 3], ['ST2-09', 3], ['ST2-03', 2], ['ST2-07', 3], ['ST2-08', 2], ['ST2-14', 3], ['ST2-13', 2], ['ST2-05', 2], ['ST2-10', 1]);
// Set-up positions to practise from. Stacks are listed from the bottom card up.
export const SPOTS = {
  mid: { name: 'Mid-game', memory: 4, turn: 7, players: [
    { hand: ['ST1-11', 'ST1-07', 'ST1-05', 'ST1-13', 'ST1-16', 'ST1-03'], sec: ['ST1-12', 'ST1-02', 'ST1-15'], trash: ['ST1-02', 'ST1-05', 'ST1-13'], eggs: ['ST1-01', 'ST1-01'], deck: redDeck, raise: ['ST1-01', 'ST1-03'], area: [['ST1-01', 'ST1-03', 'ST1-07', 'ST1-09'], ['ST1-02'], ['ST1-12']] },
    { hand: ['ST2-11', 'ST2-02', 'ST2-13', 'ST2-08', 'ST2-06'], sec: ['ST2-05', 'ST2-13', 'ST2-06', 'ST2-02'], trash: ['ST2-03', 'ST2-13'], eggs: ['ST2-01', 'ST2-01'], deck: blueDeck, raise: ['ST2-01', 'ST2-03'], area: [{ stack: ['ST2-01', 'ST2-03', 'ST2-06'], suspended: true }, ['ST2-07'], ['ST2-12']] }] },
  finish: { name: 'Win this turn', memory: 4, turn: 11, players: [
    { hand: ['ST1-11', 'ST1-13', 'ST1-02'], sec: ['ST1-05'], trash: ['ST1-16', 'ST1-02', 'ST1-07', 'ST1-05'], eggs: ['ST1-01'], deck: redDeck, area: [['ST1-01', 'ST1-03', 'ST1-07', 'ST1-09'], ['ST1-02', 'ST1-05'], ['ST1-12']] },
    { hand: ['ST2-11', 'ST2-02'], sec: ['ST2-02', 'ST2-05'], trash: ['ST2-06', 'ST2-13', 'ST2-03'], eggs: ['ST2-01'], deck: blueDeck, area: [{ stack: ['ST2-03', 'ST2-06', 'ST2-08'], suspended: true }, ['ST2-12']] }] },
};
const cardsOf = p => [p.hand, p.sec, p.trash, p.eggs, p.deck, p.raise || [], ...p.area.map(a => a.stack || a)].flat();
function colour(nos) { const n = {}; nos.forEach(x => { const c = CARDS[x].colors[0].toLowerCase(); n[c] = (n[c] || 0) + 1; }); return Object.entries(n).sort((a, b) => b[1] - a[1])[0][0]; }
// Picture packs: one per starter set, and one per tournament deck.
const packs = (names, lists) => [...new Set(lists.flatMap((l, i) => names?.[i].startsWith('ST') === false ? names[i] : l.map(x => x.split('-')[0])))];

// Starts the same game here and in the bot's worker.
export const open = ({ spot, decks, seed }) => spot ? createPosition({ players: structuredClone(SPOTS[spot].players), memory: SPOTS[spot].memory, active: 0, turn: SPOTS[spot].turn, log: true }) : createGame({ decks: decks.map(d => DECKS[d]), seed, log: true });

// The bot thinks in a worker so the table keeps moving. Without one it thinks here, for a shorter time.
let worker, job = 0;
const waiting = new Map();
try {
  if (typeof Worker !== 'undefined' && typeof document !== 'undefined') {
    worker = new Worker(new URL('bot.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => { waiting.get(data.job)?.(data.move); waiting.delete(data.job); };
    worker.onerror = () => { worker = null; waiting.forEach(f => f(null)); waiting.clear(); };
  }
} catch { worker = null; }
async function think(g, start, played) {
  const id = worker && await new Promise(r => { const n = ++job; waiting.set(n, r); worker.postMessage({ job: n, start, played: [...played] }); setTimeout(() => waiting.delete(n) && r(null), 8000); });
  return id && view(g, 1).moves.some(m => m.id === id) ? id : botMove(g, 'search', { ms: 700 });
}

export function match({ spot, decks, seed = Math.floor(Math.random() * 1e9) }) {
  const s = spot && SPOTS[spot], lists = s ? s.players.map(cardsOf) : decks.map(d => Object.keys(DECKS[d].cards));
  const start = { spot, decks, seed }; let g = open(start);
  let seen = s ? view(g, 0).eventNo : 0, past = [], played = [];
  function step() { const v = view(g, 0), events = eventsSince(g, 0, seen); seen = v.eventNo; return { events, view: v }; }
  async function* bot() { while (g && view(g, 0).winner === null && view(g, 0).toAct === 1) { const m = await think(g, start, played); played.push(m); act(g, m); yield step(); } }
  return {
    colors: lists.map(colour), faces: (decks || ['ST1', 'ST2']).map(d => COVER[d]), packs: packs(decks, lists), cards: [...new Set(lists.flat())], view: () => view(g, 0),
    async *begin() { yield step(); yield* bot(); },
    async *act(id) {
      if (view(g, 0).moves.length > 1) past.push({ g: structuredClone(g), seen, n: played.length });
      played.push(id); act(g, id); yield step(); yield* bot();
    },
    undo() { const p = past.pop(); if (p) { g = p.g; seen = p.seen; played.length = p.n; } },
    canUndo: () => past.length > 0,
    report: () => JSON.stringify({ spot, decks, seed: s ? undefined : seed, moves: played }),
  };
}
