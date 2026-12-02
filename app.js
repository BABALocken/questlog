// Questlog – Oberfläche (Popup der Extension, große Ansicht im Tab und Web-Version)
import * as storage from './storage.js';
import * as store from './store.js';
import * as sync from './sync.js';
import * as game from './game.js';
import { icon, drawScene, drawHero, phaseFor, setIconStyle } from './pixel.js';

const params = new URLSearchParams(location.search);
const FULL = params.has('full');
if (storage.isExtension && !FULL) document.documentElement.classList.add('popup');
if (FULL) document.documentElement.classList.add('full');

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const DEFAULT_SETTINGS = { theme: 'auto', layout: 'clean', hudOpen: false, game: true, sound: true, goal: 3, badge: true, view: null, sort: {}, showDone: {}, showBacklog: true, seen: null };
const DEFAULT_LIST = 'Meine Aufgaben';
const SMART = ['today', 'week', 'starred'];

const PRIO = {
  1: { label: 'Hoch', cls: 'p1', color: '#ff5d8f' },
  2: { label: 'Mittel', cls: 'p2', color: '#ff9a3d' },
  3: { label: 'Niedrig', cls: 'p3', color: '#5ee0ff' },
};
const prioRank = (p) => (p ? p : 9);

let S = store.emptyState();
let settings = { ...DEFAULT_SETTINGS };
let session = null;
let status = null;
let config = null;
const ui = {
  screen: 'main', detailId: null, sheet: null, renaming: false, confirmDelete: false, authMsg: null, busy: false,
  weekOffset: 0, weekAddDay: null, hoverId: null, focusSkip: [], lastTower: null,
};

// ---------- Hilfsfunktionen ----------
const sortedLists = () => [...S.lists].sort((a, b) => a.position - b.position || a.created_at.localeCompare(b.created_at));
const listById = (id) => S.lists.find((l) => l.id === id);
const taskById = (id) => S.tasks.find((t) => t.id === id);
const childrenOf = (id) => S.tasks.filter((t) => t.parent_id === id).sort((a, b) => a.position - b.position);
const today = () => game.todayStr();
const isDueNow = (t) => !t.completed && t.due && t.due <= today();
const isSmart = (v) => SMART.includes(v);

function currentView() {
  const v = settings.view;
  if (isSmart(v)) return v;
  if (v && listById(v)) return v;
  return sortedLists()[0]?.id ?? null;
}

function currentStats() {
  return game.stats(S.xp_events, Number(settings.goal) || 3);
}

function fmtDay(str, opts = { weekday: 'short', day: 'numeric', month: 'short' }) {
  const [y, m, d] = str.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('de-DE', opts);
}

function dueInfo(due) {
  if (!due) return null;
  const t = today();
  if (due < t) return { cls: 'overdue', label: due === game.addDays(t, -1) ? 'Gestern' : fmtDay(due) };
  if (due === t) return { cls: 'today', label: 'Heute' };
  if (due === game.addDays(t, 1)) return { cls: '', label: 'Morgen' };
  return { cls: '', label: fmtDay(due) };
}

function sortTasks(arr, mode) {
  const a = [...arr];
  const byDue = (x, y) => (x.due || '9999').localeCompare(y.due || '9999');
  if (mode === 'date') a.sort((x, y) => byDue(x, y) || prioRank(x.priority) - prioRank(y.priority) || x.position - y.position);
  else if (mode === 'priority') a.sort((x, y) => prioRank(x.priority) - prioRank(y.priority) || byDue(x, y) || x.position - y.position);
  else a.sort((x, y) => x.position - y.position);
  return a;
}

// Montag der Woche (offset in Wochen)
function weekStart(offset = 0) {
  const d = new Date();
  const dow = (d.getDay() + 6) % 7;
  return game.addDays(today(), -dow + offset * 7);
}
function isoWeek(str) {
  const [y, m, d] = str.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
  return Math.ceil(((date - yearStart) / 86400000 + 1) / 7);
}
function nextWeekday(dow) {
  const now = new Date().getDay();
  return game.addDays(today(), (dow - now + 7) % 7);
}

const parseQuick = game.parseQuick;

// ---------- Sound (8-Bit, ohne Dateien) ----------
let actx = null;
function beep(freqs, { type = 'square', dur = 0.07, vol = 0.05 } = {}) {
  if (!settings.sound) return;
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    let t = actx.currentTime;
    for (const f of freqs) {
      const o = actx.createOscillator(), g = actx.createGain();
      o.type = type; o.frequency.value = f;
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g).connect(actx.destination);
      o.start(t); o.stop(t + dur);
      t += dur * 0.85;
    }
  } catch {}
}
const SFX = {
  done: (combo = 1) => { const k = Math.pow(1.0595, Math.min(combo - 1, 12) * 2); beep([523 * k, 784 * k]); },
  level: () => beep([523, 659, 784, 1047, 1319], { dur: 0.11 }),
  achv: () => beep([988, 1319], { type: 'triangle', dur: 0.14, vol: 0.06 }),
  undo: () => beep([392, 262], { dur: 0.06, vol: 0.03 }),
};

// ---------- Speichern & Sync ----------
async function commit(ops) {
  S = store.mutate(S, ops, { queue: !!session });
  await store.write(S);
  render();
  if (session) scheduleSync(700);
}

let syncTimer = null;
function scheduleSync(ms = 0) {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(runSync, ms);
}
async function runSync() {
  if (!session) return;
  const res = await sync.syncNow();
  status = res || (await sync.getStatus());
  session = await sync.getSession();
  S = await store.read();
  await ensureDefaultList();
  silentAchievements();
  render();
}

async function ensureDefaultList() {
  if (S.lists.length) return;
  // Angemeldet, aber noch nie erfolgreich synchronisiert: erst den Server fragen, sonst entstehen Duplikate.
  if (session && status?.state !== 'ok') return;
  S = store.mutate(S, [{ type: 'upsert', table: 'lists', row: store.newList(DEFAULT_LIST, 0) }], { queue: !!session });
  await store.write(S);
  if (session) scheduleSync(300);
}

function saveSettings() {
  storage.set({ settings: { ...settings, _by: store.CONTEXT_ID } });
}

function silentAchievements() {
  const now = game.unlocked(currentStats());
  const seen = new Set(settings.seen || []);
  if (now.some((id) => !seen.has(id))) { settings.seen = [...new Set([...seen, ...now])]; saveSettings(); }
}

// ---------- Theme ----------
const mq = matchMedia('(prefers-color-scheme: light)');
function effectiveTheme() {
  return settings.theme === 'auto' ? (mq.matches ? 'light' : 'dark') : settings.theme;
}
const isModern = () => settings.layout === 'modern';
const isSoft = () => settings.layout === 'clean' || settings.layout === 'modern';
function applyLayout() {
  document.documentElement.classList.toggle('clean', isSoft());
  document.documentElement.classList.toggle('modern', isModern());
  setIconStyle(isSoft() ? 'line' : 'pixel');
}
function applyTheme() {
  applyLayout();
  const t = effectiveTheme();
  document.documentElement.dataset.theme = t;
  $('meta[name="theme-color"]').content = isModern() ? (t === 'light' ? '#eef1fb' : '#090c1a') : t === 'light' ? '#efedff' : '#0e0c24';
}
mq.addEventListener('change', applyTheme);

// ---------- HUD ----------
function buildHud() {
  $('#hud').innerHTML = `
    <canvas class="scene" id="scene" aria-hidden="true"></canvas>
    <div class="hud-panel">
      <button class="lvl" data-act="trophies" id="lvlBtn"><small>LV</small><b id="lvlNum">1</b></button>
      <div class="xp-wrap">
        <div class="xp-top"><span class="xp-title" id="lvlTitle"></span><span class="xp-num" id="xpNum"></span></div>
        <div class="xpbar" role="progressbar" id="xpBar" aria-label="Fortschritt zum nächsten Level">${'<i></i>'.repeat(12)}</div>
      </div>
    </div>
    <button class="gearbtn" data-act="settings" aria-label="Einstellungen">${icon('gear', 16)}</button>
    <button class="hud-fold" data-act="hud-toggle" aria-expanded="true" aria-label="Szene zuklappen" title="Zuklappen">${icon('up', 9)}</button>
    <div class="strip" id="strip">
      <button class="s-lvl" data-act="trophies" id="sLvl" aria-label="Level, Erfolge ansehen"><small>LV</small><b id="sLvlNum">1</b></button>
      <div class="s-xp" id="sXpWrap"><div class="s-top"><span id="sXp"></span></div><div class="s-bar"><i id="sFill"></i></div></div>
      <button class="s-stat flame" data-act="trophies" id="sStreakBtn">${icon('flame', 11)}<b id="sStreak">0</b></button>
      <button class="s-stat goal" data-act="trophies" id="sGoalBtn"><span id="sRing"></span><b id="sGoal">0/3</b></button>
      <button class="s-stat lives" data-act="trophies" id="sLives"></button>
      <div class="lane" aria-hidden="true"><span class="walker"><canvas id="heroMini"></canvas></span><span class="mini-tw" id="towerMini"></span></div>
      <button class="s-btn" data-act="hud-toggle" aria-expanded="false" aria-label="Szene aufklappen" title="Aufklappen">${icon('downArrow', 9)}</button>
      <button class="s-btn" data-act="settings" aria-label="Einstellungen">${icon('gear', 13)}</button>
    </div>
    <div class="tower" id="tower" aria-hidden="true"></div>
    <span class="tower-count" id="towerCount" aria-hidden="true"></span>
    <canvas class="hero" id="hero" aria-hidden="true" title="Dein Held steht auf allem, was du heute geschafft hast"></canvas>
    <div class="mhead" id="mhead"></div>
    <div class="hud-ground">
      <span class="stat"><span class="flame">${icon('flame', 13)}</span><span id="streakTxt"></span></span>
      <span class="stat"><span id="ringBig"></span><span id="goalTxt"></span></span>
      <span class="stat hearts" id="hearts"></span>
    </div>`;
  $('#hud').addEventListener('click', onClick);
}

function fillBar(bar, into, need) {
  bar.style.setProperty('--fill', `${Math.round((into / need) * 100)}%`);
  const segs = 12, val = (into / need) * segs;
  [...bar.children].forEach((el, i) => {
    el.className = val >= i + 1 ? 'on' : val > i + 0.35 ? 'part' : '';
  });
}

// Farbe eines Steins: nach Priorität bzw. Markierung der erledigten Aufgabe
function brickColor(ev) {
  const t = taskById(ev.task_id);
  if (t?.priority && PRIO[t.priority]) return PRIO[t.priority].color;
  if (ev.reason === 'starred') return '#ffd23f';
  if (ev.reason === 'subtask') return '#8f7bff';
  return '#4ef0a0';
}
const eventsOn = (day) => S.xp_events.filter((e) => game.dayOf(e.created_at) === day).sort((a, b) => a.created_at.localeCompare(b.created_at));

function renderTower() {
  const evs = eventsOn(today());
  const n = evs.length;
  const MAXH = 54, SHOW = 24;
  const shown = evs.slice(-SHOW);
  const h = shown.length ? Math.max(1.5, Math.min(6, MAXH / shown.length - 1)) : 0;
  const tower = $('#tower');
  const grew = ui.lastTower != null && n > ui.lastTower;
  tower.innerHTML = shown.map((e, i) => `<i style="height:${h}px;background:${brickColor(e)}"${grew && i === shown.length - 1 ? ' class="land"' : ''}></i>`).join('');
  const height = shown.length ? shown.length * (h + 1) : 0;
  $('#hud').style.setProperty('--tower', `${height}px`);
  $('#hud').style.setProperty('--hero-b', `${height ? 19 + height : 14}px`);
  $('#towerCount').textContent = n ? `×${n}` : '';
  ui.lastTower = n;
}

// Fortschrittsring fürs Tagesziel
function ring(done, goal, size = 14) {
  const p = Math.max(0, Math.min(1, done / goal));
  const r = 6, c = 2 * Math.PI * r;
  return `<svg class="ring${p >= 1 ? ' full' : ''}" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="${r}" class="bg"/>
    <circle cx="8" cy="8" r="${r}" class="fg" stroke-dasharray="${(c * p).toFixed(2)} ${c.toFixed(2)}" transform="rotate(-90 8 8)"/>
    ${p >= 1 ? '<path d="M5.3 8.2l1.8 1.8 3.6-3.8" class="ck"/>' : ''}</svg>`;
}
// Herzen = Leben
function livesHtml(n, size = 10) {
  let h = '';
  for (let i = 0; i < game.MAX_HEARTS; i++) h += i < n ? `<span class="hf">${icon('heart', size)}</span>` : `<span class="he">${icon('heartO', size)}</span>`;
  return h;
}

