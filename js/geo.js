// Cálculos geográficos, estatísticas, formatação e GPX.
const R = 6371008.8;
const toRad = Math.PI / 180;

export function dist(a, b) {
  const dLat = (b.lat - a.lat) * toRad;
  const dLon = (b.lon - a.lon) * toRad;
  const h = Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Média móvel da altitude (janela de 2k+1 pontos)
export function smoothAlt(points, k = 2) {
  const out = new Array(points.length).fill(null);
  for (let i = 0; i < points.length; i++) {
    let s = 0, n = 0;
    for (let j = Math.max(0, i - k); j <= Math.min(points.length - 1, i + k); j++) {
      const a = points[j].alt;
      if (a != null && isFinite(a)) { s += a; n++; }
    }
    if (n) out[i] = s / n;
  }
  return out;
}

// Subida/descida com histerese, para não somar ruído do GPS
export function gainLoss(alts, thr = 3) {
  let gain = 0, loss = 0, ref = null;
  for (const a of alts) {
    if (a == null) continue;
    if (ref == null) { ref = a; continue; }
    const d = a - ref;
    if (d >= thr) { gain += d; ref = a; }
    else if (d <= -thr) { loss -= d; ref = a; }
  }
  return { gain, loss };
}

// Estatísticas completas de uma lista de pontos {t, lat, lon, alt, spd, s}
export function computeStats(points, splitLen = 1000) {
  const n = points.length;
  const st = { dist: 0, moving: 0, elapsed: 0, gain: 0, loss: 0, maxSpd: 0, avgSpd: 0,
    minAlt: null, maxAlt: null, splits: [], cum: [], mov: [], hasTime: false };
  if (!n) return st;
  const hasTime = points.every((p) => p.t != null);
  st.hasTime = hasTime;
  let d = 0, mov = 0, nextSplit = splitLen, lastSplitMov = 0;
  st.cum.push(0); st.mov.push(0);
  for (let i = 1; i < n; i++) {
    const p = points[i], q = points[i - 1];
    let step = 0, dt = 0;
    if (p.s === q.s) {
      step = dist(q, p);
      if (hasTime) {
        dt = (p.t - q.t) / 1000;
        if (dt > 0) {
          const v = step / dt;
          if (v > 0.2) mov += dt;
          if (dt >= 2 && dt <= 30 && v > st.maxSpd) st.maxSpd = v;
        }
      }
    }
    if (p.spd != null && p.spd > st.maxSpd && p.spd < 60) st.maxSpd = p.spd;
    const prevD = d, prevMov = st.mov[i - 1];
    d += step;
    st.cum.push(d); st.mov.push(mov);
    while (hasTime && step > 0 && d >= nextSplit) {
      const f = (nextSplit - prevD) / step;
      const m = prevMov + (mov - prevMov) * f;
      st.splits.push({ d: nextSplit, dur: m - lastSplitMov });
      lastSplitMov = m;
      nextSplit += splitLen;
    }
  }
  st.dist = d;
  st.moving = mov;
  // Velocidade máxima: Doppler do GPS quando existe (mais confiável); senão, janela de 10 s
  if (hasTime) {
    const dop = points.map((p) => p.spd).filter((v) => v != null && v >= 0 && v < 60);
    const series = dop.length > n * 0.5 ? dop : speedSeries(points).filter((v) => v != null);
    st.maxSpd = series.reduce((m, v) => (v > m ? m = v : m), 0);
  }
  if (hasTime) st.elapsed = (points[n - 1].t - points[0].t) / 1000;
  st.avgSpd = mov > 0 ? d / mov : 0;
  const alts = smoothAlt(points);
  const gl = gainLoss(alts);
  st.gain = gl.gain; st.loss = gl.loss;
  for (const a of alts) {
    if (a == null) continue;
    if (st.minAlt == null || a < st.minAlt) st.minAlt = a;
    if (st.maxAlt == null || a > st.maxAlt) st.maxAlt = a;
  }
  // parcial final (resto)
  if (hasTime && d - (nextSplit - splitLen) > splitLen * 0.05) {
    st.splits.push({ d, dur: mov - lastSplitMov, partial: true });
  }
  return st;
}

// Velocidade por ponto, suavizada (para gráficos)
export function speedSeries(points, win = 10) {
  const out = new Array(points.length).fill(null);
  let j = 0;
  for (let i = 0; i < points.length; i++) {
    while (j < i && (points[i].t - points[j].t > win * 1000 || points[j].s !== points[i].s)) j++;
    const dt = (points[i].t - points[j].t) / 1000;
    if (dt >= 2) {
      let dd = 0;
      for (let k = j + 1; k <= i; k++) dd += dist(points[k - 1], points[k]);
      out[i] = dd / dt;
    } else if (points[i].spd != null) out[i] = points[i].spd;
  }
  return out;
}

// ---------- Formatação ----------
export const num = (v, dec = 1) =>
  (v ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: dec, maximumFractionDigits: dec });

