// Identificação automática da atividade: cadência (acelerômetro), trechos e treino intervalado.
import { dist } from './geo.js';

export const RUN_SPEED = 2.3; // m/s (~8,3 km/h): acima disso, corrida

// ---------- Cadência de passos pelo acelerômetro do iPhone ----------
export class Cadence {
  constructor() { this.steps = []; this.on = false; this.avg = null; this.last = 0; this.prev = 0; this.rising = false; this.handler = (e) => this.onMotion(e); }
  // No iPhone, a permissão precisa ser pedida num toque do usuário
  async start() {
    try {
      if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) {
        const r = await DeviceMotionEvent.requestPermission();
        if (r !== 'granted') return false;
      }
      if (!this.on) window.addEventListener('devicemotion', this.handler);
      this.on = true;
      return true;
    } catch (e) { return false; }
  }
  stop() { window.removeEventListener('devicemotion', this.handler); this.on = false; this.steps = []; }
  onMotion(e) {
    const a = e.accelerationIncludingGravity;
    if (!a || a.x == null) return;
    const mag = Math.sqrt(a.x * a.x + a.y * a.y + a.z * a.z);
    this.avg = this.avg == null ? mag : this.avg * 0.98 + mag * 0.02; // linha de base
    const v = mag - this.avg;
    const now = performance.now();
    // pico: subida acima de 1,2 m/s² seguida de descida, com no mínimo 0,25 s entre passos
    if (v > 1.2 && v < this.prev && this.rising && now - this.last > 250) { this.steps.push(now); this.last = now; }
    this.rising = v > this.prev;
    this.prev = v;
    while (this.steps.length && now - this.steps[0] > 20000) this.steps.shift();
  }
  // passos por minuto nos últimos 20 s
  get spm() {
    if (!this.on || this.steps.length < 4) return null;
    const span = (this.steps.at(-1) - this.steps[0]) / 1000;
    return span > 3 ? Math.round(((this.steps.length - 1) / span) * 60) : null;
  }
}

// Velocidade suavizada por ponto (janela de 10 s, só dentro do mesmo trecho contínuo)
export function speeds(points, win = 10000) {
  const out = new Array(points.length).fill(0);
  let j = 0, d = 0;
  const step = [0];
  for (let i = 1; i < points.length; i++) step.push(points[i].s === points[i - 1].s ? dist(points[i - 1], points[i]) : 0);
  for (let i = 0; i < points.length; i++) {
    if (i > 0) d += step[i];
    while (j < i && (points[i].t - points[j].t > win || points[j].s !== points[i].s)) { j++; d -= step[j]; }
    const dt = (points[i].t - points[j].t) / 1000;
    out[i] = dt >= 3 ? Math.max(0, d / dt) : (points[i].spd ?? (i ? out[i - 1] : 0));
  }
  return out;
}

// Limite entre "rápido" e "lento": separa dois grupos de velocidade (k-médias 1D)
function splitSpeed(v) {
  const moving = v.filter((x) => x > 0.6).sort((a, b) => a - b);
  if (moving.length < 20) return null;
  let a = moving[Math.floor(moving.length * 0.2)], b = moving[Math.floor(moving.length * 0.8)];
  for (let it = 0; it < 20; it++) {
    const m = (a + b) / 2;
    const lo = moving.filter((x) => x < m), hi = moving.filter((x) => x >= m);
    if (!lo.length || !hi.length) return null;
    a = lo.reduce((s, x) => s + x, 0) / lo.length; b = hi.reduce((s, x) => s + x, 0) / hi.length;
  }
  return (b - a) / b > 0.28 ? { thr: (a + b) / 2, slow: a, fast: b } : null;
}

// Blocos de tempo contínuos de uma mesma classe
function runLength(points, cls, minMs) {
  let blocks = [];
  for (let i = 0; i < points.length; i++) {
    const last = blocks.at(-1);
    if (last && last.c === cls[i]) last.i1 = i; else blocks.push({ c: cls[i], i0: i, i1: i });
  }
  const dur = (b) => points[b.i1].t - points[b.i0].t;
  // junta blocos curtos ao vizinho, do menor para o maior
  let changed = true;
  while (changed && blocks.length > 1) {
    changed = false;
    let k = -1, m = Infinity;
    blocks.forEach((b, i) => { const d = dur(b); if (d < minMs && d < m) { m = d; k = i; } });
    if (k >= 0) {
      const b = blocks[k], prev = blocks[k - 1], next = blocks[k + 1];
      const target = !prev ? next : !next ? prev : (dur(prev) >= dur(next) ? prev : next);
      target.i0 = Math.min(target.i0, b.i0); target.i1 = Math.max(target.i1, b.i1);
      blocks.splice(k, 1);
      const merged = [];
      for (const x of blocks) { const l = merged.at(-1); if (l && l.c === x.c) l.i1 = x.i1; else merged.push(x); }
      blocks = merged;
      changed = true;
    }
  }
  return blocks;
}

