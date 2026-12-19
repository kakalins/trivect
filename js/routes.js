// Rotas: importar, planejar, seguir (alerta de desvio), voltar ao início e mapas offline.
import { dist, smoothAlt, gainLoss } from './geo.js';

export function routeStats(points) {
  let d = 0;
  const cum = [0];
  for (let i = 1; i < points.length; i++) { d += dist(points[i - 1], points[i]); cum.push(d); }
  const gl = gainLoss(smoothAlt(points, 1), 2);
  return { dist: d, gain: gl.gain, loss: gl.loss, cum };
}

export function makeRoute(name, points, source) {
  const pts = points.map((p) => ({ lat: p.lat, lon: p.lon, alt: p.alt ?? null }));
  const st = routeStats(pts);
  return { id: 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name, points: pts, source,
    createdAt: Date.now(), dist: st.dist, gain: st.gain, loss: st.loss };
}

export function reverseRoute(r, name) {
  return makeRoute(name || r.name + ' (invertida)', [...r.points].reverse(), r.source);
}

// Distância de um ponto a um trecho, em metros (projeção local)
function segDist(p, a, b) {
  const kx = Math.cos(p.lat * Math.PI / 180) * 111320, ky = 110540;
  const ax = (a.lon - p.lon) * kx, ay = (a.lat - p.lat) * ky;
  const bx = (b.lon - p.lon) * kx, by = (b.lat - p.lat) * ky;
  const dx = bx - ax, dy = by - ay;
  const L2 = dx * dx + dy * dy;
  let t = L2 ? -(ax * dx + ay * dy) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx, y = ay + t * dy;
  return { d: Math.hypot(x, y), t };
}

// Acompanha a posição em relação à rota
export class Navigator {
  constructor(route, { offM = 40 } = {}) {
    this.route = route;
    this.cum = routeStats(route.points).cum;
    this.total = this.cum.at(-1);
    this.idx = null;
    this.offM = offM;
    this.offCount = 0;
    this.off = false;
  }
  update(pos) {
    const pts = this.route.points;
    if (pts.length < 2) return null;
    let lo = 0, hi = pts.length - 2;
    if (this.idx != null && !this.off) { lo = Math.max(0, this.idx - 40); hi = Math.min(pts.length - 2, this.idx + 80); }
    let best = { d: Infinity, i: 0, t: 0 };
    for (let i = lo; i <= hi; i++) {
      const r = segDist(pos, pts[i], pts[i + 1]);
      if (r.d < best.d) best = { d: r.d, i, t: r.t };
    }
    if (best.d > this.offM * 2 && (lo > 0 || hi < pts.length - 2)) {
      for (let i = 0; i < pts.length - 1; i++) {
        const r = segDist(pos, pts[i], pts[i + 1]);
        if (r.d < best.d) best = { d: r.d, i, t: r.t };
      }
    }
    this.idx = best.i;
    const along = this.cum[best.i] + (this.cum[best.i + 1] - this.cum[best.i]) * best.t;
    let changed = null;
    if (best.d > this.offM) { this.offCount++; if (!this.off && this.offCount >= 3) { this.off = true; changed = 'off'; } }
    else { if (this.off) changed = 'back'; this.off = false; this.offCount = 0; }
    const toStart = dist(pos, pts[0]);
    return { offDist: best.d, along, remaining: Math.max(0, this.total - along), off: this.off, changed, toStart,
      done: this.total - along < 30 && best.d < this.offM };
  }
}

// Altitude por modelo de terreno (Open-Meteo, ~90 m de resolução). Precisa de internet.
export async function demElevations(points, maxSamples = 1000) {
  const n = points.length;
  const step = Math.max(1, Math.ceil(n / maxSamples));
  const idx = [];
  for (let i = 0; i < n; i += step) idx.push(i);
  if (idx.at(-1) !== n - 1) idx.push(n - 1);
  const elev = new Array(idx.length);
  for (let k = 0; k < idx.length; k += 100) {
    const chunk = idx.slice(k, k + 100);
    const lat = chunk.map((i) => points[i].lat.toFixed(5)).join(',');
    const lon = chunk.map((i) => points[i].lon.toFixed(5)).join(',');
    const r = await fetch(`https://api.open-meteo.com/v1/elevation?latitude=${lat}&longitude=${lon}`);
    if (!r.ok) throw new Error('serviço de altitude indisponível');
    const j = await r.json();
    j.elevation.forEach((e, q) => (elev[k + q] = e));
  }
  // interpolação para todos os pontos
  const out = new Array(n);
  for (let s = 0; s < idx.length - 1; s++) {
    const a = idx[s], b = idx[s + 1];
    for (let i = a; i <= b; i++) out[i] = elev[s] + (elev[s + 1] - elev[s]) * ((i - a) / Math.max(1, b - a));
  }
  if (idx.length === 1) out[0] = elev[0];
  return out.map((v) => (v == null ? null : Math.round(v * 10) / 10));
}

// ---------- Mapas offline ao longo de uma rota ----------
const lon2x = (lon, z) => Math.floor(((lon + 180) / 360) * 2 ** z);
const lat2y = (lat, z) => {
  const r = lat * Math.PI / 180;
  return Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z);
};

export function corridorTiles(points, zMin = 12, zMax = 16, pad = 1) {
  const set = new Set();
  for (let z = zMin; z <= zMax; z++) {
    for (let i = 0; i < points.length; i++) {
      const p = points[i], q = points[Math.min(i + 1, points.length - 1)];
      const x0 = lon2x(Math.min(p.lon, q.lon), z), x1 = lon2x(Math.max(p.lon, q.lon), z);
      const y0 = lat2y(Math.max(p.lat, q.lat), z), y1 = lat2y(Math.min(p.lat, q.lat), z);
      for (let x = x0 - pad; x <= x1 + pad; x++) for (let y = y0 - pad; y <= y1 + pad; y++) set.add(`${z}/${x}/${y}`);
    }
  }
  return [...set].map((k) => k.split('/').map(Number));
}

export async function prefetchTiles(tiles, urlFor, onProgress, signal) {
  let done = 0, failed = 0, i = 0;
  const worker = async () => {
    while (i < tiles.length) {
      if (signal && signal.aborted) return;
      const [z, x, y] = tiles[i++];
      try { const r = await fetch(urlFor(z, x, y), { mode: 'cors' }); if (!r.ok) failed++; }
      catch (e) { failed++; }
      done++;
      onProgress && onProgress(done, tiles.length, failed);
      await new Promise((res) => setTimeout(res, 60));
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return { done, failed };
}
