// Avisos por voz (fala em português).
const hasTTS = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

// No iPhone, a fala precisa ser "liberada" por um toque do usuário.
export function unlock() {
  if (!hasTTS()) return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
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
