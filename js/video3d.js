// Vídeo 3D do trajeto (itens 35–40, 53 e 67): câmera sobre o relevo, estatísticas,
// paradas nas fotos (fotos 360 dando uma volta completa) e exportação em MP4 no próprio iPhone.
/* global maplibregl, Mp4Muxer */
import { dist, smoothAlt, fmtDur, num } from './geo.js';

export const FPS = 30;
export const FORMATS = { v: [1080, 1920, '9:16 · Stories e Reels'], q: [1080, 1080, '1:1 · Feed'], h: [1920, 1080, '16:9 · Horizontal'] };
const RAD = Math.PI / 180;
const EMPTY = { type: 'FeatureCollection', features: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const lerp = (a, b, f) => a + (b - a) * f;
const ease = (k) => k * k * (3 - 2 * k);
const angLerp = (a, b, f) => a + ((((b - a) % 360) + 540) % 360 - 180) * f;
function bearing(a, b) {
  const y = Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD);
  const x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

function style(kind) {
  const base = {
    sat: { tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'], maxzoom: 18 },
    topo: { tiles: ['a', 'b', 'c'].map((s) => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`), maxzoom: 17 },
    ruas: { tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], maxzoom: 19 },
  }[kind] || {};
  const dem = { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], tileSize: 256, encoding: 'terrarium', maxzoom: 15 };
  const ov = typeof globalThis !== 'undefined' && globalThis.__trivectTiles; // só para testes automáticos
  if (ov) { base.tiles = [ov.base]; dem.tiles = [ov.dem]; }
  return {
    version: 8,
    sources: { base: { type: 'raster', tileSize: 256, ...base }, dem, dem2: { ...dem }, ghost: { type: 'geojson', data: EMPTY }, done: { type: 'geojson', data: EMPTY }, pois: { type: 'geojson', data: EMPTY } },
    layers: [
      { id: 'base', type: 'raster', source: 'base' },
      { id: 'hill', type: 'hillshade', source: 'dem2', paint: { 'hillshade-exaggeration': kind === 'sat' ? 0.15 : 0.35 } },
      { id: 'ghost', type: 'line', source: 'ghost', paint: { 'line-color': '#ffffff', 'line-width': 3, 'line-opacity': 0.55 }, layout: { 'line-cap': 'round', 'line-join': 'round' } },
      { id: 'done-casing', type: 'line', source: 'done', paint: { 'line-color': '#ffffff', 'line-width': 11 }, layout: { 'line-cap': 'round', 'line-join': 'round' } },
      { id: 'done', type: 'line', source: 'done', paint: { 'line-color': '#ff6b35', 'line-width': 7 }, layout: { 'line-cap': 'round', 'line-join': 'round' } },
      { id: 'pois', type: 'circle', source: 'pois', paint: { 'circle-radius': 9, 'circle-color': ['get', 'c'], 'circle-stroke-color': '#fff', 'circle-stroke-width': 3 } },
    ],
    terrain: { source: 'dem', exaggeration: 1.35 },
  };
}

// ---------- Foto 360 girando (WebGL, quadro a quadro) ----------
class PanoPainter {
  constructor(w, h) {
    const c = this.canvas = document.createElement('canvas');
    c.width = w; c.height = h;
    const gl = this.gl = c.getContext('webgl', { preserveDrawingBuffer: true, alpha: false, antialias: false });
    if (!gl) throw new Error('sem WebGL');
    const vs = 'attribute vec2 p;varying vec2 q;void main(){q=p;gl_Position=vec4(p,0.,1.);}';
    const fs = 'precision highp float;varying vec2 q;uniform sampler2D t;uniform vec2 s;uniform float y;void main(){vec3 d=normalize(vec3(q.x*s.x,q.y*s.y,-1.));' +
      'float c=cos(y),n=sin(y);vec3 r=vec3(d.x*c-d.z*n,d.y,d.x*n+d.z*c);float u=fract(atan(r.x,-r.z)/6.28318530718+.5);float v=.5-asin(clamp(r.y,-1.,1.))/3.14159265359;gl_FragColor=texture2D(t,vec2(u,v));}';
    const sh = (k, src) => { const o = gl.createShader(k); gl.shaderSource(o, src); gl.compileShader(o); return o; };
    const pr = gl.createProgram();
    gl.attachShader(pr, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(pr); gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    this.uS = gl.getUniformLocation(pr, 's'); this.uY = gl.getUniformLocation(pr, 'y');
    this.tex = gl.createTexture();
    const t = Math.tan((w < h ? 80 : w === h ? 74 : 88) * RAD / 2), m = Math.max(w, h);
    gl.uniform2f(this.uS, t * w / m, t * h / m);
  }
  async load(blob) {
    const gl = this.gl, bmp = await createImageBitmap(blob);
    const max = Math.min(4096, gl.getParameter(gl.MAX_TEXTURE_SIZE));
    let src = bmp;
    if (bmp.width > max) { const c = document.createElement('canvas'); c.width = max; c.height = max / 2; c.getContext('2d').drawImage(bmp, 0, 0, max, max / 2); src = c; }
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, src);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    if (bmp.close) bmp.close();
  }
  draw(yaw) { const gl = this.gl; gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.uniform1f(this.uY, yaw); gl.drawArrays(gl.TRIANGLES, 0, 3); }
  destroy() { const x = this.gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); }
}

// ---------- Codificador de vídeo (WebCodecs + mp4-muxer, como no Giro 360) ----------
export function canEncode() { return typeof window !== 'undefined' && 'VideoEncoder' in window && 'VideoFrame' in window && typeof Mp4Muxer !== 'undefined'; }
async function pickConfig(w, h) {
  for (const [latencyMode, codecs] of [['quality', ['avc1.640028', 'avc1.4d0028', 'avc1.42e028']], ['realtime', ['avc1.640028', 'avc1.4d0028', 'avc1.42e028']]]) {
    for (const codec of codecs) {
      const c = { codec, width: w, height: h, bitrate: 10e6, framerate: FPS, latencyMode, avc: { format: 'avc' } };
      try { if ((await VideoEncoder.isConfigSupported(c)).supported) return c; } catch (e) { /* tenta o próximo */ }
    }
  }
  throw new Error('Este iPhone não consegue gerar vídeo pelo navegador. Atualize o iOS.');
}

// ---------- Montagem ----------
// act: atividade; opts: { format, seconds, mapStyle, stops: 'all'|'360'|'none', spin, hr: [{t,v}], markers: [{lat,lon,t,blob,is360,title}] }
export async function makeVideo(act, opts, { onProgress, onFrame, signal, still = false } = {}) {
  const [W, H] = FORMATS[opts.format] || FORMATS.v;
  // trajeto
  const P = act.points.filter((p, i, arr) => i === 0 || dist(arr[i - 1], p) > 0.5);
  if (P.length < 2) throw new Error('A atividade não tem trajeto de GPS.');
  const cum = [0];
  for (let i = 1; i < P.length; i++) cum.push(cum[i - 1] + (P[i].s === P[i - 1].s ? dist(P[i - 1], P[i]) : 0));
  const D = cum.at(-1) || 1;
  const alts = smoothAlt(P, 3);
  const hasAlt = alts.filter((x) => x != null).length > P.length * 0.5;
  const at = (d) => {
    d = Math.max(0, Math.min(D, d));
    let lo = 0, hi = cum.length - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (cum[m] <= d) lo = m; else hi = m; }
    const f = cum[hi] > cum[lo] ? (d - cum[lo]) / (cum[hi] - cum[lo]) : 0;
    return { i: lo, lat: lerp(P[lo].lat, P[hi].lat, f), lon: lerp(P[lo].lon, P[hi].lon, f), t: P[lo].t != null ? lerp(P[lo].t, P[hi].t, f) : null,
      alt: alts[lo] != null && alts[hi] != null ? lerp(alts[lo], alts[hi], f) : alts[lo] };
  };
  // paradas nas fotos, na ordem em que aparecem no trajeto
  const stops = [];
  if (opts.stops !== 'none') {
    for (const m of opts.markers || []) {
      if (!m.blob || m.lat == null) continue;
      if (opts.stops === '360' && !m.is360) continue;
      let best = -1, bd = Infinity;
      for (let i = 0; i < P.length; i += Math.max(1, Math.floor(P.length / 4000))) { const d = dist(P[i], m); if (d < bd) { bd = d; best = i; } }
      if (best >= 0 && bd < 250) stops.push({ m, d: cum[best], dur: m.is360 ? opts.spin + 1.2 : 3 });
    }
    stops.sort((a, b) => a.d - b.d);
  }
  // linha do tempo: abertura, trajeto (com paradas), final
  const INTRO = 2.5, OUTRO = 3;
  const seg = [{ kind: 'intro', dur: INTRO }];
  let lastD = 0;
  for (const s of stops) {
    if (s.d > lastD) seg.push({ kind: 'travel', d0: lastD, d1: s.d, dur: opts.seconds * (s.d - lastD) / D });
    seg.push({ kind: 'stop', stop: s, dur: s.dur });
    lastD = s.d;
  }
  if (lastD < D) seg.push({ kind: 'travel', d0: lastD, d1: D, dur: opts.seconds * (D - lastD) / D });
  seg.push({ kind: 'outro', dur: OUTRO });
  const total = seg.reduce((a, s) => a + s.dur, 0);
  const nFrames = still ? 1 : Math.round(total * FPS);

  // mapa fora da tela, já no tamanho do vídeo
  const pr = 2;
  const box = document.createElement('div');
  box.style.cssText = `position:fixed;left:-20000px;top:0;width:${W / pr}px;height:${H / pr}px;`;
  document.body.appendChild(box);
  const map = new maplibregl.Map({ container: box, style: style(opts.mapStyle), pixelRatio: pr, interactive: false, attributionControl: false,
    preserveDrawingBuffer: true, fadeDuration: 0, center: [P[0].lon, P[0].lat], zoom: 13, maxPitch: 75 });
  const cleanup = [];
  cleanup.push(() => { try { map.remove(); } catch (e) { /* ignora */ } box.remove(); });
  try {
    // erros de blocos isolados (sinal fraco, mar sem relevo) não interrompem o vídeo
    let tileErrors = 0;
    map.on('error', () => { tileErrors++; });
    await new Promise((res) => { if (map.loaded()) res(); map.once('load', res); setTimeout(res, 15000); });
    const lineOf = (d1) => { const out = []; for (let i = 0; i < P.length && cum[i] <= d1; i++) out.push([P[i].lon, P[i].lat]); const e = at(d1); out.push([e.lon, e.lat]); return out; };
    map.getSource('ghost').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: P.map((p) => [p.lon, p.lat]) } });
    map.getSource('pois').setData({ type: 'FeatureCollection', features: stops.map((s) => { const p = at(s.d); return { type: 'Feature', properties: { c: s.m.is360 ? '#4fc3a1' : '#1e90ff' }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }; }) });
    const bounds = P.reduce((b, p) => [[Math.min(b[0][0], p.lon), Math.min(b[0][1], p.lat)], [Math.max(b[1][0], p.lon), Math.max(b[1][1], p.lat)]], [[180, 90], [-180, -90]]);
    const over = map.cameraForBounds(bounds, { padding: { top: H * 0.18 / pr, bottom: H * 0.28 / pr, left: 30, right: 30 } }) || { center: map.getCenter(), zoom: 13 };
    const zFollow = Math.max(12.3, Math.min(16.2, 15.9 - Math.log2(Math.max(1, D / 1500)) * 0.75));
    const look = Math.max(80, Math.min(700, D * 0.03));
    let smoothB = bearing(at(0), at(look));
    const camAt = (d, k = 0.08) => { const p = at(d), q = at(d + look); const b = dist(p, q) > 5 ? bearing(p, q) : smoothB; smoothB = angLerp(smoothB, b, k); return { center: [p.lon, p.lat], zoom: zFollow, pitch: 62, bearing: smoothB }; };

    const render = async (cam) => {
      map.jumpTo(cam);
      await new Promise((r) => { map.once('render', r); map.triggerRepaint(); setTimeout(r, 1500); });
      if (!map.areTilesLoaded()) await Promise.race([new Promise((r) => map.once('idle', r)), sleep(4000)]);
    };
    // pré-carrega as imagens do caminho (deixa a gravação mais rápida e sem buracos)
    if (!still) {
      const N = 24;
      for (let k = 0; k <= N; k++) { if (signal && signal.aborted) throw new Error('cancelado'); await render(camAt(D * k / N, 1)); onProgress && onProgress(0.15 * k / N, 'Carregando o mapa 3D…'); }
      smoothB = bearing(at(0), at(look));
    }

    // tela final (2D) onde tudo é composto
    const out = document.createElement('canvas'); out.width = W; out.height = H;
    const g = out.getContext('2d');
    const pano = stops.some((s) => s.m.is360) ? new PanoPainter(W, H) : null;
    if (pano) cleanup.push(() => pano.destroy());
    const imgCache = new Map();
    const getImg = async (s) => { if (!imgCache.has(s)) imgCache.set(s, await createImageBitmap(s.m.blob)); return imgCache.get(s); };
    const S = Math.min(W, H) / 1080;
    const F = (px, w = 700) => `${w} ${Math.round(px * S)}px -apple-system, system-ui, sans-serif`;
    const hrAt = (t) => { if (!opts.hr || !opts.hr.length || t == null) return null; let best = null, bd = 90e3; for (const x of opts.hr) { const d = Math.abs(x.t - t); if (d < bd) { bd = d; best = x.v; } } return best; };
    const water = !!opts.water;
    const distLabel = (m) => (water ? `${num(m / 1852, 2)} mn` : `${num(m / 1000, 2)} km`);
    const t0 = P[0].t;

    const overlay = (d, mode) => {
      // título
      const grd = g.createLinearGradient(0, 0, 0, H * 0.2); grd.addColorStop(0, 'rgba(0,0,0,.65)'); grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd; g.fillRect(0, 0, W, H * 0.2);
      g.fillStyle = '#fff'; g.font = F(46); g.textBaseline = 'top';
      g.fillText(opts.title || act.name, 50 * S, 60 * S, W - 100 * S);
      g.font = F(28, 500); g.fillStyle = 'rgba(255,255,255,.85)'; g.fillText(opts.subtitle || '', 50 * S, 118 * S, W - 100 * S);
      if (mode === 'stop') return;
      // painel inferior
      const p = at(d);
      const ph = (hasAlt ? 260 : 170) * S, py = H - ph - 50 * S;
      g.fillStyle = 'rgba(11,22,24,.78)';
      roundRect(g, 40 * S, py, W - 80 * S, ph, 28 * S); g.fill();
      const cells = [[distLabel(mode === 'outro' ? D : d), 'distância']];
      if (p.t != null && t0 != null) cells.push([fmtDur(((mode === 'outro' ? P.at(-1).t : p.t) - t0) / 1000), 'tempo']);
      if (hasAlt && p.alt != null) cells.push([`${Math.round(p.alt)} m`, 'altitude']);
      const bpm = hrAt(p.t); if (bpm) cells.push([`${bpm}`, 'bpm']);
      const cw = (W - 80 * S) / cells.length;
      cells.forEach(([v, l], k) => {
        g.textAlign = 'center'; g.fillStyle = '#fff'; g.font = F(52); g.fillText(v, 40 * S + cw * (k + 0.5), py + 28 * S);
        g.fillStyle = '#8fa7a6'; g.font = F(24, 500); g.fillText(l, 40 * S + cw * (k + 0.5), py + 92 * S);
      });
      g.textAlign = 'left';
      if (hasAlt) { // perfil de altitude com o ponto atual
        const x0 = 70 * S, x1 = W - 70 * S, y0 = py + 140 * S, y1 = py + ph - 26 * S;
        let lo = Infinity, hi = -Infinity; for (const a of alts) if (a != null) { if (a < lo) lo = a; if (a > hi) hi = a; }
        if (hi - lo < 10) { hi += 5; lo -= 5; }
        const X = (dd) => x0 + (dd / D) * (x1 - x0), Y = (a) => y1 - ((a - lo) / (hi - lo)) * (y1 - y0);
        g.beginPath(); let st = false;
        for (let i = 0; i < P.length; i += Math.max(1, Math.floor(P.length / 400))) { if (alts[i] == null) continue; const x = X(cum[i]), y = Y(alts[i]); if (!st) { g.moveTo(x, y); st = true; } else g.lineTo(x, y); }
        g.lineTo(x1, y1); g.lineTo(x0, y1); g.closePath(); g.fillStyle = 'rgba(79,195,161,.35)'; g.fill();
        const cx = X(mode === 'outro' ? D : d); g.fillStyle = '#ff6b35'; g.fillRect(cx - 2 * S, y0, 4 * S, y1 - y0);
      }
      g.fillStyle = 'rgba(255,255,255,.7)'; g.font = F(20, 600); g.fillText('TRIVECT', W - 150 * S, H - 38 * S);
      g.fillStyle = 'rgba(255,255,255,.45)'; g.font = F(14, 400);
      g.fillText(opts.mapStyle === 'sat' ? 'Imagens © Esri · Relevo © Mapzen/AWS' : '© OpenStreetMap · Relevo © Mapzen/AWS', 50 * S, H - 34 * S);
    };

    // codificador
    let enc = null, mux = null, encErr = null, got = 0;
    if (!still) {
      if (!canEncode()) throw new Error('Este iPhone não consegue gerar vídeo pelo navegador. Atualize o iOS.');
      const cfg = await pickConfig(W, H);
      mux = new Mp4Muxer.Muxer({ target: new Mp4Muxer.ArrayBufferTarget(), video: { codec: 'avc', width: W, height: H, frameRate: FPS }, fastStart: 'in-memory', firstTimestampBehavior: 'offset' });
      enc = new VideoEncoder({ output: (c, m) => { try { mux.addVideoChunk(c, m); got++; } catch (e) { encErr = e; } }, error: (e) => { encErr = e; } });
      enc.configure(cfg);
    }

    let frozen = null; // quadro do mapa congelado durante uma parada
    for (let f = 0; f < nFrames; f++) {
      if (signal && signal.aborted) throw new Error('cancelado');
      if (encErr) throw encErr;
      let tt = still ? total - 0.01 : f / FPS, k = 0;
      while (k < seg.length - 1 && tt >= seg[k].dur) { tt -= seg[k].dur; k++; }
      const s = seg[k], u = Math.min(1, tt / s.dur);
      g.clearRect(0, 0, W, H);
      if (s.kind === 'intro') {
        // de cima, vendo o trajeto todo, até a câmera de acompanhamento no início
        const c1 = camAt(0, 1), e = ease(Math.max(0, (u - 0.25) / 0.75));
        map.getSource('done').setData(EMPTY);
        await render({ center: [lerp(over.center.lng ?? over.center[0], c1.center[0], e), lerp(over.center.lat ?? over.center[1], c1.center[1], e)],
          zoom: lerp(over.zoom, c1.zoom, e), pitch: lerp(20, c1.pitch, e), bearing: angLerp(0, c1.bearing, e) });
        g.drawImage(map.getCanvas(), 0, 0, W, H); overlay(0, 'intro');
        frozen = null;
      } else if (s.kind === 'travel') {
        const d = lerp(s.d0, s.d1, u);
        map.getSource('done').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: lineOf(d) } });
        await render(camAt(d));
        g.drawImage(map.getCanvas(), 0, 0, W, H); overlay(d, 'travel');
        frozen = null;
      } else if (s.kind === 'stop') {
        const st = s.stop;
        if (!frozen) {
          map.getSource('done').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: lineOf(st.d) } });
          await render(camAt(st.d));
          frozen = await createImageBitmap(map.getCanvas());
          if (st.m.is360) await pano.load(st.m.blob);
        }
        g.drawImage(frozen, 0, 0, W, H);
        const fadeT = 0.6, a = Math.min(1, tt / fadeT, (s.dur - tt) / fadeT);
        g.globalAlpha = Math.max(0, a);
        if (st.m.is360) {
          const lap = opts.spin, yaw = 2 * Math.PI * Math.max(0, Math.min(1, (tt - 0.6) / lap));
          pano.draw(yaw); g.drawImage(pano.canvas, 0, 0, W, H);
        } else {
          const im = await getImg(st);
          const z = 1 + 0.08 * u, r = Math.max(W / im.width, H / im.height) * z;
          g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
          g.drawImage(im, (W - im.width * r) / 2, (H - im.height * r) / 2, im.width * r, im.height * r);
        }
        g.globalAlpha = 1;
        overlay(st.d, 'stop');
        // legenda da foto
        g.globalAlpha = Math.max(0, a);
        g.fillStyle = 'rgba(0,0,0,.55)'; roundRect(g, 40 * S, H - 190 * S, W - 80 * S, 120 * S, 24 * S); g.fill();
        g.fillStyle = '#fff'; g.font = F(34); g.textBaseline = 'top';
        g.fillText(`${st.m.is360 ? '🌐 ' : '📷 '}${st.m.title || (st.m.is360 ? 'Foto 360' : 'Foto')}`, 70 * S, H - 168 * S, W - 140 * S);
        g.font = F(24, 500); g.fillStyle = 'rgba(255,255,255,.8)';
        g.fillText(`${distLabel(st.d)}${st.m.t ? ' · ' + new Date(st.m.t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : ''}`, 70 * S, H - 118 * S, W - 140 * S);
        g.globalAlpha = 1;
        if (tt + 1 / FPS >= s.dur && frozen) { frozen.close && frozen.close(); frozen = null; }
      } else {
        // final: afasta e mostra o trajeto inteiro
        const c0 = camAt(D, 0), e = ease(Math.min(1, u / 0.7));
        map.getSource('done').setData({ type: 'Feature', geometry: { type: 'LineString', coordinates: P.map((p) => [p.lon, p.lat]) } });
        await render({ center: [lerp(c0.center[0], over.center.lng ?? over.center[0], e), lerp(c0.center[1], over.center.lat ?? over.center[1], e)],
          zoom: lerp(c0.zoom, over.zoom, e), pitch: lerp(c0.pitch, 35, e), bearing: angLerp(c0.bearing, 0, e) });
        g.drawImage(map.getCanvas(), 0, 0, W, H); overlay(D, 'outro');
      }
      if (still) {
        const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.92));
        return { blob, type: 'image/jpeg', canvas: out };
      }
      const vf = new VideoFrame(out, { timestamp: Math.round((f / FPS) * 1e6), duration: Math.round(1e6 / FPS) });
      try { enc.encode(vf, { keyFrame: f % 60 === 0 }); } finally { vf.close(); }
      while (enc.encodeQueueSize > 4) await sleep(5);
      if (onFrame && f % 6 === 0) onFrame(out);
      onProgress && onProgress(0.15 + 0.83 * (f + 1) / nFrames, 'Gravando o vídeo…');
    }
    await enc.flush();
    if (encErr) throw encErr;
    mux.finalize();
    onProgress && onProgress(1, 'Pronto');
    return { blob: new Blob([mux.target.buffer], { type: 'video/mp4' }), type: 'video/mp4', seconds: total, frames: got };
  } finally {
    for (const c of cleanup.reverse()) c();
  }
}

function roundRect(g, x, y, w, h, r) {
  g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
}
