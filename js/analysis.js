// Análise: melhores marcas, recordes, segmentos pessoais e simplificação de trilhas.
import { dist, computeStats } from './geo.js';
import { typeById } from './types.js';

export const BEST_DIST = [1000, 5000, 10000, 21097, 42195];
export const BEST_LABEL = { 1000: '1 km', 5000: '5 km', 10000: '10 km', 21097: 'Meia maratona', 42195: 'Maratona' };

// Grupos para recordes
export function groupOf(typeId) {
  if (typeId === 'corrida' || typeId === 'intervalado') return 'corrida';
  if (typeId === 'caminhada' || typeId === 'trilha') return 'caminhada';
  return typeId; // cada embarcação tem seus próprios recordes
}
export const GROUP_LABEL = (g) => (g === 'corrida' ? 'Corrida e intervalado' : g === 'caminhada' ? 'Caminhada e trilha' : typeById(g).label);

// Menor tempo em movimento para cobrir cada distância (janela deslizante)
export function bestEfforts(cum, mov, targets = BEST_DIST) {
  const out = {};
  const total = cum.at(-1) || 0;
  for (const D of targets) {
    if (total < D) continue;
    let best = Infinity, i = 0;
    for (let j = 1; j < cum.length; j++) {
      while (i < j && cum[j] - cum[i + 1] >= D) i++;
      if (cum[j] - cum[i] >= D) {
        // interpola o ponto exato em que a distância D foi completada
        const over = cum[j] - cum[i] - D;
        const segLen = cum[j] - cum[j - 1];
        const f = segLen > 0 ? over / segLen : 0;
        const tEnd = mov[j] - (mov[j] - mov[j - 1]) * f;
        const t = tEnd - mov[i];
        if (t > 0 && t < best) best = t;
      }
    }
    if (isFinite(best)) out[D] = Math.round(best);
  }
  return out;
}

// Maior velocidade sustentada por 10 s (para embarcações)
export function bestSpeed10s(points) {
  let best = 0, i = 0;
  for (let j = 1; j < points.length; j++) {
    if (points[j].s !== points[j - 1].s) { i = j; continue; }
    while (i < j && points[j].t - points[i].t > 10000) i++;
    const dt = (points[j].t - points[i].t) / 1000;
    if (dt >= 8) {
      let d = 0;
      for (let k = i + 1; k <= j; k++) d += dist(points[k - 1], points[k]);
      const v = d / dt;
      if (v > best && v < 40) best = v;
    }
  }
  return best;
}

// Douglas-Peucker para guardar uma versão leve da trilha (mapa de calor, listas)
export function simplify(points, tol = 8, asIdx = false) {
  if (points.length < 3) return asIdx ? points.map((_, i) => i) : points.map((p) => [p.lat, p.lon]);
  const lat0 = points[0].lat * Math.PI / 180;
  const P = points.map((p) => [p.lon * 111320 * Math.cos(lat0), p.lat * 110540]);
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let md = 0, mi = -1;
    const [ax, ay] = P[a], [bx, by] = P[b];
    const dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * P[i][0] - dx * P[i][1] + bx * ay - by * ax) / L;
      if (d > md) { md = d; mi = i; }
    }
    if (md > tol && mi > 0) { keep[mi] = 1; stack.push([a, mi], [mi, b]); }
  }
  const out = [];
  if (asIdx) { for (let i = 0; i < points.length; i++) if (keep[i]) out.push(i); return out; }
  for (let i = 0; i < points.length; i++) if (keep[i]) out.push([+points[i].lat.toFixed(5), +points[i].lon.toFixed(5)]);
  return out;
}

// ---------- Segmentos pessoais ----------
export function makeSegment(name, act, i0, i1) {
  const pts = act.points.slice(i0, i1 + 1).map((p) => ({ lat: p.lat, lon: p.lon }));
  let d = 0;
  for (let i = 1; i < pts.length; i++) d += dist(pts[i - 1], pts[i]);
  return { id: 's' + Date.now().toString(36), name, cat: typeById(act.type).cat, group: groupOf(act.type),
    points: pts, dist: d, createdFrom: act.id, createdAt: Date.now() };
}

// Procura as passagens de uma atividade por um segmento; devolve o melhor tempo
export function matchSegment(seg, act, stats) {
  const pts = act.points;
  if (pts.length < 2 || seg.points.length < 2 || pts[0].t == null) return null;
  if (typeById(act.type).cat !== seg.cat) return null;
  const st = stats || computeStats(pts);
  const S = seg.points[0], E = seg.points.at(-1);
  const R = 30;
  const checks = [0.25, 0.5, 0.75].map((f) => seg.points[Math.floor((seg.points.length - 1) * f)]);
  let best = null;
  for (let i = 0; i < pts.length; i++) {
    if (dist(pts[i], S) > R) continue;
    // melhor ponto de partida nesta aproximação
    let i0 = i;
    while (i + 1 < pts.length && dist(pts[i + 1], S) <= R) { i++; if (dist(pts[i], S) < dist(pts[i0], S)) i0 = i; }
    for (let j = i0 + 1; j < pts.length; j++) {
      const along = st.cum[j] - st.cum[i0];
      if (along > seg.dist * 1.35) break;
      if (along < seg.dist * 0.75 || dist(pts[j], E) > R) continue;
      const ok = checks.every((c) => { for (let k = i0; k <= j; k++) if (dist(pts[k], c) < 50) return true; return false; });
      if (!ok) break;
      const time = st.mov[j] - st.mov[i0];
      if (time > 0 && (!best || time < best.time)) best = { time, i0, i1: j, t: pts[i0].t, actId: act.id };
      break;
    }
  }
  return best;
}
