// Gravação de atividades com o GPS do iPhone.
import { dist } from './geo.js';
import { typeById, splitLenFor } from './types.js';
import * as db from './db.js';

// Filtro de Kalman simples para latitude/longitude, ponderado pela precisão do GPS
class KF {
  constructor(q) { this.q = q; this.v = -1; }
  process(lat, lon, acc, t) {
    acc = Math.max(acc || 1, 1);
    if (this.v < 0) { this.lat = lat; this.lon = lon; this.v = acc * acc; this.t = t; }
    else {
      const dt = (t - this.t) / 1000;
      if (dt > 0) { this.v += dt * this.q * this.q; this.t = t; }
      const k = this.v / (this.v + acc * acc);
      this.lat += k * (lat - this.lat);
      this.lon += k * (lon - this.lon);
      this.v = (1 - k) * this.v;
    }
    return [this.lat, this.lon];
  }
}

const SNAP_KEYS = ['state', 'type', 'points', 'seg', 'start', 'activeMs', 'dist', 'gain', 'gaps',
  'nextSplit', 'lastSplitActive', 'altRef', 'altEma', 'typeChanges', 'mob'];

export class Recorder extends EventTarget {
  constructor(getSettings) {
    super();
    this.getSettings = getSettings || (() => ({}));
    this.wl = null;
    this.reset();
    document.addEventListener('visibilitychange', () => this.onVisibility());
  }

  reset() {
    this.state = 'idle'; // idle | acquiring | recording | paused
    this.type = null;
    this.points = [];
    this.seg = 0;
    this.start = null;
    this.activeMs = 0;
    this.lastTick = null;
    this.dist = 0;
    this.gain = 0;
    this.altRef = null;
    this.altEma = null;
    this.autoPaused = false;
    this.slowSince = null;
    this.recent = [];
    this.gaps = [];
    this.lastFixT = null;
    this.lastFix = null;
    this.nextSplit = null;
    this.lastSplitActive = 0;
    this.kf = null;
    this.curSpeed = 0;
    this.weak = false;
    this.typeChanges = []; // mudanças de tipo confirmadas durante a gravação [{t, type}]
    this.mob = null;       // homem ao mar {lat, lon, t}
  }

  get cfg() {
    const t = typeById(this.type);
    const s = this.getSettings();
    const water = t.cat === 'water';
    return {
      water,
      maxAcc: water ? Math.max(50, s.maxAcc || 30) : (s.maxAcc || 30),
      maxSpd: t.maxSpd,
      q: water ? 8 : 3,
      autoPause: !water && s.autoPause !== false,
      splitLen: splitLenFor(this.type),
    };
  }

  emit(name, detail) { this.dispatchEvent(new CustomEvent(name, { detail })); }

