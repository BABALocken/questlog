// Gamification: XP, Level, Streak, Tagesziel und Erfolge – alles aus den XP-Ereignissen abgeleitet,
// damit es auf allen Geräten gleich aussieht.

export const todayStr = (d = new Date()) => {
  const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};
export const dayOf = (iso) => todayStr(new Date(iso));
export const addDays = (str, n) => {
  const [y, m, d] = str.split('-').map(Number);
  return todayStr(new Date(y, m - 1, d + n));
};

export const PRIO_BONUS = { 0: 0, 1: 10, 2: 5, 3: 2 };
export const COMBO_WINDOW = 10 * 60_000; // 10 Minuten

/** XP, die eine Aufgabe beim Abhaken bringt. combo = wievielte Aufgabe in Folge (1 = keine Kombo). */
export function rewardFor(task, { when = new Date(), combo = 1 } = {}) {
  const sub = !!task.parent_id;
  let xp = (sub ? 5 : 10) + (sub ? 0 : PRIO_BONUS[task.priority || 0] || 0);
  let reason = sub ? 'subtask' : 'task';
  if (task.starred && !sub) { xp *= 2; reason = 'starred'; }
  const onTime = !!task.due && todayStr(when) <= task.due;
  if (onTime) xp += 5;
  const comboBonus = Math.min(Math.max(combo - 1, 0) * 2, 10);
  xp += comboBonus;
  return { xp, reason, onTime, comboBonus };
}

/** Kombo: Aufgaben, die jeweils innerhalb von 10 Minuten nacheinander erledigt wurden. */
export function comboAt(events, now = Date.now()) {
  const times = events.map((e) => new Date(e.created_at).getTime()).filter((t) => t <= now).sort((a, b) => b - a);
  if (!times.length || now - times[0] > COMBO_WINDOW) return 1;
  let chain = 1;
  for (let i = 1; i < times.length && times[i - 1] - times[i] <= COMBO_WINDOW; i++) chain++;
  return chain + 1;
}

export const xpNeeded = (level) => 100 + (level - 1) * 50;

export function levelInfo(total) {
  let level = 1, rest = total;
  while (rest >= xpNeeded(level)) { rest -= xpNeeded(level); level++; }
  return { level, into: rest, need: xpNeeded(level), title: titleFor(level) };
}

const TITLES = [[1, 'Lehrling'], [3, 'Abenteurer'], [5, 'Entdecker'], [8, 'Held'], [12, 'Meister'], [18, 'Großmeister'], [25, 'Legende']];
export function titleFor(level) {
  let t = TITLES[0][1];
  for (const [l, name] of TITLES) if (level >= l) t = name;
  return t;
}

export const MAX_HEARTS = 3;

/**
 * Streak mit Herzen als Leben:
 * - Tag mit mindestens einer erledigten Aufgabe: Streak +1.
 * - Tagesziel erreicht: +1 Herz (höchstens 3).
 * - Tag ohne erledigte Aufgabe: kostet ein Herz, der Streak bleibt. Ohne Herzen reißt der Streak.
 * - Heute zählt erst, wenn etwas erledigt ist. Ein leerer heutiger Tag kostet noch nichts.
 */
export function streakAndHearts(perDay, goal, today = todayStr()) {
  const days = [...perDay.keys()].sort();
  let hearts = MAX_HEARTS, streak = 0, best = 0, lostOn = null;
  const saved = [];
  if (!days.length) return { streak, best, hearts, saved, lostOn };
  for (let d = days[0]; d < today; d = addDays(d, 1)) {
    const n = perDay.get(d) || 0;
    if (n > 0) {
      streak++;
      if (n >= goal) hearts = Math.min(MAX_HEARTS, hearts + 1);
    } else if (streak > 0) {
      if (hearts > 0) { hearts--; saved.push(d); }
      else { streak = 0; lostOn = d; }
    }
    best = Math.max(best, streak);
  }
  const nt = perDay.get(today) || 0;
  if (nt > 0) { streak++; if (nt >= goal) hearts = Math.min(MAX_HEARTS, hearts + 1); }
  best = Math.max(best, streak);
  return { streak, best, hearts, saved, lostOn };
}

