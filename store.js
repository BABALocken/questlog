// Lokaler Datenspeicher (local-first) mit Outbox für die Synchronisation.
import * as storage from './storage.js';

export const STATE_KEY = 'state';
export const CONTEXT_ID = (crypto.randomUUID?.() || String(Math.random())).slice(0, 8);

export const COLUMNS = {
  lists: ['id', 'title', 'position', 'created_at', 'updated_at'],
  tasks: ['id', 'list_id', 'parent_id', 'title', 'notes', 'due', 'starred', 'completed',
          'completed_at', 'position', 'priority', 'created_at', 'updated_at'],
  xp_events: ['id', 'task_id', 'xp', 'reason', 'on_time', 'created_at'],
};

export const uid = () => crypto.randomUUID();
export const nowIso = () => new Date().toISOString();

export function emptyState() {
  return { lists: [], tasks: [], xp_events: [], outbox: [], rev: null };
}

// Standardwerte, damit jede Zeile alle Spalten hat (PostgREST verlangt bei Sammel-Upserts gleiche Schlüssel)
const DEFAULTS = {
  lists: { position: 0 },
  tasks: { parent_id: null, notes: '', due: null, starred: false, completed: false, completed_at: null, position: 0, priority: 0 },
  xp_events: { task_id: null, reason: 'task', on_time: false },
};

export function pick(table, row) {
  const out = {};
  const now = new Date().toISOString();
  for (const c of COLUMNS[table]) {
    if (c in row && row[c] !== undefined) out[c] = row[c];
    else if (c in DEFAULTS[table]) out[c] = DEFAULTS[table][c];
    else if (c === 'created_at' || c === 'updated_at') out[c] = now;
  }
  return out;
}

export async function read() {
  const s = await storage.get(STATE_KEY);
  const st = Object.assign(emptyState(), s || {});
  return st;
}

export async function write(state) {
  state.rev = { by: CONTEXT_ID, at: Date.now() };
  await storage.set({ [STATE_KEY]: state });
  return state;
}

export function newList(title, position = Date.now()) {
  const t = nowIso();
  return { id: uid(), title, position, created_at: t, updated_at: t };
}

export function newTask(fields) {
  const t = nowIso();
  return {
    id: uid(), list_id: null, parent_id: null, title: '', notes: '', due: null,
    starred: false, completed: false, completed_at: null, position: 0, priority: 0,
    created_at: t, updated_at: t, ...fields,
  };
}

/** Wendet eine Operation auf einen Zustand an (wird für lokale Änderungen und nach jedem Pull genutzt). */
export function applyOp(state, op) {
  const arr = state[op.table];
  if (!arr) return state;
  if (op.type === 'upsert') {
    const i = arr.findIndex((r) => r.id === op.row.id);
    if (i >= 0) arr[i] = { ...arr[i], ...op.row };
    else arr.push({ ...op.row });
  } else if (op.type === 'delete') {
    if (op.table === 'lists') {
      state.lists = state.lists.filter((l) => l.id !== op.id);
      state.tasks = state.tasks.filter((t) => t.list_id !== op.id);
    } else if (op.table === 'tasks') {
      const gone = descendants(state.tasks, op.id);
      gone.add(op.id);
      state.tasks = state.tasks.filter((t) => !gone.has(t.id));
    } else {
      state[op.table] = arr.filter((r) => r.id !== op.id);
    }
  }
  return state;
}

export function descendants(tasks, id) {
  const out = new Set();
  let frontier = [id];
  while (frontier.length) {
    const next = [];
    for (const t of tasks) if (frontier.includes(t.parent_id) && !out.has(t.id)) { out.add(t.id); next.push(t.id); }
    frontier = next;
  }
  return out;
}

/**
 * Führt Operationen lokal aus und legt sie (bei aktivem Sync) in die Outbox.
 * ops: [{type:'upsert', table, row} | {type:'delete', table, id}]
 */
export function mutate(state, ops, { queue = true } = {}) {
  for (const op of ops) {
    const id = op.type === 'upsert' ? op.row.id : op.id;
    // Abhängige Outbox-Einträge entfernen, die nach einem Löschen ins Leere zeigen würden
    if (queue && op.type === 'delete') {
      let dropped = new Set();
      if (op.table === 'lists') dropped = new Set(state.tasks.filter((t) => t.list_id === id).map((t) => t.id));
      if (op.table === 'tasks') dropped = descendants(state.tasks, id);
      if (dropped.size) state.outbox = state.outbox.filter((o) => !(o.table === 'tasks' && dropped.has(o.id)));
    }
    applyOp(state, op);
    if (queue) {
      const row = op.type === 'upsert'
        ? pick(op.table, state[op.table].find((r) => r.id === id) || op.row)
        : undefined;
      state.outbox = state.outbox.filter((o) => !(o.table === op.table && o.id === id));
      state.outbox.push({ seq: uid(), type: op.type, table: op.table, id, row });
    }
  }
  return state;
}

/** Baut aus einem Server-Snapshot plus noch nicht gesendeten Änderungen den neuen lokalen Zustand. */
export function rebase(snapshot, outbox) {
  const st = { ...emptyState(), lists: snapshot.lists, tasks: snapshot.tasks, xp_events: snapshot.xp_events, outbox };
  for (const op of outbox) applyOp(st, op.type === 'upsert' ? { ...op, row: op.row } : op);
  return st;
}

/** Alle lokalen Daten in die Outbox legen (erste Anmeldung auf einem Gerät mit lokalen Aufgaben). */
export function enqueueAll(state) {
  const ops = [];
  for (const l of [...state.lists].sort((a, b) => a.position - b.position)) ops.push({ type: 'upsert', table: 'lists', row: l });
  const tasks = [...state.tasks].sort((a, b) => (a.parent_id ? 1 : 0) - (b.parent_id ? 1 : 0));
  for (const t of tasks) ops.push({ type: 'upsert', table: 'tasks', row: t });
  for (const x of state.xp_events) ops.push({ type: 'upsert', table: 'xp_events', row: x });
  state.outbox = [];
  return mutate(state, ops);
}

/** Lokaler Zustand ist nur die unberührte Standardliste? Dann nicht hochladen (vermeidet Duplikate). */
export function isPristine(state) {
  return state.tasks.length === 0 && state.xp_events.length === 0 &&
    state.lists.length <= 1 && (state.lists[0]?.title ?? 'Meine Aufgaben') === 'Meine Aufgaben';
}