let lastScene = '';
function renderHud(force = false) {
  const s = currentStats();
  const { level, into, need, title } = s.level;
  $('#lvlNum').textContent = level;
  $('#lvlBtn').setAttribute('aria-label', `Level ${level}, Erfolge ansehen`);
  $('#lvlTitle').textContent = title;
  $('#xpNum').textContent = `${into}/${need} XP`;
  fillBar($('#xpBar'), into, need);
  $('#xpBar').setAttribute('aria-valuenow', into);
  $('#xpBar').setAttribute('aria-valuemax', need);
  $('#streakTxt').innerHTML = s.streak === 1 ? '<b>1</b> Tag Streak' : `<b>${s.streak}</b> Tage Streak`;
  const goal = s.goal;
  const done = Math.min(s.doneToday, goal);
  $('#ringBig').innerHTML = ring(s.doneToday, goal, 15);
  $('#goalTxt').innerHTML = `<b>${done}/${goal}</b> heute`;
  $('#hearts').innerHTML = livesHtml(s.hearts, 11);
  const livesTip = `${s.hearts} von ${s.maxHearts} Herzen. Ein Tag ohne erledigte Aufgabe kostet ein Herz statt deines Streaks. Tagesziel erreichen gibt ein Herz zurück.`;
  $('#hearts').title = livesTip;
  renderTower();
  // Schmale Leiste
  $('#sLvlNum').textContent = level;
  $('#sXpWrap').title = `${title}: ${into}/${need} XP bis Level ${level + 1}`;
  $('#sXp').textContent = `${into}/${need} XP`;
  $('#sFill').style.width = `${Math.round((into / need) * 100)}%`;
  $('#sStreak').textContent = s.streak;
  $('#sStreakBtn').title = `${s.streak} ${s.streak === 1 ? 'Tag' : 'Tage'} Streak (bester: ${s.bestStreak})`;
  $('#sGoal').textContent = `${done}/${goal}`;
  $('#sRing').innerHTML = ring(s.doneToday, goal, 14);
  $('#sGoalBtn').title = s.doneToday >= goal ? `Tagesziel geschafft (${s.doneToday} erledigt)` : `Tagesziel: noch ${goal - s.doneToday} bis ${goal}`;
  $('#sLives').innerHTML = livesHtml(s.hearts, 9);
  $('#sLives').title = livesTip;
  const evs = eventsOn(today()).slice(-9);
  $('#towerMini').innerHTML = evs.map((e) => `<i style="background:${brickColor(e)}"></i>`).join('');
  if (isModern()) renderMhead(s);
  const key = `${level}|${phaseFor()}|${$('#scene').clientWidth}`;
  if (force || key !== lastScene) {
    lastScene = key;
    if (settings.hudOpen) drawScene($('#scene'), { level });
    drawHero($('#hero'), level);
    drawHero($('#heroMini'), level);
  }
}

// ---------- Modern: Kopfzeile, Hero-Karte, Wochenleiste ----------
function viewTitle() {
  if (ui.screen !== 'main') return '';
  const v = currentView();
  return v === 'today' ? 'Heute' : v === 'week' ? 'Woche' : v === 'starred' ? 'Markiert' : listById(v)?.title || 'Questlog';
}
function renderMhead(s) {
  const { level, into, need, title } = s.level;
  const game_ = settings.game;
  $('#mhead').innerHTML = `
    <div class="m-row"><small>${fmtDay(today(), { weekday: 'long', day: 'numeric', month: 'long' })}</small>
    <div class="m-tools">
      ${game_ ? `<button class="m-streak" data-act="trophies" title="${s.streak} ${s.streak === 1 ? 'Tag' : 'Tage'} Streak, bester: ${s.bestStreak}" aria-label="${s.streak} Tage Streak">${icon('flame', 13)}<b>${s.streak}</b></button>
      <button class="m-avatar" data-act="trophies" style="--p:${Math.round((into / need) * 100)}%" aria-label="Level ${level}, ${into} von ${need} XP. Erfolge ansehen" title="${title}: ${into}/${need} XP"><span>${level}</span></button>` : ''}
      <button class="m-round" data-act="settings" aria-label="Einstellungen">${icon('gear', 18)}</button>
    </div></div>
    <h1>${esc(viewTitle())}</h1>`;
}

function heroHtml(v, open) {
  const t = open[0];
  if (!t) {
    const n = eventsOn(today()).length;
    return `<section class="m-hero empty">
      <div class="m-hero-top"><span class="m-label">Als Nächstes</span></div>
      <p class="m-hero-title">${n ? 'Alles erledigt für jetzt' : 'Nichts offen'}</p>
      <p class="m-hero-sub">${n ? `${n} ${n === 1 ? 'Aufgabe' : 'Aufgaben'} heute geschafft.` : 'Schreib unten eine Aufgabe rein oder plane deine Woche.'}</p>
      <div class="m-hero-actions"><button class="m-pill light" data-view="week">${icon('week', 12)} Woche planen</button></div>
    </section>`;
  }
  const d = dueInfo(t.due);
  const r = game.rewardFor(t, { combo: game.comboAt(S.xp_events) });
  const subs = childrenOf(t.id);
  const meta = [];
  if (PRIO[t.priority]) meta.push(`<span class="m-tag m-prio ${PRIO[t.priority].cls}">${'!'.repeat(4 - t.priority)} ${PRIO[t.priority].label}</span>`);
  if (isSmart(v) && listById(t.list_id) && S.lists.length > 1) meta.push(`<span class="m-tag">${icon('list', 9)}${esc(listById(t.list_id).title)}</span>`);
  if (subs.length) meta.push(`<span class="m-tag">${icon('sub', 9)}${subs.filter((c) => c.completed).length}/${subs.length}</span>`);
  if (t.starred) meta.push(`<span class="m-tag">${icon('star', 9)}Markiert</span>`);
  const swap = ui.lastHero && ui.lastHero !== t.id ? ' swap' : '';
  ui.lastHero = t.id;
  return `<section class="m-hero${swap}${d?.cls === 'overdue' ? ' late' : ''}" data-id="${t.id}">
    <div class="m-hero-top"><span class="m-label">Als Nächstes</span>${open.length > 1 ? `<span class="m-count">1 von ${open.length}</span>` : ''}<span class="m-when ${d?.cls || ''}">${d ? esc(d.label) : ''}</span></div>
    <button class="m-hero-title" data-act="open" data-id="${t.id}">${esc(t.title || 'Ohne Titel')}</button>
    ${meta.length ? `<div class="m-hero-meta">${meta.join('')}</div>` : ''}
    <div class="m-hero-actions">
      <button class="m-pill light" data-act="hero-done" data-id="${t.id}">${icon('check', 12)} Erledigen${settings.game ? ` <span class="m-xp">+${r.xp} XP</span>` : ''}</button>
      <button class="m-pill ink" data-act="focus">Fokus ${icon('right', 8)}</button>
    </div>
  </section>`;
}

function dayStripHtml() {
  const start = weekStart(0), t0 = today();
  const s = currentStats();
  const openTop = S.tasks.filter((t) => !t.completed && !t.parent_id);
  const days = [...Array(7)].map((_, i) => game.addDays(start, i));
  const cells = days.map((d, i) => {
    const done = eventsOn(d).length;
    const planned = openTop.filter((t) => t.due === d).length;
    const state = d < t0 ? 'past' : d === t0 ? 'today' : 'future';
    const dots = d <= t0
      ? '<i class="on"></i>'.repeat(Math.min(done, 3))
      : '<i></i>'.repeat(Math.min(planned, 3));
    const label = `${DAY_NAMES[i]}, ${done} erledigt, ${planned} geplant`;
    return `<button class="m-day ${state}" data-act="day-strip" data-day="${d}" aria-label="${label}"${d === t0 ? ' id="mToday"' : ''}>
      <small>${DAY_SHORT[i]}</small><span class="m-num">${Number(d.slice(8))}</span><span class="m-dots">${dots}</span></button>`;
  }).join('');
  const goal = settings.game
    ? `<span class="m-goal" title="${s.doneToday >= s.goal ? 'Tagesziel geschafft' : `Noch ${s.goal - s.doneToday} bis zum Tagesziel`}">${ring(s.doneToday, s.goal, 16)}<b>${Math.min(s.doneToday, s.goal)}/${s.goal}</b></span>
       <span class="m-lives" title="${s.hearts} von ${s.maxHearts} Herzen">${livesHtml(s.hearts, 10)}</span>`
    : '';
  return `<section class="m-week">
    <div class="m-week-head"><b>Diese Woche</b>${goal}</div>
    <div class="m-days">${cells}</div>
  </section>`;
}

function heroJump() {
  if (reduceMotion()) return;
  for (const h of [$('#hero'), $('#heroMini')]) {
    if (!h) continue;
    h.classList.remove('jump'); void h.offsetWidth; h.classList.add('jump');
    setTimeout(() => h.classList.remove('jump'), 600);
  }
}