export function stats(events, goal = 3) {
  const total = events.reduce((s, e) => s + (e.xp || 0), 0);
  const perDay = new Map();
  for (const e of events) {
    const d = dayOf(e.created_at);
    perDay.set(d, (perDay.get(d) || 0) + 1);
  }
  const today = todayStr();
  const { streak, best, hearts, saved, lostOn } = streakAndHearts(perDay, goal, today);
  const hours = events.map((e) => new Date(e.created_at).getHours());
  // Längste Kombo-Kette
  const ts = events.map((e) => new Date(e.created_at).getTime()).sort((a, b) => a - b);
  let maxCombo = ts.length ? 1 : 0, c = 1;
  for (let i = 1; i < ts.length; i++) { c = ts[i] - ts[i - 1] <= COMBO_WINDOW ? c + 1 : 1; maxCombo = Math.max(maxCombo, c); }
  const bestDay = Math.max(0, ...perDay.values());
  return {
    total,
    level: levelInfo(total),
    streak,
    bestStreak: best,
    hearts,
    maxHearts: MAX_HEARTS,
    savedDays: saved,
    lostOn,
    doneToday: perDay.get(today) || 0,
    goal,
    count: events.length,
    onTime: events.filter((e) => e.on_time).length,
    starred: events.filter((e) => e.reason === 'starred').length,
    goalDays: [...perDay.values()].filter((n) => n >= goal).length,
    early: hours.some((h) => h < 8),
    perDay,
    maxCombo,
    bestDay,
    late: hours.some((h) => h >= 23),
  };
}

export const ACHIEVEMENTS = [
  { id: 'first',    icon: 'check',  name: 'Erster Haken',       desc: 'Erledige deine erste Aufgabe.',           test: (s) => s.count >= 1 },
  { id: 'ten',      icon: 'gem',    name: 'Warmgelaufen',       desc: 'Erledige 10 Aufgaben.',                    test: (s) => s.count >= 10 },
  { id: 'fifty',    icon: 'gem',    name: 'Routine',            desc: 'Erledige 50 Aufgaben.',                    test: (s) => s.count >= 50 },
  { id: 'hundred',  icon: 'trophy', name: 'Hunderter',          desc: 'Erledige 100 Aufgaben.',                   test: (s) => s.count >= 100 },
  { id: 'goal',     icon: 'heart',  name: 'Tagesziel',          desc: 'Erreiche dein Tagesziel.',                 test: (s) => s.goalDays >= 1 },
  { id: 'goal7',    icon: 'heart',  name: 'Zielstrebig',        desc: 'Erreiche dein Tagesziel an 7 Tagen.',      test: (s) => s.goalDays >= 7 },
  { id: 'saved',    icon: 'heart',  name: 'Gerettet',           desc: 'Ein Herz hat deinen Streak geschützt.',    test: (s) => s.savedDays.length >= 1 },
  { id: 'streak3',  icon: 'flame',  name: 'Drei am Stück',      desc: '3 Tage in Folge etwas erledigen.',         test: (s) => s.bestStreak >= 3 },
  { id: 'streak7',  icon: 'flame',  name: 'Eine Woche',         desc: '7 Tage in Folge etwas erledigen.',         test: (s) => s.bestStreak >= 7 },
  { id: 'streak30', icon: 'flame',  name: 'Monatsfeuer',        desc: '30 Tage in Folge etwas erledigen.',        test: (s) => s.bestStreak >= 30 },
  { id: 'ontime',   icon: 'cal',    name: 'Pünktlich',          desc: '10 Aufgaben bis zum Fälligkeitsdatum.',    test: (s) => s.onTime >= 10 },
  { id: 'boss',     icon: 'star',   name: 'Große Brocken',      desc: '10 markierte Aufgaben erledigen.',         test: (s) => s.starred >= 10 },
  { id: 'early',    icon: 'sun',    name: 'Frühstart',          desc: 'Etwas vor 8 Uhr erledigen.',               test: (s) => s.early },
  { id: 'late',     icon: 'moon',   name: 'Nachtschicht',       desc: 'Etwas nach 23 Uhr erledigen.',             test: (s) => s.late },
  { id: 'combo3',   icon: 'flame',  name: 'Kettenreaktion',     desc: 'Eine Kombo von 3 Aufgaben schaffen.',      test: (s) => s.maxCombo >= 3 },
  { id: 'combo5',   icon: 'flame',  name: 'Im Flow',            desc: 'Eine Kombo von 5 Aufgaben schaffen.',      test: (s) => s.maxCombo >= 5 },
  { id: 'tower5',   icon: 'brick',  name: 'Turmbauer',          desc: '5 Aufgaben an einem Tag erledigen.',      test: (s) => s.bestDay >= 5 },
  { id: 'tower10',  icon: 'brick',  name: 'Hochhaus',           desc: '10 Aufgaben an einem Tag erledigen.',     test: (s) => s.bestDay >= 10 },
  { id: 'lvl5',     icon: 'trophy', name: 'Level 5',            desc: 'Erreiche Level 5.',                        test: (s) => s.level.level >= 5 },
  { id: 'lvl10',    icon: 'trophy', name: 'Level 10',           desc: 'Erreiche Level 10.',                       test: (s) => s.level.level >= 10 },
];

