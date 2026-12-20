// Guia ilustrado: como levar os dados da Mi Band para o Trivect pelo app Saúde.
// As telas são desenhos simplificados (não são capturas do iPhone).

const F = 'font-family="-apple-system,system-ui,sans-serif"';
const tap = (x, y) => `<circle cx="${x}" cy="${y}" r="17" fill="none" stroke="#ff6b35" stroke-width="3"/>
  <circle cx="${x}" cy="${y}" r="7" fill="#ff6b35" opacity=".85"/>
  <path d="M${x + 12} ${y + 14} l14 18" stroke="#ff6b35" stroke-width="3" stroke-linecap="round"/>`;
const row = (y, label, opts = {}) => `<rect x="18" y="${y}" width="164" height="30" rx="7" fill="${opts.hl ? '#ffe3d6' : '#fff'}" stroke="${opts.hl ? '#ff6b35' : '#e3e7ea'}" stroke-width="${opts.hl ? 2 : 1}"/>
  <text x="28" y="${y + 19}" font-size="${opts.small ? 8.2 : 11}" ${F} fill="${opts.color || '#1c2427'}" font-weight="${opts.hl ? 600 : 400}">${label}</text>
  ${opts.toggle ? `<rect x="146" y="${y + 8}" width="26" height="15" rx="7.5" fill="#34c759"/><circle cx="165" cy="${y + 15.5}" r="6" fill="#fff"/>` : opts.chev === false ? '' : `<text x="170" y="${y + 19}" font-size="11" ${F} fill="#9aa5aa">›</text>`}`;
const phone = (title, body, bg = '#f2f4f6') => `<svg viewBox="0 0 200 380" class="guide-phone" role="img" aria-label="${title}">
  <rect x="2" y="2" width="196" height="376" rx="30" fill="#1b1f22"/>
  <rect x="9" y="9" width="182" height="362" rx="24" fill="${bg}"/>
  <rect x="72" y="15" width="56" height="14" rx="7" fill="#1b1f22"/>
  <text x="22" y="25" font-size="9" ${F} fill="#1c2427" font-weight="600">9:41</text>
  ${body}
  <rect x="70" y="362" width="60" height="4" rx="2" fill="#1c2427" opacity=".5"/></svg>`;

const step1 = phone('Mi Fitness: Perfil, Dados de terceiros, Saúde', `
  <text x="18" y="58" font-size="16" ${F} font-weight="700" fill="#1c2427">Perfil</text>
  <circle cx="34" cy="86" r="14" fill="#ff8a3d"/><text x="56" y="90" font-size="11" ${F} fill="#1c2427">Seu nome</text>
  ${row(112, 'Meus dispositivos')}${row(148, 'Metas')}${row(184, 'Dados de terceiros', { hl: true })}${tap(150, 199)}
  <path d="M100 222 v14" stroke="#9aa5aa" stroke-width="2" marker-end="url(#a)"/>
  <rect x="18" y="246" width="164" height="94" rx="9" fill="#fff" stroke="#e3e7ea"/>
  <text x="28" y="266" font-size="10" ${F} fill="#6b7780">Dados de terceiros</text>
  <rect x="28" y="276" width="20" height="20" rx="5" fill="#ff2d55"/><path d="M38 291 c-6-4-8-7-6-10 c2-2 4-1 6 1 c2-2 4-3 6-1 c2 3 0 6-6 10z" fill="#fff"/>
  <text x="56" y="290" font-size="11" ${F} font-weight="600" fill="#1c2427">Saúde</text>
  <rect x="146" y="280" width="26" height="15" rx="7.5" fill="#34c759"/><circle cx="165" cy="287.5" r="6" fill="#fff"/>
  <text x="28" y="318" font-size="9" ${F} fill="#6b7780">Ligue: frequência cardíaca,</text>
  <text x="28" y="330" font-size="9" ${F} fill="#6b7780">sono, passos, oxigênio no sangue</text>
  <defs><marker id="a" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0 L10 5 L0 10z" fill="#9aa5aa"/></marker></defs>`, '#f6f7f9');