  // ---------- GPS ----------
  startWatch() {
    if (this.watchId != null) return;
    if (!('geolocation' in navigator)) { this.emit('error', { code: 0, message: 'GPS indisponível' }); return; }
    this.watchId = navigator.geolocation.watchPosition(
      (pos) => this.onPos(pos),
      (err) => this.emit('error', err),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 }
    );
  }
  stopWatch() {
    if (this.watchId != null) navigator.geolocation.clearWatch(this.watchId);
    this.watchId = null;
  }

  // ---------- Tela acesa ----------
  async lock() {
    try {
      if ('wakeLock' in navigator && !this.wl) {
        this.wl = await navigator.wakeLock.request('screen');
        this.wl.addEventListener('release', () => { this.wl = null; this.emit('status'); });
      }
    } catch (e) { this.wl = null; }
    this.emit('status');
  }
  unlock() {
    try { if (this.wl) this.wl.release(); } catch (e) { /* ignora */ }
    this.wl = null;
  }
  onVisibility() {
    if (this.state === 'idle') return;
    if (document.visibilityState === 'visible') { this.lock(); this.tick(); }
    else this.persist();
  }

  // ---------- Ciclo de vida ----------
  acquire(type) {
    this.reset();
    this.type = type;
    this.state = 'acquiring';
    this.startWatch();
    this.lock();
    this.emit('status');
  }

  begin() {
    if (this.state !== 'acquiring') return;
    this.state = 'recording';
    this.start = Date.now();
    this.lastTick = this.start;
    this.kf = new KF(this.cfg.q);
    this.nextSplit = this.cfg.splitLen;
    this.lastSplitActive = 0;
    this.lastFixT = null;
    this.startTimers();
    this.emit('status');
    this.persist();
  }

  startTimers() {
    clearInterval(this.tickTimer); clearInterval(this.saveTimer);
    this.tickTimer = setInterval(() => this.tick(), 1000);
    this.saveTimer = setInterval(() => this.persist(), 5000);
  }

  tick() {
    const now = Date.now();
    if (this.lastTick != null && this.state === 'recording' && !this.autoPaused) this.activeMs += now - this.lastTick;
    this.lastTick = now;
    if (this.state !== 'idle') this.emit('tick');
  }

  pause() {
    if (this.state !== 'recording') return;
    this.tick();
    this.state = 'paused';
    this.autoPaused = false;
    this.persist();
    this.emit('status');
  }

  resume() {
    if (this.state !== 'paused') return;
    this.tick();
    this.state = 'recording';
    this.seg++;
    this.recent = [];
    this.slowSince = null;
    this.lastFixT = null;
    this.startWatch();
    this.lock();
    this.persist();
    this.emit('status');
  }

  cancelAcquire() {
    this.stopWatch(); this.unlock(); this.reset(); this.emit('status');
  }

  finish() {
    this.tick();
    clearInterval(this.tickTimer); clearInterval(this.saveTimer);
    this.stopWatch(); this.unlock();
    const act = {
      id: 'a' + this.start,
      type: this.type,
      name: null,
      start: this.start,
      end: this.points.length ? this.points.at(-1).t : Date.now(),
      points: this.points,
      gaps: this.gaps,
      activeMs: this.activeMs,
      typeChanges: this.typeChanges,
      source: 'gps',
      createdAt: Date.now(),
    };
    this.safeDel();
    this.reset();
    this.emit('status');
    return act;
  }

  discard() {
    clearInterval(this.tickTimer); clearInterval(this.saveTimer);
    this.stopWatch(); this.unlock();
    this.safeDel();
    this.reset();
    this.emit('status');
  }

  safeDel() { try { db.kvDel('current').catch(() => {}); } catch (e) { /* ignora */ } }

  persist() {
    if (this.state !== 'recording' && this.state !== 'paused') return;
    const snap = { v: 1, savedAt: Date.now() };
    for (const k of SNAP_KEYS) snap[k] = this[k];
    try { db.kvSet('current', snap).catch(() => {}); } catch (e) { /* ignora */ }
  }

  // Retoma uma gravação interrompida (app fechado, iPhone reiniciado...)
  restore(snap) {
    this.reset();
    for (const k of SNAP_KEYS) if (k in snap) this[k] = snap[k];
    this.state = 'paused';
    this.lastTick = Date.now();
    this.kf = new KF(this.cfg.q);
    this.startTimers();
    this.startWatch();
    this.lock();
    this.emit('status');
  }

  // ---------- Cada leitura do GPS ----------
  onPos(pos) {
    const c = pos.coords;
    const fix = {
      t: Date.now(),
      lat: c.latitude, lon: c.longitude, acc: c.accuracy,
      alt: c.altitude, spd: c.speed, hdg: c.heading,
    };
    this.lastFix = fix;
    this.emit('fix', fix);
    if (this.state !== 'recording') return;

    const cfg = this.cfg;
    // Buraco no sinal (tela bloqueada, app em segundo plano)
    if (this.lastFixT && fix.t - this.lastFixT > 30000) {
      this.gaps.push({ t: this.lastFixT, dur: Math.round((fix.t - this.lastFixT) / 1000) });
      this.emit('gap', this.gaps.at(-1));
    }
    this.lastFixT = fix.t;

    this.weak = fix.acc > cfg.maxAcc;
    if (this.weak) { this.emit('update'); return; }

    const [lat, lon] = this.kf.process(fix.lat, fix.lon, fix.acc, fix.t);
    const p = {
      t: fix.t,
      lat: +lat.toFixed(6),
      lon: +lon.toFixed(6),
      alt: fix.alt != null ? Math.round(fix.alt * 10) / 10 : null,
      acc: Math.round(fix.acc),
      spd: fix.spd != null && fix.spd >= 0 ? Math.round(fix.spd * 100) / 100 : null,
      s: this.seg,
    };
    const cad = this.cadSource ? this.cadSource.spm : null;
    if (cad) p.cad = cad;

    // Velocidade recente (janela de 20 s e de 6 s)
    this.recent.push({ t: p.t, lat: p.lat, lon: p.lon });
    while (this.recent.length > 2 && p.t - this.recent[0].t > 20000) this.recent.shift();
    const winSpeed = (ms) => {
      const pts = this.recent.filter((r) => p.t - r.t <= ms);
      if (pts.length < 2) return p.spd ?? 0;
      const dt = (pts.at(-1).t - pts[0].t) / 1000;
      if (dt < 3) return p.spd ?? 0;
      let d = 0;
      for (let i = 1; i < pts.length; i++) d += dist(pts[i - 1], pts[i]);
      return d / dt;
    };
    const v20 = winSpeed(20000);
    const v6 = Math.max(winSpeed(6000), p.spd ?? 0);
    this.curSpeed = v20;

    // Pausa automática (somente atividades a pé)
    if (cfg.autoPause) {
      if (!this.autoPaused) {
        if (winSpeed(8000) < 0.5 && (p.spd ?? 0) < 0.6) {
          this.slowSince ??= p.t;
          if (p.t - this.slowSince >= 6000) {
            this.tick();
            this.autoPaused = true;
            this.emit('autopause', true);
            this.emit('status');
          }
        } else this.slowSince = null;
      } else if (v6 > 1.0) {
        this.tick();
        this.autoPaused = false;
        this.slowSince = null;
        this.seg++;
        p.s = this.seg;
        this.emit('autopause', false);
        this.emit('status');
      }
      if (this.autoPaused) { this.emit('update'); return; }
    }

    const last = this.points.at(-1);
    if (last && last.s === p.s) {
      const d = dist(last, p);
      const dt = (p.t - last.t) / 1000;
      if (dt > 0 && d / dt > cfg.maxSpd) { this.emit('update'); return; } // salto impossível
      if (d < 2 && dt < 10) { this.emit('update'); return; } // parado/ruído
      this.dist += d;
    }

    if (p.alt != null) {
      this.altEma = this.altEma == null ? p.alt : this.altEma + 0.25 * (p.alt - this.altEma);
      if (this.altRef == null) this.altRef = this.altEma;
      const diff = this.altEma - this.altRef;
      if (diff >= 3) { this.gain += diff; this.altRef = this.altEma; }
      else if (diff <= -3) this.altRef = this.altEma;
    }

    this.points.push(p);
    this.emit('point', p);

    while (this.dist >= this.nextSplit) {
      this.tick();
      const dur = (this.activeMs - this.lastSplitActive) / 1000;
      this.emit('split', { n: Math.round(this.nextSplit / cfg.splitLen), dur, total: this.activeMs / 1000 });
      this.lastSplitActive = this.activeMs;
      this.nextSplit += cfg.splitLen;
    }
    this.emit('update');
  }
}
