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