export function fmtDur(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const pad = (x) => String(x).padStart(2, '0');
  return h ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function fmtPace(mps) {
  if (!mps || mps < 0.3) return '--:--';
  const spk = 1000 / mps;
  if (spk > 3600) return '--:--';
  return fmtDur(spk);
}

export function fmtDate(ms) {
  return new Date(ms).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' });
}
export function fmtTime(ms) {
  return new Date(ms).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

// ---------- GPX ----------
const esc = (s) => String(s ?? '').replace(/[<&>"]/g, (c) => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;', '"': '&quot;' }[c]));

export function toGPX(act) {
  const segs = [];
  let cur = null, lastS = null;
  for (const p of act.points) {
    if (p.s !== lastS) { cur = []; segs.push(cur); lastS = p.s; }
    cur.push(p);
  }
  const pt = (p) =>
    `      <trkpt lat="${p.lat}" lon="${p.lon}">` +
    (p.alt != null ? `<ele>${p.alt}</ele>` : '') +
    (p.t != null ? `<time>${new Date(p.t).toISOString()}</time>` : '') +
    `</trkpt>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Trivect" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>${esc(act.name)}</name>${act.start ? `<time>${new Date(act.start).toISOString()}</time>` : ''}</metadata>
  <trk>
    <name>${esc(act.name)}</name>
    <type>${esc(act.type)}</type>
${segs.map((s) => `    <trkseg>\n${s.map(pt).join('\n')}\n    </trkseg>`).join('\n')}
  </trk>
</gpx>
`;
}

export function parseGPX(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Arquivo GPX inválido');
  const byTag = (el, tag) => Array.from(el.getElementsByTagName(tag));
  const txt = (el, tag) => { const e = el.getElementsByTagName(tag)[0]; return e ? e.textContent.trim() : null; };
  const points = [];
  let segIdx = 0;
  const segs = byTag(doc, 'trkseg');
  const readPt = (el, s) => {
    const lat = parseFloat(el.getAttribute('lat')), lon = parseFloat(el.getAttribute('lon'));
    if (!isFinite(lat) || !isFinite(lon)) return;
    const ele = txt(el, 'ele'), time = txt(el, 'time');
    const t = time ? Date.parse(time) : null;
    points.push({ t: isFinite(t) ? t : null, lat, lon, alt: ele != null && isFinite(+ele) ? +(+ele).toFixed(1) : null, spd: null, s });
  };
  if (segs.length) segs.forEach((sg) => { byTag(sg, 'trkpt').forEach((e) => readPt(e, segIdx)); segIdx++; });
  else byTag(doc, 'rtept').forEach((e) => readPt(e, 0));
  if (points.length < 2) throw new Error('O GPX não tem uma trilha com pontos suficientes');
  if (points.some((p) => p.t == null)) points.forEach((p) => (p.t = null));
  const trk = doc.getElementsByTagName('trk')[0] || doc.getElementsByTagName('rte')[0];
  const name = (trk && txt(trk, 'name')) || txt(doc, 'name') || 'Atividade importada';
  const type = trk ? txt(trk, 'type') : null;
  return { name, type, points };
}
