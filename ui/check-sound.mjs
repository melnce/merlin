#!/usr/bin/env node
// Renders every synthesised sound in headless Chromium and fails if one is empty, clipped, NaN or too long.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const dir = dirname(fileURLToPath(import.meta.url));
const chrome = process.env.CHROME || ['google-chrome-stable', 'google-chrome', 'chromium', 'chromium-browser']
  .map(c => { try { return require('child_process').execFileSync('which', [c], { encoding: 'utf8' }).trim(); } catch { return null; } })
  .find(Boolean);
if (!chrome) { console.error('no Chromium'); process.exit(1); }

let puppeteer;
try { puppeteer = (await import('puppeteer-core')).default; }
catch {
  console.error('need puppeteer-core: npm install --no-save puppeteer-core');
  process.exit(1);
}

const pageHtml = `<!doctype html><meta charset=utf-8><script type=module>
import { setup, make, SOUNDS } from './sound.js';
const OPTS = { draw: { i: 0, pan: 0 }, memory: { from: 0, to: 4 } };
const SR = 48000, SECS = 3;
window.run = async () => {
  const out = [];
  for (const name of Object.keys(SOUNDS)) {
    const ac = new OfflineAudioContext(2, SR * SECS, SR);
    setup(ac);
    make(name, 0, OPTS[name] || {});
    const buf = await ac.startRendering();
    let peak = 0, last = 0, nan = false;
    for (let c = 0; c < buf.numberOfChannels; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < d.length; i++) {
        const x = d[i];
        if (Number.isNaN(x)) nan = true;
        const a = Math.abs(x);
        if (a > peak) peak = a;
        if (a >= 0.001) last = i;
      }
    }
    const dur = last / SR;
    const fail = nan ? 'NaN' : peak < 0.03 ? 'silent' : peak >= 1 ? 'clip' : dur > 2.5 ? 'long' : null;
    out.push({ name, peak: +peak.toFixed(4), dur: +dur.toFixed(3), fail });
  }
  return out;
};
</script>`;

const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css' };
const server = createServer(async (req, res) => {
  const path = decodeURIComponent((req.url || '/').split('?')[0]);
  if (path === '/' || path === '/check.html') {
    res.writeHead(200, { 'content-type': 'text/html' }); return res.end(pageHtml);
  }
  try {
    const body = await readFile(join(dir, path.replace(/^\//, '')));
    res.writeHead(200, { 'content-type': mime[extname(path)] || 'application/octet-stream' });
    res.end(body);
  } catch { res.writeHead(404); res.end('missing'); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const { port } = server.address();

const browser = await puppeteer.launch({
  executablePath: chrome,
  headless: true,
  args: ['--no-sandbox', '--disable-gpu'],
});
const page = await browser.newPage();
page.on('pageerror', e => console.error('page', e.message));
await page.goto(`http://127.0.0.1:${port}/check.html`, { waitUntil: 'networkidle0' });
const rows = await page.evaluate(() => window.run());
await browser.close();
server.close();

let bad = 0;
for (const r of rows) {
  const mark = r.fail ? 'FAIL' : 'ok';
  if (r.fail) bad++;
  console.log(`${mark.padEnd(4)} ${r.name.padEnd(10)} peak=${r.peak} dur=${r.dur}${r.fail ? '  [' + r.fail + ']' : ''}`);
}
console.log(bad ? `${bad} sound(s) failed` : `all ${rows.length} sounds ok`);
process.exit(bad ? 1 : 0);
