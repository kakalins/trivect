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
  const pts = [...doc.getElementsByTagName('*')].filter((e) => local(e) === 'trkpt' || local(e) === 'trackpoint');
  for (const p of pts) {
    const time = childText(p, 'time');
    const t = time ? Date.parse(time) : NaN;
    if (!isFinite(t)) continue;
    // GPX: <gpxtpx:hr>; TCX: <HeartRateBpm><Value>
    let hr = childText(p, 'hr');
    if (hr == null) { const hb = [...p.getElementsByTagName('*')].find((e) => local(e) === 'heartratebpm'); if (hb) hr = childText(hb, 'value'); }
    const cad = childText(p, 'cad') ?? childText(p, 'cadence') ?? childText(p, 'runcadence');
    if (p.getAttribute('lat') || childText(p, 'latitudedegrees')) hasGps = true;
    const h = hr != null ? parseFloat(hr) : null;
    const c = cad != null ? parseFloat(cad) : null;
    if ((h && h >= 25 && h <= 250) || c) out.push({ t, hr: h && h >= 25 && h <= 250 ? Math.round(h) : null, cad: c || null });
  }
  return { samples: out, hasGps };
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
  let pos = hsz, lastTs = 0, hasGps = false;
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
    if (d.gnum === 20) { // record
      const ts = rec[253] != null && rec[253] !== 0xffffffff ? rec[253] : ctsTs ?? lastTs;
      const hr = rec[3] != null && rec[3] !== 0xff && rec[3] >= 25 ? rec[3] : null;
      const cad = rec[4] != null && rec[4] !== 0xff ? rec[4] : null;
      if (rec[0] != null && rec[0] !== 0x7fffffff) hasGps = true;
      if (ts && (hr || cad)) out.push({ t: (ts + FIT_EPOCH) * 1000, hr, cad });
    }
    return p;
  }
  return { samples: out, hasGps };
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
  const hr = r.samples.filter((s) => s.hr);
  return { ...r, nHr: hr.length, nCad: r.samples.filter((s) => s.cad).length,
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
