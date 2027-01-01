// Loads card pictures and cuts the artwork out of each card. Cards without a picture get a plain face with a pixel sprite.
import { CARDS } from './cards.js';
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=';
const FULL = {}, ART = {}, done = {};
export const full = no => FULL[no] || BLANK;
export const artOf = no => ART[no] || BLANK;
const url = (type, data) => URL.createObjectURL(new Blob([data], { type }));
// Text covers the lower part of Tamers, Options and the newer full-art cards.
const artHeight = no => !no.startsWith('ST') ? 205 : ['Tamer', 'Option'].includes(CARDS[no].kinds[0]) ? 250 : 366;

const TONE = { red: ['#f0634a', '#8e1626'], blue: ['#3f9df5', '#0f3f94'], yellow: ['#f7c22e', '#a35c00'], green: ['#35b56a', '#075038'], black: ['#7a8396', '#232835'], purple: ['#a06be8', '#3d177a'], white: ['#c3cddd', '#5f6d86'] };
const HERO = ['000111000', '001111100', '001101100', '001111100', '000111000', '011111110', '110111011', '000101000', '001101100'];
const BOLT = ['000011100', '000111000', '001110000', '011111110', '000011100', '000111000', '001110000', '011000000', '010000000'];
function sprite(no, c) {
  if (c.kinds[0] === 'Tamer') return HERO;
  if (c.kinds[0] === 'Option') return BOLT;
  let h = 7; for (const x of no + c.name) h = (h * 31 + x.charCodeAt(0)) >>> 0;
  const rnd = () => ((h = (h * 1103515245 + 12345) >>> 0) >>> 16) / 65536, n = 9;
  return Array.from({ length: n }, (_, y) => { const half = Array.from({ length: 5 }, (_, x) => y === 3 && x === 3 ? '2' : rnd() < .32 + x * .11 + (y > 1 && y < 7 ? .14 : 0) ? '1' : '0'); return half.join('') + half.slice(0, 4).reverse().join(''); });
}
function plain(no) {
  const c = CARDS[no], [a, b] = TONE[c.colors[0].toLowerCase()], b2 = TONE[(c.colors[1] || c.colors[0]).toLowerCase()][1], esc = s => String(s).replace(/[&<>"]/g, x => `&#${x.charCodeAt(0)};`);
  const px = (x0, y0, s) => sprite(no, c).map((r, y) => [...r].map((v, x) => v === '0' ? '' : `<rect x="${x0 + x * s}" y="${y0 + y * s}" width="${s + .5}" height="${s + .5}" fill="${v === '2' ? '#14171f' : '#fff'}"/>`).join('')).join('');
  const bg = `<linearGradient id="g" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b2}"/></linearGradient>`;
  ART[no] = url('image/svg+xml', `<svg xmlns="http://www.w3.org/2000/svg" width="310" height="366" viewBox="0 0 310 366" shape-rendering="crispEdges">${bg}<path fill="url(#g)" d="M0 0h310v366H0z"/>${px(65, 50, 20)}</svg>`);
  const size = Math.min(44, 620 / c.name.length);
  FULL[no] = url('image/svg+xml', `<svg xmlns="http://www.w3.org/2000/svg" width="430" height="600" viewBox="0 0 430 600" font-family="Arial Narrow,Arial,sans-serif" font-weight="700">${bg}<rect width="430" height="600" rx="20" fill="#fff"/><rect x="16" y="16" width="398" height="568" rx="8" fill="url(#g)"/><g shape-rendering="crispEdges">${px(89, 120, 28)}</g>` +
    (c.playCost !== undefined ? `<circle cx="62" cy="62" r="36" fill="#14294f" stroke="#fff" stroke-width="5"/><text x="62" y="78" font-size="44" fill="#fff" text-anchor="middle">${c.playCost}</text>` : '') + (c.dp ? `<text x="398" y="74" font-size="52" fill="#fff" text-anchor="end">${c.dp}</text>` : '') +
    `<rect x="16" y="440" width="398" height="70" fill="${b}"/>${c.level ? `<rect x="16" y="440" width="74" height="70" fill="#14171f"/><text x="53" y="488" font-size="34" fill="#fff" text-anchor="middle">Lv${c.level}</text>` : ''}<text x="${c.level ? 252 : 215}" y="${476 + size * .33}" font-size="${size * (c.level ? .85 : 1)}" fill="#fff" text-anchor="middle">${esc(c.name)}</text><text x="215" y="556" font-size="28" fill="#fff" text-anchor="middle">${no}</text></svg>`);
}
export async function loadPacks(packs, cards, onPart) {
  let n = 0;
  await Promise.all(packs.map(s => (done[s] ||= (async () => {
    const res = await fetch(`pics/${s}.json`); if (!res.ok) throw new Error(`${s}: ${res.status}`);
    await Promise.all(Object.entries(await res.json()).map(async ([no, b64]) => {
      if (ART[no]) return;
      const src = url('image/webp', Uint8Array.from(atob(b64), c => c.charCodeAt(0)));
      const img = new Image(); img.src = src; await img.decode();
      const c = document.createElement('canvas'), h = artHeight(no); c.width = 310; c.height = h;
      c.getContext('2d').drawImage(img, 78, 66, 310, h, 0, 0, 310, h);
      ART[no] = URL.createObjectURL(await new Promise(r => c.toBlob(r, 'image/webp', .85))); FULL[no] = src;
    }));
  })().catch(e => { delete done[s]; console.warn('pictures', e); })).then(() => onPart(++n / packs.length))));
  cards.forEach(no => { if (!ART[no]) plain(no); });
}
