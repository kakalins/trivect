// Lê o arquivo que o app Saúde exporta ("Exportar Todos os Dados de Saúde").
// O arquivo pode ter centenas de MB, então é lido aos pedaços (streaming), sem carregar tudo na memória.
/* global fflate */
import * as db from './db.js';

const MAP = {
  HKQuantityTypeIdentifierHeartRate: 'hr',
  HKQuantityTypeIdentifierRestingHeartRate: 'rhr',
  HKQuantityTypeIdentifierStepCount: 'steps',
  HKQuantityTypeIdentifierOxygenSaturation: 'spo2',
  HKQuantityTypeIdentifierActiveEnergyBurned: 'kcal',
  HKQuantityTypeIdentifierBodyMass: 'weight',
  HKCategoryTypeIdentifierSleepAnalysis: 'sleep',
};

// "2026-12-19 08:00:00 -0300" → milissegundos
export function toTs(s) {
  const m = s && s.match(/^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ([+-]\d\d)(\d\d)$/);
  return m ? Date.parse(`${m[1]}T${m[2]}${m[3]}:${m[4]}`) : Date.parse(s);
}
const attr = (tag, name) => { const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`)); return m ? m[1] : null; };
const unesc = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n));

export function createParser(sinceMs) {
  let carry = '';
  const st = { batch: [], total: 0, counts: {}, t0: Infinity, t1: -Infinity };
  const rec = (tag) => {
    const type = MAP[attr(tag, 'type')];
    if (!type) return;
    const t = toTs(attr(tag, 'startDate'));
    if (!(t >= sinceMs)) return;
    const src = unesc(attr(tag, 'sourceName') || '');
    const raw = attr(tag, 'value');
    const s = { type, t, t2: null, src };
    if (type === 'sleep' || type === 'steps') s.t2 = toTs(attr(tag, 'endDate'));
    if (type === 'sleep') { s.stage = (raw || '').replace('HKCategoryValueSleepAnalysis', ''); s.v = null; }
    else {
      s.v = parseFloat(raw);
      if (!isFinite(s.v)) return;
      if (type === 'spo2' && s.v <= 1) s.v *= 100;
      if (type === 'weight' && /lb/.test(attr(tag, 'unit') || '')) s.v *= 0.4536;
    }
    s.id = `${type}|${t}|${s.t2 ?? ''}|${s.v ?? s.stage}|${src}`;
    st.batch.push(s); st.total++;
    st.counts[type] = (st.counts[type] || 0) + 1;
    if (t < st.t0) st.t0 = t; if (t > st.t1) st.t1 = t;
  };
  return {
    st,
    push(text) {
      carry += text;
      const re = /<Record\b[^>]*>/g;
      let m, end = 0;
      while ((m = re.exec(carry))) { end = re.lastIndex; rec(m[0]); }
      const lt = carry.lastIndexOf('<');
      carry = lt >= end ? carry.slice(lt) : '';
    },
  };
}

// file: o .zip (ou o .xml de dentro dele). Devolve { total, counts, t0, t1 }
export async function importHealthExport(file, { sinceMs = 0, onProgress, signal } = {}) {
  const isZip = /\.zip$/i.test(file.name) || /zip/.test(file.type);
  const P = createParser(sinceMs);
  const dec = new TextDecoder();
  const flush = async () => { if (P.st.batch.length) { const b = P.st.batch; P.st.batch = []; await db.putMany('health', b); } };
  const reader = file.stream().getReader();
  let read = 0, found = !isZip, err = null;
  let uz = null;
  if (isZip) {
    if (typeof fflate === 'undefined') throw new Error('leitor de zip indisponível');
    uz = new fflate.Unzip();
    uz.register(fflate.UnzipInflate);
    uz.onfile = (f) => {
      const name = f.name || '';
      // o arquivo principal: apple_health_export/export.xml (o nome pode vir traduzido, ex.: exportação.xml)
      if (!/\.xml$/i.test(name) || /cda|workout-routes|electrocardiogram/i.test(name)) return;
      found = true;
      f.ondata = (e, chunk, final) => { if (e) { err = e; return; } P.push(dec.decode(chunk, { stream: !final })); };
      f.start();
    };
  }
  for (;;) {
    if (signal && signal.aborted) throw new Error('importação cancelada');
    const { done, value } = await reader.read();
    if (done) { if (uz) uz.push(new Uint8Array(0), true); else P.push(dec.decode()); break; }
    read += value.length;
    if (uz) uz.push(value); else P.push(dec.decode(value, { stream: true }));
    if (err) throw new Error('o arquivo zip parece corrompido');
    if (P.st.batch.length >= 5000) await flush();
    if (onProgress) onProgress(read / (file.size || 1), P.st.total);
  }
  await flush();
  if (!found) throw new Error('não encontrei os dados do Saúde neste zip');
  return { total: P.st.total, counts: P.st.counts, t0: P.st.t0, t1: P.st.t1 };
}
