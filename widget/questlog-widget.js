// Variables used by Scriptable.
// These must be at the top and may not be changed.
// icon-color: deep-purple; icon-glyph: check-circle;

// Questlog-Widget für Scriptable (iPhone und iPad)
// Zeigt deine nächsten Aufgaben, das Tagesziel, deinen Streak und deine Herzen.
// Anleitung: https://babalocken.github.io/questlog/widget.html
//
// Widget-Parameter (optional, beim Bearbeiten des Widgets unter "Parameter"):
//   eine Zahl, z. B. 5      → Tagesziel (Standard 3, wie in der App)
//   ein Listenname, z. B. Arbeit → nur Aufgaben aus dieser Liste
//   beides geht auch: "5, Arbeit"

const VERSION = 2; // bei jeder Änderung erhöhen: Widgets holen sich die neue Fassung selbst
const SITE = 'https://babalocken.github.io/questlog/';
const SCRIPT_URL = SITE + 'widget/questlog-widget.js';
const SUPABASE_URL = 'https://guteyadyoehxtnsixkgj.supabase.co';
const SUPABASE_KEY = 'sb_publishable_LddJ7jqMOBKaHwyylS9eUQ_UVoXnZ03';
const SESSION_KEY = 'questlog.session';
const CACHE_FILE = 'questlog-cache.json';
const REFRESH_MINUTES = 10;
const PAGE = 1000;

// ---------- Farben (iOS-Systemfarben, hell / dunkel) ----------
const dyn = (light, dark) => Color.dynamic(new Color(light), new Color(dark));
const C = {
  bg: dyn('#ffffff', '#1c1c1e'),
  text: dyn('#000000', '#ffffff'),
  muted: dyn('#8a8a8e', '#98989f'),
  faint: dyn('#c7c7cc', '#48484a'),
  accent: dyn('#007aff', '#0a84ff'),
  red: dyn('#ff3b30', '#ff453a'),
  green: dyn('#34c759', '#30d158'),
  flame: dyn('#ff9500', '#ff9f0a'),
  heart: dyn('#ff3b30', '#ff453a'),
  heartEmpty: dyn('#e5e5ea', '#3a3a3c'),
  prio: { 1: dyn('#ff3b30', '#ff453a'), 2: dyn('#ff9500', '#ff9f0a'), 3: dyn('#007aff', '#0a84ff') },
};

function F(weight, size) {
  const f = Font[weight + 'SystemFont'];
  return typeof f === 'function' ? f.call(Font, size) : Font.systemFont(size);
}

// ---------- Datum ----------
const pad = (n) => String(n).padStart(2, '0');
const todayStr = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const parseIso = (iso) => new Date(String(iso).replace(/(\.\d{3})\d+/, '$1'));
const dayOf = (iso) => todayStr(parseIso(iso));
const addDays = (str, n) => {
  const [y, m, d] = str.split('-').map(Number);
  return todayStr(new Date(y, m - 1, d + n));
};
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];

function dueLabel(due, today) {
  if (!due) return null;
  if (due < today) return { text: due === addDays(today, -1) ? 'Gestern' : 'Überfällig', color: C.red };
  if (due === today) return { text: 'Heute', color: C.accent };
  if (due === addDays(today, 1)) return { text: 'Morgen', color: C.muted };
  const [y, m, d] = due.split('-').map(Number);
  if (due <= addDays(today, 6)) return { text: WD[new Date(y, m - 1, d).getDay()], color: C.muted };
  return { text: `${d}.${m}.`, color: C.muted };
}

// ---------- Spiel-Logik (gleich wie in der App) ----------
const MAX_HEARTS = 3;
const xpNeeded = (level) => 100 + (level - 1) * 50;

function levelOf(total) {
  let level = 1, rest = total;
  while (rest >= xpNeeded(level)) { rest -= xpNeeded(level); level++; }
  return level;
}

