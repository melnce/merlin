// The table. It draws a View from engine/PROTOCOL.md and sends back a move id; it knows no rules.
import { CARDS } from './cards.js';
import { match, DECKS, SPOTS, COVER } from './match.js';
import { loadPacks, full, artOf } from './pics.js';
import { world } from './world.js';
import { sound, listen, mute } from './sound.js';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
const C = ref => CARDS[ref.no];
const col = ref => `--c:var(--${C(ref).colors[0].toLowerCase()})`;
const pic = ref => `<img src="${artOf(ref.no)}" alt="" draggable="false">`;
const whole = no => `<img class="full" src="${full(no)}" alt="${esc(CARDS[no].name)}">`;
const rules = s => esc(s).replace(/\s*(＜.*?＞)/g, ' <span class="k w">$1</span>').replace(/[＜＞]/g, '').replace(/\[([^\]]+)\]/g, '<span class="k">$1</span>').replace(/\n+/g, '<br>');

let game, v, speed = 1, peekField = false, launch = {}, sel = null, busy = false, skip = false, peek = null, sample, held = false;
let noBreedBanner = false, pendingMainBanner = false, mainBannerTimer = 0;

const store = { get: (k, d) => { try { return localStorage.getItem('digi.' + k) || d; } catch { return d; } }, set: (k, x) => { try { localStorage.setItem('digi.' + k, x); } catch { /* private mode */ } } };

// ---------- which moves belong to what ----------
const DIRECT = ['pick', 'block'];       // one tap is the whole move
const inHand = id => v.players[v.me].hand?.some(r => r.id === id);
const key = m => DIRECT.includes(m.type) ? null : m.card !== undefined && inHand(m.card) ? 'c' + m.card : m.type === 'link' ? 'p' + v.players[v.me].area.find(p => p.top.id === m.card)?.uid : m.perm !== undefined ? 'p' + m.perm : null;
const mine = k => v.moves.filter(m => key(m) === k);
const spot = m => m.target === 'player' ? 'player' : m.target !== undefined ? 'p' + m.target : ['play', 'option', 'moveOut'].includes(m.type) ? 'area' : null;
const hits = (m, k) => spots(m).includes(k);      // a DNA digivolution takes two Digimon, either can be the target
const spots = m => m.type === 'dna' ? [spot(m), 'p' + m.perm] : [spot(m)];
const onBoard = m => !DIRECT.includes(m.type) ? null : m.target !== undefined ? spot(m) : m.perm !== undefined && m.card === undefined ? 'p' + m.perm : null;
const direct = k => busy ? undefined : v.moves.find(m => onBoard(m) === k);
const asking = () => !busy && v.prompt && !['main', 'breeding', 'mulligan'].includes(v.prompt.kind) && v.moves.length > 0;
const selMoves = () => sel && !busy ? mine(sel) : [];
// Interactive breeding step: hatch or move out is available (auto-skip-only turns stay out of this).
const breedingStep = () => !busy && v && v.active === v.me && v.phase === 'breeding' && v.moves.some(m => m.type === 'hatch' || m.type === 'moveOut');
function breedHintText() {
  const b = v.players[v.me].breeding, go = v.moves.find(m => m.type === 'hatch' || m.type === 'moveOut');
  if (go?.type === 'moveOut' && b) return `Move ${C(b.top).name} to the battle area, or skip and keep raising it here.`;
  if (go?.type === 'hatch') return 'Hatch a Digi-Egg, or skip the breeding phase.';
  return '';
}
function clearPhaseBanner() { clearTimeout(mainBannerTimer); $('turnBar')?.remove(); }
function clearBreedingStep() {
  $('board')?.classList.remove('breeding-step');
  const h = $('breedHint'); if (h) { h.hidden = true; h.textContent = ''; }
}
function placeBreedHint() {
  const h = $('breedHint'), board = $('board'), mid = $('mid'), dv = document.querySelector('#half0 .dv'), acts = $('acts');
  if (!h || h.hidden || !board || !mid) return;
  const b = board.getBoundingClientRect(), m = mid.getBoundingClientRect(), d = dv?.getBoundingClientRect(), a = acts?.getBoundingClientRect();
  h.style.width = '';
  h.style.maxWidth = Math.min(420, b.width - 24) + 'px';
  // Prefer just below the memory strip; slide up if that would cover the Digivice.
  let top = m.bottom - b.top + 8;
  const hh = h.offsetHeight || 56;
  if (d && top + hh > d.top - b.top - 6) top = Math.max(8, d.top - b.top - hh - 8);
  h.style.top = top + 'px';
  h.style.bottom = 'auto';
  // Keep clear of the Skip phase button on narrow layouts.
  if (a && b.width <= 640) {
    const room = Math.max(160, a.left - b.left - 16);
    h.style.left = '10px';
    h.style.translate = '0 0';
    h.style.width = Math.min(280, room) + 'px';
  } else {
    h.style.left = '50%';
    h.style.translate = '-50% 0';
  }
}
function applyBreedingStep() {
  $('board').classList.add('breeding-step');
  const h = $('breedHint'); h.hidden = false; h.textContent = breedHintText();
  placeBreedHint();
  requestAnimationFrame(placeBreedHint);
}
async function breedBanner() {
  clearPhaseBanner();
  $('board').insertAdjacentHTML('beforeend', `<div id="turnBar" class="${tint(v.me)}"><span>Breeding phase</span></div>`);
  await wait(750);
  $('turnBar')?.remove();
}
function flashMainBanner() {
  clearPhaseBanner();
  $('board').insertAdjacentHTML('beforeend', `<div id="turnBar" class="${tint(v.me)}"><span>Main phase</span></div>`);
  const bar = $('turnBar');
  mainBannerTimer = setTimeout(() => { if ($('turnBar') === bar) bar.remove(); }, (calm ? 750 * .7 : 750) / speed);
}

