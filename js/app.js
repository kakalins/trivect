// Trivect — interface principal (Fase 2)
import * as db from './db.js';
import { TYPES, typeById, splitLenFor, typeSvg } from './types.js';
import * as G from './geo.js';
import { Recorder } from './recorder.js';
import * as voice from './voice.js';
import * as P from './photos.js';
import * as RT from './routes.js';
import * as A from './analysis.js';
import * as H from './health.js';
import * as D from './detect.js';
import * as AV from './askvoice.js';
import { importHealthExport } from './healthexport.js';
import { guideHtml } from './guide.js';
import { parseBioFile, bestMatch, toTrackPoints } from './bioimport.js';
import * as N from './nautical.js';
import * as V from './video3d.js';
import * as W from './weather.js';

const VERSION = '0.6.0';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Ajustes ----------
const DEF = { autoPause: true, voice: true, maxAcc: 30, lastType: 'caminhada', baseLayer: 'topo', followRouteId: null,
  age: null, hrMax: null, detect: true, voiceQ: true, seamarks: true, lastPos: null,
  goals: { weekFoot: 0, monthFoot: 0, weekWater: 0, monthWater: 0 },
  mapFilter: { foot: true, water: true, markers: true, routes: true } };
let S = loadSettings();
function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem('trivect.settings') || '{}');
    return { ...DEF, ...s, goals: { ...DEF.goals, ...(s.goals || {}) }, mapFilter: { ...DEF.mapFilter, ...(s.mapFilter || {}) } };
  } catch (e) { return { ...DEF }; }
}
function saveSettings() { try { localStorage.setItem('trivect.settings', JSON.stringify(S)); } catch (e) { /* ignora */ } }

const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const rec = new Recorder(() => S);
const cadence = new D.Cadence();
rec.cadSource = cadence;
let liveDet = null, lastDetT = 0, questionOpen = false;

// ---------- Unidades ----------
function distText(type, m) {
  return typeById(type).dist === 'mn' ? [G.num(m / 1852, 2), 'mn'] : [G.num(m / 1000, 2), 'km'];
}
function speedText(type, mps) {
  const t = typeById(type);
  if (t.speed === 'pace') return [G.fmtPace(mps), '/km'];
  if (t.speed === 'kn') return [G.num((mps || 0) * 1.943844, 1), 'nós'];
  return [G.num((mps || 0) * 3.6, 1), 'km/h'];
}
const speedUnitValue = (type, mps) => (typeById(type).speed === 'kn' ? mps * 1.943844 : mps * 3.6);
const speedUnitLabel = (type) => (typeById(type).speed === 'kn' ? 'nós' : 'km/h');
const kmOrMn = (cat, m) => (cat === 'water' ? `${G.num(m / 1852, 1)} mn` : `${G.num(m / 1000, 1)} km`);

function defaultName(type, start) {
  const hr = new Date(start).getHours();
  const periodo = hr < 5 ? 'da madrugada' : hr < 12 ? 'da manhã' : hr < 18 ? 'da tarde' : 'da noite';
  return `${typeById(type).label} ${periodo}`;
}

function summarize(act) {
  const st = G.computeStats(act.points, splitLenFor(act.type));
  if (act.activeMs) {
    st.moving = act.activeMs / 1000;
    st.avgSpd = st.moving > 0 ? st.dist / st.moving : 0;
  }
  const t = typeById(act.type);
  st.best = st.hasTime && t.cat === 'foot' ? A.bestEfforts(st.cum, st.mov) : {};
  st.bestSpd10 = st.hasTime ? A.bestSpeed10s(act.points) : 0;
  delete st.cum; delete st.mov;
  act.stats = st;
  act.track = A.simplify(act.points, 8);
  if (act.type === 'intervalado' && st.hasTime && !act.laps) {
    const iv = D.findIntervals(act.points, D.speeds(act.points));
    if (iv) act.laps = D.lapsOf(act.points, iv.blocks);
  }
  return act;
}