function streakAndHearts(perDay, goal, today) {
  const days = [...perDay.keys()].sort();
  let hearts = MAX_HEARTS, streak = 0;
  if (!days.length) return { streak, hearts };
  for (let d = days[0]; d < today; d = addDays(d, 1)) {
    const n = perDay.get(d) || 0;
    if (n > 0) {
      streak++;
      if (n >= goal) hearts = Math.min(MAX_HEARTS, hearts + 1);
    } else if (streak > 0) {
      if (hearts > 0) hearts--;
      else streak = 0;
    }
  }
  const nt = perDay.get(today) || 0;
  if (nt > 0) { streak++; if (nt >= goal) hearts = Math.min(MAX_HEARTS, hearts + 1); }
  return { streak, hearts };
}

function buildModel(data, opts) {
  const today = todayStr();
  const lists = [...data.lists].sort((a, b) => a.position - b.position);
  const listIndex = new Map(lists.map((l, i) => [l.id, i]));
  let open = data.tasks;
  let listTitle = null;
  if (opts.list) {
    const l = lists.find((x) => x.title.trim().toLowerCase() === opts.list.toLowerCase());
    if (l) { open = open.filter((t) => t.list_id === l.id); listTitle = l.title; }
  }
  const rank = (p) => (p ? p : 9);
  const isDue = (t) => t.due && t.due <= today;
  // Erst alles, was heute fällig oder überfällig ist (nach Priorität), dann deine eigene Reihenfolge.
  const due = open.filter(isDue)
    .sort((a, b) => rank(a.priority) - rank(b.priority) || a.due.localeCompare(b.due) || a.position - b.position);
  const rest = open.filter((t) => !isDue(t))
    .sort((a, b) => (listIndex.get(a.list_id) ?? 999) - (listIndex.get(b.list_id) ?? 999) || a.position - b.position);

  const perDay = new Map();
  let total = 0;
  for (const e of data.xp) {
    total += e.xp || 0;
    const d = dayOf(e.created_at);
    perDay.set(d, (perDay.get(d) || 0) + 1);
  }
  const { streak, hearts } = streakAndHearts(perDay, opts.goal, today);
  return {
    today,
    queue: [...due, ...rest],
    dueCount: due.length,
    overdue: due.filter((t) => t.due < today).length,
    openCount: open.length,
    doneToday: perDay.get(today) || 0,
    goal: opts.goal,
    streak,
    hearts,
    level: levelOf(total),
    listTitle,
  };
}

// ---------- Anmeldung ----------
class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

function readSession() {
  try { return Keychain.contains(SESSION_KEY) ? JSON.parse(Keychain.get(SESSION_KEY)) : null; } catch (e) { return null; }
}
function writeSession(s) { Keychain.set(SESSION_KEY, JSON.stringify(s)); }
function clearSession() {
  if (Keychain.contains(SESSION_KEY)) Keychain.remove(SESSION_KEY);
  const fm = FileManager.local();
  const p = fm.joinPath(fm.documentsDirectory(), CACHE_FILE);
  if (fm.fileExists(p)) fm.remove(p);
}
function toSession(d) {
  return {
    access_token: d.access_token,
    refresh_token: d.refresh_token,
    expires_at: d.expires_at ? d.expires_at * 1000 : Date.now() + (d.expires_in || 3600) * 1000,
    email: d.user ? d.user.email : null,
  };
}

