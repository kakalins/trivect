// Tipos de atividade do Trivect.
// cat: 'foot' (a pé) ou 'water' (embarcação)
// speed: 'pace' (min/km), 'kmh' ou 'kn' (nós)
// dist: 'km' ou 'mn' (milha náutica)
export const TYPES = [
  { id: 'caminhada',   label: 'Caminhada',              icon: '🚶', cat: 'foot',  speed: 'pace', dist: 'km', maxSpd: 12 },
  { id: 'corrida',     label: 'Corrida',                icon: '🏃', cat: 'foot',  speed: 'pace', dist: 'km', maxSpd: 12 },
  { id: 'intervalado', label: 'Treino intervalado',     icon: '🔁', cat: 'foot',  speed: 'pace', dist: 'km', maxSpd: 12 },
  { id: 'trilha',      label: 'Trilha',                 icon: '🥾', cat: 'foot',  speed: 'kmh',  dist: 'km', maxSpd: 12 },
  { id: 'vela',        label: 'Vela (barco pequeno)',   icon: '⛵', cat: 'water', speed: 'kn',   dist: 'mn', maxSpd: 25 },
  { id: 'vela_oceano', label: 'Vela (oceano/cruzeiro)', icon: '🧭', cat: 'water', speed: 'kn',   dist: 'mn', maxSpd: 25 },
  { id: 'caiaque',     label: 'Caiaque',                icon: '🛶', cat: 'water', speed: 'kmh',  dist: 'km', maxSpd: 15 },
  { id: 'canoa',       label: 'Canoa havaiana',         icon: '🌺', cat: 'water', speed: 'kmh',  dist: 'km', maxSpd: 15 },
  { id: 'remo',        label: 'Remo',                   icon: '🚣', cat: 'water', speed: 'kmh',  dist: 'km', maxSpd: 15 },
  { id: 'motor',       label: 'Barco a motor',          icon: '🚤', cat: 'water', speed: 'kn',   dist: 'mn', maxSpd: 35 },
  { id: 'jetski',      label: 'Jet ski',                icon: '🌊', cat: 'water', speed: 'kn',   dist: 'mn', maxSpd: 35 },
];

export const typeById = (id) => TYPES.find((t) => t.id === id) || TYPES[0];
export const splitLenFor = (id) => (typeById(id).dist === 'mn' ? 1852 : 1000);

// Ícones de linha (mesmo traço da barra inferior). Use typeSvg(id) em HTML; t.icon (emoji) fica para texto puro.
const P = {
  caminhada: '<circle cx="12" cy="3.8" r="2"/><path d="M12 7v6.5"/><path d="M12 13.5 9 21"/><path d="M12 13.5l3 3V21"/><path d="M12 9l-3.5 3.5M12 9l3.5 2.5"/>',
  corrida: '<circle cx="16" cy="4" r="2"/><path d="M14 7.5 11 13l4 3-1.5 5.5"/><path d="M11 13l-2.5 3.5H4"/><path d="M14 7.5 9.5 8 7 11"/><path d="M14.5 8l2.5 3.5h3"/>',
  intervalado: '<circle cx="12" cy="14" r="7"/><path d="M12 14v-4M10 3h4M12 3v4M18.5 7.5 20 6"/><path d="M9 14h3"/>',
  trilha: '<path d="M2 20 9 8l4 6 3-4 6 10H2z"/><path d="M9 8l1.5 3.5"/><path d="M7 20c1-2 3-2 4-4" stroke-dasharray="1.5 2.2"/>',
  vela: '<path d="M12 3v13"/><path d="M12 4l7 11h-7"/><path d="M11 7l-5 8h5"/><path d="M3 18h18l-2.5 3h-13z"/>',
  vela_oceano: '<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5z"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2"/>',
  caiaque: '<path d="M2 15c6 3 14 3 20 0-6-2.5-14-2.5-20 0z"/><path d="M5 5l14 14"/><path d="M3.5 3.5l3 0.3-.3 3zM20.5 20.5l-3-.3.3-3z"/>',
  canoa: '<path d="M2 16c6 2.5 14 2.5 20 0"/><path d="M4 11h16"/><path d="M7 16v-5M17 16v-5"/><path d="M12 3v10M10.5 13h3"/>',
  remo: '<path d="M3 15h18l-2.5 4h-13z"/><path d="M8 15 3 6M16 15l5-9"/><circle cx="12" cy="9" r="2"/><path d="M12 11v4"/>',
  motor: '<path d="M2 15h14l6-5H9z"/><path d="M9 10l2-3h3"/><path d="M3 19h6M12 19h4M19 19h2"/>',
  jetski: '<path d="M2 12c2.5-2.5 5-2.5 7.5 0s5 2.5 7.5 0 4-2.5 5-1"/><path d="M2 17c2.5-2.5 5-2.5 7.5 0s5 2.5 7.5 0 4-2.5 5-1"/><path d="M6 8l4-4h4l-2 3"/>',
};
export const typeSvg = (id) => `<svg class="tsvg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[id] || P.caminhada}</svg>`;