// ---------- drawing ----------
const EGG = '<svg viewBox="0 0 14 14" shape-rendering="crispEdges" aria-hidden="true"><path fill="#1d2b1c" d="M5 1h4v1h1v2h1v2h1v4h-1v2h-1v1H4v-1H3v-2H2V6h1V4h1V2h1z"/><path fill="#b9cc8f" d="M5 2h4v2h1v2h1v1H9v1H7V7H5v1H3V6h1V4h1zM3 10h2V9h2v1h2V9h2v1h-1v2H4v-2z"/></svg>';
const state = k => { const can = !busy && mine(k).length, tgt = selMoves().some(m => hits(m, k)) || direct(k) || v.prompt?.chosen.includes(+k.slice(1)) && k[0] === 'p'; return `${can && !sel ? 'can' : ''} ${tgt ? 'target' : ''} ${sel === k ? 'sel' : ''}`; };
const KW = { CannotAttack: "Can't attack", CannotBlock: "Can't block", CannotUnsuspend: "Can't unsuspend", CannotSwitchTarget: 'Target locked' };
const kws = p => p.keywords.length ? `<span class="kws">${p.keywords.slice(0, 2).map(x => `<span>${esc(KW[x] || x)}</span>`).join('')}</span>` : '';
function permHtml(p) {
  const k = 'p' + p.uid, c = C(p.top), more = p.under.length > 3 ? p.under.length - 2 : 0, show = more ? p.under.slice(0, 2) : p.under;
  return `<button class="perm ${p.kind} l${p.level || 0} ${p.suspended ? 'sus' : ''} ${state(k)}" style="${col(p.top)}" data-k="${k}" data-fl="${p.top.id}" aria-label="${esc(c.name)}${p.dp ? ', ' + p.dp + ' DP' : ''}${p.suspended ? ', suspended' : ''}">` +
    `<span class="face">${pic(p.top)}${p.securityAttack > 1 && p.kind === 'digimon' ? `<span class="chk" title="Checks ${p.securityAttack} security cards">${p.securityAttack}</span>` : ''}` +
    kws(p) + (p.dp !== null && p.kind === 'digimon' ? `<span class="dp ${p.dp > p.baseDp ? 'up' : p.dp < p.baseDp ? 'down' : ''}">${p.dp}</span>` : '') + `<span class="bar ${c.name.length > 11 ? 'long' : ''}">${p.level ? `<i>${p.level}</i>` : ''}<span>${esc(c.name)}</span></span></span>` +
    (p.links.length ? `<span class="line lk">${p.links.map(u => `<span style="${col(u)};background-image:url(${artOf(u.no)})"><b>Link</b><em>${esc(C(u).name)}</em></span>`).join('')}</span>` : '') +
    (show.length ? `<span class="line">${show.map(u => `<span style="${col(u)};background-image:url(${artOf(u.no)})"><b>${C(u).level || ''}</b><em>${esc(C(u).name)}</em>${C(u).inheritedEffectText ? '<u title="Has an inherited effect"></u>' : ''}</span>`).join('')}${more ? `<span style="--c:var(--black)"><em>+${more} more</em></span>` : ''}</span>` : '') + '</button>';
}
function digivice(p, opp) {
  const b = p.breeding, k = b && 'p' + b.uid, go = !busy && !opp && v.moves.find(m => m.type === 'hatch' || m.type === 'moveOut');
  return `<div class="dv">${b ? `<button class="lcd ${state(k)}" data-k="${k}" data-fl="${b.top.id}" aria-label="Breeding: ${esc(C(b.top).name)}">${pic(b.top)}</button>` : `<button class="lcd" data-k="${opp ? 'noeggs' : 'eggs'}" aria-label="Breeding area, empty">${p.eggCount ? EGG : ''}</button>`}` +
    `<div class="dvl"><span>${b ? esc(C(b.top).name) : 'Eggs'}</span>${go ? `<button data-m="${esc(go.id)}">${go.type === 'hatch' ? 'Hatch' : 'Move out'}</button>` : `<span title="Digi-Eggs left">${b ? 'Lv' + b.level : p.eggCount}</span>`}</div></div>`;
}
function halfHtml(s) {
  const p = v.players[s], opp = s !== v.me, n = p.security.count, hit = opp && (selMoves().some(m => m.target === 'player') || direct('player')), last = p.trash.at(-1);
  const area = [...p.area.filter(x => x.kind === 'digimon'), ...p.area.filter(x => x.kind !== 'digimon')];
  const wall = `<button class="wall ${hit ? 'target' : ''} ${hit && !n ? 'open' : ''}" data-k="${opp ? 'player' : 'mysec'}" aria-label="${opp ? "Bot's" : 'Your'} security, ${n} cards"><span class="ava"><img src="${artOf(game.faces[s])}" alt=""></span><b>${n}</b><span class="cap">Security</span><span class="plates">${Array.from({ length: Math.max(5, n) }, (_, i) => { const up = p.security.faceUp.find(f => n - 1 - f.index === i); return `<i class="${i < n ? '' : 'gone'} ${up ? 'up' : ''}" ${up ? `title="${esc(C(up.card).name)}"` : ''}></i>`; }).join('')}</span>${opp ? `<span class="mini" title="Cards in the bot's hand">${Array.from({ length: Math.min(p.handCount, 10) }, (_, i, a) => `<i class="back" style="--i:${i};--m:${(Math.min(p.handCount, 10) - 1) / 2}"></i>`).join('')}</span><b title="Cards in the bot's hand">${p.handCount}</b>` : ''}</button>`;
  const field = digivice(p, opp) + `<div class="area ${!opp && selMoves().some(m => spot(m) === 'area') ? 'target' : ''}" ${opp ? '' : 'data-k="area"'}>${area.map(permHtml).join('')}</div>` +
    `<div class="piles"><div><div class="pl back" data-deck><b>${p.deckCount}</b></div><span class="cap">Deck</span></div><div><button class="pl ${last ? '' : 'empty'}" data-trash="${s}" aria-label="Trash, ${p.trash.length} cards">${last ? pic(last) : ''}<b>${p.trash.length}</b></button><span class="cap">Trash</span></div></div>`;
  return opp ? wall + field : field + wall;
}
function handHtml() {
  const h = v.players[v.me].hand || [];
  return h.map((r, i) => {
    const c = C(r), k = 'c' + r.id, can = !busy && mine(k).length, e = c.evoCosts?.[0];
    return `<button class="hc ${sel === k ? 'sel' : can && !sel ? 'can' : ''} ${can || busy || v.active !== v.me || v.phase !== 'main' ? '' : 'no'} ${c.level >= 6 ? 'hi' : ''}" style="--n:${h.length};--i:${i};${col(r)}" data-k="${k}" data-fl="${r.id}" aria-label="${esc(c.name)}">${pic(r)}` +
      (c.playCost !== undefined ? `<span class="cost">${c.playCost}</span>` : '') + (e ? `<span class="evo" title="Digivolve cost">${e.memoryCost}</span>` : '') +
      `<span class="dp">${c.dp || c.kinds[0]}</span><span class="bar ${c.name.length > 11 ? 'long' : ''}">${c.level ? `<i>${c.level}</i>` : ''}<span>${esc(c.name)}</span></span></button>`;
  }).join('');
}
// The gauge fills from 0 towards whoever holds memory. A preview stripes what a move spends and what it hands over.
function gauge(hot) {
  const now = v.memory, cost = selMoves().filter(m => m.cost && m.memoryAfter !== undefined), to = (hot?.cost ? hot : cost.length === 1 ? cost[0] : null)?.memoryAfter;
  const colors = [game.colors[v.me], game.colors[1 - v.me]];
  $('track').innerHTML = Array.from({ length: 21 }, (_, i) => {
    const m = 10 - i, c = [m ? 'c-' + colors[m > 0 ? 0 : 1] : 'z'];
    if (now > 0 ? m > 0 && m < now : m < 0 && m > now) c.push('on');
    if (to !== undefined) { if (m > Math.max(to, 0) && m <= now) c.push('spend'); if (m < 0 && m >= to) c.push('give'); if (m === to) c.push('end'); }
    if (m === now) c.push('now');
    return `<i class="${c.join(' ')}">${Math.abs(m)}</i>`;
  }).join('') + '<svg id="arc" aria-hidden="true"></svg>';
  if (to !== undefined && to !== now) {          // the cost jumps along the gauge before you commit
    const o = $('track').getBoundingClientRect(), x = m => { const r = $('track').children[10 - m].getBoundingClientRect(); return r.x + r.width / 2 - o.x; }, a = x(now), b = x(to), h = Math.min(46, 16 + Math.abs(b - a) * .16);
    $('arc').innerHTML = `<path d="M${a} 0Q${(a + b) / 2} ${-h * 2} ${b - 3} -4" fill="none" stroke="#11141c" stroke-width="9" stroke-linecap="round"/><path class="run" pathLength="1" d="M${a} 0Q${(a + b) / 2} ${-h * 2} ${b - 3} -4" fill="none" stroke="#ffe52e" stroke-width="5" stroke-linecap="round"/><path d="M${b} 5l-9 -13h18z" fill="#ffe52e" stroke="#11141c" stroke-width="2"/>`;
  }
  status(to);
}
const PHASE = { mulligan: 'Opening hand', unsuspend: 'Unsuspend', draw: 'Draw', breeding: 'Breeding phase', main: 'Main phase', end: 'End of turn', over: 'Game over' };
function status(to) {
  const you = v.active === v.me;
  const hint = busy ? '' : to !== undefined ? (to < 0 ? `Ends your turn, bot gets ${-to}` : `Leaves you ${to} memory`) : v.phase === 'mulligan' ? 'You can redraw it once.' : breedingStep() ? '' : asking() ? 'Your choice' : sel && selMoves().length ? 'Choose a yellow target.' : you && v.phase === 'main' ? 'Swipe or tap a yellow card.' : '';
  $('status').innerHTML = `${v.phase === 'mulligan' ? 'Opening hand' : you ? 'Your turn' : "Bot's turn"}<small class="${to < 0 ? 'warn' : ''}">${esc(hint || PHASE[v.phase])}</small>`;
}
function draw(flip = false) {
  const old = {};
  if (flip) document.querySelectorAll('[data-fl]').forEach(e => { old[e.dataset.fl] = e.getBoundingClientRect(); });
  const opp = 1 - v.me;
  $('half1').innerHTML = halfHtml(opp); $('half0').innerHTML = halfHtml(v.me); $('hand').innerHTML = handHtml();
  const B = $('board');
  B.classList.toggle('choosing', !busy && (selMoves().some(spot) || v.moves.some(onBoard)));
  $('half0').classList.toggle('idle', v.active !== v.me); $('half1').classList.toggle('idle', v.active === v.me);
  gauge(); detail(); ask();
  const loose = busy || asking() ? [] : v.moves.filter(m => key(m) === null && m.type !== 'hatch');
  const breed = breedingStep();
  $('acts').innerHTML = loose.map(m => {
    const litSkip = m.type === 'skip' && breed;
    const quiet = !litSkip && ['pass', 'skip', 'mulligan'].includes(m.type);
    const label = { skip: litSkip ? 'Skip phase' : 'Skip', keep: 'Keep', mulligan: 'New hand', pass: 'Pass turn' }[m.type] || m.text;
    return `<button data-m="${esc(m.id)}" class="${quiet ? 'quiet' : ''}">${esc(label)}</button>`;
  }).join('');
  if (breed) applyBreedingStep();
  else if (v.phase !== 'breeding' || v.active !== v.me) clearBreedingStep();
  $('undo').disabled = busy || !game.canUndo?.();
  if (flip && !calm) document.querySelectorAll('[data-fl]').forEach(e => {
    const b = e.getBoundingClientRect(), half = e.closest('#half1') ? 'half1' : 'half0';
    const a = launch[e.dataset.fl] || old[e.dataset.fl] || (e.matches('.hc') ? $(half).querySelector('[data-deck]') : half === 'half1' ? $(half).querySelector('.mini') : null)?.getBoundingClientRect();
    if (!a || Math.hypot(a.x - b.x, a.y - b.y) < 3) return;
    e.animate([{ transform: `translate(${a.x - b.x}px,${a.y - b.y}px) scale(${Math.min(3, Math.max(.4, a.width / b.width))})`, transformOrigin: '0 0', zIndex: 5 }, { transform: 'none', transformOrigin: '0 0', zIndex: 5 }], { duration: (launch[e.dataset.fl] ? 420 : 340) / speed, easing: 'cubic-bezier(.2,.8,.3,1)' });
  });
}

