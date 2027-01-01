# merlin

A rules engine for a two-player card game, with a simple bot. TypeScript, no runtime dependencies, runs in Node 22+ and in the browser.

- `src/core.ts` game state, turns, attacks, triggers, legal moves
- `src/compile.ts`, `src/filters.ts` turn card data into effects. Anything they don't understand makes a card unplayable instead of wrong.
- `src/bot.ts` random, rule-of-thumb and search bots (no training), `src/plans.ts` hand-written game plans for the five tournament decks
- `src/view.ts`, `PROTOCOL.md` what a user interface sees
- `ui/` a play table for the browser. It needs the built `dist/engine.js` and card data that are not in this repo.
- `tools/fuzz.ts` random games with checks, `tools/fuzz_cards.ts` the same with random cards, `tools/arena.ts` bot against bot, `tools/coverage.ts` which cards work

```
npm install
npm test
npm run fuzz -- 500
npm run arena -- search greedy 50
npm run build        # needs bun
```

Card names and numbers are listed as facts. There is no card text and there are no card pictures here. This is a fan project, not connected to Bandai. Effect data comes from Aegis, see `NOTICE`.
