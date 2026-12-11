'use strict';
/* Journal de cafés : PWA hors ligne, données dans IndexedDB sur l'appareil. */

/* ---------- Stockage ---------- */
const DB_NAME = 'cafe-journal';
let db;
const data = { coffees: [], shots: [], settings: {} };

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const d = req.result;
      d.createObjectStore('coffees', { keyPath: 'id' });
      d.createObjectStore('shots', { keyPath: 'id' });
      d.createObjectStore('photos');
      d.createObjectStore('settings');
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
function tx(store, mode, fn) {
  return new Promise((resolve, reject) => {
    const t = db.transaction(store, mode);
    const r = fn(t.objectStore(store));
    t.oncomplete = () => resolve(r && r.result);
    t.onerror = () => reject(t.error);
  });
}
const getAll = s => tx(s, 'readonly', st => st.getAll());
const put = (s, v, k) => tx(s, 'readwrite', st => st.put(v, k));
const del = (s, k) => tx(s, 'readwrite', st => st.delete(k));
const getOne = (s, k) => tx(s, 'readonly', st => st.get(k));

async function load() {
  db = await openDB();
  data.coffees = await getAll('coffees');
  data.shots = await getAll('shots');
  data.settings = (await getOne('settings', 'main')) || {};
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
async function saveCoffee(c) {
  const i = data.coffees.findIndex(x => x.id === c.id);
  if (i >= 0) data.coffees[i] = c; else data.coffees.push(c);
  await put('coffees', c);
}
async function saveShot(s) {
  const i = data.shots.findIndex(x => x.id === s.id);
  if (i >= 0) data.shots[i] = s; else data.shots.push(s);
  await put('shots', s);
}
async function deleteCoffee(id) {
  for (const s of shotsOf(id)) await del('shots', s.id);
  data.shots = data.shots.filter(s => s.coffeeId !== id);
  data.coffees = data.coffees.filter(c => c.id !== id);
  await del('coffees', id);
  await del('photos', id);
}
async function deleteShot(id) {
  data.shots = data.shots.filter(s => s.id !== id);
  await del('shots', id);
}

/* ---------- Outils ---------- */
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const $ = (sel, el = document) => el.querySelector(sel);
const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = v => { const n = parseFloat(String(v).replace(',', '.')); return isNaN(n) ? null : n; };
const fmt = (n, d = 1) => n == null ? '–' : String(Math.round(n * 10 ** d) / 10 ** d).replace('.', ',');
const today = () => new Date().toISOString().slice(0, 10);
const frDate = iso => iso ? new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: '2-digit' }) : '';
const frDateTime = iso => new Date(iso).toLocaleDateString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short' }) + ' · ' +
  new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
const daysSince = iso => iso ? Math.floor((Date.now() - new Date(iso + 'T00:00:00')) / 864e5) : null;
const ratio = (dose, out) => dose && out ? out / dose : null;

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => t.hidden = true, 1800);
}
function haptic() { if (navigator.vibrate) navigator.vibrate(8); }

const shotsOf = id => data.shots.filter(s => s.coffeeId === id).sort((a, b) => b.date.localeCompare(a.date));
const coffee = id => data.coffees.find(c => c.id === id);

/** Meilleure recette : la dernière validée, sinon la mieux notée. */
function bestShot(id) {
  const list = shotsOf(id);
  return list.find(s => s.validated) ||
    list.filter(s => s.rating != null).sort((a, b) => b.rating - a.rating || b.date.localeCompare(a.date))[0] || null;
}
const recipeLine = s => `${fmt(s.grind, 2)} · ${fmt(s.dose)}g → ${fmt(s.yield)}g · ${fmt(s.time, 0)}s · ${fmt(s.temp)}°C`;

const PROCESSES = ['Lavé', 'Nature', 'Honey', 'Anaérobie', 'Macération carbonique', 'Semi-lavé'];
const TASTE = [['acidity', 'Acidité'], ['sweetness', 'Sucrosité'], ['bitterness', 'Amertume'], ['body', 'Corps'], ['balance', 'Équilibre']];
const REBUY = { oui: { label: 'À racheter', icon: '🛒' }, peut: { label: 'Peut-être', icon: '🤔' }, non: { label: 'Non', icon: '🚫' } };
const THEMES = [
  ['espresso', 'Espresso', ['#1c1512', '#2a201b', '#e0a15e']],
  ['creme', 'Crème', ['#f6efe6', '#fffaf4', '#9a5a2c']],
  ['nuit', 'Nuit', ['#000000', '#141414', '#f2b24c']],
  ['cerise', 'Cerise', ['#1a1416', '#261c1f', '#e2575f']],
  ['sauge', 'Sauge', ['#eef1ea', '#fbfcf8', '#4f7a4a']],
  ['auto', 'Auto', ['#f6efe6', '#1c1512', '#e0a15e']],
];
function applyTheme(t) {
  localStorage.setItem('theme', t);
  if (t === 'auto') t = matchMedia('(prefers-color-scheme: light)').matches ? 'creme' : 'espresso';
  document.documentElement.dataset.theme = t;
  const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  document.querySelector('meta[name=theme-color]').setAttribute('content', bg);
}
const DEFAULTS = { grind: 2, dose: 18, yield: 36, time: 28, temp: 93 };

/* ---------- Photos ---------- */
function readImage(file, max, quality = 0.8) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, max / Math.max(img.width, img.height));
      const cv = document.createElement('canvas');
      cv.width = Math.round(img.width * s); cv.height = Math.round(img.height * s);
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(url);
      resolve(cv.toDataURL('image/jpeg', quality));
    };
    img.onerror = reject;
    img.src = url;
  });
}

