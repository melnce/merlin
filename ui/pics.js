// Loads the card pictures of a set and cuts the artwork out of each card.
const BLANK = 'data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAA=';
const FULL = {}, ART = {}, done = {};
export const full = no => FULL[no] || BLANK;
export const artOf = no => ART[no] || BLANK;
export async function loadSets(sets, kind, onPart) {
  let n = 0;
  await Promise.all(sets.map(s => (done[s] ||= (async () => {
    const pack = await (await fetch(`pics/${s}.json`)).json();
    await Promise.all(Object.entries(pack).map(async ([no, b64]) => {
      const blob = new Blob([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], { type: 'image/webp' });
      FULL[no] = URL.createObjectURL(blob);
      const img = new Image(); img.src = FULL[no]; await img.decode();
      const c = document.createElement('canvas'); c.width = 310; c.height = kind(no) ? 250 : 366;   // text boxes cover the lower part of Tamers and Options
      c.getContext('2d').drawImage(img, 78, 66, 310, c.height, 0, 0, 310, c.height);
      ART[no] = URL.createObjectURL(await new Promise(r => c.toBlob(r, 'image/webp', .85)));
    }));
  })().catch(e => { delete done[s]; throw e; })).then(() => onPart(++n / sets.length))));
}
