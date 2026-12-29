// Dados de saúde (Mi Band → Mi Fitness → Apple Saúde → Atalho → Trivect).
import * as db from './db.js';

// Nomes aceitos na primeira coluna de cada linha
const TYPE_ALIASES = [
  [/^(fc|hr|freq|frequ[eê]ncia)/i, 'hr'],
  [/^(fcr|rhr|repouso|fc ?repouso|resting)/i, 'rhr'],
  [/^(sono|sleep)/i, 'sleep'],
  [/^(passos|steps)/i, 'steps'],
  [/^(spo2|oxi|oxig|satura)/i, 'spo2'],
  [/^(kcal|cal|energia|active)/i, 'kcal'],
  [/^(peso|weight)/i, 'weight'],
];
function typeOf(s) {
  s = (s || '').trim();
  // "FC repouso" precisa vir antes de "FC"
  if (/^(fcr|rhr)$|repouso|resting/i.test(s)) return 'rhr';
  for (const [re, t] of TYPE_ALIASES) if (re.test(s)) return t;
  return null;
}

// Datas: ISO 8601 (recomendado no Atalho) ou dd/mm/aaaa hh:mm[:ss]
export function parseDate(s) {
  s = (s || '').trim();
  if (!s) return null;
  let t = Date.parse(s);
  if (isFinite(t)) return t;
  const m = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})[ ,T]+(?:às )?(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (m) {
    const y = +m[3] < 100 ? 2000 + +m[3] : +m[3];
    return new Date(y, +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0)).getTime();
  }
  // formato do iPhone em português: "20 de dez. de 2026 09:34" ou "20 de dezembro de 2026 às 09:34:10"
  const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  const n = s.toLowerCase().match(/(\d{1,2})\s+de\s+([a-zç]+)\.?\s+de\s+(\d{4})[^\d]*(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (n) {
    const mi = MESES.indexOf(n[2].slice(0, 3));
    if (mi >= 0) return new Date(+n[3], mi, +n[1], +n[4], +n[5], +(n[6] || 0)).getTime();
  }
  return null;
}
const parseNum = (s) => {
  let x = String(s ?? '').replace(/\s/g, '');
  // separador de milhar do português: 1.532 ou 12.345,6
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?(\D|$)/.test(x)) x = x.replace(/\./g, '');
  const m = x.match(/-?\d+(?:[.,]\d+)?/);
  return m ? parseFloat(m[0].replace(',', '.')) : null;
};

// Cada linha: TIPO;início;[fim;]valor[;fonte]   (separador ; | ou tab)
export function parseText(text) {
  const out = [];
  let bad = 0;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const f = line.split(/\s*[;|\t]\s*/);
    const type = typeOf(f[0]);
    if (!type || f.length < 3) { bad++; continue; }
    const t = parseDate(f[1]);
    if (t == null) { bad++; continue; }
    let t2 = null, vRaw, src = '';
    const maybeEnd = f.length >= 4 ? parseDate(f[2]) : null;
    if (maybeEnd != null && /\d{2}[:h]\d{2}/.test(f[2])) { t2 = maybeEnd; vRaw = f[3]; src = f[4] || ''; }
    else { vRaw = f[2]; src = f[3] || ''; }
    const s = { type, t, t2, v: parseNum(vRaw), src: src.trim() };
    if (type === 'sleep') { s.stage = String(vRaw || '').trim(); s.v = null; if (!t2) { bad++; continue; } }
    else if (s.v == null) { bad++; continue; }
    // minutos sem medição vêm como 0 quando "Preencher Inf. Ausente" está ligado no Atalho: ignora
    if ((type === 'hr' || type === 'rhr') && (s.v < 25 || s.v > 250)) { bad++; continue; }
    if ((type === 'spo2' && s.v <= 0) || (type === 'steps' && s.v < 0)) { bad++; continue; }
    if (type === 'spo2' && s.v <= 1) s.v *= 100;
    // o valor entra no id: o Mi Fitness grava várias medições com o mesmo horário (blocos de 1 hora)
    s.id = `${type}|${t}|${s.t2 ?? ''}|${s.v ?? s.stage}|${s.src}`;
    out.push(s);
  }
  return { samples: out, bad };
}

export async function importSamples(samples) {
  for (let i = 0; i < samples.length; i += 2000) await db.putMany('health', samples.slice(i, i + 2000));
  const ts = samples.map((s) => s.t);
  return { n: samples.length, t0: Math.min(...ts.slice(0, 1e5)), t1: Math.max(...ts.slice(0, 1e5)) };
}

export const query = (type, t0, t1) => db.healthRange(type, t0, t1);

// Passos podem vir de mais de uma fonte (iPhone e Mi Fitness): usa a que tem mais no dia
function bestSource(samples) {
  const by = {};
  for (const s of samples) (by[s.src] = by[s.src] || []).push(s);
  let best = [];
  for (const arr of Object.values(by)) if (arr.reduce((a, s) => a + s.v, 0) > best.reduce((a, s) => a + s.v, 0)) best = arr;
  return best;
}
export const dayKey = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const isAsleep = (stage) => !/acordad|awake|na cama|in ?bed|despert/i.test(stage || '');

function mergedMinutes(intervals) {
  intervals.sort((a, b) => a[0] - b[0]);
  let total = 0, cs = null, ce = null;
  for (const [s, e] of intervals) {
    if (ce == null || s > ce) { if (ce != null) total += ce - cs; cs = s; ce = e; }
    else ce = Math.max(ce, e);
  }
  if (ce != null) total += ce - cs;
  return total / 60000;
}