// ---------- Mapas ----------
const LAYER_NAMES = { ruas: 'Ruas', topo: 'Topográfico', sat: 'Satélite' };
const TILE_URL = {
  ruas: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
  topo: (z, x, y) => `https://${'abc'[(x + y) % 3]}.tile.opentopomap.org/${z}/${x}/${y}.png`,
  sat: (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`,
};
// Miniatura do trajeto: mosaico de blocos do mapa (cacheados pelo app) + linha em SVG por cima
const THUMB = 84;
function routeThumb(track, t, cat) {
  if (!track || track.length < 2) return `<span class="rthumb empty ${cat}">${typeSvg(t.id)}</span>`;
  const merc = (lat, lon) => { const s = Math.sin((Math.max(-85, Math.min(85, lat)) * Math.PI) / 180);
    return [(lon + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)]; };
  const pts = track.map(([la, lo]) => merc(la, lo));
  let x0 = 1, x1 = 0, y0 = 1, y1 = 0;
  for (const [x, y] of pts) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  // blocos de 256 px mostrados a 128 px (nítidos na tela Retina); trajeto ocupa ~72% da miniatura
  const span = Math.max(x1 - x0, y1 - y0, 1e-7);
  const z = Math.max(3, Math.min(17, Math.floor(Math.log2((THUMB * 0.72) / (128 * span)))));
  const W = 128 * 2 ** z; // tamanho do mundo em px de tela nesse zoom
  const cx = ((x0 + x1) / 2) * W, cy = ((y0 + y1) / 2) * W, ox = cx - THUMB / 2, oy = cy - THUMB / 2;
  const url = TILE_URL[S.baseLayer] || TILE_URL.ruas, n = 2 ** z;
  let imgs = '';
  for (let tx = Math.floor(ox / 128); tx <= Math.floor((ox + THUMB) / 128); tx++)
    for (let ty = Math.floor(oy / 128); ty <= Math.floor((oy + THUMB) / 128); ty++) {
      if (ty < 0 || ty >= n) continue;
      imgs += `<img src="${url(z, ((tx % n) + n) % n, ty)}" style="left:${Math.round(tx * 128 - ox)}px;top:${Math.round(ty * 128 - oy)}px" loading="lazy" alt="" onerror="this.remove()">`;
    }
  const step = Math.max(1, Math.floor(pts.length / 160));
  const line = pts.filter((_, i) => i % step === 0 || i === pts.length - 1).map(([x, y]) => `${(x * W - ox).toFixed(1)},${(y * W - oy).toFixed(1)}`).join(' ');
  const [sx, sy] = line.split(' ')[0].split(','), [ex, ey] = line.split(' ').at(-1).split(',');
  return `<span class="rthumb ${cat}">${imgs}<svg viewBox="0 0 ${THUMB} ${THUMB}" aria-hidden="true">
    <polyline points="${line}" fill="none" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-linejoin="round" opacity=".9"/>
    <polyline points="${line}" fill="none" stroke="${cat === 'water' ? '#6c4dff' : '#ff5a1f'}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
    <circle cx="${sx}" cy="${sy}" r="3.6" fill="#22c55e" stroke="#fff" stroke-width="1.5"/><circle cx="${ex}" cy="${ey}" r="3.6" fill="#ef4444" stroke="#fff" stroke-width="1.5"/></svg></span>`;
}

function baseLayers() {
  const o = { crossOrigin: true };
  return {
    Ruas: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { ...o, maxZoom: 19, attribution: '© OpenStreetMap' }),
    'Topográfico': L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
      { ...o, maxNativeZoom: 17, maxZoom: 19, subdomains: 'abc', attribution: '© OpenStreetMap, SRTM · © OpenTopoMap (CC-BY-SA)' }),
    'Satélite': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      { ...o, maxNativeZoom: 18, maxZoom: 19, attribution: 'Imagens © Esri, Maxar, Earthstar Geographics' }),
  };
}
const SEAMARK = '⚓ Náutico (OpenSeaMap)';
function makeMap(el, opts = {}) {
  const { nautical, ...mapOpts } = opts;
  const layers = baseLayers();
  const m = L.map(el, { zoomControl: false, ...mapOpts });
  (layers[LAYER_NAMES[S.baseLayer]] || layers['Topográfico']).addTo(m);
  // boias, faróis, canais e profundidades por cima do mapa
  const sea = L.tileLayer('https://tiles.openseamap.org/seamark/{z}/{x}/{y}.png', { maxNativeZoom: 18, maxZoom: 19, attribution: '© OpenSeaMap' });
  if (nautical && S.seamarks !== false) sea.addTo(m);
  L.control.layers(layers, { [SEAMARK]: sea }, { position: 'topright' }).addTo(m);
  m.on('overlayadd overlayremove', (e) => { if (e.name === SEAMARK && nautical) { S.seamarks = e.type === 'overlayadd'; saveSettings(); } });
  L.control.zoom({ position: 'bottomright' }).addTo(m);
  m.on('baselayerchange', (e) => {
    const k = Object.keys(LAYER_NAMES).find((key) => LAYER_NAMES[key] === e.name);
    if (k) { S.baseLayer = k; saveSettings(); }
  });
  return m;
}
const ll = (p) => [p.lat, p.lon];
function segmentsOf(points) {
  const segs = []; let cur = null, last = null;
  for (const p of points) { if (p.s !== last) { cur = []; segs.push(cur); last = p.s; } cur.push(ll(p)); }
  return segs;
}

// Miniaturas guardadas como Blob → URL (cache)
const thumbUrls = new Map();
function thumbUrl(m) {
  if (!m.thumb) return null;
  if (!thumbUrls.has(m.id)) thumbUrls.set(m.id, URL.createObjectURL(m.thumb));
  return thumbUrls.get(m.id);
}
function markerIcon(m) {
  const k = P.KINDS[m.kind] || P.KINDS.outro;
  const t = thumbUrl(m);
  const html = t ? `<div class="mk ${m.is360 ? 'mk360' : ''}"><img src="${t}" alt=""></div>` : `<div class="mk mk-emoji">${k.icon}</div>`;
  return L.divIcon({ html, className: 'mk-wrap', iconSize: [40, 40], iconAnchor: [20, 20] });
}
function addMarkersTo(map, markers, onChange) {
  const layer = L.layerGroup().addTo(map);
  for (const m of markers) {
    if (m.lat == null) continue;
    L.marker([m.lat, m.lon], { icon: markerIcon(m) }).addTo(layer).on('click', () => openMarker(m, onChange));
  }
  return layer;
}

// ---------- UI genérica ----------
function ask(msg, buttons, extra = '') {
  return new Promise((res) => {
    const m = $('#modal');
    m.innerHTML = `<div class="sheet"><div class="sheet-msg">${msg}</div>${extra}<div class="sheet-btns">${
      buttons.map((b, i) => `<button data-i="${i}" class="${b.cls || ''}">${h(b.label)}</button>`).join('')}</div></div>`;
    m.hidden = false;
    $$('button[data-i]', m).forEach((btn) => (btn.onclick = () => {
      const b = buttons[+btn.dataset.i];
      const val = typeof b.value === 'function' ? b.value(m) : b.value;
      m.hidden = true; m.innerHTML = '';
      res(val);
    }));
  });
}
async function prompt(msg, def = '') {
  const v = await ask(msg, [
    { label: 'OK', cls: 'primary', value: (m) => $('#askIn', m).value },
    { label: 'Cancelar', value: null }], `<input id="askIn" class="text-in" value="${h(def)}">`);
  return v == null ? null : v.trim();
}
// Tela cheia por cima de tudo (mapas de seleção, fotos, planejador)
function openFull(html) {
  const f = $('#full');
  f.innerHTML = html; f.hidden = false;
  return { el: f, close: () => { f.hidden = true; f.innerHTML = ''; } };
}
let toastTimer = null;
function toast(msg, onClick, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  t.onclick = () => { t.hidden = true; if (onClick) onClick(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}
async function shareFile(data, filename, mime) {
  const blob = data instanceof Blob ? data : new Blob([data], { type: mime });
  try {
    const file = new File([blob], filename, { type: mime });
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({ files: [file], title: filename });
      return;
    }
  } catch (e) { if (e && e.name === 'AbortError') return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
const safeName = (s) => (s || 'trivect').replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'trivect';

// ---------- Navegação entre abas ----------
let currentTab = 'record';
let backTo = 'list';
const TITLES = { record: 'Trivect', list: 'Atividades', progress: 'Progresso', map: 'Mapa', settings: 'Ajustes' };
function show(tab, title, back) {
  if (tab !== 'record') stopPreWatch();
  $$('.view').forEach((v) => (v.hidden = true));
  $('#view-' + tab).hidden = false;
  const parent = tab === 'detail' ? (back || 'list') : tab === 'route' ? 'map' : tab;
  if (tab === 'detail' || tab === 'route') backTo = parent;
  $$('#tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === parent));
  $('#btnBack').hidden = !(tab === 'detail' || tab === 'route');
  $('#title').textContent = title || TITLES[tab] || 'Trivect';
  currentTab = tab;
  if (tab === 'list') renderList();
  if (tab === 'settings') renderSettings();
  if (tab === 'progress') renderProgress();
  if (tab === 'map') renderMapTab();
  if (tab === 'record') { renderIdleIfNeeded(); setTimeout(() => liveMap && liveMap.invalidateSize(), 60); }
  window.scrollTo(0, 0);
}
$$('#tabbar button').forEach((b) => (b.onclick = () => show(b.dataset.tab)));
$('#btnBack').onclick = () => show(backTo);

// ======================================================================
// SELETOR DE PONTO NO MAPA
// ======================================================================
function pickOnMap(title, center, thumb) {
  return new Promise((res) => {
    const f = openFull(`
      <div class="full-head"><b>${title}</b><small>Arraste o mapa até a mira ficar no lugar certo.</small></div>
      ${thumb ? `<img class="pick-thumb" src="${thumb}" alt="">` : ''}
      <div id="pickMap" class="full-map"></div><div class="crosshair">＋</div>
      <div class="full-foot"><button id="pkCancel" class="ghost">Pular</button><button id="pkOk" class="primary">Usar este ponto</button></div>`);
    const m = makeMap($('#pickMap'));
    m.setView(center ? [center.lat, center.lon] : [-15.8, -47.9], center ? 16 : 4);
    if (!center && rec.lastFix) m.setView([rec.lastFix.lat, rec.lastFix.lon], 15);
    m.on('click', (e) => m.panTo(e.latlng));
    setTimeout(() => m.invalidateSize(), 50);
    $('#pkCancel').onclick = () => { m.remove(); f.close(); res(null); };
    $('#pkOk').onclick = () => { const c = m.getCenter(); m.remove(); f.close(); res({ lat: c.lat, lon: c.lng }); };
  });
}

// ======================================================================
// FOTOS E PONTOS
// ======================================================================
// Adiciona fotos. Ordem para achar o local: GPS da foto → horário na trilha → marcar no mapa
async function addPhotos(files, act) {
  let n = 0, how = { exif: 0, time: 0, manual: 0 };
  for (const file of files) {
    let prep;
    try { prep = await P.prepare(file); }
    catch (e) { toast(`Não consegui abrir ${file.name}.`, null, 4000); continue; }
    let pos = null, placed = null;
    if (prep.lat != null) { pos = { lat: prep.lat, lon: prep.lon }; placed = 'exif'; }
    else if (act) { const p = P.placeByTime(act.points, prep.t); if (p) { pos = p; placed = 'time'; } }
    if (!pos) {
      const tmp = URL.createObjectURL(prep.thumb);
      const c = act ? act.points[Math.floor(act.points.length / 2)] : (rec.lastFix || null);
      pos = await pickOnMap(`Onde foi tirada esta foto?`, c, tmp);
      URL.revokeObjectURL(tmp);
      if (!pos) { toast('Foto sem local: não foi adicionada.'); continue; }
      placed = 'manual';
    }
    const m = { id: db.uid('m'), actId: act ? act.id : null, kind: prep.is360 ? 'foto360' : 'foto', lat: pos.lat, lon: pos.lon,
      placed, t: prep.t || prep.tFile || Date.now(), note: '', title: prep.title || null, giro: !!prep.giro, blob: prep.blob, thumb: prep.thumb, w: prep.w, h: prep.h, is360: prep.is360 };
    await db.put('markers', m);
    n++; how[placed]++;
  }
  if (n) {
    const parts = [];
    if (how.exif) parts.push(`${how.exif} pelo GPS da foto`);
    if (how.time) parts.push(`${how.time} pelo horário na trilha`);
    if (how.manual) parts.push(`${how.manual} marcada(s) no mapa`);
    toast(`${n} foto(s) adicionada(s): ${parts.join(', ')}.`, null, 5000);
  }
  return n;
}

// Importação em lote (item 64): cada foto vai sozinha para a atividade do seu horário
async function importPhotosAuto(files) {
  const list = await db.listSummaries();
  const acts = new Map();
  let n = 0, loose = 0;
  const how = { exif: 0, time: 0, manual: 0 };
  for (const [k, file] of files.entries()) {
    toast(`Lendo foto ${k + 1} de ${files.length}…`, null, 20000);
    let prep;
    try { prep = await P.prepare(file); } catch (e) { toast(`Não consegui abrir ${file.name}.`, null, 4000); continue; }
    let act = null;
    if (prep.t) {
      const s = list.find((a) => prep.t >= a.start - 180e3 && prep.t <= (a.end || a.start) + 180e3);
      if (s) act = acts.get(s.id) || await db.getActivity(s.id);
      if (act) acts.set(act.id, act);
    }
    let pos = null, placed = null;
    if (prep.lat != null) { pos = { lat: prep.lat, lon: prep.lon }; placed = 'exif'; }
    else if (act) { const p = P.placeByTime(act.points, prep.t); if (p) { pos = p; placed = 'time'; } }
    if (!pos) {
      const tmp = URL.createObjectURL(prep.thumb);
      $('#toast').hidden = true;
      pos = await pickOnMap(`Onde foi tirada “${h(prep.title || file.name)}”?`, act ? act.points[Math.floor(act.points.length / 2)] : S.lastPos, tmp);
      URL.revokeObjectURL(tmp);
      if (!pos) continue;
      placed = 'manual';
    }
    await db.put('markers', { id: db.uid('m'), actId: act ? act.id : null, kind: prep.is360 ? 'foto360' : 'foto', lat: pos.lat, lon: pos.lon, placed,
      t: prep.t || prep.tFile || Date.now(), note: '', title: prep.title || null, giro: !!prep.giro, blob: prep.blob, thumb: prep.thumb, w: prep.w, h: prep.h, is360: prep.is360 });
    n++; how[placed]++; if (!act) loose++;
  }
  const parts = [how.time && `${how.time} pelo horário no trajeto`, how.exif && `${how.exif} pelo GPS da foto`, how.manual && `${how.manual} marcada(s) no mapa`].filter(Boolean);
  toast(n ? `${n} foto(s) importada(s)${acts.size ? `, em ${acts.size} atividade(s)` : ''}${loose ? ` (${loose} sem atividade, só no Mapa)` : ''}: ${parts.join(', ')}.` : 'Nenhuma foto importada.', null, 7000);
  if (currentTab === 'list') renderList();
}

const PLACED = { exif: 'GPS da foto', time: 'horário na trilha', manual: 'marcado no mapa', gps: 'GPS do Trivect' };

async function openMarker(m, onChange) {
  const k = P.KINDS[m.kind] || P.KINDS.outro;
  let fullUrl = m.blob ? URL.createObjectURL(m.blob) : null;
  let pano = null;
  const f = openFull(`
    <div class="full-head"><b>${k.icon} ${h(m.title || k.label)}</b><small>${G.fmtDate(m.t)} · ${G.fmtTime(m.t)} · local: ${h(PLACED[m.placed] || '—')}${m.giro ? ' · Giro 360' : ''}</small></div>
    <div class="viewer">${m.is360 ? '<div id="pano" class="pano"></div><div class="pano-ctl"><button id="mkZo" class="ghost">−</button><button id="mkZi" class="ghost">+</button></div>' : fullUrl ? `<img src="${fullUrl}" alt="">` : `<div class="big-emoji">${k.icon}</div>`}</div>
    <textarea id="mkNote" class="text-in" placeholder="Anotação">${h(m.note)}</textarea>
    <div class="full-foot wrap">
      ${m.is360 ? '<button id="mkGyro" class="ghost" aria-pressed="false">📱 Mover com o celular</button>' : ''}
      <button id="mkMove" class="ghost">📍 Mover</button>
      ${m.blob ? '<button id="mkShare" class="ghost">⬆ Compartilhar</button>' : ''}
      <button id="mkDel" class="danger">Excluir</button>
      <button id="mkClose" class="primary">Fechar</button>
    </div>`);
  if (m.is360 && m.blob) {
    try { pano = P.openPano($('#pano'), m.blob); pano.ready.catch(() => toast('Não foi possível abrir a foto 360.')); }
    catch (e) { toast('Este aparelho não consegue mostrar fotos 360 (WebGL).'); }
    if (pano) { $('#mkZi').onclick = () => pano.zoom(1.35); $('#mkZo').onclick = () => pano.zoom(1 / 1.35); }
  }
  const close = async (changed) => {
    const note = $('#mkNote') ? $('#mkNote').value : m.note;
    if (note !== m.note) { m.note = note; await db.put('markers', m); changed = true; }
    if (pano) pano.destroy();
    f.close();
    if (fullUrl) URL.revokeObjectURL(fullUrl);
    if (changed && onChange) onChange();
  };
  if ($('#mkGyro')) $('#mkGyro').onclick = async () => { const on = pano && await pano.gyro(); $('#mkGyro').setAttribute('aria-pressed', !!on); $('#mkGyro').classList.toggle('on', !!on); if (!on && pano && !pano.gyroOn) { /* desligado ou negado */ } };
  $('#mkClose').onclick = () => close(false);
  if ($('#mkShare')) $('#mkShare').onclick = () => shareFile(m.blob, `trivect-${m.id}.jpg`, 'image/jpeg');
  $('#mkMove').onclick = async () => {
    await close(false);
    const pos = await pickOnMap('Novo local do ponto', m);
    if (pos) { m.lat = pos.lat; m.lon = pos.lon; m.placed = 'manual'; await db.put('markers', m); onChange && onChange(); }
  };
  $('#mkDel').onclick = async () => {
    const ok = await ask('Excluir este ponto/foto?', [{ label: 'Excluir', value: true, cls: 'danger' }, { label: 'Cancelar', value: false }]);
    if (ok) { await db.del('markers', m.id); thumbUrls.delete(m.id); await close(true); }
  };
}

// Folha para criar um ponto (durante a gravação ou num local do mapa)
function markerSheet() {
  return new Promise((res) => {
    const kinds = Object.entries(P.KINDS).filter(([id]) => id !== 'foto' && id !== 'foto360');
    const m = $('#modal');
    m.innerHTML = `<div class="sheet"><div class="sheet-msg"><b>Marcar ponto aqui</b></div>
      <div class="kind-grid">${kinds.map(([id, k], i) => `<button data-k="${id}" class="${i === 0 ? 'sel' : ''}">${k.icon}<small>${h(k.label)}</small></button>`).join('')}</div>
      <textarea id="mkNoteNew" class="text-in" placeholder="Anotação (opcional)"></textarea>
      <label class="btn ghost wide">📷 Tirar ou escolher foto<input id="mkFile" type="file" accept="image/*" multiple hidden></label>
      <p class="hint" id="mkFiles"></p>
      <div class="sheet-btns"><button id="mkSave" class="primary">Salvar ponto</button><button id="mkCancel">Cancelar</button></div></div>`;
    m.hidden = false;
    let kind = kinds[0][0];
    $$('.kind-grid button', m).forEach((b) => (b.onclick = () => { kind = b.dataset.k; $$('.kind-grid button', m).forEach((x) => x.classList.toggle('sel', x === b)); }));
    $('#mkFile').onchange = (e) => { $('#mkFiles').textContent = `${e.target.files.length} foto(s) selecionada(s)`; };
    const done = (v) => { m.hidden = true; const files = v ? [...$('#mkFile').files] : null; const note = v ? $('#mkNoteNew').value : ''; m.innerHTML = ''; res(v ? { kind, note, files } : null); };
    $('#mkSave').onclick = () => done(true);
    $('#mkCancel').onclick = () => done(false);
  });
}

// ======================================================================
// GRAVAR
// ======================================================================
let selType = typeById(S.lastType).id;
let liveMap = null, liveLine = null, liveDot = null, routeLine = null, follow = true, lastSegDrawn = null;
let nav = null, navInfo = null, navIsTrackback = false, navDoneSaid = false;

function recMode() {
  const st = rec.state;
  $('#rec-idle').hidden = st !== 'idle';
  $('#rec-acq').hidden = st !== 'acquiring';
  $('#rec-live').hidden = !(st === 'recording' || st === 'paused');
  $('#tabbar').classList.toggle('recording', st === 'recording' || st === 'paused');
}
function renderIdleIfNeeded() { if (rec.state === 'idle') renderIdle(); }

// ---------- Tela inicial: previsão + atividades ----------
let preType = null; // atividade aberta antes de iniciar (null = tela inicial)
let wxGen = 0;
async function renderIdle() {
  if (preType) return renderPre();
  const card = (t) => `<button class="act-card" data-type="${t.id}"><span class="ti">${typeSvg(t.id)}</span><span>${h(t.label)}</span></button>`;
  const hr = new Date().getHours();
  const greet = hr < 5 ? 'Boa noite' : hr < 12 ? 'Bom dia' : hr < 18 ? 'Boa tarde' : 'Boa noite';
  const today = new Date().toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'short' }).replace(/\./g, '');
  $('#rec-idle').innerHTML = `
    <div class="hello"><span class="hello-av">${typeSvg('vela_oceano')}</span><span class="hello-tx"><b>${greet}!</b><small>Para onde vamos hoje?</small></span><span class="hello-date">${today}</span></div>
    <h3>Em terra</h3>
    <button class="wx-card" id="wxLand"><div class="wx-loading">🌤 Carregando a previsão…</div></button>
    <div class="act-grid">${TYPES.filter((x) => x.cat === 'foot').map(card).join('')}</div>
    <h3>Na água</h3>
    <button class="wx-card sea" id="wxSea"><div class="wx-loading">🌊 Carregando vento, ondas e maré…</div></button>
    <div class="act-grid water">${TYPES.filter((x) => x.cat === 'water').map(card).join('')}</div>
    <button id="btnSosIdle" class="danger wide">🆘 SOS</button>
    ${isStandalone() ? '' : '<p class="hint warn">Instale o Trivect na Tela de Início (Compartilhar → Adicionar à Tela de Início). Usando só no Safari, o iPhone pode apagar os dados salvos.</p>'}`;
  $$('.act-card', $('#rec-idle')).forEach((b) => (b.onclick = () => { selType = b.dataset.type; S.lastType = selType; saveSettings(); preType = selType; renderPre(); }));
  $('#btnSosIdle').onclick = openSos;
  $('#wxLand').onclick = () => showLandWeather();
  $('#wxSea').onclick = () => showSeaWeather();
  fillWxCards();
}

// Local da previsão: o escolhido pelo usuário ou o do GPS
async function wxPlace() {
  if (S.wxPlace) return { ...S.wxPlace, chosen: true };
  const p = await herePos();
  if (!p) return null;
  const name = await W.placeName(p.lat, p.lon).catch(() => null);
  return { lat: p.lat, lon: p.lon, name: name || 'Sua localização', chosen: false };
}
const staleNote = (j) => (j && j.__stale ? ` · <span class="warn">sem internet, previsão de ${G.fmtTime(j.__stale)}</span>` : '');
async function fillWxCards() {
  const gen = ++wxGen;
  const place = await wxPlace();
  const land = $('#wxLand'), sea = $('#wxSea');
  if (!land || gen !== wxGen) return;
  if (!place) { land.innerHTML = sea.innerHTML = '<div class="wx-loading">📍 Permita a localização (ou toque para escolher um local) para ver a previsão.</div>'; return; }
  const where = `${place.chosen ? '📌' : '📍'} ${h(place.name)}`;
  W.landForecast(place.lat, place.lon).then((j) => {
    if (gen !== wxGen || !$('#wxLand')) return;
    const c = j.current, d = j.daily, [ic, tx] = W.wmo(c.weather_code);
    const sunset = d.sunset && d.sunset[0] ? d.sunset[0].slice(11, 16) : '';
    land.innerHTML = `<div class="wx-top"><span class="wx-where">${where}</span><span class="wx-more">›</span></div>
      <div class="wx-main"><span class="wx-ic">${ic}</span><span class="wx-temp">${Math.round(c.temperature_2m)}°</span>
        <span class="wx-desc">${tx}<small>sensação ${Math.round(c.apparent_temperature)}° · máx ${Math.round(d.temperature_2m_max[0])}° mín ${Math.round(d.temperature_2m_min[0])}°</small></span></div>
      <div class="wx-row"><span>💧 ${d.precipitation_probability_max[0] ?? 0}%</span><span>💨 ${Math.round(c.wind_speed_10m)} km/h</span><span>☀️ UV ${Math.round(d.uv_index_max[0] ?? 0)}</span><span>🌇 ${sunset}</span></div>
      <div class="wx-src">Open-Meteo${staleNote(j)}</div>`;
  }).catch(() => { if ($('#wxLand')) land.innerHTML = '<div class="wx-loading">Sem internet para a previsão. Toque para tentar de novo.</div>'; });
  W.seaForecast(place.lat, place.lon).then(({ w, m }) => {
    if (gen !== wxGen || !$('#wxSea')) return;
    const c = w.current;
    const mi = m ? W.nowIndex(m.hourly.time, m.utc_offset_seconds) : 0;
    const tides = m ? W.tideEvents(m.hourly.time, m.hourly.sea_level_height_msl).filter((e) => e.time >= m.hourly.time[mi]) : [];
    const next = tides[0];
    const wave = m && m.current ? m.current.wave_height : null;
    const sst = m && m.current ? m.current.sea_surface_temperature : null;
    sea.innerHTML = `<div class="wx-top"><span class="wx-where">${where}</span><span class="wx-more">›</span></div>
      <div class="wx-main"><span class="wx-ic">${arrow(c.wind_direction_10m + 180, 34)}</span><span class="wx-temp">${Math.round(c.wind_speed_10m)}<small> nós</small></span>
        <span class="wx-desc">Vento de ${N.dirName(c.wind_direction_10m)}<small>rajadas de ${Math.round(c.wind_gusts_10m)} nós</small></span></div>
      <div class="wx-row"><span>🌊 ${wave != null ? G.num(wave, 1) + ' m' : '—'}</span><span>${next ? `${next.kind === 'alta' ? '⬆' : '⬇'} maré ${next.kind} ${next.time.slice(11, 16)}` : 'maré —'}</span><span>🌡 água ${sst != null ? Math.round(sst) + '°' : '—'}</span></div>
      <div class="wx-src">Open-Meteo${staleNote(w)}${m ? '' : ' · ondas e maré só perto do mar'}</div>`;
  }).catch(() => { if ($('#wxSea')) sea.innerHTML = '<div class="wx-loading">Sem internet para vento e ondas. Toque para tentar de novo.</div>'; });
}

// Trocar o local da previsão: buscar pelo nome, marcar no mapa ou voltar ao GPS
function choosePlace() {
  return new Promise((res) => {
    const m = $('#modal');
    m.innerHTML = `<div class="sheet"><div class="sheet-msg"><b>Ver a previsão de outro local</b></div>
      <input id="plQ" class="text-in" placeholder="Nome da praia, cidade, trilha…" autocomplete="off">
      <div id="plRes" class="pl-res"></div>
      <div class="sheet-btns"><button id="plMap">🗺 Escolher no mapa</button><button id="plGps">📍 Usar meu GPS</button><button id="plCancel">Cancelar</button></div></div>`;
    m.hidden = false;
    const done = (v) => { m.hidden = true; m.innerHTML = ''; res(v); };
    let timer = null;
    $('#plQ').oninput = (e) => {
      clearTimeout(timer);
      const q = e.target.value.trim();
      if (q.length < 3) { $('#plRes').innerHTML = ''; return; }
      timer = setTimeout(async () => {
        try {
          const r = await W.geocode(q);
          $('#plRes').innerHTML = r.length ? r.map((x, i) => `<button data-i="${i}" class="pl-item"><b>${h(x.name)}</b><small>${h(x.sub)}</small></button>`).join('') : '<p class="hint">Nada encontrado. Tente outro nome ou escolha no mapa.</p>';
          $$('.pl-item', m).forEach((b) => (b.onclick = () => done({ ...r[+b.dataset.i], name: `${r[+b.dataset.i].name}${r[+b.dataset.i].sub ? ', ' + r[+b.dataset.i].sub.split(',')[0] : ''}` })));
        } catch (err) { $('#plRes').innerHTML = '<p class="hint warn">Sem internet para buscar.</p>'; }
      }, 350);
    };
    $('#plGps').onclick = () => done('gps');
    $('#plCancel').onclick = () => done(null);
    $('#plMap').onclick = async () => {
      m.hidden = true;
      const p = await pickOnMap('Ver a previsão deste ponto', S.wxPlace || S.lastPos);
      if (!p) return done(null);
      const name = await W.placeName(p.lat, p.lon).catch(() => null);
      done({ lat: p.lat, lon: p.lon, name: name || `${p.lat.toFixed(3)}, ${p.lon.toFixed(3)}` });
    };
    setTimeout(() => $('#plQ') && $('#plQ').focus(), 50);
  });
}
async function changePlace(after) {
  const r = await choosePlace();
  if (!r) return;
  S.wxPlace = r === 'gps' ? null : { name: r.name, lat: r.lat, lon: r.lon };
  saveSettings();
  if (rec.state === 'idle' && !preType) fillWxCards();
  if (after) after();
}

async function showLandWeather() {
  const place = await wxPlace();
  if (!place) return changePlace(showLandWeather);
  const f = openFull(`<div class="full-head"><b>🌤 Previsão do tempo</b><small>${place.chosen ? '📌' : '📍'} ${h(place.name)}</small></div>
    <div class="scroll-pad" id="lwBody"><p class="hint">Carregando…</p></div>
    <div class="full-foot"><button id="lwPlace" class="ghost">📍 Trocar local</button><button id="lwClose" class="primary">Fechar</button></div>`);
  $('#lwClose').onclick = f.close;
  $('#lwPlace').onclick = () => { f.close(); changePlace(showLandWeather); };
  try {
    const j = await W.landForecast(place.lat, place.lon);
    const c = j.current, d = j.daily, H2 = j.hourly, i0 = W.nowIndex(H2.time, j.utc_offset_seconds);
    const [ic, tx] = W.wmo(c.weather_code);
    const days = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
    $('#lwBody').innerHTML = `
      <div class="wx-big"><span>${ic}</span><b>${Math.round(c.temperature_2m)}°</b><div>${tx}<small>sensação ${Math.round(c.apparent_temperature)}° · umidade ${c.relative_humidity_2m}% · vento ${Math.round(c.wind_speed_10m)} km/h ${N.dirName(c.wind_direction_10m)}, rajadas ${Math.round(c.wind_gusts_10m)}</small></div></div>
      <h3>Próximas horas</h3>
      <div class="hours">${H2.time.slice(i0, i0 + 24).map((t, k) => { const i = i0 + k, [hi] = W.wmo(H2.weather_code[i]);
        return `<div class="hr"><small>${k ? t.slice(11, 13) + 'h' : 'agora'}</small><span>${hi}</span><b>${Math.round(H2.temperature_2m[i])}°</b><small class="rain">${H2.precipitation_probability[i] ?? 0}%</small></div>`; }).join('')}</div>
      <h3>Próximos dias</h3>
      ${d.time.map((t, i) => { const [di, dt] = W.wmo(d.weather_code[i]); const dd = new Date(t + 'T12:00');
        return `<div class="day"><span class="dn">${i === 0 ? 'hoje' : days[dd.getDay()]}</span><span class="di" title="${dt}">${di}</span><span class="dr">💧 ${d.precipitation_probability_max[i] ?? 0}%</span><span class="dt"><small>${Math.round(d.temperature_2m_min[i])}°</small> ${Math.round(d.temperature_2m_max[i])}°</span></div>`; }).join('')}
      <p class="hint">☀️ Nascer ${d.sunrise[0].slice(11, 16)} · pôr do sol ${d.sunset[0].slice(11, 16)} · UV máximo ${Math.round(d.uv_index_max[0] ?? 0)}</p>
      <p class="hint">Fonte: Open-Meteo${staleNote(j)}</p>`;
  } catch (e) { $('#lwBody').innerHTML = '<p class="hint warn">Não foi possível carregar a previsão. Verifique a internet.</p>'; }
}

async function showSeaWeather() {
  const place = await wxPlace();
  if (!place) return changePlace(showSeaWeather);
  const f = openFull(`<div class="full-head"><b>🌊 Vento, ondas e maré</b><small>${place.chosen ? '📌' : '📍'} ${h(place.name)}</small></div>
    <div class="scroll-pad" id="swBody"><p class="hint">Carregando…</p></div>
    <div class="full-foot"><button id="swPlace" class="ghost">📍 Trocar local</button><button id="swClose" class="primary">Fechar</button></div>`);
  $('#swClose').onclick = f.close;
  $('#swPlace').onclick = () => { f.close(); changePlace(showSeaWeather); };
  try {
    const { w, m } = await W.seaForecast(place.lat, place.lon);
    const c = w.current, Hw = w.hourly, i0 = W.nowIndex(Hw.time, w.utc_offset_seconds);
    const Hm = m && m.hourly, j0 = m ? W.nowIndex(Hm.time, m.utc_offset_seconds) : 0;
    const tides = m ? W.tideEvents(Hm.time, Hm.sea_level_height_msl).filter((e) => e.time >= Hm.time[j0]).slice(0, 6) : [];
    const hasTide = m && Hm.sea_level_height_msl.some((x) => x != null);
    const mAt = (t) => (m ? Hm.time.indexOf(t) : -1);
    $('#swBody').innerHTML = `
      <div class="wx-big"><span>${arrow(c.wind_direction_10m + 180, 44)}</span><b>${Math.round(c.wind_speed_10m)}<small> nós</small></b><div>Vento de ${N.dirName(c.wind_direction_10m)} (${Math.round(c.wind_direction_10m)}°)<small>rajadas de ${Math.round(c.wind_gusts_10m)} nós${m && m.current ? ` · ondas ${G.num(m.current.wave_height, 1)} m a cada ${Math.round(m.current.wave_period)} s · água ${Math.round(m.current.sea_surface_temperature)}°` : ''}</small></div></div>
      ${hasTide ? `<h3>Maré (estimativa)</h3><canvas id="tideChart" class="chart tide-chart"></canvas>
        <p class="hint legend"><i class="lg now"></i> agora <i class="lg sun"></i> nascer e pôr do sol <i class="lg night"></i> noite</p>
        <div class="tides">${tides.map((e) => `<div class="tide ${e.kind}"><b>${e.kind === 'alta' ? '⬆ Alta' : '⬇ Baixa'}</b><span>${e.time.slice(8, 10)}/${e.time.slice(5, 7)} ${e.time.slice(11, 16)}</span><small>${G.num(e.h, 2)} m</small></div>`).join('')}</div>
        <p class="hint">Estimativa de modelo global, de hora em hora: não serve para navegação nem para passar em canais e barras rasas. Confira a tábua de marés oficial da Marinha (DHN) para o seu porto.</p>` : ''}
      <h3>Próximas horas</h3>
      <table class="splits fc"><thead><tr><th>Hora</th><th>Vento</th><th>Rajada</th><th>Ondas</th><th>Chuva</th></tr></thead><tbody>${Hw.time.slice(i0, i0 + 36).map((t, k) => { const i = i0 + k, q = mAt(t);
        return `<tr class="${Hw.wind_gusts_10m[i] >= 25 ? 'strong' : ''}"><td>${k ? t.slice(11, 16) : 'agora'}</td><td>${arrow(Hw.wind_direction_10m[i] + 180)} ${Math.round(Hw.wind_speed_10m[i])} <small>${N.dirName(Hw.wind_direction_10m[i])}</small></td><td>${Math.round(Hw.wind_gusts_10m[i])}</td>
          <td>${q >= 0 && Hm.wave_height[q] != null ? `${G.num(Hm.wave_height[q], 1)} m <small>${Math.round(Hm.wave_period[q] || 0)} s</small>` : '—'}</td><td>${Hw.precipitation_probability[i] ?? 0}%</td></tr>`; }).join('')}</tbody></table>
      <p class="hint">A seta mostra para onde o vento sopra; a sigla, de onde ele vem. Linhas em destaque: rajadas de 25 nós ou mais. Pôr do sol hoje às ${w.daily.sunset[0].slice(11, 16)}. Confira sempre os avisos da Marinha antes de sair. Fonte: Open-Meteo${staleNote(w)}.</p>`;
    if (hasTide) {
      const cv = $('#tideChart');
      const draw = () => drawTideChart(cv, Hm, m.utc_offset_seconds, w.daily);
      draw();
      // Mantém a linha "agora" andando enquanto a tela estiver aberta.
      const tm = setInterval(() => { if (!document.body.contains(cv)) clearInterval(tm); else draw(); }, 60000);
    }
  } catch (e) { $('#swBody').innerHTML = '<p class="hint warn">Não foi possível carregar a previsão. Verifique a internet.</p>'; }
}

// ---------- Tela da atividade (antes de iniciar) ----------
let preWatch = null;
function stopPreWatch() { if (preWatch != null && navigator.geolocation) navigator.geolocation.clearWatch(preWatch); preWatch = null; }
async function renderPre() {
  const t = typeById(preType);
  let routes = [], last = null;
  try {
    routes = (await db.all('routes')).sort((a, b) => b.createdAt - a.createdAt);
    last = (await db.listSummaries()).find((a) => a.type === t.id);
  } catch (e) { /* ignora */ }
  if (S.followRouteId && !routes.find((r) => r.id === S.followRouteId)) { S.followRouteId = null; saveSettings(); }
  const tips = t.cat === 'water'
    ? `<p class="hint">🌊 iPhone numa capa estanque presa ao corpo ou ao barco. Durante a gravação: ${SAIL.includes(t.id) ? 'rumo, vento e ângulo ao vento' : PADDLE.includes(t.id) ? 'remadas por minuto e ritmo por 500 m' : 'rumo e velocidade'}, <b>🛟 Homem ao mar</b> e <b>🆘 SOS</b>.</p>`
    : '<p class="hint">Durante a gravação deixe o Trivect aberto: com a tela bloqueada o iPhone pausa o GPS. Use o <b>🌙 Modo bolso</b>.</p>';
  $('#rec-idle').innerHTML = `
    <button id="preBack" class="link-back">‹ Atividades</button>
    <div class="pre-head"><span class="pre-ic">${typeSvg(t.id)}</span><h2>${h(t.label)}</h2></div>
    <button class="wx-card ${t.cat === 'water' ? 'sea' : ''}" id="preWx"><div class="wx-loading">Carregando previsão…</div></button>
    <div class="pre-gps" id="preGps">📡 Procurando GPS…</div>
    <label class="row route-row"><span>🧭 Seguir rota<small>Avisa por voz se você sair dela</small></span>
      <select id="idleRoute"><option value="">Nenhuma</option>${routes.map((r) => `<option value="${r.id}" ${r.id === S.followRouteId ? 'selected' : ''}>${h(r.name)}</option>`).join('')}</select></label>
    ${last ? `<p class="hint">Última vez: ${G.fmtDate(last.start)} · ${distText(last.type, last.stats?.dist || 0).join(' ')}${last.stats?.moving ? ' em ' + G.fmtDur(last.stats.moving) : ''}</p>` : ''}
    <button id="btnStart" class="start-btn">▶<span>Iniciar</span></button>
    ${tips}
    <p class="hint" id="sunLine"></p>
    <button id="btnSosPre" class="danger wide">🆘 SOS</button>`;
  $('#preBack').onclick = () => { stopPreWatch(); preType = null; renderIdle(); };
  $('#idleRoute').onchange = (e) => { S.followRouteId = e.target.value || null; saveSettings(); };
  $('#btnStart').onclick = () => { stopPreWatch(); startAcquire(); };
  $('#btnSosPre').onclick = openSos;
  $('#preWx').onclick = () => (t.cat === 'water' ? showSeaWeather() : showLandWeather());
  showSunLine();
  // aquece o GPS e mostra a precisão antes de começar
  if (navigator.geolocation && preWatch == null) {
    preWatch = navigator.geolocation.watchPosition((p) => {
      const el = $('#preGps'); if (!el) { stopPreWatch(); return; }
      const a = Math.round(p.coords.accuracy);
      S.lastPos = { lat: +p.coords.latitude.toFixed(4), lon: +p.coords.longitude.toFixed(4) };
      el.className = 'pre-gps ' + (a <= 15 ? 'ok' : a <= 30 ? 'mid' : 'bad');
      el.textContent = a <= 15 ? `📡 GPS pronto · ±${a} m` : a <= 30 ? `📡 GPS razoável · ±${a} m` : `📡 GPS fraco · ±${a} m (vá para céu aberto)`;
    }, () => { const el = $('#preGps'); if (el) el.textContent = '📡 Sem acesso ao GPS (veja Ajustes do iPhone → Localização)'; }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
  }
  // previsão resumida
  const place = await wxPlace();
  const box = $('#preWx');
  if (!box || !place) { if (box) box.innerHTML = '<div class="wx-loading">Toque para escolher um local de previsão.</div>'; return; }
  try {
    if (t.cat === 'water') {
      const { w, m } = await W.seaForecast(place.lat, place.lon);
      const c = w.current, mi = m ? W.nowIndex(m.hourly.time, m.utc_offset_seconds) : 0;
      const next = m ? W.tideEvents(m.hourly.time, m.hourly.sea_level_height_msl).find((e) => e.time >= m.hourly.time[mi]) : null;
      if (!$('#preWx')) return;
      box.innerHTML = `<div class="wx-top"><span class="wx-where">${place.chosen ? '📌' : '📍'} ${h(place.name)}</span><span class="wx-more">›</span></div>
        <div class="wx-row big"><span>${arrow(c.wind_direction_10m + 180, 22)} ${Math.round(c.wind_speed_10m)} nós ${N.dirName(c.wind_direction_10m)}</span><span>rajada ${Math.round(c.wind_gusts_10m)}</span>
        <span>🌊 ${m && m.current ? G.num(m.current.wave_height, 1) + ' m' : '—'}</span>${next ? `<span>${next.kind === 'alta' ? '⬆' : '⬇'} ${next.time.slice(11, 16)}</span>` : ''}</div>`;
    } else {
      const j = await W.landForecast(place.lat, place.lon);
      const c = j.current, [ic, tx] = W.wmo(c.weather_code);
      if (!$('#preWx')) return;
      box.innerHTML = `<div class="wx-top"><span class="wx-where">${place.chosen ? '📌' : '📍'} ${h(place.name)}</span><span class="wx-more">›</span></div>
        <div class="wx-row big"><span>${ic} ${Math.round(c.temperature_2m)}° ${tx}</span><span>💧 ${j.daily.precipitation_probability_max[0] ?? 0}%</span><span>💨 ${Math.round(c.wind_speed_10m)} km/h</span></div>`;
    }
  } catch (e) { if ($('#preWx')) box.innerHTML = '<div class="wx-loading">Sem internet para a previsão.</div>'; }
}

const PADDLE = ['caiaque', 'canoa', 'remo'];
const SAIL = ['vela', 'vela_oceano'];
function showSunLine() {
  const el = $('#sunLine'), p = S.lastPos;
  if (!el || !p) return;
  const st = N.sunTimes(new Date(), p.lat, p.lon);
  if (!st) return;
  const now = Date.now();
  el.textContent = now < st.sunset
    ? `☀️ Pôr do sol hoje às ${G.fmtTime(st.sunset)} (daqui a ${fmtLeft(st.sunset - now)}).`
    : `🌙 O sol já se pôs (${G.fmtTime(st.sunset)}). Nascer amanhã por volta das ${G.fmtTime(st.sunrise + 86400e3)}.`;
}
function fmtLeft(ms) {
  const m = Math.round(ms / 60e3), hh = Math.floor(m / 60), mm = m % 60;
  return hh ? `${hh} h ${String(mm).padStart(2, '0')} min` : `${mm} min`;
}
function herePos() {
  return new Promise((res) => {
    if (rec.lastFix) return res(rec.lastFix);
    if (!navigator.geolocation) return res(S.lastPos);
    navigator.geolocation.getCurrentPosition((p) => res({ lat: p.coords.latitude, lon: p.coords.longitude }), () => res(S.lastPos), { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 });
  });
}
const arrow = (deg, size = 18) => `<span class="warrow" style="font-size:${size}px;transform:rotate(${Math.round(deg)}deg)">↑</span>`;
function startAcquire() {
  voice.unlock();
  if (typeById(selType).cat === 'foot' || PADDLE.includes(selType)) cadence.start(); // pede o acelerômetro neste toque
  rec.acquire(selType);
  $('#rec-acq').innerHTML = `
    <div class="acq">
      <div class="spinner"></div>
      <p>Procurando sinal de GPS…</p>
      <p class="acc-big" id="acqAcc">—</p>
      <p class="hint">A gravação começa sozinha quando a precisão chegar a ${rec.cfg.maxAcc} m ou menos.</p>
      <button id="btnGoNow" class="primary">Começar agora</button>
      <button id="btnCancelAcq" class="ghost">Cancelar</button>
    </div>`;
  $('#btnGoNow').onclick = beginRecording;
  $('#btnCancelAcq').onclick = () => { rec.cancelAcquire(); renderIdle(); };
  recMode();
}

async function beginRecording() {
  if (rec.state !== 'acquiring') return;
  rec.begin();
  liveDet = new D.LiveDetector(rec.type);
  liveWind = null; sunWarned = {}; lastSunCheck = 0;
  if (SAIL.includes(rec.type) && rec.lastFix) N.currentWind(rec.lastFix.lat, rec.lastFix.lon).then((w) => { liveWind = w; updateLive(); }).catch(() => {});
  if (S.voice) voice.say(`${typeById(rec.type).label} iniciada`);
  await setupNav();
  setupLive();
}

async function setupNav() {
  nav = null; navInfo = null; navIsTrackback = false; navDoneSaid = false;
  if (!S.followRouteId) return;
  const r = await db.get('routes', S.followRouteId);
  if (r) nav = new RT.Navigator(r, { offM: typeById(rec.type).cat === 'water' ? 100 : 40 });
}

function drawRouteOnLive() {
  if (!liveMap) return;
  if (routeLine) { routeLine.remove(); routeLine = null; }
  if (!nav) return;
  routeLine = L.polyline(nav.route.points.map(ll), { color: navIsTrackback ? '#a66bff' : '#1e90ff', weight: 5, opacity: 0.7, dashArray: '8 8' }).addTo(liveMap);
  routeLine.bringToBack();
}

function setupLive() {
  const t = typeById(rec.type);
  $('#rec-live').innerHTML = `
    <div id="liveStatus" class="status"></div>
    <div class="bigtime" id="lvTime">0:00</div>
    <div class="stats3">
      <div><b id="lvDist">0,00</b><small id="lvDistU">km</small></div>
      <div><b id="lvSpd">--</b><small id="lvSpdU"></small></div>
      <div><b id="lvGain">0</b><small>m de subida</small></div>
    </div>
    <div class="stats3 small">
      <div><b id="lvAvg">--</b><small id="lvAvgU">média</small></div>
      <div><b id="lvAlt">--</b><small id="lvAltU">${t.cat === 'water' ? (PADDLE.includes(rec.type) ? 'remadas/min' : 'rumo') : 'altitude (m)'}</small></div>
      <div><b id="lvAcc">--</b><small id="lvAccU">${SAIL.includes(rec.type) ? 'vento' : 'precisão (m)'}</small></div>
    </div>
    <div class="controls" id="lvControls"></div>
    <div id="mobPanel" class="mob" hidden></div>
    <div id="navBar" class="navbar" hidden></div>
    <div class="map-wrap"><div id="liveMap" class="map"></div>
      <button id="btnFollow" class="map-btn" hidden>◎ Centralizar</button></div>
    <div class="controls sub three">
      <button id="btnPocket" class="ghost">🌙 Modo bolso</button>
      <button id="btnMark" class="ghost">📍 Marcar ponto</button>
      <button id="btnBackHome" class="ghost">↩ Voltar ao início</button>
    </div>
    <div class="controls sub">
      ${t.cat === 'water' ? '<button id="btnMob" class="danger">🛟 Homem ao mar</button>' : ''}
      <button id="btnSos" class="danger ${t.cat === 'water' ? '' : 'span2'}">🆘 SOS</button>
    </div>
    <p class="hint center" id="lvType">${t.icon} ${h(t.label)}</p>`;
  if (liveMap) { liveMap.remove(); liveMap = null; }
  liveMap = makeMap($('#liveMap'), { nautical: t.cat === 'water' });
  liveLine = L.polyline([], { color: '#ff6b35', weight: 5 }).addTo(liveMap);
  liveDot = null; routeLine = null; follow = true; lastSegDrawn = null;
  const segs = segmentsOf(rec.points);
  if (segs.length) { liveLine.setLatLngs(segs); lastSegDrawn = rec.points.at(-1).s; }
  const lf = rec.lastFix || rec.points.at(-1);
  liveMap.setView(lf ? [lf.lat, lf.lon] : [-15.8, -47.9], lf ? 16 : 4);
  liveMap.on('dragstart', () => { follow = false; $('#btnFollow').hidden = false; });
  $('#btnFollow').onclick = () => {
    follow = true; $('#btnFollow').hidden = true;
    const f = rec.lastFix; if (f) liveMap.setView([f.lat, f.lon], Math.max(liveMap.getZoom(), 15));
  };
  $('#btnMark').onclick = addLiveMarker;
  $('#btnPocket').onclick = openPocket;
  $('#btnBackHome').onclick = startTrackback;
  if ($('#btnMob')) $('#btnMob').onclick = markMob;
  $('#btnSos').onclick = openSos;
  if (rec.mob) showMob();
  drawRouteOnLive();
  renderControls();
  updateLive();
  recMode();
  setTimeout(() => liveMap && liveMap.invalidateSize(), 60);
}

async function addLiveMarker() {
  const f = rec.lastFix;
  if (!f) { toast('Aguardando o GPS…'); return; }
  const pos = { lat: f.lat, lon: f.lon }, t0 = Date.now();
  const r = await markerSheet();
  if (!r) return;
  const actId = 'a' + rec.start; // mesmo id que a atividade terá ao salvar
  const files = r.files || [];
  for (const file of files) {
    try {
      const prep = await P.prepare(file);
      const m = { id: db.uid('m'), actId, kind: prep.is360 ? 'foto360' : 'foto', lat: prep.lat ?? pos.lat, lon: prep.lon ?? pos.lon,
        placed: prep.lat != null ? 'exif' : 'gps', t: t0, note: r.note, blob: prep.blob, thumb: prep.thumb, w: prep.w, h: prep.h, is360: prep.is360 };
      await db.put('markers', m);
      if (liveMap) L.marker([m.lat, m.lon], { icon: markerIcon(m) }).addTo(liveMap);
    } catch (e) { toast('Não consegui abrir a foto.'); }
  }
  if (!files.length) {
    const m = { id: db.uid('m'), actId, kind: r.kind, lat: pos.lat, lon: pos.lon, placed: 'gps', t: t0, note: r.note };
    await db.put('markers', m);
    if (liveMap) L.marker([m.lat, m.lon], { icon: markerIcon(m) }).addTo(liveMap);
  }
  toast('Ponto salvo.');
}

function startTrackback() {
  if (rec.points.length < 2) { toast('Ainda não há trilha para voltar.'); return; }
  const route = RT.makeRoute('Volta ao início', rec.points.slice().reverse(), 'trackback');
  nav = new RT.Navigator(route, { offM: typeById(rec.type).cat === 'water' ? 100 : 40 });
  navIsTrackback = true; navDoneSaid = false;
  drawRouteOnLive();
  if (S.voice) voice.say(`Voltando ao início. Faltam ${distSpoken(route.dist)}.`);
  toast('Mostrando o caminho de volta pelo mesmo trajeto (linha roxa).');
}
function distSpoken(m) {
  if (typeById(rec.type).dist === 'mn') return `${G.num(m / 1852, 1)} milhas náuticas`;
  return m < 1000 ? `${Math.round(m / 10) * 10} metros` : `${G.num(m / 1000, 1)} quilômetros`;
}

function renderControls() {
  const c = $('#lvControls');
  if (!c) return;
  // Pausar/Retomar e Encerrar sempre grandes e visíveis
  if (rec.state === 'recording') {
    c.innerHTML = `<button id="btnPause" class="ctl-btn pause">⏸<span>Pausar</span></button>
                   <button id="btnFinish" class="ctl-btn stop">■<span>Encerrar</span></button>`;
    $('#btnPause').onclick = () => { rec.pause(); if (S.voice) voice.say('Pausado'); };
  } else if (rec.state === 'paused') {
    c.innerHTML = `<button id="btnResume" class="ctl-btn go">▶<span>Retomar</span></button>
                   <button id="btnFinish" class="ctl-btn stop">■<span>Encerrar</span></button>`;
    $('#btnResume').onclick = () => { voice.unlock(); rec.resume(); if (S.voice) voice.say('Retomando'); };
  }
  if ($('#btnFinish')) $('#btnFinish').onclick = async () => {
    const was = rec.state;
    if (was === 'recording') rec.pause();
    const r = await finishRecording();
    if (r == null && was === 'recording' && rec.state === 'paused') { rec.resume(); } // desistiu de encerrar: continua gravando
  };
}

function statusText() {
  const parts = [];
  if (rec.state === 'paused') parts.push('<span class="pill warn">Pausado</span>');
  else if (rec.autoPaused) parts.push('<span class="pill warn">Pausa automática</span>');
  else parts.push('<span class="pill ok">Gravando</span>');
  if (rec.weak) parts.push('<span class="pill warn">Sinal de GPS fraco</span>');
  parts.push(rec.wl ? '<span class="pill">Tela acesa ✓</span>' : '<span class="pill warn">A tela pode apagar</span>');
  if (rec.gaps.length) parts.push(`<span class="pill warn">${rec.gaps.length} falha(s) de sinal</span>`);
  return parts.join(' ');
}

function updateLive() {
  if (!$('#lvTime')) return;
  const type = rec.type;
  const secs = rec.activeMs / 1000;
  $('#lvTime').textContent = G.fmtDur(secs);
  const [d, du] = distText(type, rec.dist);
  $('#lvDist').textContent = d; $('#lvDistU').textContent = du;
  const [sp, su] = speedText(type, rec.autoPaused || rec.state === 'paused' ? 0 : rec.curSpeed);
  $('#lvSpd').textContent = sp; $('#lvSpdU').textContent = typeById(type).speed === 'pace' ? 'ritmo /km' : su;
  const [av, au] = speedText(type, secs > 0 ? rec.dist / secs : 0);
  $('#lvAvg').textContent = av; $('#lvAvgU').textContent = 'média ' + au;
  $('#lvGain').textContent = Math.round(rec.gain);
  const f = rec.lastFix;
  const tt = typeById(type);
  if (tt.cat === 'water') {
    const cog = liveCog();
    if (PADDLE.includes(type)) {
      const spm = cadence.spm;
      $('#lvAlt').textContent = spm ? spm : '--';
      $('#lvAvg').textContent = rec.curSpeed > 0.3 ? G.fmtDur(500 / rec.curSpeed) : '--:--'; $('#lvAvgU').textContent = 'ritmo /500 m';
    } else $('#lvAlt').textContent = cog != null ? `${Math.round(cog)}° ${N.dirName(cog)}` : '--';
    if (SAIL.includes(type)) {
      const w = liveWind;
      $('#lvAcc').textContent = w ? `${Math.round(w.spd)} ${N.dirName(w.dir)}` : '--';
      $('#lvAccU').textContent = w && cog != null ? `vento · ${Math.round(Math.abs(N.angDiff(w.dir, cog)))}° ${N.angDiff(w.dir, cog) > 0 ? 'boreste' : 'bombordo'}` : 'vento (nós)';
    } else $('#lvAcc').textContent = f ? Math.round(f.acc) : '--';
  } else {
    $('#lvAlt').textContent = f && f.alt != null ? Math.round(f.alt) : '--';
    $('#lvAcc').textContent = f ? Math.round(f.acc) : '--';
  }
  $('#liveStatus').innerHTML = statusText();
  const ct = $('#lvType');
  if (ct) { const t = typeById(currentType()); ct.textContent = `${t.icon} ${t.label}${rec.typeChanges.length ? ' (trecho atual)' : ''}`; }
  const nb = $('#navBar');
  if (nav && navInfo) {
    nb.hidden = false;
    nb.className = 'navbar' + (navInfo.off ? ' off' : '');
    const [rd, ru] = distText(type, navInfo.remaining);
    nb.innerHTML = navInfo.off
      ? `⚠ Fora da rota: ${Math.round(navInfo.offDist)} m · faltam ${rd} ${ru}`
      : `${navIsTrackback ? '↩ Volta ao início' : '🧭 ' + h(nav.route.name)} · faltam <b>${rd} ${ru}</b>`;
  } else if (nav) { nb.hidden = false; nb.className = 'navbar'; nb.textContent = `🧭 ${nav.route.name}: aguardando posição…`; }
  else nb.hidden = true;
  if (rec.mob) updateMob();
  updatePocket();
}

async function finishRecording() {
  const r = await ask('Encerrar a atividade?', [
    { label: 'Salvar', value: 'save', cls: 'primary' },
    { label: 'Descartar', value: 'discard', cls: 'danger' },
    { label: 'Voltar', value: null },
  ]);
  if (r === 'save') {
    const act = rec.finish();
    if (act.points.length < 2) { toast('Atividade curta demais. Nada foi salvo.'); afterRecording(); return; }
    await saveNewActivity(act);
    afterRecording();
    cadence.stop();
    const finalId = typeById(act.type).cat === 'water' ? await reviewWater(act) : await reviewActivity(act);
    openDetail(finalId || act.id);
  } else if (r === 'discard') {
    const ok = await ask('Descartar esta gravação? Não dá para desfazer.', [
      { label: 'Descartar', value: true, cls: 'danger' }, { label: 'Cancelar', value: false }]);
    if (!ok) return null;
    cadence.stop();
    if (ok) {
      const actId = 'a' + rec.start;
      rec.discard();
      try { for (const m of await db.markersOf(actId)) await db.del('markers', m.id); } catch (e) { /* ignora */ }
      afterRecording();
    }
  }
  return r;
}
async function saveNewActivity(act) {
  act.name = act.name || defaultName(act.type, act.start);
  try {
    const gear = (await db.all('gear')).find((g) => !g.retired && (g.defaultFor || []).includes(act.type));
    if (gear && !act.gearId) act.gearId = gear.id;
  } catch (e) { /* ignora */ }
  summarize(act);
  await db.saveActivity(act);
}
function afterRecording() {
  preType = null;
  if (liveMap) { liveMap.remove(); liveMap = null; }
  nav = null; navInfo = null;
  $('#rec-live').innerHTML = '';
  renderIdle(); recMode();
}

// Eventos do gravador
let lastPosSave = 0;
rec.addEventListener('fix', (e) => {
  const f = e.detail;
  S.lastPos = { lat: +f.lat.toFixed(4), lon: +f.lon.toFixed(4) };
  if (Date.now() - lastPosSave > 120000) { lastPosSave = Date.now(); saveSettings(); }
  if (rec.state === 'acquiring') {
    const el = $('#acqAcc');
    if (el) el.textContent = `± ${Math.round(f.acc)} m`;
    if (f.acc <= rec.cfg.maxAcc) beginRecording();
    return;
  }
  if (liveMap) {
    if (!liveDot) liveDot = L.circleMarker([f.lat, f.lon], { radius: 8, color: '#fff', weight: 3, fillColor: '#1e90ff', fillOpacity: 1 }).addTo(liveMap);
    else liveDot.setLatLng([f.lat, f.lon]);
    if (follow) liveMap.panTo([f.lat, f.lon], { animate: false });
  }
  if (nav && rec.state === 'recording' && f.acc <= rec.cfg.maxAcc * 1.5) {
    navInfo = nav.update(f);
    if (navInfo.changed === 'off') { voice.beep(2); if (S.voice) voice.say('Atenção: você saiu da rota.'); toast('Você saiu da rota.'); }
    else if (navInfo.changed === 'back' && S.voice) voice.say('De volta à rota.');
    if (navInfo.done && !navDoneSaid) { navDoneSaid = true; if (S.voice) voice.say(navIsTrackback ? 'Você voltou ao ponto de início.' : 'Você chegou ao fim da rota.'); }
  }
});
rec.addEventListener('point', (e) => {
  const p = e.detail;
  if (S.detect && liveDet && !questionOpen && p.t - lastDetT > 15000) { lastDetT = p.t; runLiveDetection(); }
  if (!liveLine) return;
  const lls = liveLine.getLatLngs();
  const isMulti = lls.length && Array.isArray(lls[0]);
  if (p.s !== lastSegDrawn || !lls.length) {
    const segs = isMulti ? lls : (lls.length ? [lls] : []);
    segs.push([L.latLng(p.lat, p.lon)]);
    liveLine.setLatLngs(segs);
    lastSegDrawn = p.s;
  } else {
    liveLine.addLatLng([p.lat, p.lon], isMulti ? lls[lls.length - 1] : undefined);
  }
});
rec.addEventListener('update', updateLive);
rec.addEventListener('tick', () => { updateLive(); checkSunset(); });
rec.addEventListener('status', () => { recMode(); renderControls(); updateLive(); });
rec.addEventListener('split', (e) => {
  if (!S.voice) return;
  const { n, dur, total } = e.detail;
  const t = typeById(rec.type);
  let extra = '';
  if (nav && navInfo && !navInfo.off) extra = ` Faltam ${distSpoken(navInfo.remaining)}.`;
  if (t.dist === 'mn') {
    const [avg] = speedText(rec.type, rec.dist / Math.max(1, total));
    voice.say(`${n} ${n === 1 ? 'milha náutica' : 'milhas náuticas'}. Tempo ${voice.durWords(total)}. Velocidade média ${avg} nós.${extra}`);
  } else if (t.speed === 'pace') {
    voice.say(`${n} ${n === 1 ? 'quilômetro' : 'quilômetros'}. Tempo ${voice.durWords(total)}. Último quilômetro em ${voice.durWords(dur)}.${extra}`);
  } else {
    voice.say(`${n} ${n === 1 ? 'quilômetro' : 'quilômetros'}. Tempo ${voice.durWords(total)}. Velocidade média ${speedText(rec.type, rec.dist / Math.max(1, total))[0]} quilômetros por hora.${extra}`);
  }
});
rec.addEventListener('autopause', (e) => { if (S.voice) voice.say(e.detail ? 'Pausa automática' : 'Retomando'); });
rec.addEventListener('gap', (e) => toast(`O GPS ficou ${Math.round(e.detail.dur)} s sem sinal. Mantenha o Trivect aberto (Modo bolso).`));
rec.addEventListener('error', (e) => {
  const err = e.detail || {};
  if (err.code === 1) {
    ask(`<b>O Trivect não tem permissão para usar a localização.</b><br><br>
      No iPhone: <b>Ajustes → Privacidade e Segurança → Serviços de Localização → Sites do Safari</b>, escolha <b>Ao Usar o App</b> e ative <b>Localização Exata</b>.<br><br>
      Se já estiver assim e o erro continuar com o app instalado na Tela de Início, remova o ícone, abra o endereço no Safari, permita a localização e adicione o app de novo.`,
    [{ label: 'Entendi', value: true, cls: 'primary' }]);
    if (rec.state === 'acquiring') rec.cancelAcquire();
  } else if (err.code === 3) {
    if (rec.state === 'acquiring') { const el = $('#acqAcc'); if (el) el.textContent = 'sem resposta do GPS…'; }
  } else if (err.code === 0) {
    toast('Este aparelho não oferece GPS ao navegador.');
  }
});


// ---------- Identificação ao vivo + pergunta por voz (itens 57, 58) ----------
function currentType() { return rec.typeChanges.length ? rec.typeChanges.at(-1).type : rec.type; }
// Na água: remada, vela ou motor, pelos últimos 3 minutos
let waterAsked = {};
async function runWaterDetection() {
  const now = rec.points.at(-1).t;
  let k = rec.points.length - 1;
  while (k > 0 && now - rec.points[k - 1].t < 180e3) k--;
  if (now - rec.points[k].t < 150e3) return;
  const r = N.analyzeWater(rec.points.slice(k));
  if (!r) return;
  const cur = currentType();
  const target = r.kind === 'motor' ? (cur === 'jetski' ? null : 'motor') : r.kind === 'remada' ? (PADDLE.includes(cur) ? null : 'caiaque') : (SAIL.includes(cur) ? null : 'vela');
  if (!target || target === cur || (waterAsked[target] && now - waterAsked[target] < 15 * 60e3)) return;
  waterAsked[target] = now;
  const label = typeById(target).label;
  questionOpen = true;
  const ans = await AV.askQuestion({ html: `Parece <b>${h(label.toLowerCase())}</b> (${h(r.why)}). Registrar este trecho assim?`, text: `Parece ${label}. Registrar este trecho assim?`,
    speak: `Parece ${label.toLowerCase()}. Registrar este trecho assim? Responda sim ou não.`, options: [{ label: 'Sim', value: 'yes' }, { label: 'Não', value: 'no' }] },
  { voiceOn: S.voiceQ && S.voice, hosts: [$('#rec-live'), $('#pocket')] });
  questionOpen = false;
  if (ans === 'yes') { rec.typeChanges.push({ t: rec.points[k].t, type: target }); rec.persist(); if (S.voice) voice.say(`Certo. Registrando como ${label.toLowerCase()}.`); updateLive(); }
}

async function runLiveDetection() {
  if (typeById(rec.type).cat === 'water') return runWaterDetection();
  liveDet.type = currentType();
  const r = liveDet.update(rec.points);
  if (!r) return;
  const label = typeById(r.kind).label.toLowerCase();
  let text, speak;
  if (r.kind === 'intervalado') {
    text = `Parece um <b>treino intervalado</b>: ${r.reps} tiros de cerca de ${Math.round(r.meanRep)} s. Registrar como treino intervalado?`;
    speak = `Parece um treino intervalado, com ${r.reps} tiros de cerca de ${Math.round(r.meanRep)} segundos. Registrar como treino intervalado? Responda sim ou não.`;
  } else if (r.kind === 'corrida') {
    text = `Parece que você começou a <b>correr</b> (${speedText('corrida', r.avg).join(' ')}${r.cad ? `, ${Math.round(r.cad)} passos/min` : ''}). Registrar este trecho como corrida?`;
    speak = 'Parece que você começou a correr. Registrar este trecho como corrida? Responda sim ou não.';
  } else {
    text = `Parece que você passou a <b>${h(label)}</b>. Registrar este trecho como ${h(label)}?`;
    speak = `Parece que você passou a caminhar. Registrar este trecho como ${label}? Responda sim ou não.`;
  }
  questionOpen = true;
  const ans = await AV.askQuestion({ html: text, text: text.replace(/<[^>]+>/g, ''), speak,
    options: [{ label: 'Sim', value: 'yes' }, { label: 'Não', value: 'no' }] },
  { voiceOn: S.voiceQ && S.voice, hosts: [$('#rec-live'), $('#pocket')] });
  questionOpen = false;
  const now = rec.points.length ? rec.points.at(-1).t : Date.now();
  if (ans === 'yes') {
    rec.typeChanges.push({ t: r.since, type: r.kind });
    liveDet.accept(r.kind);
    rec.persist();
    if (S.voice) voice.say(`Certo. Registrando como ${label}.`);
    toast(`Trecho registrado como ${label}. No final você confere a divisão.`, null, 5000);
    updateLive();
  } else if (ans === 'no') {
    liveDet.decline(r.kind, now);
    if (S.voice) voice.say('Ok, mantendo.');
  } else liveDet.decline(r.kind, now); // sem resposta: pergunta de novo só daqui a 10 min (e na revisão final)
}


// ======================================================================
// SEGURANÇA: homem ao mar, SOS e pôr do sol
// ======================================================================
let liveWind = null, sunWarned = {}, lastSunCheck = 0, mobMarker = null;
function liveCog() {
  const pts = rec.points;
  if (pts.length < 2) return rec.lastFix && rec.lastFix.hdg != null && rec.lastFix.hdg >= 0 ? rec.lastFix.hdg : null;
  const b = pts.at(-1);
  let k = pts.length - 2;
  while (k > 0 && b.t - pts[k].t < 8000) k--;
  return G.dist(pts[k], b) > 4 ? N.bearing(pts[k], b) : null;
}

async function markMob() {
  const f = rec.lastFix;
  if (!f) { toast('Aguardando o GPS…'); return; }
  rec.mob = { lat: f.lat, lon: f.lon, t: Date.now() };
  rec.persist();
  voice.beep(3);
  voice.say('Homem ao mar marcado. Não tire os olhos da pessoa. Aponte para ela.');
  try { await db.put('markers', { id: db.uid('m'), actId: 'a' + rec.start, kind: 'mob', lat: f.lat, lon: f.lon, placed: 'gps', t: Date.now(), note: 'Homem ao mar' }); } catch (e) { /* ignora */ }
  showMob();
}
function showMob() {
  const p = $('#mobPanel');
  if (!p) return;
  p.hidden = false;
  p.innerHTML = `<div class="mob-head">🛟 HOMEM AO MAR <small>marcado às ${G.fmtTime(rec.mob.t)}</small></div>
    <div class="mob-body"><div id="mobArrow" class="mob-arrow">↑</div><div><b id="mobDist">--</b><small id="mobBrg"></small></div></div>
    <div class="mob-btns"><a class="btn danger" href="tel:185">📞 185 Marinha</a><a class="btn danger" href="tel:193">📞 193</a><button id="mobEnd" class="ghost">Encerrar alerta</button></div>`;
  $('#mobEnd').onclick = async () => {
    const ok = await ask('Encerrar o alerta de homem ao mar? O ponto continua salvo no mapa da atividade.', [{ label: 'Encerrar', value: true, cls: 'danger' }, { label: 'Manter', value: false }]);
    if (ok) { rec.mob = null; rec.persist(); p.hidden = true; if (mobMarker) { mobMarker.remove(); mobMarker = null; } }
  };
  if (liveMap) {
    if (mobMarker) mobMarker.remove();
    mobMarker = L.marker([rec.mob.lat, rec.mob.lon], { icon: L.divIcon({ html: '<div class="mk mk-emoji mob-mk">🛟</div>', className: 'mk-wrap', iconSize: [40, 40], iconAnchor: [20, 20] }) }).addTo(liveMap);
  }
  updateMob();
}
function updateMob() {
  const f = rec.lastFix, m = rec.mob;
  if (!f || !m || !$('#mobDist')) return;
  const d = G.dist(f, m), brg = N.bearing(f, m), cog = liveCog();
  $('#mobDist').textContent = d < 1000 ? `${Math.round(d)} m` : `${G.num(d / 1852, 2)} mn`;
  $('#mobBrg').textContent = `rumo ${Math.round(brg)}° ${N.dirName(brg)}${cog != null ? ' · seta relativa à proa' : ' · seta relativa ao norte'}`;
  $('#mobArrow').style.transform = `rotate(${Math.round(cog != null ? brg - cog : brg)}deg)`;
}

async function openSos() {
  let f = rec.lastFix;
  if (!f) { toast('Obtendo sua posição…', null, 10000); f = await herePos(); $('#toast').hidden = true; }
  const t = typeById(rec.state === 'idle' ? selType : currentType());
  const where = f ? `https://maps.apple.com/?ll=${f.lat.toFixed(6)},${f.lon.toFixed(6)}&q=SOS` : '(sem posição de GPS)';
  const coords = f ? `${f.lat.toFixed(5)}, ${f.lon.toFixed(5)}` : '';
  const msg = `🆘 SOS – preciso de ajuda. ${t.label}. Minha localização às ${G.fmtTime(Date.now())}: ${where}${coords ? ` (${coords}${f.acc ? `, ±${Math.round(f.acc)} m` : ''})` : ''}`;
  const water = t.cat === 'water';
  const m = $('#modal');
  m.innerHTML = `<div class="sheet"><div class="sheet-msg"><b>🆘 SOS</b><br><small>O Trivect não envia nada sozinho: escolha para quem mandar a mensagem.</small></div>
    <textarea id="sosText" class="text-in" rows="4">${h(msg)}</textarea>
    <div class="sheet-btns">
      <a class="btn primary" id="sosWa">Enviar pelo WhatsApp</a>
      <a class="btn" id="sosSms">Enviar por SMS</a>
      <button id="sosShare">Outro app…</button>
    </div>
    <p class="hint">Ligar agora:</p>
    <div class="sos-calls">
      ${water ? '<a class="btn danger" href="tel:185">185<small>Marinha · emergências no mar e em rios</small></a>' : ''}
      <a class="btn danger" href="tel:193">193<small>Bombeiros</small></a>
      <a class="btn danger" href="tel:192">192<small>SAMU</small></a>
      <a class="btn danger" href="tel:190">190<small>Polícia</small></a>
    </div>
    ${water ? '<p class="hint">Se o 185 não completar na sua região, ligue 193.</p>' : ''}
    <div class="sheet-btns"><button id="sosClose">Fechar</button></div></div>`;
  m.hidden = false;
  const txt = () => $('#sosText').value;
  const upd = () => { $('#sosWa').href = `https://wa.me/?text=${encodeURIComponent(txt())}`; $('#sosSms').href = `sms:&body=${encodeURIComponent(txt())}`; };
  upd(); $('#sosText').oninput = upd;
  $('#sosShare').onclick = () => { if (navigator.share) navigator.share({ text: txt() }).catch(() => {}); else toast('Copie o texto e envie pelo app que preferir.'); };
  $('#sosClose').onclick = () => { m.hidden = true; m.innerHTML = ''; };
}

// Avisos de pôr do sol (a cada minuto)
function checkSunset() {
  const now = Date.now();
  if (now - lastSunCheck < 60000 || rec.state !== 'recording') return;
  lastSunCheck = now;
  const f = rec.lastFix;
  if (!f) return;
  const st = N.sunTimes(new Date(now), f.lat, f.lon);
  if (!st || now > st.sunset + 3600e3) return;
  const left = st.sunset - now;
  const say = (key, text) => { if (sunWarned[key]) return; sunWarned[key] = true; voice.beep(1); if (S.voice) voice.say(text); toast(text, null, 8000); };
  // com rota: compara a hora prevista de chegada com o pôr do sol
  if (nav && navInfo && !navInfo.done && rec.activeMs > 300e3 && rec.dist > 200) {
    const v = rec.dist / (rec.activeMs / 1000);
    const eta = now + (navInfo.remaining / v) * 1000;
    if (eta > st.sunset - 10 * 60e3) say('eta', `No ritmo atual você termina por volta das ${G.fmtTime(eta)}, e o pôr do sol é às ${G.fmtTime(st.sunset)}. Considere voltar.`);
  }
  if (left > 0 && left <= 45 * 60e3) say('45', `O sol se põe às ${G.fmtTime(st.sunset)}, daqui a ${Math.round(left / 60e3)} minutos.`);
  if (left > 0 && left <= 15 * 60e3) say('15', `Faltam ${Math.round(left / 60e3)} minutos para o pôr do sol.`);
}

// ---------- Modo bolso ----------
function openPocket() { $('#pocket').hidden = false; rec.lock(); updatePocket(); }
function updatePocket() {
  if ($('#pocket').hidden) return;
  const [d, du] = distText(rec.type, rec.dist);
  $('#pkTime').textContent = G.fmtDur(rec.activeMs / 1000);
  $('#pkDist').textContent = `${d} ${du}`;
  let st = rec.state === 'paused' ? 'pausado' : rec.autoPaused ? 'pausa automática' : rec.weak ? 'sinal fraco' : '';
  if (nav && navInfo) st += (st ? ' · ' : '') + (navInfo.off ? 'FORA DA ROTA' : `faltam ${distText(rec.type, navInfo.remaining).join(' ')}`);
  if (rec.mob && rec.lastFix) st = `🛟 HOMEM AO MAR · ${Math.round(G.dist(rec.lastFix, rec.mob))} m · rumo ${Math.round(N.bearing(rec.lastFix, rec.mob))}°` + (st ? ' · ' + st : '');
  $('#pkState').textContent = st;
}
(function setupPocketHold() {
  const btn = $('#pkExit');
  let timer = null;
  const start = (e) => {
    e.preventDefault();
    btn.classList.add('holding');
    timer = setTimeout(() => { btn.classList.remove('holding'); $('#pocket').hidden = true; }, 1200);
  };
  const cancel = () => { clearTimeout(timer); btn.classList.remove('holding'); };
  btn.addEventListener('pointerdown', start);
  btn.addEventListener('pointerup', cancel);
  btn.addEventListener('pointerleave', cancel);
  btn.addEventListener('pointercancel', cancel);
  $('#pocket').addEventListener('touchmove', (e) => e.preventDefault(), { passive: false });
})();


// ======================================================================
// REVISÃO NO FINAL (itens 59, 60, 61): partes, tipo certo e voltas do intervalado
// ======================================================================
const PART_COLORS = { caminhada: '#4fc3a1', trilha: '#8bc34a', corrida: '#ff6b35', intervalado: '#e5484d' };

function partsFromChanges(act) {
  const pts = act.points;
  const marks = [{ i: 0, type: act.type }];
  for (const c of act.typeChanges) {
    let i = pts.findIndex((p) => p.t >= c.t);
    if (i < 0) continue;
    if (i <= marks.at(-1).i) marks.at(-1).type = c.type; else marks.push({ i, type: c.type });
  }
  const parts = [];
  marks.forEach((m, k) => {
    const i1 = k + 1 < marks.length ? marks[k + 1].i - 1 : pts.length - 1;
    if (parts.length && parts.at(-1).type === m.type) { parts.at(-1).i1 = i1; return; }
    parts.push({ type: m.type, i0: m.i, i1 });
  });
  for (const p of parts) {
    let d = 0;
    for (let i = p.i0 + 1; i <= p.i1; i++) if (pts[i].s === pts[i - 1].s) d += G.dist(pts[i - 1], pts[i]);
    p.dist = d; p.dur = (pts[p.i1].t - pts[p.i0].t) / 1000;
  }
  return parts.filter((p) => p.i1 > p.i0);
}

async function reviewActivity(act, manual = false) {
  const t = typeById(act.type);
  if (t.cat !== 'foot' || act.points.length < 30 || act.points[0].t == null) {
    if (manual) toast('A análise automática é para atividades a pé. A dos barcos vem na Fase 4.', null, 4000);
    return null;
  }
  const an = D.analyzeFoot(act.points, act.type);
  if (an.intervals && !act.laps) { act.laps = an.intervals.laps; await db.saveActivity(act); }
  // a análise completa no final é mais precisa; as confirmações ao vivo valem quando ela não acha divisão
  let parts = an.parts;
  const changes = act.typeChanges && act.typeChanges.length;
  if (changes && parts.length <= 1) parts = partsFromChanges(act);
  const live = !!changes;
  if (!parts.length || (parts.length === 1 && parts[0].type === act.type)) {
    if (manual) toast('A atividade parece toda do mesmo tipo. Nada a mudar.');
    return null;
  }
  const cat = 'foot';
  const st = G.computeStats(act.points);
  const dom = Object.entries(parts.reduce((m, p) => ((m[p.type] = (m[p.type] || 0) + p.dur), m), {})).sort((a, b) => b[1] - a[1])[0][0];
  return new Promise((res) => {
    const rows = () => parts.map((p, k) => {
      const v = p.dur > 0 ? p.dist / p.dur : 0;
      const iv = p.type === 'intervalado' ? D.findIntervals(act.points.slice(p.i0, p.i1 + 1), D.speeds(act.points.slice(p.i0, p.i1 + 1))) : null;
      return `<div class="part"><span class="dot" style="background:${PART_COLORS[p.type] || '#888'}"></span>
        <div class="part-main"><select data-k="${k}">${['caminhada', 'trilha', 'corrida', 'intervalado'].map((x) => `<option value="${x}" ${x === p.type ? 'selected' : ''}>${typeById(x).icon} ${typeById(x).label}</option>`).join('')}</select>
        <small>km ${G.num(st.cum[p.i0] / 1000, 1)} → ${G.num(st.cum[p.i1] / 1000, 1)} · ${G.fmtDur(p.dur)} · ${speedText(p.type, v).join(' ')}${iv ? ` · ${iv.reps} tiros de ~${Math.round(iv.meanRep)} s` : ''}</small></div></div>`;
    }).join('');
    const f = openFull(`
      <div class="full-head"><b>Revisão da atividade</b><small>${live ? 'Você confirmou mudanças durante a gravação, e o Trivect refinou os trechos pela velocidade e pela cadência.' : 'Pela velocidade e pela cadência, o Trivect encontrou trechos diferentes.'} Confira e ajuste o tipo de cada parte.</small></div>
      <div id="rvMap" class="full-map short"></div>
      <canvas id="rvChart" class="chart" style="margin:8px 14px;width:auto"></canvas>
      <div class="scroll-pad" id="rvParts">${rows()}</div>
      <div class="full-foot wrap">
        <button id="rvSplit" class="primary">${parts.length > 1 ? `✂ Dividir em ${parts.length} atividades` : `Salvar como ${typeById(parts[0].type).label.toLowerCase()}`}</button>
        <button id="rvAll" class="ghost">Tudo como ${h(typeById(dom).label.toLowerCase())}</button>
        <button id="rvKeep" class="ghost">Manter como gravei</button>
      </div>`);
    const m = makeMap($('#rvMap'));
    const lines = L.featureGroup().addTo(m);
    const draw = () => {
      lines.clearLayers();
      parts.forEach((p) => L.polyline(act.points.slice(p.i0, p.i1 + 1).map(ll), { color: PART_COLORS[p.type] || '#888', weight: 6 }).addTo(lines));
      const xs = st.cum.map((x) => x / 1000);
      const ys = D.speeds(act.points).map((v) => v * 3.6);
      drawChart($('#rvChart'), xs, ys, '#9d89ff', 'km/h', 'km');
    };
    draw();
    setTimeout(() => { m.invalidateSize(); m.fitBounds(lines.getBounds(), { padding: [20, 20] }); }, 50);
    $$('#rvParts select').forEach((sel) => (sel.onchange = () => {
      parts[+sel.dataset.k].type = sel.value;
      // junta partes vizinhas que ficaram do mesmo tipo
      for (let k = parts.length - 1; k > 0; k--) if (parts[k].type === parts[k - 1].type) { parts[k - 1].i1 = parts[k].i1; parts[k - 1].dist += parts[k].dist; parts[k - 1].dur += parts[k].dur; parts.splice(k, 1); }
      $('#rvParts').innerHTML = rows();
      $('#rvSplit').textContent = parts.length > 1 ? `✂ Dividir em ${parts.length} atividades` : `Salvar como ${typeById(parts[0].type).label.toLowerCase()}`;
      $$('#rvParts select').forEach((x) => (x.onchange = sel.onchange));
      draw();
    }));
    const close = (v) => { m.remove(); f.close(); res(v); };
    $('#rvKeep').onclick = () => close(null);
    $('#rvAll').onclick = async () => { act.type = dom; act.typeChanges = []; summarize(act); await db.saveActivity(act); toast(`Atividade salva como ${typeById(dom).label.toLowerCase()}.`); close(act.id); };
    $('#rvSplit').onclick = async () => {
      if (parts.length === 1) { act.type = parts[0].type; summarize(act); await db.saveActivity(act); close(act.id); return; }
      const id = await splitActivity(act, parts);
      toast(`Atividade dividida em ${parts.length} partes. Cada uma conta nos recordes do seu tipo.`, null, 5000);
      close(id);
    };
  });
}

// Na água: sugere o tipo certo (remada, vela ou motor) e aplica o que foi confirmado ao vivo
async function reviewWater(act, manual = false) {
  const changes = (act.typeChanges || []).filter((c) => c.type !== act.type);
  if (changes.length && !manual) {
    const parts = partsFromChanges(act);
    if (parts.length > 1) {
      const r = await ask(`Durante a gravação você confirmou ${parts.length} trechos: ${parts.map((p) => typeById(p.type).label.toLowerCase()).join(', ')}. Dividir em ${parts.length} atividades?`,
        [{ label: 'Dividir', value: 'split', cls: 'primary' }, { label: 'Manter como uma só', value: null }]);
      if (r === 'split') return splitActivity(act, parts);
      return null;
    }
  }
  const w = N.analyzeWater(act.points);
  if (!w) { if (manual) toast('Atividade curta demais para identificar.'); return null; }
  const cur = act.type;
  const fits = w.kind === 'motor' ? ['motor', 'jetski'].includes(cur) : w.kind === 'remada' ? PADDLE.includes(cur) : SAIL.includes(cur);
  if (fits) { if (manual) toast(`Confere: parece mesmo ${typeById(cur).label.toLowerCase()} (${w.why}).`, null, 5000); return null; }
  const target = w.kind === 'motor' ? 'motor' : w.kind === 'remada' ? 'caiaque' : 'vela';
  const r = await ask(`Pelos dados, isto parece <b>${h(typeById(target).label.toLowerCase())}</b>: ${h(w.why)}. Você gravou como ${h(typeById(cur).label.toLowerCase())}.`, [
    ...(w.kind === 'remada' ? PADDLE : w.kind === 'vela' ? SAIL : ['motor', 'jetski']).map((t2, i) => ({ label: `Mudar para ${typeById(t2).label.toLowerCase()}`, value: t2, cls: i === 0 ? 'primary' : '' })),
    { label: 'Manter como gravei', value: null }]);
  if (!r) return null;
  act.type = r; summarize(act); await db.saveActivity(act);
  return act.id;
}

async function splitActivity(act, parts) {
  const markers = await db.markersOf(act.id);
  const ids = [];
  for (let k = 0; k < parts.length; k++) {
    const pt = parts[k];
    const pts = act.points.slice(pt.i0, pt.i1 + 1).map((p) => ({ ...p }));
    const a2 = { id: k === 0 ? act.id : `${act.id}-${k + 1}`, type: pt.type, name: `${typeById(pt.type).label} (parte ${k + 1} de ${parts.length})`,
      start: pts[0].t, end: pts.at(-1).t, points: pts, gaps: (act.gaps || []).filter((g) => g.t >= pts[0].t && g.t <= pts.at(-1).t),
      source: act.source, createdAt: Date.now(), gearId: act.gearId || null, splitFrom: act.id, part: k + 1, parts: parts.length };
    await saveNewActivity(a2);
    ids.push(a2.id);
  }
  for (const m of markers) {
    const k = parts.findIndex((pt) => m.t >= act.points[pt.i0].t && m.t <= act.points[pt.i1].t + 1000);
    if (k > 0) { m.actId = ids[k]; await db.put('markers', m); }
  }
  await refreshHr(ids);
  return ids[0];
}

// Guarda o resumo de FC nas atividades (para recordes e carga de treino)
async function refreshHr(ids) {
  for (const id of ids) {
    const a = await db.getActivity(id);
    if (!a) continue;
    const { stats } = await H.hrForActivity(a, S);
    const hr = stats ? { avg: stats.avg, max: stats.max, load: stats.load, approx: !!stats.approx } : null;
    if (JSON.stringify(hr) !== JSON.stringify(a.hr || null)) { a.hr = hr; await db.saveActivity(a); }
  }
}


// ======================================================================
// BIOMETRIA OPCIONAL (arquivo do Strava associado pela data e horário)
// ======================================================================
async function applyBio(act, bio, fileName) {
  const rows = bio.samples.filter((x) => x.hr).map((x) => ({ type: 'hr', t: x.t, t2: null, v: x.hr, src: 'Strava', id: `hr|${x.t}||${x.hr}|Strava` }));
  for (let i = 0; i < rows.length; i += 2000) await db.putMany('health', rows.slice(i, i + 2000));
  // cadência entra nos pontos da atividade (ajuda a identificar caminhada/corrida)
  const cads = bio.samples.filter((x) => x.cad);
  if (cads.length) {
    let j = 0;
    for (const p of act.points) {
      while (j < cads.length - 1 && cads[j + 1].t <= p.t) j++;
      const c = cads[j];
      if (c && Math.abs(c.t - p.t) <= 5000 && !p.cad) p.cad = Math.round(c.cad < 120 && typeById(act.type).cat === 'foot' ? c.cad * 2 : c.cad);
    }
  }
  act.bio = { src: 'Strava', file: fileName, nHr: rows.length, nCad: cads.length, at: Date.now() };
  await db.saveActivity(act);
  await refreshHr([act.id]);
}

async function importBioInto(file, act) {
  let bio;
  try { bio = await parseBioFile(file); } catch (e) { toast(`${file.name}: ${e.message}`, null, 5000); return; }
  if (!bio.nHr && !bio.nCad) { toast('Este arquivo não tem frequência cardíaca. A atividade foi gravada na Mi Band? Veja “Como baixar do Strava”.', null, 6000); return; }
  const m = bestMatch([act], bio.t0, bio.t1);
  if (!m) {
    const ok = await ask(`O arquivo é de ${G.fmtDate(bio.t0)} às ${G.fmtTime(bio.t0)}, mas esta atividade é de ${G.fmtDate(act.start)} às ${G.fmtTime(act.start)}. Os horários não coincidem.`,
      [{ label: 'Procurar a atividade certa ou importar completa', value: 'find', cls: 'primary' }, { label: 'Cancelar', value: null }]);
    if (ok === 'find') { await importGPX([file]); }
    return;
  }
  await applyBio(act, bio, file.name);
  toast(`Biometria associada: ${bio.nHr} leituras de FC.`, null, 5000);
  if (currentTab === 'detail' && detailAct && detailAct.id === act.id) { detailAct = await db.getActivity(act.id); chartMode = 'hr'; renderDetail(); }
}

// Pelo botão de importar da lista: acha sozinho a atividade do mesmo horário
async function importBioAuto(file, bio) {
  const list = await db.listSummaries();
  const m = bestMatch(list, bio.t0, bio.t1);
  if (!m) { toast(`Nenhuma atividade do Trivect em ${G.fmtDate(bio.t0)} entre ${G.fmtTime(bio.t0)} e ${G.fmtTime(bio.t1)}.`, null, 6000); return false; }
  const act = await db.getActivity(m.a.id);
  await applyBio(act, bio, file.name);
  toast(`Biometria associada a “${act.name}” (${bio.nHr} leituras de FC).`, () => openDetail(act.id), 6000);
  return true;
}

function stravaHelp() {
  const f = openFull(`<div class="full-head"><b>Biometria da Mi Band pelo Strava</b><small>Opcional: só para as atividades em que você quiser FC detalhada.</small></div>
    <div class="scroll-pad help"><ol>
      <li><b>Uma vez só:</b> no Mi Fitness, vá em <b>Perfil → Apps conectados → Strava</b> e autorize.</li>
      <li>Na atividade, inicie a gravação no <b>Trivect</b> e também um <b>treino na Mi Band</b> (ex.: Caminhada ao ar livre). No fim, encerre os dois.</li>
      <li>Espere o Mi Fitness sincronizar e a atividade aparecer no Strava.</li>
      <li>No <b>Safari</b>, abra <b>strava.com</b> (a exportação só existe no site, não no app), entre na atividade, toque em <b>⋯</b> e escolha <b>Exportar GPX</b>. Se o treino da pulseira não tiver GPS, use <b>Exportar original</b> (arquivo .fit).</li>
      <li>Salve em <b>Arquivos</b>. No Trivect, abra a atividade e toque em <b>❤️ Biometria do Strava</b>, ou importe pela aba <b>Atividades → Importar</b>: o Trivect encontra a atividade certa pelo horário.</li>
    </ol>
    <p class="hint">O Trivect continua usando o próprio GPS para a rota; do arquivo do Strava ele aproveita só a frequência cardíaca e a cadência.</p></div>
    <div class="full-foot"><button id="shClose" class="primary">Entendi</button></div>`);
  $('#shClose').onclick = f.close;
}

// ======================================================================
// ATIVIDADES
// ======================================================================
function startOfWeek(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.getTime(); }
function periodSums(list) {
  const now = new Date();
  const from = { week: startOfWeek(now), month: new Date(now.getFullYear(), now.getMonth(), 1).getTime(), year: new Date(now.getFullYear(), 0, 1).getTime() };
  const out = {};
  for (const [k, f] of Object.entries(from)) {
    const r = { foot: 0, water: 0, n: 0, time: 0 };
    for (const a of list) if (a.start >= f) {
      r.n++; r.time += a.stats?.moving || 0;
      if (typeById(a.type).cat === 'water') r.water += a.stats?.dist || 0; else r.foot += a.stats?.dist || 0;
    }
    out[k] = r;
  }
  return out;
}

async function renderList() {
  const el = $('#view-list');
  let list = [];
  try { list = await db.listSummaries(); } catch (e) { el.innerHTML = '<p class="hint warn">Não consegui abrir o banco de dados local.</p>'; return; }
  const sums = periodSums(list);
  const card = (label, r) => `<div class="sum"><small>${label}</small><b>${G.num(r.foot / 1000, 1)} km</b>
      <small>${r.water ? G.num(r.water / 1852, 1) + ' mn na água · ' : ''}${r.n} ativ. · ${G.fmtDur(r.time)}</small></div>`;
  let html = `<div class="sums">${card('Semana', sums.week)}${card('Mês', sums.month)}${card('Ano', sums.year)}</div>
    <div class="row-btns"><label class="btn ghost">⬆ Importar GPX, TCX ou FIT (Strava)<input id="gpxIn" type="file" multiple hidden></label><label class="btn ghost">📷 Importar fotos (Giro 360 e outras)<input id="photoIn" type="file" accept="image/*" multiple hidden></label></div>`;
  if (!list.length) html += '<p class="empty">Nenhuma atividade ainda. Grave a primeira na aba Gravar ou importe um GPX.</p>';
  let lastMonth = '';
  for (const a of list) {
    const m = new Date(a.start).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    if (m !== lastMonth) { html += `<h3 class="month">${h(m)}</h3>`; lastMonth = m; }
    const t = typeById(a.type);
    const [d, du] = distText(a.type, a.stats?.dist || 0);
    html += `<button class="item act-item ${t.cat === 'water' ? 'water-act' : ''}" data-id="${h(a.id)}">
      ${routeThumb(a.track, t, typeById(a.type).cat)}
      <span class="item-main"><b>${h(a.name)}</b><small>${G.fmtDate(a.start)} · ${G.fmtTime(a.start)}${a.source === 'gpx' ? ' · importada' : a.source === 'strava' ? ' · do Strava' : ''}</small></span>
      <span class="item-stats"><b>${d} ${du}</b><small class="dur"><span class="dur-ic">${typeSvg(t.id)}</span>${a.stats?.moving ? G.fmtDur(a.stats.moving) : '—'}</small></span></button>`;
  }
  if (list.some((a) => a.track && a.track.length > 1)) html += `<p class="hint thumb-attr">Miniaturas: ${S.baseLayer === 'sat' ? '© Esri' : S.baseLayer === 'topo' ? '© OpenStreetMap · OpenTopoMap' : '© OpenStreetMap'}</p>`;
  el.innerHTML = html;
  $$('.item', el).forEach((b) => (b.onclick = () => openDetail(b.dataset.id)));
  $('#gpxIn').onchange = (e) => importGPX([...e.target.files]);
  $('#photoIn').onchange = (e) => { const f = [...e.target.files]; e.target.value = ''; if (f.length) importPhotosAuto(f); };
}

function guessType(g) {
  const s = (g || '').toLowerCase();
  return TYPES.find((t) => t.id === s) || (/run|corr/.test(s) ? typeById('corrida') : /hik|trilh/.test(s) ? typeById('trilha')
    : /sail|vela/.test(s) ? typeById('vela') : /kayak|caiaq|paddl|canoe|sup/.test(s) ? typeById('caiaque') : /row|remo/.test(s) ? typeById('remo')
    : /motor|boat|power/.test(s) ? typeById('motor') : typeById('caminhada'));
}

// Atividade completa a partir de um arquivo do Strava (quando não existe no Trivect)
async function createFromFile(file, bio) {
  const pts = toTrackPoints(bio.samples);
  const type = guessType(bio.sport).id;
  const act = { id: 's' + bio.t0 + '-' + Math.random().toString(36).slice(2, 6), type, name: bio.name || defaultName(type, bio.t0),
    start: bio.t0, end: bio.t1, points: pts, gaps: [], source: 'strava', file: file.name, createdAt: Date.now() };
  await saveNewActivity(act);
  if (pts.length < 2) {
    // sem GPS (esteira, treino só na pulseira): usa a distância e o tempo do próprio arquivo
    const moving = (bio.session && bio.session.timer) || (bio.t1 - bio.t0) / 1000;
    const dist = bio.totalDist || 0;
    act.noGps = true;
    act.stats = { ...act.stats, hasTime: true, dist, moving, elapsed: (bio.session && bio.session.elapsed) || (bio.t1 - bio.t0) / 1000,
      avgSpd: moving > 0 ? dist / moving : 0, maxSpd: Math.max(0, ...bio.samples.map((x) => x.spd || 0)) };
    await db.saveActivity(act);
  }
  if (bio.nHr || bio.nCad) await applyBio(act, bio, file.name);
  return act;
}

// Importa GPX, TCX ou FIT (ex.: do Strava):
// • se já existe uma atividade do Trivect no mesmo horário → associa só FC e cadência;
// • se não existe → cria a atividade completa (rota, altitude, tempos, distância, FC, cadência);
// • GPX sem horários → vira rota planejada.
async function importGPX(files) {
  let created = 0, asRoute = 0, bioN = 0;
  for (const f of files) {
    try {
      const name = f.name.toLowerCase();
      if (!/\.(gpx|tcx|fit)(\.gz)?$/.test(name)) throw new Error('use um arquivo GPX, TCX ou FIT');
      let bio = null;
      try { bio = await parseBioFile(f); } catch (e) { if (!name.includes('.gpx')) throw e; }
      if (!bio || !bio.t0) {
        if (!name.includes('.gpx')) throw new Error('o arquivo não tem horários');
        const g = G.parseGPX(await f.text());
        await db.put('routes', RT.makeRoute(g.name, g.points, 'gpx'));
        asRoute++; continue;
      }
      const m = bestMatch(await db.listSummaries(), bio.t0, bio.t1);
      if (m) {
        const hasBio = bio.nHr || bio.nCad;
        const r = await ask(hasBio
          ? `<b>${h(f.name)}</b> tem ${bio.nHr} leituras de frequência cardíaca e coincide com a sua atividade <b>${h(m.a.name)}</b> (${G.fmtDate(m.a.start)}, ${G.fmtTime(m.a.start)}).`
          : `<b>${h(f.name)}</b> não tem frequência cardíaca e coincide com a atividade <b>${h(m.a.name)}</b> (${G.fmtDate(m.a.start)}, ${G.fmtTime(m.a.start)}), que já está no Trivect.`, [
          ...(hasBio ? [{ label: 'Associar FC e cadência a ela', value: 'bio', cls: 'primary' }] : []),
          { label: 'Importar como atividade nova', value: 'new', cls: hasBio ? '' : 'primary' },
          { label: 'Pular', value: null }]);
        if (r === 'bio') { const act = await db.getActivity(m.a.id); await applyBio(act, bio, f.name); bioN++; continue; }
        if (r !== 'new') continue;
      }
      await createFromFile(f, bio);
      created++;
    } catch (e) { toast(`${f.name}: ${e.message}`, null, 5000); }
  }
  const msg = [created && `${created} atividade(s) importada(s) completa(s)`, bioN && `FC e cadência associadas a ${bioN} atividade(s)`,
    asRoute && `${asRoute} arquivo(s) sem horário virou(aram) rota (aba Mapa)`].filter(Boolean).join('. ');
  if (msg) toast(msg + '.', null, 5000);
  if (currentTab === 'list') renderList();
}

// ======================================================================
// DETALHE DA ATIVIDADE
// ======================================================================
let detailMap = null, detailAct = null, detailMarkers = [], detailHr = null, chartMode = 'alt';

async function openDetail(id, back) {
  const a = await db.getActivity(id);
  if (!a) { toast('Atividade não encontrada.'); return; }
  detailAct = a;
  chartMode = a.points.length < 2 ? 'hr' : a.points.some((p) => p.alt != null) ? 'alt' : 'spd';
  show('detail', typeById(a.type).label, back);
  renderDetail();
}

async function renderDetail() {
  const a = detailAct, t = typeById(a.type), s = a.stats || {};
  const noTrack = a.points.length < 2;
  try { detailMarkers = await db.markersOf(a.id); } catch (e) { detailMarkers = []; }
  try { detailHr = await H.hrForActivity(a, S); } catch (e) { detailHr = { samples: [], stats: null }; }
  const hs = detailHr.stats;
  if (s.hasTime) {
    const hrSum = hs ? { avg: hs.avg, max: hs.max, load: hs.load, approx: !!hs.approx } : null;
    if (JSON.stringify(hrSum) !== JSON.stringify(a.hr || null)) { a.hr = hrSum; db.saveActivity(a); }
  }
  let gear = [], segs = [];
  try { gear = (await db.all('gear')).filter((g) => !g.retired || g.id === a.gearId); segs = await db.all('segments'); } catch (e) { /* ignora */ }
  const [d, du] = distText(a.type, s.dist);
  const [avg, au] = speedText(a.type, s.avgSpd);
  const stat = (label, val) => `<div class="stat"><small>${label}</small><b>${val}</b></div>`;
  const cells = [
    stat('Distância', `${d} ${du}` + (t.dist === 'mn' ? ` <small>(${G.num(s.dist / 1000, 2)} km)</small>` : '')),
    stat('Tempo em movimento', s.hasTime ? G.fmtDur(s.moving) : '—'),
    stat('Tempo total', s.hasTime ? G.fmtDur(s.elapsed) : '—'),
    stat(t.speed === 'pace' ? 'Ritmo médio' : 'Velocidade média', s.hasTime ? `${avg} ${au}` : '—'),
    stat('Velocidade máxima', s.hasTime ? `${G.num(speedUnitValue(a.type, s.maxSpd), 1)} ${speedUnitLabel(a.type)}` : '—'),
  ];
  if (!noTrack && (t.cat === 'foot' || s.gain > 5)) {
    cells.push(stat('Subida', `${Math.round(s.gain)} m`), stat('Descida', `${Math.round(s.loss)} m`));
    if (s.maxAlt != null) cells.push(stat('Altitude', `${Math.round(s.minAlt)}–${Math.round(s.maxAlt)} m${a.altCorrected ? ' <small>(terreno)</small>' : ''}`));
  }
  if (hs && hs.approx) cells.push(stat('FC no período (aprox.)', `${hs.min}–${hs.max} bpm`), stat('FC média do bloco', `${hs.avg} bpm`));
  else if (hs) cells.push(stat('FC média / máx', `${hs.avg} / ${hs.max} bpm`), stat('Carga de treino', `${hs.load}`));
  const maxHr = H.hrMaxFrom(S);
  const zoneTotal = hs ? hs.zoneSec.slice(1).reduce((x, v) => x + v, 0) : 0;
  const zonesHtml = hs && zoneTotal > 0 ? `<h3>Zonas de frequência cardíaca <small class="muted">(FC máx ${maxHr})</small></h3>
    <div class="zones">${H.ZONES.map((Z) => { const sec = hs.zoneSec[Z.n]; const pct = (sec / zoneTotal) * 100;
      return `<div class="zone"><span>${Z.label}</span><span class="zbar"><span style="width:${pct}%;background:${Z.color}"></span></span><b>${G.fmtDur(sec)}</b></div>`; }).join('')}</div>` : '';
  const hrHint = hs && hs.approx ? '<p class="hint">❤️ O Mi Fitness só enviou ao Saúde a FC em blocos de 1 hora para este horário, sem o minuto de cada medição. Por isso aparecem só a faixa e a média aproximadas, sem gráfico, zonas e FC por volta.</p>'
    : !hs && s.hasTime ? '<p class="hint">❤️ Sem biometria nesta atividade (é opcional). Para ter FC, zonas e FC por volta: grave também um treino na Mi Band, baixe o GPX dessa atividade no Strava e toque em <b>Biometria do Strava</b> abaixo.</p>' : '';
  const bioInfo = a.bio ? `<p class="hint">❤️ Biometria importada de <b>${h(a.bio.src)}</b> (${h(a.bio.file)}): ${a.bio.nHr} leituras de FC${a.bio.nCad ? `, ${a.bio.nCad} de cadência` : ''}.</p>` : '';
  const laps = a.laps || [];
  const lapHr = (l) => { if (!detailHr.samples.length) return ''; const v = detailHr.samples.filter((x) => x.t >= l.t0 && x.t <= l.t1).map((x) => x.v); return v.length ? Math.round(v.reduce((q, w) => q + w, 0) / v.length) : ''; };
  let tiro = 0;
  const lapsHtml = laps.length ? `<h3>Voltas do intervalado (${laps.filter((l) => l.kind === 'tiro').length} tiros)</h3>
    <table class="splits"><thead><tr><th></th><th>Tempo</th><th>Dist.</th><th>${t.speed === 'pace' ? 'Ritmo' : 'Vel.'}</th>${detailHr.samples.length ? '<th>FC</th>' : ''}</tr></thead><tbody>${
      laps.map((l) => `<tr class="${l.kind}"><td>${l.kind === 'tiro' ? `🔥 Tiro ${++tiro}` : '· recuperação'}</td><td>${G.fmtDur(l.dur)}</td><td>${Math.round(l.dist)} m</td><td>${speedText(a.type, l.spd).join(' ')}</td>${detailHr.samples.length ? `<td>${lapHr(l)}</td>` : ''}</tr>`).join('')}</tbody></table>` : '';
  const totalGap = (a.gaps || []).reduce((x, g) => x + g.dur, 0);
  const splitsRows = (s.splits || []).map((sp, i) => {
    const len = (sp.partial ? sp.d - i * splitLenFor(a.type) : splitLenFor(a.type));
    const v = sp.dur > 0 ? len / sp.dur : 0;
    const label = sp.partial ? `${G.num(len / (t.dist === 'mn' ? 1852 : 1000), 2)}` : String(i + 1);
    return `<tr><td>${label}</td><td>${G.fmtDur(sp.dur)}</td><td>${speedText(a.type, v).join(' ')}</td></tr>`;
  }).join('');
  const bestRows = Object.entries(s.best || {}).map(([D, sec]) =>
    `<tr><td>${A.BEST_LABEL[D]}</td><td>${G.fmtDur(sec)}</td><td>${G.fmtPace(D / sec)} /km</td></tr>`).join('');
  // segmentos que esta atividade percorreu
  let segHtml = '';
  if (s.hasTime && segs.length) {
    const st = G.computeStats(a.points);
    const hits = segs.map((sg) => ({ sg, r: A.matchSegment(sg, a, st) })).filter((x) => x.r);
    if (hits.length) segHtml = `<h3>Segmentos percorridos</h3>` + hits.map(({ sg, r }) =>
      `<button class="item seg-item" data-seg="${sg.id}"><span class="ti">⏱</span><span class="item-main"><b>${h(sg.name)}</b><small>${kmOrMn(sg.cat, sg.dist)}</small></span><span class="item-stats"><b>${G.fmtDur(r.time)}</b></span></button>`).join('');
  }
  const gal = detailMarkers.map((m) => {
    const k = P.KINDS[m.kind] || P.KINDS.outro, tu = thumbUrl(m);
    return `<button class="thumb ${m.is360 ? 't360' : ''}" data-m="${m.id}">${tu ? `<img src="${tu}" alt="">` : `<span>${k.icon}</span>`}</button>`;
  }).join('');

  $('#view-detail').innerHTML = `
    <input id="dName" class="title-input" value="${h(a.name)}" aria-label="Nome da atividade">
    <div class="meta">${G.fmtDate(a.start)} · ${G.fmtTime(a.start)}${a.source === 'gpx' ? ' · importada de GPX' : a.source === 'strava' ? ` · importada do Strava (${h(a.file || '')})` : ''}</div>
    <label class="row"><span>Tipo</span><select id="dType">${TYPES.map((x) => `<option value="${x.id}" ${x.id === a.type ? 'selected' : ''}>${x.icon} ${h(x.label)}</option>`).join('')}</select></label>
    ${gear.length ? `<label class="row"><span>Equipamento</span><select id="dGear"><option value="">Nenhum</option>${gear.map((g) => `<option value="${g.id}" ${g.id === a.gearId ? 'selected' : ''}>${h(g.name)}</option>`).join('')}</select></label>` : ''}
    ${totalGap ? `<p class="hint warn">⚠ O GPS ficou sem sinal ${a.gaps.length} vez(es), somando ${G.fmtDur(totalGap)}, provavelmente com a tela bloqueada. Esses trechos aparecem como linha reta.</p>` : ''}
    ${noTrack ? '<p class="hint">📍 Atividade sem GPS (por exemplo, treino só na pulseira ou na esteira): não há trajeto no mapa. Distância e tempo vêm do arquivo.</p>' : '<div class="map-wrap"><div id="detailMap" class="map tall"></div></div>'}
    <div class="stats-grid">${cells.join('')}</div>
    <h3>Fotos e pontos</h3>
    <div class="gallery">${gal}<label class="thumb add">＋<small>Fotos</small><input id="dPhotos" type="file" accept="image/*" multiple hidden></label></div>
    <div class="chart-head">
      <div class="seg-ctl">
        <button data-m="alt" class="${chartMode === 'alt' ? 'on' : ''}" ${noTrack ? 'disabled' : ''}>Altitude</button>
        <button data-m="spd" class="${chartMode === 'spd' ? 'on' : ''}" ${s.hasTime && !noTrack ? '' : 'disabled'}>Velocidade</button>
        ${detailHr.samples.length ? `<button data-m="hr" class="${chartMode === 'hr' ? 'on' : ''}">FC</button>` : ''}
      </div>
    </div>
    <canvas id="chart" class="chart"></canvas>
    ${hrHint}${bioInfo}${zonesHtml}${lapsHtml}
    ${bestRows ? `<h3>Melhores marcas nesta atividade</h3><table class="splits"><tbody>${bestRows}</tbody></table>` : ''}
    ${segHtml}
    ${t.cat === 'water' && !noTrack ? '<div id="waterBox"></div>' : ''}
    ${splitsRows ? `<h3>Parciais (${t.dist === 'mn' ? 'milha náutica' : 'km'})</h3>
      <table class="splits"><thead><tr><th>${t.dist === 'mn' ? 'mn' : 'km'}</th><th>Tempo</th><th>${t.speed === 'pace' ? 'Ritmo' : 'Velocidade'}</th></tr></thead><tbody>${splitsRows}</tbody></table>` : ''}
    <h3>Ações</h3>
    <div class="row-btns">
      <label class="btn ghost ${s.hasTime ? '' : 'disabled'}">❤️ Biometria do Strava<input id="dBio" type="file" hidden ${s.hasTime ? '' : 'disabled'}></label>
      <button id="dBioHelp" class="ghost">❓ Como baixar do Strava</button>
      <button id="dAnalyze" class="ghost" ${s.hasTime && t.cat === 'foot' && !noTrack ? '' : 'disabled'}>🔍 Analisar trechos</button>
      <button id="dAlt" class="ghost" ${noTrack ? 'disabled' : ''}>⛰ Corrigir altitude</button>
      <button id="dRoute" class="ghost" ${noTrack ? 'disabled' : ''}>🧭 Salvar como rota</button>
      <button id="dSeg" class="ghost" ${s.hasTime && !noTrack ? '' : 'disabled'}>⏱ Criar segmento</button>
      <button id="dGpx" class="ghost" ${noTrack ? 'disabled' : ''}>⬇ Exportar GPX</button>
      <button id="dVideo" class="primary" ${noTrack ? 'disabled' : ''}>🎬 Vídeo 3D</button>
      <button id="dReplay" class="ghost" ${noTrack || !s.hasTime ? 'disabled' : ''}>▶ Replay</button>
      ${t.cat === 'water' && !noTrack ? '<button id="dWaterId" class="ghost">🔍 Identificar tipo</button>' : ''}
      <button id="dDel" class="danger">Excluir</button>
    </div>`;

  if (detailMap) { detailMap.remove(); detailMap = null; }
  if (!noTrack) {
    detailMap = makeMap($('#detailMap'), { nautical: t.cat === 'water' });
    const line = L.polyline(segmentsOf(a.points), { color: '#ff6b35', weight: 5 }).addTo(detailMap);
    L.circleMarker(ll(a.points[0]), { radius: 7, color: '#fff', weight: 2, fillColor: '#2ecc71', fillOpacity: 1 }).addTo(detailMap).bindTooltip('Início');
    L.circleMarker(ll(a.points.at(-1)), { radius: 7, color: '#fff', weight: 2, fillColor: '#e74c3c', fillOpacity: 1 }).addTo(detailMap).bindTooltip('Fim');
    addMarkersTo(detailMap, detailMarkers, renderDetail);
    setTimeout(() => { if (!detailMap) return; detailMap.invalidateSize(); detailMap.fitBounds(line.getBounds(), { padding: [24, 24] }); }, 60);
  }

  drawDetailChart();
  $$('.seg-ctl button').forEach((b) => (b.onclick = () => { chartMode = b.dataset.m; $$('.seg-ctl button').forEach((x) => x.classList.toggle('on', x === b)); drawDetailChart(); }));
  $$('.gallery .thumb[data-m]').forEach((b) => (b.onclick = () => { const m = detailMarkers.find((x) => x.id === b.dataset.m); if (m) openMarker(m, renderDetail); }));
  $$('.seg-item').forEach((b) => (b.onclick = () => openSegment(b.dataset.seg)));
  $('#dPhotos').onchange = async (e) => { const files = [...e.target.files]; if (files.length && (await addPhotos(files, a))) renderDetail(); };
  $('#dName').onchange = async (e) => { a.name = e.target.value.trim() || defaultName(a.type, a.start); await db.saveActivity(a); toast('Nome salvo.'); };
  $('#dType').onchange = async (e) => { a.type = e.target.value; summarize(a); await db.saveActivity(a); $('#title').textContent = typeById(a.type).label; renderDetail(); toast('Tipo alterado.'); };
  if ($('#dGear')) $('#dGear').onchange = async (e) => { a.gearId = e.target.value || null; await db.saveActivity(a); toast('Equipamento salvo.'); };
  $('#dGpx').onclick = () => shareFile(G.toGPX(a), `${safeName(a.name)}.gpx`, 'application/gpx+xml');
  $('#dAlt').onclick = () => correctAltitude(a);
  $('#dRoute').onclick = async () => {
    const name = await prompt('Nome da rota', a.name);
    if (!name) return;
    const pts = A.simplify(a.points, 4, true).map((i) => ({ lat: a.points[i].lat, lon: a.points[i].lon, alt: a.points[i].alt }));
    await db.put('routes', RT.makeRoute(name, pts, 'activity'));
    toast('Rota salva. Ela aparece na aba Mapa e na tela Gravar.');
  };
  $('#dSeg').onclick = () => createSegment(a);
  $('#dBio').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importBioInto(f, a); };
  $('#dBioHelp').onclick = stravaHelp;
  $('#dAnalyze').onclick = async () => { const id = await reviewActivity(a, true); if (id) openDetail(id); };
  $('#dReplay').onclick = () => openReplay(a);
  $('#dVideo').onclick = () => openVideo(a);
  if ($('#dWaterId')) $('#dWaterId').onclick = async () => { const id = await reviewWater(a, true); if (id) openDetail(id); };
  if ($('#waterBox')) renderWater(a);
  $('#dDel').onclick = async () => {
    const extra = detailMarkers.length ? ` As ${detailMarkers.length} fotos/pontos desta atividade também serão excluídos.` : '';
    const ok = await ask(`Excluir “${h(a.name)}”?${extra} Não dá para desfazer.`, [{ label: 'Excluir', value: true, cls: 'danger' }, { label: 'Cancelar', value: false }]);
    if (ok) {
      for (const m of detailMarkers) await db.del('markers', m.id);
      await db.deleteActivity(a.id); toast('Atividade excluída.'); show('list');
    }
  };
}