/* ---------- Routeur ---------- */
const app = $('#app');
function go(hash, replace) {
  if (replace) location.replace(hash); else location.hash = hash;
}
function route() {
  const h = location.hash.replace(/^#\/?/, '');
  const [p0, p1, p2] = h.split('/');
  window.scrollTo(0, 0);
  if (!p0) return viewList();
  if (p0 === 'cafe' && p1 === 'nouveau') return viewCoffeeForm(null);
  if (p0 === 'cafe' && p2 === 'modifier') return viewCoffeeForm(p1);
  if (p0 === 'cafe') return viewCoffee(p1);
  if (p0 === 'extraction' && p1 === 'nouvelle') return viewShotForm(null, p2);
  if (p0 === 'extraction') return viewShotForm(p1);
  if (p0 === 'reglages') return viewSettings();
  if (p0 === 'stats') return viewStats();
  viewList();
}
window.addEventListener('hashchange', route);

function header(title, left, right) {
  return `<header class="top">${left || '<span class="btn-icon"></span>'}<h1>${esc(title)}</h1>${right || '<span class="btn-icon"></span>'}</header>`;
}
const back = (label = '‹ Retour') => `<button class="btn-icon left" data-back>${label}</button>`;
function bindBack() {
  $$('[data-back]').forEach(b => b.onclick = () => history.length > 1 ? history.back() : go('#/'));
}

/* ---------- Vue : liste des cafés ---------- */
let listFilter = 'actifs';
let listSearch = '';
let onlyRebuy = false;
function viewList() {
  const q = listSearch.toLowerCase();
  const items = data.coffees
    .filter(c => listFilter === 'actifs' ? !c.finished : c.finished)
    .filter(c => !onlyRebuy || listFilter !== 'finis' || c.rebuy === 'oui')
    .filter(c => !q || [c.name, c.roaster, c.origin, c.process, c.variety].join(' ').toLowerCase().includes(q))
    .sort((a, b) => (lastActivity(b)).localeCompare(lastActivity(a)));

  app.innerHTML = header('Mes cafés', `<span class="left-group"><button class="btn-icon left" onclick="go('#/reglages')" aria-label="Réglages">⚙︎</button><button class="btn-icon left" onclick="go('#/stats')" aria-label="Statistiques">📊</button></span>`,
    `<button class="btn-icon right" onclick="go('#/cafe/nouveau')" aria-label="Ajouter un café">＋</button>`) + `
  <main>
    <div class="seg">
      <button data-f="actifs" class="${listFilter === 'actifs' ? 'on' : ''}">En cours</button>
      <button data-f="finis" class="${listFilter === 'finis' ? 'on' : ''}">Terminés</button>
    </div>
    ${listFilter === 'finis' && data.coffees.some(c => c.rebuy === 'oui') ? `<div class="chips" style="margin-bottom:12px"><button class="chip ${onlyRebuy ? 'on' : ''}" id="onlyRebuy">🛒 À racheter seulement</button></div>` : ''}
    ${data.coffees.length > 5 ? `<input class="input search" type="search" placeholder="Rechercher" value="${esc(listSearch)}">` : ''}
    ${items.length ? items.map(coffeeRow).join('') : `
      <div class="empty"><div class="big">☕️</div>
        ${listFilter === 'actifs' ? 'Aucun café en cours.<br>Ajoute ton premier paquet avec ＋' : 'Aucun café terminé.'}</div>`}
  </main>
  ${listFilter === 'actifs' && items.length ? `<button class="fab" id="quick">＋ Nouvelle extraction</button>` : ''}`;

  $$('.seg button').forEach(b => b.onclick = () => { listFilter = b.dataset.f; viewList(); });
  const s = $('.search');
  if (s) s.oninput = () => { listSearch = s.value; const pos = s.selectionStart; viewList(); const n = $('.search'); n.focus(); n.setSelectionRange(pos, pos); };
  if ($('#onlyRebuy')) $('#onlyRebuy').onclick = () => { onlyRebuy = !onlyRebuy; viewList(); };
  $$('.coffee').forEach(b => b.onclick = () => go('#/cafe/' + b.dataset.id));
  const quick = $('#quick');
  if (quick) quick.onclick = () => go('#/extraction/nouvelle/' + items[0].id);
}
function lastActivity(c) {
  const s = shotsOf(c.id)[0];
  return s ? s.date : (c.createdAt || '');
}
function coffeeRow(c) {
  const best = bestShot(c.id);
  const d = daysSince(c.roastDate);
  const n = shotsOf(c.id).length;
  const sub = [c.roaster, c.packRating ? `★ ${c.packRating}/10` : null, REBUY[c.rebuy] ? REBUY[c.rebuy].icon : null, !c.finished && d != null ? `J+${d}` : null, n ? `${n} extraction${n > 1 ? 's' : ''}` : null].filter(Boolean).join(' · ');
  return `<button class="coffee" data-id="${c.id}">
    ${c.thumb ? `<img class="thumb" src="${c.thumb}" alt="">` : '<div class="thumb">🫘</div>'}
    <div class="info">
      <div class="name">${esc(c.name || 'Sans nom')}</div>
      <div class="sub">${esc(sub)}</div>
      ${best ? `<div class="best">${best.validated ? '🏆' : '⭐'} ${esc(recipeLine(best))}</div>` : ''}
    </div></button>`;
}

/* ---------- Vue : fiche café ---------- */
async function viewCoffee(id) {
  const c = coffee(id);
  if (!c) return go('#/', true);
  const list = shotsOf(id);
  const best = bestShot(id);
  const d = daysSince(c.roastDate);
  const dOpen = daysSince(c.openDate);
  const rows = [
    ['Torréfacteur', c.roaster], ['Origine', c.origin], ['Variété', c.variety],
    ['Altitude', c.altitude ? c.altitude + (/\d$/.test(c.altitude) ? ' m' : '') : ''], ['Process', c.process],
    ['Torréfaction', c.roastLevel ? `${c.roastLevel}/10` : ''],
    ['Torréfié le', c.roastDate ? `${frDate(c.roastDate)} (J+${d})` : ''],
    ['Ouvert le', c.openDate ? `${frDate(c.openDate)} (${dOpen} j)` : ''],
  ].filter(r => r[1]);

  app.innerHTML = header(c.name || 'Café', back('‹ Cafés'),
    `<button class="btn-icon right" onclick="go('#/cafe/${id}/modifier')">Modifier</button>`) + `
  <main>
    <div id="hero"></div>
    ${best ? `<div class="card recipe-best">
      <h2>${best.validated ? '🏆 Recette validée' : '⭐ Meilleure extraction'}${best.rating != null ? ` · ${fmt(best.rating)}/10` : ''}</h2>
      ${recipeBlock(best)}</div>` : ''}
    <div class="card"><h2>Bilan du paquet</h2>
      <div class="dots ten" id="packRating">${Array.from({ length: 10 }, (_, i) => `<button type="button" data-v="${i + 1}" class="${c.packRating === i + 1 ? 'on' : ''}">${i + 1}</button>`).join('')}</div>
      <div class="chips" id="rebuy" style="margin-top:10px">${Object.entries(REBUY).map(([k, v]) => `<button type="button" class="chip ${c.rebuy === k ? 'on' : ''}" data-v="${k}">${v.icon} ${k === 'non' ? 'Ne pas racheter' : v.label}</button>`).join('')}</div>
      ${c.shop || c.price || c.url ? `<p class="hint" style="margin:10px 0 0">${esc([c.shop, c.price && c.price + ' €', c.weight && c.weight + ' g'].filter(Boolean).join(' · '))}
        ${c.url ? ` · <a href="${esc(c.url)}" target="_blank" rel="noopener" style="color:var(--accent)">Voir la fiche ↗</a>` : ''}</p>` : ''}
    </div>
    ${rows.length ? `<div class="card"><h2>Caractéristiques</h2><dl class="kv">
      ${rows.map(([k, v]) => `<dt>${k}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      ${c.notes ? `<p class="hint" style="margin:10px 0 0">${esc(c.notes)}</p>` : ''}</div>` : ''}
    ${grindChart(list)}
    <div class="card"><h2>Extractions (${list.length})</h2>
      ${list.length ? list.map(s => `<button class="shot" data-id="${s.id}">
        <span class="main">${s.validated ? '🏆 ' : ''}${esc(recipeLine(s))}</span>
        <span class="score">${s.rating != null ? `${fmt(s.rating)}<small>/10</small>` : ''}</span>
        <span class="when">${frDateTime(s.date)}${s.nextGrind ? ' · ' + (s.nextGrind === 'fin' ? '→ plus fin' : '→ plus gros') : ''}</span>
      </button>`).join('') : '<p class="hint">Pas encore d\'extraction.</p>'}
    </div>
    <div class="actions">
      <button class="btn" id="finish">${c.finished ? 'Remettre en cours' : 'Paquet terminé'}</button>
    </div>
  </main>
  <button class="fab" onclick="go('#/extraction/nouvelle/${id}')">＋ Nouvelle extraction</button>`;
  bindBack();
  $$('.shot').forEach(b => b.onclick = () => go('#/extraction/' + b.dataset.id));
  $$('#packRating button').forEach(b => b.onclick = async () => {
    const v = +b.dataset.v; c.packRating = c.packRating === v ? null : v;
    $$('#packRating button').forEach(x => x.classList.toggle('on', +x.dataset.v === c.packRating));
    haptic(); await saveCoffee(c);
  });
  $$('#rebuy .chip').forEach(b => b.onclick = async () => {
    c.rebuy = c.rebuy === b.dataset.v ? '' : b.dataset.v;
    $$('#rebuy .chip').forEach(x => x.classList.toggle('on', x.dataset.v === c.rebuy));
    haptic(); await saveCoffee(c);
  });
  $('#finish').onclick = async () => {
    c.finished = !c.finished;
    await saveCoffee(c);
    toast(c.finished ? 'Paquet archivé' : 'Remis en cours');
    viewCoffee(id);
  };
  bindChart();
  const photo = await getOne('photos', id);
  if (photo && $('#hero')) $('#hero').innerHTML = `<img class="hero" src="${photo}" alt="">`;
}
/* ---------- Courbe mouture → note ---------- */
function grindChart(list) {
  const pts = list.filter(s => s.grind != null && s.rating != null);
  if (pts.length < 2) return '';
  const W = 320, H = 178, L = 30, R = 12, T = 12, B = 36;
  let g0 = Math.min(...pts.map(s => s.grind)), g1 = Math.max(...pts.map(s => s.grind));
  if (g1 - g0 < 0.2) { g0 -= 0.1; g1 += 0.1; }
  const pad = (g1 - g0) * 0.08; g0 -= pad; g1 += pad;
  const x = g => L + (g - g0) / (g1 - g0) * (W - L - R);
  const y = r => T + (10 - r) / 10 * (H - T - B);
  const grid = [0, 5, 10].map(r => `<line x1="${L}" x2="${W - R}" y1="${y(r)}" y2="${y(r)}" stroke="var(--line)" stroke-width="1"/>
    <text x="${L - 6}" y="${y(r) + 4}" text-anchor="end" class="ax">${r}</text>`).join('');
  const ticks = [g0 + pad, (g0 + g1) / 2, g1 - pad].map(g => `<text x="${x(g)}" y="${H - 20}" text-anchor="middle" class="ax">${fmt(g, 2)}</text>`).join('');
  const best = bestShot(list[0].coffeeId);
  const dots = pts.map(s => `<g class="pt" data-label="${esc(`${fmt(s.grind, 2)} → ${fmt(s.rating)}/10 · ${fmt(s.dose)}g→${fmt(s.yield)}g · ${fmt(s.time, 0)}s · ${frDate(s.date)}`)}">
    <circle cx="${x(s.grind)}" cy="${y(s.rating)}" r="16" fill="transparent"/>
    <circle cx="${x(s.grind)}" cy="${y(s.rating)}" r="${best && best.id === s.id ? 6 : 5}" fill="var(--accent)" stroke="var(--card)" stroke-width="2"/>
    ${best && best.id === s.id ? `<circle cx="${x(s.grind)}" cy="${y(s.rating)}" r="9" fill="none" stroke="var(--text)" stroke-width="1.5"/>` : ''}</g>`).join('');
  return `<div class="card"><h2>Mouture → note</h2>
    <svg viewBox="0 0 ${W} ${H}" class="chart" role="img" aria-label="Note de chaque extraction selon le réglage du moulin">${grid}${ticks}
      <text x="${(L + W - R) / 2}" y="${H - 3}" text-anchor="middle" class="ax">mouture (plus fin ← → plus gros)</text>${dots}</svg>
    <p class="hint chart-tip" style="margin:4px 0 0">Touche un point pour le détail.${best ? ' Le point cerclé est ta meilleure.' : ''}</p></div>`;
}
function bindChart() {
  $$('.chart .pt').forEach(g => g.onclick = () => {
    $$('.chart .pt').forEach(o => o.classList.remove('sel'));
    g.classList.add('sel');
    $('.chart-tip').textContent = g.dataset.label;
  });
}

/* ---------- Vue : statistiques ---------- */
function coffeeScore(c) {
  if (c.packRating) return c.packRating;
  const b = bestShot(c.id);
  return b && b.rating != null ? b.rating : null;
}
const pricePerKg = c => { const p = num(c.price), w = num(c.weight); return p && w ? p / w * 1000 : null; };
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;
function groupStats(keyFn) {
  const groups = {};
  for (const c of data.coffees) for (const k of keyFn(c)) (groups[k] = groups[k] || []).push(c);
  return Object.entries(groups).map(([name, cs]) => ({
    name, n: cs.length,
    score: avg(cs.map(coffeeScore).filter(v => v != null)),
    kg: avg(cs.map(pricePerKg).filter(v => v != null)),
    rebuy: cs.filter(c => c.rebuy === 'oui').length,
  })).sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.n - a.n);
}
function statTable(title, rows) {
  if (!rows.length) return '';
  return `<div class="card"><h2>${title}</h2>${rows.map(r => `
    <div class="srow">
      <div class="sname">${esc(r.name)} <small>${r.n} café${r.n > 1 ? 's' : ''}${r.rebuy ? ' · 🛒 ' + r.rebuy : ''}${r.kg ? ' · ' + fmt(r.kg, 0) + ' €/kg' : ''}</small></div>
      <div class="sbar"><span style="width:${r.score != null ? r.score * 10 : 0}%"></span></div>
      <div class="sval">${r.score != null ? fmt(r.score) : '–'}</div>
    </div>`).join('')}</div>`;
}
function viewStats() {
  const cs = data.coffees;
  const scores = cs.map(coffeeScore).filter(v => v != null);
  const kgs = cs.map(pricePerKg).filter(v => v != null);
  const split = v => (v || '').split(/[,/]/).map(x => x.trim()).filter(Boolean);
  const top = [...cs].filter(c => coffeeScore(c) != null).sort((a, b) => coffeeScore(b) - coffeeScore(a)).slice(0, 5);
  app.innerHTML = header('Statistiques', back('‹ Cafés')) + `
  <main>
    <div class="tiles">
      <div class="tile"><b>${cs.length}</b><span>cafés</span></div>
      <div class="tile"><b>${data.shots.length}</b><span>extractions</span></div>
      <div class="tile"><b>${scores.length ? fmt(avg(scores)) : '–'}</b><span>note moy.</span></div>
      <div class="tile"><b>${kgs.length ? fmt(avg(kgs), 0) + '€' : '–'}</b><span>prix/kg moy.</span></div>
    </div>
    ${!scores.length ? '<p class="hint">Note tes paquets (Bilan du paquet, sur chaque fiche) pour voir les classements.</p>' : ''}
    ${top.length ? `<div class="card"><h2>Tes meilleurs cafés</h2>${top.map((c, i) => `
      <button class="srow link" data-id="${c.id}"><div class="sname">${i + 1}. ${esc(c.name)} <small>${esc(c.roaster || '')}</small></div>
      <div class="sbar"><span style="width:${coffeeScore(c) * 10}%"></span></div><div class="sval">${fmt(coffeeScore(c))}</div></button>`).join('')}</div>` : ''}
    ${statTable('Par torréfacteur', groupStats(c => c.roaster ? [c.roaster] : []))}
    ${statTable("Par pays d'origine", groupStats(c => split(c.origin).slice(0, 1)))}
    ${statTable('Par process', groupStats(c => c.process ? [c.process.replace(/\s*\(.*\)/, '')] : []))}
    <p class="hint">Note d'un café = la note du bilan du paquet, sinon celle de sa meilleure extraction. Le prix au kilo vient du prix et du poids saisis dans la fiche.</p>
  </main>`;
  bindBack();
  $$('.srow.link').forEach(b => b.onclick = () => go('#/cafe/' + b.dataset.id));
}

function recipeBlock(s) {
  const r = ratio(s.dose, s.yield);
  return `<div class="recipe">
    <div><b>${fmt(s.grind, 2)}</b><span>mouture</span></div>
    <div><b>${fmt(s.dose)}g</b><span>dose</span></div>
    <div><b>${fmt(s.yield)}g</b><span>sortie</span></div>
    <div><b>${fmt(s.time, 0)}s</b><span>temps</span></div>
    <div><b>${fmt(s.temp)}°</b><span>temp.</span></div>
  </div>${r ? `<div class="ratio" style="margin:8px 0 0">ratio <b>1:${fmt(r)}</b></div>` : ''}`;
}

/* ---------- Vue : formulaire café ---------- */
async function viewCoffeeForm(id) {
  const c = id ? { ...coffee(id) } : { id: uid(), createdAt: new Date().toISOString(), openDate: today() };
  if (id && !coffee(id)) return go('#/', true);
  let photo = id ? await getOne('photos', id) : null;
  let thumb = c.thumb || null;

  app.innerHTML = header(id ? 'Modifier' : 'Nouveau café', back('Annuler'),
    `<button class="btn-icon right" id="save"><b>OK</b></button>`) + `
  <main>
    <label class="photo-pick">
      <img id="ph-img" ${photo ? `src="${photo}"` : 'hidden'} alt="">
      <span class="ph" ${photo ? 'hidden' : ''}>📷 Photo du paquet</span>
      <input type="file" accept="image/*" id="ph-in">
    </label>
    <div class="field"><label>Nom du café</label><input id="name" value="${esc(c.name)}" placeholder="Red Candy" autocapitalize="words"></div>
    <div class="field"><label>Torréfacteur</label><input id="roaster" value="${esc(c.roaster)}" placeholder="Lugat" list="roasters" autocapitalize="words">
      <datalist id="roasters">${[...new Set(data.coffees.map(x => x.roaster).filter(Boolean))].map(r => `<option value="${esc(r)}">`).join('')}</datalist></div>
    <div class="field"><label>Origine</label><input id="origin" value="${esc(c.origin)}" placeholder="Brésil, Papouasie-Nouvelle-Guinée" autocapitalize="words"></div>
    <div class="field"><label>Variété</label><input id="variety" value="${esc(c.variety)}" placeholder="Typica, Bourbon…" autocapitalize="words"></div>
    <div class="row">
      <div class="field"><label>Altitude (m)</label><input id="altitude" value="${esc(c.altitude)}" inputmode="numeric" placeholder="1850"></div>
      <div class="field"><label>Torréfaction /10</label><input id="roastLevel" value="${esc(c.roastLevel)}" inputmode="decimal" placeholder="4"></div>
    </div>
    <div class="field"><span class="label">Process</span>
      <div class="chips" id="process">${PROCESSES.map(p => `<button type="button" class="chip ${c.process === p ? 'on' : ''}">${p}</button>`).join('')}</div>
      <input id="process-other" style="margin-top:8px" placeholder="Autre process" value="${esc(PROCESSES.includes(c.process) ? '' : c.process)}">
    </div>
    <div class="row">
      <div class="field"><label>Date de torréfaction</label><input type="date" id="roastDate" value="${esc(c.roastDate)}"></div>
      <div class="field"><label>Date d'ouverture</label><input type="date" id="openDate" value="${esc(c.openDate)}"></div>
    </div>
    <div class="row">
      <div class="field"><label>Boutique</label><input id="shop" value="${esc(c.shop ?? (data.coffees.at(-1)?.shop || 'Maxicoffee'))}"></div>
      <div class="field"><label>Prix (€)</label><input id="price" value="${esc(c.price)}" inputmode="decimal"></div>
    </div>
    <div class="row">
      <div class="field"><label>Poids (g)</label><input id="weight" value="${esc(c.weight)}" inputmode="numeric" placeholder="250"></div>
      <div class="field"><label>Lien produit</label><input id="url" value="${esc(c.url)}" type="url" placeholder="https://…"></div>
    </div>
    <div class="field"><label>Notes (notes du torréfacteur…)</label><textarea id="notes">${esc(c.notes)}</textarea></div>
    ${id ? '<div class="actions"><button class="btn danger" id="delete">Supprimer ce café</button></div>' : ''}
  </main>`;
  bindBack();

  let process = c.process || '';
  $$('#process .chip').forEach(b => b.onclick = () => {
    process = process === b.textContent ? '' : b.textContent;
    $('#process-other').value = '';
    $$('#process .chip').forEach(x => x.classList.toggle('on', x.textContent === process));
  });
  $('#process-other').oninput = e => { process = e.target.value; $$('#process .chip').forEach(x => x.classList.remove('on')); };

  $('#ph-in').onchange = async e => {
    const f = e.target.files[0];
    if (!f) return;
    photo = await readImage(f, 1200, 0.78);
    thumb = await readImage(f, 200, 0.7);
    $('#ph-img').src = photo; $('#ph-img').hidden = false; $('.photo-pick .ph').hidden = true;
  };

  $('#save').onclick = async () => {
    for (const k of ['name', 'roaster', 'origin', 'variety', 'altitude', 'roastLevel', 'roastDate', 'openDate', 'notes', 'shop', 'price', 'weight', 'url'])
      c[k] = $('#' + k).value.trim();
    c.process = process.trim();
    c.thumb = thumb;
    if (!c.name && !c.roaster) return toast('Donne au moins un nom');
    if (photo) await put('photos', photo, c.id);
    await saveCoffee(c);
    haptic();
    go('#/cafe/' + c.id, true);
  };
  const delBtn = $('#delete');
  if (delBtn) delBtn.onclick = async () => {
    if (!confirm('Supprimer ce café et toutes ses extractions ?')) return;
    await deleteCoffee(id);
    toast('Café supprimé');
    go('#/', true);
  };
}

/* ---------- Vue : extraction (nouvelle ou existante) ---------- */
function viewShotForm(shotId, coffeeId) {
  let s;
  if (shotId) {
    s = data.shots.find(x => x.id === shotId);
    if (!s) return go('#/', true);
    s = { ...s };
  } else {
    // Pré-remplit avec la dernière extraction de ce café, sinon la dernière tout court.
    const prev = shotsOf(coffeeId)[0] || [...data.shots].sort((a, b) => b.date.localeCompare(a.date))[0] || DEFAULTS;
    s = { id: uid(), coffeeId, date: new Date().toISOString(),
      grind: prev.grind, dose: prev.dose, yield: prev.yield, time: prev.time, temp: prev.temp };
    // Si la dernière extraction disait "plus fin / plus gros", on l'indique.
    s._hint = prev.nextGrind ? (prev.nextGrind === 'fin' ? 'La dernière fois : moudre plus fin' : 'La dernière fois : moudre plus gros') : '';
  }
  const c = coffee(s.coffeeId);
  if (!c) return go('#/', true);
  const others = data.coffees.filter(x => !x.finished || x.id === c.id);

  const stepper = (key, label, unit, step, dec) => `
    <div class="stepper" data-key="${key}" data-step="${step}" data-dec="${dec}">
      <div class="label">${label}</div>
      <div class="ctrl"><button type="button" data-d="-1">−</button>
        <input inputmode="decimal" value="${fmt(s[key], dec)}">
        <button type="button" data-d="1">+</button></div>
      <div class="unit">${unit}</div></div>`;
  const dots = (key, max, cls = '') => `<div class="dots ${cls}" data-key="${key}">
    ${Array.from({ length: max }, (_, i) => `<button type="button" data-v="${i + 1}" class="${s[key] === i + 1 ? 'on' : ''}">${i + 1}</button>`).join('')}</div>`;
  const tasteFilled = TASTE.some(([k]) => s[k]) || ['aromas', 'texture', 'finish', 'likes', 'dislikes'].some(k => s[k]);
  const adjFilled = s.nextGrind || s.nextNote;

  app.innerHTML = header(shotId ? 'Extraction' : 'Nouvelle extraction', back(shotId ? '‹ Retour' : 'Annuler'),
    `<button class="btn-icon right" id="save"><b>OK</b></button>`) + `
  <main>
    <div class="field">
      <select id="coffee">${others.map(x => `<option value="${x.id}" ${x.id === c.id ? 'selected' : ''}>🫘 ${esc(x.name)}${x.roaster ? ' – ' + esc(x.roaster) : ''}</option>`).join('')}</select>
    </div>
    ${s._hint ? `<p class="hint">💡 ${s._hint}</p>` : ''}
    <div class="steppers">
      ${stepper('grind', 'Mouture', 'Eureka Libra', data.settings.grindStep || 0.1, 2)}
      ${stepper('time', 'Temps', 'secondes', 1, 0)}
      ${stepper('dose', 'Dose', 'grammes', 0.1, 1)}
      ${stepper('yield', 'Sortie', 'grammes', 1, 1)}
    </div>
    <div class="ratio">ratio <b id="ratio">–</b></div>
    <div class="steppers">${stepper('temp', 'Température', '°C', 1, 1).replace('class="stepper"', 'class="stepper wide"')}</div>

    <div class="card"><h2>Note globale /10</h2>${dots('rating', 10, 'ten')}</div>

    <button type="button" class="toggle ${s.validated ? 'on' : ''}" id="validated">🏆 Recette validée<span class="sw"></span></button>

    <details class="more" ${tasteFilled ? 'open' : ''}><summary>👅 Dégustation</summary><div class="inner">
      ${TASTE.map(([k, l]) => `<div class="taste-row"><span>${l}</span>${dots(k, 5)}</div>`).join('')}
      <div class="field" style="margin-top:12px"><label>Arômes</label><input id="aromas" value="${esc(s.aromas)}"></div>
      <div class="field"><label>Texture</label><input id="texture" value="${esc(s.texture)}"></div>
      <div class="field"><label>Finale / longueur</label><input id="finish" value="${esc(s.finish)}"></div>
      <div class="field"><label>Ce que j'aime</label><input id="likes" value="${esc(s.likes)}"></div>
      <div class="field"><label>Ce que j'aime moins</label><input id="dislikes" value="${esc(s.dislikes)}"></div>
    </div></details>

    <details class="more" ${adjFilled ? 'open' : ''}><summary>🔧 Ajustement pour la suivante</summary><div class="inner">
      <div class="chips" id="nextGrind" style="margin-bottom:12px">
        <button type="button" class="chip ${s.nextGrind === 'fin' ? 'on' : ''}" data-v="fin">Plus fin</button>
        <button type="button" class="chip ${s.nextGrind === 'gros' ? 'on' : ''}" data-v="gros">Plus gros</button>
      </div>
      <div class="field"><label>Autre (température, ratio…)</label><input id="nextNote" value="${esc(s.nextNote)}"></div>
    </div></details>

    <div class="field"><label>Commentaire</label><textarea id="comment" placeholder="Optionnel">${esc(s.comment)}</textarea></div>

    ${shotId ? `<div class="actions"><button class="btn" id="share">Partager</button><button class="btn" id="dup">Refaire</button></div>
      <div class="actions"><button class="btn danger" id="delete">Supprimer</button></div>` : ''}
  </main>`;
  bindBack();

  // Compteurs +/- avec répétition en appui long.
  const updateRatio = () => {
    const r = ratio(s.dose, s.yield);
    $('#ratio').textContent = r ? '1:' + fmt(r) : '–';
  };
  $$('.stepper').forEach(el => {
    const key = el.dataset.key, step = +el.dataset.step, dec = +el.dataset.dec;
    const input = $('input', el);
    const set = v => { s[key] = Math.round(v * 100) / 100; input.value = fmt(s[key], dec); updateRatio(); };
    input.onfocus = () => input.select();
    input.oninput = () => { s[key] = num(input.value); updateRatio(); };
    input.onblur = () => { if (s[key] != null) input.value = fmt(s[key], dec); };
    $$('button', el).forEach(b => {
      let timer, rep;
      const bump = () => { set((s[key] ?? 0) + step * +b.dataset.d); };
      const stop = () => { clearTimeout(timer); clearInterval(rep); };
      b.addEventListener('pointerdown', e => {
        e.preventDefault(); bump(); haptic();
        timer = setTimeout(() => rep = setInterval(bump, 70), 400);
      });
      ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, stop));
    });
  });
  updateRatio();

  $$('.dots').forEach(el => {
    const key = el.dataset.key;
    $$('button', el).forEach(b => b.onclick = () => {
      const v = +b.dataset.v;
      s[key] = s[key] === v ? null : v;
      $$('button', el).forEach(x => x.classList.toggle('on', +x.dataset.v === s[key]));
      haptic();
    });
  });
  $('#validated').onclick = e => { s.validated = !s.validated; e.currentTarget.classList.toggle('on', s.validated); haptic(); };
  $$('#nextGrind .chip').forEach(b => b.onclick = () => {
    s.nextGrind = s.nextGrind === b.dataset.v ? '' : b.dataset.v;
    $$('#nextGrind .chip').forEach(x => x.classList.toggle('on', x.dataset.v === s.nextGrind));
  });
  $('#coffee').onchange = e => { s.coffeeId = e.target.value; };

  const collect = () => {
    for (const k of ['aromas', 'texture', 'finish', 'likes', 'dislikes', 'nextNote', 'comment']) s[k] = $('#' + k).value.trim();
    delete s._hint;
    return s;
  };
  $('#save').onclick = async () => {
    collect();
    if (s.validated) {
      // Une seule recette validée par café : la nouvelle remplace l'ancienne.
      for (const o of data.shots.filter(o => o.coffeeId === s.coffeeId && o.id !== s.id && o.validated))
        await saveShot({ ...o, validated: false });
    }
    await saveShot(s);
    haptic();
    toast(shotId ? 'Enregistré' : 'Extraction enregistrée');
    history.back();
  };
  if (shotId) {
    $('#delete').onclick = async () => {
      if (!confirm('Supprimer cette extraction ?')) return;
      await deleteShot(shotId);
      history.back();
    };
    $('#dup').onclick = () => go('#/extraction/nouvelle/' + s.coffeeId);
    $('#share').onclick = () => shareText(shotText(collect()));
  }
}

/* Texte au format de tes notes, pour partager / coller ailleurs. */
function shotText(s) {
  const c = coffee(s.coffeeId) || {};
  const L = '━━━━━━━━━━━━━━━━━━';
  const r = ratio(s.dose, s.yield);
  const t = [`🫘 ${[c.roaster, c.name].filter(Boolean).join(' - ')}`, L];
  [['Origine', c.origin], ['Variété', c.variety], ['Altitude', c.altitude && c.altitude + 'm'], ['Process', c.process],
    ['Torréfaction', c.roastLevel && `${c.roastLevel}/10`], ['Date ouverture', frDate(c.openDate)], ['Date de torréfaction', frDate(c.roastDate)]]
    .forEach(([k, v]) => v && t.push(`${k} : ${v}`));
  t.push('', L, '⚙ RECETTE ESPRESSO', L, `Moulin : ${data.settings.grinder || 'Eureka Mignon Libra'}`,
    `Réglage : ${fmt(s.grind, 2)}`, `Dose : ${fmt(s.dose)}g`, `Sortie : ${fmt(s.yield)}g`, `Ratio : 1:${fmt(r)}`,
    `Temps : ${fmt(s.time, 0)}s`, `Température : ${fmt(s.temp)}°C`);
  const taste = TASTE.filter(([k]) => s[k]).map(([k, l]) => `${l} : ${s[k]}/5`);
  const avis = [['Arômes', s.aromas], ['Texture', s.texture], ['Finale / longueur', s.finish], ["Ce que j'aime", s.likes], ["Ce que j'aime moins", s.dislikes]]
    .filter(x => x[1]).map(([k, v]) => `→ ${k} : ${v}`);
  if (taste.length || s.rating || avis.length) {
    t.push('', L, '👅 DÉGUSTATION', L, ...taste);
    if (s.rating) t.push('', `⭐ NOTE GLOBALE : ${fmt(s.rating)}/10`);
    if (avis.length) t.push('', 'Avis :', ...avis);
  }
  if (s.nextGrind || s.nextNote) t.push('', L, '🔧 AJUSTEMENT', L, s.nextGrind ? `→ Plus ${s.nextGrind}` : '', s.nextNote ? `→ ${s.nextNote}` : '');
  if (s.validated) t.push('', '🏆 RECETTE VALIDÉE');
  if (s.comment) t.push('', `Commentaire : ${s.comment}`);
  return t.filter(x => x !== null).join('\n').replace(/\n{3,}/g, '\n\n');
}
async function shareText(text) {
  try {
    if (navigator.share) return await navigator.share({ text });
  } catch (e) { if (e.name === 'AbortError') return; }
  await navigator.clipboard.writeText(text);
  toast('Copié dans le presse-papiers');
}

/* ---------- Vue : réglages, export / import ---------- */
function viewSettings() {
  const st = data.settings;
  app.innerHTML = header('Réglages', back('‹ Cafés')) + `
  <main>
    <div class="card"><h2>Apparence</h2>
      <div class="themes">${THEMES.map(([k, l, c]) => `<button class="theme-opt ${(localStorage.getItem('theme') || 'espresso') === k ? 'on' : ''}" data-t="${k}" style="background:${c[1]};color:${k === 'creme' || k === 'sauge' ? '#2b1d15' : '#f4ece4'}">
        <div class="sw3">${c.map(x => `<i style="background:${x}"></i>`).join('')}</div>${l}</button>`).join('')}</div>
      <p class="hint" style="margin:8px 0 0">Auto : Crème le jour, Espresso la nuit (selon le mode de l'iPhone).</p>
    </div>
    <div class="card"><h2>Matériel</h2>
      <div class="field"><label>Moulin</label><input id="grinder" value="${esc(st.grinder || 'Eureka Mignon Libra')}"></div>
      <div class="field"><label>Machine</label><input id="machine" value="${esc(st.machine || 'Lelit PL91')}"></div>
      <div class="field"><label>Pas du bouton +/− de la mouture</label>
        <select id="grindStep">${[0.05, 0.1, 0.25, 0.5, 1].map(v => `<option value="${v}" ${(st.grindStep || 0.1) == v ? 'selected' : ''}>${fmt(v, 2)}</option>`).join('')}</select></div>
    </div>
    <div class="card"><h2>Sauvegarde</h2>
      <p class="hint" style="margin-top:0">Tes données restent sur ce téléphone. Exporte de temps en temps un fichier de sauvegarde (dans Fichiers ou iCloud Drive).</p>
      <div class="actions"><button class="btn" id="export">Exporter</button>
        <label class="btn" style="cursor:pointer">Importer<input type="file" id="import" accept="application/json,.json" hidden></label></div>
      <p class="hint">${data.coffees.length} café(s), ${data.shots.length} extraction(s).${st.lastExport ? ' Dernier export : ' + frDate(st.lastExport) + '.' : ''}</p>
    </div>
  </main>`;
  bindBack();
  $$('.theme-opt').forEach(b => b.onclick = () => { applyTheme(b.dataset.t); haptic(); viewSettings(); });
  ['grinder', 'machine', 'grindStep'].forEach(k => $('#' + k).onchange = async e => {
    st[k] = k === 'grindStep' ? +e.target.value : e.target.value.trim();
    await put('settings', st, 'main');
    toast('Enregistré');
  });
  $('#export').onclick = exportData;
  $('#import').onchange = e => e.target.files[0] && importData(e.target.files[0]);
}

async function exportData() {
  const photos = {};
  for (const c of data.coffees) { const p = await getOne('photos', c.id); if (p) photos[c.id] = p; }
  const json = JSON.stringify({ app: 'cafe-journal', version: 1, exportedAt: new Date().toISOString(),
    settings: data.settings, coffees: data.coffees, shots: data.shots, photos });
  const name = `cafes-${today()}.json`;
  const file = new File([json], name, { type: 'application/json' });
  data.settings.lastExport = today();
  await put('settings', data.settings, 'main');
  try {
    if (navigator.canShare && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file] }); return viewSettings(); }
  } catch (e) { if (e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  viewSettings();
}

async function importData(file) {
  try {
    const d = JSON.parse(await file.text());
    if (d.app !== 'cafe-journal') throw new Error('format');
    if (!confirm(`Importer ${d.coffees.length} café(s) et ${d.shots.length} extraction(s) ? Les fiches existantes avec le même identifiant seront remplacées.`)) return;
    for (const c of d.coffees) await saveCoffee(c);
    for (const s of d.shots) await saveShot(s);
    for (const [id, p] of Object.entries(d.photos || {})) await put('photos', p, id);
    if (d.settings) { data.settings = { ...d.settings, ...data.settings }; await put('settings', data.settings, 'main'); }
    toast('Import terminé');
    viewSettings();
  } catch (e) {
    alert("Ce fichier n'est pas une sauvegarde du journal de cafés.");
  }
}

/* ---------- Démarrage ---------- */
window.go = go;
applyTheme(localStorage.getItem('theme') || 'espresso');
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => localStorage.getItem('theme') === 'auto' && applyTheme('auto'));
load().then(route).catch(e => {
  app.innerHTML = `<main><div class="empty">Impossible d'ouvrir la base de données.<br>${esc(e.message)}</div></main>`;
});
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