const step2 = phone('App Saúde: tocar na sua foto', `
  <text x="18" y="62" font-size="18" ${F} font-weight="700" fill="#1c2427">Resumo</text>
  <circle cx="166" cy="56" r="12" fill="#8e9aa3"/><circle cx="166" cy="52" r="4.5" fill="#fff"/><path d="M158 63 q8-9 16 0" fill="#fff"/>
  ${tap(166, 56)}
  <rect x="18" y="90" width="164" height="70" rx="10" fill="#fff"/><text x="28" y="108" font-size="10" ${F} fill="#ff2d55" font-weight="600">♥ Frequência Cardíaca</text>
  <text x="28" y="140" font-size="20" ${F} font-weight="700" fill="#1c2427">72 <tspan font-size="10" fill="#6b7780">BPM</tspan></text>
  <rect x="18" y="170" width="164" height="70" rx="10" fill="#fff"/><text x="28" y="188" font-size="10" ${F} fill="#5ac8fa" font-weight="600">☾ Sono</text>
  <text x="28" y="220" font-size="20" ${F} font-weight="700" fill="#1c2427">7 <tspan font-size="10" fill="#6b7780">h</tspan> 25 <tspan font-size="10" fill="#6b7780">min</tspan></text>
  <rect x="18" y="250" width="164" height="70" rx="10" fill="#fff"/><text x="28" y="268" font-size="10" ${F} fill="#ff9500" font-weight="600">🔥 Passos</text>
  <text x="28" y="300" font-size="20" ${F} font-weight="700" fill="#1c2427">8.240</text>`);

const step3 = phone('Exportar Todos os Dados de Saúde', `
  <text x="100" y="56" font-size="12" ${F} font-weight="600" fill="#1c2427" text-anchor="middle">Seu nome</text>
  ${row(72, 'Detalhes de Saúde')}${row(106, 'Ficha Médica')}${row(140, 'Dispositivos')}${row(174, 'Privacidade')}
  ${row(222, 'Exportar Todos os Dados de Saúde', { hl: true, small: true, color: '#007aff', chev: false })}${tap(176, 252)}
  <rect x="22" y="272" width="156" height="78" rx="12" fill="#fff" stroke="#e3e7ea"/>
  <text x="100" y="292" font-size="9.5" ${F} fill="#1c2427" text-anchor="middle">Deseja exportar todos os dados?</text>
  <line x1="22" y1="304" x2="178" y2="304" stroke="#e3e7ea"/>
  <text x="100" y="322" font-size="11" ${F} fill="#007aff" font-weight="700" text-anchor="middle">Exportar</text>
  <line x1="22" y1="330" x2="178" y2="330" stroke="#e3e7ea"/>
  <text x="100" y="344" font-size="10" ${F} fill="#007aff" text-anchor="middle">Cancelar</text>`);

const step4 = phone('Salvar em Arquivos', `
  <rect x="9" y="120" width="182" height="251" rx="20" fill="#fff"/>
  <rect x="22" y="134" width="30" height="36" rx="5" fill="#e9eef2"/><text x="37" y="157" font-size="8" ${F} fill="#6b7780" text-anchor="middle">ZIP</text>
  <text x="60" y="150" font-size="10" ${F} font-weight="600" fill="#1c2427">exportação.zip</text>
  <text x="60" y="163" font-size="9" ${F} fill="#6b7780">arquivo zip</text>
  ${[0, 1, 2, 3].map((i) => `<circle cx="${40 + i * 40}" cy="200" r="15" fill="${['#34c759', '#5ac8fa', '#ffcc00', '#af52de'][i]}"/>`).join('')}
  ${row(232, 'Copiar', { chev: false })}${row(266, 'Salvar em Arquivos', { hl: true, chev: false })}${tap(150, 281)}
  <text x="160" y="285" font-size="12" ${F} fill="#007aff">📁</text>
  ${row(300, 'Editar Ações…', { chev: false, color: '#007aff' })}`);