// ---------- Render ----------
function render() {
  $('#app').classList.toggle('no-game', !settings.game);
  $('#app').classList.toggle('clean', isSoft());
  $('#app').dataset.screen = ui.screen;
  $('#app').classList.toggle('hud-closed', !settings.hudOpen);
  const wide = ui.screen === 'main' && currentView() === 'week' && window.innerWidth >= 900;
  $('#app').classList.toggle('wide', wide);
  renderHud();
  const scr = $('#screen');
  const active = document.activeElement;
  const keep = active && scr.contains(active) && active.id ? { id: active.id, val: active.value, s: active.selectionStart, e: active.selectionEnd } : null;
  if (ui.screen === 'detail' && keep && keep.id !== 'subInput' && scr.dataset.detail === ui.detailId) { renderDetailParts(); renderSheet(); return; }
  scr.dataset.detail = ui.screen === 'detail' ? ui.detailId : '';
  const scrollTop = scr.scrollTop;

  if (ui.screen === 'main') scr.innerHTML = currentView() === 'week' ? weekHtml(wide) : mainHtml();
  else if (ui.screen === 'detail') scr.innerHTML = detailHtml();
  else if (ui.screen === 'focus') scr.innerHTML = focusHtml();
  else if (ui.screen === 'settings') scr.innerHTML = settingsHtml();
  else if (ui.screen === 'trophies') scr.innerHTML = trophiesHtml();
  scr.scrollTop = scrollTop;

  if (keep) {
    const el = document.getElementById(keep.id);
    if (el) { el.focus(); if ('value' in el && keep.val != null) { el.value = keep.val; try { el.setSelectionRange(keep.s, keep.e); } catch {} } }
  }
  if (ui.screen === 'detail') autosize($('#dTitle'));
  if (ui.screen === 'trophies') { const s = currentStats(); drawHero($('#bigHero'), s.level.level); fillBar($('#bigBar'), s.level.into, s.level.need); }
  if (ui.screen === 'main') { const a = $('#tabs .tab.active'); if (a) a.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
  if (ui.renaming) { const r = $('#renameInput'); if (r && document.activeElement !== r) { r.focus(); r.select(); } }
  if (ui.weekAddDay != null) { const w = $('#weekAddInput'); if (w && document.activeElement !== w) w.focus(); }
  renderSheet();
}

function counts(view) {
  if (view === 'today') return S.tasks.filter(isDueNow).length;
  if (view === 'starred') return S.tasks.filter((t) => t.starred && !t.completed && !t.parent_id).length;
  if (view === 'week') { const a = weekStart(0), b = game.addDays(a, 6); return S.tasks.filter((t) => !t.completed && t.due && t.due >= a && t.due <= b).length; }
  return S.tasks.filter((t) => t.list_id === view && !t.completed).length;
}

function tabsHtml(v) {
  if (isModern()) {
    const item = (id, ic, label) => {
      const n = id === 'today' ? counts('today') : 0;
      return `<button class="tab${v === id ? ' active' : ''}" data-view="${id}" role="tab" aria-selected="${v === id}"><span class="ti">${icon(ic, 18)}${n ? `<span class="n">${n}</span>` : ''}</span><span class="t">${esc(label)}</span></button>`;
    };
    return `<nav class="tabs" role="tablist" aria-label="Listen" id="tabs">
      ${item('today', 'cal', 'Heute')}${item('week', 'week', 'Woche')}${item('starred', 'star', 'Markiert')}
      ${sortedLists().map((l) => item(l.id, 'list', l.title)).join('')}
      <button class="tab add-tab" data-act="new-list" aria-label="Neue Liste"><span class="ti">${icon('plus', 16)}</span><span class="t">Neu</span></button>
    </nav>`;
  }
  const tab = (id, ic, label, extra = '') => {
    const n = counts(id);
    return `<button class="tab${v === id ? ' active' : ''}${extra}" data-view="${id}" role="tab" aria-selected="${v === id}"${label ? '' : ` aria-label="${id === 'starred' ? 'Markiert' : ''}"`}>${ic ? icon(ic, 11) : ''}${label ? `<span class="t">${esc(label)}</span>` : ''}${n ? `<span class="n">${n}</span>` : ''}</button>`;
  };
  return `<nav class="tabs" role="tablist" aria-label="Listen" id="tabs">
      ${tab('today', 'cal', 'Heute')}${tab('week', 'week', 'Woche')}${tab('starred', 'star', '')}
      ${sortedLists().map((l) => tab(l.id, null, l.title)).join('')}
      <button class="tab add-tab" data-act="new-list" aria-label="Neue Liste">${icon('plus', 10)}</button>
    </nav>`;
}

// Offene Aufgaben einer Ansicht in Abarbeitungs-Reihenfolge
function smartOrder(v, arr) {
  const base = sortTasks(arr, 'priority');
  const ord = settings.sort[v] === 'manual' ? settings.orders?.[v] : null;
  if (!ord) return base;
  const idx = new Map(ord.map((id, i) => [id, i]));
  return base.map((t, i) => [t, idx.has(t.id) ? idx.get(t.id) : ord.length + i]).sort((x, y) => x[1] - y[1]).map((x) => x[0]);
}

function queueFor(v) {
  if (v === 'today' || v === 'week') return smartOrder('today', S.tasks.filter(isDueNow));
  if (v === 'starred') return smartOrder('starred', S.tasks.filter((t) => t.starred && !t.completed && !t.parent_id));
  return sortTasks(S.tasks.filter((t) => t.list_id === v && !t.completed && !t.parent_id), settings.sort[v] || 'manual');
}

function mainHtml() {
  const v = currentView();
  if (!v) return `<div class="empty-state"><p>Lade deine Listen…</p></div>`;
  const smart = isSmart(v);
  const title = v === 'today' ? 'Heute' : v === 'starred' ? 'Markiert' : listById(v).title;
  const mode = smart ? (settings.sort[v] === 'manual' ? 'manual' : 'priority') : settings.sort[v] || 'manual';
  const open = queueFor(v);
  const done = smart ? [] : S.tasks.filter((t) => t.list_id === v && t.completed).sort((a, b) => (b.completed_at || '').localeCompare(a.completed_at || ''));

  const overdue = open.filter((t) => t.due && t.due < today()).length;
  const sub = open.length === 0 ? 'Nichts offen' : `${open.length} offen${mode === 'manual' ? ', in deiner Reihenfolge' : mode === 'priority' ? ', nach Priorität' : ', nach Datum'}`;

  const addRow = ui.renaming && !smart
    ? `<form class="add-row" id="renameForm"><label class="add" style="flex:1">${icon('note', 12)}<input id="renameInput" value="${esc(title)}" aria-label="Listenname" maxlength="80"></label><button class="btn primary" type="submit">OK</button></form>`
    : `<div class="add-row">
        <form class="add" id="addForm">${icon('plus', 12)}<input id="addInput" placeholder="${v === 'today' ? 'Aufgabe für heute' : 'Aufgabe hinzufügen'}" aria-label="Neue Aufgabe" aria-describedby="addHint" autocomplete="off" enterkeyhint="done" maxlength="500"><kbd>ENTER</kbd></form>
        <button class="sq play" data-act="focus" aria-label="Fokus-Modus starten" title="Fokus: eine Aufgabe nach der anderen"${open.length ? '' : ' disabled'}>${icon('play', 13)}</button>
        ${smart ? '' : `<button class="sq" data-act="sheet-menu" aria-label="Optionen für ${esc(title)}">${icon('dots', 16)}</button>`}
      </div>`;
  const hint = `<p class="add-hint pxbox" id="addHint">Tipp: <b>!1</b> <b>!2</b> <b>!3</b> setzt die Priorität, <b>@heute</b>, <b>@morgen</b> oder <b>@fr</b> den Tag.</p>`;

  const draggable = true;
  let rows = '';
  open.forEach((t, i) => {
    rows += taskRow(t, { showList: smart, draggable, num: i + 1, next: i === 0 });
    if (!smart) for (const c of childrenOf(t.id).filter((c) => !c.completed)) rows += taskRow(c, { isSub: true });
  });

  const showDone = !!settings.showDone[v];
  const empty = !open.length
    ? `<div class="empty-state">${icon('trophy', 32)}<p><strong>${done.length ? 'Alles erledigt!' : 'Noch nichts hier'}</strong></p><p>${v === 'today' ? 'Heute ist nichts fällig. Plane im Tab „Woche“ oder schreib oben etwas rein.' : 'Schreib oben deine erste Aufgabe rein und drück Enter.'}</p></div>`
    : '';

  const banner = !session ? `<button class="banner" data-act="settings">${icon('lock', 12)}<span>Anmelden, damit deine Aufgaben gesichert sind</span>${icon('right', 8)}</button>` : '';
  const resetSmart = smart && mode === 'manual' ? `<button class="linkbtn" data-act="smart-prio">Nach Priorität</button>` : '';
  const intro = isModern() && !(ui.renaming && !smart) ? `${heroHtml(v, open)}${v === 'today' ? dayStripHtml() : ''}` : '';
  return `${banner}${intro}<div class="top">${tabsHtml(v)}${addRow}<div class="sub-head"><span>${sub}${resetSmart ? ' ' : ''}${resetSmart}</span>${overdue ? `<span class="warn">${overdue} überfällig</span>` : ''}</div>${ui.renaming && !smart ? '' : hint}</div>
    ${empty}
    <ul class="tasks" id="openList">${rows}</ul>
    ${done.length ? `<button class="done-toggle" data-act="toggle-done" aria-expanded="${showDone}">${icon('right', 8)} Erledigt (${done.length})</button>
      ${showDone ? `<ul class="tasks">${done.map((t) => taskRow(t, { doneList: true })).join('')}</ul>` : ''}` : ''}`;
}

function taskRow(t, { showList = false, isSub = false, draggable = false, doneList = false, num = 0, next = false, compact = false } = {}) {
  const d = dueInfo(t.due);
  const subs = !isSub && !doneList ? childrenOf(t.id) : [];
  const meta = [];
  if (!isSub && PRIO[t.priority] && !isModern()) meta.push(`<span class="chip prio ${PRIO[t.priority].cls}">${icon('flag', 9)}${PRIO[t.priority].label}</span>`);
  if (d && !t.completed && !compact) meta.push(`<span class="chip ${d.cls}">${icon('cal', 10)}${d.label}</span>`);
  if (d && !t.completed && compact && d.cls === 'overdue') meta.push(`<span class="chip overdue">${icon('cal', 10)}${d.label}</span>`);
  if (subs.length) meta.push(`<span class="chip">${icon('sub', 9)}${subs.filter((s) => s.completed).length}/${subs.length}</span>`);
  if (showList && listById(t.list_id)) meta.push(`<span class="chip">${icon('list', 9)}${esc(listById(t.list_id).title)}</span>`);
  if (doneList && t.parent_id && taskById(t.parent_id)) meta.push(`<span class="chip">${icon('sub', 9)}${esc(taskById(t.parent_id).title)}</span>`);
  const r = game.rewardFor(t);
  const bang = isModern() && !isSub && PRIO[t.priority] && !t.completed ? `<span class="m-bang ${PRIO[t.priority].cls}" aria-label="Priorität ${PRIO[t.priority].label}">${'!'.repeat(4 - t.priority)}</span> ` : '';
  const title = bang + (t.title ? esc(t.title) : '<span style="color:var(--muted)">Ohne Titel</span>');
  const cls = ['task',
    t.completed && 'done', isSub && 'is-sub', compact && 'compact', next && !t.completed && 'next',
    !t.completed && PRIO[t.priority] && PRIO[t.priority].cls,
    !t.completed && t.starred && 'starred', ui.justMoved === t.id && 'settled'].filter(Boolean).join(' ');
  return `<li class="${cls}" data-id="${t.id}"${draggable ? ' data-drag="1"' : ''}>
    ${draggable ? `<span class="grip" title="Ziehen zum Verschieben">${icon('grip', 9)}</span>` : ''}
    ${num ? `<span class="t-num" aria-hidden="true">${next ? `${icon('play', 6)} ` : ''}${num}</span>` : ''}
    <button class="cb" data-act="toggle" aria-label="${t.completed ? 'Wieder öffnen' : 'Erledigen'}: ${esc(t.title)}" aria-pressed="${t.completed}">${icon('check', 12)}</button>
    <div class="t-main">
      <div class="t-title">${title}</div>
      ${t.notes && !compact ? `<div class="t-notes">${esc(t.notes)}</div>` : ''}
      <div class="t-meta">${meta.join('')}</div>
    </div>
    <div class="t-side">
      ${t.completed ? '' : `<span class="t-xp" title="XP beim Erledigen">+${r.xp}XP</span>`}
      ${isSub || t.parent_id || compact ? '' : `<button class="star${t.starred ? ' on' : ''}" data-act="star" aria-pressed="${t.starred}" aria-label="${t.starred ? 'Markierung entfernen' : 'Markieren'}">${icon(t.starred ? 'star' : 'starO', 14)}</button>`}
    </div>
  </li>`;
}

// ---------- Wochenplan ----------
const DAY_NAMES = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag', 'Sonntag'];
const DAY_SHORT = ['Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa', 'So'];

function miniTower(day, open, isToday) {
  const evs = eventsOn(day);
  const MAX = 12;
  const doneB = evs.slice(-MAX).map((e) => `<i style="background:${brickColor(e)}"></i>`).join('');
  const openB = open.slice(0, Math.max(0, MAX - Math.min(evs.length, MAX))).map((t) => `<i class="open" style="--c:${PRIO[t.priority]?.color || 'var(--muted)'}"></i>`).join('');
  return `<span class="mini-tower${isToday ? ' is-today' : ''}"><span class="bricks">${doneB}${openB}</span></span>`;
}

function weekHtml(wide) {
  const start = weekStart(ui.weekOffset);
  const days = [...Array(7)].map((_, i) => game.addDays(start, i));
  const end = days[6];
  const t0 = today();
  const openTop = S.tasks.filter((t) => !t.completed && !t.parent_id);
  const byDay = (d) => sortTasks(openTop.filter((t) => t.due === d), 'priority');
  const overdue = ui.weekOffset === 0 ? sortTasks(openTop.filter((t) => t.due && t.due < start), 'date') : [];
  const backlog = sortTasks(openTop.filter((t) => !t.due), 'priority');
  const doneWeek = S.xp_events.filter((e) => { const d = game.dayOf(e.created_at); return d >= start && d <= end; }).length;
  const planned = openTop.filter((t) => t.due && t.due >= start && t.due <= end).length;
  const xpWeek = S.xp_events.filter((e) => { const d = game.dayOf(e.created_at); return d >= start && d <= end; }).reduce((s, e) => s + e.xp, 0);

  const head = `<div class="week-head">
      <button class="iconbtn" data-act="week-prev" aria-label="Vorherige Woche">${icon('back', 12)}</button>
      <div class="week-title"><b>KW ${isoWeek(start)}</b><span>${fmtDay(start, { day: 'numeric', month: 'short' })} bis ${fmtDay(end, { day: 'numeric', month: 'short' })}</span></div>
      <button class="iconbtn" data-act="week-next" aria-label="Nächste Woche" style="transform:scaleX(-1)">${icon('back', 12)}</button>
      ${ui.weekOffset !== 0 ? `<button class="btn small ghost" data-act="week-today">Diese Woche</button>` : ''}
      ${storage.isExtension && !FULL ? `<button class="iconbtn" data-act="week-big" aria-label="Wochenplan groß im Tab öffnen" title="Groß öffnen">${icon('expand', 14)}</button>` : ''}
    </div>`;

  const summary = `<div class="week-sum">
      <div class="week-stats">
        <div><b>${doneWeek}</b><span>erledigt</span></div>
        <div><b>${planned}</b><span>noch geplant</span></div>
        <div><b>${xpWeek}</b><span>XP diese Woche</span></div>
      </div>
      <div class="week-towers" role="img" aria-label="Erledigte und geplante Aufgaben pro Tag">
        ${days.map((d, i) => `<button class="wt${d === t0 ? ' is-today' : ''}" data-act="day-jump" data-day="${d}" aria-label="${DAY_NAMES[i]}">${miniTower(d, byDay(d), d === t0)}<small>${DAY_SHORT[i]}</small></button>`).join('')}
      </div>
    </div>`;

  const addForm = (d) => ui.weekAddDay === d
    ? `<form class="add week-add" id="weekAddForm" data-day="${d}">${icon('plus', 10)}<input id="weekAddInput" placeholder="Aufgabe für ${d ? fmtDay(d, { weekday: 'long' }) : 'später'}" aria-label="Neue Aufgabe" autocomplete="off" maxlength="500"></form>`
    : '';

  const dayCol = (d, i) => {
    const list = byDay(d);
    const doneN = eventsOn(d).length;
    const isT = d === t0, past = d < t0;
    return `<section class="day dropday${isT ? ' is-today' : ''}${past ? ' past' : ''}" data-day="${d}" id="day-${d}">
      <header class="day-head">
        <span class="dname">${wide ? DAY_SHORT[i] : DAY_NAMES[i]}</span><span class="ddate">${fmtDay(d, { day: 'numeric', month: 'numeric' })}</span>
        ${isT ? '<span class="chip today">Heute</span>' : ''}
        <span class="dcount">${doneN ? `<span class="ddone" title="${doneN} erledigt">${icon('check', 8)}${doneN}</span>` : ''}${list.length ? `<span title="${list.length} offen">${list.length}${wide ? '' : ' offen'}</span>` : ''}</span>
        <button class="day-add" data-act="week-add" data-day="${d}" aria-label="Aufgabe für ${DAY_NAMES[i]} hinzufügen">${icon('plus', 9)}</button>
      </header>
      ${addForm(d)}
      <ul class="tasks day-tasks">${list.map((t) => taskRow(t, { compact: true, draggable: true, showList: wide ? false : S.lists.length > 1 })).join('')}</ul>
      ${!list.length && ui.weekAddDay !== d ? `<p class="day-empty">${past ? (doneN ? 'Geschafft' : 'Frei') : 'Hierher ziehen oder + tippen'}</p>` : ''}
    </section>`;
  };

  const backlogSec = `<section class="day backlog dropday" data-day="">
      <header class="day-head">
        <button class="bl-toggle" data-act="toggle-backlog" aria-expanded="${!!settings.showBacklog}">${icon('right', 7)}<span class="dname">Ungeplant</span></button>
        <span class="dcount"><span>${backlog.length}</span></span>
        <button class="day-add" data-act="week-add" data-day="" aria-label="Ungeplante Aufgabe hinzufügen">${icon('plus', 9)}</button>
      </header>
      ${addForm('')}
      ${settings.showBacklog || wide ? `<ul class="tasks day-tasks">${backlog.map((t) => taskRow(t, { compact: true, draggable: true, showList: S.lists.length > 1 })).join('')}</ul>
      ${backlog.length ? '' : '<p class="day-empty">Alles eingeplant</p>'}` : ''}
    </section>`;

  const overdueSec = overdue.length ? `<section class="day overdue-sec">
      <header class="day-head"><span class="dname">Überfällig</span><span class="dcount"><span class="warn">${overdue.length}</span></span></header>
      <ul class="tasks day-tasks">${overdue.map((t) => taskRow(t, { compact: true, draggable: true, showList: S.lists.length > 1 })).join('')}</ul>
    </section>` : '';

  const banner = !session ? `<button class="banner" data-act="settings">${icon('lock', 12)}<span>Anmelden, damit deine Aufgaben gesichert sind</span>${icon('right', 8)}</button>` : '';
  const hint = `<p class="week-hint">Ziehe Aufgaben auf einen Tag, um sie einzuplanen.</p>`;
  if (wide) {
    return `<div class="top">${tabsHtml('week')}</div>${banner}
      ${head}${summary}${hint}
      <div class="week-board">
        <div class="board-side">${overdueSec}${backlogSec}</div>
        <div class="board-days">${days.map(dayCol).join('')}</div>
      </div>`;
  }
  return `<div class="top">${tabsHtml('week')}</div>${banner}
    ${head}${summary}${hint}
    <div class="week-list">${overdueSec}${days.map(dayCol).join('')}${backlogSec}</div>`;
}

// ---------- Fokus-Modus ----------
function focusQueue() {
  const v = ui.focusView || currentView();
  const q = queueFor(v);
  // Übersprungene ans Ende
  const skip = ui.focusSkip.filter((id) => q.some((t) => t.id === id));
  return [...q.filter((t) => !skip.includes(t.id)), ...skip.map(taskById).filter(Boolean)];
}

function focusHtml() {
  const q = focusQueue();
  const t = q[0];
  const v = ui.focusView || currentView();
  const name = v === 'today' || v === 'week' ? 'Heute' : v === 'starred' ? 'Markiert' : listById(v)?.title || '';
  const doneToday = eventsOn(today()).length;
  const bricks = eventsOn(today()).slice(-30).map((e) => `<i style="background:${brickColor(e)}"></i>`).join('');
  const pile = `<div class="focus-pile"><span class="pile">${bricks || '<em>Noch kein Stein</em>'}</span><span class="pile-n"><b>${doneToday}</b> heute geschafft</span></div>`;
  const bar = `<div class="page-bar"><button class="iconbtn" data-act="back" aria-label="Fokus beenden">${icon('back', 14)}</button><h2>Fokus: ${esc(name)}</h2><span class="focus-left">${q.length ? `${q.length} übrig` : ''}</span></div>`;
  if (!t) {
    return `<div class="page focus">${bar}
      <div class="focus-card done-all pxbox">${icon('trophy', 40)}<h3>Alles geschafft!</h3><p>Die Liste ist leer. Gönn dir eine Pause.</p></div>
      ${pile}
      <button class="btn primary complete-big" data-act="back">Zurück zur Liste</button></div>`;
  }
  const r = game.rewardFor(t, { combo: game.comboAt(S.xp_events) });
  const d = dueInfo(t.due);
  const subs = childrenOf(t.id);
  const nextUp = q.slice(1, 4);
  return `<div class="page focus">${bar}
    <article class="focus-card ${PRIO[t.priority]?.cls || ''}${t.starred ? ' starred' : ''}" data-id="${t.id}">
      <div class="t-meta">${PRIO[t.priority] ? `<span class="chip prio ${PRIO[t.priority].cls}">${icon('flag', 9)}${PRIO[t.priority].label}</span>` : ''}${d ? `<span class="chip ${d.cls}">${icon('cal', 10)}${d.label}</span>` : ''}${listById(t.list_id) ? `<span class="chip">${icon('list', 9)}${esc(listById(t.list_id).title)}</span>` : ''}</div>
      <h3 class="focus-title">${esc(t.title || 'Ohne Titel')}</h3>
      ${t.notes ? `<p class="focus-notes">${esc(t.notes)}</p>` : ''}
      ${subs.length ? `<ul class="subtasks">${subs.map((c) => `<li data-id="${c.id}" class="${c.completed ? 'done' : ''}"><button class="cb${c.completed ? ' on' : ''}" data-act="sub-toggle" aria-pressed="${c.completed}" aria-label="Teilaufgabe erledigen">${icon('check', 10)}</button><span class="sub-title">${esc(c.title)}</span></li>`).join('')}</ul>` : ''}
      <button class="btn primary focus-done" data-act="focus-done">${icon('check', 14)} Erledigt <span class="xp-hint">+${r.xp} XP${r.comboBonus ? `, Kombo ×${game.comboAt(S.xp_events)}` : ''}</span></button>
      <div class="row focus-more">
        <button class="btn small ghost" data-act="focus-skip">${icon('skip', 10)} Überspringen</button>
        <button class="btn small ghost" data-act="focus-later">${icon('cal', 10)} Morgen</button>
        <button class="btn small ghost" data-act="open" data-id="${t.id}">Bearbeiten</button>
      </div>
    </article>
    ${nextUp.length ? `<div class="focus-next"><span class="lbl">Danach</span>${nextUp.map((n, i) => `<div class="fn"><span class="t-num">${i + 2}</span>${esc(n.title || 'Ohne Titel')}${PRIO[n.priority] ? `<span class="dot-p ${PRIO[n.priority].cls}"></span>` : ''}</div>`).join('')}</div>` : ''}
    ${pile}
  </div>`;
}

// ---------- Detail ----------
function detailHtml() {
  const t = taskById(ui.detailId);
  if (!t) { ui.screen = 'main'; return mainHtml(); }
  const isSub = !!t.parent_id;
  const r = game.rewardFor(t);
  const created = new Date(t.created_at).toLocaleDateString('de-DE', { day: 'numeric', month: 'long', year: 'numeric' });
  const parent = isSub ? taskById(t.parent_id) : null;
  const canMove = !isSub && !t.completed;
  return `<div class="page">
    <div class="page-bar">
      <button class="iconbtn" data-act="back" aria-label="Zurück">${icon('back', 14)}</button>
      <h2>${isSub ? 'Teilaufgabe' : 'Aufgabe'}</h2>
      <button class="iconbtn danger" data-act="delete-task" aria-label="Aufgabe löschen">${icon('trash', 14)}</button>
    </div>
    ${parent ? `<p class="sub-head" style="padding:0 0 8px">Gehört zu <a href="#" data-act="open" data-id="${parent.id}" style="color:inherit">${esc(parent.title || 'Ohne Titel')}</a></p>` : ''}
    <textarea class="title-input" id="dTitle" rows="1" placeholder="Titel" aria-label="Titel">${esc(t.title)}</textarea>
    ${isSub ? '' : `<div class="field" id="dPrioWrap">${prioFieldHtml(t)}</div>`}
    <label class="field"><span>Notizen</span><textarea class="textarea" id="dNotes" placeholder="Details hinzufügen">${esc(t.notes)}</textarea></label>
    <div class="field" id="dDueWrap">${dueFieldHtml(t)}</div>
    ${canMove ? `<div class="field"><span>Reihenfolge in der Liste</span><div class="quick">
      <button class="btn small ghost" data-act="move-top" type="button">${icon('up', 9)} Als Nächstes</button>
      <button class="btn small ghost" data-act="move-up" type="button">${icon('up', 9)} Hoch</button>
      <button class="btn small ghost" data-act="move-down" type="button">${icon('downArrow', 9)} Runter</button>
      <button class="btn small ghost" data-act="move-bottom" type="button">Ans Ende</button></div></div>` : ''}
    ${isSub ? '' : `<div id="dStarWrap">${starRowHtml(t)}</div>
    <label class="field"><span>Liste</span><select class="select" id="dList">${sortedLists().map((l) => `<option value="${l.id}"${l.id === t.list_id ? ' selected' : ''}>${esc(l.title)}</option>`).join('')}</select></label>
    <div class="field"><span>Teilaufgaben</span>
      <ul class="subtasks" id="dSubs">${subsHtml(t)}</ul>
      <form class="add" id="subForm" style="margin:0">${icon('plus', 12)}<input id="subInput" placeholder="Teilaufgabe hinzufügen" aria-label="Neue Teilaufgabe" autocomplete="off"></form>
    </div>`}
    <div id="dToggleWrap">${toggleBtnHtml(t, r)}</div>
    <div class="meta-line">Erstellt am ${created}</div>
  </div>`;
}
const prioFieldHtml = (t) => `<span>Priorität <em class="xp-hint">(Hoch +10 XP, Mittel +5, Niedrig +2)</em></span><div class="prio-seg" role="radiogroup" aria-label="Priorität">
    ${[[0, 'Keine'], [1, 'Hoch'], [2, 'Mittel'], [3, 'Niedrig']].map(([p, l]) => `<button type="button" role="radio" class="p${p}" data-prio="${p}" aria-checked="${(t.priority || 0) === p}" title="${p ? `+${game.PRIO_BONUS[p]} XP` : 'Keine Priorität'}">${p ? icon('flag', 9) : ''}${l}</button>`).join('')}
  </div>`;
const dueFieldHtml = (t) => `<span>Tag</span>
  <input type="date" class="input" id="dDue" value="${t.due || ''}" aria-label="Datum">
  <div class="quick">
    <button class="btn small ghost" data-due="0" type="button">Heute</button>
    <button class="btn small ghost" data-due="1" type="button">Morgen</button>
    <button class="btn small ghost" data-due="7" type="button">In einer Woche</button>
    ${t.due ? '<button class="btn small ghost" data-due="none" type="button">Ohne Datum</button>' : ''}
  </div>`;
const starRowHtml = (t) => `<button class="toggle-row${t.starred ? ' on' : ''}" data-act="d-star" aria-pressed="${t.starred}">${icon(t.starred ? 'star' : 'starO', 16)}<span><b>${t.starred ? 'Markiert' : 'Markieren'}</b><small class="xp-hint">Bringt doppelte XP</small></span></button>`;
const toggleBtnHtml = (t, r) => `<button class="btn ${t.completed ? 'ghost' : 'primary'} complete-big" data-act="d-toggle">${t.completed ? 'Wieder öffnen' : `${icon('check', 12)} Erledigen <span class="xp-hint">(+${r.xp} XP)</span>`}</button>`;
const subsHtml = (t) => childrenOf(t.id).map((c) => `<li data-id="${c.id}" class="${c.completed ? 'done' : ''}">
    <button class="cb${c.completed ? ' on' : ''}" data-act="sub-toggle" aria-label="${c.completed ? 'Wieder öffnen' : 'Erledigen'}" aria-pressed="${c.completed}">${icon('check', 10)}</button>
    <input class="sub-title" id="sub-${c.id}" value="${esc(c.title)}" aria-label="Teilaufgabe">
    <button class="iconbtn" data-act="sub-del" aria-label="Teilaufgabe löschen" style="width:28px;height:28px">${icon('close', 10)}</button>
  </li>`).join('');

function renderDetailParts() {
  const t = taskById(ui.detailId);
  if (!t) { ui.screen = 'main'; $('#screen').innerHTML = mainHtml(); return; }
  const a = document.activeElement?.id;
  if (a !== 'dDue' && $('#dDueWrap')) $('#dDueWrap').innerHTML = dueFieldHtml(t);
  if ($('#dPrioWrap')) $('#dPrioWrap').innerHTML = prioFieldHtml(t);
  if ($('#dStarWrap')) $('#dStarWrap').innerHTML = starRowHtml(t);
  if ($('#dToggleWrap')) $('#dToggleWrap').innerHTML = toggleBtnHtml(t, game.rewardFor(t));
  if (!a?.startsWith('sub-') && $('#dSubs')) $('#dSubs').innerHTML = subsHtml(t);
}

// ---------- Einstellungen ----------
function loginCardHtml(msg, c) {
  return `<div class="card"><h3>Anmelden</h3>
      <p>Melde dich an, dann sind deine Aufgaben gesichert und auf jedem Gerät gleich. Neu hier? Gib E-Mail und ein Passwort ein und tippe auf „Konto erstellen“.</p>
      <form id="pwForm">
        <label class="field"><span>E-Mail</span><input class="input" id="authEmail" type="email" autocomplete="email" required value="${esc(ui.lastEmail || '')}"></label>
        <label class="field"><span>Passwort</span><input class="input" id="authPw" type="password" autocomplete="current-password" minlength="6" required placeholder="mindestens 6 Zeichen"></label>
        ${msg}
        <div class="row"><button class="btn primary" type="submit" data-mode="login"${ui.busy ? ' disabled' : ''}>Anmelden</button>
        <button class="btn ghost" type="submit" data-mode="signup"${ui.busy ? ' disabled' : ''}>Konto erstellen</button></div>
      </form></div>
    <details class="card adv"><summary>Eigenen Supabase-Server verwenden</summary>
      <p style="margin-top:10px">Nur nötig, wenn du ein anderes Supabase-Projekt nutzen willst. Leer lassen für den Standard-Server.</p>
      <form id="cfgForm">
        <label class="field"><span>Projekt-URL</span><input class="input" id="cfgUrl" type="url" placeholder="https://xyz.supabase.co" value="${esc(ui.customCfg ? c.url : '')}"></label>
        <label class="field"><span>Publishable Key</span><input class="input" id="cfgKey" placeholder="sb_publishable_…" value="${esc(ui.customCfg ? c.key : '')}"></label>
        <div class="row"><button class="btn small" type="submit">Speichern</button><button class="btn small ghost" type="button" data-act="copy-sql">SQL-Schema kopieren</button></div>
      </form>
    </details>`;
}

function settingsHtml() {
  const st = status?.state || 'off';
  const label = { ok: 'Synchronisiert', syncing: 'Synchronisiere…', offline: 'Offline, Änderungen werden später gesendet', auth: 'Anmeldung abgelaufen', error: 'Fehler beim Synchronisieren', off: 'Nur auf diesem Gerät' }[st];
  const when = status?.at && st === 'ok' ? `, ${new Date(status.at).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })}` : '';
  const pending = S.outbox.length ? ` (${S.outbox.length} ausstehend)` : '';
  const c = config || {};
  const msg = ui.authMsg ? `<p role="alert" style="color:${ui.authMsg.ok ? 'var(--green)' : 'var(--red)'}">${esc(ui.authMsg.text)}</p>` : '';
  const syncCard = session
    ? `<div class="card"><h3>Synchronisation</h3>
        <p class="status"><span class="dot ${st}"></span>${label}${when}${pending}</p>
        ${status?.message && st !== 'ok' ? `<p>${esc(status.message)}</p>` : ''}
        <p>Angemeldet als <strong style="color:var(--text)">${esc(session.user?.email || '')}</strong>. Deine Aufgaben liegen sicher in der Datenbank.</p>
        ${msg}
        <div class="row"><button class="btn primary small" data-act="sync-now"${ui.busy ? ' disabled' : ''}>${icon('sync', 12)} Jetzt synchronisieren</button><button class="btn ghost small" data-act="logout">Abmelden</button></div>
      </div>`
    : loginCardHtml(msg, c);

  const seg = (val, txt) => `<button data-theme-set="${val}" aria-pressed="${settings.theme === val}">${txt}</button>`;
  const sw = (key, title, sub) => `<div class="switch-row"><span>${title}${sub ? `<small>${sub}</small>` : ''}</span><button class="sw" role="switch" data-switch="${key}" aria-checked="${!!settings[key]}" aria-label="${title}"></button></div>`;

  return `<div class="page">
    <div class="page-bar"><button class="iconbtn" data-act="back" aria-label="Zurück">${icon('back', 14)}</button><h2>Einstellungen</h2></div>
    ${syncCard}
    <div class="card"><h3>Darstellung</h3>
      <div class="switch-row"><span>Farbschema</span><span class="seg">${seg('auto', 'Auto')}${seg('dark', 'Dunkel')}${seg('light', 'Hell')}</span></div>
      <div class="switch-row"><span>Ansicht<small>Kompakt: ruhige Liste. Modern: klar und ruhig wie bei Apple. Spiel: Pixel-Welt.</small></span><span class="seg"><button data-layout-set="clean" aria-pressed="${settings.layout === 'clean'}">Kompakt</button><button data-layout-set="modern" aria-pressed="${settings.layout === 'modern'}">Modern</button><button data-layout-set="game" aria-pressed="${settings.layout === 'game'}">Spiel</button></span></div>
      ${isModern() ? '' : sw('hudOpen', 'Große Szene oben', 'Sonst nur die schmale Leiste mit laufendem Held')}
      ${sw('game', 'Spielmodus', 'XP, Level, Turm, Streak und Erfolge anzeigen')}
      ${sw('sound', 'Sounds', 'Kurze 8-Bit-Töne beim Abhaken und Level-Up')}
      <div class="switch-row"><span>Tagesziel<small>Aufgaben pro Tag. Erreichst du es, bekommst du ein Herz zurück.</small></span><input class="input num" id="goalInput" type="number" min="1" max="20" value="${Number(settings.goal) || 3}"></div>
    </div>
    ${storage.isExtension ? `<div class="card"><h3>Extension</h3>
      ${sw('badge', 'Zähler am Icon', 'Zeigt, wie viele Aufgaben heute fällig oder überfällig sind')}

      <p style="margin:8px 0 0">Tastenkürzel zum Öffnen: <strong style="color:var(--text)">Alt+Shift+T</strong>. Ändern kannst du es unter chrome://extensions/shortcuts. Markierten Text kannst du per Rechtsklick als Aufgabe speichern.</p>
    </div>` : ''}
    <div class="card"><h3>Tastatur</h3>
      <p style="margin:0">Mit der Maus über einer Aufgabe: <b>1</b>, <b>2</b>, <b>3</b> setzt die Priorität, <b>0</b> entfernt sie. <b>Alt+↑</b> und <b>Alt+↓</b> verschieben die Aufgabe. <b>N</b> springt ins Eingabefeld, <b>F</b> startet den Fokus-Modus.</p>
    </div>
    <div class="card"><h3>Daten</h3>
      <p>Sicherung als JSON-Datei, zum Aufbewahren oder Umziehen.</p>
      <div class="row"><button class="btn small" data-act="export">Exportieren</button><label class="btn small ghost">Importieren<input type="file" id="importFile" accept="application/json,.json" hidden></label></div>
    </div>
  </div>`;
}

function trophiesHtml() {
  const s = currentStats();
  const have = new Set(game.unlocked(s));
  return `<div class="page">
    <div class="page-bar"><button class="iconbtn" data-act="back" aria-label="Zurück">${icon('back', 14)}</button><h2>Erfolge</h2></div>
    <div class="card">
      <div class="big-level"><canvas id="bigHero" aria-hidden="true"></canvas>
        <div style="flex:1"><h3>Level ${s.level.level}: ${s.level.title}</h3><div class="xp-num" style="color:var(--muted)">${s.level.into}/${s.level.need} XP bis Level ${s.level.level + 1}</div>
        <div class="xpbar" id="bigBar">${'<i></i>'.repeat(12)}</div></div>
      </div>
      <div class="stat-grid">
        <div><b>${s.total}</b><span>XP gesamt</span></div>
        <div><b>${s.count}</b><span>Erledigt</span></div>
        <div><b>${s.bestDay}</b><span>Bester Tag</span></div>
        <div><b>${s.bestStreak}</b><span>Bester Streak</span></div>
        <div><b>×${s.maxCombo}</b><span>Beste Kombo</span></div>
        <div><b>${s.hearts}/${s.maxHearts}</b><span>Herzen</span></div>
      </div>
    </div>
    <div class="card"><h3>Streak, Tagesziel und Herzen</h3>
      <p style="margin:0 0 8px"><b style="color:var(--text)">Streak:</b> Jeder Tag, an dem du mindestens eine Aufgabe erledigst, zählt. Gerade läuft er seit ${s.streak} ${s.streak === 1 ? 'Tag' : 'Tagen'}, dein bester war ${s.bestStreak}.</p>
      <p style="margin:0 0 8px"><b style="color:var(--text)">Tagesziel:</b> Der Ring füllt sich mit jeder erledigten Aufgabe. Bei ${s.goal} ist er voll. Das Ziel stellst du in den Einstellungen ein.</p>
      <p style="margin:0"><b style="color:var(--text)">Herzen sind deine Leben:</b> Du hast höchstens ${s.maxHearts}. Erledigst du an einem Tag gar nichts, kostet das ein Herz und dein Streak bleibt. Ohne Herzen reißt er. An jedem Tag, an dem du dein Tagesziel erreichst, bekommst du ein Herz zurück.${s.savedDays.length ? ` Bisher haben Herzen deinen Streak ${s.savedDays.length}× gerettet.` : ''}</p>
    </div>
    <div class="card"><h3>So bekommst du XP</h3>
      <p style="margin:0 0 8px">Aufgabe 10 XP, Teilaufgabe 5 XP. Priorität Hoch +10, Mittel +5, Niedrig +2. Markiert: doppelt. Bis zum geplanten Tag erledigt: +5. Wieder geöffnet: Die XP werden abgezogen.</p>
      <p style="margin:0 0 8px"><b style="color:var(--text)">Kombo:</b> Erledigst du die nächste Aufgabe innerhalb von 10 Minuten, steigt die Kombo und jede Aufgabe bringt +2 XP mehr (bis +10).</p>
      <p style="margin:0">Jede erledigte Aufgabe legt einen Stein auf deinen Turm, die Farbe zeigt die Priorität. Dein Held steht oben drauf. Um Mitternacht beginnt ein neuer Turm. Schwert ab Level 3, Umhang ab 5, Helm ab 8, Krone ab 12.</p>
    </div>
    <div class="badges">${game.ACHIEVEMENTS.map((a) => `<div class="badge${have.has(a.id) ? '' : ' locked'}">
        <span class="ic">${icon(have.has(a.id) ? a.icon : 'lock', 16)}</span><b>${a.name}</b><small>${a.desc}</small></div>`).join('')}</div>
  </div>`;
}

// ---------- Menü ----------
function renderSheet() {
  const o = $('#overlay');
  if (!ui.sheet) { o.innerHTML = ''; return; }
  const v = currentView();
  let body = '';
  if (ui.sheet === 'menu') {
    const mode = settings.sort[v] || 'manual';
    const doneCount = S.tasks.filter((t) => t.list_id === v && t.completed).length;
    const last = S.lists.length <= 1;
    const opt = (m, ic, label) => `<button class="sheet-item${mode === m ? ' active' : ''}" data-sort="${m}" role="menuitemradio" aria-checked="${mode === m}">${icon(ic, 12)}<span>${label}</span></button>`;
    body = `<div class="sheet-label">Sortieren</div>
      ${opt('manual', 'grip', 'Meine Reihenfolge (zum Abarbeiten)')}${opt('priority', 'flag', 'Nach Priorität')}${opt('date', 'cal', 'Nach Datum')}
      ${mode !== 'manual' ? `<button class="sheet-item" data-act="apply-order" role="menuitem">${icon('grip', 12)}<span>Diese Sortierung als Reihenfolge übernehmen</span></button>` : ''}
      <hr>
      <button class="sheet-item" data-act="rename" role="menuitem">${icon('note', 12)}<span>Liste umbenennen</span></button>
      <button class="sheet-item" data-act="clear-done" role="menuitem"${doneCount ? '' : ' disabled style="opacity:.5"'}>${icon('check', 12)}<span>Erledigte löschen</span><span class="count">${doneCount || ''}</span></button>
      <button class="sheet-item warn" data-act="delete-list" role="menuitem"${last ? ' disabled style="opacity:.5" title="Die letzte Liste kann nicht gelöscht werden"' : ''}>${icon('trash', 12)}<span>${ui.confirmDelete ? 'Nochmal tippen zum Löschen' : 'Liste löschen'}</span></button>`;
  }
  o.innerHTML = `<div class="scrim" data-act="close-sheet"></div><div class="sheet" role="menu">${body}</div>`;
}

// ---------- Aktionen ----------
async function addTask(raw, { day } = {}) {
  const v = currentView();
  const q = parseQuick(raw);
  if (!q.title) return;
  const listId = isSmart(v) ? sortedLists()[0].id : v;
  const top = S.tasks.filter((t) => t.list_id === listId && !t.parent_id);
  // Neue Aufgaben ans Ende der Warteschlange: so bleibt deine Abarbeitungs-Reihenfolge stabil
  const position = top.length ? Math.max(...top.map((t) => t.position)) + 1024 : 0;
  let due = q.due;
  if (!due && day !== undefined) due = day || null;
  if (!due && v === 'today') due = today();
  const row = store.newTask({ list_id: listId, title: q.title, position, due, priority: q.priority, starred: v === 'starred' });
  await commit([{ type: 'upsert', table: 'tasks', row }]);
  const extras = [q.priority && `Priorität ${PRIO[q.priority].label}`, q.due && dueInfo(q.due)?.label].filter(Boolean);
  if (extras.length) toast(`Hinzugefügt: ${extras.join(', ')}`, { ms: 2000 });
}

async function addSubtask(parent, title) {
  const kids = childrenOf(parent.id);
  const position = kids.length ? Math.max(...kids.map((t) => t.position)) + 1024 : 0;
  await commit([{ type: 'upsert', table: 'tasks', row: store.newTask({ list_id: parent.list_id, parent_id: parent.id, title, position }) }]);
}

async function updateTask(id, fields) {
  const t = taskById(id);
  if (!t) return;
  await commit([{ type: 'upsert', table: 'tasks', row: { ...t, ...fields, updated_at: store.nowIso() } }]);
}

// Reihenfolge: in der manuellen Liste nach oben/unten
async function moveTask(id, how) {
  const t = taskById(id);
  if (!t || t.parent_id) return;
  const arr = S.tasks.filter((x) => x.list_id === t.list_id && !x.parent_id && !x.completed).sort((a, b) => a.position - b.position);
  const i = arr.findIndex((x) => x.id === id);
  let pos = t.position;
  if (how === 'top') pos = arr.length ? arr[0].position - 1024 : 0;
  else if (how === 'bottom') pos = arr.length ? arr[arr.length - 1].position + 1024 : 0;
  else if (how === 'up' && i > 0) pos = i > 1 ? (arr[i - 2].position + arr[i - 1].position) / 2 : arr[i - 1].position - 1024;
  else if (how === 'down' && i < arr.length - 1) pos = i < arr.length - 2 ? (arr[i + 1].position + arr[i + 2].position) / 2 : arr[i + 1].position + 1024;
  else return;
  const v = currentView();
  if (!isSmart(v) && (settings.sort[v] || 'manual') !== 'manual') { settings.sort = { ...settings.sort, [v]: 'manual' }; saveSettings(); }
  await updateTask(id, { position: pos });
}

async function applyOrder(v) {
  const arr = sortTasks(S.tasks.filter((t) => t.list_id === v && !t.parent_id && !t.completed), settings.sort[v] || 'manual');
  const ops = arr.map((t, i) => ({ type: 'upsert', table: 'tasks', row: { ...t, position: i * 1024, updated_at: store.nowIso() } }));
  settings.sort = { ...settings.sort, [v]: 'manual' }; saveSettings();
  ui.sheet = null;
  await commit(ops);
  toast('Reihenfolge übernommen. Ziehe Aufgaben, um sie umzusortieren.', { ms: 3000 });
}

async function toggleTask(id, rowEl) {
  const t = taskById(id);
  if (!t) return;
  const now = store.nowIso();
  if (t.completed) {
    const ops = [{ type: 'upsert', table: 'tasks', row: { ...t, completed: false, completed_at: null, updated_at: now } }];
    const ev = S.xp_events.find((e) => e.task_id === t.id);
    if (ev) ops.push({ type: 'delete', table: 'xp_events', id: ev.id });
    SFX.undo();
    await commit(ops);
    return;
  }
  const before = currentStats();
  const combo = game.comboAt(S.xp_events.filter((e) => e.task_id !== t.id));
  const r = game.rewardFor(t, { combo });
  const ops = [{ type: 'upsert', table: 'tasks', row: { ...t, completed: true, completed_at: now, updated_at: now } }];
  for (const c of childrenOf(t.id).filter((c) => !c.completed)) ops.push({ type: 'upsert', table: 'tasks', row: { ...c, completed: true, completed_at: now, updated_at: now } });
  const ev = S.xp_events.find((e) => e.task_id === t.id);
  ops.push({ type: 'upsert', table: 'xp_events', row: { id: ev?.id || store.uid(), task_id: t.id, xp: r.xp, reason: r.reason, on_time: r.onTime, created_at: now } });

  if (settings.game) {
    SFX.done(combo);
    const anchor = rowEl?.querySelector('.cb') || rowEl;
    if (anchor) { floatXp(anchor, r.xp, combo); sparks(anchor); flyBrick(anchor, t); }
    if (combo >= 2) comboBurst(combo);
    heroJump();
  }
  if (rowEl && !reduceMotion() && rowEl.classList.contains('task')) { rowEl.classList.add('completing'); await wait(400); }
  await commit(ops);
  if (settings.game) celebrate(before, currentStats());
}

function floatXp(anchor, xp) {
  const r = anchor.getBoundingClientRect();
  const f = document.createElement('div');
  f.className = 'float-xp';
  f.textContent = `+${xp} XP`;
  f.style.left = `${Math.min(r.right + 8, window.innerWidth - 80)}px`;
  f.style.top = `${r.top}px`;
  document.body.appendChild(f);
  setTimeout(() => f.remove(), 1000);
}

function comboBurst(combo) {
  if (reduceMotion()) return;
  const el = document.createElement('div');
  el.className = 'combo';
  el.innerHTML = `Kombo <b>×${combo}</b>`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1100);
}

