// Biometria opcional: lê a frequência cardíaca (e cadência) de arquivos exportados do Strava
// — GPX ("Exportar GPX"), TCX ("/export_tcx") ou FIT ("Exportar original") — para associar
// a uma atividade gravada pelo Trivect, pelo horário.
/* global fflate */

const local = (el) => (el.localName || el.nodeName || '').replace(/^.*:/, '').toLowerCase();
function childText(el, name) {
  for (const c of el.getElementsByTagName('*')) if (local(c) === name) return c.textContent.trim();
  return null;
}

function parseGpxOrTcx(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('arquivo inválido');
  const out = [];
  let hasGps = false;
  const all = [...doc.getElementsByTagName('*')];
  const pts = all.filter((e) => local(e) === 'trkpt' || local(e) === 'trackpoint');
  for (const p of pts) {
    const time = childText(p, 'time');
    const t = time ? Date.parse(time) : NaN;
    if (!isFinite(t)) continue;
    // GPX: <gpxtpx:hr>; TCX: <HeartRateBpm><Value>
    let hr = childText(p, 'hr');
    if (hr == null) { const hb = [...p.getElementsByTagName('*')].find((e) => local(e) === 'heartratebpm'); if (hb) hr = childText(hb, 'value'); }
    const cad = childText(p, 'cad') ?? childText(p, 'cadence') ?? childText(p, 'runcadence');
    const lat = parseFloat(p.getAttribute('lat') ?? childText(p, 'latitudedegrees'));
    const lon = parseFloat(p.getAttribute('lon') ?? childText(p, 'longitudedegrees'));
    const alt = parseFloat(childText(p, 'ele') ?? childText(p, 'altitudemeters'));
    const d = parseFloat(childText(p, 'distancemeters'));
    const h = hr != null ? parseFloat(hr) : null;
    const c = cad != null ? parseFloat(cad) : null;
    const gps = isFinite(lat) && isFinite(lon) && !(lat === 0 && lon === 0);
    if (gps) hasGps = true;
    out.push({ t, hr: h && h >= 25 && h <= 250 ? Math.round(h) : null, cad: c || null,
      lat: gps ? lat : null, lon: gps ? lon : null, alt: isFinite(alt) ? alt : null, dist: isFinite(d) ? d : null, spd: null });
  }
  const nameEl = all.find((e) => local(e) === 'name');
  const typeEl = all.find((e) => local(e) === 'type');
  const actEl = all.find((e) => local(e) === 'activity');
  const sport = (actEl && actEl.getAttribute('Sport')) || (typeEl && typeEl.textContent.trim()) || '';
  return { samples: out, hasGps, name: nameEl ? nameEl.textContent.trim() : null, sport };
}

