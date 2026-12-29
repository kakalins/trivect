// Fotos e fotos 360: leitura de metadados, redução de tamanho e posicionamento.
/* global exifr */

const MAX_NORMAL = 2048;
const MAX_360 = 4096;
const THUMB = 320;

async function loadBitmap(file) {
  try { return await createImageBitmap(file); }
  catch (e) {
    const url = URL.createObjectURL(file);
    try {
      const img = new Image();
      img.decoding = 'async';
      img.src = url;
      await img.decode();
      return img;
    } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  }
}

function toBlob(src, w, h, maxSide, q = 0.85) {
  const k = Math.min(1, maxSide / Math.max(w, h));
  const cw = Math.round(w * k), ch = Math.round(h * k);
  const cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  cv.getContext('2d').drawImage(src, 0, 0, cw, ch);
  return new Promise((res) => cv.toBlob((b) => res({ blob: b, w: cw, h: ch }), 'image/jpeg', q));
}

// Lê GPS, data e marcação de panorama (XMP GPano) da foto
export async function readMeta(file) {
  const out = { lat: null, lon: null, t: null, pano: false };
  if (typeof exifr === 'undefined') return out;
  try {
    const m = await exifr.parse(file, { tiff: true, exif: true, gps: true, xmp: true, ifd1: false, interop: false });
    if (m) {
      if (isFinite(m.latitude) && isFinite(m.longitude) && !(m.latitude === 0 && m.longitude === 0)) {
        out.lat = m.latitude; out.lon = m.longitude;
      }
      const d = m.DateTimeOriginal || m.CreateDate || m.DateTime;
      if (d instanceof Date && !isNaN(d)) out.t = d.getTime();
      const proj = m.ProjectionType || (m.GPano && m.GPano.ProjectionType);
      if (proj && String(proj).toLowerCase().includes('equirect')) out.pano = true;
      if (m.UsePanoramaViewer === true || m.UsePanoramaViewer === 'True') out.pano = true;
    }
  } catch (e) { /* sem metadados */ }
  // fotos do Giro 360: horário exato da captura e nome dados pelo Giro (XMP giro:Data / giro:Nome)
  try {
    const txt = new TextDecoder().decode(await file.slice(0, 262144).arrayBuffer());
    const g = (k) => { const m = txt.match(new RegExp(k + '="([^"]*)"')); return m ? m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&') : null; };
    const gd = +g('giro:Data');
    if (gd > 1e12) { out.t = gd; out.giro = true; }
    const gn = g('giro:Nome'); if (gn) { out.title = gn; out.giro = true; }
    if (/GPano:ProjectionType="equirectangular"/.test(txt)) out.pano = true;
  } catch (e) { /* ignora */ }
  return out;
}

// Prepara uma foto para guardar: versão reduzida, miniatura e metadados
export async function prepare(file) {
  const meta = await readMeta(file);
  const bmp = await loadBitmap(file);
  const w = bmp.width || bmp.naturalWidth, h = bmp.height || bmp.naturalHeight;
  const ratio = w / h;
  const is360 = meta.pano || Math.abs(ratio - 2) < 0.03;
  const main = await toBlob(bmp, w, h, is360 ? MAX_360 : MAX_NORMAL, is360 ? 0.88 : 0.85);
  const thumb = await toBlob(bmp, w, h, THUMB, 0.75);
  if (bmp.close) bmp.close();
  if (!meta.t && file.lastModified) meta.tFile = file.lastModified;
  return { ...meta, is360, blob: main.blob, w: main.w, h: main.h, thumb: thumb.blob, name: file.name, title: meta.title || null };
}

// Posição pelo horário: acha o ponto da trilha no momento em que a foto foi tirada
export function placeByTime(points, t, tolMs = 3 * 60 * 1000) {
  if (!t || !points.length || points[0].t == null) return null;
  if (t < points[0].t - tolMs || t > points.at(-1).t + tolMs) return null;
  let lo = 0, hi = points.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (points[mid].t <= t) lo = mid; else hi = mid; }
  const a = points[lo], b = points[hi];
  if (t <= a.t) return { lat: a.lat, lon: a.lon };
  if (t >= b.t) return { lat: b.lat, lon: b.lon };
  const f = (t - a.t) / (b.t - a.t);
  return { lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f };
}

export const KINDS = {
  foto: { label: 'Foto', icon: '📷' },
  foto360: { label: 'Foto 360', icon: '🌐' },
  mirante: { label: 'Mirante', icon: '🏞️' },
  agua: { label: 'Água', icon: '💧' },
  bifurcacao: { label: 'Bifurcação', icon: '🔀' },
  perigo: { label: 'Perigo', icon: '⚠️' },
  acampamento: { label: 'Acampamento', icon: '⛺' },
  ancoragem: { label: 'Ancoragem', icon: '⚓' },
  outro: { label: 'Outro', icon: '📍' },
};

// Visualizador 360: o mesmo do Giro 360 (arrastar, pinçar e "Mover com o celular")
export function openPano(container, blob) {
  /* global GiroViewer */
  const v = new GiroViewer(container);
  const ready = v.load(blob);
  return {
    viewer: v, ready,
    gyro() { return v.setGyro(!v.gyro).then((on) => on, () => false); },
    get gyroOn() { return v.gyro === true; },
    zoom(f) { v.zoom(f); },
    destroy() { try { v.destroy(); } catch (e) { /* ignora */ } },
  };
}