function sparks(anchor) {
  if (reduceMotion()) return;
  const r = anchor.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const cols = ['#ffd23f', '#4ef0a0', '#5ee0ff', '#ff5d8f'];
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2, d = 18 + (i % 3) * 8;
    const s = document.createElement('i');
    s.className = 'spark';
    s.style.cssText = `left:${cx - 2}px;top:${cy - 2}px;background:${cols[i % 4]};--dx:${Math.round(Math.cos(a) * d)}px;--dy:${Math.round(Math.sin(a) * d)}px`;
    document.body.appendChild(s);
    setTimeout(() => s.remove(), 550);
  }
}

// Ein Stein fliegt vom Haken auf den Turm
function flyBrick(anchor, t) {
  if (reduceMotion()) return;
  const from = anchor.getBoundingClientRect();
  const target = isModern() ? ($('#mToday') || $('.m-avatar')) : settings.hudOpen ? $('#tower') : $('#towerMini');
  if (!target) return;
  const tower = target.getBoundingClientRect();
  if (!tower.width) return;
  const b = document.createElement('i');
  b.className = 'fly-brick';
  b.style.background = PRIO[t.priority]?.color || (t.starred ? '#ffd23f' : '#4ef0a0');
  b.style.left = `${from.left}px`;
  b.style.top = `${from.top}px`;
  document.body.appendChild(b);
  const dx = tower.left - from.left, dy = tower.top - 8 - from.top;
  b.animate([
    { transform: 'translate(0,0)' },
    { transform: `translate(${dx * 0.5}px, ${dy - 40}px)`, offset: 0.55 },
    { transform: `translate(${dx}px, ${dy}px)` },
  ], { duration: isModern() ? 520 : 420, easing: isModern() ? 'cubic-bezier(.3,.7,.4,1)' : 'steps(10)', fill: 'forwards' });
  setTimeout(() => b.remove(), 440);
}