// A choice inside an effect, or a block. Cards to pick are shown here; Digimon are picked on the board.
function ask() {
  const box = $('ask'), on = asking(); box.hidden = !on;
  if (!on) { box.innerHTML = ''; return; }
  const p = v.prompt, src = p.source, known = id => [...v.players.flatMap(x => [...x.trash, ...(x.hand || []), ...[x.breeding, ...x.area].filter(Boolean).flatMap(y => [y.top, ...y.under, ...y.links])]), ...v.resolving, ...v.players.flatMap(x => x.security.faceUp.map(f => f.card))].find(r => r.id === id);
  const cards = v.moves.filter(m => m.card !== undefined && known(m.card)), rest = v.moves.filter(m => !cards.includes(m) && !onBoard(m)), onb = v.moves.some(onBoard);
  const t = src && (spoke?.id === src.id ? spoke.text : C(src).effectText || C(src).inheritedEffectText);
  const nums = p.chosen.map(known).filter(Boolean), off = p.kind === 'choice' || cards.some(m => v.resolving.some(r => r.id === m.card)) ? v.resolving.filter(r => r.id !== src?.id && !p.chosen.includes(r.id) && !cards.some(m => m.card === r.id)) : [];
  box.classList.toggle('away', peekField);
  if (peekField) { box.innerHTML = '<button class="mv" data-peek>Back to the choice</button>'; return; }
  box.innerHTML = `${src ? `<div class="src">${whole(src.no)}</div>` : ''}<div class="q"><h2>${p.kind === 'block' ? 'Block the attack?' : esc(src ? C(src).name : p.text)}</h2><p>${p.kind === 'block' ? 'Tap a yellow Digimon to block with it.' : (src ? esc(p.text) + (/[?.!]$/.test(p.text) ? ' ' : '. ') : '') + (onb ? 'Tap a yellow target.' : '') + (p.max > 1 ? ` ${p.chosen.length} of ${p.max} chosen.` : '')}</p>${t && p.kind !== 'block' ? `<p class="fx">${rules(t)}</p>` : ''}` +
    `${cards.length || nums.length || off.length ? `<div class="opts">${nums.map((r, i) => `<span class="had">${whole(r.no)}<b>${i + 1}</b></span>`).join('')}${cards.map(m => `<button data-m="${esc(m.id)}" aria-label="${esc(m.text)}">${whole(known(m.card).no)}${[C(known(m.card)).name, C(known(m.card)).name + "'s effect"].includes(m.text) ? '' : `<small>${esc(m.text.replace(C(known(m.card)).name + "'s ", '').replace(/^./, x => x.toUpperCase()))}</small>`}</button>`).join('')}${off.map(r => `<span class="off">${whole(r.no)}</span>`).join('')}</div>` : ''}` +
    `<div class="btns">${rest.map(m => `<button class="mv ${['done', 'noBlock'].includes(m.type) ? 'quiet' : ''}" data-m="${esc(m.id)}">${esc(m.type === 'done' ? (p.chosen.length ? 'Confirm' : 'No effect') : m.text)}</button>`).join('')}<button class="mv quiet" data-peek>View field</button></div></div>`;
  if (v.attack) { const a = el('p' + v.attack.attacker), b = v.attack.target === 'player' ? secOf(1 - v.players.findIndex(x => x.area.some(y => y.uid === v.attack.attacker))) : el('p' + v.attack.target); if (a && b) arrow(a, b); }
}