// FIT: formato binário dos relógios. Lê só as mensagens "record" (horário, FC, cadência, posição).
const FIT_EPOCH = 631065600; // 31/12/1989 em segundos Unix
export function parseFit(buf) {
  let u8 = new Uint8Array(buf);
  if (u8[0] === 0x1f && u8[1] === 0x8b && typeof fflate !== 'undefined') u8 = fflate.gunzipSync(u8);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const hsz = u8[0];
  if (String.fromCharCode(u8[8], u8[9], u8[10], u8[11]) !== '.FIT') throw new Error('não é um arquivo FIT');
  const end = hsz + dv.getUint32(4, true);
  const defs = {};
  const out = [];
  let pos = hsz, lastTs = 0, hasGps = false, sportNum = null;
  const session = {};
  const read = (p, size, little, base) => {
    const t = base & 0x1f;
    if (size === 1) return u8[p];
    if (size === 2) return (t === 0x03) ? dv.getInt16(p, little) : dv.getUint16(p, little);
    if (size === 4) return (t === 0x05) ? dv.getInt32(p, little) : dv.getUint32(p, little);
    return null;
  };
  while (pos < end && pos < u8.length) {
    const h = u8[pos++];
    if (h & 0x80) { // cabeçalho com horário comprimido
      const lt = (h >> 5) & 0x3, off = h & 0x1f;
      let ts = (lastTs & ~0x1f) + off;
      if (off < (lastTs & 0x1f)) ts += 0x20;
      lastTs = ts;
      pos = readData(lt, ts);
      continue;
    }
    const lt = h & 0x0f;
    if (h & 0x40) { // definição
      const little = u8[pos + 1] === 0;
      const gnum = little ? dv.getUint16(pos + 2, true) : dv.getUint16(pos + 2, false);
      const nf = u8[pos + 4];
      pos += 5;
      const fields = [];
      for (let i = 0; i < nf; i++) { fields.push({ num: u8[pos], size: u8[pos + 1], base: u8[pos + 2] }); pos += 3; }
      let devSize = 0;
      if (h & 0x20) { const nd = u8[pos++]; for (let i = 0; i < nd; i++) { devSize += u8[pos + 1]; pos += 3; } }
      defs[lt] = { little, gnum, fields, devSize };
    } else pos = readData(lt, null);
  }
  function readData(lt, ctsTs) {
    const d = defs[lt];
    if (!d) throw new Error('arquivo FIT corrompido');
    let p = pos;
    const rec = {};
    for (const f of d.fields) { rec[f.num] = read(p, f.size, d.little, f.base); p += f.size; }
    p += d.devSize;
    if (rec[253] != null && rec[253] !== 0xffffffff) lastTs = rec[253];
    const ok = (v, inv) => v != null && v !== inv;
    if (d.gnum === 20) { // record
      const ts = ok(rec[253], 0xffffffff) ? rec[253] : ctsTs ?? lastTs;
      const hr = ok(rec[3], 0xff) && rec[3] >= 25 ? rec[3] : null;
      const cad = ok(rec[4], 0xff) ? rec[4] : null;
      const SC = 180 / 2 ** 31; // "semicírculos" → graus
      const gps = ok(rec[0], 0x7fffffff) && ok(rec[1], 0x7fffffff) && !(rec[0] === 0 && rec[1] === 0);
      if (gps) hasGps = true;
      const alt = ok(rec[78], 0xffffffff) ? rec[78] / 5 - 500 : ok(rec[2], 0xffff) ? rec[2] / 5 - 500 : null;
      const spd = ok(rec[73], 0xffffffff) ? rec[73] / 1000 : ok(rec[6], 0xffff) ? rec[6] / 1000 : null;
      if (ts) out.push({ t: (ts + FIT_EPOCH) * 1000, hr, cad, lat: gps ? rec[0] * SC : null, lon: gps ? rec[1] * SC : null,
        alt, spd, dist: ok(rec[5], 0xffffffff) ? rec[5] / 100 : null });
    } else if (d.gnum === 12 && ok(rec[0], 0xff)) sportNum = rec[0]; // sport
    else if (d.gnum === 18) { // session
      if (ok(rec[5], 0xff)) sportNum = sportNum ?? rec[5];
      if (ok(rec[9], 0xffffffff)) session.dist = rec[9] / 100;
      if (ok(rec[8], 0xffffffff)) session.timer = rec[8] / 1000;
      if (ok(rec[7], 0xffffffff)) session.elapsed = rec[7] / 1000;
    }
    return p;
  }
  const SPORTS = { 1: 'running', 2: 'cycling', 11: 'walking', 15: 'rowing', 17: 'hiking', 19: 'paddling', 32: 'sailing', 41: 'kayaking', 37: 'sup' };
  return { samples: out, hasGps, name: null, sport: SPORTS[sportNum] || (sportNum != null ? 'other' : ''), session };
}

export async function parseBioFile(file) {
  const name = file.name.toLowerCase();
  let r;
  if (/\.fit(\.gz)?$/.test(name)) r = parseFit(await file.arrayBuffer());
  else if (/\.(gpx|tcx)(\.gz)?$/.test(name)) {
    let text;
    if (name.endsWith('.gz')) text = new TextDecoder().decode(fflate.gunzipSync(new Uint8Array(await file.arrayBuffer())));
    else text = await file.text();
    r = parseGpxOrTcx(text);
  } else throw new Error('use um arquivo GPX, TCX ou FIT exportado do Strava');
  r.samples.sort((a, b) => a.t - b.t);
  r.samples = r.samples.filter((s, i, arr) => i === 0 || s.t !== arr[i - 1].t);
  const hr = r.samples.filter((s) => s.hr);
  // distância total quando não há GPS (esteira, treino só na pulseira)
  const lastDist = [...r.samples].reverse().find((s) => s.dist != null);
  r.totalDist = (r.session && r.session.dist) || (lastDist ? lastDist.dist : null);
  return { ...r, nHr: hr.length, nCad: r.samples.filter((s) => s.cad).length, nGps: r.samples.filter((s) => s.lat != null).length,
    t0: r.samples.length ? r.samples[0].t : null, t1: r.samples.length ? r.samples.at(-1).t : null };
}

// Escolhe a atividade com maior sobreposição de horário
export function bestMatch(list, t0, t1) {
  let best = null;
  for (const a of list) {
    const s = a.start, e = a.end || a.start;
    const ov = Math.min(e, t1) - Math.max(s, t0);
    if (ov <= 0) continue;
    const frac = ov / Math.max(1, Math.min(e - s, t1 - t0));
    if (!best || ov > best.ov) best = { a, ov, frac };
  }
  return best;
}

// Pontos no formato do Trivect (só os que têm posição)
export function toTrackPoints(samples) {
  return samples.filter((s) => s.lat != null).map((s) => ({ t: s.t, lat: +s.lat.toFixed(6), lon: +s.lon.toFixed(6),
    alt: s.alt != null ? Math.round(s.alt * 10) / 10 : null, acc: null, spd: s.spd, s: 0, ...(s.cad ? { cad: s.cad } : {}) }));
}