async function correctAltitude(a) {
  const ok = await ask(`<b>Corrigir altitude pelo terreno</b><br><br>O GPS do celular erra bastante na altitude. Esta opção troca a altitude de cada ponto pela de um mapa de relevo (Open-Meteo, resolução de cerca de 90 m) e recalcula subida e descida. Precisa de internet.${a.altCorrected ? '<br><br>Esta atividade já foi corrigida. Você pode voltar à altitude original do GPS.' : ''}`,
    [{ label: 'Corrigir', value: 'fix', cls: 'primary' }, ...(a.altCorrected ? [{ label: 'Voltar ao GPS', value: 'undo' }] : []), { label: 'Cancelar', value: null }]);
  if (!ok) return;
  if (ok === 'undo') {
    for (const p of a.points) if ('altGps' in p) { p.alt = p.altGps; delete p.altGps; }
    a.altCorrected = false;
  } else {
    toast('Buscando altitude do terreno…', null, 8000);
    try {
      const el = await RT.demElevations(a.points);
      a.points.forEach((p, i) => { if (!('altGps' in p)) p.altGps = p.alt; p.alt = el[i]; });
      a.altCorrected = true;
    } catch (e) { toast('Não foi possível: ' + e.message + '. Verifique a internet.', null, 5000); return; }
  }
  summarize(a); await db.saveActivity(a); renderDetail(); toast('Altitude atualizada.');
}

