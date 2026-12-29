// Previsão do tempo (terra) e condições do mar (vento, ondas, maré, água) — Open-Meteo, sem chave.

const WMO = {
  0: ['☀️', 'Céu limpo'], 1: ['🌤', 'Poucas nuvens'], 2: ['⛅', 'Parcialmente nublado'], 3: ['☁️', 'Nublado'],
  45: ['🌫', 'Neblina'], 48: ['🌫', 'Neblina com geada'],
  51: ['🌦', 'Garoa fraca'], 53: ['🌦', 'Garoa'], 55: ['🌧', 'Garoa forte'], 56: ['🌧', 'Garoa congelante'], 57: ['🌧', 'Garoa congelante'],
  61: ['🌦', 'Chuva fraca'], 63: ['🌧', 'Chuva'], 65: ['🌧', 'Chuva forte'], 66: ['🌧', 'Chuva congelante'], 67: ['🌧', 'Chuva congelante'],
  71: ['🌨', 'Neve fraca'], 73: ['🌨', 'Neve'], 75: ['❄️', 'Neve forte'], 77: ['🌨', 'Grãos de neve'],
  80: ['🌦', 'Pancadas de chuva'], 81: ['🌧', 'Pancadas de chuva'], 82: ['⛈', 'Pancadas fortes'],
  85: ['🌨', 'Pancadas de neve'], 86: ['🌨', 'Pancadas de neve'],
  95: ['⛈', 'Trovoadas'], 96: ['⛈', 'Trovoadas com granizo'], 99: ['⛈', 'Trovoadas com granizo'],
};
export const wmo = (c) => WMO[c] || ['🌡', '—'];

const cache = new Map();
async function getJSON(url, maxAgeMs = 20 * 60e3) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.t < maxAgeMs) return hit.data;
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error('serviço de previsão indisponível');
    const data = await r.json();
    cache.set(url, { t: Date.now(), data });
    try { localStorage.setItem('trivect.wx.' + url, JSON.stringify({ t: Date.now(), data })); } catch (e) { /* ignora */ }
    return data;
  } catch (e) {
    // sem internet: usa a última previsão guardada, avisando a idade dela
    try { const s = JSON.parse(localStorage.getItem('trivect.wx.' + url)); if (s) { s.data.__stale = s.t; return s.data; } } catch (x) { /* ignora */ }
    throw e;
  }
}
const ll = (lat, lon) => `latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}`;

export async function landForecast(lat, lon) {
  const j = await getJSON(`https://api.open-meteo.com/v1/forecast?${ll(lat, lon)}&timezone=auto&forecast_days=6` +
    '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation,is_day' +
    '&hourly=temperature_2m,precipitation_probability,weather_code,wind_speed_10m' +
    '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,precipitation_sum,sunrise,sunset,uv_index_max');
  return j;
}

export async function seaForecast(lat, lon) {
  const [w, m] = await Promise.all([
    getJSON(`https://api.open-meteo.com/v1/forecast?${ll(lat, lon)}&timezone=auto&forecast_days=3&wind_speed_unit=kn` +
      '&current=temperature_2m,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m' +
      '&hourly=wind_speed_10m,wind_direction_10m,wind_gusts_10m,precipitation_probability,weather_code,temperature_2m&daily=sunrise,sunset'),
    getJSON(`https://marine-api.open-meteo.com/v1/marine?${ll(lat, lon)}&timezone=auto&forecast_days=3` +
      '&current=wave_height,wave_direction,wave_period,sea_surface_temperature' +
      '&hourly=wave_height,wave_direction,wave_period,sea_level_height_msl,sea_surface_temperature').catch(() => null),
  ]);
  return { w, m };
}

// Marés altas e baixas a partir da altura do nível do mar (máximos e mínimos locais)
export function tideEvents(times, levels) {
  const out = [];
  for (let i = 1; i < levels.length - 1; i++) {
    const a = levels[i - 1], b = levels[i], c = levels[i + 1];
    if (a == null || b == null || c == null) continue;
    if (b > a && b >= c) out.push({ time: times[i], h: b, kind: 'alta' });
    else if (b < a && b <= c) out.push({ time: times[i], h: b, kind: 'baixa' });
  }
  return out;
}

// Busca de lugares pelo nome
export async function geocode(q) {
  const j = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=pt&format=json`, 864e5);
  return (j.results || []).map((r) => ({ name: r.name, sub: [r.admin1, r.country].filter(Boolean).join(', '), lat: r.latitude, lon: r.longitude }));
}

// Nome do lugar para a posição do GPS (OpenStreetMap Nominatim, uso leve e guardado em cache)
export async function placeName(lat, lon) {
  const key = `trivect.pn.${lat.toFixed(2)},${lon.toFixed(2)}`;
  try { const c = localStorage.getItem(key); if (c) return c; } catch (e) { /* ignora */ }
  try {
    const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=12&accept-language=pt-BR&lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`);
    if (!r.ok) return null;
    const j = await r.json(), a = j.address || {};
    const name = a.suburb || a.town || a.city || a.village || a.municipality || a.county || j.name || null;
    const city = a.city || a.town || a.municipality;
    const out = name && city && city !== name ? `${name}, ${city}` : name;
    if (out) try { localStorage.setItem(key, out); } catch (e) { /* ignora */ }
    return out;
  } catch (e) { return null; }
}

// Índice da hora atual numa lista horária no fuso do lugar
export function nowIndex(times, utcOffsetSeconds) {
  const local = new Date(Date.now() + (utcOffsetSeconds || 0) * 1000).toISOString().slice(0, 13);
  const i = times.findIndex((t) => t.slice(0, 13) === local);
  return i < 0 ? 0 : i;
}
