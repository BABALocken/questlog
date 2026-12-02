// Synchronisation mit Supabase über die REST-API (PostgREST + Auth). Keine externen Bibliotheken.
import * as storage from './storage.js';
import * as store from './store.js';
import { DEFAULT_CONFIG } from './config.js';

const CONFIG_KEY = 'config';     // { url, key }
const SESSION_KEY = 'session';   // { access_token, refresh_token, expires_at, user }
const STATUS_KEY = 'syncStatus'; // { state, at, message }
const PAGE = 1000;

export class SyncError extends Error {
  constructor(message, { status = 0, kind = 'network' } = {}) {
    super(message);
    this.status = status;
    this.kind = kind; // network | auth | client | server
  }
}

export async function getConfig() {
  const c = await storage.get(CONFIG_KEY);
  return c && c.url && c.key ? c : DEFAULT_CONFIG;
}
export const usesDefaultConfig = async () => !(await storage.get(CONFIG_KEY));
export const setConfig = (cfg) => storage.set({ [CONFIG_KEY]: cfg });
export const getSession = () => storage.get(SESSION_KEY);
export const getStatus = () => storage.get(STATUS_KEY);

function normUrl(url) {
  return String(url || '').trim().replace(/\/+$/, '');
}

async function setStatus(state, message = '') {
  const s = { state, message, at: Date.now() };
  await storage.set({ [STATUS_KEY]: s });
  return s;
}