function celebrate(before, after) {
  if (after.level.level > before.level.level) { levelUp(after.level); SFX.level(); }
  if (after.doneToday >= after.goal && before.doneToday < before.goal) {
    toast(after.hearts > before.hearts ? `Tagesziel geschafft! +1 Herz (${after.hearts}/${after.maxHearts})` : `Tagesziel geschafft: ${after.goal} Aufgaben heute.`, { ic: 'heart' });
  }
  const seen = new Set(settings.seen || []);
  const fresh = game.unlocked(after).filter((id) => !seen.has(id));
  if (fresh.length) {
    settings.seen = [...seen, ...fresh];
    saveSettings();
    fresh.forEach((id, i) => {
      const a = game.ACHIEVEMENTS.find((x) => x.id === id);
      setTimeout(() => { toast(`Erfolg freigeschaltet: ${a.name}`, { ic: a.icon, cls: 'achv', ms: 4500 }); SFX.achv(); }, 450 + i * 650);
    });
  }
}

function levelUp(lv) {
  const el = document.createElement('div');
  el.className = 'levelup';
  el.setAttribute('role', 'alert');
  let bits = '';
  for (let i = 0; i < 18; i++) {
    const a = (i / 18) * Math.PI * 2;
    const d = 110 + (i % 3) * 30;
    bits += `<i style="--dx:${Math.round(Math.cos(a) * d)}px;--dy:${Math.round(Math.sin(a) * d)}px;background:${['var(--yellow)', 'var(--green)', 'var(--purple)'][i % 3]}"></i>`;
  }
  el.innerHTML = `${bits}<div class="box"><canvas id="luHero"></canvas><b>Level ${lv.level}</b><span>${lv.title}</span></div>`;
  el.addEventListener('click', () => el.remove());
  document.body.appendChild(el);
  drawHero(el.querySelector('#luHero'), lv.level);
  setTimeout(() => el.remove(), 2500);
  renderHud(true);
}

