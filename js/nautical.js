// Náutica: vento, cambadas e jibes, VMG, previsão marinha, remada, identificação na água e pôr do sol.
import { dist } from './geo.js';
import { speeds } from './detect.js';

const RAD = Math.PI / 180;
export const KN = 1.943844;

export function bearing(a, b) {
  const y = Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD);
  const x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}
// diferença angular com sinal, de -180 a 180
export const angDiff = (a, b) => ((a - b + 540) % 360) - 180;
const circMean = (arr) => {
  let x = 0, y = 0;
  for (const a of arr) { x += Math.cos(a * RAD); y += Math.sin(a * RAD); }
  return (Math.atan2(y, x) / RAD + 360) % 360;
};
export const dirName = (d) => ['N', 'NNE', 'NE', 'ENE', 'L', 'ESE', 'SE', 'SSE', 'S', 'SSO', 'SO', 'OSO', 'O', 'ONO', 'NO', 'NNO'][Math.round(((d % 360) + 360) % 360 / 22.5) % 16];

// Rumo no fundo (COG) por ponto, pela posição de ~8 s antes e depois
export function cogSeries(points, win = 4000) {
  const out = new Array(points.length).fill(null);
  let a = 0, b = 0;
  for (let i = 0; i < points.length; i++) {
    while (a < i && points[i].t - points[a].t > win) a++;
    while (b < points.length - 1 && points[b + 1].t - points[i].t <= win && points[b + 1].s === points[i].s) b++;
    if (b < i) b = i;
    const p = points[a], q = points[b];
    if (p.s === q.s && dist(p, q) > 3) out[i] = bearing(p, q);
  }
  return out;
}

// ---------- Vento (Open-Meteo) ----------
const ymd = (t) => new Date(t).toISOString().slice(0, 10);
export async function fetchWind(lat, lon, t0, t1) {
  const old = Date.now() - t1 > 80 * 86400e3;
  const host = old ? 'https://archive-api.open-meteo.com/v1/archive' : 'https://api.open-meteo.com/v1/forecast';
  const url = `${host}?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=kn&timezone=GMT&start_date=${ymd(t0)}&end_date=${ymd(t1)}`;
  const r = await fetch(url);
  if (!r.ok) throw new Error('serviço de vento indisponível');
  const j = await r.json();
  const H = j.hourly;
  return H.time.map((tt, i) => ({ t: Date.parse(tt + 'Z'), spd: H.wind_speed_10m[i], dir: H.wind_direction_10m[i], gust: H.wind_gusts_10m[i] }))
    .filter((w) => w.spd != null && w.dir != null);
}
export function windAt(wind, t) {
  if (!wind || !wind.length) return null;
  let i = 0;
  while (i < wind.length - 1 && wind[i + 1].t <= t) i++;
  const a = wind[i], b = wind[Math.min(i + 1, wind.length - 1)];
  const f = b.t > a.t ? Math.max(0, Math.min(1, (t - a.t) / (b.t - a.t))) : 0;
  return { spd: a.spd + (b.spd - a.spd) * f, dir: (a.dir + angDiff(b.dir, a.dir) * f + 360) % 360, gust: a.gust + ((b.gust ?? a.gust) - a.gust) * f };
}
export async function currentWind(lat, lon) {
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m&wind_speed_unit=kn`);
  if (!r.ok) throw new Error('sem vento agora');
  const c = (await r.json()).current;
  return { spd: c.wind_speed_10m, dir: c.wind_direction_10m, gust: c.wind_gusts_10m, t: Date.now() };
}

// Previsão para as próximas horas: vento + ondas
export async function marineForecast(lat, lon, hours = 24) {
  const q = `latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&timezone=auto&forecast_hours=${hours}`;
  const [w, m] = await Promise.all([
    fetch(`https://api.open-meteo.com/v1/forecast?${q}&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation_probability&wind_speed_unit=kn`).then((r) => r.json()),
    fetch(`https://marine-api.open-meteo.com/v1/marine?${q}&hourly=wave_height,wave_direction,wave_period`).then((r) => r.ok ? r.json() : null).catch(() => null),
  ]);
  const H = w.hourly, M = m && m.hourly;
  return H.time.map((t, i) => {
    const k = M ? M.time.indexOf(t) : -1;
    return { time: t, spd: H.wind_speed_10m[i], dir: H.wind_direction_10m[i], gust: H.wind_gusts_10m[i], rain: H.precipitation_probability?.[i],
      wave: k >= 0 ? M.wave_height[k] : null, period: k >= 0 ? M.wave_period[k] : null, waveDir: k >= 0 ? M.wave_direction[k] : null };
  });
}