// Procura treino intervalado: 3 ou mais tiros rápidos alternados com recuperações
export function findIntervals(points, v) {
  const sp = splitSpeed(v);
  if (!sp || sp.fast < 1.6) return null;
  const cls = v.map((x) => (x >= sp.thr ? 'F' : 'S'));
  const blocks = runLength(points, cls, 12000);
  const dur = (b) => (points[b.i1].t - points[b.i0].t) / 1000;
  let best = null, cur = [];
  const flush = () => {
    const fast = cur.filter((b) => b.c === 'F');
    if (fast.length >= 3 && (!best || fast.length > best.filter((b) => b.c === 'F').length)) best = cur.slice();
    cur = [];
  };
  for (const b of blocks) {
    const d = dur(b);
    const ok = d >= 12 && d <= 8 * 60;
    if (b.c === 'F' && ok) cur.push(b);
    else if (b.c === 'S' && ok && cur.length) cur.push(b);
    else flush();
  }
  flush();
  if (!best) return null;
  while (best.length && best.at(-1).c === 'S') best.pop(); // termina num tiro
  const fast = best.filter((b) => b.c === 'F');
  const durs = fast.map(dur);
  const mean = durs.reduce((a, x) => a + x, 0) / durs.length;
  const cv = Math.sqrt(durs.reduce((a, x) => a + (x - mean) ** 2, 0) / durs.length) / mean;
  if (cv > 0.6) return null; // tiros muito diferentes entre si: provavelmente não é intervalado
  return { i0: best[0].i0, i1: best.at(-1).i1, thr: sp.thr, blocks: best, reps: fast.length, meanRep: mean };
}

// Voltas (tiros e recuperações) com distância, tempo e velocidade
export function lapsOf(points, blocks) {
  return blocks.map((b) => {
    let d = 0;
    for (let i = b.i0 + 1; i <= b.i1; i++) if (points[i].s === points[i - 1].s) d += dist(points[i - 1], points[i]);
    const dur = (points[b.i1].t - points[b.i0].t) / 1000;
    return { kind: b.c === 'F' ? 'tiro' : 'rec', i0: b.i0, i1: b.i1, t0: points[b.i0].t, t1: points[b.i1].t, dur, dist: d, spd: dur > 0 ? d / dur : 0 };
  });
}

// Divide uma atividade a pé em partes: caminhada/trilha, corrida e intervalado
export function analyzeFoot(points, chosenType) {
  if (points.length < 30 || points[0].t == null) return { parts: [], intervals: null };
  const v = speeds(points);
  const iv = findIntervals(points, v);
  const walkType = chosenType === 'trilha' ? 'trilha' : 'caminhada';
  // classe por ponto (fora da zona de intervalos)
  const cls = points.map((p, i) => {
    if (iv && i >= iv.i0 && i <= iv.i1) return 'intervalado';
    const cad = p.cad;
    if (v[i] >= RUN_SPEED || (cad && cad >= 145 && v[i] >= 1.8)) return 'corrida';
    return walkType;
  });
  const blocks = runLength(points, cls, 120000); // partes de no mínimo 2 minutos
  const parts = blocks.map((b) => {
    let d = 0;
    for (let i = b.i0 + 1; i <= b.i1; i++) if (points[i].s === points[i - 1].s) d += dist(points[i - 1], points[i]);
    return { type: b.c, i0: b.i0, i1: b.i1, dist: d, dur: (points[b.i1].t - points[b.i0].t) / 1000 };
  });
  // se o intervalado foi engolido por partes vizinhas, ignora
  const ivOk = iv && parts.some((p) => p.type === 'intervalado');
  return { parts, intervals: ivOk ? { ...iv, laps: lapsOf(points, iv.blocks) } : null };
}

// ---------- Detecção ao vivo ----------
// Analisa os últimos minutos durante a gravação e diz quando algo mudou
export class LiveDetector {
  constructor(chosenType) {
    this.type = chosenType;            // tipo escolhido / confirmado
    this.cand = null; this.candSince = null;
    this.snooze = {};                  // perguntas recusadas: não repete por 10 min
    this.ivAsked = false;
  }
  update(points) {
    const n = points.length;
    if (n < 20 || !['caminhada', 'trilha', 'corrida', 'intervalado'].includes(this.type)) return null;
    const now = points[n - 1].t;
    // usa só os últimos 12 minutos
    let k = n - 1;
    while (k > 0 && now - points[k - 1].t < 12 * 60e3) k--;
    const recent = points.slice(k);
    const v = speeds(recent);
    // 1) intervalado?
    if (this.type !== 'intervalado' && !this.ivAsked && !this.snoozed('intervalado', now)) {
      const iv = findIntervals(recent, v);
      if (iv && iv.reps >= 3) { this.ivAsked = true; return { kind: 'intervalado', since: recent[iv.i0].t, reps: iv.reps, meanRep: iv.meanRep }; }
    }
    if (this.type === 'intervalado') return null;
    // 2) caminhada ↔ corrida, se quase todo o último minuto e meio for do outro tipo
    const win = [];
    for (let i = recent.length - 1; i >= 0 && now - recent[i].t <= 90e3; i--) win.push(i);
    if (win.length < 10 || now - recent[win.at(-1)].t < 80e3) return null;
    const isRun = (i) => v[i] >= RUN_SPEED || (recent[i].cad >= 145 && v[i] >= 1.8);
    const isWalk = (i) => v[i] >= 0.5 && v[i] < 1.9 && !(recent[i].cad >= 135);
    const fr = win.filter(isRun).length / win.length, fw = win.filter(isWalk).length / win.length;
    const avg = win.reduce((a, i) => a + v[i], 0) / win.length;
    const cads = win.map((i) => recent[i].cad).filter(Boolean);
    const cad = cads.length ? cads.reduce((a, x) => a + x, 0) / cads.length : null;
    const isRunType = this.type === 'corrida';
    let cand = null;
    if (!isRunType && fr >= 0.85) cand = 'corrida';
    else if (isRunType && fw >= 0.85) cand = 'caminhada';
    if (!cand || this.snoozed(cand, now)) return null;
    return { kind: cand, since: recent[win.at(-1)].t, avg, cad };
  }
  snoozed(kind, now) { return this.snooze[kind] && now - this.snooze[kind] < 10 * 60e3; }
  decline(kind, now) { this.snooze[kind] = now; }
  accept(kind) { this.type = kind; }
}
