// Trivect — interface principal (Fase 1)
import * as db from './db.js';
import { TYPES, typeById, splitLenFor } from './types.js';
import * as G from './geo.js';
import { Recorder } from './recorder.js';
import * as voice from './voice.js';

const VERSION = '0.1.0';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------- Ajustes ----------
const DEF = { autoPause: true, voice: true, maxAcc: 30, lastType: 'caminhada', baseLayer: 'topo' };
let S = loadSettings();
function loadSettings() {
  try { return { ...DEF, ...JSON.parse(localStorage.getItem('trivect.settings') || '{}') }; }
  catch (e) { return { ...DEF }; }
}
function saveSettings() { try { localStorage.setItem('trivect.settings', JSON.stringify(S)); } catch (e) { /* ignora */ } }

const isStandalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const rec = new Recorder(() => S);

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
  delete st.cum; delete st.mov;
  act.stats = st;
  return act;
}

// ---------- Mapas ----------
const LAYER_NAMES = { ruas: 'Ruas', topo: 'Topográfico', sat: 'Satélite' };
function baseLayers() {
  const o = { crossOrigin: true };
  return {
    Ruas: L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      { ...o, maxZoom: 19, attribution: '© OpenStreetMap' }),
    'Topográfico': L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
      { ...o, maxNativeZoom: 17, maxZoom: 19, subdomains: 'abc', attribution: '© OpenStreetMap, SRTM · © OpenTopoMap (CC-BY-SA)' }),
    'Satélite': L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      { ...o, maxNativeZoom: 18, maxZoom: 19, attribution: 'Imagens © Esri, Maxar, Earthstar Geographics' }),
  };
}
function makeMap(el) {
  const layers = baseLayers();
  const m = L.map(el, { zoomControl: false });
  (layers[LAYER_NAMES[S.baseLayer]] || layers['Topográfico']).addTo(m);
  L.control.layers(layers, null, { position: 'topright' }).addTo(m);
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

// ---------- UI genérica ----------
function ask(msg, buttons, extra = '') {
  return new Promise((res) => {
    const m = $('#modal');
    m.innerHTML = `<div class="sheet"><div class="sheet-msg">${msg}</div>${extra}<div class="sheet-btns">${
      buttons.map((b, i) => `<button data-i="${i}" class="${b.cls || ''}">${h(b.label)}</button>`).join('')}</div></div>`;
    m.hidden = false;
    $$('button[data-i]', m).forEach((btn) => (btn.onclick = () => {
      m.hidden = true; m.innerHTML = '';
      res(buttons[+btn.dataset.i].value);
    }));
  });
}
let toastTimer = null;
function toast(msg, onClick, ms = 3500) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  t.onclick = () => { t.hidden = true; if (onClick) onClick(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}
async function shareFile(text, filename, mime) {
  const blob = new Blob([text], { type: mime });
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

// ---------- Navegação ----------
let currentTab = 'record';
function show(tab, title) {
  $$('.view').forEach((v) => (v.hidden = true));
  $('#view-' + tab).hidden = false;
  $$('#tabbar button').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab || (tab === 'detail' && b.dataset.tab === 'list')));
  $('#btnBack').hidden = tab !== 'detail';
  $('#title').textContent = title || { record: 'Trivect', list: 'Atividades', settings: 'Ajustes' }[tab] || 'Trivect';
  currentTab = tab;
  if (tab === 'list') renderList();
  if (tab === 'settings') renderSettings();
  if (tab === 'record') setTimeout(() => liveMap && liveMap.invalidateSize(), 60);
  window.scrollTo(0, 0);
}
$$('#tabbar button').forEach((b) => (b.onclick = () => show(b.dataset.tab)));
$('#btnBack').onclick = () => show('list');

// ======================================================================
// GRAVAR
// ======================================================================
let selType = typeById(S.lastType).id;
let liveMap = null, liveLine = null, liveDot = null, follow = true, lastSegDrawn = null;

function recMode() {
  const st = rec.state;
  $('#rec-idle').hidden = st !== 'idle';
  $('#rec-acq').hidden = st !== 'acquiring';
  $('#rec-live').hidden = !(st === 'recording' || st === 'paused');
  $('#tabbar').classList.toggle('recording', st === 'recording' || st === 'paused');
}

function renderIdle() {
  const btn = (t) => `<button class="type ${t.id === selType ? 'sel' : ''}" data-type="${t.id}">
      <span class="ti">${t.icon}</span><span>${h(t.label)}</span></button>`;
  const t = typeById(selType);
  $('#rec-idle').innerHTML = `
    <h3>Em terra</h3>
    <div class="type-grid">${TYPES.filter((x) => x.cat === 'foot').map(btn).join('')}</div>
    <h3>Na água</h3>
    <div class="type-grid">${TYPES.filter((x) => x.cat === 'water').map(btn).join('')}</div>
    <button id="btnStart" class="primary big">Iniciar ${h(t.label.toLowerCase())}</button>
    ${t.cat === 'water' ? '<p class="hint">🌊 Leve o iPhone numa capa estanque presa ao corpo ou ao barco. A rota vem do GPS do iPhone, não da Mi Band.</p>' : ''}
    <p class="hint">Durante a gravação, deixe o Trivect aberto. Com a tela bloqueada, o iPhone pausa o GPS do app. Use o <b>Modo bolso</b>: tela preta, acesa e travada contra toques.</p>
    ${isStandalone() ? '' : '<p class="hint warn">Instale o Trivect na Tela de Início (Compartilhar → Adicionar à Tela de Início). Usando só no Safari, o iPhone pode apagar os dados salvos.</p>'}`;
  $$('.type', $('#rec-idle')).forEach((b) => (b.onclick = () => {
    selType = b.dataset.type; S.lastType = selType; saveSettings(); renderIdle();
  }));
  $('#btnStart').onclick = startAcquire;
}

function startAcquire() {
  voice.unlock();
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
  $('#btnCancelAcq').onclick = () => rec.cancelAcquire();
  recMode();
}

function beginRecording() {
  if (rec.state !== 'acquiring') return;
  rec.begin();
  if (S.voice) voice.say(`${typeById(rec.type).label} iniciada`);
  setupLive();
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
      <div><b id="lvAlt">--</b><small>altitude (m)</small></div>
      <div><b id="lvAcc">--</b><small>precisão (m)</small></div>
    </div>
    <div class="map-wrap"><div id="liveMap" class="map"></div>
      <button id="btnFollow" class="map-btn" hidden>◎ Centralizar</button></div>
    <div class="controls" id="lvControls"></div>
    <p class="hint center">${t.icon} ${h(t.label)}</p>`;
  if (liveMap) { liveMap.remove(); liveMap = null; }
  liveMap = makeMap($('#liveMap'));
  liveLine = L.polyline([], { color: '#ff6b35', weight: 5 }).addTo(liveMap);
  liveDot = null; follow = true; lastSegDrawn = null;
  const segs = segmentsOf(rec.points);
  if (segs.length) { liveLine.setLatLngs(segs); lastSegDrawn = rec.points.at(-1).s; }
  const lf = rec.lastFix || rec.points.at(-1);
  liveMap.setView(lf ? [lf.lat, lf.lon] : [-15.8, -47.9], lf ? 16 : 4);
  liveMap.on('dragstart', () => { follow = false; $('#btnFollow').hidden = false; });
  $('#btnFollow').onclick = () => {
    follow = true; $('#btnFollow').hidden = true;
    const f = rec.lastFix; if (f) liveMap.setView([f.lat, f.lon], Math.max(liveMap.getZoom(), 15));
  };
  renderControls();
  updateLive();
  recMode();
  setTimeout(() => liveMap.invalidateSize(), 60);
}

function renderControls() {
  const c = $('#lvControls');
  if (!c) return;
  if (rec.state === 'recording') {
    c.innerHTML = `<button id="btnPause" class="ghost big">⏸ Pausar</button>
                   <button id="btnPocket" class="primary big">🌙 Modo bolso</button>`;
    $('#btnPause').onclick = () => { rec.pause(); if (S.voice) voice.say('Pausado'); };
    $('#btnPocket').onclick = openPocket;
  } else if (rec.state === 'paused') {
    c.innerHTML = `<button id="btnResume" class="primary big">▶ Retomar</button>
                   <button id="btnFinish" class="danger big">■ Finalizar</button>`;
    $('#btnResume').onclick = () => { voice.unlock(); rec.resume(); if (S.voice) voice.say('Retomando'); };
    $('#btnFinish').onclick = finishRecording;
  }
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
  $('#lvAlt').textContent = f && f.alt != null ? Math.round(f.alt) : '--';
  $('#lvAcc').textContent = f ? Math.round(f.acc) : '--';
  $('#liveStatus').innerHTML = statusText();
  updatePocket();
}

async function finishRecording() {
  const r = await ask('Finalizar a atividade?', [
    { label: 'Salvar', value: 'save', cls: 'primary' },
    { label: 'Descartar', value: 'discard', cls: 'danger' },
    { label: 'Voltar', value: null },
  ]);
  if (r === 'save') {
    const act = rec.finish();
    if (act.points.length < 2) { toast('Atividade curta demais. Nada foi salvo.'); afterRecording(); return; }
    act.name = defaultName(act.type, act.start);
    summarize(act);
    await db.saveActivity(act);
    afterRecording();
    openDetail(act.id);
  } else if (r === 'discard') {
    const ok = await ask('Descartar esta gravação? Não dá para desfazer.', [
      { label: 'Descartar', value: true, cls: 'danger' }, { label: 'Cancelar', value: false }]);
    if (ok) { rec.discard(); afterRecording(); }
  }
}
function afterRecording() {
  if (liveMap) { liveMap.remove(); liveMap = null; }
  $('#rec-live').innerHTML = '';
  renderIdle(); recMode();
}

// Eventos do gravador
rec.addEventListener('fix', (e) => {
  const f = e.detail;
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
});
rec.addEventListener('point', (e) => {
  const p = e.detail;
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
rec.addEventListener('tick', updateLive);
rec.addEventListener('status', () => { recMode(); renderControls(); updateLive(); });
rec.addEventListener('split', (e) => {
  if (!S.voice) return;
  const { n, dur, total } = e.detail;
  const t = typeById(rec.type);
  if (t.dist === 'mn') {
    const [avg] = speedText(rec.type, rec.dist / Math.max(1, total));
    voice.say(`${n} ${n === 1 ? 'milha náutica' : 'milhas náuticas'}. Tempo ${voice.durWords(total)}. Velocidade média ${avg} nós.`);
  } else if (t.speed === 'pace') {
    voice.say(`${n} ${n === 1 ? 'quilômetro' : 'quilômetros'}. Tempo ${voice.durWords(total)}. Último quilômetro em ${voice.durWords(dur)}.`);
  } else {
    voice.say(`${n} ${n === 1 ? 'quilômetro' : 'quilômetros'}. Tempo ${voice.durWords(total)}. Velocidade média ${speedText(rec.type, rec.dist / Math.max(1, total))[0]} quilômetros por hora.`);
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

// ---------- Modo bolso ----------
function openPocket() {
  $('#pocket').hidden = false;
  rec.lock();
  updatePocket();
}
function updatePocket() {
  if ($('#pocket').hidden) return;
  const [d, du] = distText(rec.type, rec.dist);
  $('#pkTime').textContent = G.fmtDur(rec.activeMs / 1000);
  $('#pkDist').textContent = `${d} ${du}`;
  $('#pkState').textContent = rec.state === 'paused' ? 'pausado' : rec.autoPaused ? 'pausa automática' : rec.weak ? 'sinal fraco' : '';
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
// ATIVIDADES
// ======================================================================
function startOfWeek(d) { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x.getTime(); }

async function renderList() {
  const el = $('#view-list');
  let list = [];
  try { list = await db.listSummaries(); } catch (e) { el.innerHTML = '<p class="hint warn">Não consegui abrir o banco de dados local.</p>'; return; }
  const now = new Date();
  const wk = startOfWeek(now), mo = new Date(now.getFullYear(), now.getMonth(), 1).getTime(), yr = new Date(now.getFullYear(), 0, 1).getTime();
  const sum = (from) => {
    const r = { foot: 0, water: 0, n: 0, time: 0 };
    for (const a of list) if (a.start >= from) {
      r.n++; r.time += a.stats?.moving || 0;
      if (typeById(a.type).cat === 'water') r.water += a.stats?.dist || 0; else r.foot += a.stats?.dist || 0;
    }
    return r;
  };
  const card = (label, r) => `<div class="sum"><small>${label}</small><b>${G.num(r.foot / 1000, 1)} km</b>
      <small>${r.water ? G.num(r.water / 1852, 1) + ' mn na água · ' : ''}${r.n} ativ. · ${G.fmtDur(r.time)}</small></div>`;
  let html = `<div class="sums">${card('Semana', sum(wk))}${card('Mês', sum(mo))}${card('Ano', sum(yr))}</div>
    <div class="row-btns"><label class="btn ghost">⬆ Importar GPX<input id="gpxIn" type="file" multiple hidden></label></div>`;
  if (!list.length) html += '<p class="empty">Nenhuma atividade ainda. Grave a primeira na aba Gravar ou importe um GPX.</p>';
  let lastMonth = '';
  for (const a of list) {
    const m = new Date(a.start).toLocaleDateString('pt-BR', { month: 'long', year: 'numeric' });
    if (m !== lastMonth) { html += `<h3 class="month">${h(m)}</h3>`; lastMonth = m; }
    const t = typeById(a.type);
    const [d, du] = distText(a.type, a.stats?.dist || 0);
    html += `<button class="item" data-id="${h(a.id)}">
      <span class="ti">${t.icon}</span>
      <span class="item-main"><b>${h(a.name)}</b><small>${G.fmtDate(a.start)} · ${G.fmtTime(a.start)}${a.source === 'gpx' ? ' · importada' : ''}</small></span>
      <span class="item-stats"><b>${d} ${du}</b><small>${a.stats?.moving ? G.fmtDur(a.stats.moving) : ''}</small></span></button>`;
  }
  el.innerHTML = html;
  $$('.item', el).forEach((b) => (b.onclick = () => openDetail(b.dataset.id)));
  $('#gpxIn').onchange = (e) => importGPX([...e.target.files]);
}

async function importGPX(files) {
  let ok = 0;
  for (const f of files) {
    try {
      if (!/\.gpx$/i.test(f.name)) throw new Error('não é um arquivo .gpx');
      const g = G.parseGPX(await f.text());
      const guess = TYPES.find((t) => g.type && (t.id === g.type || g.type.toLowerCase().includes(t.id))) ||
        (/run|corr/i.test(g.type || '') ? typeById('corrida') : /hik|trilh/i.test(g.type || '') ? typeById('trilha') :
          /sail|vela/i.test(g.type || '') ? typeById('vela') : /kayak|caiaq/i.test(g.type || '') ? typeById('caiaque') : typeById('caminhada'));
      const start = g.points[0].t || f.lastModified || Date.now();
      const act = {
        id: 'g' + start + '-' + Math.random().toString(36).slice(2, 6),
        type: guess.id, name: g.name, start, end: g.points.at(-1).t || start,
        points: g.points, gaps: [], source: 'gpx', createdAt: Date.now(),
      };
      summarize(act);
      await db.saveActivity(act);
      ok++;
    } catch (e) { toast(`${f.name}: ${e.message}`, null, 5000); }
  }
  if (ok) toast(`${ok} atividade(s) importada(s).`);
  renderList();
}

// ======================================================================
// DETALHE
// ======================================================================
let detailMap = null, detailAct = null, chartMode = 'alt';

async function openDetail(id) {
  const a = await db.getActivity(id);
  if (!a) { toast('Atividade não encontrada.'); return; }
  detailAct = a;
  chartMode = a.points.some((p) => p.alt != null) ? 'alt' : 'spd';
  show('detail', typeById(a.type).label);
  renderDetail();
}

function renderDetail() {
  const a = detailAct, t = typeById(a.type), s = a.stats || {};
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
  if (t.cat === 'foot' || s.gain > 5) {
    cells.push(stat('Subida', `${Math.round(s.gain)} m`), stat('Descida', `${Math.round(s.loss)} m`));
    if (s.maxAlt != null) cells.push(stat('Altitude', `${Math.round(s.minAlt)}–${Math.round(s.maxAlt)} m`));
  }
  const totalGap = (a.gaps || []).reduce((x, g) => x + g.dur, 0);
  const splitsRows = (s.splits || []).map((sp, i) => {
    const len = (sp.partial ? sp.d - i * splitLenFor(a.type) : splitLenFor(a.type));
    const v = sp.dur > 0 ? len / sp.dur : 0;
    const label = sp.partial ? `${G.num(len / (t.dist === 'mn' ? 1852 : 1000), 2)}` : String(i + 1);
    return `<tr><td>${label}</td><td>${G.fmtDur(sp.dur)}</td><td>${speedText(a.type, v).join(' ')}</td></tr>`;
  }).join('');

  $('#view-detail').innerHTML = `
    <input id="dName" class="title-input" value="${h(a.name)}" aria-label="Nome da atividade">
    <div class="meta">${G.fmtDate(a.start)} · ${G.fmtTime(a.start)}${a.source === 'gpx' ? ' · importada de GPX' : ''}</div>
    <label class="row"><span>Tipo</span><select id="dType">${TYPES.map((x) => `<option value="${x.id}" ${x.id === a.type ? 'selected' : ''}>${x.icon} ${h(x.label)}</option>`).join('')}</select></label>
    ${totalGap ? `<p class="hint warn">⚠ O GPS ficou sem sinal ${a.gaps.length} vez(es), somando ${G.fmtDur(totalGap)}, provavelmente com a tela bloqueada. Esses trechos aparecem como linha reta.</p>` : ''}
    <div class="map-wrap"><div id="detailMap" class="map tall"></div></div>
    <div class="stats-grid">${cells.join('')}</div>
    <div class="chart-head">
      <div class="seg-ctl">
        <button data-m="alt" class="${chartMode === 'alt' ? 'on' : ''}">Altitude</button>
        <button data-m="spd" class="${chartMode === 'spd' ? 'on' : ''}" ${s.hasTime ? '' : 'disabled'}>Velocidade</button>
      </div>
    </div>
    <canvas id="chart" class="chart"></canvas>
    ${splitsRows ? `<h3>Parciais (${t.dist === 'mn' ? 'milha náutica' : 'km'})</h3>
      <table class="splits"><thead><tr><th>${t.dist === 'mn' ? 'mn' : 'km'}</th><th>Tempo</th><th>${t.speed === 'pace' ? 'Ritmo' : 'Velocidade'}</th></tr></thead><tbody>${splitsRows}</tbody></table>` : ''}
    <div class="row-btns">
      <button id="dGpx" class="ghost">⬇ Exportar GPX</button>
      <button id="dDel" class="danger">Excluir</button>
    </div>`;

  if (detailMap) { detailMap.remove(); detailMap = null; }
  detailMap = makeMap($('#detailMap'));
  const segs = segmentsOf(a.points);
  const line = L.polyline(segs, { color: '#ff6b35', weight: 5 }).addTo(detailMap);
  L.circleMarker(ll(a.points[0]), { radius: 7, color: '#fff', weight: 2, fillColor: '#2ecc71', fillOpacity: 1 }).addTo(detailMap).bindTooltip('Início');
  L.circleMarker(ll(a.points.at(-1)), { radius: 7, color: '#fff', weight: 2, fillColor: '#e74c3c', fillOpacity: 1 }).addTo(detailMap).bindTooltip('Fim');
  setTimeout(() => { detailMap.invalidateSize(); detailMap.fitBounds(line.getBounds(), { padding: [24, 24] }); }, 60);

  drawDetailChart();
  $$('.seg-ctl button').forEach((b) => (b.onclick = () => { chartMode = b.dataset.m; $$('.seg-ctl button').forEach((x) => x.classList.toggle('on', x === b)); drawDetailChart(); }));

  $('#dName').onchange = async (e) => { a.name = e.target.value.trim() || defaultName(a.type, a.start); await db.saveActivity(a); toast('Nome salvo.'); };
  $('#dType').onchange = async (e) => { a.type = e.target.value; summarize(a); await db.saveActivity(a); $('#title').textContent = typeById(a.type).label; renderDetail(); toast('Tipo alterado.'); };
  $('#dGpx').onclick = () => shareFile(G.toGPX(a), `${(a.name || 'trivect').replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'trivect'}.gpx`, 'application/gpx+xml');
  $('#dDel').onclick = async () => {
    const ok = await ask(`Excluir “${h(a.name)}”? Não dá para desfazer.`, [{ label: 'Excluir', value: true, cls: 'danger' }, { label: 'Cancelar', value: false }]);
    if (ok) { await db.deleteActivity(a.id); toast('Atividade excluída.'); show('list'); }
  };
}

function drawDetailChart() {
  const a = detailAct, cv = $('#chart');
  if (!cv) return;
  const st = G.computeStats(a.points, splitLenFor(a.type));
  const xs = st.cum.map((m) => (typeById(a.type).dist === 'mn' ? m / 1852 : m / 1000));
  let ys, color, unit;
  if (chartMode === 'alt') { ys = G.smoothAlt(a.points); color = '#4fc3a1'; unit = 'm'; }
  else { ys = G.speedSeries(a.points).map((v) => (v == null ? null : speedUnitValue(a.type, v))); color = '#ff6b35'; unit = speedUnitLabel(a.type); }
  drawChart(cv, xs, ys, color, unit, typeById(a.type).dist);
}

function drawChart(cv, xs, ys, color, unit, xUnit) {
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
    <label class="row"><span>Avisos por voz<small>A cada km ou milha náutica</small></span><input type="checkbox" id="sVoice" class="switch" ${S.voice ? 'checked' : ''}></label>
    <label class="row"><span>Precisão mínima do GPS<small>Pontos piores que isso são ignorados</small></span>
      <select id="sAcc">${[15, 20, 30, 50].map((v) => `<option value="${v}" ${S.maxAcc === v ? 'selected' : ''}>${v} m</option>`).join('')}</select></label>
    <button id="sTestGps" class="ghost wide">📡 Testar GPS e tela acesa</button>
    <button id="sTestVoice" class="ghost wide">🔊 Testar voz</button>

    <h3>Dados</h3>
    <p class="hint">Tudo fica guardado só neste iPhone. ${h(storage)}${persisted ? ' · armazenamento protegido ✓' : ''}</p>
    <button id="sBackup" class="ghost wide">⬇ Exportar backup completo</button>
    <label class="btn ghost wide">⬆ Restaurar backup<input id="sRestore" type="file" hidden></label>

    <h3>Sobre</h3>
    <p class="hint">Trivect ${VERSION} · Fase 1 (gravação, mapas, histórico e GPX)<br>
    ${isStandalone() ? 'Instalado na Tela de Início ✓' : 'Rodando no navegador: instale na Tela de Início para usar como app.'}<br>
    Mapas: © OpenStreetMap, OpenTopoMap, Esri.</p>`;
  $('#sAuto').onchange = (e) => { S.autoPause = e.target.checked; saveSettings(); };
  $('#sVoice').onchange = (e) => { S.voice = e.target.checked; saveSettings(); };
  $('#sAcc').onchange = (e) => { S.maxAcc = +e.target.value; saveSettings(); };
  $('#sTestVoice').onclick = () => { voice.unlock(); voice.say('Olá! Este é o Trivect. Um quilômetro. Tempo 6 minutos e 10 segundos.'); };
  $('#sTestGps').onclick = testGps;
  $('#sBackup').onclick = async () => {
    const all = await db.getAllActivities();
    const data = JSON.stringify({ app: 'trivect', version: VERSION, exportedAt: new Date().toISOString(), activities: all });
    shareFile(data, `trivect-backup-${new Date().toISOString().slice(0, 10)}.json`, 'application/json');
  };
  $('#sRestore').onchange = async (e) => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (data.app !== 'trivect' || !Array.isArray(data.activities)) throw new Error('não é um backup do Trivect');
      for (const a of data.activities) { if (!a.stats) summarize(a); await db.saveActivity(a); }
      toast(`${data.activities.length} atividade(s) restaurada(s).`);
    } catch (err) { toast('Erro ao restaurar: ' + err.message, null, 5000); }
  };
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
async function boot() {
  renderIdle();
  recMode();
  db.requestPersist();
  try {
    const snap = await db.kvGet('current');
    if (snap && snap.points && snap.start) {
      const [d, du] = distText(snap.type, snap.dist || 0);
      const r = await ask(`<b>Encontrei uma gravação interrompida.</b><br>${h(typeById(snap.type).label)} iniciada às ${G.fmtTime(snap.start)}, com ${d} ${du}.`, [
        { label: 'Continuar gravando', value: 'resume', cls: 'primary' },
        { label: 'Salvar como está', value: 'save' },
        { label: 'Descartar', value: 'discard', cls: 'danger' },
      ]);
      if (r === 'resume') { voice.unlock(); rec.restore(snap); setupLive(); rec.resume(); }
      else if (r === 'save') {
        rec.restore(snap); const act = rec.finish();
        if (act.points.length >= 2) { act.name = defaultName(act.type, act.start); summarize(act); await db.saveActivity(act); openDetail(act.id); }
        afterRecording();
      } else { await db.kvDel('current'); }
    }
  } catch (e) { /* sem gravação pendente */ }
}

// Service worker: funciona offline e avisa quando há versão nova
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then((reg) => {
    const offer = (w) => {
      if (rec.state !== 'idle') return; // nunca interrompe uma gravação
      toast('Nova versão do Trivect disponível. Toque aqui para atualizar.', () => w.postMessage('skipWaiting'), 12000);
    };
    if (reg.waiting && navigator.serviceWorker.controller) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      if (nw) nw.addEventListener('statechange', () => { if (nw.state === 'installed' && navigator.serviceWorker.controller) offer(nw); });
    });
  }).catch(() => {});
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
}

window.addEventListener('resize', () => { if (currentTab === 'detail' && detailAct) drawDetailChart(); });
boot();