async function http(cfg, path, { method = 'GET', body, token, headers = {} } = {}) {
  let res;
  try {
    res = await fetch(normUrl(cfg.url) + path, {
      method,
      headers: {
        apikey: cfg.key,
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    throw new SyncError('Keine Verbindung zum Server.', { kind: 'network' });
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!res.ok) {
    const msg = (data && (data.msg || data.message || data.error_description || data.error)) || `HTTP ${res.status}`;
    let kind = res.status === 401 ? 'auth' : res.status >= 500 ? 'server' : 'client';
    // Datenbank kennt eine Spalte noch nicht: Änderungen behalten statt verwerfen
    if (data && (data.code === 'PGRST204' || data.code === '42703' || /column .* (does not exist|not find)|schema cache/i.test(String(data.message || '')))) kind = 'schema';
    throw new SyncError(String(msg), { status: res.status, kind });
  }
  return data;
}

function toSession(data) {
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: data.expires_at ? data.expires_at * 1000 : Date.now() + (data.expires_in || 3600) * 1000,
    user: data.user ? { id: data.user.id, email: data.user.email } : null,
  };
}

// ---------- Auth ----------
export async function signIn(email, password) {
  const cfg = await requireConfig();
  const data = await http(cfg, '/auth/v1/token?grant_type=password', { method: 'POST', body: { email, password } });
  const session = toSession(data);
  await storage.set({ [SESSION_KEY]: session });
  return session;
}

export async function signUp(email, password) {
  const cfg = await requireConfig();
  const data = await http(cfg, '/auth/v1/signup', { method: 'POST', body: { email, password } });
  if (data && data.access_token) {
    const session = toSession(data);
    await storage.set({ [SESSION_KEY]: session });
    return { session };
  }
  return { needsConfirmation: true };
}

export async function signOut() {
  const cfg = await getConfig();
  const session = await getSession();
  if (cfg && session) {
    try { await http(cfg, '/auth/v1/logout', { method: 'POST', token: session.access_token }); } catch {}
  }
  await storage.remove(SESSION_KEY);
  await setStatus('off');
}

async function requireConfig() {
  const cfg = await getConfig();
  if (!cfg || !cfg.url || !cfg.key) throw new SyncError('Supabase-URL und Key fehlen.', { kind: 'client' });
  return cfg;
}

async function validSession(cfg, force = false) {
  const session = await getSession();
  if (!session) return null;
  if (!force && session.expires_at - Date.now() > 60_000) return session;
  try {
    const data = await http(cfg, '/auth/v1/token?grant_type=refresh_token', {
      method: 'POST', body: { refresh_token: session.refresh_token },
    });
    const next = toSession(data);
    next.user = next.user || session.user;
    await storage.set({ [SESSION_KEY]: next });
    return next;
  } catch (e) {
    if (e.kind === 'client' || e.kind === 'auth') {
      await storage.remove(SESSION_KEY);
      return null;
    }
    throw e;
  }
}

// ---------- Datenzugriff ----------
async function authed(cfg, path, opts) {
  let session = await validSession(cfg);
  if (!session) throw new SyncError('Bitte neu anmelden.', { kind: 'auth' });
  try {
    return await http(cfg, path, { ...opts, token: session.access_token });
  } catch (e) {
    if (e.kind !== 'auth') throw e;
    session = await validSession(cfg, true);
    if (!session) throw new SyncError('Bitte neu anmelden.', { kind: 'auth' });
    return http(cfg, path, { ...opts, token: session.access_token });
  }
}

async function fetchAll(cfg, table) {
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await authed(cfg, `/rest/v1/${table}?select=*&order=id&limit=${PAGE}&offset=${offset}`);
    rows.push(...page);
    if (page.length < PAGE) break;
  }
  return rows.map((r) => store.pick(table, r));
}

/** Sendet die Outbox in Gruppen. Gibt die Liste der erfolgreich (oder endgültig verworfen) erledigten seq zurück. */
async function flush(cfg, outbox) {
  const done = [];
  const dropped = [];
  // Aufeinanderfolgende Operationen gleichen Typs/Tabelle bündeln
  const groups = [];
  for (const op of outbox) {
    const g = groups[groups.length - 1];
    if (g && g.type === op.type && g.table === op.table) g.ops.push(op);
    else groups.push({ type: op.type, table: op.table, ops: [op] });
  }
  for (const g of groups) {
    try {
      if (g.type === 'upsert') {
        let rows = g.ops.map((o) => store.pick(g.table, o.row));
        if (g.table === 'tasks') rows.sort((a, b) => (a.parent_id ? 1 : 0) - (b.parent_id ? 1 : 0));
        await authed(cfg, `/rest/v1/${g.table}?on_conflict=id`, {
          method: 'POST', body: rows,
          headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
        });
      } else {
        const ids = g.ops.map((o) => o.id).join(',');
        await authed(cfg, `/rest/v1/${g.table}?id=in.(${ids})`, {
          method: 'DELETE', headers: { Prefer: 'return=minimal' },
        });
      }
      done.push(...g.ops.map((o) => o.seq));
    } catch (e) {
      if (e.kind === 'client') {
        // Dauerhaft ungültig (z. B. Liste wurde auf einem anderen Gerät gelöscht) – verwerfen, sonst hängt die Outbox.
        console.warn('[Questlog] Änderung verworfen:', e.message, g);
        dropped.push(...g.ops.map((o) => o.seq));
        continue;
      }
      return { done: [...done, ...dropped], error: e };
    }
  }
  return { done: [...done, ...dropped], error: null };
}

let running = null;

/** Komplette Synchronisation: Outbox senden, dann alles vom Server holen und lokal zusammenführen. */
export function syncNow() {
  if (running) return running;
  running = (async () => {
    try {
      const cfg = await getConfig();
      const session = await getSession();
      if (!cfg?.url || !cfg?.key || !session) return setStatus('off');
      await setStatus('syncing');

      let state = await store.read();
      if (state.outbox.length) {
        const { done, error } = await flush(cfg, state.outbox);
        state = await store.read();
        const doneSet = new Set(done);
        state.outbox = state.outbox.filter((o) => !doneSet.has(o.seq));
        await store.write(state);
        if (error) throw error;
      }

      const [lists, tasks, xp_events] = await Promise.all([
        fetchAll(cfg, 'lists'), fetchAll(cfg, 'tasks'), fetchAll(cfg, 'xp_events'),
      ]);

      const latest = await store.read();
      const next = store.rebase({ lists, tasks, xp_events }, latest.outbox);
      await store.write(next);
      return setStatus('ok');
    } catch (e) {
      const state = e.kind === 'auth' ? 'auth' : e.kind === 'network' ? 'offline' : 'error';
      const msg = e.kind === 'schema' ? 'Die Datenbank braucht ein Update (Spalte fehlt). Deine Änderungen bleiben gespeichert, bis es eingespielt ist.' : e.message;
      return setStatus(state, msg);
    } finally {
      running = null;
    }
  })();
  return running;
}

/** Nach dem Anmelden: lokale Daten (falls vorhanden) hochladen und mit dem Konto zusammenführen. */
export async function afterLogin() {
  let state = await store.read();
  if (store.isPristine(state)) {
    state = store.emptyState();
  } else {
    state = store.enqueueAll(state);
  }
  await store.write(state);
  return syncNow();
}
