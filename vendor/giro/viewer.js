/* Giro 360: visualizador. Sem dependências, para poder ir embutido no arquivo compartilhado. */
(function (G) {
'use strict';
var RAD = Math.PI / 180;
function mul(a, b) { var r = [], i, j; for (i = 0; i < 3; i++) for (j = 0; j < 3; j++) r.push(a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j]); return r; }
function rotZ(a) { var c = Math.cos(a), s = Math.sin(a); return [c, -s, 0, s, c, 0, 0, 0, 1]; }
function rotX(a) { var c = Math.cos(a), s = Math.sin(a); return [1, 0, 0, 0, c, -s, 0, s, c]; }
function look(y, p) { var cy = Math.cos(y), sy = Math.sin(y), cp = Math.cos(p), sp = Math.sin(p); return [cy, -sy * sp, -sy * cp, -sy, -cy * sp, -cy * cp, 0, cp, -sp]; }
function device(e) {
  var a = e.alpha * RAD, b = e.beta * RAD, g = e.gamma * RAD, cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
  var R = [cA * cG - sA * sB * sG, -cB * sA, cA * sG + cG * sA * sB, cG * sA + cA * sB * sG, cA * cB, sA * sG - cA * cG * sB, -cB * sG, sB, cB * cG];
  var s = (G.screen && screen.orientation && typeof screen.orientation.angle === 'number') ? screen.orientation.angle : (G.orientation || 0);
  return s ? mul(R, rotZ(-s * RAD)) : R;
}
var VS = 'attribute vec2 p;varying vec2 q;uniform vec2 s;void main(){q=p*s;gl_Position=vec4(p,0.,1.);}';
var FS = 'precision highp float;varying vec2 q;uniform mat3 m;uniform sampler2D t;void main(){vec3 d=normalize(m*vec3(q,-1.));' +
  'gl_FragColor=texture2D(t,vec2(atan(d.x,d.y)/6.28318530718+.5,.5-asin(clamp(d.z,-1.,1.))/3.14159265359));}';

function Viewer(box, opt) {
  var me = this; opt = opt || {};
  me.box = box; me.yaw = 0; me.pitch = 0; me.fov = 88; me.gyro = false; me.offY = 0; me.offP = 0; me.vy = 0; me.vp = 0; me.dirty = true; me.dev = null; me.opt = opt;
  var c = me.canvas = document.createElement('canvas');
  c.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block;touch-action:none;cursor:grab;outline:none';
  c.tabIndex = 0; c.setAttribute('role', 'img'); c.setAttribute('aria-label', 'Imagem 360. Arraste ou use as setas para olhar em volta.');
  box.appendChild(c);
  var gl = me.gl = c.getContext('webgl2', { antialias: false, alpha: false }) || c.getContext('webgl', { antialias: false, alpha: false });
  if (!gl) throw new Error('Este navegador não oferece WebGL, necessário para navegar na imagem.');
  var sh = function (t, s) { var o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); return o; }, pr = gl.createProgram();
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(pr); gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  var a = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  me.uM = gl.getUniformLocation(pr, 'm'); me.uS = gl.getUniformLocation(pr, 's'); me.tex = gl.createTexture();
  me.off = []; me._bind();
  var tick = function () { if (me.dead) return; me._step(); me.raf = requestAnimationFrame(tick); }; tick();
}
Viewer.prototype = {
  on: function (t, e, f, o) { t.addEventListener(e, f, o); this.off.push(function () { t.removeEventListener(e, f, o); }); },
  /** aceita Blob, <img> carregada ou ImageBitmap */
  load: function (src) {
    var me = this, gl = me.gl;
    var put = function (im) {
      var W = im.naturalWidth || im.width, H = im.naturalHeight || im.height, max = gl.getParameter(gl.MAX_TEXTURE_SIZE), s = im, w2 = gl.texImage3D;
      if (W > max || (!w2 && (W & (W - 1)))) { // reduz; WebGL 1 só repete texturas potência de 2
        var w = Math.min(max, w2 ? max : Math.pow(2, Math.round(Math.log(W) / Math.LN2)), 4096); s = document.createElement('canvas'); s.width = w; s.height = w / 2; s.getContext('2d').drawImage(im, 0, 0, w, w / 2);
      }
      gl.bindTexture(gl.TEXTURE_2D, me.tex); gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, s);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      me.ready = true; me.dirty = true; if (im.close) im.close();
    };
    if (!(G.Blob && src instanceof Blob)) { put(src); return Promise.resolve(); }
    return new Promise(function (ok, no) {
      var u = URL.createObjectURL(src), im = new Image();
      im.onload = function () { try { put(im); ok(); } catch (e) { no(e); } URL.revokeObjectURL(u); };
      im.onerror = function () { URL.revokeObjectURL(u); no(new Error('Não foi possível abrir esta imagem.')); }; im.src = u;
    });
  },
  _f: function () { return 0.5 * Math.max(this.canvas.clientWidth, this.canvas.clientHeight) / Math.tan(this.fov * RAD / 2); },
  _turn: function (dx, dy) { // em radianos
    if (this.gyro && this.dev) { this.offY += dx; this.offP = Math.max(-1.5, Math.min(1.5, this.offP + dy)); }
    else { this.yaw += dx; this.pitch = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, this.pitch + dy)); }
    this.dirty = true;
  },
  zoom: function (k) { this.fov = Math.max(18, Math.min(120, 2 * Math.atan(Math.tan(this.fov * RAD / 2) / k) / RAD)); this.dirty = true; },
  _bind: function () {
    var me = this, c = me.canvas, P = {}, ids = function () { return Object.keys(P); }, lastT = 0, moved = 0, tapT = 0, pinch = 0;
    me.on(c, 'pointerdown', function (e) { try { c.setPointerCapture(e.pointerId); } catch (x) {} P[e.pointerId] = [e.clientX, e.clientY]; me.vy = me.vp = 0; me.drag = true; if (ids().length === 1) moved = 0; pinch = 0; lastT = e.timeStamp; c.style.cursor = 'grabbing'; });
    me.on(c, 'pointermove', function (e) {
      var o = P[e.pointerId]; if (!o) return; var n = ids().length, f = me._f(), dx = -(e.clientX - o[0]) / f / n, dy = (e.clientY - o[1]) / f / n;
      P[e.pointerId] = [e.clientX, e.clientY]; moved += Math.abs(dx * f) + Math.abs(dy * f); me._turn(dx, dy);
      if (n === 2) { var k = ids(), d = Math.hypot(P[k[0]][0] - P[k[1]][0], P[k[0]][1] - P[k[1]][1]); if (pinch) me.zoom(d / pinch); pinch = d; me.vy = me.vp = 0; }
      else { var dt = Math.max(4, e.timeStamp - lastT); me.vy = me.vy * 0.5 + 0.5 * dx / dt; me.vp = me.vp * 0.5 + 0.5 * dy / dt; }
      lastT = e.timeStamp;
    });
    var up = function (e) {
      if (!P[e.pointerId]) return; delete P[e.pointerId]; pinch = 0; if (ids().length) return; me.drag = false; c.style.cursor = 'grab';
      if (e.timeStamp - lastT > 60) me.vy = me.vp = 0;
      if (moved < 6 && e.type === 'pointerup') {
        if (e.timeStamp - tapT < 320) { tapT = 0; clearTimeout(me.tap); me.zoom(me.fov > 60 ? 2.2 : 1 / 2.2); }
        else { tapT = e.timeStamp; me.tap = setTimeout(function () { if (me.opt.onTap) me.opt.onTap(); }, 330); }
      }
    };
    me.on(c, 'pointerup', up); me.on(c, 'pointercancel', up);
    me.on(c, 'wheel', function (e) { e.preventDefault(); me.zoom(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015))); }, { passive: false });
    me.on(me.box, 'gesturestart', function (e) { e.preventDefault(); });
    me.on(c, 'keydown', function (e) {
      var s = 0.12 * me.fov / 88, k = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, s], ArrowDown: [0, -s] }[e.key];
      if (k) { e.preventDefault(); me._turn(k[0], k[1]); } else if (e.key === '+' || e.key === '=') me.zoom(1.2); else if (e.key === '-') me.zoom(1 / 1.2);
    });
    me.on(G, 'resize', function () { me.dirty = true; });
    me.onDev = function (e) { if (e.alpha === null || e.beta === null) return; me.dev = device(e); if (me.gyro === 'start') me._anchor(); me.dirty = true; };
  },
  _anchor: function () { // continua olhando para onde já olhava
    var R = this.dev, x = -R[2], y = -R[5]; if (Math.hypot(x, y) < 0.35) { var s = R[8] > 0 ? 1 : -1; x = s * R[1]; y = s * R[4]; }
    this.offY = this.yaw - Math.atan2(x, y); this.offP = 0; this.gyro = true;
  },
  /** chame a partir de um toque: o iPhone exige isso para liberar os sensores */
  setGyro: function (on) {
    var me = this, D = G.DeviceOrientationEvent;
    if (!on) { if (me.gyro === true && me.dev) { var M = me._m(); me.yaw = Math.atan2(-M[2], -M[5]); me.pitch = Math.asin(Math.max(-1, Math.min(1, -M[8]))); } me.gyro = false; me.dev = null; G.removeEventListener('deviceorientation', me.onDev); me.dirty = true; return Promise.resolve(false); }
    if (!D) return Promise.reject(new Error('Este aparelho não tem sensor de movimento.'));
    return (D.requestPermission ? D.requestPermission() : Promise.resolve('granted')).then(function (r) {
      if (r !== 'granted') throw new Error('Acesso ao movimento negado. Feche e abra de novo para permitir.');
      me.gyro = 'start'; me.dev = null; G.addEventListener('deviceorientation', me.onDev);
      return new Promise(function (ok, no) { var n = 0, t = setInterval(function () { if (me.dead) { clearInterval(t); return; } if (me.gyro === true) { clearInterval(t); ok(true); } else if (++n > 15) { clearInterval(t); me.setGyro(false); no(new Error('Este aparelho não tem sensor de movimento.')); } }, 100); });
    });
  },
  _m: function () { return this.gyro === true && this.dev ? mul(mul(rotZ(-this.offY), this.dev), rotX(this.offP)) : look(this.yaw, this.pitch); },
  _step: function () {
    var me = this, c = me.canvas, now = performance.now(), dt = Math.min(50, now - (me.t || now)); me.t = now;
    if (!me.drag && (Math.abs(me.vy) > 1e-6 || Math.abs(me.vp) > 1e-6)) { me._turn(me.vy * dt, me.vp * dt); var k = Math.exp(-dt / 260); me.vy *= k; me.vp *= k; }
    var d = Math.min(3, G.devicePixelRatio || 1), w = Math.round(c.clientWidth * d), h = Math.round(c.clientHeight * d);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; me.dirty = true; }
    if (!me.dirty || !me.ready || !w) return; me.dirty = false;
    var gl = me.gl, f = me._f() * d, M = me._m(); gl.viewport(0, 0, w, h);
    gl.uniform2f(me.uS, w / 2 / f, h / 2 / f); gl.uniformMatrix3fv(me.uM, false, new Float32Array([M[0], M[3], M[6], M[1], M[4], M[7], M[2], M[5], M[8]])); gl.drawArrays(gl.TRIANGLES, 0, 3);
  },
  destroy: function () { this.dead = true; cancelAnimationFrame(this.raf); clearTimeout(this.tap); G.removeEventListener('deviceorientation', this.onDev); this.off.forEach(function (f) { f(); }); var x = this.gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); this.canvas.remove(); }
};
G.GiroViewer = Viewer;
})(window);