async function deleteTask(id) {
  const t = taskById(id);
  if (!t) return;
  const gone = [t, ...[...store.descendants(S.tasks, id)].map(taskById)].filter(Boolean);
  await commit([{ type: 'delete', table: 'tasks', id }]);
  toast(`„${t.title || 'Ohne Titel'}“ gelöscht.`, {
    action: { label: 'Rückgängig', fn: () => commit(gone.sort((a, b) => (a.parent_id ? 1 : 0) - (b.parent_id ? 1 : 0)).map((row) => ({ type: 'upsert', table: 'tasks', row: { ...row, updated_at: store.nowIso() } }))) },
  });
}

async function deleteList(id) {
  const l = listById(id);
  if (!l || S.lists.length <= 1) return;
  const tasks = S.tasks.filter((t) => t.list_id === id);
  await commit([{ type: 'delete', table: 'lists', id }]);
  settings.view = sortedLists()[0]?.id;
  saveSettings();
  render();
  toast(`Liste „${l.title}“ gelöscht.`, {
    action: { label: 'Rückgängig', fn: async () => {
      const ops = [{ type: 'upsert', table: 'lists', row: { ...l, updated_at: store.nowIso() } }];
      for (const t of tasks.sort((a, b) => (a.parent_id ? 1 : 0) - (b.parent_id ? 1 : 0))) ops.push({ type: 'upsert', table: 'tasks', row: t });
      settings.view = l.id; saveSettings();
      await commit(ops);
    } },
  });
}

async function clearDone(listId) {
  const done = S.tasks.filter((t) => t.list_id === listId && t.completed);
  const ids = new Set(done.map((t) => t.id));
  const roots = done.filter((t) => !ids.has(t.parent_id));
  await commit(roots.map((t) => ({ type: 'delete', table: 'tasks', id: t.id })));
  toast(`${done.length} erledigte Aufgaben gelöscht. XP und Turm bleiben.`);
}

function setView(v) {
  settings.view = v;
  ui.sheet = null; ui.renaming = false; ui.confirmDelete = false; ui.screen = 'main'; ui.weekAddDay = null;
  saveSettings();
  render();
  toTop();
}

// Einmal pro Tag Bescheid geben, wenn ein Herz den Streak gerettet hat oder er gerissen ist
function heartNotice() {
  if (!settings.game) return;
  const s = currentStats();
  const y = game.addDays(today(), -1);
  if (settings.heartNote === today()) return;
  if (s.savedDays.includes(y)) {
    toast(`Gestern war Pause: Ein Herz hat deinen ${s.streak}-Tage-Streak gerettet. Noch ${s.hearts} ${s.hearts === 1 ? 'Herz' : 'Herzen'}.`, { ic: 'heart', ms: 7000 });
  } else if (s.lostOn === y && s.bestStreak > 1) {
    toast('Keine Herzen mehr, dein Streak ist gerissen. Erledige heute etwas, dann startet ein neuer.', { ic: 'flame', ms: 7000 });
  } else return;
  settings.heartNote = today();
  saveSettings();
}

function startFocus() {
  ui.focusView = currentView();
  ui.focusSkip = [];
  ui.screen = 'focus';
  render(); toTop();
}

function openDetail(id) { ui.prevScreen = ui.screen === 'focus' ? 'focus' : 'main'; ui.screen = 'detail'; ui.detailId = id; ui.sheet = null; render(); toTop(); }
function toTop() { $('#screen').scrollTop = 0; window.scrollTo(0, 0); }
function back() {
  const t = ui.screen === 'detail' ? taskById(ui.detailId) : null;
  if (t && !t.title.trim() && !t.notes.trim() && !childrenOf(t.id).length) commit([{ type: 'delete', table: 'tasks', id: t.id }]);
  if (t?.parent_id && taskById(t.parent_id)) { ui.detailId = t.parent_id; render(); return; }
  ui.screen = ui.screen === 'detail' && ui.prevScreen === 'focus' ? 'focus' : 'main';
  ui.prevScreen = null; ui.detailId = null; ui.authMsg = null;
  render();
}

// ---------- Toasts ----------
function toast(text, { ic = null, cls = '', action = null, ms = 5000 } = {}) {
  const el = document.createElement('div');
  el.className = `toast ${cls}`;
  el.innerHTML = `${ic ? icon(ic, 14) : ''}<span class="grow">${esc(text)}</span>`;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { el.remove(); action.fn(); };
    el.appendChild(b);
  }
  const box = $('#toasts');
  box.appendChild(el);
  while (box.children.length > 2) box.firstElementChild.remove();
  setTimeout(() => el.remove(), ms);
}

