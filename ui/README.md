# Play table

Plain browser modules, no build step. `table.js` draws the view from `PROTOCOL.md`, `match.js` runs one game against the bot, `pics.js` loads card pictures.

Three things are made locally and never committed:

- `engine.js`: copy of `dist/engine.js` after `npm run build`
- `cards.js` and `pics/`: card text and pictures, made by `python3 build-cards.py <cards.json> <decks.json> <picture folder>[,<picture folder>] ST1 ST2 ...`. `decks.json` maps each tournament deck to its card numbers, such as `{"BRAVES": ["EX12-004"]}`. A card without a picture gets a plain drawn face

`world.js` paints the two lands with WebGL. `node ui/build-site.mjs` builds the whole site into `site/`, which is what Vercel runs (`vercel.json`): it fetches card texts and pictures at build time, so they never enter git.

Serve this folder with any static server. In the browser console, `report()` gives the seed, decks and moves of the current game.

Fonts: Saira, Saira Condensed and Pixelify Sans, all under the SIL Open Font License.
