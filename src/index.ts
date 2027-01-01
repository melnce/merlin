import './compile.ts'
import type { Game } from './types.ts'
import { chooseMove } from './bot.ts'
import type { BotOptions, Level } from './bot.ts'
import { moveId } from './view.ts'

export { createGame, createPosition, clone, CARD_LIST } from './core.ts'
export { CARDS, act, eventsSince, view } from './view.ts'
export { DECKS } from './decks.ts'
export { whyNot } from './compile.ts'
export { chooseMove } from './bot.ts'
/** A move id for the player to act. */
export const botMove = (g: Game, level: Level = 'search', o?: BotOptions): string => moveId(chooseMove(g, level, { ms: 1500, ...o }))