function drawDetailChart() {
  const a = detailAct, cv = $('#chart');
  if (!cv) return;
  if (a.points.length < 2) { // sem GPS: FC ao longo do tempo
    const sm = (detailHr && detailHr.samples || []).slice().sort((p, q) => p.t - q.t);
    drawChart(cv, sm.length > 1 ? sm.map((x) => (x.t - a.start) / 60000) : [0, 1], sm.length > 1 ? sm.map((x) => x.v) : [null, null], '#e5484d', 'bpm', 'min');
    return;
  }
  const st = G.computeStats(a.points, splitLenFor(a.type));
  const xs = st.cum.map((m) => (typeById(a.type).dist === 'mn' ? m / 1852 : m / 1000));
  let ys, color, unit;
  if (chartMode === 'hr' && detailHr && detailHr.samples.length) {
    // posiciona cada medição de FC na distância percorrida naquele instante
    const hx = [], hy = [];
    const pts = a.points;
    for (const smp of detailHr.samples.slice().sort((p, q) => p.t - q.t)) {
      if (smp.t < pts[0].t || smp.t > pts.at(-1).t) continue;
      let lo = 0, hi = pts.length - 1;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid].t <= smp.t) lo = mid; else hi = mid; }
      hx.push(xs[lo]); hy.push(smp.v);
    }
    drawChart(cv, hx.length > 1 ? hx : [0, 1], hx.length > 1 ? hy : [null, null], '#e5484d', 'bpm', typeById(a.type).dist);
    return;
  }
  if (chartMode === 'alt') { ys = G.smoothAlt(a.points); color = '#4fc3a1'; unit = 'm'; }
  else { ys = G.speedSeries(a.points).map((v) => (v == null ? null : speedUnitValue(a.type, v))); color = '#9d89ff'; unit = speedUnitLabel(a.type); }
  drawChart(cv, xs, ys, color, unit, typeById(a.type).dist);
}