// ---------- Events ----------
async function onClick(e) {
  if (suppressClick) { e.preventDefault(); e.stopPropagation(); return; }
  const viewBtn = e.target.closest('[data-view]');
  if (viewBtn) return setView(viewBtn.dataset.view);
  const sortBtn = e.target.closest('[data-sort]');
  if (sortBtn) { settings.sort = { ...settings.sort, [currentView()]: sortBtn.dataset.sort }; saveSettings(); return render(); }
  const dueBtn = e.target.closest('[data-due]');
  if (dueBtn) { const d = dueBtn.dataset.due; return updateTask(ui.detailId, { due: d === 'none' ? null : game.addDays(today(), Number(d)) }); }
  const prioBtn = e.target.closest('[data-prio]');
  if (prioBtn) return updateTask(ui.detailId, { priority: Number(prioBtn.dataset.prio) });
  const layoutBtn = e.target.closest('[data-layout-set]');
  if (layoutBtn) { settings.layout = layoutBtn.dataset.layoutSet; saveSettings(); applyLayout(); buildHud(); lastScene = ''; return render(); }
  const themeBtn = e.target.closest('[data-theme-set]');
  if (themeBtn) { settings.theme = themeBtn.dataset.themeSet; saveSettings(); applyTheme(); return render(); }
  const swBtn = e.target.closest('[data-switch]');
  if (swBtn) { const k = swBtn.dataset.switch; settings[k] = !settings[k]; saveSettings(); if (k === 'sound' && settings.sound) SFX.done(); return render(); }

  const actEl = e.target.closest('[data-act]');
  const row = e.target.closest('.task');
  if (!actEl) {
    if (row && !e.target.closest('input, textarea')) openDetail(row.dataset.id);
    return;
  }
  const act = actEl.dataset.act;
  const id = row?.dataset.id || actEl.closest('li')?.dataset.id;
  switch (act) {
    case 'toggle': return toggleTask(id, row);
    case 'star': { const t = taskById(id); return updateTask(id, { starred: !t.starred }); }
    case 'open': e.preventDefault(); return openDetail(actEl.dataset.id);
    case 'hero-done': return toggleTask(actEl.dataset.id, actEl);
    case 'day-strip': {
      const d = actEl.dataset.day;
      ui.weekOffset = 0;
      setView('week');
      requestAnimationFrame(() => document.getElementById(`day-${d}`)?.scrollIntoView({ block: 'start', behavior: reduceMotion() ? 'auto' : 'smooth' }));
      return;
    }
    case 'sheet-menu': ui.sheet = 'menu'; ui.confirmDelete = false; return renderSheet();
    case 'close-sheet': ui.sheet = null; ui.confirmDelete = false; return renderSheet();
    case 'settings': ui.screen = 'settings'; ui.authMsg = null; config = await sync.getConfig(); render(); return toTop();
    case 'trophies': ui.screen = 'trophies'; ui.sheet = null; render(); return toTop();
    case 'back': return back();
    case 'focus': return startFocus();
    case 'smart-prio': { const v = currentView(); settings.sort = { ...settings.sort, [v]: 'priority' }; saveSettings(); return render(); }
    case 'hud-toggle': settings.hudOpen = !settings.hudOpen; saveSettings(); lastScene = ''; return render();
    case 'focus-done': {
      const t = focusQueue()[0];
      if (t) await toggleTask(t.id, $('.focus-done'));
      return;
    }
    case 'focus-skip': { const t = focusQueue()[0]; if (t) { ui.focusSkip = [...ui.focusSkip.filter((x) => x !== t.id), t.id]; render(); } return; }
    case 'focus-later': { const t = focusQueue()[0]; if (t) { await updateTask(t.id, { due: game.addDays(today(), 1) }); toast(`„${t.title}“ auf morgen verschoben.`, { ms: 2500 }); } return; }
    case 'toggle-done': { const v = currentView(); settings.showDone = { ...settings.showDone, [v]: !settings.showDone[v] }; saveSettings(); return render(); }
    case 'toggle-backlog': settings.showBacklog = !settings.showBacklog; saveSettings(); return render();
    case 'new-list': {
      const l = store.newList('Neue Liste', Math.max(0, ...S.lists.map((x) => x.position)) + 1024);
      settings.view = l.id; ui.sheet = null; ui.renaming = true; ui.screen = 'main'; saveSettings();
      return commit([{ type: 'upsert', table: 'lists', row: l }]);
    }
    case 'rename': ui.sheet = null; ui.renaming = true; return render();
    case 'apply-order': return applyOrder(currentView());
    case 'clear-done': ui.sheet = null; return clearDone(currentView());
    case 'delete-list':
      if (S.lists.length <= 1) return;
      if (!ui.confirmDelete) { ui.confirmDelete = true; return renderSheet(); }
      ui.sheet = null; ui.confirmDelete = false;
      return deleteList(currentView());
    case 'delete-task': { const t = taskById(ui.detailId); ui.screen = ui.prevScreen === 'focus' ? 'focus' : 'main'; ui.detailId = t?.parent_id && taskById(t.parent_id) ? t.parent_id : null; if (ui.detailId) ui.screen = 'detail'; return deleteTask(t.id); }
    case 'd-star': { const t = taskById(ui.detailId); return updateTask(t.id, { starred: !t.starred }); }
    case 'd-toggle': { const t = taskById(ui.detailId); const wasOpen = !t.completed; await toggleTask(t.id, actEl); if (wasOpen) back(); return; }
    case 'move-top': return moveTask(ui.detailId, 'top');
    case 'move-up': return moveTask(ui.detailId, 'up');
    case 'move-down': return moveTask(ui.detailId, 'down');
    case 'move-bottom': return moveTask(ui.detailId, 'bottom');
    case 'sub-toggle': return toggleTask(id, null);
    case 'sub-del': return commit([{ type: 'delete', table: 'tasks', id }]);
    case 'week-prev': ui.weekOffset--; ui.weekAddDay = null; return render();
    case 'week-next': ui.weekOffset++; ui.weekAddDay = null; return render();
    case 'week-today': ui.weekOffset = 0; return render();
    case 'week-add': ui.weekAddDay = actEl.dataset.day; if (actEl.dataset.day === '') settings.showBacklog = true; return render();
    case 'week-big':
      if (globalThis.chrome?.tabs) chrome.tabs.create({ url: chrome.runtime.getURL('app/index.html?full=1') });
      return;
    case 'day-jump': { const el = document.getElementById(`day-${actEl.dataset.day}`); if (el) el.scrollIntoView({ block: 'start', behavior: reduceMotion() ? 'auto' : 'smooth' }); return; }
    case 'sync-now': ui.busy = true; render(); await runSync(); ui.busy = false; return render();
    case 'logout': await sync.signOut(); session = null; status = await sync.getStatus(); ui.authMsg = { ok: true, text: 'Abgemeldet. Deine Aufgaben bleiben auf diesem Gerät.' }; S.outbox = []; await store.write(S); return render();
    case 'copy-sql': {
      const sql = await (await fetch('schema.sql')).text();
      try { await navigator.clipboard.writeText(sql); toast('SQL-Schema kopiert. Im Supabase SQL Editor einfügen und ausführen.'); }
      catch { toast('Kopieren nicht möglich. Die Datei schema.sql liegt im Extension-Ordner.'); }
      return;
    }
    case 'export': return exportData();
  }
}

async function onSubmit(e) {
  e.preventDefault();
  const f = e.target;
  if (f.id === 'addForm') {
    const input = $('#addInput');
    const title = input.value.trim();
    if (!title) return;
    input.value = '';
    return addTask(title);
  }
  if (f.id === 'weekAddForm') {
    const input = $('#weekAddInput');
    const title = input.value.trim();
    if (!title) { ui.weekAddDay = null; return render(); }
    input.value = '';
    return addTask(title, { day: f.dataset.day });
  }
  if (f.id === 'subForm') {
    const input = $('#subInput');
    const title = input.value.trim();
    if (!title) return;
    input.value = '';
    return addSubtask(taskById(ui.detailId), title);
  }
  if (f.id === 'renameForm') {
    const v = currentView();
    const title = $('#renameInput').value.trim() || 'Ohne Namen';
    ui.renaming = false;
    const l = listById(v);
    return commit([{ type: 'upsert', table: 'lists', row: { ...l, title, updated_at: store.nowIso() } }]);
  }
  if (f.id === 'pwForm') {
    const mode = e.submitter?.dataset.mode || 'login';
    const email = $('#authEmail').value.trim().toLowerCase(), pw = $('#authPw').value;
    ui.busy = true; ui.authMsg = null; ui.lastEmail = email; render();
    try {
      if (mode === 'signup') {
        const r = await sync.signUp(email, pw);
        if (r.needsConfirmation) { ui.authMsg = { ok: true, text: 'Konto erstellt. Bitte bestätige die E-Mail von Supabase und melde dich dann an.' }; return; }
      } else {
        await sync.signIn(email, pw);
      }
      session = await sync.getSession();
      status = await sync.afterLogin();
      S = await store.read();
      await ensureDefaultList();
      silentAchievements();
      ui.authMsg = status?.state === 'ok' ? { ok: true, text: 'Angemeldet. Deine Aufgaben sind jetzt gesichert und auf allen Geräten gleich.' } : { ok: false, text: status?.message || 'Synchronisation fehlgeschlagen.' };
      if (status?.state === 'ok') toast('Angemeldet. Deine Aufgaben sind gesichert.', { ic: 'check' });
    } catch (err) {
      ui.authMsg = { ok: false, text: authError(err) };
    } finally {
      ui.busy = false;
      render();
    }
    return;
  }
  if (f.id === 'cfgForm') {
    const url = $('#cfgUrl').value.trim(), key = $('#cfgKey').value.trim();
    if (url && key) { await sync.setConfig({ url, key }); ui.customCfg = true; config = { url, key }; toast('Eigener Server gespeichert.'); }
    else { await storage.set({ config: null }); ui.customCfg = false; config = await sync.getConfig(); toast('Standard-Server wird verwendet.'); }
    return render();
  }
}

function authError(err) {
  const m = String(err.message || '');
  if (/rate limit|too many|seconds/i.test(m) || err.status === 429) return 'Zu viele Versuche. Warte kurz und probier es dann nochmal.';
  if (/invalid login credentials/i.test(m)) return 'E-Mail oder Passwort stimmt nicht. Noch kein Konto? Tippe auf „Konto erstellen“.';
  if (/password.*(at least|should be|weak)|weak.?password/i.test(m)) return 'Das Passwort ist zu kurz oder zu schwach. Nimm mindestens 6 Zeichen.';
  if (/valid email|invalid.*email|email.*invalid/i.test(m)) return 'Diese E-Mail-Adresse sieht nicht gültig aus.';
  if (/email not confirmed/i.test(m)) return 'Bitte zuerst die Bestätigungs-E-Mail öffnen.';
  if (/already registered/i.test(m)) return 'Für diese E-Mail gibt es schon ein Konto. Melde dich an.';
  if (/invalid api key|no api key/i.test(m)) return 'Der Key passt nicht zur URL. Kopiere ihn aus Supabase unter Project Settings, API Keys.';
  if (err.kind === 'network') return 'Server nicht erreichbar. Prüfe die Projekt-URL und deine Verbindung.';
  return m;
}

const debouncers = new Map();
const pendingFns = new Map();
function debounce(key, fn, ms = 250) {
  clearTimeout(debouncers.get(key));
  pendingFns.set(key, fn);
  debouncers.set(key, setTimeout(() => { pendingFns.delete(key); fn(); }, ms));
}
function flushPending() {
  for (const [key, fn] of pendingFns) { clearTimeout(debouncers.get(key)); fn(); }
  pendingFns.clear();
}

function onInput(e) {
  const el = e.target;
  if (el.id === 'dTitle') { autosize(el); const id = ui.detailId; debounce('t' + id, () => updateTask(id, { title: el.value })); }
  else if (el.id === 'dNotes') { const id = ui.detailId; debounce('n' + id, () => updateTask(id, { notes: el.value })); }
  else if (el.classList.contains('sub-title') && el.tagName === 'INPUT') { const id = el.closest('li').dataset.id; debounce('s' + id, () => updateTask(id, { title: el.value })); }
}

async function onChangeEvt(e) {
  const el = e.target;
  if (el.id === 'dDue') return updateTask(ui.detailId, { due: el.value || null });
  if (el.id === 'dList') {
    const t = taskById(ui.detailId);
    const ops = [t, ...childrenOf(t.id)].map((x) => ({ type: 'upsert', table: 'tasks', row: { ...x, list_id: el.value, updated_at: store.nowIso() } }));
    return commit(ops);
  }
  if (el.id === 'goalInput') { settings.goal = Math.max(1, Math.min(20, Number(el.value) || 3)); saveSettings(); return renderHud(); }
  if (el.id === 'importFile' && el.files[0]) return importData(el.files[0]);
}

function autosize(el) {
  if (!el) return;
  el.style.height = 'auto';
  el.style.height = el.scrollHeight + 'px';
}

// ---------- Ziehen: Reihenfolge in Listen, Tage im Wochenplan (Maus und Touch) ----------
const inWeek = () => ui.screen === 'main' && currentView() === 'week';
let drag = null;
let suppressClick = false;

function scroller() {
  return document.documentElement.classList.contains('popup') ? $('#screen') : document.scrollingElement;
}

function onPointerDown(e) {
  if (e.button !== 0 || drag) return;
  const row = e.target.closest('.task[data-drag]');
  if (!row || e.target.closest('button, input, textarea, a, select')) return;
  const grip = !!e.target.closest('.grip');
  drag = { id: row.dataset.id, row, startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY,
    active: false, touch: e.pointerType === 'touch', grip, pid: e.pointerId, week: inWeek() };
  // Auf Touch-Geräten: lange drücken (oder am Griff ziehen), damit normales Scrollen weiter geht
  if (drag.touch && !grip) drag.timer = setTimeout(() => { if (drag && !drag.active) { beginDrag(); updateDrag(); } }, 350);
  if (grip) e.preventDefault();
}

