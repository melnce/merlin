#!/usr/bin/env node
// Checks the breeding-step UI (banner, dimming, hint, Skip phase, leave, undo).
// Serves a patched copy of site/ (SPOTS only; never committed). Exits 1 on failure.
// usage: node ui/check-breeding.mjs [path-to-site]
// Optional: TABLE_JS=/path/to/table.js to run against another table implementation.
import { createServer } from 'node:http';
import { cp, mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, extname, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const srcSite = resolve(process.argv[2] || join(root, 'site'));
const tableOverride = process.env.TABLE_JS ? resolve(process.env.TABLE_JS) : null;
if (!existsSync(join(srcSite, 'index.html'))) {
  console.error('No site/ found. Build with: PATH="$PWD/node_modules/.bin:$PATH" node ui/build-site.mjs');
  process.exit(1);
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png' };

const dir = await mkdtemp(join(tmpdir(), 'breed-check-'));
await cp(srcSite, dir, { recursive: true });
if (tableOverride) await cp(tableOverride, join(dir, 'table.js'));

let match = await readFile(join(dir, 'match.js'), 'utf8');
const spots = `export const SPOTS = {
  mid: { name: 'Breeding check', memory: 10, turn: 7, players: [
    { hand: ['ST1-11', 'ST1-09', 'ST1-05', 'ST1-13', 'ST1-16', 'ST1-03'], sec: ['ST1-12', 'ST1-02', 'ST1-02'], trash: ['ST1-02', 'ST1-05', 'ST1-13'], eggs: ['ST1-01', 'ST1-01'], deck: redDeck, raise: ['ST1-01', 'ST1-03', 'ST1-07'], area: [['ST1-01', 'ST1-03', 'ST1-07', 'ST1-09'], ['ST1-02'], ['ST1-12']] },
    { hand: ['ST2-11', 'ST2-02'], sec: ['ST2-05', 'ST2-13', 'ST2-06', 'ST2-02'], trash: ['ST2-03'], eggs: ['ST2-01'], deck: blueDeck, raise: ['ST2-01'], area: [['ST2-07'], ['ST2-12']] }] },
  hatch: { name: 'Hatch check', memory: 10, turn: 7, players: [
    { hand: ['ST1-11', 'ST1-09', 'ST1-05', 'ST1-13', 'ST1-16', 'ST1-03'], sec: ['ST1-12', 'ST1-02', 'ST1-15'], trash: ['ST1-02'], eggs: ['ST1-01', 'ST1-01'], deck: redDeck, area: [['ST1-01', 'ST1-03', 'ST1-07', 'ST1-09'], ['ST1-02'], ['ST1-12']] },
    { hand: ['ST2-11', 'ST2-02'], sec: ['ST2-05', 'ST2-13', 'ST2-06', 'ST2-02'], trash: [], eggs: ['ST2-01'], deck: blueDeck, raise: ['ST2-01'], area: [['ST2-07'], ['ST2-12']] }] },
  skipOnly: { name: 'Skip-only check', memory: 10, turn: 7, players: [
    { hand: ['ST1-11', 'ST1-09', 'ST1-05', 'ST1-13', 'ST1-16', 'ST1-03'], sec: ['ST1-12', 'ST1-02', 'ST1-15'], trash: ['ST1-02'], eggs: ['ST1-01', 'ST1-01'], deck: redDeck, raise: ['ST1-01'], area: [['ST1-01', 'ST1-03', 'ST1-07', 'ST1-09'], ['ST1-02'], ['ST1-12']] },
    { hand: ['ST2-11', 'ST2-02'], sec: ['ST2-05', 'ST2-13', 'ST2-06', 'ST2-02'], trash: [], eggs: ['ST2-01'], deck: blueDeck, raise: ['ST2-01'], area: [['ST2-07'], ['ST2-12']] }] },
};`;
if (!/export const SPOTS = \{[\s\S]*?\n\};/.test(match)) throw new Error('SPOTS block not found in match.js');
match = match.replace(/export const SPOTS = \{[\s\S]*?\n\};/, spots);
await writeFile(join(dir, 'match.js'), match);

const server = createServer((req, res) => {
  const path = join(dir, decodeURIComponent(new URL(req.url, 'http://x').pathname.replace(/^\//, '') || 'index.html'));
  if (!path.startsWith(dir) || !existsSync(path) || statSync(path).isDirectory()) { res.writeHead(404); return res.end('no'); }
  res.writeHead(200, { 'Content-Type': MIME[extname(path)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
  createReadStream(path).pipe(res);
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const base = `http://127.0.0.1:${port}/`;

const fails = [];
const ok = (name, cond, detail = '') => { if (cond) console.log('  ok  ' + name); else { console.log('  FAIL ' + name + (detail ? ' — ' + detail : '')); fails.push(name); } };

async function hurry(page) {
  for (let i = 0; i < 60; i++) {
    await page.locator('#board').click({ position: { x: 20, y: 20 }, force: true }).catch(() => {});
    const done = await page.evaluate(() => {
      if (!document.getElementById('home')?.hidden) return false;
      if (document.getElementById('turnBar')) return false;
      if (document.getElementById('stage')?.classList.contains('on')) return false;
      const breed = document.getElementById('board')?.classList.contains('breeding-step');
      const acts = document.querySelectorAll('#acts button').length;
      return !!(breed || acts);
    });
    if (done) return;
    await page.waitForTimeout(100);
  }
}

// Answer an open #ask prompt so a bot attack / effect cannot stall the wait.
// Prefer yellow targets, then Confirm / No effect / Cancel; never "View field".
async function answerAsk(page) {
  const open = await page.evaluate(() => {
    const box = document.getElementById('ask');
    return !!(box && !box.hidden && getComputedStyle(box).display !== 'none');
  });
  if (!open) return false;
  const clickedTarget = await page.evaluate(() => {
    const t = document.querySelector('#board .target, #board .perm.target, #board .lcd.target, #board .area.target, #board .wall.target');
    if (!t) return false;
    t.click();
    return true;
  });
  if (clickedTarget) return true;
  const btn = page.locator('#ask:not([hidden]) .mv').filter({ hasNotText: /^View field$/i });
  const prefer = btn.filter({ hasText: /^(Confirm|No effect|Cancel)$/i }).first();
  if (await prefer.isVisible().catch(() => false)) {
    await prefer.click({ force: true });
    return true;
  }
  const any = btn.first();
  if (await any.isVisible().catch(() => false)) {
    await any.click({ force: true });
    return true;
  }
  return false;
}

async function dismissBanner(page) {
  for (let i = 0; i < 25; i++) {
    if (!(await page.locator('#turnBar').count())) return;
    await page.locator('#board').click({ position: { x: 30, y: 30 }, force: true });
    await page.waitForTimeout(80);
  }
}

async function waitDimmed(page) {
  await page.waitForFunction(() => {
    if (!document.getElementById('board')?.classList.contains('breeding-step')) return false;
    const f = getComputedStyle(document.getElementById('hand')).filter;
    const m = f && f.match(/brightness\(([^)]+)\)/);
    return m && parseFloat(m[1]) <= 0.45;
  }, null, { timeout: 3000 });
}

async function expectBreeding(page) {
  await page.waitForFunction(() => document.getElementById('board')?.classList.contains('breeding-step') || [...document.querySelectorAll('#acts button')].some(b => /Skip/i.test(b.textContent || '')), null, { timeout: 15000 });
  await waitDimmed(page).catch(() => {});
}

async function startSpot(page, spot) {
  await page.goto(base, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => !document.getElementById('home')?.hidden && document.querySelector('#home .spots button'));
  await page.evaluate(() => { try { localStorage.setItem('digi.speed', '2'); } catch { /* */ } });
  await page.getByRole('button', { name: new RegExp('Practise:.*' + spot, 'i') }).click();
  await page.waitForFunction(() => document.getElementById('home')?.hidden, null, { timeout: 120000 });
  await hurry(page);
  await page.getByRole('button', { name: 'Pass turn' }).click({ timeout: 30000 });
  for (let i = 0; i < 100; i++) {
    await hurry(page);
    const state = await page.evaluate(() => ({
      breed: document.getElementById('board')?.classList.contains('breeding-step'),
      skip: [...document.querySelectorAll('#acts button')].some(b => /^(Skip phase|Skip)$/i.test((b.textContent || '').trim())),
      pass: [...document.querySelectorAll('#acts button')].some(b => /Pass turn/i.test(b.textContent || '')),
      status: document.getElementById('status')?.textContent || '',
      bar: document.getElementById('turnBar')?.textContent || '',
    }));
    if (state.breed || state.skip) return 'breeding';
    if (state.pass && /Your turn/i.test(state.status) && !/Bot/i.test(state.bar)) return 'main';
    await page.waitForTimeout(120);
  }
  throw new Error('timed out waiting after pass for ' + spot);
}

async function dimInfo(page) {
  return page.evaluate(() => {
    const cs = sel => {
      const el = document.querySelector(sel);
      return el ? (getComputedStyle(el).filter || 'none') : null;
    };
    const level = f => { const m = f && String(f).match(/brightness\(([^)]+)\)/); return m ? parseFloat(m[1]) : 1; };
    const bright = f => level(f) >= 0.95;
    const dim = f => level(f) <= 0.55;
    return {
      on: document.getElementById('board').classList.contains('breeding-step'),
      hint: document.getElementById('breedHint')?.textContent || '',
      status: document.getElementById('status')?.textContent || '',
      actLabel: document.querySelector('#acts button')?.textContent || '',
      actQuiet: document.querySelector('#acts button')?.classList.contains('quiet') || false,
      bar: document.getElementById('turnBar')?.textContent || '',
      dv: cs('#half0 .dv'),
      isBright: { dv: bright(cs('#half0 .dv')), acts: bright(cs('#acts')) },
      isDim: { half1: dim(cs('#half1')), hand: dim(cs('#hand')), track: dim(cs('#track')), area: dim(cs('#half0 .area')), world: dim(cs('#world')) },
    };
  });
}

async function runAt(size) {
  console.log(`\n== ${size.w} x ${size.h} ==`);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const page = await browser.newPage({ viewport: { width: size.w, height: size.h } });
  page.on('pageerror', e => fails.push(`pageerror(${size.w}): ${e.message}`));

  console.log('1. Breeding step (level 4)');
  await startSpot(page, 'Breeding check');
  await dismissBanner(page);
  await expectBreeding(page);
  {
    const d = await dimInfo(page);
    ok('dimming on', d.on && d.isDim.half1 && d.isDim.hand && d.isDim.track && d.isDim.area && d.isDim.world, JSON.stringify({ on: d.on, ...d.isDim }));
    ok('digivice lit', d.on && d.isBright.dv, d.dv);
    ok('acts lit / Skip phase', d.actLabel === 'Skip phase' && !d.actQuiet, d.actLabel);
    ok('hint names Digimon', /Move .+ to the battle area, or skip and keep raising it here\./.test(d.hint), d.hint);
    ok('status says Breeding phase', /Breeding phase/.test(d.status) && !/use the Digivice/.test(d.status), d.status);
    if (!d.on) {
      console.log('  (breeding-step UI missing — skipping the rest of this viewport)');
      await browser.close();
      return;
    }
  }

  console.log('2. Skip phase');
  await page.getByRole('button', { name: /^Skip phase$|^Skip$/ }).click();
  await page.waitForFunction(() => !document.getElementById('board')?.classList.contains('breeding-step'), null, { timeout: 10000 }).catch(() => {});
  {
    const after = await dimInfo(page);
    ok('light back', !after.on && !after.isDim.hand, JSON.stringify(after.isDim));
    let sawMain = /Main phase/.test(after.bar);
    for (let i = 0; i < 20 && !sawMain; i++) {
      await page.waitForTimeout(40);
      sawMain = /Main phase/.test(await page.locator('#turnBar').textContent().catch(() => '') || '');
    }
    ok('Main phase banner', sawMain);
    await page.waitForFunction(() => [...document.querySelectorAll('#acts button')].some(b => b.textContent === 'Pass turn'), null, { timeout: 10000 });
    ok('Pass turn button', true);
    await page.locator('#hand .hc').first().click({ force: true });
    const selected = await page.evaluate(() => !!document.querySelector('#hand .hc.sel, #side.open, #detail h2'));
    ok('tap card under/after Main phase banner', selected);
    await page.evaluate(() => { document.getElementById('turnBar')?.remove(); });
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    const started = await page.evaluate(() => {
      const card = [...document.querySelectorAll('#hand .hc')].find(e => /MetalGreymon/.test(e.getAttribute('aria-label') || ''));
      if (!card) return 'missing';
      card.click();
      const lcd = document.querySelector('#half0 .dv .lcd.target');
      if (!lcd) return 'no-target:' + (document.querySelector('#hand .hc.sel')?.getAttribute('aria-label') || '');
      lcd.click();
      return 'ok';
    });
    if (started === 'ok') {
      await page.waitForTimeout(200);
      const confirm = page.locator('#ask:not([hidden]) .mv').filter({ hasText: /^Confirm$/ }).first();
      if (await confirm.isVisible().catch(() => false)) await confirm.click({ force: true });
      await hurry(page);
      const name = await page.locator('#half0 .dvl span').first().textContent();
      ok('digivolve in breeding to level 5', /MetalGreymon/i.test(name || ''), name);
    } else ok('digivolve in breeding to level 5', false, started);
  }

  console.log('3. Move out');
  for (const how of ['button', 'swipe']) {
    await startSpot(page, 'Breeding check');
    await dismissBanner(page);
    await expectBreeding(page);
    const beforeCount = await page.locator('#half0 .area .perm').count();
    if (how === 'button') await page.getByRole('button', { name: 'Move out' }).click();
    else {
      const lcd = page.locator('#half0 .dv .lcd');
      const area = page.locator('#half0 .area');
      const a = await lcd.boundingBox(), b = await area.boundingBox();
      if (!a || !b) ok('move out by swipe', false, 'missing boxes');
      else {
        await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
        await page.mouse.down();
        await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 10 });
        const aimed = await page.evaluate(() => !!document.querySelector('#half0 .area.aimed, #half0 .area.target'));
        await page.mouse.up();
        ok('battle area lights as swipe target', aimed);
      }
    }
    await hurry(page);
    await page.waitForFunction(() => !document.getElementById('board')?.classList.contains('breeding-step'), null, { timeout: 15000 }).catch(() => {});
    const afterCount = await page.locator('#half0 .area .perm').count();
    const inBreed = await page.locator('#half0 .dv .lcd img').count();
    ok(`move out by ${how}`, afterCount === beforeCount + 1 && inBreed === 0, `area ${beforeCount}->${afterCount}, breed imgs ${inBreed}`);
    const pass = await page.locator('#acts button').first().textContent();
    ok(`after move out (${how}): Pass turn + undimmed`, /Pass turn/.test(pass || '') && !(await page.evaluate(() => document.getElementById('board').classList.contains('breeding-step'))));
  }

  console.log('4. Hatch');
  for (const how of ['button', 'egg']) {
    await startSpot(page, 'Hatch check');
    await dismissBanner(page);
    await expectBreeding(page);
    const d = await dimInfo(page);
    ok(`hatch hint (${how})`, d.hint === 'Hatch a Digi-Egg, or skip the breeding phase.', d.hint);
    if (how === 'button') await page.getByRole('button', { name: 'Hatch' }).click();
    else await page.locator('#half0 .dv .lcd').click();
    await hurry(page);
    await page.waitForFunction(() => !document.getElementById('board')?.classList.contains('breeding-step'), null, { timeout: 20000 }).catch(() => {});
    ok(`hatch by ${how}`, (await page.locator('#half0 .dv .lcd img').count()) > 0);
  }

  console.log('5. Skip-only');
  {
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => !document.getElementById('home')?.hidden && document.querySelector('#home .spots button'));
    await page.evaluate(() => { try { localStorage.setItem('digi.speed', '2'); } catch { /* */ } });
    await page.getByRole('button', { name: /Skip-only/i }).click();
    await page.waitForFunction(() => document.getElementById('home')?.hidden, null, { timeout: 120000 });
    await hurry(page);
    let sawBreedBanner = false, sawBreedDim = false;
    const watcher = setInterval(async () => {
      try {
        const s = await page.evaluate(() => ({
          bar: document.getElementById('turnBar')?.textContent || '',
          dim: document.getElementById('board')?.classList.contains('breeding-step'),
        }));
        if (/Breeding phase/i.test(s.bar)) sawBreedBanner = true;
        if (s.dim) sawBreedDim = true;
      } catch { /* page navigating */ }
    }, 40);
    await page.getByRole('button', { name: 'Pass turn' }).click({ timeout: 30000 });
    for (let i = 0; i < 80; i++) {
      await hurry(page);
      const st = await dimInfo(page);
      if (/Pass turn/.test(st.actLabel) && /Your turn/.test(st.status) && !st.on) break;
      await page.waitForTimeout(100);
    }
    clearInterval(watcher);
    await page.waitForTimeout(300);
    const end = await dimInfo(page);
    ok('skip-only: no breeding banner', !sawBreedBanner);
    ok('skip-only: no dimming', !sawBreedDim && !end.on);
    ok('skip-only: main phase', /Pass turn/.test(end.actLabel) && /Your turn/.test(end.status), end.status + ' / ' + end.actLabel);
  }

  console.log('6. Undo into breeding');
  {
    await startSpot(page, 'Breeding check');
    await dismissBanner(page);
    await expectBreeding(page);
    await page.getByRole('button', { name: /^Skip phase$|^Skip$/ }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('#acts button')].some(b => b.textContent === 'Pass turn'), null, { timeout: 10000 });
    await page.locator('#undo').click();
    await expectBreeding(page);
    const d = await dimInfo(page);
    const bar = await page.locator('#turnBar').textContent().catch(() => '');
    ok('undo: breeding step dimmed', d.on && d.isDim.hand && d.isDim.world && d.actLabel === 'Skip phase', JSON.stringify({ on: d.on, act: d.actLabel, dim: d.isDim }));
    ok('undo: no breeding banner', !/Breeding phase/i.test(bar || ''));
  }

  // 7. Undo a main-phase move, then the next breeding step still shows its banner.
  console.log('7. Undo in main, next breeding still banners');
  {
    await startSpot(page, 'Breeding check');
    await dismissBanner(page);
    await expectBreeding(page);
    await page.getByRole('button', { name: /^Skip phase$|^Skip$/ }).click();
    await page.waitForFunction(() => [...document.querySelectorAll('#acts button')].some(b => b.textContent === 'Pass turn'), null, { timeout: 10000 });
    await page.evaluate(() => { document.getElementById('turnBar')?.remove(); });
    await page.keyboard.press('Escape');
    const started = await page.evaluate(() => {
      const card = [...document.querySelectorAll('#hand .hc')].find(e => /MetalGreymon/.test(e.getAttribute('aria-label') || ''));
      if (!card) return 'missing';
      card.click();
      const lcd = document.querySelector('#half0 .dv .lcd.target');
      if (!lcd) return 'no-target';
      lcd.click();
      return 'ok';
    });
    ok('main move for undo setup', started === 'ok', started);
    if (started === 'ok') {
      await page.waitForTimeout(200);
      const confirm = page.locator('#ask:not([hidden]) .mv').filter({ hasText: /^Confirm$/ }).first();
      if (await confirm.isVisible().catch(() => false)) await confirm.click({ force: true });
      await hurry(page);
    }
    await page.waitForSelector('#undo:not([disabled])', { timeout: 15000 });
    await page.locator('#undo').click();
    await page.waitForFunction(() => [...document.querySelectorAll('#acts button')].some(b => b.textContent === 'Pass turn')
      && !document.getElementById('board')?.classList.contains('breeding-step'), null, { timeout: 10000 });
    ok('undo landed in main', true);
    // Observe turnBar text so a hurried banner still counts if it flashes briefly.
    await page.evaluate(() => {
      window.__breedBanners = [];
      const board = document.getElementById('board');
      if (!board || board.__breedObs) return;
      const note = () => {
        const t = document.getElementById('turnBar')?.textContent || '';
        if (/Breeding phase/i.test(t)) window.__breedBanners.push(t);
      };
      const obs = new MutationObserver(note);
      obs.observe(board, { childList: true, subtree: true, characterData: true });
      board.__breedObs = obs;
      note();
    });
    await page.getByRole('button', { name: 'Pass turn' }).click({ timeout: 10000 });
    let last = {};
    let reachedBreeding = false;
    let sawBreedBanner = false;
    const deadline = Date.now() + 90000;
    while (Date.now() < deadline) {
      last = await page.evaluate(() => ({
        banners: window.__breedBanners?.length || 0,
        breed: document.getElementById('board')?.classList.contains('breeding-step'),
        skip: [...document.querySelectorAll('#acts button')].some(b => /Skip phase/i.test(b.textContent || '')),
        pass: [...document.querySelectorAll('#acts button')].some(b => /Pass turn/i.test(b.textContent || '')),
        bar: document.getElementById('turnBar')?.textContent || '',
        status: document.getElementById('status')?.textContent || '',
        stage: document.getElementById('stage')?.classList.contains('on'),
        ask: (() => { const a = document.getElementById('ask'); return !!(a && !a.hidden); })(),
        acts: [...document.querySelectorAll('#acts button')].map(b => b.textContent),
      }));
      if (last.banners > 0 || /Breeding phase/i.test(last.bar)) sawBreedBanner = true;
      if (last.breed || last.skip || sawBreedBanner) { reachedBreeding = true; break; }
      if (last.ask) {
        await answerAsk(page);
        await page.waitForTimeout(60);
        continue;
      }
      // Nudge busy waits (bot / Your turn / stage); do not tap away a breeding banner.
      if (!/Breeding phase/i.test(last.bar)) {
        await page.locator('#board').click({ position: { x: 20, y: 20 }, force: true }).catch(() => {});
      }
      await page.waitForTimeout(40);
    }
    // If we only caught the banner flash, wait briefly for the step itself.
    if (sawBreedBanner && !last.breed && !last.skip) {
      for (let i = 0; i < 40 && Date.now() < deadline; i++) {
        last = await page.evaluate(() => ({
          banners: window.__breedBanners?.length || 0,
          breed: document.getElementById('board')?.classList.contains('breeding-step'),
          skip: [...document.querySelectorAll('#acts button')].some(b => /Skip phase/i.test(b.textContent || '')),
          bar: document.getElementById('turnBar')?.textContent || '',
        }));
        if (last.breed || last.skip) break;
        await page.waitForTimeout(50);
      }
      reachedBreeding = !!(last.breed || last.skip || sawBreedBanner);
    }
    ok('reached the next breeding step', reachedBreeding, reachedBreeding ? undefined : JSON.stringify(last));
    ok('its banner was shown', reachedBreeding && sawBreedBanner,
      reachedBreeding ? (sawBreedBanner ? undefined : 'step reached without Breeding phase banner') : 'never reached breeding step');
  }

  await browser.close();
}

try {
  await runAt({ w: 1380, h: 860 });
  await runAt({ w: 390, h: 780 });
} finally {
  server.close();
  await rm(dir, { recursive: true, force: true });
}

if (fails.length) {
  console.error('\n' + fails.length + ' failure(s):\n' + fails.map(f => ' - ' + f).join('\n'));
  process.exit(1);
}
console.log('\nAll breeding checks passed.');
