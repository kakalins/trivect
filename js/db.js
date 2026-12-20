// Armazenamento local (IndexedDB). Nada sai do aparelho.
const DB_NAME = 'trivect';
const DB_VER = 3;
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
      // Fase 2
      if (!d.objectStoreNames.contains('markers')) {
        const m = d.createObjectStore('markers', { keyPath: 'id' });
        m.createIndex('actId', 'actId');
      }
      if (!d.objectStoreNames.contains('routes')) d.createObjectStore('routes', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('segments')) d.createObjectStore('segments', { keyPath: 'id' });
      if (!d.objectStoreNames.contains('gear')) d.createObjectStore('gear', { keyPath: 'id' });
      // Fase 3: amostras de saúde (Apple Saúde / Mi Band)
      if (!d.objectStoreNames.contains('health')) {
        const hs = d.createObjectStore('health', { keyPath: 'id' });
        hs.createIndex('tt', ['type', 't']);
      }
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
  return { id, type, name, start, end, source, stats: s, gaps: (a.gaps || []).length,
    gearId: a.gearId || null, track: a.track || null, hr: a.hr || null };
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
// Repositórios genéricos: markers (pontos e fotos), routes, segments, gear
export const put = (store, obj) => run(store, 'readwrite', (t) => { t.objectStore(store).put(obj); });
export const get = (store, id) => run(store, 'readonly', (t) => t.objectStore(store).get(id));
export const all = (store) => run(store, 'readonly', (t) => t.objectStore(store).getAll());
export const del = (store, id) => run(store, 'readwrite', (t) => { t.objectStore(store).delete(id); });
export const markersOf = (actId) => run('markers', 'readonly', (t) => t.objectStore('markers').index('actId').getAll(actId));
export const putMany = (store, arr) => run(store, 'readwrite', (t) => { const s = t.objectStore(store); for (const o of arr) s.put(o); });
export const healthRange = (type, t0, t1) => run('health', 'readonly', (t) =>
  t.objectStore('health').index('tt').getAll(IDBKeyRange.bound([type, t0], [type, t1])));
export const uid = (p = 'x') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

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
