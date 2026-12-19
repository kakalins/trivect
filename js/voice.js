// Avisos por voz (fala em português).
let actx = null;
const hasTTS = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

// No iPhone, a fala precisa ser "liberada" por um toque do usuário.
export function unlock() {
  if (!hasTTS()) return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  } catch (e) { /* ignora */ }
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
  } catch (e) { /* ignora */ }
}

function pickVoice() {
  const vs = speechSynthesis.getVoices();
  return vs.find((v) => v.lang === 'pt-BR') || vs.find((v) => (v.lang || '').toLowerCase().startsWith('pt'));
}

export function say(text) {
  if (!hasTTS()) return;
  try {
    // Abaixa a música em vez de pará-la, quando o iOS permitir
    try { if (navigator.audioSession) navigator.audioSession.type = 'transient'; } catch (e) { /* ignora */ }
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'pt-BR';
    const v = pickVoice();
    if (v) u.voice = v;
    speechSynthesis.speak(u);
  } catch (e) { /* ignora */ }
}

export function durWords(sec) {
  sec = Math.round(sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const parts = [];
  if (h) parts.push(`${h} ${h === 1 ? 'hora' : 'horas'}`);
  if (m) parts.push(`${m} ${m === 1 ? 'minuto' : 'minutos'}`);
  if (s || !parts.length) parts.push(`${s} ${s === 1 ? 'segundo' : 'segundos'}`);
  return parts.length > 1 ? parts.slice(0, -1).join(', ') + ' e ' + parts.at(-1) : parts[0];
}

// Bipe curto (para chamar atenção sem fone de ouvido)
export function beep(times = 2) {
  try {
    actx = actx || new (window.AudioContext || window.webkitAudioContext)();
    if (actx.state === 'suspended') actx.resume();
    for (let i = 0; i < times; i++) {
      const o = actx.createOscillator(), g = actx.createGain();
      const t0 = actx.currentTime + i * 0.25;
      o.frequency.value = 880; o.connect(g); g.connect(actx.destination);
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.4, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.18);
      o.start(t0); o.stop(t0 + 0.2);
    }
  } catch (e) { /* ignora */ }
}