// Gráfico de maré: hoje 00h até amanhã 24h (hora local do lugar), com dias,
// noite sombreada, linhas de nascer/pôr do sol e a linha do momento atual.
const WEEK = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
function hoursOf(s) { return Date.parse(s.slice(0, 16) + 'Z') / 3600000; }
function drawTideChart(cv, Hm, offSec, daily) {
  const dpr = window.devicePixelRatio || 1;
  const Wd = cv.clientWidth || 320, Ht = cv.clientHeight || 200;
  cv.width = Wd * dpr; cv.height = Ht * dpr;
  const c = cv.getContext('2d');
  c.scale(dpr, dpr); c.clearRect(0, 0, Wd, Ht);
  const cs = getComputedStyle(document.body);
  const fg = cs.getPropertyValue('--muted').trim() || '#999';
  const txt = cs.getPropertyValue('--fg').trim() || '#222';
  const font = (px, b) => `${b ? '600 ' : ''}${px}px -apple-system, system-ui, sans-serif`;
  const nowLocal = new Date(Date.now() + (offSec || 0) * 1000).toISOString();
  const day0 = nowLocal.slice(0, 10);
  const t0 = hoursOf(day0 + 'T00:00'), t1 = t0 + 48;
  const pts = [];
  Hm.time.forEach((t, i) => { const x = hoursOf(t), v = Hm.sea_level_height_msl[i]; if (x >= t0 && x <= t1 && v != null) pts.push([x, v]); });
  c.fillStyle = fg; c.font = font(11);
  if (pts.length < 2) { c.fillText('Sem dados de maré para hoje', 10, Ht / 2); return; }
  let lo = Math.min(...pts.map((p) => p[1])), hi = Math.max(...pts.map((p) => p[1]));
  if (hi - lo < 0.05) { hi += 0.1; lo -= 0.1; }
  const pad = (hi - lo) * 0.12; lo -= pad; hi += pad;
  const L0 = 34, R0 = 8, T0 = 22, B0 = 20;
  const X = (x) => L0 + ((x - t0) / 48) * (Wd - L0 - R0);
  const Y = (y) => T0 + (1 - (y - lo) / (hi - lo)) * (Ht - T0 - B0);
  const yTop = T0, yBot = Ht - B0;
  // Noite sombreada e linhas do sol
  const sr = (daily.sunrise || []).map(hoursOf), ss = (daily.sunset || []).map(hoursOf);
  const darkUi = /^#?[c-fC-F]/.test(txt.replace('#', '')) || txt.startsWith('rgb(2');
  c.fillStyle = darkUi ? 'rgba(0,0,0,.38)' : 'rgba(40,50,90,.16)';
  const nightFrom = [t0], nightTo = [];
  for (let d = 0; d < 3; d++) { if (sr[d] != null) nightTo.push(sr[d]); if (ss[d] != null) nightFrom.push(ss[d]); }
  for (let k = 0; k < nightFrom.length; k++) {
    const a = Math.max(t0, nightFrom[k]), b = Math.min(t1, nightTo[k] ?? t1);
    if (b > a) c.fillRect(X(a), yTop, X(b) - X(a), yBot - yTop);
  }
  c.setLineDash([3, 3]); c.lineWidth = 1; c.strokeStyle = '#f0a020'; c.fillStyle = '#d08a10'; c.font = font(9);
  for (const [arr, icon] of [[sr, '☀↑'], [ss, '☀↓']]) for (const x of arr) {
    if (x < t0 || x > t1) continue;
    c.beginPath(); c.moveTo(X(x), yTop); c.lineTo(X(x), yBot); c.stroke();
    const hh = new Date(x * 3600000).toISOString().slice(11, 16);
    const lab = `${icon} ${hh}`, wv = c.measureText(lab).width;
    c.fillText(lab, Math.min(Wd - R0 - wv, Math.max(L0, X(x) - wv / 2)), yBot - 3);
  }
  c.setLineDash([]);
  // Meia-noite e rótulos dos dias
  c.strokeStyle = fg; c.globalAlpha = 0.5;
  c.beginPath(); c.moveTo(X(t0 + 24), 4); c.lineTo(X(t0 + 24), yBot); c.stroke(); c.globalAlpha = 1;
  c.fillStyle = txt; c.font = font(11, true);
  for (let d = 0; d < 2; d++) {
    const dt = new Date((t0 + 24 * d) * 3600000);
    const lab = `${d === 0 ? 'Hoje' : 'Amanhã'} · ${WEEK[dt.getUTCDay()]} ${String(dt.getUTCDate()).padStart(2, '0')}/${String(dt.getUTCMonth() + 1).padStart(2, '0')}`;
    c.fillText(lab, X(t0 + 24 * d) + 4, 14);
  }
  // Curva
  c.beginPath(); pts.forEach(([x, v], i) => (i ? c.lineTo(X(x), Y(v)) : c.moveTo(X(x), Y(v))));
  c.strokeStyle = '#1e90ff'; c.lineWidth = 2; c.stroke();
  c.lineTo(X(pts.at(-1)[0]), yBot); c.lineTo(X(pts[0][0]), yBot); c.closePath();
  c.globalAlpha = 0.16; c.fillStyle = '#1e90ff'; c.fill(); c.globalAlpha = 1;
  // Eixos
  c.fillStyle = fg; c.font = font(10);
  c.fillText(`${G.num(hi - pad, 1)} m`, 2, Y(hi - pad) + 4);
  c.fillText(`${G.num(lo + pad, 1)} m`, 2, Y(lo + pad) + 4);
  for (let hh = 0; hh <= 48; hh += 6) {
    const lab = `${String(hh % 24).padStart(2, '0')}h`, wv = c.measureText(lab).width;
    c.fillText(lab, Math.min(Wd - R0 - wv, Math.max(L0 - 4, X(t0 + hh) - wv / 2)), Ht - 5);
  }
  // Agora
  const tn = hoursOf(nowLocal);
  if (tn >= t0 && tn <= t1) {
    let v = null;
    for (let i = 1; i < pts.length; i++) if (pts[i][0] >= tn) { const [xa, va] = pts[i - 1], [xb, vb] = pts[i]; v = va + ((vb - va) * (tn - xa)) / (xb - xa || 1); break; }
    c.strokeStyle = '#e53935'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(X(tn), yTop); c.lineTo(X(tn), yBot); c.stroke();
    if (v != null) {
      c.fillStyle = '#e53935'; c.beginPath(); c.arc(X(tn), Y(v), 5, 0, 7); c.fill();
      c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.stroke();
      const rising = (() => { const k = pts.findIndex((p) => p[0] >= tn); return k > 0 && pts[k][1] > pts[k - 1][1]; })();
      const lab = `agora ${nowLocal.slice(11, 16)} · ${G.num(v, 2)} m ${rising ? '↑ enchendo' : '↓ vazando'}`;
      c.font = font(11, true); const wv = c.measureText(lab).width + 10;
      const bx = Math.min(Wd - R0 - wv, Math.max(L0, X(tn) - wv / 2)), by = Y(v) < T0 + 30 ? Y(v) + 10 : Y(v) - 26;
      c.fillStyle = '#e53935'; c.beginPath(); c.roundRect ? c.roundRect(bx, by, wv, 18, 9) : c.rect(bx, by, wv, 18); c.fill();
      c.fillStyle = '#fff'; c.fillText(lab, bx + 5, by + 13);
    }
  }
}