export const unlocked = (s) => ACHIEVEMENTS.filter((a) => a.test(s)).map((a) => a.id);

// Schnell-Eingabe: "!1" Priorität, "@heute", "@morgen", "@fr" Datum
export function parseQuick(raw) {
  let title = ` ${raw} `;
  let priority = 0, due = null;
  title = title.replace(/\s!([1-3])(?=\s)/g, (_, n) => { priority = Number(n); return ' '; });
  const rel = { heute: 0, morgen: 1, 'übermorgen': 2 };
  const wd = { mo: 1, di: 2, mi: 3, do: 4, fr: 5, sa: 6, so: 0, montag: 1, dienstag: 2, mittwoch: 3, donnerstag: 4, freitag: 5, samstag: 6, sonntag: 0 };
  title = title.replace(/\s@([a-zäöüß]+)(?=\s)/gi, (m, w) => {
    const k = w.toLowerCase();
    if (k in rel) { due = addDays(todayStr(), rel[k]); return ' '; }
    if (k in wd) { const now = new Date().getDay(); due = addDays(todayStr(), (wd[k] - now + 7) % 7); return ' '; }
    return m;
  });
  return { title: title.trim().replace(/\s+/g, ' '), priority, due };
}

const prioRank = (p) => (p ? p : 9);
/** Was als Nächstes dran ist: heute Fälliges nach Priorität, sonst die Reihenfolge der ersten Liste. */
export function nextQueue(state, settings = {}) {
  const t0 = todayStr();
  const open = state.tasks.filter((t) => !t.completed && !t.parent_id);
  const due = open.filter((t) => t.due && t.due <= t0)
    .sort((a, b) => prioRank(a.priority) - prioRank(b.priority) || (a.due || '').localeCompare(b.due || '') || a.position - b.position);
  if (due.length) return { label: 'Heute', tasks: due };
  const lists = [...state.lists].sort((a, b) => a.position - b.position);
  const list = lists.find((l) => l.id === settings.view) || lists[0];
  if (!list) return { label: 'Aufgaben', tasks: [] };
  return { label: list.title, tasks: open.filter((t) => t.list_id === list.id).sort((a, b) => a.position - b.position) };
}