// ---------- side panel ----------
function find(k) {
  for (const p of v.players) for (const x of [p.breeding, ...p.area]) if (x && 'p' + x.uid === k) return x;
  const c = (v.players[v.me].hand || []).find(r => 'c' + r.id === k);
  return c && { top: c, under: [] };
}
function detail(trashOf, list) {
  const box = $('detail'), k = sel || peek, p = k && find(k);
  if (trashOf !== undefined) {
    const t = list ? list.cards : v.players[trashOf].trash;
    box.innerHTML = `<button id="x" aria-label="Close">✕</button><h2>${list ? list.title : trashOf === v.me ? 'Your trash' : "Bot's trash"}</h2><div class="grid">${[...t].reverse().map(r => whole(r.no)).join('')}</div>`;
    $('side').className = 'open'; return;
  }
  // On small screens a tap only lights up the targets; the sheet comes with a hold, or when a move has no place to tap.
  const loose = sel && (!selMoves().length || selMoves().some(m => !spot(m)));
  if (sel) $('side').classList.remove('log');
  $('side').classList.toggle('open', !!sel && (held || loose) || $('side').classList.contains('log'));
  if (!p) { box.innerHTML = ''; return; }
  const c = C(p.top), e = c.evoCosts?.[0], ms = sel && !busy ? mine(sel) : [];
  box.innerHTML = `<button id="x" aria-label="Close">✕</button><div class="top"><div>${whole(p.top.no)}</div><div><h2>${esc(c.name)}</h2><div class="facts">${[c.level && 'Level ' + c.level, ...(c.types || [])].filter(Boolean).join(', ') || c.kinds[0]}<br>${p.dp || c.dp ? `<b>${p.dp || c.dp} DP</b>` : ''}${p.baseDp && p.dp !== p.baseDp ? `<span>${p.baseDp} printed</span><br>` : ''}${p.securityAttack > 1 ? `Checks ${p.securityAttack} security cards<br>` : ''}${c.playCost !== undefined ? `Play cost ${c.playCost}<br>` : ''}${e ? `Digivolve ${e.memoryCost} from ${e.color.toLowerCase()} level ${e.level}` : ''}</div></div></div>` +
    (ms.length ? `<div class="mvs">${ms.map(m => `<button class="mv" data-m="${esc(m.id)}"><span>${esc(m.text)}${m.type === 'option' && ms.some(x => x.type === 'play') ? ' as an Option' : ''}</span><span>${m.cost !== undefined && ['play', 'option', 'digivolve', 'dna', 'link'].includes(m.type) ? 'Cost ' + m.cost : ''}</span></button>`).join('')}</div>` : '') +
    (p.keywords?.length ? `<p>${p.keywords.map(x => `<span class="k w">${esc(KW[x] || x)}</span>`).join(' ')}</p>` : '') + (c.effectText ? `<p>${rules(c.effectText)}</p>` : '') + (c.inheritedEffectText ? `<h3>Inherited effect</h3><p>${rules(c.inheritedEffectText)}</p>` : '') + (c.securityEffectText ? `<p>${rules(c.securityEffectText)}</p>` : '') +
    (c.optionEffect ? `<h3>As an Option</h3><p>${rules(c.optionEffect)}</p>` : '') + (c.linkEffect ? `<h3>When linked</h3><p>${rules(c.linkRequirement || '')} ${c.linkDp ? `+${c.linkDp} DP. ` : ''}${rules(c.linkEffect)}</p>` : '') +
    (p.links?.length ? `<h3>Link cards</h3>${p.links.map(u => `<div class="inh" style="${col(u)}">${pic(u)}<div><b>${esc(C(u).name)}</b>${C(u).linkDp ? `+${C(u).linkDp} DP. ` : ''}${rules(C(u).linkEffect || '')}</div></div>`).join('')}` : '') +
    (p.under.length ? `<h3>Digivolution cards</h3>${p.under.map(u => `<div class="inh" style="${col(u)}">${pic(u)}<div><b>${esc(C(u).name)}</b>${rules(C(u).inheritedEffectText || 'No inherited effect.')}</div></div>`).join('')}` : '');
}

// ---------- playing out a step ----------
const wait = ms => new Promise(r => { const t0 = performance.now(), go = () => skip || performance.now() - t0 >= (calm ? ms * .7 : ms) / speed ? r() : setTimeout(go, 30); go(); });
const el = k => document.querySelector(`[data-k="${k}"]`);
const secOf = s => $(s === v.me ? 'half0' : 'half1').querySelector('.plates');
function arrow(a, b) {
  const o = $('board').getBoundingClientRect(), m = e => { const r = e.getBoundingClientRect(); return [r.x + r.width / 2 - o.x, r.y + Math.min(r.height, 150) / 2 - o.y]; };
  const [x, y] = m(a), [X, Y] = m(b), cx = (x + X) / 2 + (Y - y) * .18, cy = (y + Y) / 2 - (X - x) * .18, t = Math.atan2(Y - cy, X - cx), h = d => `${X - 30 * Math.cos(t + d)} ${Y - 30 * Math.sin(t + d)}`;
  $('arrow').innerHTML = `<path d="M${x} ${y}Q${cx} ${cy} ${X - 18 * Math.cos(t)} ${Y - 18 * Math.sin(t)}" fill="none" stroke="#11141c" stroke-width="15" stroke-linecap="round" opacity=".6"/><path d="M${x} ${y}Q${cx} ${cy} ${X - 18 * Math.cos(t)} ${Y - 18 * Math.sin(t)}" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round"/><path d="M${X} ${Y}L${h(.5)}L${h(-.5)}Z" fill="#fff"/>`;
}
const stage = html => { $('stage').innerHTML = html; $('stage').classList.toggle('on', !!html); };
const fig = (no, dp, lose) => `<figure class="${lose ? 'lose' : ''}">${whole(no)}${dp ? `<figcaption>${dp}</figcaption>` : ''}</figure>`;
const versus = (a, b, x, y, text) => stage(`<div class="pair">${fig(a, x, x <= y)}${fig(b, y, y <= x)}</div><p>${esc(text)}</p>`);
const names = {};
const learn = () => v.players.forEach(p => [p.breeding, ...p.area].forEach(x => { if (x) names[x.uid] = x.top; }));
const nm = u => esc(names[u] ? C(names[u]).name : 'Digimon');