function drawChart(cv, xs, ys, color, unit, xUnit, hl) {
  const dpr = window.devicePixelRatio || 1;
  const W = cv.clientWidth || 320, H = cv.clientHeight || 160;
  cv.width = W * dpr; cv.height = H * dpr;
  const c = cv.getContext('2d');
  c.scale(dpr, dpr);
  c.clearRect(0, 0, W, H);
  const vals = ys.filter((v) => v != null && isFinite(v));
  const fg = getComputedStyle(document.body).getPropertyValue('--muted') || '#999';
  c.fillStyle = fg; c.font = '11px -apple-system, system-ui, sans-serif';
  if (vals.length < 2) { c.fillText('Sem dados para o gráfico', 10, H / 2); return; }
  let lo = Infinity, hi = -Infinity;
  for (const v of vals) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (hi - lo < 1e-6) { hi += 1; lo -= 1; }
  const pad = (hi - lo) * 0.08; lo -= pad; hi += pad;
  const L0 = 38, R0 = 8, T0 = 8, B0 = 20;
  const xMax = xs.at(-1) || 1;
  const X = (x) => L0 + (x / xMax) * (W - L0 - R0);
  const Y = (y) => T0 + (1 - (y - lo) / (hi - lo)) * (H - T0 - B0);
  if (hl) { c.fillStyle = 'rgba(30,144,255,.18)'; c.fillRect(X(xs[hl[0]]), T0, X(xs[hl[1]]) - X(xs[hl[0]]), H - T0 - B0); c.fillStyle = fg; }
  c.beginPath();
  let started = false, firstX = 0, lastX = 0;
  for (let i = 0; i < xs.length; i++) {
    if (ys[i] == null) continue;
    const px = X(xs[i]), py = Y(ys[i]);
    if (!started) { c.moveTo(px, py); started = true; firstX = px; } else c.lineTo(px, py);
    lastX = px;
  }
  c.strokeStyle = color; c.lineWidth = 2; c.stroke();
  c.lineTo(lastX, H - B0); c.lineTo(firstX, H - B0); c.closePath();
  c.globalAlpha = 0.18; c.fillStyle = color; c.fill(); c.globalAlpha = 1;
  c.fillStyle = fg;
  c.fillText(`${Math.round(hi - pad)} ${unit}`, 2, T0 + 10);
  c.fillText(`${Math.round(lo + pad)}`, 2, H - B0);
  c.fillText('0', L0, H - 5);
  const endLabel = `${G.num(xMax, 1)} ${xUnit}`;
  c.fillText(endLabel, W - R0 - c.measureText(endLabel).width, H - 5);
}


// ======================================================================
// NA ÁGUA: vento, cambadas, jibes, VMG, remada e replay
// ======================================================================
let maneuverLayer = null;
async function ensureWind(a) {
  if (a.wind && a.wind.length) return a.wind;
  const mid = a.points[Math.floor(a.points.length / 2)];
  a.wind = await N.fetchWind(mid.lat, mid.lon, a.start - 3600e3, (a.end || a.start) + 3600e3);
  await db.saveActivity(a);
  return a.wind;
}

