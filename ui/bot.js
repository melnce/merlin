// The bot's worker. It follows the game by replaying the same moves, then picks the next one.
import { act, botMove } from './engine.js';
import { open } from './match.js';
let g, key, done = [];
onmessage = ({ data: { job, start, played } }) => {
  let move = null;
  try {
    const k = JSON.stringify(start);
    if (k !== key || done.some((m, i) => m !== played[i])) { g = open(start); key = k; done = []; }
    for (const m of played.slice(done.length)) { act(g, m); done.push(m); }
    move = botMove(g, 'search');
  } catch (e) { key = null; console.warn('bot', e); }
  postMessage({ job, move });
};