async function api(path, { method = 'GET', body, token } = {}) {
  const req = new Request(SUPABASE_URL + path);
  req.method = method;
  req.timeoutInterval = 20;
  const headers = { apikey: SUPABASE_KEY, Accept: 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (body !== undefined) { headers['Content-Type'] = 'application/json'; req.body = JSON.stringify(body); }
  req.headers = headers;
  const text = await req.loadString();
  const status = req.response ? req.response.statusCode : 0;
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  if (!status || status >= 400) {
    const msg = (data && (data.msg || data.message || data.error_description || data.error)) || `HTTP ${status}`;
    throw new ApiError(String(msg), status);
  }
  return data;
}

async function accessToken(force = false) {
  const s = readSession();
  if (!s) return null;
  if (!force && s.expires_at - 120000 > Date.now()) return s.access_token;
  try {
    const d = await api('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: s.refresh_token } });
    const next = toSession(d);
    if (!next.email) next.email = s.email;
    writeSession(next);
    return next.access_token;
  } catch (e) {
    if (e.status === 400 || e.status === 401 || e.status === 403) { clearSession(); return null; }
    throw e;
  }
}

async function signIn(email, password) {
  const d = await api('/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  writeSession(toSession(d));
}

async function signOut() {
  const s = readSession();
  // scope=local: meldet nur das Widget ab, nicht die Erweiterung oder die Website
  if (s) { try { await api('/auth/v1/logout?scope=local', { method: 'POST', token: s.access_token }); } catch (e) {} }
  clearSession();
}

// ---------- Daten ----------
async function getAll(path, token) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await api(`${path}&limit=${PAGE}&offset=${offset}`, { token });
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

async function fetchAll(token) {
  const [tasks, lists, xp] = await Promise.all([
    getAll('/rest/v1/tasks?select=id,list_id,title,due,starred,priority,position&completed=is.false&parent_id=is.null&order=position.asc', token),
    getAll('/rest/v1/lists?select=id,title,position&order=position.asc', token),
    getAll('/rest/v1/xp_events?select=xp,created_at&order=created_at.asc', token),
  ]);
  return { tasks, lists, xp };
}

function cachePath() {
  const fm = FileManager.local();
  return fm.joinPath(fm.documentsDirectory(), CACHE_FILE);
}
function readCache() {
  try {
    const fm = FileManager.local();
    return fm.fileExists(cachePath()) ? JSON.parse(fm.readString(cachePath())) : null;
  } catch (e) { return null; }
}
function writeCache(data, at) {
  try { FileManager.local().writeString(cachePath(), JSON.stringify({ data, at })); } catch (e) {}
}

async function load() {
  try {
    let token = await accessToken();
    if (!token) return { state: 'login' };
    let data;
    try {
      data = await fetchAll(token);
    } catch (e) {
      if (e.status !== 401) throw e;
      token = await accessToken(true);
      if (!token) return { state: 'login' };
      data = await fetchAll(token);
    }
    const at = Date.now();
    writeCache(data, at);
    return { state: 'ok', data, at, offline: false };
  } catch (e) {
    const cache = readSession() ? readCache() : null;
    if (cache) return { state: 'ok', data: cache.data, at: cache.at, offline: true };
    return { state: 'error', message: e.message };
  }
}

// ---------- Bausteine ----------
function addText(stack, s, font, color, lines = 1) {
  const t = stack.addText(String(s));
  t.font = font;
  t.textColor = color;
  t.lineLimit = lines;
  return t;
}

function addSymbol(stack, name, size, color) {
  const s = SFSymbol.named(name);
  if (!s) return null;
  s.applyFont(Font.semiboldSystemFont(size));
  const img = stack.addImage(s.image);
  img.imageSize = new Size(size, size);
  img.tintColor = color;
  return img;
}

function ringImage(progress, size, width, color) {
  const dc = new DrawContext();
  dc.size = new Size(size, size);
  dc.opaque = false;
  dc.respectScreenScale = true;
  const r = (size - width) / 2;
  const c = size / 2;
  dc.setLineWidth(width);
  dc.setStrokeColor(new Color('#8e8e93', 0.25));
  dc.strokeEllipse(new Rect(width / 2, width / 2, size - width, size - width));
  const p = Math.max(0, Math.min(1, progress));
  if (p > 0) {
    const steps = Math.max(2, Math.round(160 * p));
    const pt = (i) => {
      const a = -Math.PI / 2 + 2 * Math.PI * p * (i / steps);
      return new Point(c + r * Math.cos(a), c + r * Math.sin(a));
    };
    const path = new Path();
    path.move(pt(0));
    for (let i = 1; i <= steps; i++) path.addLine(pt(i));
    dc.addPath(path);
    dc.setStrokeColor(color);
    dc.setLineWidth(width);
    dc.strokePath();
    // runde Enden
    dc.setFillColor(color);
    for (const q of [pt(0), pt(steps)]) dc.fillEllipse(new Rect(q.x - width / 2, q.y - width / 2, width, width));
  }
  return dc.getImage();
}

function goalRing(stack, m, size, width, fontSize) {
  const done = m.doneToday >= m.goal;
  const ring = stack.addStack();
  ring.size = new Size(size, size);
  ring.backgroundImage = ringImage(m.doneToday / m.goal, size, width, new Color(done ? '#34c759' : '#007aff'));
  ring.centerAlignContent();
  if (done) addSymbol(ring, 'checkmark', fontSize, C.green);
  else addText(ring, `${m.doneToday}/${m.goal}`, F('bold', fontSize), C.text);
  return ring;
}

function streakLine(stack, m, size) {
  const row = stack.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 3;
  addSymbol(row, 'flame.fill', size, m.streak > 0 ? C.flame : C.muted);
  addText(row, m.streak, F('bold', size + 1), C.text);
  return row;
}

function heartsLine(stack, m, size) {
  const row = stack.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 2;
  for (let i = 0; i < MAX_HEARTS; i++) addSymbol(row, 'heart.fill', size, i < m.hearts ? C.heart : C.heartEmpty);
  return row;
}

function circle(stack, size) {
  const c = stack.addStack();
  c.size = new Size(size, size);
  c.cornerRadius = size / 2;
  c.borderColor = C.faint;
  c.borderWidth = 1.5;
}

function titleWithBang(stack, t, font, lines = 1) {
  if (t.priority) addText(stack, '!'.repeat(4 - t.priority) + ' ', font, C.prio[t.priority], 1);
  return addText(stack, t.title || 'Ohne Titel', font, C.text, lines);
}

function taskRow(stack, t, m, fontSize) {
  const row = stack.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 0;
  circle(row, Math.round(fontSize * 1.15));
  row.addSpacer(8);
  titleWithBang(row, t, F('regular', fontSize));
  row.addSpacer(6);
  const d = dueLabel(t.due, m.today);
  if (d) addText(row, d.text, F('regular', fontSize - 2), d.color);
  return row;
}

function footer(stack, m, res, extra) {
  const row = stack.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  const parts = [`${m.openCount} offen`];
  if (extra > 0) parts.push(`+${extra} weitere`);
  addText(row, parts.join(' · '), F('medium', 11), C.muted);
  if (m.overdue) {
    addText(row, ' · ', F('medium', 11), C.muted);
    addText(row, `${m.overdue} überfällig`, F('semibold', 11), C.red);
  }
  row.addSpacer();
  const time = new Date(res.at);
  addText(row, `${res.offline ? 'Offline · ' : ''}${pad(time.getHours())}:${pad(time.getMinutes())}`, F('medium', 10), C.muted);
}

function header(stack, m, label, size) {
  const row = stack.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  addText(row, label, F('bold', size), C.text);
  row.addSpacer();
  return row;
}

function emptyState(stack, m, size) {
  const row = stack.addStack();
  row.layoutHorizontally();
  row.centerAlignContent();
  row.spacing = 6;
  addSymbol(row, 'checkmark.circle.fill', size + 2, C.green);
  addText(row, 'Alles erledigt', F('semibold', size), C.text);
}

// ---------- Widgets ----------
function newWidget(padding) {
  const w = new ListWidget();
  w.backgroundColor = C.bg;
  w.url = SITE;
  w.setPadding(padding, padding, padding, padding);
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MINUTES * 60000);
  return w;
}

function smallWidget(m, res) {
  const w = newWidget(14);
  const top = w.addStack();
  top.layoutHorizontally();
  top.topAlignContent();
  goalRing(top, m, 46, 5, 13);
  top.addSpacer();
  const right = top.addStack();
  right.layoutVertically();
  right.spacing = 5;
  const s = right.addStack(); s.addSpacer(); streakLine(s, m, 12);
  const h = right.addStack(); h.addSpacer(); heartsLine(h, m, 10);
  w.addSpacer();

  const next = m.queue[0];
  if (next) {
    addText(w, m.listTitle || 'Als Nächstes', F('semibold', 11), C.muted);
    w.addSpacer(3);
    const row = w.addStack();
    row.layoutHorizontally();
    row.topAlignContent();
    row.spacing = 6;
    titleWithBang(row, next, F('semibold', 15), 2);
    w.addSpacer(4);
    const meta = w.addStack();
    meta.layoutHorizontally();
    const d = dueLabel(next.due, m.today);
    if (d) { addText(meta, d.text, F('semibold', 11), d.color); addText(meta, ' · ', F('medium', 11), C.muted); }
    addText(meta, `${m.openCount} offen`, F('medium', 11), C.muted);
  } else {
    emptyState(w, m, 14);
    w.addSpacer(4);
    addText(w, `${m.doneToday} heute erledigt`, F('medium', 11), C.muted);
  }
  return w;
}

function mediumWidget(m, res) {
  const w = newWidget(14);
  const body = w.addStack();
  body.layoutHorizontally();

  const left = body.addStack();
  left.layoutVertically();
  left.size = new Size(78, 0);
  const r = left.addStack(); r.addSpacer(); goalRing(r, m, 58, 6, 15); r.addSpacer();
  left.addSpacer(4);
  const lab = left.addStack(); lab.addSpacer(); addText(lab, 'heute', F('medium', 11), C.muted); lab.addSpacer();
  left.addSpacer();
  const s = left.addStack(); s.addSpacer(); streakLine(s, m, 13); s.addSpacer();
  left.addSpacer(5);
  const h = left.addStack(); h.addSpacer(); heartsLine(h, m, 11); h.addSpacer();

  body.addSpacer(12);

  const right = body.addStack();
  right.layoutVertically();
  const head = header(right, m, m.listTitle || 'Als Nächstes', 13);
  addText(head, `${m.openCount} offen`, F('medium', 11), C.muted);
  right.addSpacer(7);
  const shown = m.queue.slice(0, 4);
  if (!shown.length) emptyState(right, m, 14);
  shown.forEach((t, i) => { if (i) right.addSpacer(6); taskRow(right, t, m, 13); });
  right.addSpacer();
  const more = m.queue.length - shown.length;
  const foot = right.addStack();
  foot.layoutHorizontally();
  if (m.overdue) addText(foot, `${m.overdue} überfällig`, F('semibold', 10), C.red);
  else if (more > 0) addText(foot, `+${more} weitere`, F('medium', 10), C.muted);
  foot.addSpacer();
  const time = new Date(res.at);
  addText(foot, `${res.offline ? 'Offline · ' : ''}${pad(time.getHours())}:${pad(time.getMinutes())}`, F('medium', 10), C.muted);
  return w;
}

function largeWidget(m, res) {
  const w = newWidget(16);
  const top = w.addStack();
  top.layoutHorizontally();
  top.centerAlignContent();
  goalRing(top, m, 44, 5, 12);
  top.addSpacer(10);
  const titles = top.addStack();
  titles.layoutVertically();
  addText(titles, m.listTitle || 'Questlog', F('bold', 17), C.text);
  addText(titles, m.doneToday >= m.goal ? `Tagesziel geschafft · Level ${m.level}` : `Noch ${m.goal - m.doneToday} bis zum Tagesziel · Level ${m.level}`, F('medium', 11), C.muted);
  top.addSpacer();
  const stats = top.addStack();
  stats.layoutVertically();
  stats.spacing = 5;
  const s = stats.addStack(); s.addSpacer(); streakLine(s, m, 13);
  const h = stats.addStack(); h.addSpacer(); heartsLine(h, m, 11);

  w.addSpacer(12);
  const limit = 9;
  const due = m.queue.slice(0, Math.min(m.dueCount, limit));
  const rest = m.queue.slice(m.dueCount, m.dueCount + (limit - due.length));
  if (!m.queue.length) emptyState(w, m, 15);
  if (due.length) {
    addText(w, 'Heute fällig', F('semibold', 11), C.muted);
    w.addSpacer(5);
    due.forEach((t, i) => { if (i) w.addSpacer(7); taskRow(w, t, m, 14); });
  }
  if (rest.length) {
    if (due.length) w.addSpacer(10);
    addText(w, due.length ? 'Danach' : 'Als Nächstes', F('semibold', 11), C.muted);
    w.addSpacer(5);
    rest.forEach((t, i) => { if (i) w.addSpacer(7); taskRow(w, t, m, 14); });
  }
  w.addSpacer();
  footer(w, m, res, m.queue.length - due.length - rest.length);
  return w;
}

function accessoryWidget(family, m) {
  const w = new ListWidget();
  w.url = SITE;
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MINUTES * 60000);
  const next = m.queue[0];
  const white = Color.white();
  if (family === 'accessoryInline') {
    addText(w, next ? `${m.doneToday}/${m.goal} · ${next.title}` : `${m.doneToday}/${m.goal} · Alles erledigt`, Font.systemFont(12), white);
    return w;
  }
  if (family === 'accessoryCircular') {
    const ring = w.addStack();
    ring.size = new Size(58, 58);
    ring.backgroundImage = ringImage(m.doneToday / m.goal, 58, 6, Color.white());
    ring.centerAlignContent();
    addText(ring, `${m.doneToday}/${m.goal}`, F('bold', 14), white);
    return w;
  }
  const head = w.addStack();
  head.layoutHorizontally();
  head.centerAlignContent();
  head.spacing = 4;
  addText(head, `${m.doneToday}/${m.goal} heute`, F('bold', 13), white);
  addSymbol(head, 'flame.fill', 11, white);
  addText(head, m.streak, F('bold', 13), white);
  addText(w, next ? next.title : 'Alles erledigt', F('semibold', 13), white, 2);
  addText(w, `${m.openCount} offen${m.overdue ? ` · ${m.overdue} überfällig` : ''}`, Font.systemFont(11), white);
  return w;
}

function messageWidget(family, title, text) {
  const accessory = String(family || '').startsWith('accessory');
  const w = accessory ? new ListWidget() : newWidget(14);
  if (accessory) {
    addText(w, title, F('semibold', 12), Color.white(), 2);
    return w;
  }
  // Tippen startet das Skript in Scriptable (dort meldest du dich an)
  w.url = 'scriptable:///run/' + encodeURIComponent(Script.name());
  const head = w.addStack();
  head.centerAlignContent();
  head.spacing = 6;
  addSymbol(head, 'checkmark.circle.fill', 15, C.accent);
  addText(head, 'Questlog', F('bold', 15), C.text);
  w.addSpacer(8);
  addText(w, title, F('semibold', 14), C.text, 3);
  w.addSpacer(4);
  addText(w, text, F('medium', 12), C.muted, 4);
  w.addSpacer();
  return w;
}

async function makeWidget(family, opts) {
  const res = await load();
  if (res.state === 'login') return messageWidget(family, 'Bitte anmelden', 'Öffne Scriptable und tippe auf das Skript Questlog.');
  if (res.state === 'error') return messageWidget(family, 'Keine Verbindung', 'Das Widget versucht es in ein paar Minuten wieder.');
  const m = buildModel(res.data, opts);
  if (String(family).startsWith('accessory')) return accessoryWidget(family, m);
  if (family === 'small') return smallWidget(m, res);
  if (family === 'large' || family === 'extraLarge') return largeWidget(m, res);
  return mediumWidget(m, res);
}

// ---------- Selbst-Update ----------
// Holt höchstens alle 6 Stunden die aktuelle Fassung von der Website und ersetzt dieses Skript,
// wenn dort eine höhere VERSION steht. Die neue Fassung gilt ab dem nächsten Lauf.
const UPDATE_KEY = 'questlog.lastUpdateCheck';
async function selfUpdate(force = false) {
  try {
    const last = Keychain.contains(UPDATE_KEY) ? Number(Keychain.get(UPDATE_KEY)) : 0;
    if (!force && Date.now() - last < 6 * 3600000) return false;
    Keychain.set(UPDATE_KEY, String(Date.now()));
    const req = new Request(`${SCRIPT_URL}?t=${Date.now()}`);
    req.timeoutInterval = 15;
    const code = await req.loadString();
    if (!req.response || req.response.statusCode !== 200) return false;
    const found = code.match(/const VERSION = (\d+);/);
    if (!found || Number(found[1]) <= VERSION) return false;
    if (!code.includes('Questlog-Widget für Scriptable') || code.length < 5000) return false;
    const path = module.filename;
    const fm = path.includes('Mobile Documents') ? FileManager.iCloud() : FileManager.local();
    fm.writeString(path, code);
    return true;
  } catch (e) {
    return false;
  }
}

// ---------- In der Scriptable-App ----------
async function loginFlow(message) {
  const a = new Alert();
  a.title = 'Bei Questlog anmelden';
  a.message = message || 'Gleiche E-Mail und gleiches Passwort wie in der Chrome-Erweiterung. Das Passwort wird nicht gespeichert.';
  const mail = a.addTextField('E-Mail');
  if (mail && typeof mail.setEmailAddressKeyboard === 'function') mail.setEmailAddressKeyboard();
  a.addSecureTextField('Passwort');
  a.addAction('Anmelden');
  a.addCancelAction('Abbrechen');
  if ((await a.presentAlert()) === -1) return false;
  const email = a.textFieldValue(0).trim();
  const password = a.textFieldValue(1);
  if (!email || !password) return loginFlow('Bitte E-Mail und Passwort eingeben.');
  try {
    await signIn(email, password);
    return true;
  } catch (e) {
    if (e.status === 400 || e.status === 401) return loginFlow('E-Mail oder Passwort stimmt nicht. Versuch es nochmal.');
    return loginFlow(`Keine Verbindung zum Server (${e.message}). Versuch es nochmal.`);
  }
}

async function runInApp(opts) {
  if (await selfUpdate(true)) {
    const u = new Alert();
    u.title = 'Widget aktualisiert';
    u.message = 'Die neue Fassung ist installiert. Tippe das Skript noch einmal an.';
    u.addAction('OK');
    await u.presentAlert();
    return;
  }
  if (!readSession()) {
    const ok = await loginFlow();
    if (!ok) return;
  }
  for (;;) {
    const s = readSession();
    if (!s) { if (!(await loginFlow())) return; continue; }
    const a = new Alert();
    a.title = 'Questlog-Widget';
    a.message = `Angemeldet${s.email ? ' als ' + s.email : ''}.\n\nHalte jetzt den Home-Bildschirm gedrückt, tippe auf +, wähle Scriptable und danach bei „Script“ Questlog.`;
    a.addAction('Vorschau mittel');
    a.addAction('Vorschau klein');
    a.addAction('Vorschau groß');
    a.addAction('Questlog öffnen');
    a.addDestructiveAction('Abmelden');
    a.addCancelAction('Fertig');
    const i = await a.presentSheet();
    if (i === -1) return;
    if (i === 0) await (await makeWidget('medium', opts)).presentMedium();
    if (i === 1) await (await makeWidget('small', opts)).presentSmall();
    if (i === 2) await (await makeWidget('large', opts)).presentLarge();
    if (i === 3) { Safari.open(SITE); return; }
    if (i === 4) { await signOut(); return; }
  }
}

function parseParam(raw) {
  const opts = { goal: 3, list: null };
  for (const part of String(raw || '').split(',').map((x) => x.trim()).filter(Boolean)) {
    if (/^\d+$/.test(part)) opts.goal = Math.max(1, Math.min(20, Number(part)));
    else opts.list = part;
  }
  return opts;
}

const OPTS = parseParam(args.widgetParameter);
if (config.runsInWidget) {
  await selfUpdate();
  Script.setWidget(await makeWidget(config.widgetFamily, OPTS));
} else {
  await runInApp(OPTS);
}
Script.complete();