async function renderWater(a) {
  const box = $('#waterBox');
  if (!box) return;
  const isSail = SAIL.includes(a.type), isPaddle = PADDLE.includes(a.type);
  const stat = (label, val) => `<div class="stat"><small>${label}</small><b>${val}</b></div>`;
  let html = '';
  if (isPaddle) {
    const ps = N.paddleStats(a.points);
    if (ps) html += `<h3>Remada</h3><div class="stats-grid">
      ${stat('Ritmo típico', ps.pace500 ? `${G.fmtDur(ps.pace500)} /500 m` : '—')}
      ${stat('Remadas por minuto', ps.spm ? Math.round(ps.spm) : '—')}
      ${stat('Distância por remada', ps.dps ? `${G.num(ps.dps, 1)} m` : '—')}</div>
      ${ps.spm ? '' : '<p class="hint">Remadas por minuto vêm do acelerômetro do iPhone, preso ao corpo ou ao colete. Também entram pela cadência de um arquivo do Strava.</p>'}`;
  }
  box.innerHTML = html + (isSail || a.type === 'motor' || a.type === 'jetski' ? '<h3>Vento</h3><p class="hint" id="windHint">Buscando o vento daquele horário…</p>' : '');
  if (!(isSail || a.type === 'motor' || a.type === 'jetski')) return;
  let wind;
  try { wind = await ensureWind(a); } catch (e) { $('#windHint').textContent = 'Sem internet para buscar o vento desta atividade. Abra de novo quando estiver online.'; return; }
  if (!$('#waterBox') || detailAct.id !== a.id) return;
  const w = N.windAt(wind, a.start + ((a.end || a.start) - a.start) / 2);
  const spds = wind.filter((x) => x.t >= a.start - 3600e3 && x.t <= (a.end || a.start) + 3600e3);
  const gust = spds.length ? Math.max(...spds.map((x) => x.gust || 0)) : null;
  let out = `<div class="stats-grid">
    ${stat('Vento médio', w ? `${Math.round(w.spd)} nós de ${N.dirName(w.dir)} (${Math.round(w.dir)}°)` : '—')}
    ${stat('Rajada máxima', gust ? `${Math.round(gust)} nós` : '—')}</div>`;
  if (isSail) {
    const man = N.maneuvers(a.points, wind);
    const ss = N.sailStats(a.points, wind);
    const tk = man.filter((m) => m.kind === 'cambada'), jb = man.filter((m) => m.kind === 'jibe'), cv = man.filter((m) => m.kind === 'curva');
    const avgLoss = (arr) => { const v = arr.map((m) => m.lossPct).filter((x) => x != null); return v.length ? Math.round(v.reduce((q, x) => q + x, 0) / v.length) : null; };
    out += `<div class="stats-grid" style="margin-top:8px">
      ${stat('Cambadas', `${tk.length}${avgLoss(tk) != null ? ` <small>(perde ${avgLoss(tk)}% da velocidade)</small>` : ''}`)}
      ${stat('Jibes', `${jb.length}${avgLoss(jb) != null ? ` <small>(perde ${avgLoss(jb)}%)</small>` : ''}`)}
      ${ss && ss.vmgUp != null ? stat('VMG contra o vento', `${G.num(ss.vmgUp * N.KN, 1)} nós`) : ''}
      ${ss && ss.twaUp != null ? stat('Ângulo médio ao vento', `${Math.round(ss.twaUp)}°`) : ''}
      ${ss && ss.vmgDown != null ? stat('VMG a favor do vento', `${G.num(ss.vmgDown * N.KN, 1)} nós`) : ''}
      ${ss ? stat('Amuras', `${Math.round(ss.pctStb * 100)}% boreste · ${Math.round(ss.pctPort * 100)}% bombordo`) : ''}
      ${ss ? stat('Pontos de vela', `${Math.round(ss.pctUp * 100)}% contravento · ${Math.round(ss.pctReach * 100)}% través · ${Math.round(ss.pctDown * 100)}% popa`) : ''}
    </div>
    ${man.length ? `<table class="splits" style="margin-top:8px"><thead><tr><th>Hora</th><th>Manobra</th><th>Rumo</th><th>Perda</th></tr></thead><tbody>${man.map((m) =>
      `<tr><td>${G.fmtTime(m.t)}</td><td>${m.kind === 'cambada' ? '↺ Cambada' : m.kind === 'jibe' ? '↻ Jibe' : '↷ Mudança de rumo'}</td><td>${m.from}° → ${m.to}°</td><td>${m.lossPct != null ? m.lossPct + '%' : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="hint">Nenhuma cambada ou jibe detectada.</p>'}
    <p class="hint">Vento do modelo Open-Meteo para o local e o horário (10 m de altura, resolução de alguns km): perto da costa o vento real pode variar. Cambada = a proa passa pelo vento; jibe = a popa passa pelo vento.</p>`;
    if (detailMap) {
      if (maneuverLayer) maneuverLayer.remove();
      maneuverLayer = L.layerGroup().addTo(detailMap);
      for (const m of man) {
        const ic = m.kind === 'cambada' ? '↺' : m.kind === 'jibe' ? '↻' : '↷';
        L.marker([m.lat, m.lon], { icon: L.divIcon({ html: `<div class="mnv ${m.kind}">${ic}</div>`, className: 'mk-wrap', iconSize: [26, 26], iconAnchor: [13, 13] }) })
          .addTo(maneuverLayer).bindTooltip(`${m.kind === 'cambada' ? 'Cambada' : m.kind === 'jibe' ? 'Jibe' : 'Mudança de rumo'} · ${G.fmtTime(m.t)}`);
      }
      if (w) addWindBadge(detailMap, w);
    }
  }
  box.innerHTML = html + '<h3>Vento</h3>' + out;
}

function addWindBadge(map, w) {
  const C = L.Control.extend({ onAdd() { const d = L.DomUtil.create('div', 'wind-badge'); d.innerHTML = `<span class="warrow" style="transform:rotate(${Math.round(w.dir + 180)}deg)">↑</span><b>${Math.round(w.spd)}</b><small>nós ${N.dirName(w.dir)}</small>`; return d; } });
  new C({ position: 'topleft' }).addTo(map);
}

// Replay animado da atividade
function openReplay(a) {
  const pts = a.points;
  if (pts.length < 2 || pts[0].t == null) return;
  const water = typeById(a.type).cat === 'water';
  const f = openFull(`<div class="full-head"><b>▶ Replay · ${h(a.name)}</b><small id="rpInfo"></small></div>
    <div id="rpMap" class="full-map"></div>
    <div class="rp-ctl">
      <input id="rpSlider" type="range" min="0" max="1000" value="0">
      <div class="rp-btns"><button id="rpPlay" class="primary">▶</button>
        <select id="rpSpeed"><option value="10">10×</option><option value="30" selected>30×</option><option value="60">60×</option><option value="120">120×</option></select>
        <span id="rpClock" class="rp-clock">0:00</span><button id="rpClose" class="ghost">Fechar</button></div>
    </div>`);
  const m = makeMap($('#rpMap'), { nautical: water });
  const base = L.polyline(segmentsOf(pts), { color: '#888', weight: 3, opacity: 0.6 }).addTo(m);
  const trail = L.polyline([], { color: '#ff6b35', weight: 5 }).addTo(m);
  const boat = L.marker(ll(pts[0]), { icon: L.divIcon({ html: `<div class="boat" id="rpBoat">${water ? '▲' : '●'}</div>`, className: 'mk-wrap', iconSize: [30, 30], iconAnchor: [15, 15] }) }).addTo(m);
  setTimeout(() => { m.invalidateSize(); m.fitBounds(base.getBounds(), { padding: [30, 30] }); }, 60);
  const t0 = pts[0].t, T = pts.at(-1).t - t0;
  const cog = N.cogSeries(pts), v = D.speeds(pts);
  if (a.wind && water) addWindBadge(m, N.windAt(a.wind, t0 + T / 2));
  let vt = 0, playing = false, last = 0, raf = 0, idx = 0;
  const findIdx = (t) => { let lo = 0, hi = pts.length - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (pts[mid].t - t0 <= t) lo = mid; else hi = mid; } return lo; };
  const draw = () => {
    idx = findIdx(vt);
    const p = pts[idx], q = pts[Math.min(idx + 1, pts.length - 1)];
    const fr = q.t > p.t ? Math.min(1, (vt - (p.t - t0)) / (q.t - p.t)) : 0;
    const pos = [p.lat + (q.lat - p.lat) * fr, p.lon + (q.lon - p.lon) * fr];
    boat.setLatLng(pos);
    trail.setLatLngs(pts.slice(0, idx + 1).map(ll).concat([pos]));
    const el = document.getElementById('rpBoat');
    if (el && cog[idx] != null) el.style.transform = `rotate(${Math.round(cog[idx])}deg)`;
    $('#rpSlider').value = Math.round((vt / T) * 1000);
    $('#rpClock').textContent = `${G.fmtTime(t0 + vt)} · ${G.fmtDur(vt / 1000)}`;
    const w = a.wind ? N.windAt(a.wind, t0 + vt) : null;
    const twa = w && cog[idx] != null ? Math.round(N.angDiff(w.dir, cog[idx])) : null;
    $('#rpInfo').textContent = `${speedText(a.type, v[idx]).join(' ')}${cog[idx] != null ? ` · rumo ${Math.round(cog[idx])}°` : ''}${twa != null ? ` · ${Math.abs(twa)}° do vento (${twa > 0 ? 'boreste' : 'bombordo'})` : ''}`;
  };
  const loop = (ts) => {
    if (!playing) return;
    const dt = last ? ts - last : 0; last = ts;
    vt = Math.min(T, vt + dt * +$('#rpSpeed').value);
    draw();
    if (vt >= T) { playing = false; $('#rpPlay').textContent = '▶'; return; }
    raf = requestAnimationFrame(loop);
  };
  $('#rpPlay').onclick = () => { playing = !playing; $('#rpPlay').textContent = playing ? '⏸' : '▶'; if (playing) { if (vt >= T) vt = 0; last = 0; raf = requestAnimationFrame(loop); } };
  $('#rpSlider').oninput = (e) => { vt = (+e.target.value / 1000) * T; draw(); };
  $('#rpClose').onclick = () => { playing = false; cancelAnimationFrame(raf); m.remove(); f.close(); };
  draw();
}


// ======================================================================
// VÍDEO 3D (Fase 5)
// ======================================================================
async function openVideo(a) {
  const marks = (await db.markersOf(a.id)).filter((m) => m.blob && m.lat != null);
  const n360 = marks.filter((m) => m.is360).length;
  let hr = [];
  try { hr = (await H.hrForActivity(a, S)).samples.map((x) => ({ t: x.t, v: x.v })); } catch (e) { /* sem FC */ }
  const opt = (id, label, items, def) => `<label class="row"><span>${label}</span><select id="${id}">${items.map(([v, l]) => `<option value="${v}" ${v === def ? 'selected' : ''}>${l}</option>`).join('')}</select></label>`;
  const f = openFull(`<div class="full-head"><b>🎬 Vídeo 3D</b><small>${h(a.name)} · ${marks.length} foto(s), ${n360} em 360</small></div>
    <div class="scroll-pad">
      ${opt('vFmt', 'Formato', Object.entries(V.FORMATS).map(([k, v]) => [k, v[2]]), S.vFmt || 'v')}
      ${opt('vSec', 'Duração do trajeto', [['15', '15 s'], ['30', '30 s'], ['45', '45 s'], ['60', '60 s']], String(S.vSec || 30))}
      ${opt('vMap', 'Mapa', [['sat', 'Satélite'], ['topo', 'Topográfico'], ['ruas', 'Ruas']], S.vMap || 'sat')}
      ${opt('vStops', 'Paradas nas fotos', [['all', 'Todas as fotos'], ['360', 'Só as fotos 360'], ['none', 'Nenhuma']], S.vStops || 'all')}
      ${opt('vSpin', 'Volta da foto 360', [['4', '4 s'], ['6', '6 s'], ['8', '8 s'], ['10', '10 s']], String(S.vSpin || 6))}
      <p class="hint">O vídeo é montado aqui no iPhone, quadro a quadro: leva de 1 a alguns minutos e precisa de internet para o mapa e o relevo. Deixe o Trivect aberto. ${hr.length ? '❤️ A frequência cardíaca aparece no painel.' : ''}</p>
      <p class="hint">Música: adicione no próprio Instagram ao publicar.</p>
      <canvas id="vPrev" class="vprev" hidden></canvas>
      <div id="vBar" class="bar" hidden><div style="width:0%"></div></div><p class="hint center" id="vTxt"></p>
      <video id="vOut" class="vout" controls playsinline hidden></video>
    </div>
    <div class="full-foot wrap" id="vFoot">
      <button id="vStill" class="ghost">🖼 Imagem</button>
      <button id="vGo" class="primary">🎬 Criar vídeo</button>
      <button id="vClose" class="ghost">Fechar</button>
    </div>`);
  let ctl = null, result = null, url = null;
  const read = () => {
    S.vFmt = $('#vFmt').value; S.vSec = +$('#vSec').value; S.vMap = $('#vMap').value; S.vStops = $('#vStops').value; S.vSpin = +$('#vSpin').value; saveSettings();
    const t = typeById(a.type);
    return { format: S.vFmt, seconds: S.vSec, mapStyle: S.vMap, stops: S.vStops, spin: S.vSpin, hr, water: t.cat === 'water',
      markers: marks, title: a.name, subtitle: `${t.icon} ${t.label} · ${G.fmtDate(a.start)}` };
  };
  const busy = (on) => { if (!$('#vGo')) return; $('#vGo').disabled = on; $('#vStill').disabled = on; $('#vClose').textContent = on ? 'Cancelar' : 'Fechar'; };
  const done = (blob, kind) => {
    result = blob; if (url) URL.revokeObjectURL(url); url = URL.createObjectURL(blob);
    $('#vPrev').hidden = true; $('#vBar').hidden = true;
    if (kind === 'video') { const v = $('#vOut'); v.src = url; v.hidden = false; v.play().catch(() => {}); }
    else { $('#vOut').hidden = true; $('#vTxt').innerHTML = `<img src="${url}" class="vimg" alt="">`; }
    $('#vFoot').innerHTML = `<button id="vShare" class="primary">⬆ Compartilhar (Instagram…)</button><button id="vAgain" class="ghost">Refazer</button><button id="vClose2" class="ghost">Fechar</button>`;
    const name = `${safeName(a.name)}.${kind === 'video' ? 'mp4' : 'jpg'}`;
    $('#vShare').onclick = () => shareFile(result, name, kind === 'video' ? 'video/mp4' : 'image/jpeg');
    $('#vAgain').onclick = () => { if (url) URL.revokeObjectURL(url); f.close(); openVideo(a); };
    $('#vClose2').onclick = () => { if (url) URL.revokeObjectURL(url); f.close(); };
  };
  const run = async (still) => {
    const o = read();
    ctl = new AbortController(); busy(true);
    $('#vBar').hidden = false; $('#vPrev').hidden = still;
    const [W, Hh] = V.FORMATS[o.format];
    const pv = $('#vPrev'); pv.width = W / 4; pv.height = Hh / 4;
    let wl = null; try { wl = await navigator.wakeLock?.request('screen'); } catch (e) { /* ignora */ }
    try {
      const r = await V.makeVideo(a, o, { signal: ctl.signal, still,
        onProgress: (p, msg) => { $('#vBar').firstElementChild.style.width = `${Math.round(p * 100)}%`; $('#vTxt').textContent = `${msg} ${Math.round(p * 100)}%`; },
        onFrame: (c) => pv.getContext('2d').drawImage(c, 0, 0, pv.width, pv.height) });
      done(r.blob, still ? 'image' : 'video');
      if (!still) toast(`Vídeo pronto: ${Math.round(r.seconds)} s.`, null, 4000);
    } catch (e) {
      $('#vBar').hidden = true; $('#vPrev').hidden = true;
      $('#vTxt').textContent = e.message === 'cancelado' ? 'Cancelado.' : `Não foi possível: ${e.message}`;
    } finally { busy(false); ctl = null; try { wl && wl.release(); } catch (e) { /* ignora */ } }
  };
  $('#vGo').onclick = () => run(false);
  $('#vStill').onclick = () => run(true);
  $('#vClose').onclick = () => { if (ctl) { ctl.abort(); return; } if (url) URL.revokeObjectURL(url); f.close(); };
  if (!V.canEncode()) $('#vTxt').textContent = 'Atenção: este navegador não consegue gravar vídeo (precisa de iOS 16.4 ou mais novo). A imagem funciona.';
}

// ---------- Criar segmento ----------
function createSegment(a) {
  const n = a.points.length;
  const st = G.computeStats(a.points);
  const f = openFull(`
    <div class="full-head"><b>Criar segmento</b><small>Escolha o início e o fim do trecho que você quer comparar nas próximas vezes.</small></div>
    <div id="segMap" class="full-map short"></div>
    <div class="seg-pick">
      <label>Início <input id="segA" type="range" min="0" max="${n - 1}" value="${Math.floor(n * 0.25)}"></label>
      <label>Fim <input id="segB" type="range" min="0" max="${n - 1}" value="${Math.floor(n * 0.75)}"></label>
      <p id="segInfo" class="center"></p>
      <input id="segName" class="text-in" placeholder="Nome do segmento (ex.: Subida do mirante)">
    </div>
    <div class="full-foot"><button id="segCancel" class="ghost">Cancelar</button><button id="segOk" class="primary">Salvar segmento</button></div>`);
  const m = makeMap($('#segMap'));
  const base = L.polyline(segmentsOf(a.points), { color: '#888', weight: 4 }).addTo(m);
  const sel = L.polyline([], { color: '#1e90ff', weight: 7 }).addTo(m);
  setTimeout(() => { m.invalidateSize(); m.fitBounds(base.getBounds(), { padding: [20, 20] }); }, 50);
  const upd = () => {
    let i0 = +$('#segA').value, i1 = +$('#segB').value;
    if (i1 < i0) [i0, i1] = [i1, i0];
    sel.setLatLngs(a.points.slice(i0, i1 + 1).map(ll));
    const d = st.cum[i1] - st.cum[i0];
    $('#segInfo').textContent = `${kmOrMn(typeById(a.type).cat, d)} · ${G.fmtDur(st.mov[i1] - st.mov[i0])} nesta atividade`;
    return [i0, i1, d];
  };
  $('#segA').oninput = upd; $('#segB').oninput = upd; upd();
  $('#segCancel').onclick = () => { m.remove(); f.close(); };
  $('#segOk').onclick = async () => {
    const [i0, i1, d] = upd();
    if (d < 100) { toast('O segmento precisa ter pelo menos 100 m.'); return; }
    const name = $('#segName').value.trim() || `Segmento de ${G.fmtDate(a.start)}`;
    await db.put('segments', A.makeSegment(name, a, i0, i1));
    m.remove(); f.close(); toast('Segmento criado. Veja na aba Progresso.'); renderDetail();
  };
}

async function openSegment(id) {
  const sg = await db.get('segments', id);
  if (!sg) return;
  toast('Procurando suas passagens…', null, 2000);
  const acts = (await db.getAllActivities()).filter((x) => typeById(x.type).cat === sg.cat);
  const efforts = [];
  for (const a of acts) { const r = A.matchSegment(sg, a); if (r) efforts.push({ ...r, name: a.name, type: a.type }); }
  efforts.sort((x, y) => x.time - y.time);
  const rows = efforts.slice(0, 20).map((e, i) => `<tr data-a="${e.actId}"><td>${i + 1}º</td><td>${G.fmtDur(e.time)}</td><td>${G.fmtDate(e.t)}</td><td>${typeById(e.type).icon}</td></tr>`).join('');
  const f = openFull(`
    <div class="full-head"><b>⏱ ${h(sg.name)}</b><small>${kmOrMn(sg.cat, sg.dist)} · ${efforts.length} passagem(ns)</small></div>
    <div id="sgMap" class="full-map short"></div>
    <div class="scroll-pad">${rows ? `<table class="splits clickable"><thead><tr><th></th><th>Tempo</th><th>Data</th><th></th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="empty">Nenhuma passagem encontrada.</p>'}</div>
    <div class="full-foot"><button id="sgDel" class="danger">Excluir segmento</button><button id="sgClose" class="primary">Fechar</button></div>`);
  const m = makeMap($('#sgMap'));
  const line = L.polyline(sg.points.map(ll), { color: '#1e90ff', weight: 6 }).addTo(m);
  setTimeout(() => { m.invalidateSize(); m.fitBounds(line.getBounds(), { padding: [20, 20] }); }, 50);
  const close = () => { m.remove(); f.close(); };
  $('#sgClose').onclick = close;
  $$('tr[data-a]', f.el).forEach((tr) => (tr.onclick = () => { close(); openDetail(tr.dataset.a, 'progress'); }));
  $('#sgDel').onclick = async () => {
    const ok = await ask(`Excluir o segmento “${h(sg.name)}”? As atividades não são afetadas.`, [{ label: 'Excluir', value: true, cls: 'danger' }, { label: 'Cancelar', value: false }]);
    if (ok) { await db.del('segments', sg.id); close(); if (currentTab === 'progress') renderProgress(); }
  };
}

// ======================================================================
// PROGRESSO: metas, recordes, segmentos, equipamentos
// ======================================================================
async function renderProgress() {
  const el = $('#view-progress');
  const list = await db.listSummaries();
  const sums = periodSums(list);
  const g = S.goals;
  const bar = (label, val, goal, unit) => {
    if (!goal) return '';
    const pct = Math.min(100, (val / goal) * 100);
    return `<div class="goal"><div class="goal-top"><span>${label}</span><b>${G.num(val, 1)} / ${G.num(goal, 0)} ${unit}</b></div>
      <div class="bar"><div style="width:${pct}%"></div></div></div>`;
  };
  const goalsHtml = [
    bar('Semana · a pé', sums.week.foot / 1000, g.weekFoot, 'km'), bar('Mês · a pé', sums.month.foot / 1000, g.monthFoot, 'km'),
    bar('Semana · na água', sums.week.water / 1852, g.weekWater, 'mn'), bar('Mês · na água', sums.month.water / 1852, g.monthWater, 'mn'),
  ].join('') || '<p class="hint">Nenhuma meta definida.</p>';

  // Recordes por grupo
  const groups = {};
  for (const a of list) { const k = A.groupOf(a.type); (groups[k] = groups[k] || []).push(a); }
  let recHtml = '';
  for (const [gk, acts] of Object.entries(groups)) {
    const cat = typeById(acts[0].type).cat;
    const maxBy = (f) => acts.reduce((b, a) => (f(a) > (b ? f(b) : -Infinity) ? a : b), null);
    const rows = [];
    const link = (a, val) => `<td><a href="#" data-a="${a.id}">${val}</a></td><td class="dt">${new Date(a.start).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: '2-digit' })}</td>`;
    if (cat === 'foot') {
      for (const D of A.BEST_DIST) {
        let best = null;
        for (const a of acts) { const t = a.stats?.best?.[D]; if (t && (!best || t < best.t)) best = { a, t }; }
        if (best) rows.push(`<tr><td>${A.BEST_LABEL[D]}</td>${link(best.a, `${G.fmtDur(best.t)} <small>(${G.fmtPace(D / best.t)}/km)</small>`)}</tr>`);
      }
      const gmax = maxBy((a) => a.stats?.gain || 0);
      if (gmax && gmax.stats.gain > 0) rows.push(`<tr><td>Maior subida</td>${link(gmax, Math.round(gmax.stats.gain) + ' m')}</tr>`);
    } else {
      const smax = maxBy((a) => a.stats?.bestSpd10 || 0);
      if (smax && smax.stats.bestSpd10) rows.push(`<tr><td>Velocidade máx. (10 s)</td>${link(smax, speedText(smax.type, smax.stats.bestSpd10).join(' '))}</tr>`);
    }
    const dmax = maxBy((a) => a.stats?.dist || 0);
    if (dmax) rows.push(`<tr><td>Maior distância</td>${link(dmax, kmOrMn(cat, dmax.stats.dist))}</tr>`);
    const tmax = maxBy((a) => a.stats?.moving || 0);
    if (tmax && tmax.stats.moving) rows.push(`<tr><td>Mais tempo</td>${link(tmax, G.fmtDur(tmax.stats.moving))}</tr>`);
    recHtml += `<h4>${h(A.GROUP_LABEL(gk))}</h4><table class="splits rec">${rows.join('')}</table>`;
  }

  const segs = await db.all('segments');
  const gear = await db.all('gear');
  const gearKm = (gr) => (gr.baseKm || 0) * 1000 + list.filter((a) => a.gearId === gr.id).reduce((x, a) => x + (a.stats?.dist || 0), 0);

  const healthHtml = await healthSection(list);
  el.innerHTML = `
    ${healthHtml}
    <h3>Metas</h3>${goalsHtml}<button id="pgGoals" class="ghost wide">🎯 Definir metas</button>
    <h3>Recordes pessoais</h3>${recHtml || '<p class="hint">Grave atividades para ver seus recordes.</p>'}
    <h3>Segmentos</h3>
    ${segs.length ? segs.map((sg) => `<button class="item" data-seg="${sg.id}"><span class="ti">⏱</span><span class="item-main"><b>${h(sg.name)}</b><small>${kmOrMn(sg.cat, sg.dist)}</small></span><span class="item-stats">›</span></button>`).join('')
      : '<p class="hint">Crie um segmento a partir de uma atividade (botão “Criar segmento”). O Trivect compara automaticamente todas as vezes em que você passar por ele.</p>'}
    <h3>Equipamentos</h3>
    ${gear.map((gr) => {
      const km = gearKm(gr) / 1000;
      const pct = gr.limitKm ? Math.min(100, (km / gr.limitKm) * 100) : 0;
      return `<button class="item gear-item" data-g="${gr.id}"><span class="ti">${gr.kind === 'barco' ? '⛵' : gr.kind === 'remo' ? '🛶' : gr.kind === 'tenis' ? '👟' : '🎒'}</span>
        <span class="item-main"><b>${h(gr.name)}${gr.retired ? ' (aposentado)' : ''}</b><small>${G.num(km, 0)} km${gr.limitKm ? ` de ${gr.limitKm} km` : ''}</small>
        ${gr.limitKm ? `<span class="bar small ${pct >= 100 ? 'over' : ''}"><span style="width:${pct}%"></span></span>` : ''}</span><span class="item-stats">›</span></button>`;
    }).join('')}
    <button id="pgGear" class="ghost wide">＋ Adicionar equipamento</button>`;
  $$('a[data-a]', el).forEach((x) => (x.onclick = (e) => { e.preventDefault(); openDetail(x.dataset.a, 'progress'); }));
  $$('.item[data-seg]', el).forEach((b) => (b.onclick = () => openSegment(b.dataset.seg)));
  $$('.gear-item', el).forEach((b) => (b.onclick = () => editGear(gear.find((x) => x.id === b.dataset.g))));
  $('#pgGear').onclick = () => editGear(null);
  $('#pgGoals').onclick = editGoals;
  bindHealth();
}

// ---------- Saúde ----------
function bars(vals, color, fmt) {
  const max = Math.max(1, ...vals.map((v) => v || 0));
  const w = 100 / vals.length;
  return `<svg viewBox="0 0 100 32" preserveAspectRatio="none" class="spark">${vals.map((v, i) => v == null ? ''
    : `<rect x="${i * w + w * 0.15}" y="${32 - (v / max) * 30}" width="${w * 0.7}" height="${(v / max) * 30}" rx="1" fill="${color}" opacity="${i === vals.length - 1 ? 1 : 0.6}"><title>${fmt(v)}</title></rect>`).join('')}</svg>`;
}
const fmtSleep = (m) => (m == null ? '—' : `${Math.floor(m / 60)}h${String(Math.round(m % 60)).padStart(2, '0')}`);

async function healthSection(list) {
  let days = [];
  try { days = await H.daily(14); } catch (e) { /* sem dados */ }
  const has = days.some((d) => d.hrN || d.sleepMin || d.steps);
  const today = days.at(-1) || {}, yest = days.at(-2) || {};
  const pick = (k) => (today[k] != null ? today[k] : yest[k]);
  const card = (label, val, sub) => `<div class="sum"><small>${label}</small><b>${val}</b><small>${sub || ''}</small></div>`;
  // carga de treino das últimas 4 semanas
  const wk0 = startOfWeek(new Date());
  const weeks = [3, 2, 1, 0].map((k) => {
    const a = wk0 - k * 7 * 86400e3, b = a + 7 * 86400e3;
    return list.filter((x) => x.start >= a && x.start < b && x.hr).reduce((q, x) => q + (x.hr.load || 0), 0);
  });
  const lastSync = await db.kvGet('healthSync');
  return `<h3>Saúde · Mi Band <small class="muted">(opcional)</small></h3>
    ${has ? `<div class="sums four">
      ${card('FC repouso', pick('rhr') != null ? `${pick('rhr')} bpm` : '—', '')}
      ${card('Sono', fmtSleep(pick('sleepMin')), 'última noite')}
      ${card('Passos', today.steps != null ? today.steps.toLocaleString('pt-BR') : '—', 'hoje')}
      ${card('SpO₂', pick('spo2') != null ? `${pick('spo2')}%` : '—', '')}
    </div>
    <div class="sparks">
      <div><small>Sono · 14 dias</small>${bars(days.map((d) => d.sleepMin), '#a66bff', fmtSleep)}</div>
      <div><small>Passos · 14 dias</small>${bars(days.map((d) => d.steps), '#4fc3a1', (v) => v.toLocaleString('pt-BR'))}</div>
      <div><small>FC repouso · 14 dias</small>${bars(days.map((d) => d.rhr), '#e5484d', (v) => v + ' bpm')}</div>
    </div>` : '<p class="hint">Ainda não há dados da Mi Band. Veja o passo a passo com imagens (botão abaixo): são 5 passos e não precisa criar atalho.</p>'}
    <label class="btn primary wide">📦 Importar exportação do Saúde<input id="hExport" type="file" hidden></label>
    <button id="hGuide" class="ghost wide">🖼 Passo a passo com imagens</button>
    <details class="adv"><summary>Opção avançada: Atalho do iOS</summary>
      <div class="row-btns">
        <button id="hPaste" class="ghost">📋 Colar do Atalho</button>
        <label class="btn ghost">⬆ Arquivo de texto<input id="hFile" type="file" hidden></label>
      </div>
      <button id="hHelp" class="ghost wide">❓ Como criar o Atalho</button>
    </details>
    ${lastSync ? `<p class="hint">Última importação: ${G.fmtDate(lastSync)} às ${G.fmtTime(lastSync)}</p>` : ''}
    <h3>Carga de treino semanal</h3>
    ${weeks.some((w) => w) ? `<div class="load">${weeks.map((w, i) => `<div><b>${w}</b><small>${i === 3 ? 'esta semana' : i === 2 ? 'semana passada' : `há ${3 - i} semanas`}</small></div>`).join('')}</div>
      <p class="hint">Minutos em cada zona de FC × número da zona (método de Edwards). Subir mais de 30% de uma semana para outra aumenta o risco de lesão.</p>`
      : '<p class="hint">Aparece quando houver atividades com dados de FC.</p>'}`;
}

function bindHealth() {
  $('#hPaste').onclick = async () => {
    let text = null;
    try { text = await navigator.clipboard.readText(); } catch (e) { /* sem permissão */ }
    if (!text || !/;|\|/.test(text)) {
      text = await ask('<b>Cole aqui os dados copiados pelo Atalho</b>', [
        { label: 'Importar', cls: 'primary', value: (m) => $('#hText', m).value }, { label: 'Cancelar', value: null }],
      '<textarea id="hText" class="text-in" rows="6" placeholder="FC;2026-12-19T08:00:00-03:00;72"></textarea>');
    }
    if (text) importHealthText(text);
  };
  $('#hFile').onchange = async (e) => { const f = e.target.files[0]; if (f) importHealthText(await f.text()); };
  $('#hHelp').onclick = shortcutHelp;
  $('#hGuide').onclick = showGuide;
  $('#hExport').onchange = (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importExportFile(f); };
}

function showGuide() {
  const f = openFull(`<div class="full-head"><b>Dados da Mi Band no Trivect</b><small>Mi Band → Mi Fitness → Saúde → arquivo → Trivect</small></div>
    <div class="scroll-pad">${guideHtml()}</div>
    <div class="full-foot"><button id="gdClose" class="primary">Entendi</button></div>`);
  $('#gdClose').onclick = f.close;
}

async function importExportFile(file) {
  if (!/\.(zip|xml)$/i.test(file.name)) {
    toast('Escolha o arquivo exportação.zip (ou export.zip) que o app Saúde criou.', null, 5000); return;
  }
  const first = !(await db.kvGet('healthSync'));
  const days = await ask(`<b>Importar quais dados?</b><br><small>${h(file.name)} · ${G.num(file.size / 1048576, 1)} MB</small>`, [
    { label: 'Últimos 30 dias', value: 30, cls: first ? '' : 'primary' },
    { label: 'Últimos 90 dias', value: 90 },
    { label: 'Último ano', value: 365, cls: first ? 'primary' : '' },
    { label: 'Tudo', value: 36500 },
    { label: 'Cancelar', value: null }]);
  if (!days) return;
  const ctl = new AbortController();
  const m = $('#modal');
  m.innerHTML = `<div class="sheet"><div class="sheet-msg"><b>Lendo os dados do Saúde…</b><br><small>Não feche o Trivect. Arquivos grandes levam alguns minutos.</small></div>
    <div class="bar"><div id="impBar" style="width:0%"></div></div><p class="hint" id="impTxt">0%</p>
    <div class="sheet-btns"><button id="impCancel">Cancelar</button></div></div>`;
  m.hidden = false;
  $('#impCancel').onclick = () => ctl.abort();
  let wl = null;
  try { wl = await navigator.wakeLock?.request('screen'); } catch (e) { /* ignora */ }
  let last = 0;
  try {
    const sinceMs = Date.now() - days * 86400e3;
    const r = await importHealthExport(file, { sinceMs, signal: ctl.signal, onProgress: (f, n) => {
      const now = performance.now(); if (now - last < 250) return; last = now;
      $('#impBar').style.width = `${Math.round(f * 100)}%`;
      $('#impTxt').textContent = `${Math.round(f * 100)}% · ${n.toLocaleString('pt-BR')} medições encontradas`;
    } });
    m.hidden = true; m.innerHTML = '';
    if (!r.total) { toast('O arquivo não tem dados de FC, sono ou passos nesse período. Confira se o Mi Fitness está enviando para o Saúde (passo 1 do guia).', null, 7000); return; }
    await db.kvSet('healthSync', Date.now());
    const names = { hr: 'FC', rhr: 'FC repouso', sleep: 'sono', steps: 'passos', spo2: 'SpO₂', kcal: 'calorias', weight: 'peso' };
    toast(`Importado: ${Object.entries(r.counts).map(([k, v]) => `${v.toLocaleString('pt-BR')} de ${names[k]}`).join(', ')}.`, null, 7000);
    const list = await db.listSummaries();
    await refreshHr(list.filter((a) => (a.end || a.start) >= r.t0 - 60e3 && a.start <= r.t1 + 60e3).map((a) => a.id));
    if (currentTab === 'progress') renderProgress();
  } catch (err) {
    m.hidden = true; m.innerHTML = '';
    toast('Não foi possível importar: ' + err.message, null, 6000);
  } finally { try { wl && wl.release(); } catch (e) { /* ignora */ } }
}

async function importHealthText(text) {
  const { samples, bad } = H.parseText(text);
  if (!samples.length) { toast('Não encontrei dados válidos. Veja o formato em “Como criar o Atalho”.', null, 5000); return; }
  const r = await H.importSamples(samples);
  await db.kvSet('healthSync', Date.now());
  const counts = samples.reduce((m, x) => ((m[x.type] = (m[x.type] || 0) + 1), m), {});
  const names = { hr: 'FC', rhr: 'FC repouso', sleep: 'sono', steps: 'passos', spo2: 'SpO₂', kcal: 'calorias', weight: 'peso' };
  toast(`Importado: ${Object.entries(counts).map(([k, v]) => `${v} de ${names[k]}`).join(', ')}${bad ? ` (${bad} linha(s) ignorada(s))` : ''}.`, null, 6000);
  // atualiza a FC das atividades desse período
  const list = await db.listSummaries();
  await refreshHr(list.filter((a) => (a.end || a.start) >= r.t0 - 60e3 && a.start <= r.t1 + 60e3).map((a) => a.id));
  if (currentTab === 'progress') renderProgress();
}

function shortcutHelp() {
  const f = openFull(`
    <div class="full-head"><b>Atalho “Trivect Saúde”</b><small>Você cria uma vez; depois leva 10 segundos para sincronizar.</small></div>
    <div class="scroll-pad help">
      <p><b>Antes:</b> no Mi Fitness, vá em <b>Perfil → Dados de terceiros → Saúde</b> e ligue Frequência cardíaca, Sono e Passos.</p>
      <ol>
        <li>Abra o app <b>Atalhos</b>, toque em <b>+</b> e dê o nome <b>Trivect Saúde</b>.</li>
        <li>Adicione a ação <b>Encontrar Amostras de Saúde</b>. Tipo: <b>Frequência Cardíaca</b>. Adicione o filtro <b>Data de Início</b> · <b>está nos últimos</b> · <b>2 dias</b>. Ordenar por <b>Data de Início</b>. Limite desligado.</li>
        <li>Adicione <b>Repetir com Cada</b> (com as Amostras de Saúde). Dentro dela, adicione <b>Texto</b> e monte:<br>
          <code>FC;</code> + variável <b>Item Repetido</b> (toque nela → <b>Data de Início</b> → formato <b>ISO 8601</b>, com hora) + <code>;</code> + <b>Item Repetido → Valor</b></li>
        <li>Ainda dentro da repetição, adicione <b>Adicionar à Variável</b> com o nome <b>Dados</b>.</li>
        <li>Repita os passos 2 a 4 para:<br>
          <b>Análise do Sono</b> (últimos 2 dias): <code>SONO;</code>Data de Início<code>;</code>Data de Término<code>;</code>Valor<br>
          <b>Passos</b> (último 1 dia): <code>PASSOS;</code>Data de Início<code>;</code>Data de Término<code>;</code>Valor<code>;</code>Fonte<br>
          Opcionais: <b>Frequência Cardíaca em Repouso</b> → <code>FCR;</code>Data de Início<code>;</code>Valor · <b>Saturação de Oxigênio</b> → <code>SPO2;</code>Data de Início<code>;</code>Valor</li>
        <li>No final (fora das repetições): <b>Copiar para Área de Transferência</b> → <b>Dados</b>.</li>
      </ol>
      <p><b>Para usar:</b> abra o Mi Fitness para a band sincronizar, rode o atalho, abra o Trivect → Progresso → <b>Colar do Atalho</b>. Na primeira vez, o iPhone pede para permitir o acesso ao Saúde e para colar.</p>
      <p><b>Cada linha deve ficar assim:</b></p>
      <pre>FC;2026-12-19T07:42:10-03:00;96
SONO;2026-12-18T23:10:00-03:00;2026-12-19T06:40:00-03:00;Dormindo
PASSOS;2026-12-19T08:00:00-03:00;2026-12-19T09:00:00-03:00;1532;Mi Fitness</pre>
      <p class="hint">Dica: na primeira vez, troque “2 dias” por “30 dias” para trazer o histórico. Pode demorar um pouco; não tem problema rodar de novo, o Trivect ignora repetidos.</p>
    </div>
    <div class="full-foot"><button id="hhClose" class="primary">Entendi</button></div>`);
  $('#hhClose').onclick = f.close;
}

async function editGoals() {
  const g = S.goals;
  const inp = (id, label, v, unit) => `<label class="row"><span>${label}</span><span class="inl"><input id="${id}" type="number" inputmode="decimal" min="0" value="${v || ''}" class="num-in"> ${unit}</span></label>`;
  const r = await ask('<b>Metas</b> (deixe vazio para não usar)', [
    { label: 'Salvar', cls: 'primary', value: (m) => ({ weekFoot: +$('#gWF', m).value || 0, monthFoot: +$('#gMF', m).value || 0, weekWater: +$('#gWW', m).value || 0, monthWater: +$('#gMW', m).value || 0 }) },
    { label: 'Cancelar', value: null }],
  inp('gWF', 'Semana a pé', g.weekFoot, 'km') + inp('gMF', 'Mês a pé', g.monthFoot, 'km') + inp('gWW', 'Semana na água', g.weekWater, 'mn') + inp('gMW', 'Mês na água', g.monthWater, 'mn'));
  if (r) { S.goals = r; saveSettings(); renderProgress(); }
}

async function editGear(gr) {
  const isNew = !gr;
  gr = gr || { id: db.uid('g'), name: '', kind: 'tenis', defaultFor: [], limitKm: 700, baseKm: 0, retired: false };
  const kinds = { tenis: 'Tênis', barco: 'Barco', remo: 'Remo / caiaque', outro: 'Outro' };
  const r = await ask(`<b>${isNew ? 'Novo equipamento' : 'Editar equipamento'}</b>`, [
    { label: 'Salvar', cls: 'primary', value: (m) => ({
      name: $('#grName', m).value.trim(), kind: $('#grKind', m).value, limitKm: +$('#grLim', m).value || 0, baseKm: +$('#grBase', m).value || 0,
      retired: $('#grRet', m).checked, defaultFor: $$('.grType:checked', m).map((x) => x.value) }) },
    ...(isNew ? [] : [{ label: 'Excluir', cls: 'danger', value: 'del' }]),
    { label: 'Cancelar', value: null }],
  `<input id="grName" class="text-in" placeholder="Nome (ex.: Tênis de trilha)" value="${h(gr.name)}">
   <label class="row"><span>Tipo</span><select id="grKind">${Object.entries(kinds).map(([k, v]) => `<option value="${k}" ${k === gr.kind ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
   <label class="row"><span>Limite de uso<small>Aviso de troca</small></span><span class="inl"><input id="grLim" type="number" class="num-in" value="${gr.limitKm || ''}"> km</span></label>
   <label class="row"><span>Já usado antes<small>Distância anterior ao Trivect</small></span><span class="inl"><input id="grBase" type="number" class="num-in" value="${gr.baseKm || ''}"> km</span></label>
   <p class="hint">Usar automaticamente em:</p>
   <div class="checks">${TYPES.map((t) => `<label><input type="checkbox" class="grType" value="${t.id}" ${gr.defaultFor.includes(t.id) ? 'checked' : ''}> ${t.icon} ${h(t.label)}</label>`).join('')}</div>
   <label class="row"><span>Aposentado</span><input id="grRet" type="checkbox" class="switch" ${gr.retired ? 'checked' : ''}></label>`);
  if (r === 'del') { await db.del('gear', gr.id); renderProgress(); return; }
  if (!r) return;
  if (!r.name) { toast('Dê um nome ao equipamento.'); return; }
  await db.put('gear', { ...gr, ...r });
  renderProgress();
}

// ======================================================================
// MAPA: mapa de calor, fotos/pontos e rotas
// ======================================================================
let bigMap = null;
async function renderMapTab() {
  const el = $('#view-map');
  const F = S.mapFilter;
  const routes = (await db.all('routes')).sort((a, b) => b.createdAt - a.createdAt);
  el.innerHTML = `
    <div class="chips">
      ${[['foot', '🚶 A pé'], ['water', '⛵ Água'], ['markers', '📷 Fotos e pontos'], ['routes', '🧭 Rotas']].map(([k, l]) => `<button data-f="${k}" class="chip ${F[k] ? 'on' : ''}">${l}</button>`).join('')}
    </div>
    <div class="map-wrap"><div id="bigMap" class="map xl"></div></div>
    <div class="row-btns">
      <button id="mpPlan" class="primary">＋ Planejar rota</button>
      <label class="btn ghost">⬆ Importar rota<input id="mpGpx" type="file" multiple hidden></label>
      <label class="btn ghost">📷 Fotos no mapa<input id="mpPhotos" type="file" accept="image/*" multiple hidden></label>
    </div>
    <h3>Rotas</h3>
    ${routes.length ? routes.map((r) => `<button class="item" data-r="${r.id}"><span class="ti">🧭</span><span class="item-main"><b>${h(r.name)}</b>
      <small>${G.num(r.dist / 1000, 1)} km${r.gain ? ` · ${Math.round(r.gain)} m de subida` : ''}${r.offline ? ' · mapa offline ✓' : ''}</small></span><span class="item-stats">›</span></button>`).join('')
      : '<p class="hint">Nenhuma rota. Planeje uma tocando no mapa, importe um GPX (por exemplo, do Wikiloc) ou salve uma atividade como rota.</p>'}`;
  if (bigMap) { bigMap.remove(); bigMap = null; }
  bigMap = makeMap($('#bigMap'), { preferCanvas: true });
  const bounds = L.latLngBounds([]);
  const renderer = L.canvas({ padding: 0.5 });
  const list = await db.listSummaries();
  for (const a of list) {
    const cat = typeById(a.type).cat;
    if (!F[cat] || !a.track || a.track.length < 2) continue;
    const line = L.polyline(a.track, { renderer, color: cat === 'water' ? '#1e90ff' : '#ff6b35', weight: 3, opacity: 0.35 }).addTo(bigMap);
    line.on('click', () => openDetail(a.id, 'map'));
    bounds.extend(line.getBounds());
  }
  if (F.routes) for (const r of routes) {
    const line = L.polyline(r.points.map(ll), { color: '#a66bff', weight: 4, opacity: 0.8, dashArray: '6 6' }).addTo(bigMap);
    line.on('click', () => openRoute(r.id));
    bounds.extend(line.getBounds());
  }
  if (F.markers) {
    const ms = await db.all('markers');
    addMarkersTo(bigMap, ms, renderMapTab);
    for (const m of ms) if (m.lat != null) bounds.extend([m.lat, m.lon]);
  }
  setTimeout(() => {
    if (!bigMap) return;
    bigMap.invalidateSize();
    if (bounds.isValid()) bigMap.fitBounds(bounds, { padding: [20, 20], maxZoom: 15 });
    else bigMap.setView(rec.lastFix ? [rec.lastFix.lat, rec.lastFix.lon] : [-15.8, -47.9], rec.lastFix ? 13 : 4);
  }, 60);
  $$('.chip', el).forEach((b) => (b.onclick = () => { S.mapFilter[b.dataset.f] = !S.mapFilter[b.dataset.f]; saveSettings(); renderMapTab(); }));
  $$('.item[data-r]', el).forEach((b) => (b.onclick = () => openRoute(b.dataset.r)));
  $('#mpPlan').onclick = planRoute;
  $('#mpGpx').onchange = async (e) => {
    let n = 0;
    for (const f of e.target.files) {
      try { const g = G.parseGPX(await f.text()); await db.put('routes', RT.makeRoute(g.name, g.points, 'gpx')); n++; }
      catch (err) { toast(`${f.name}: ${err.message}`, null, 5000); }
    }
    if (n) toast(`${n} rota(s) importada(s).`);
    renderMapTab();
  };
  $('#mpPhotos').onchange = async (e) => { const files = [...e.target.files]; if (files.length && (await addPhotos(files, null))) renderMapTab(); };
}

// ---------- Planejar rota ----------
function planRoute() {
  const pts = [];
  const f = openFull(`
    <div class="full-head"><b>Planejar rota</b><small>Toque no mapa para adicionar pontos. As retas entre os pontos não seguem as trilhas, então coloque pontos nas curvas.</small></div>
    <div id="planMap" class="full-map"></div>
    <div class="plan-info" id="planInfo">0 pontos · 0,0 km</div>
    <div class="full-foot wrap">
      <button id="plUndo" class="ghost">↶ Desfazer</button><button id="plClear" class="ghost">Limpar</button>
      <button id="plCancel" class="ghost">Cancelar</button><button id="plSave" class="primary">Salvar</button></div>`);
  const m = makeMap($('#planMap'));
  const c = rec.lastFix;
  m.setView(c ? [c.lat, c.lon] : [-15.8, -47.9], c ? 14 : 4);
  if (!c && navigator.geolocation) navigator.geolocation.getCurrentPosition((p) => m.setView([p.coords.latitude, p.coords.longitude], 14), () => {}, { timeout: 8000 });
  const line = L.polyline([], { color: '#a66bff', weight: 5 }).addTo(m);
  const dots = L.layerGroup().addTo(m);
  const redraw = () => {
    line.setLatLngs(pts.map(ll)); dots.clearLayers();
    pts.forEach((p, i) => L.circleMarker(ll(p), { radius: i === 0 || i === pts.length - 1 ? 7 : 4, color: '#fff', weight: 2, fillColor: i === 0 ? '#2ecc71' : '#a66bff', fillOpacity: 1 }).addTo(dots));
    $('#planInfo').textContent = `${pts.length} pontos · ${G.num(RT.routeStats(pts).dist / 1000, 2)} km`;
  };
  setTimeout(() => m.invalidateSize(), 50);
  m.on('click', (e) => { pts.push({ lat: e.latlng.lat, lon: e.latlng.lng, alt: null }); redraw(); });
  $('#plUndo').onclick = () => { pts.pop(); redraw(); };
  $('#plClear').onclick = () => { pts.length = 0; redraw(); };
  $('#plCancel').onclick = () => { m.remove(); f.close(); };
  $('#plSave').onclick = async () => {
    if (pts.length < 2) { toast('Adicione pelo menos 2 pontos.'); return; }
    const name = await prompt('Nome da rota', `Rota de ${G.fmtDate(Date.now())}`);
    if (!name) return;
    // adensa a linha (um ponto a cada ~30 m) para o perfil de altitude e a navegação
    const dense = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], b = pts[i + 1], n = Math.max(1, Math.ceil(G.dist(a, b) / 30));
      for (let k = 0; k < n; k++) dense.push({ lat: a.lat + (b.lat - a.lat) * k / n, lon: a.lon + (b.lon - a.lon) * k / n, alt: null });
    }
    dense.push({ ...pts.at(-1) });
    try { const el = await RT.demElevations(dense); dense.forEach((p, i) => (p.alt = el[i])); }
    catch (e) { toast('Rota salva sem altitude (sem internet).', null, 4000); }
    const r = RT.makeRoute(name, dense, 'plan');
    await db.put('routes', r);
    m.remove(); f.close(); renderMapTab(); openRoute(r.id);
  };
}