function onPointerMove(e) {
  if (!drag || e.pointerId !== drag.pid) return;
  drag.x = e.clientX; drag.y = e.clientY;
  if (!drag.active) {
    const dist = Math.abs(e.clientX - drag.startX) + Math.abs(e.clientY - drag.startY);
    if (drag.touch && !drag.grip) { if (dist > 10) { clearTimeout(drag.timer); drag = null; } return; }
    if (dist < 6) return;
    beginDrag();
  }
  e.preventDefault();
  updateDrag();
}

function beginDrag() {
  const d = drag;
  d.active = true;
  clearTimeout(d.timer);
  const list = d.row.parentElement;
  document.documentElement.classList.add('dragging-now');
  if (!d.week) {
    // Teilaufgaben klappen während des Ziehens ein, damit nur die Hauptaufgaben die Reihenfolge bilden
    list.querySelectorAll('.task.is-sub').forEach((r) => r.classList.add('drag-hide'));
    const rowGap = parseFloat(getComputedStyle(list).rowGap) || 0;
    d.sc = scroller();
    d.scroll0 = d.sc.scrollTop;
    d.rects = [...list.querySelectorAll(':scope > .task[data-drag]')].map((el) => {
      const b = el.getBoundingClientRect();
      return { id: el.dataset.id, el, top: b.top + d.sc.scrollTop, h: b.height };
    });
    d.from = d.to = d.rects.findIndex((r) => r.id === d.id);
    d.gap = d.rects[d.from].h + rowGap;
  } else {
    d.sc = scroller();
    d.scroll0 = d.sc.scrollTop;
  }
  d.row.classList.add('lifted');
  beep([440], { dur: 0.03, vol: 0.02 });
  requestAnimationFrame(autoScroll);
}

function updateDrag() {
  const d = drag;
  if (!d?.active) return;
  const dy = d.y - d.startY + (d.sc.scrollTop - d.scroll0);
  const dx = d.week ? d.x - d.startX : 0;
  d.row.style.transform = `translate(${dx}px, ${dy}px) scale(1.02)`;
  if (d.week) {
    d.row.style.pointerEvents = 'none';
    const under = document.elementFromPoint(d.x, d.y)?.closest('.dropday');
    document.querySelectorAll('.drop-on').forEach((x) => x !== under && x.classList.remove('drop-on'));
    under?.classList.add('drop-on');
    d.target = under || null;
    return;
  }
  const me = d.rects[d.from];
  const mid = me.top + dy + me.h / 2;
  let to = 0;
  d.rects.forEach((r, i) => { if (i !== d.from && r.top + r.h / 2 < mid) to++; });
  d.to = to;
  d.rects.forEach((r, i) => {
    if (i === d.from) return;
    let shift = 0;
    if (d.from < to && i > d.from && i <= to) shift = -d.gap;
    if (d.from > to && i >= to && i < d.from) shift = d.gap;
    r.el.style.transform = shift ? `translateY(${shift}px)` : '';
  });
}

function autoScroll() {
  const d = drag;
  if (!d?.active) return;
  const full = d.sc === document.scrollingElement;
  const box = full ? { top: 0, bottom: window.innerHeight } : d.sc.getBoundingClientRect();
  const top = Math.max(box.top, $('.top')?.getBoundingClientRect().bottom || box.top);
  let v = 0;
  if (d.y < top + 30) v = -Math.ceil((top + 30 - d.y) / 5);
  else if (d.y > box.bottom - 40) v = Math.ceil((d.y - (box.bottom - 40)) / 5);
  if (v) { d.sc.scrollTop += Math.max(-18, Math.min(18, v)); updateDrag(); }
  requestAnimationFrame(autoScroll);
}

async function onPointerUp(e, cancel = false) {
  if (!drag || e.pointerId !== drag.pid) return;
  const d = drag;
  drag = null;
  clearTimeout(d.timer);
  if (!d.active) return;
  suppressClick = true;
  setTimeout(() => { suppressClick = false; }, 60);
  document.documentElement.classList.remove('dragging-now');
  document.querySelectorAll('.drop-on').forEach((x) => x.classList.remove('drop-on'));
  if (cancel) return render();
  if (d.week) {
    const nd = d.target ? d.target.dataset.day || null : undefined;
    const t = taskById(d.id);
    if (t && nd !== undefined && t.due !== nd) {
      ui.justMoved = d.id;
      await updateTask(d.id, { due: nd });
      beep([660, 880], { dur: 0.05, vol: 0.03 });
      setTimeout(() => { ui.justMoved = null; }, 800);
      return;
    }
    return render();
  }
  if (d.to === d.from) return render();
  const order = d.rects.map((r) => r.id);
  const [m] = order.splice(d.from, 1);
  order.splice(d.to, 0, m);
  beep([660, 880], { dur: 0.05, vol: 0.03 });
  await reorder(order, d.id);
}

// Neue Reihenfolge übernehmen. In Listen wird sie gespeichert und synchronisiert, in "Heute" und "Markiert" lokal gemerkt.
async function reorder(order, movedId) {
  const v = currentView();
  ui.justMoved = movedId;
  setTimeout(() => { ui.justMoved = null; }, 800);
  if (isSmart(v)) {
    settings.orders = { ...(settings.orders || {}), [v]: order };
    settings.sort = { ...settings.sort, [v]: 'manual' };
    saveSettings();
    return render();
  }
  const mode = settings.sort[v] || 'manual';
  const tasks = order.map(taskById).filter(Boolean);
  const now = store.nowIso();
  let ops;
  const i = order.indexOf(movedId);
  const prev = tasks[i - 1]?.position, next = tasks[i + 1]?.position;
  if (mode === 'manual' && !(prev != null && next != null && !(prev < next))) {
    const pos = prev == null && next == null ? 0 : prev == null ? next - 1024 : next == null ? prev + 1024 : (prev + next) / 2;
    ops = [{ type: 'upsert', table: 'tasks', row: { ...tasks[i], position: pos, updated_at: now } }];
  } else {
    // Sortierung war nach Priorität/Datum: die sichtbare Reihenfolge wird zu deiner eigenen
    ops = tasks.map((t, k) => ({ type: 'upsert', table: 'tasks', row: { ...t, position: k * 1024, updated_at: now } }));
    if (mode !== 'manual') {
      settings.sort = { ...settings.sort, [v]: 'manual' };
      saveSettings();
      toast('Eigene Reihenfolge aktiv. Ziehe Aufgaben, wie du sie abarbeiten willst.', { ms: 3000 });
    }
  }
  await commit(ops);
}

function onKey(e) {
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if (e.key === 'Escape') {
    if (ui.sheet) { ui.sheet = null; return renderSheet(); }
    if (ui.renaming) { ui.renaming = false; return render(); }
    if (ui.weekAddDay != null) { ui.weekAddDay = null; return render(); }
    if (ui.screen !== 'main') return back();
  }
  if (typing) return;
  const target = ui.hoverId || document.activeElement?.closest?.('.task')?.dataset.id;
  if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && target && ui.screen === 'main') {
    e.preventDefault();
    return moveTask(target, e.key === 'ArrowUp' ? 'up' : 'down');
  }
  if (/^[0-3]$/.test(e.key) && target && !e.altKey && !e.metaKey && !e.ctrlKey) {
    const t = taskById(target);
    if (t && !t.parent_id) { e.preventDefault(); return updateTask(target, { priority: Number(e.key) }); }
  }
  if ((e.key === 'n' || e.key === '/') && ui.screen === 'main') { e.preventDefault(); $('#addInput')?.focus(); }
  if (e.key === 'f' && ui.screen === 'main' && currentView() !== 'week') { e.preventDefault(); startFocus(); }
}

// ---------- Export / Import ----------
function exportData() {
  const data = { app: 'questlog', version: 2, exported_at: store.nowIso(), lists: S.lists, tasks: S.tasks, xp_events: S.xp_events };
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `questlog-${today()}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

async function importData(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data.lists) || !Array.isArray(data.tasks)) throw new Error('format');
    const ops = [];
    for (const l of data.lists) ops.push({ type: 'upsert', table: 'lists', row: store.pick('lists', l) });
    for (const t of [...data.tasks].sort((a, b) => (a.parent_id ? 1 : 0) - (b.parent_id ? 1 : 0))) ops.push({ type: 'upsert', table: 'tasks', row: store.pick('tasks', t) });
    for (const x of data.xp_events || []) ops.push({ type: 'upsert', table: 'xp_events', row: store.pick('xp_events', x) });
    await commit(ops);
    toast(`${data.tasks.length} Aufgaben in ${data.lists.length} Listen importiert.`);
  } catch {
    toast('Import fehlgeschlagen: Die Datei ist kein Questlog-Export.');
  }
}

// ---------- Änderungen aus anderen Kontexten ----------
async function onExternal(changes) {
  if ('state' in changes) {
    const next = changes.state;
    if (next && next.rev?.by !== store.CONTEXT_ID) {
      S = Object.assign(store.emptyState(), next);
      silentAchievements();
      if (session && S.outbox.length) scheduleSync(500);
      render();
    }
  }
  if ('session' in changes) { session = changes.session; if (ui.screen === 'settings') render(); }
  if ('syncStatus' in changes) {
    status = changes.syncStatus;
    if (status?.state === 'ok') await ensureDefaultList();
    if (ui.screen === 'settings' && !document.activeElement?.closest?.('form')) render();
  }
  if ('settings' in changes && changes.settings && changes.settings._by !== store.CONTEXT_ID) {
    const prevLayout = settings.layout;
    settings = { ...DEFAULT_SETTINGS, ...changes.settings };
    applyTheme();
    if (prevLayout !== settings.layout) { buildHud(); lastScene = ''; }
    render();
  }
}

// ---------- Start ----------
async function init() {
  let saved;
  [S, saved, session, status, config] = await Promise.all([store.read(), storage.get('settings', {}), sync.getSession(), sync.getStatus(), sync.getConfig()]);
  settings = { ...DEFAULT_SETTINGS, ...(saved || {}) };
  applyLayout();
  buildHud();
  ui.customCfg = !(await sync.usesDefaultConfig());
  if (FULL && !params.has('list')) settings.view = 'week';

  applyTheme();
  await ensureDefaultList();
  if (settings.seen === null) { settings.seen = game.unlocked(currentStats()); saveSettings(); }
  ui.lastTower = eventsOn(today()).length;
  render();
  heartNotice();

  const scr = $('#screen');
  scr.addEventListener('click', onClick);
  $('#overlay').addEventListener('click', onClick);
  scr.addEventListener('submit', onSubmit);
  scr.addEventListener('input', onInput);
  scr.addEventListener('change', onChangeEvt);
  scr.addEventListener('pointerdown', onPointerDown);
  window.addEventListener('pointermove', onPointerMove, { passive: false });
  window.addEventListener('pointerup', (e) => onPointerUp(e));
  window.addEventListener('pointercancel', (e) => onPointerUp(e, true));
  window.addEventListener('touchmove', (e) => { if (drag?.active) e.preventDefault(); }, { passive: false });
  scr.addEventListener('dragstart', (e) => { if (e.target.closest?.('.task')) e.preventDefault(); });
  scr.addEventListener('mouseover', (e) => { ui.hoverId = e.target.closest?.('.task')?.dataset.id || null; });
  scr.addEventListener('mouseleave', () => { ui.hoverId = null; });
  document.addEventListener('keydown', onKey);
  storage.onChange(onExternal);

  if (session) scheduleSync(0);
  setInterval(() => { if (session && document.visibilityState === 'visible') scheduleSync(0); }, 20_000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushPending();
    else if (session) scheduleSync(0);
  });
  window.addEventListener('pagehide', flushPending);
  scr.addEventListener('focusout', (e) => {
    if (/^(dTitle|dNotes)$|^sub-/.test(e.target.id || '')) flushPending();
    if (e.target.id === 'weekAddInput' && !e.target.value.trim()) setTimeout(() => { if (ui.weekAddDay != null && document.activeElement?.id !== 'weekAddInput') { ui.weekAddDay = null; render(); } }, 150);
  });
  scr.addEventListener('wheel', (e) => {
    const t = e.target.closest('#tabs');
    if (t && Math.abs(e.deltaY) > Math.abs(e.deltaX)) { t.scrollLeft += e.deltaY; e.preventDefault(); }
  }, { passive: false });
  let lastW = window.innerWidth;
  window.addEventListener('resize', () => { if ((lastW >= 900) !== (window.innerWidth >= 900)) render(); else renderHud(); lastW = window.innerWidth; });
  setInterval(() => renderHud(), 10 * 60_000);
  window.addEventListener('online', () => session && scheduleSync(0));
  let day = today();
  setInterval(() => { if (today() !== day) { day = today(); ui.lastTower = 0; render(); heartNotice(); } }, 60_000);
  if (ui.screen === 'main' && !matchMedia('(pointer: coarse)').matches) setTimeout(() => $('#addInput')?.focus(), 60);
}

init();