function log(e) {
  const me = e.p === v.me, w = (a, b) => me ? `You ${a}` : `Bot ${b}`, c = e.card && esc(C(e.card).name);
  const who = me ? 'Your' : "Bot's";
  const t = {
    turn: () => `Turn ${e.turn}, ${me ? 'yours' : 'bot'}`, play: () => `${w('play', 'plays')} ${c}${e.breeding ? ' in the breeding area' : ''}${e.cost ? ` for ${e.cost}` : ' for free'}.`, option: () => `${w('use', 'uses')} ${c} for ${e.cost}.`,
    hatch: () => `${w('hatch', 'hatches')} ${c}.`, moveOut: () => `${who} ${nm(e.uid)} moves to the battle area.`, digivolve: () => `${who} ${nm(e.uid)} digivolves into ${c} for ${e.cost}.`,
    dna: () => `${who} ${e.from.map(nm).join(' and ')} DNA digivolve into ${c} for ${e.cost}.`, link: () => `${w('link', 'links')} ${c} to ${nm(e.uid)} for ${e.cost}.`, trashLink: () => `Link card ${c} leaves ${nm(e.uid)}.`, placeUnder: () => `${c} is placed under ${nm(e.uid)}.`, overflow: () => `${c} leaves play: Overflow costs ${me ? 'you' : 'the bot'} memory.`,
    attack: () => `${who} ${nm(e.uid)} attacks ${e.target === 'player' ? 'security' : nm(e.target)}.`, block: () => `${who} ${nm(e.uid)} blocks.`, battle: () => `${nm(e.a)} ${e.dpA} against ${nm(e.b)} ${e.dpB}.`,
    check: () => `${c} is checked from ${me ? 'your' : "the bot's"} security.`, securityBattle: () => `${nm(e.uid)} ${e.dpA} against ${c} ${e.dpB}.`, delete: () => `${who} ${c} is deleted.`,
    effect: () => e.part === 'main' ? '' : `${esc(e.name)}'s effect activates.`, mulligan: () => `${w('draw', 'draws')} a new opening hand.`, leave: () => `${c} leaves the field${e.to === 'hand' ? ' and returns to the hand' : ''}.`, toHand: () => c ? `${c} goes to ${me ? 'your' : "the bot's"} hand.` : '', securityTrash: () => `${c} is trashed from ${me ? 'your' : "the bot's"} security.`, trashTop: () => `${c} is trashed from the top of ${nm(e.uid)}.`, reveal: () => `${w('reveal', 'reveals')} ${e.cards.map(x => esc(C(x).name)).join(', ')}.`, switch: () => '', pass: () => `${w('pass', 'passes')} the turn.`, trashUnder: () => `${c} is trashed from under ${nm(e.uid)}.`, unsuspend: () => v.phase === 'main' && e.p === v.active ? `${nm(e.uid)} unsuspends.` : '',
    buff: () => e.kind === 'dp' ? `${nm(e.uid)} gets ${e.value > 0 ? '+' : ''}${e.value} DP.` : '', win: () => (me ? 'You win the game' : 'The bot wins the game') + (e.reason === 'deckout' ? ', the other deck is empty.' : '.'),
  }[e.e]?.();
  if (!t) return;
  $('log').insertAdjacentHTML('beforeend', `<li class="${e.e === 'turn' ? 't' : me ? '' : 'o'}">${t}</li>`);
  $('logBox').scrollTop = 1e6;
}
const tint = s => 'c-' + game.colors[s];
function burst(box, colour, n = 34) {                // breaks something into data squares
  if (calm || !box) return;
  const o = $('board').getBoundingClientRect(), r = box.getBoundingClientRect();
  for (let i = 0; i < n; i++) {
    const d = document.createElement('i'), z = 5 + Math.random() * 13;
    d.className = 'bit'; d.style.cssText = `left:${r.x - o.x + Math.random() * r.width}px;top:${r.y - o.y + Math.random() * r.height}px;width:${z}px;height:${z}px;background:${i % 3 ? colour : '#fff'}`;
    $('board').append(d);
    d.animate([{ transform: 'none', opacity: 1 }, { transform: `translate(${(Math.random() - .5) * 90}px,${-50 - Math.random() * 130}px) scale(.3)`, opacity: 0 }], { duration: 600 + Math.random() * 500, easing: 'ease-out' }).onfinish = () => d.remove();
  }
}
// A played card shows large in the middle, then flies to its slot. 'was' is the card it digivolves from.
async function showcase(card, side, was, kind) {
  const c = C(card), big = was && c.level >= 6;
  stage(`<div class="show ${tint(side)} ${big ? 'big6' : ''} ${was ? 'evo2' : ''}">${big ? `<div class="rain">${Array.from({ length: 16 }, (_, i) => `<i style="left:${i * 6.4}%;--t:${.5 + (i * 7 % 5) * .17}s"></i>`).join('')}</div>` : ''}<div class="ring"></div><div class="two">${was ? `<img class="a" src="${artOf(was.no)}" alt="">` : ''}<img class="b" src="${artOf(card.no)}" alt=""></div><p>${was ? esc(C(was).name) + ' digivolves to' : c.level ? 'Level ' + c.level : c.kinds[0]}</p><p class="big">${esc(c.name)}</p></div>`);
  $('stage').classList.add('clear'); if (!skip) sound(was ? (big ? 'mega' : 'digivolve') : kind || 'lift');
  await wait(was ? (big ? 800 : 500) : 120);
  const box = $('stage').querySelector('.two'); burst(box, getComputedStyle(box).getPropertyValue('--side'), big ? 70 : 30);
  await wait(big ? 1250 : was ? 850 : 950);
  const b = $('stage').querySelector('.two'); if (b) launch[card.id] = b.getBoundingClientRect();
  stage('');
}
let spoke = null;      // the last effect text shown, so a choice can quote the same part of the card
// Triggered effects explain themselves at the side while play goes on.
function effectBox(e) {
  const c = e.card && C(e.card); if (!c) return;
  const text = { sec: c.securityEffectText, inh: c.inheritedEffectText, link: c.linkEffect, key: e.key && e.key[0].toUpperCase() + e.key.slice(1) }[e.part] || c.effectText || c.inheritedEffectText;
  spoke = { id: e.card.id, text };
  const d = document.createElement('div'); d.className = 'fxb'; d.innerHTML = `${pic(e.card)}<div><b>${esc(c.name)}</b>${rules(text || '')}</div>`;
  $('fxs').append(d); while ($('fxs').children.length > 2) $('fxs').firstChild.remove();
  setTimeout(() => d.remove(), 2600 / speed);
}
// The attacker lunges, with both DP values over the cards.
async function strike(a, b, x, y) {
  const o = $('board').getBoundingClientRect(), A = a.getBoundingClientRect(), R = b.getBoundingClientRect();
  const tag = (r, n, lose) => n ? `<b class="${lose ? 'lose' : ''}" style="left:${r.x + r.width / 2 - o.x}px;top:${r.y + 20 - o.y}px">${n}</b>` : '';
  const h = document.createElement('div'); h.className = 'hit'; h.innerHTML = tag(A, x, x <= y) + tag(R, y, y <= x); $('board').append(h);
  const f = a.querySelector('.face') || a, dx = (R.x + R.width / 2 - A.x - A.width / 2) * .8, dy = (R.y - A.y) * .8;
  await wait(380);
  if (!calm && !skip) {
    a.style.zIndex = 9; f.animate([{ transform: 'none', offset: 0 }, { transform: `translate(${-dx * .1}px,${-dy * .1}px) scale(1.12)`, offset: .4 }, { transform: `translate(${dx}px,${dy}px) scale(1.05)`, offset: .62 }, { transform: 'none', offset: 1 }], { duration: 620 / speed, easing: 'ease-in-out' });
    await wait(370); sound('hit'); h.insertAdjacentHTML('beforeend', `<i class="ringhit" style="left:${R.x + R.width / 2 - o.x}px;top:${R.y + R.height / 2 - o.y}px"></i>`);
    $('board').animate([{ transform: 'none' }, { transform: 'translate(5px,-4px)' }, { transform: 'translate(-4px,3px)' }, { transform: 'none' }], { duration: 170 });
  }
  await wait(420); h.remove(); a.style.zIndex = '';
}
async function before(e, prev) {
  const away = x => $('hand').classList.toggle('away', x);
  if (e.e === 'effect') { const d = el('p' + e.uid)?.querySelector('.face'); if (d && !calm) d.animate([{ filter: 'none' }, { filter: 'brightness(2.6)' }, { filter: 'none' }], { duration: 420 }); if (e.part !== 'main') { sound('effect'); effectBox(e); await wait(260); } return; }
  if (e.e === 'play' && e.card && prev?.e !== 'check' && !prev?.e.startsWith('security')) return showcase(e.card, e.p);
  if (e.e === 'hatch') return showcase(e.card, e.p, undefined, 'hatch');
  if (e.e === 'dna') { for (const u of e.from) { const d = el('p' + u); if (d) burst(d, getComputedStyle(d).getPropertyValue('--side'), 24); } return showcase(e.card, e.p, names[e.from[0]]); }
  if (e.e === 'digivolve') return showcase(e.card, e.p, names[e.uid]);
  if (e.e === 'reveal') { stage(`<div class="pair">${e.cards.slice(0, 5).map(c => fig(c.no)).join('')}</div><p>Revealed</p>`); await wait(1300); return stage(''); }
  if (e.e === 'switch') { $('arrow').innerHTML = ''; const a = el('p' + e.uid), b = el('p' + e.target); if (a && b) { arrow(a, b); await wait(600); } return; }
  if (e.e === 'attack') {
    const a = el('p' + e.uid), b = e.target === 'player' ? secOf(1 - e.p) : el('p' + e.target);
    sound('attack'); away(true); if (a && b) { arrow(a, b); a.classList.add('sus'); await wait(800); }
  } else if (e.e === 'battle' && names[e.a] && names[e.b]) {
    $('arrow').innerHTML = ''; const a = el('p' + e.a), b = el('p' + e.b);
    if (a && b) await strike(a, b, e.dpA, e.dpB);
  } else if (e.e === 'check' || e.e === 'securityTrash') {
    $('arrow').innerHTML = ''; stage('');
    const pl = [...secOf(e.p).querySelectorAll('i:not(.gone)')].at(-1);
    sound('shield'); if (pl) { burst(pl, getComputedStyle(pl).getPropertyValue('--side'), 26); pl.classList.add('gone'); await wait(300); }
    stage(`${fig(e.card.no)}<p>${e.e === 'check' ? 'Security check' : 'Security lost'}</p>`); await wait(C(e.card).kinds[0] === 'Digimon' ? 550 : 1300);
  } else if (e.e === 'securityBattle' && names[e.uid]) { sound('hit'); versus(names[e.uid].no, e.card.no, e.dpA, e.dpB, e.dpA > e.dpB ? 'Security check won' : `${C(names[e.uid]).name} loses`); await wait(1200);
  } else if (e.e === 'block') { sound('block');
  } else if (e.e === 'option') { sound('option'); stage(`${fig(e.card.no)}<p>${esc(C(e.card).name)}</p>`); await wait(1200); stage('');
  } else if (e.e === 'delete' || e.e === 'leave') {
    stage(''); const d = el('p' + e.uid);
    if (d) { sound('erase'); burst(d, getComputedStyle(d).getPropertyValue('--side'), 46); d.animate([{ opacity: 1, filter: 'brightness(1)' }, { opacity: 0, filter: 'brightness(3)' }], { duration: 300, fill: 'forwards' }); await wait(450); }
  }
}
async function after(e) {
  if (e.e === 'link') sound('link'); else if (e.e === 'play' || e.e === 'digivolve' || e.e === 'dna') sound('land'); else if (e.e === 'turn') sound(e.p === v.me ? 'yours' : 'bots');
  if (['digivolve', 'dna', 'link'].includes(e.e) || e.e === 'play' || e.e === 'buff') {
    const d = el('p' + e.uid)?.querySelector('.face');
    if (d && !calm) d.animate([{ filter: 'brightness(3.2)' }, { filter: 'none' }], { duration: 600 });
    await wait(e.p !== v.me ? 500 : 120);
  } else if (e.e === 'turn') {
    $('turnBar')?.remove();
    $('board').insertAdjacentHTML('beforeend', `<div id="turnBar" class="${tint(e.p)}"><span>${e.p === v.me ? 'Your turn' : "Bot's turn"}</span></div>`);
    await wait(900); $('turnBar')?.remove();
  }
}
// One card on one target can mean several things, such as playing a card or using it as an Option.
function commit(m, k) {
  const ways = mine(key(m)).filter(x => hits(x, k ?? spot(m)));
  if (ways.length < 2) return act(m.id);
  asked = 'ways'; const box = $('ask'); box.hidden = false; box.classList.remove('away');
  box.innerHTML = `<div class="q"><h2>Which one?</h2><div class="btns">${ways.map(x => `<button class="mv" data-m="${esc(x.id)}"><span>${esc(x.text)}${x.type === 'option' ? ' as an Option' : ''}</span>${x.cost !== undefined ? `<span>Cost ${x.cost}</span>` : ''}</button>`).join('')}<button class="mv quiet" data-cancel>Cancel</button></div></div>`;
}
// Only a move that hands over the turn asks first.
let asked = null;
function act(id) {
  if (busy) return;
  const m = v.moves.find(x => x.id === id);
  if (m.cost && m.memoryAfter < 0 && asked !== id && store.get('warn', '1') === '1') {
    asked = id; const box = $('ask'); box.hidden = false; box.classList.remove('away');
    box.innerHTML = `<div class="q"><h2>This may end your turn</h2><p>${esc(m.text)} for ${m.cost}. The bot gets ${-m.memoryAfter} memory.</p><div class="btns"><button class="mv" data-m="${esc(id)}">Confirm</button><button class="mv quiet" data-cancel>Cancel</button><button class="mv quiet" data-nowarn="${esc(id)}">Confirm, stop asking</button></div></div>`;
    return gauge(m);
  }
  if (breedingStep() && ['skip', 'hatch', 'moveOut'].includes(m.type)) {
    clearBreedingStep();          // light returns at once
    pendingMainBanner = true;
  }
  asked = null; peekField = false; return run(game.act(id));
}
async function run(steps) {
  const now = game;
  busy = true; skip = false; sel = peek = null; $('side').className = ''; $('arrow').innerHTML = ''; clearBreedingStep(); draw();
  for await (const s of steps) {
    if (now !== game) return;
    learn();
    let prev;
    for (const e of s.events) { log(e); await before(e, prev); prev = e; if (now !== game) return; if (e.uid && e.card && ['play', 'hatch', 'digivolve', 'dna'].includes(e.e)) names[e.uid] = e.card; }
    stage(''); $('arrow').innerHTML = '';
    const from = v.memory; v = s.view; learn(); draw(true); if (v.memory !== from) sound('memory', { from, to: v.memory });
    s.events.filter(e => e.e === 'draw').slice(0, 6).forEach((e, i) => sound('draw', { i, pan: e.p === v.me ? .35 : -.35 }));
    launch = {}; $('hand').classList.toggle('away', !!v.attack);
    for (const e of s.events) { await after(e); if (now !== game) return; }
    if (s.events.length && v.active !== v.me) await wait(350);
    await new Promise(r => setTimeout(r));
    if (now !== game) return;
    skip = false;
  }
  busy = false;
  if (v.moves.length === 1 && v.moves[0].type === 'skip') { pendingMainBanner = false; return act(v.moves[0].id); }   // nothing to breed: straight to the main phase
  if (innerWidth > 1080) { const me = v.players[v.me], first = me.area[0]; peek = first ? 'p' + first.uid : me.hand?.length ? 'c' + me.hand[0].id : null; }
  if (v.winner !== null) { clearPhaseBanner(); clearBreedingStep(); pendingMainBanner = false; }
  else if (pendingMainBanner && v.phase === 'main' && v.active === v.me) { pendingMainBanner = false; flashMainBanner(); }
  else pendingMainBanner = false;
  const showBreed = breedingStep();
  if (showBreed && !noBreedBanner) {
    busy = true; draw();
    await breedBanner();
    if (now !== game) return;
    busy = false;
  }
  noBreedBanner = false;
  draw();
  if (v.winner !== null) sound(v.winner === v.me ? 'win' : 'lose');
  if (v.winner !== null) stage(`<img class="win" src="${artOf(game.faces[v.winner])}" alt=""><p class="big">${v.winner === v.me ? 'You win' : 'The bot wins'}</p><button class="mv" style="width:auto" id="again">Play again</button><button class="mv quiet" style="width:auto" id="decks2">Change decks</button>`);
}