// ---------- Detalhe da rota ----------
let routeMap = null;
async function openRoute(id) {
  const r = await db.get('routes', id);
  if (!r) return;
  show('route', 'Rota');
  const el = $('#view-route');
  const hasAlt = r.points.some((p) => p.alt != null);
  el.innerHTML = `
    <input id="rName" class="title-input" value="${h(r.name)}">
    <div class="meta">${{ gpx: 'Importada de GPX', plan: 'Planejada no Trivect', activity: 'Criada a partir de uma atividade' }[r.source] || ''}</div>
    <div class="map-wrap"><div id="routeMap" class="map tall"></div></div>
    <div class="stats-grid">
      <div class="stat"><small>Distância</small><b>${G.num(r.dist / 1000, 2)} km</b></div>
      <div class="stat"><small>Subida / descida</small><b>${hasAlt ? `${Math.round(r.gain)} / ${Math.round(r.loss)} m` : '—'}</b></div>
      <div class="stat"><small>Tempo estimado a pé</small><b>${G.fmtDur(naismith(r))}</b></div>
      <div class="stat"><small>Mapa offline</small><b>${r.offline ? 'baixado ✓' : 'não'}</b></div>
    </div>
    ${hasAlt ? '<canvas id="rChart" class="chart" style="margin-top:12px"></canvas>' : ''}
    <button id="rFollow" class="primary big">🧭 Seguir esta rota</button>
    <div class="row-btns">
      <button id="rOffline" class="ghost">⬇ Baixar mapa offline</button>
      <button id="rRev" class="ghost">⇄ Inverter</button>
      <button id="rAlt" class="ghost">⛰ Altitude do terreno</button>
      <button id="rGpx" class="ghost">⬇ Exportar GPX</button>
      <button id="rDel" class="danger">Excluir</button>
    </div>`;
  if (routeMap) { routeMap.remove(); routeMap = null; }
  routeMap = makeMap($('#routeMap'));
  const line = L.polyline(r.points.map(ll), { color: '#a66bff', weight: 5 }).addTo(routeMap);
  L.circleMarker(ll(r.points[0]), { radius: 7, color: '#fff', weight: 2, fillColor: '#2ecc71', fillOpacity: 1 }).addTo(routeMap);
  L.circleMarker(ll(r.points.at(-1)), { radius: 7, color: '#fff', weight: 2, fillColor: '#e74c3c', fillOpacity: 1 }).addTo(routeMap);
  setTimeout(() => { if (!routeMap) return; routeMap.invalidateSize(); routeMap.fitBounds(line.getBounds(), { padding: [24, 24] }); }, 60);
  if (hasAlt) {
    const cum = RT.routeStats(r.points).cum.map((x) => x / 1000);
    drawChart($('#rChart'), cum, G.smoothAlt(r.points, 1), '#a66bff', 'm', 'km');
  }
  $('#rName').onchange = async (e) => { r.name = e.target.value.trim() || r.name; await db.put('routes', r); toast('Nome salvo.'); };
  $('#rFollow').onclick = () => { S.followRouteId = r.id; saveSettings(); show('record'); toast(`Rota “${r.name}” selecionada. Escolha a atividade e toque em Iniciar.`, null, 5000); };
  $('#rRev').onclick = async () => { const rv = RT.reverseRoute(r); await db.put('routes', rv); openRoute(rv.id); toast('Rota invertida criada.'); };
  $('#rGpx').onclick = () => shareFile(G.toGPX({ name: r.name, type: 'rota', points: r.points.map((p) => ({ ...p, t: null, s: 0 })) }), `${safeName(r.name)}.gpx`, 'application/gpx+xml');
  $('#rAlt').onclick = async () => {
    toast('Buscando altitude do terreno…', null, 8000);
    try { const elv = await RT.demElevations(r.points); r.points.forEach((p, i) => (p.alt = elv[i])); const st = RT.routeStats(r.points); r.gain = st.gain; r.loss = st.loss; await db.put('routes', r); openRoute(r.id); toast('Altitude atualizada.'); }
    catch (e) { toast('Não foi possível: verifique a internet.'); }
  };
  $('#rOffline').onclick = () => downloadOffline(r);
  $('#rDel').onclick = async () => {
    const ok = await ask(`Excluir a rota “${h(r.name)}”?`, [{ label: 'Excluir', value: true, cls: 'danger' }, { label: 'Cancelar', value: false }]);
    if (ok) { await db.del('routes', r.id); if (S.followRouteId === r.id) { S.followRouteId = null; saveSettings(); } show('map'); }
  };
}

// Regra de Naismith (5 km/h + 1 h a cada 600 m de subida)
const naismith = (r) => r.dist / (5000 / 3600) + (r.gain || 0) / 600 * 3600;

async function downloadOffline(r) {
  const layer = S.baseLayer in TILE_URL ? S.baseLayer : 'topo';
  let zMax = 16;
  let tiles = RT.corridorTiles(r.points, 12, zMax);
  while (tiles.length > 2500 && zMax > 14) { zMax--; tiles = RT.corridorTiles(r.points, 12, zMax); }
  const mb = (tiles.length * (layer === 'sat' ? 25 : 18)) / 1024;
  const ok = await ask(`<b>Baixar mapa offline</b><br><br>Mapa <b>${LAYER_NAMES[layer]}</b> ao longo da rota, até o zoom ${zMax}: cerca de ${tiles.length} blocos (~${G.num(mb, 0)} MB).<br><br>Use Wi-Fi. Para trocar o tipo de mapa, mude a camada em qualquer mapa e volte aqui.<br><br><small>Os servidores de mapas gratuitos pedem uso moderado, por isso o download é limitado ao entorno da rota.</small>`,
    [{ label: 'Baixar', value: true, cls: 'primary' }, { label: 'Cancelar', value: false }]);
  if (!ok) return;
  const ctl = new AbortController();
  const bar = $('#toast');
  const res = await RT.prefetchTiles(tiles, TILE_URL[layer], (d, n) => {
    bar.hidden = false; bar.textContent = `Baixando mapa offline… ${Math.round((d / n) * 100)}% (toque para cancelar)`;
    bar.onclick = () => ctl.abort(); clearTimeout(toastTimer);
  }, ctl.signal);
  bar.hidden = true;
  if (!ctl.signal.aborted && res.failed < tiles.length * 0.2) { r.offline = layer; await db.put('routes', r); }
  toast(ctl.signal.aborted ? 'Download cancelado.' : `Mapa offline pronto${res.failed ? ` (${res.failed} blocos falharam)` : ''}.`, null, 5000);
  if (currentTab === 'route') openRoute(r.id);
}

// ======================================================================
// AJUSTES
// ======================================================================
async function renderSettings() {
  const el = $('#view-settings');
  let storage = '';
  try {
    if (navigator.storage?.estimate) {
      const e = await navigator.storage.estimate();
      storage = `${G.num((e.usage || 0) / 1048576, 1)} MB usados`;
    }
  } catch (e) { /* ignora */ }
  let persisted = false;
  try { persisted = await navigator.storage?.persisted?.(); } catch (e) { /* ignora */ }
  el.innerHTML = `
    <h3>Gravação</h3>
    <label class="row"><span>Pausa automática<small>Só para atividades a pé</small></span><input type="checkbox" id="sAuto" class="switch" ${S.autoPause ? 'checked' : ''}></label>
    <label class="row"><span>Avisos por voz<small>A cada km/milha e ao sair da rota</small></span><input type="checkbox" id="sVoice" class="switch" ${S.voice ? 'checked' : ''}></label>
    <label class="row"><span>Precisão mínima do GPS<small>Pontos piores que isso são ignorados</small></span>
      <select id="sAcc">${[15, 20, 30, 50].map((v) => `<option value="${v}" ${S.maxAcc === v ? 'selected' : ''}>${v} m</option>`).join('')}</select></label>
    <h3>Identificação automática</h3>
    <label class="row"><span>Identificar a atividade<small>Caminhada, corrida e intervalado, ao vivo e no final</small></span><input type="checkbox" id="sDetect" class="switch" ${S.detect ? 'checked' : ''}></label>
    <label class="row"><span>Perguntar por voz<small>Bipe, pergunta falada e resposta por voz. Desligado: só bipe e cartão na tela</small></span><input type="checkbox" id="sVoiceQ" class="switch" ${S.voiceQ ? 'checked' : ''}></label>
    <button id="sTestQ" class="ghost wide">🎤 Testar pergunta por voz</button>
    <div id="sQHost"></div>

    <h3>Perfil (para zonas de FC)</h3>
    <label class="row"><span>Idade</span><input id="sAge" type="number" inputmode="numeric" class="num-in" value="${S.age || ''}"></label>
    <label class="row"><span>FC máxima<small>Vazio: estimada pela idade (${H.hrMaxFrom({ age: S.age })} bpm)</small></span><input id="sHrMax" type="number" inputmode="numeric" class="num-in" value="${S.hrMax || ''}"></label>

    <h3>Testes</h3>
    <button id="sTestGps" class="ghost wide">📡 Testar GPS e tela acesa</button>
    <button id="sTestVoice" class="ghost wide">🔊 Testar voz e bipe</button>

    <h3>Dados</h3>
    <p class="hint">Tudo fica guardado só neste iPhone. ${h(storage)}${persisted ? ' · armazenamento protegido ✓' : ''}</p>
    <label class="row"><span>Incluir fotos no backup<small>O arquivo fica bem maior</small></span><input type="checkbox" id="sBkPhotos" class="switch"></label>
    <button id="sBackup" class="ghost wide">⬇ Exportar backup completo</button>
    <label class="btn ghost wide">⬆ Restaurar backup<input id="sRestore" type="file" hidden></label>

    <h3>Sobre</h3>
    <label class="row"><span>Versão instalada<small>Fase 5: vídeo 3D, náutica, segurança, biometria e Giro 360</small></span><b>${VERSION}</b></label>
    <button id="sUpdate" class="ghost wide">🔄 Procurar atualização</button>
    <p class="hint">
    ${isStandalone() ? 'Instalado na Tela de Início ✓' : 'Rodando no navegador: instale na Tela de Início para usar como app.'}<br>
    Mapas: © OpenStreetMap, OpenTopoMap, Esri · Altitude: Open-Meteo · 360: Pannellum.</p>`;
  $('#sAuto').onchange = (e) => { S.autoPause = e.target.checked; saveSettings(); };
  $('#sVoice').onchange = (e) => { S.voice = e.target.checked; saveSettings(); };
  $('#sAcc').onchange = (e) => { S.maxAcc = +e.target.value; saveSettings(); };
  $('#sTestVoice').onclick = () => { voice.unlock(); voice.beep(2); setTimeout(() => voice.say('Olá! Este é o Trivect. Um quilômetro. Tempo 6 minutos e 10 segundos.'), 600); };
  $('#sTestGps').onclick = testGps;
  $('#sUpdate').onclick = checkForUpdate;
  $('#sDetect').onchange = (e) => { S.detect = e.target.checked; saveSettings(); };
  $('#sVoiceQ').onchange = (e) => { S.voiceQ = e.target.checked; saveSettings(); };
  $('#sAge').onchange = (e) => { S.age = +e.target.value || null; saveSettings(); renderSettings(); };
  $('#sHrMax').onchange = (e) => { S.hrMax = +e.target.value || null; saveSettings(); };
  $('#sTestQ').onclick = async () => {
    voice.unlock();
    const ans = await AV.askQuestion({ text: 'Teste: você está gostando do Trivect?', speak: 'Teste do Trivect. Você está me ouvindo? Responda sim ou não.',
      options: [{ label: 'Sim', value: 'yes' }, { label: 'Não', value: 'no' }], timeoutMs: 60e3 }, { voiceOn: true, hosts: [$('#sQHost')] });
    toast(ans === 'yes' ? 'Resposta: sim ✓' : ans === 'no' ? 'Resposta: não ✓' : 'Sem resposta.');
  };
  $('#sBackup').onclick = () => exportBackup($('#sBkPhotos').checked);
  $('#sRestore').onchange = async (e) => { const f = e.target.files[0]; if (f) restoreBackup(f); };
}

const blobToData = (b) => new Promise((res) => { const r = new FileReader(); r.onload = () => res(r.result); r.readAsDataURL(b); });
const dataToBlob = async (d) => (await fetch(d)).blob();

async function exportBackup(withPhotos) {
  toast('Preparando backup…', null, 10000);
  const markers = [];
  for (const m of await db.all('markers')) {
    const o = { ...m };
    if (withPhotos && m.blob) { o.blob = await blobToData(m.blob); o.thumb = m.thumb ? await blobToData(m.thumb) : null; }
    else { delete o.blob; delete o.thumb; }
    markers.push(o);
  }
  const data = JSON.stringify({ app: 'trivect', version: VERSION, exportedAt: new Date().toISOString(),
    activities: await db.getAllActivities(), routes: await db.all('routes'), segments: await db.all('segments'), gear: await db.all('gear'),
    markers, settings: S });
  $('#toast').hidden = true;
  shareFile(data, `trivect-backup-${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
}

async function restoreBackup(f) {
  try {
    const data = JSON.parse(await f.text());
    if (data.app !== 'trivect' || !Array.isArray(data.activities)) throw new Error('não é um backup do Trivect');
    for (const a of data.activities) { if (!a.stats || !a.track) summarize(a); await db.saveActivity(a); }
    for (const r of data.routes || []) await db.put('routes', r);
    for (const s of data.segments || []) await db.put('segments', s);
    for (const g of data.gear || []) await db.put('gear', g);
    for (const m of data.markers || []) {
      const o = { ...m };
      if (typeof o.blob === 'string') o.blob = await dataToBlob(o.blob);
      if (typeof o.thumb === 'string') o.thumb = await dataToBlob(o.thumb);
      const cur = await db.get('markers', o.id);
      if (cur && cur.blob && !o.blob) { o.blob = cur.blob; o.thumb = cur.thumb; }
      await db.put('markers', o);
    }
    toast(`Backup restaurado: ${data.activities.length} atividade(s).`, null, 5000);
  } catch (err) { toast('Erro ao restaurar: ' + err.message, null, 5000); }
}

function testGps() {
  if (rec.state !== 'idle') { toast('Finalize a gravação antes de testar.'); return; }
  let wid = null, wl = null, n = 0;
  const body = `<div class="test">
      <p>Leituras: <b id="tN">0</b></p>
      <p>Precisão: <b id="tAcc">—</b></p>
      <p>Altitude: <b id="tAlt">—</b></p>
      <p>Velocidade do GPS: <b id="tSpd">—</b></p>
      <p>Tela acesa (Wake Lock): <b id="tWl">testando…</b></p>
      <p>Instalado na Tela de Início: <b>${isStandalone() ? 'sim ✓' : 'não'}</b></p>
      <p class="hint">Deixe esta janela aberta uns 30 s ao ar livre. Abaixo de 10 m é ótimo; até 30 m dá para gravar.</p></div>`;
  ask('<b>Teste do GPS</b>', [{ label: 'Fechar', value: true, cls: 'primary' }], body).then(() => {
    if (wid != null) navigator.geolocation.clearWatch(wid);
    try { wl && wl.release(); } catch (e) { /* ignora */ }
  });
  (async () => {
    try { wl = await navigator.wakeLock.request('screen'); $('#tWl').textContent = 'funciona ✓'; }
    catch (e) { const el = $('#tWl'); if (el) el.textContent = 'não suportado (atualize o iOS)'; }
  })();
  if (!navigator.geolocation) { $('#tAcc').textContent = 'GPS indisponível'; return; }
  wid = navigator.geolocation.watchPosition((p) => {
    n++;
    const q = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    q('#tN', n);
    q('#tAcc', `± ${Math.round(p.coords.accuracy)} m`);
    q('#tAlt', p.coords.altitude != null ? `${Math.round(p.coords.altitude)} m (± ${Math.round(p.coords.altitudeAccuracy || 0)} m)` : 'não informada');
    q('#tSpd', p.coords.speed != null && p.coords.speed >= 0 ? `${G.num(p.coords.speed * 3.6, 1)} km/h` : 'parado/indisponível');
  }, (err) => {
    const el = $('#tAcc');
    if (el) el.textContent = err.code === 1 ? 'permissão negada (veja Ajustes do iPhone → Localização → Sites do Safari)' : `erro ${err.code}: ${err.message}`;
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}

// ======================================================================
// INÍCIO
// ======================================================================
// Atividades da Fase 1 ganham melhores marcas e trilha simplificada
async function migrate() {
  try {
    if (await db.kvGet('migr2')) return;
    const list = await db.listSummaries();
    for (const s of list) {
      if (s.track && s.stats && s.stats.best) continue;
      const a = await db.getActivity(s.id);
      if (a) { summarize(a); await db.saveActivity(a); }
    }
    await db.kvSet('migr2', true);
  } catch (e) { /* tenta de novo na próxima abertura */ }
}

async function boot() {
  await renderIdle();
  recMode();
  db.requestPersist();
  migrate();
  try {
    const snap = await db.kvGet('current');
    if (snap && snap.points && snap.start) {
      const [d, du] = distText(snap.type, snap.dist || 0);
      const r = await ask(`<b>Encontrei uma gravação interrompida.</b><br>${h(typeById(snap.type).label)} iniciada às ${G.fmtTime(snap.start)}, com ${d} ${du}.`, [
        { label: 'Continuar gravando', value: 'resume', cls: 'primary' },
        { label: 'Salvar como está', value: 'save' },
        { label: 'Descartar', value: 'discard', cls: 'danger' },
      ]);
      if (r === 'resume') { voice.unlock(); rec.restore(snap); await setupNav(); setupLive(); rec.resume(); }
      else if (r === 'save') {
        rec.restore(snap); const act = rec.finish();
        if (act.points.length >= 2) { await saveNewActivity(act); openDetail(act.id); }
        afterRecording();
      } else { await db.kvDel('current'); }
    }
  } catch (e) { /* sem gravação pendente */ }
}

// Service worker: funciona offline e se atualiza sozinho
let swReg = null;
async function applyUpdate(w) {
  if (!w || rec.state !== 'idle') return false;
  try { if (await db.kvGet('current')) return false; } catch (e) { /* ignora */ } // gravação interrompida esperando
  w.postMessage('skipWaiting');
  return true;
}
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    swReg = reg;
    // versão nova já baixada: aplica ao abrir o app, se não houver gravação
    if (reg.waiting && navigator.serviceWorker.controller) applyUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (nw) nw.addEventListener('statechange', async () => {
        if (nw.state !== 'installed' || !navigator.serviceWorker.controller) return;
        // logo depois de abrir o app: aplica direto; no meio do uso: avisa
        if (performance.now() < 15000 && await applyUpdate(nw)) return;
        if (rec.state === 'idle') toast('Nova versão do Trivect disponível. Toque aqui para atualizar.', () => applyUpdate(nw), 15000);
      });
    });
    reg.update().catch(() => {});
  }).catch(() => {});
  // ao voltar para o app, procura versão nova
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && swReg && rec.state === 'idle') swReg.update().catch(() => {}); });
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
}

async function checkForUpdate() {
  if (!swReg) { toast('Atualização automática indisponível neste navegador.'); return; }
  toast('Procurando atualização…', null, 8000);
  try { await swReg.update(); } catch (e) { toast('Sem internet para procurar atualização.'); return; }
  const w = swReg.waiting || swReg.installing;
  if (!w) { toast(`Você já está na versão mais recente (${VERSION}).`); return; }
  const go = async () => { if (!(await applyUpdate(swReg.waiting))) toast('Finalize a gravação antes de atualizar.'); };
  if (swReg.waiting) go(); else w.addEventListener('statechange', () => { if (w.state === 'installed') go(); });
}

window.addEventListener('resize', () => { if (currentTab === 'detail' && detailAct) drawDetailChart(); });
boot();