// Resumo diário dos últimos N dias
export async function daily(days = 14) {
  const end = new Date(); end.setHours(23, 59, 59, 999);
  const start = new Date(end); start.setDate(start.getDate() - days + 1); start.setHours(0, 0, 0, 0);
  const t0 = start.getTime() - 12 * 3600e3, t1 = end.getTime();
  const [hr, rhr, sleep, steps, spo2] = await Promise.all(['hr', 'rhr', 'sleep', 'steps', 'spo2'].map((k) => query(k, t0, t1)));
  const out = [];
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const k = dayKey(d.getTime());
    const a = d.getTime(), b = a + 86400e3;
    const dayHr = hr.filter((s) => s.t >= a && s.t < b).map((s) => s.v).sort((x, y) => x - y);
    const r = rhr.filter((s) => s.t >= a && s.t < b);
    // FC de repouso: a do Saúde, senão o 5º percentil das medições do dia
    const rest = r.length ? r.at(-1).v : dayHr.length >= 20 ? dayHr[Math.floor(dayHr.length * 0.05)] : null;
    // Sono: períodos que terminam neste dia entre 0h e 14h
    const sl = sleep.filter((s) => s.t2 > a && s.t2 <= a + 14 * 3600e3 && isAsleep(s.stage)).map((s) => [s.t, s.t2]);
    const st = bestSource(steps.filter((s) => s.t >= a && s.t < b));
    const ox = spo2.filter((s) => s.t >= a && s.t < b).map((s) => s.v);
    out.push({ day: k, date: a, rhr: rest != null ? Math.round(rest) : null,
      hrMin: dayHr[0] ?? null, hrMax: dayHr.at(-1) ?? null, hrN: dayHr.length,
      sleepMin: sl.length ? Math.round(mergedMinutes(sl)) : null,
      steps: st.length ? Math.round(st.reduce((x, s) => x + s.v, 0)) : null,
      spo2: ox.length ? Math.round(ox.reduce((x, v) => x + v, 0) / ox.length) : null });
  }
  return out;
}

// ---------- FC nas atividades ----------
export const hrMaxFrom = (S) => S.hrMax || (S.age ? Math.round(208 - 0.7 * S.age) : 190);
export const ZONES = [
  { n: 1, label: 'Z1 Muito leve', lo: 0.5, color: '#8fa7a6' },
  { n: 2, label: 'Z2 Leve', lo: 0.6, color: '#4fc3a1' },
  { n: 3, label: 'Z3 Moderada', lo: 0.7, color: '#f5c524' },
  { n: 4, label: 'Z4 Forte', lo: 0.8, color: '#ff8c35' },
  { n: 5, label: 'Z5 Máxima', lo: 0.9, color: '#e5484d' },
];
export function zoneOf(bpm, max) {
  const f = bpm / max;
  let z = 0;
  for (const Z of ZONES) if (f >= Z.lo) z = Z.n;
  return z;
}

// Estatísticas de FC de um intervalo de tempo (pausas longas não contam)
export function hrStats(samples, maxHr) {
  if (!samples.length) return null;
  samples = samples.slice().sort((a, b) => a.t - b.t);
  let sum = 0, n = 0, max = 0;
  const zoneSec = [0, 0, 0, 0, 0, 0];
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    sum += s.v; n++; if (s.v > max) max = s.v;
    const next = samples[i + 1];
    const dt = next ? Math.min(120, (next.t - s.t) / 1000) : 30;
    zoneSec[zoneOf(s.v, maxHr)] += dt;
  }
  // Carga de treino (TRIMP de Edwards): minutos em cada zona × número da zona
  const load = Math.round(zoneSec.reduce((a, sec, z) => a + (sec / 60) * z, 0));
  return { avg: Math.round(sum / n), max: Math.round(max), n, zoneSec, load };
}

// Medições "em bloco": o Mi Fitness grava a FC no Saúde em blocos de 1 hora (vários valores com o
// mesmo início, ex.: 18:00–19:00). Nesses casos não há o minuto exato de cada medição.
const BLOCK_MS = 5 * 60e3;
export function splitPrecise(samples) {
  const byT = {};
  for (const s of samples) byT[s.t] = (byT[s.t] || 0) + 1;
  const precise = [], blocks = [];
  for (const s of samples) {
    const isBlock = (s.t2 && s.t2 - s.t >= BLOCK_MS) || byT[s.t] >= 3;
    (isBlock ? blocks : precise).push(s);
  }
  return { precise, blocks };
}

export async function hrForActivity(act, S) {
  const pad = 60e3, end = act.end || act.start;
  const around = await query('hr', act.start - 3600e3, end + pad);
  const { precise, blocks } = splitPrecise(around);
  const inAct = precise.filter((s) => s.t >= act.start - pad && s.t <= end + pad);
  if (inAct.length >= 3) return { samples: inAct, stats: hrStats(inAct, hrMaxFrom(S)) };
  // só blocos de 1 hora: dá para estimar a faixa de FC, mas não zonas, gráfico nem FC por volta
  const blk = blocks.filter((s) => s.t <= end && (s.t2 || s.t + 3600e3) >= act.start);
  if (!blk.length) return { samples: [], stats: null };
  const v = blk.map((s) => s.v);
  return { samples: [], stats: { approx: true, avg: Math.round(v.reduce((a, x) => a + x, 0) / v.length),
    max: Math.round(Math.max(...v)), min: Math.round(Math.min(...v)), n: v.length, zoneSec: [0, 0, 0, 0, 0, 0], load: null } };
}