// ---------- Cambadas, jibes e VMG ----------
export function maneuvers(points, wind) {
  if (points.length < 30 || points[0].t == null) return [];
  const cog = cogSeries(points);
  const v = speeds(points);
  const median = (arr) => { const s = arr.filter((x) => x != null).sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : null; };
  const headAround = (i, from, to) => {
    const arr = [];
    for (let k = i; k >= 0 && points[i].t - points[k].t <= to; k--) if (points[i].t - points[k].t >= from && cog[k] != null && v[k] > 0.8) arr.push(cog[k]);
    return arr;
  };
  const headAfter = (i, from, to) => {
    const arr = [];
    for (let k = i; k < points.length && points[k].t - points[i].t <= to; k++) if (points[k].t - points[i].t >= from && cog[k] != null && v[k] > 0.8) arr.push(cog[k]);
    return arr;
  };
  const out = [];
  let lastT = -Infinity;
  for (let i = 0; i < points.length; i++) {
    if (points[i].t - lastT < 45000) continue;
    const before = headAround(i, 8000, 35000), after = headAfter(i, 8000, 35000);
    if (before.length < 4 || after.length < 4) continue;
    const hb = circMean(before), ha = circMean(after);
    const spreadB = median(before.map((x) => Math.abs(angDiff(x, hb)))), spreadA = median(after.map((x) => Math.abs(angDiff(x, ha))));
    const turn = angDiff(ha, hb);
    if (Math.abs(turn) < 55 || spreadB > 25 || spreadA > 25) continue;
    // centra o evento no ponto de maior mudança dentro de ±15 s
    let best = i, bestTurn = 0;
    for (let k = i; k < points.length && points[k].t - points[i].t <= 15000; k++) {
      const b2 = headAround(k, 8000, 35000), a2 = headAfter(k, 8000, 35000);
      if (b2.length < 4 || a2.length < 4) continue;
      const tt = Math.abs(angDiff(circMean(a2), circMean(b2)));
      if (tt > bestTurn) { bestTurn = tt; best = k; }
    }
    const p = points[best];
    const w = windAt(wind, p.t);
    let kind = 'curva';
    if (w) {
      const twaB = angDiff(w.dir, hb), twaA = angDiff(w.dir, ha);
      if (Math.sign(twaB) !== Math.sign(twaA)) kind = Math.abs(twaB) < 90 && Math.abs(twaA) < 90 ? 'cambada' : Math.abs(twaB) > 90 && Math.abs(twaA) > 90 ? 'jibe' : 'curva';
    }
    // perda de velocidade na manobra
    const vb = median(v.slice(Math.max(0, best - 30), best)), vmin = Math.min(...v.slice(best, Math.min(v.length, best + 20)));
    out.push({ i: best, t: p.t, lat: p.lat, lon: p.lon, kind, from: Math.round(hb), to: Math.round(ha), turn: Math.round(turn),
      lossPct: vb ? Math.round(Math.max(0, (1 - vmin / vb) * 100)) : null });
    lastT = p.t;
  }
  return out;
}

