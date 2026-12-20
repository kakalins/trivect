// Perguntas durante a atividade (item 58): bipe → pergunta falada → resposta por voz ou toque.
import * as voice from './voice.js';

const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
export const canListen = () => !!SR;

// Interpreta a resposta falada
export function interpret(text, options = []) {
  const t = (text || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  for (const o of options) if (o.words && o.words.some((w) => t.includes(w))) return o.value;
  if (/\b(nao|negativo|errado|nunca|cancela)\b/.test(t)) return 'no';
  if (/\b(sim|isso|confirm|certo|correto|pode|positivo|claro|exato|yes|ok)\b/.test(t)) return 'yes';
  return null;
}

// Escuta uma resposta curta. Devolve o texto ou null.
export function listen(ms = 7000) {
  return new Promise((res) => {
    if (!SR) return res(null);
    let done = false, rec;
    const finish = (v) => { if (done) return; done = true; try { rec.stop(); } catch (e) { /* ignora */ } res(v); };
    try {
      rec = new SR();
      rec.lang = 'pt-BR'; rec.interimResults = false; rec.maxAlternatives = 3; rec.continuous = false;
      rec.onresult = (e) => {
        const alts = [];
        for (const r of e.results) for (const a of r) alts.push(a.transcript);
        finish(alts.join(' | '));
      };
      rec.onerror = (e) => finish(e && e.error === 'not-allowed' ? '__blocked__' : null);
      rec.onend = () => finish(null);
      rec.start();
      setTimeout(() => finish(null), ms);
    } catch (e) { finish(null); }
  });
}

// Mostra o cartão da pergunta. q = { text, speak, options:[{label, value, words}] , timeoutMs }
// Devolve o valor escolhido, 'no', ou null (sem resposta).
export function askQuestion(q, { voiceOn = true, hosts = [] } = {}) {
  return new Promise((res) => {
    const cards = hosts.filter(Boolean).map((host) => {
      const c = document.createElement('div');
      c.className = 'qcard';
      c.innerHTML = `<div class="q-text">${q.html || q.text}</div>
        <div class="q-btns">
          <button class="ghost q-listen">🔊 Ouvir</button>
          ${SR ? '<button class="ghost q-mic">🎤 Falar</button>' : ''}
        </div>
        <div class="q-btns">${q.options.map((o, i) => `<button class="${i === 0 ? 'primary' : 'ghost'} q-opt" data-i="${i}">${o.label}</button>`).join('')}</div>
        <div class="q-heard"></div>`;
      host.prepend(c);
      return c;
    });
    let done = false;
    const finish = (v) => {
      if (done) return; done = true;
      cards.forEach((c) => c.remove());
      clearTimeout(timer);
      res(v);
    };
    const heard = (txt) => cards.forEach((c) => { c.querySelector('.q-heard').textContent = txt; });
    const tryListen = async () => {
      heard('🎤 Ouvindo…');
      const said = await listen(7000);
      if (done) return;
      if (said === '__blocked__') { heard('Toque em 🎤 Falar para responder com a voz.'); return; }
      if (!said) { heard('Não ouvi. Toque numa opção ou em 🎤 Falar.'); return; }
      const v = interpret(said, q.options);
      if (v) { heard(`Entendi: “${said.split(' | ')[0]}”`); setTimeout(() => finish(v), 600); }
      else heard(`Não entendi “${said.split(' | ')[0]}”. Diga sim ou não.`);
    };
    const speakAndListen = () => {
      voice.say(q.speak || q.text);
      // espera a fala terminar antes de ouvir
      const wait = Math.min(9000, 1200 + (q.speak || q.text).length * 65);
      setTimeout(() => { if (!done && SR) tryListen(); }, wait);
    };
    cards.forEach((c) => {
      c.querySelector('.q-listen').onclick = () => { voice.unlock(); speakAndListen(); };
      const mic = c.querySelector('.q-mic');
      if (mic) mic.onclick = () => tryListen();
      c.querySelectorAll('.q-opt').forEach((b) => (b.onclick = () => finish(q.options[+b.dataset.i].value)));
    });
    const timer = setTimeout(() => finish(null), q.timeoutMs || 3 * 60e3);
    // chama a atenção: bipe e, se a voz estiver ligada, fala e escuta
    voice.beep(2);
    if (voiceOn) setTimeout(speakAndListen, 700);
  });
}