// ---------- input ----------
function pick(k) {                      // a tap on a card or a zone
  if (busy) return;
  const t = selMoves().find(m => hits(m, k));
  if (t) return commit(t, k);
  if (k === 'eggs') { const h = v.moves.find(m => m.type === 'hatch'); return h && act(h.id); }
  const d = direct(k); if (d) return act(d.id);
  const up = k === 'player' ? v.players[1 - v.me].security.faceUp : k === 'mysec' ? v.players[v.me].security.faceUp : [];
  if (up.length) { sel = null; draw(); return detail(null, { title: 'Face-up security', cards: up.map(f => f.card) }); }
  sel = sel === k || !find(k) ? null : k; peek = null; held = false; sound(sel && selMoves().some(spot) ? 'target' : 'tap');
  draw();
}
let drag = null, dragged = false, hold = 0;
$('board').addEventListener('pointerdown', e => {
  dragged = false; clearTimeout(hold);
  if (busy) { skip = true; return; }
  const s = e.target.closest('.hc,.perm,.lcd'), k = s?.dataset.k;
  if (!s || e.button || !find(k)) return;
  hold = setTimeout(() => { if (drag?.g || busy) return; drag = null; dragged = true; sel = k; peek = null; held = true; draw(); }, 420);   // hold to read a card
  if (mine(k).some(spot)) drag = { s, k, x: e.clientX, y: e.clientY };
});
// The closest legal target to the finger wins, so a swipe does not have to be exact.
function aim(x, y) {
  let best = null, d = 130;
  for (const m of mine(drag.k)) for (const k of spots(m)) {
    const box = k && (k === 'player' ? $('half1') : el(k))?.getBoundingClientRect();
    if (!box) continue;
    const r = Math.hypot(Math.max(box.x - x, 0, x - box.right), Math.max(box.y - y, 0, y - box.bottom)) + (k === 'area' ? 24 : k === 'player' ? 18 : 0);
    if (r < d) { d = r; best = m; drag.to = k; }
  }
  return best;
}
addEventListener('pointermove', e => {
  if (!drag) return;
  if (!drag.g) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 9) return;
    clearTimeout(hold);
    const r = drag.s.getBoundingClientRect();
    if (drag.s.matches('.perm') && mine(drag.k).some(m => m.type === 'attack')) drag.g = document.createElement('i');   // attacks pull an arrow, cards travel with the finger
    else { drag.g = drag.s.cloneNode(true); drag.g.classList.add('ghost'); drag.g.style.width = r.width + 'px'; drag.g.style.height = r.height + 'px'; drag.w = r.width; }
    sound('lift'); document.body.append(drag.g); held = false; peek = null; sel = drag.k; draw(); el(drag.k)?.classList.add('lifted'); $('hand').classList.add('away');
  }
  const m = aim(e.clientX, e.clientY);
  document.querySelectorAll('.aimed').forEach(x => x.classList.remove('aimed'));
  const t = m && el(drag.to); t?.classList.add('aimed');
  if (drag.w) { drag.g.style.left = e.clientX - drag.w / 2 + 'px'; drag.g.style.top = e.clientY - 70 + 'px'; }
  else arrow(el(drag.k), t ? (spot(m) === 'player' ? t.querySelector('.plates') : t) : { getBoundingClientRect: () => new DOMRect(e.clientX, e.clientY, 0, 0) });
  gauge(m);
});
function letGo(m) { $('hand').classList.remove('away'); clearTimeout(hold); drag?.g?.remove(); const was = drag?.g, to = drag?.to; drag = null; if (!was) return; $('arrow').innerHTML = ''; dragged = true; if (m) commit(m, to); else { sel = null; draw(); } }
addEventListener('pointerup', e => letGo(drag?.g && aim(e.clientX, e.clientY)));
addEventListener('pointercancel', () => letGo(null));
$('board').addEventListener('contextmenu', e => e.preventDefault());
document.addEventListener('click', e => {
  if (dragged) { dragged = false; if (e.target.closest('#board')) return; }
  const n = e.target.closest('[data-nowarn]');
  if (n) { store.set('warn', '0'); return act(n.dataset.nowarn); }
  if (e.target.closest('[data-cancel]')) { asked = null; sel = null; return draw(); }
  if (e.target.closest('[data-peek]')) { peekField = !peekField; return ask(); }
  const m = e.target.closest('[data-m]');
  if (m) return act(m.dataset.m);
  if (asked) { asked = null; sel = null; return draw(); }
  if (e.target.closest('#x')) { sel = peek = null; held = false; $('side').className = ''; return draw(); }
  if (e.target.closest('#again')) return load(last);
  if (e.target.closest('#decks2')) return home();
  const t = e.target.closest('[data-trash]');
  if (t && !busy) { sel = null; draw(); return detail(+t.dataset.trash); }
  const k = e.target.closest('#board [data-k]');
  if (k) pick(k.dataset.k); else if (v && e.target.closest('#board') && sel && !busy) { sel = null; draw(); }
});
document.addEventListener('pointerover', e => {
  if (!v || busy || e.pointerType !== 'mouse' || drag) return;
  const b = e.target.closest('[data-m]');
  if (b) return gauge(v.moves.find(m => m.id === b.dataset.m));
  const k = e.target.closest('#board [data-k]')?.dataset.k;
  if (sel) return gauge(selMoves().find(m => hits(m, k)));
  if (k && k !== peek && find(k) && innerWidth > 1080) { peek = k; detail(); }
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && v && !busy) { sel = null; $('side').className = ''; draw(); } });
addEventListener('resize', () => { if ($('board')?.classList.contains('breeding-step')) placeBreedHint(); });
$('undo').onclick = () => {
  game.undo(); $('arrow').innerHTML = ''; sel = null; v = game.view(); stage('');
  clearPhaseBanner(); clearBreedingStep(); pendingMainBanner = false; noBreedBanner = true;
  draw(true);
  if (breedingStep()) applyBreedingStep();
  $('log').insertAdjacentHTML('beforeend', '<li>You take the last move back.</li>');
};
$('logBtn').onclick = () => { const s = $('side'), on = s.classList.contains('log'); sel = null; s.className = on ? '' : 'open log'; $('logBox').scrollTop = 1e6; };
$('undo').title = 'Take back your last move';
let last;
async function load(how) {
  last = how; busy = true; skip = true;
  const g = game = match(how);
  clearPhaseBanner(); clearBreedingStep(); pendingMainBanner = false; noBreedBanner = false;
  $('ask').hidden = true; $('side').className = ''; $('arrow').innerHTML = '';
  const bar = x => stage(`<p>Loading cards</p><progress max="1" value="${x}"></progress>`); bar(0);
  try { await loadPacks(g.packs, g.cards, x => g === game && bar(x)); } catch (e) { console.warn('pictures', e); }
  if (g !== game) return;
  stage(''); v = game.view(); sel = peek = null; for (const k in names) delete names[k];
  $('half0').className = `half me ${tint(v.me)}`; $('half1').className = `half opp ${tint(1 - v.me)} ${game.colors[0] === game.colors[1] ? 'mirror' : ''}`;
  $('log').innerHTML = how.spot ? `<li class="t">Turn ${v.turn}, yours</li>` : '';
  world(game.colors[1 - v.me], game.colors[v.me]);
  run(game.begin());
}
// Choosing decks: two partners face to face. Tap a side, then a deck for it.
const deckName = d => DECKS[d].name, picked = [['deck0', 'ST1'], ['deck1', 'ST2']].map(([k, d]) => DECKS[store.get(k, d)] ? store.get(k, d) : d);
let pickFor = 0;
function home() {
  const face = d => artOf(COVER[d]), tone = d => 'c-' + CARDS[COVER[d]].colors[0].toLowerCase();
  $('duel').innerHTML = picked.map((d, i) => `<button class="hero ${tone(d)} ${pickFor === i ? 'on' : ''}" data-side="${i}" aria-pressed="${pickFor === i}"><img src="${face(d)}" alt=""><span><small>${i ? 'The bot plays' : 'You play'}</small>${esc(deckName(d))}</span></button>`).join('') +
    `<div class="go"><button class="mv" id="start">Start game</button><div class="spots">${Object.entries(SPOTS).map(([k, s]) => `<button data-spot="${k}">Practise: ${esc(s.name)}</button>`).join('')}</div></div>`;
  const x = $('decks').scrollLeft;
  $('decks').innerHTML = Object.keys(DECKS).sort((a, b) => a.startsWith('ST') - b.startsWith('ST')).map(d => `<button class="dk ${tone(d)} ${picked[pickFor] === d ? 'on' : ''}" data-deckid="${d}"><img src="${face(d)}" alt=""><b>${esc(deckName(d))}</b></button>`).join('');
  $('decks').scrollLeft = x; $('home').hidden = false;
}
$('home').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.side) pickFor = +b.dataset.side; else if (b.dataset.deckid) { picked[pickFor] = b.dataset.deckid; store.set('deck' + pickFor, b.dataset.deckid); }
  if (!b.dataset.spot && b.id !== 'start') sound('target');
  if (b.dataset.spot || b.id === 'start') { $('home').hidden = true; sound('start'); return load(b.dataset.spot ? { spot: b.dataset.spot } : { decks: [...picked] }); }
  home();
};
$('menu').onclick = home;
const pace = () => { speed = store.get('speed', '1') === '2' ? 2 : 1; document.body.style.setProperty('--sp', speed); $('speed').textContent = speed === 2 ? 'Fast' : 'Normal'; };
$('speed').onclick = () => { store.set('speed', speed === 2 ? '1' : '2'); pace(); }; pace();
const quiet = () => { const q = store.get('mute', '0') === '1'; mute(q); $('sound').textContent = q ? 'Sound off' : 'Sound on'; $('sound').setAttribute('aria-pressed', !q); };
$('sound').onclick = () => { store.set('mute', store.get('mute', '0') === '1' ? '0' : '1'); quiet(); sound('target'); }; listen(); quiet();
window.report = () => game.report();      // seed, decks and moves, for replaying a bug
loadPacks(['COVERS'], [], () => {}).then(home);