export function sailStats(points, wind) {
  const cog = cogSeries(points), v = speeds(points);
  let up = { vmg: 0, twa: 0, n: 0 }, down = { vmg: 0, n: 0 }, reach = 0, stb = 0, port = 0, n = 0;
  for (let i = 0; i < points.length; i++) {
    if (cog[i] == null || v[i] < 0.8) continue;
    const w = windAt(wind, points[i].t);
    if (!w) continue;
    const twa = angDiff(w.dir, cog[i]); // + vento pela direita (boreste)
    const a = Math.abs(twa);
    const vmg = v[i] * Math.cos(a * RAD);
    n++; if (twa > 0) stb++; else port++;
    if (a < 75) { up.vmg += vmg; up.twa += a; up.n++; }
    else if (a > 105) { down.vmg += -vmg; down.n++; }
    else reach++;
  }
  if (!n) return null;
  return { vmgUp: up.n ? up.vmg / up.n : null, twaUp: up.n ? up.twa / up.n : null, vmgDown: down.n ? down.vmg / down.n : null,
    pctUp: up.n / n, pctDown: down.n / n, pctReach: reach / n, pctStb: stb / n, pctPort: port / n };
}

// ---------- Remada ----------
export function paddleStats(points) {
  const cads = points.map((p) => p.cad).filter((c) => c && c >= 20 && c <= 120);
  const v = speeds(points).filter((x) => x > 0.5);
  if (!v.length) return null;
  const vs = v.slice().sort((a, b) => a - b), vmed = vs[Math.floor(vs.length / 2)];
  const spm = cads.length > points.length * 0.2 ? cads.reduce((a, x) => a + x, 0) / cads.length : null;
  return { spm, pace500: vmed > 0 ? 500 / vmed : null, dps: spm ? (vmed * 60) / spm : null };
}

// ---------- Identificação na água: remada, vela ou motor ----------
export function analyzeWater(points) {
  if (points.length < 60 || points[0].t == null) return null;
  const v = speeds(points).filter((x) => x > 0.5).map((x) => x * KN).sort((a, b) => a - b);
  if (v.length < 30) return null;
  const q = (f) => v[Math.floor(v.length * f)];
  const med = q(0.5), p90 = q(0.9);
  const cads = points.map((p) => p.cad).filter((c) => c && c >= 25 && c <= 110);
  const rhythmic = cads.length > points.length * 0.3;
  if (med >= 9 || p90 >= 14) return { kind: 'motor', why: `velocidade típica de ${med.toFixed(1)} nós, chegando a ${p90.toFixed(1)} nós` };
  if (rhythmic && med < 6) return { kind: 'remada', why: `ritmo regular de remadas (${Math.round(cads.reduce((a, x) => a + x, 0) / cads.length)} por minuto) e ${med.toFixed(1)} nós` };
  return { kind: 'vela', why: `velocidade de ${med.toFixed(1)} nós, sem ritmo de remada` };
}

// ---------- Nascer e pôr do sol (algoritmo da NOAA, sem internet) ----------
export function sunTimes(date, lat, lon) {
  const d = new Date(date);
  const day = Math.floor((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(2000, 0, 1, 12)) / 86400e3) + 1;
  const n = day - lon / 360;
  const M = (357.5291 + 0.98560028 * n) % 360;
  const C = 1.9148 * Math.sin(M * RAD) + 0.02 * Math.sin(2 * M * RAD) + 0.0003 * Math.sin(3 * M * RAD);
  const Lr = (M + C + 180 + 102.9372) % 360;
  const Jt = 2451545 + n + 0.0053 * Math.sin(M * RAD) - 0.0069 * Math.sin(2 * Lr * RAD);
  const dec = Math.asin(Math.sin(Lr * RAD) * Math.sin(23.44 * RAD));
  const cosW = (Math.sin(-0.833 * RAD) - Math.sin(lat * RAD) * Math.sin(dec)) / (Math.cos(lat * RAD) * Math.cos(dec));
  if (cosW < -1 || cosW > 1) return null; // sol da meia-noite ou noite polar
  const W = Math.acos(cosW) / RAD;
  const toMs = (J) => (J - 2440587.5) * 86400e3;
  return { sunrise: toMs(Jt - W / 360), sunset: toMs(Jt + W / 360), noon: toMs(Jt) };
}
