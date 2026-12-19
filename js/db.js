// Armazenamento local (IndexedDB). Nada sai do aparelho.
const DB_NAME = 'trivect';
const DB_VER = 1;
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(DB_NAME, DB_VER);
    r.onupgradeneeded = () => {
      const d = r.result;
      if (!d.objectStoreNames.contains('activities')) d.createObjectStore('activities', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('summaries')) d.createObjectStore('summaries', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => { dbp = null; rej(r.error); };
  });
  return dbp;
}

function run(stores, mode, fn) {
  return open().then((d) => new Promise((res, rej) => {
    const t = d.transaction(stores, mode);
    let out;
    t.oncomplete = () => res(out && typeof out === 'object' && 'result' in out ? out.result : out);
    t.onerror = () => rej(t.error);
    t.onabort = () => rej(t.error);
    out = fn(t);
  }));
}

export function summaryOf(a) {
  const { id, type, name, start, end, source, stats } = a;
  const s = stats ? { ...stats } : {};
  delete s.cum; delete s.mov; delete s.splits;
  return { id, type, name, start, end, source, stats: s, gaps: (a.gaps || []).length };
}

export function saveActivity(a) {
  return run(['activities', 'summaries'], 'readwrite', (t) => {
    t.objectStore('activities').put(a);
    t.objectStore('summaries').put(summaryOf(a));
  });
}
export const getActivity = (id) => run('activities', 'readonly', (t) => t.objectStore('activities').get(id));
export const getAllActivities = () => run('activities', 'readonly', (t) => t.objectStore('activities').getAll());
export async function listSummaries() {
  const all = await run('summaries', 'readonly', (t) => t.objectStore('summaries').getAll());
  return (all || []).sort((a, b) => b.start - a.start);
}
export const deleteActivity = (id) => run(['activities', 'summaries'], 'readwrite', (t) => {
  t.objectStore('activities').delete(id);
  t.objectStore('summaries').delete(id);
});
export const kvGet = (k) => run('kv', 'readonly', (t) => t.objectStore('kv').get(k));
export const kvSet = (k, v) => run('kv', 'readwrite', (t) => { t.objectStore('kv').put(v, k); });
export const kvDel = (k) => run('kv', 'readwrite', (t) => { t.objectStore('kv').delete(k); });

export async function requestPersist() {
  try {
    if (navigator.storage && navigator.storage.persist) {
      if (await navigator.storage.persisted()) return true;
      return await navigator.storage.persist();
    }
  } catch (e) { /* ignora */ }
  return false;
}