const step5 = phone('Trivect: Importar exportação do Saúde', `
  <text x="18" y="58" font-size="15" ${F} font-weight="700" fill="#eef4f3">Progresso</text>
  <text x="18" y="82" font-size="8.5" ${F} fill="#8fa7a6" letter-spacing=".8">SAÚDE · MI BAND</text>
  <rect x="18" y="92" width="164" height="34" rx="9" fill="#ff6b35"/>
  <text x="24" y="113" font-size="8.4" ${F} fill="#fff" font-weight="700">📦 Importar exportação do Saúde</text>${tap(178, 124)}
  <text x="28" y="160" font-size="9.5" ${F} fill="#8fa7a6">① escolha o arquivo</text>
  <rect x="18" y="168" width="164" height="36" rx="8" fill="#1a3038" stroke="#ff6b35" stroke-width="2"/>
  <text x="28" y="190" font-size="10" ${F} fill="#eef4f3">🗜 exportação.zip</text>${tap(160, 186)}
  <text x="28" y="230" font-size="9.5" ${F} fill="#8fa7a6">② escolha o período</text>
  <rect x="18" y="238" width="164" height="26" rx="7" fill="#1a3038"/><text x="100" y="255" font-size="9.5" ${F} fill="#eef4f3" text-anchor="middle">Últimos 30 dias</text>
  <rect x="18" y="268" width="164" height="26" rx="7" fill="#1a3038"/><text x="100" y="285" font-size="9.5" ${F} fill="#eef4f3" text-anchor="middle">Últimos 90 dias</text>
  <rect x="18" y="298" width="164" height="26" rx="7" fill="#ff6b35"/><text x="100" y="315" font-size="9.5" ${F} fill="#fff" font-weight="700" text-anchor="middle">Último ano (1ª vez)</text>${tap(170, 311)}`, '#0b1618');

export const STEPS = [
  { img: step1, title: 'Só na primeira vez: no Mi Fitness', text: 'Abra o <b>Mi Fitness</b> → <b>Perfil</b> → <b>Dados de terceiros</b> → ligue <b>Saúde</b> e permita frequência cardíaca, sono, passos e oxigênio no sangue. Depois, deixe o Mi Fitness aberto um pouco para a Mi Band sincronizar.' },
  { img: step2, title: 'Abra o app Saúde', text: 'No app <b>Saúde</b> (coração rosa), toque na <b>sua foto</b> no canto superior direito. Se ela não aparecer, toque em <b>Resumo</b> embaixo e suba até o topo da tela.' },
  { img: step3, title: 'Exporte os dados', text: 'Desça até o fim e toque em <b>Exportar Todos os Dados de Saúde</b> → <b>Exportar</b>. Espere: pode levar de alguns segundos a alguns minutos.' },
  { img: step4, title: 'Salve o arquivo', text: 'Quando a folha de compartilhar abrir, toque em <b>Salvar em Arquivos</b> e escolha uma pasta (por exemplo, <i>No meu iPhone → Downloads</i>). O arquivo se chama <b>exportação.zip</b> ou <b>export.zip</b>.' },
  { img: step5, title: 'Importe no Trivect', text: 'No Trivect: <b>Progresso</b> → <b>Importar exportação do Saúde</b> → escolha o arquivo. Na primeira vez, escolha <b>1 ano</b> para trazer o histórico; nas próximas, <b>30 dias</b> basta (dados repetidos são ignorados).' },
];

export function guideHtml() {
  return `<div class="guide">
    <p class="hint">As telas abaixo são <b>desenhos simplificados</b> para mostrar onde tocar. No seu iPhone as cores e posições podem mudar um pouco; procure pelos nomes em negrito. O círculo laranja 👆 indica o toque.</p>
    ${STEPS.map((s, i) => `<section class="gstep"><div class="gnum">${i + 1}</div><div class="gbody"><h4>${s.title}</h4><p>${s.text}</p></div>${s.img}</section>`).join('')}
    <p class="hint">Faça isso sempre que quiser atualizar (por exemplo, uma vez por semana ou depois de uma atividade). O arquivo fica no seu iPhone; pode apagá-lo do app Arquivos depois de importar.</p>
  </div>`;
}
