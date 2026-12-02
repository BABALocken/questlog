// Speicher-Abstraktion: chrome.storage.local in der Extension, localStorage in der Web-Version.
const ext = typeof chrome !== 'undefined' && chrome?.storage?.local;

export const isExtension = !!ext;

export async function get(key, fallback = null) {
  if (ext) {
    const r = await chrome.storage.local.get(key);
    return r[key] ?? fallback;
  }
  try {
    const raw = localStorage.getItem('ql:' + key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export async function set(obj) {
  if (ext) return chrome.storage.local.set(obj);
  for (const [k, v] of Object.entries(obj)) {
    try {
      if (v === undefined || v === null) localStorage.removeItem('ql:' + k);
      else localStorage.setItem('ql:' + k, JSON.stringify(v));
    } catch (e) {
      console.warn('[Questlog] Speichern fehlgeschlagen', e);
    }
  }
}

export async function remove(key) {
  if (ext) return chrome.storage.local.remove(key);
  localStorage.removeItem('ql:' + key);
}

// Ruft cb({key: newValue}) auf, wenn ein anderer Kontext (Hintergrund, anderes Fenster) etwas ändert.
export function onChange(cb) {
  if (ext) {
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local') return;
      const out = {};
      for (const [k, v] of Object.entries(changes)) out[k] = v.newValue;
      cb(out);
    });
    return;
  }
  window.addEventListener('storage', (e) => {
    if (!e.key || !e.key.startsWith('ql:')) return;
    let val = null;
    try { val = e.newValue == null ? null : JSON.parse(e.newValue); } catch {}
    cb({ [e.key.slice(3)]: val });
  });
}
