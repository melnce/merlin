# Play table

Plain browser modules, no build step. `table.js` draws the view from `PROTOCOL.md`, `match.js` runs one game against the bot, `pics.js` loads card pictures.

Three things are made locally and never committed:

- `engine.js`: copy of `dist/engine.js` after `npm run build`
- `cards.js` and `pics/`: card text and pictures, made by `python3 build-cards.py <cards.json> <digidata folder> ST1 ST2 ...`

Serve this folder with any static server. In the browser console, `report()` gives the seed, decks and moves of the current game.

Fonts: Saira, Saira Condensed and Pixelify Sans, all under the SIL Open Font License.
