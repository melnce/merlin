/** Practice decks. ST1 to ST6 are the starter decks with the card counts from the Digimon fan wiki (Bandai only publishes the total of 54).
 *  ST7 and ST8 are our own builds from those smaller sets. */
import type { Deck } from './core.ts'

/** '4:02-08' = four each of cards 02 to 08 of the set; '4:ST1-07' = a card from another set. */
function build(name: string, set: string, ...parts: string[]): Deck {
  const cards: Record<string, number> = {}
  for (const part of parts) {
    const [n, list] = part.split(':')
    for (const x of list.split(',')) {
      const range = /^(\d\d)-(\d\d)$/.exec(x)
      if (range) for (let i = +range[1]; i <= +range[2]; i++) cards[`${set}-${String(i).padStart(2, '0')}`] = +n
      else cards[x.includes('-') ? x : `${set}-${x}`] = +n
    }
  }
  return { name, cards }
}
export const DECKS: Record<string, Deck> = {
  ST1: build('Gaia Red', 'ST1', '4:01-06,08,09,12-14', '2:07,10,11,15,16'),
  ST2: build('Cocytus Blue', 'ST2', '4:01-05,07-09,12-14', '2:06,10,11,15,16'),
  ST3: build("Heaven's Yellow", 'ST3', '4:01-04,06-09,12,13,15', '2:05,10,11,14,16'),
  ST4: build('Giga Green', 'ST4', '4:01-07,09,10,14,15', '2:08,11-13,16'),
  ST5: build('Machine Black', 'ST5', '4:01-07,09,10,14,15', '2:08,11-13,16'),
  ST6: build('Venomous Violet', 'ST6', '4:01-07,09,10,14,15', '2:08,11-13,16'),
  ST7: build('Gallantmon', 'ST7', '4:01-09', '2:10', '4:11-12', '4:ST1-07,ST1-12'),
  ST8: build('UlforceVeedramon', 'ST8', '4:01-08', '2:09', '4:10', '2:11', '4:12', '4:ST2-13,ST2-06', '2:ST2-12'),
  // Tournament decks from July and August 2026, as listed on digitalgateopen.com. Toho Braves is adjusted to the September 2026 restrictions.
  BEELSTAR: { name: 'BeelStarmon', cards: { 'BT25-005': 4, 'BT25-078': 4, 'EX7-051': 4, 'EX7-008': 2, 'BT21-071': 4, 'BT25-082': 4, 'BT25-083': 4, 'BT21-074': 1, 'BT25-058': 1, 'EX7-073': 2, 'BT25-085': 4, 'BT26-078': 1, 'BT24-088': 4, 'BT25-092': 4, 'EX7-070': 2, 'BT24-091': 2, 'EX7-071': 3, 'P-180': 4 } },
  BRAVES: { name: 'Toho Braves', cards: { 'EX12-004': 4, 'EX12-020': 4, 'EX12-061': 3, 'EX12-009': 4, 'EX12-026': 4, 'EX12-062': 4, 'EX12-011': 2, 'EX12-031': 2, 'EX12-063': 3, 'EX12-046': 4, 'EX12-036': 2, 'EX12-065': 3, 'EX12-047': 3, 'EX12-076': 4, 'EX1-066': 1, 'EX12-074': 3, 'EX12-070': 4 } },
  JUPITER: { name: 'Jupitermon', cards: { 'BT24-003': 4, 'BT25-022': 3, 'BT24-031': 4, 'BT25-030': 4, 'BT24-034': 4, 'BT25-033': 4, 'P-194': 1, 'BT25-025': 3, 'P-213': 2, 'BT24-014': 2, 'BT25-028': 3, 'BT24-101': 4, 'EX4-074': 1, 'BT25-092': 1, 'BT24-083': 4, 'BT24-102': 2, 'BT24-084': 4, 'BT24-090': 1, 'BT24-100': 2, 'BT4-104': 1 } },
}
