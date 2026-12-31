# Trivect

PWA para caminhada, corrida, trilha e esportes náuticos com embarcação. Sem rede social, sem conta, sem servidor: todos os dados ficam no iPhone.

## 0.6.0: novo visual

- Visual inspirado em apps de fitness modernos: fundo grafite, verde-limão como cor principal, lilás e rosa nos destaques, cartões bem arredondados e a fonte Outfit (incluída no app, funciona sem internet).
- Tela inicial com saudação e data; previsão em terra num cartão limão e no mar num cartão lilás.
- Barra inferior flutuante com ícones; a aba aberta fica em limão com o nome.
- Botão "Iniciar" em pílula; Pausar em lilás, Retomar em limão, Encerrar em vermelho.
- Números principais (distância, ritmo, semana, mês, ano) em blocos coloridos.
- Lista de atividades em cartões com miniatura do mapa e do trajeto; o ícone da atividade fica ao lado da duração, abaixo da distância.
- Ícones de linha para todas as atividades, com a mesma identidade da barra inferior.
- Tema claro mantido para leitura sob sol forte, com as mesmas cores.

## 0.5.2: maré mais clara e vídeo sem enjoo

- **Gráfico de maré:** mostra hoje e amanhã com o dia escrito, a noite sombreada, linhas tracejadas no nascer e no pôr do sol e uma linha vermelha no momento atual com a altura da maré e se está enchendo ou vazando. A linha anda sozinha enquanto a tela fica aberta.
- **Vídeo 3D em sobrevoo:** a câmera enquadra o trecho do trajeto ao redor do atleta ocupando a tela, com mais zoom. O rumo só muda de vez em quando (alinha o eixo do trecho com a tela, ignora curvas pequenas e não gira na volta de um bate-e-volta), com uma deriva lenta e suave.
- **Paradas nas fotos:** a câmera se aproxima do ponto, mostra a foto ou gira a 360 e volta ao sobrevoo.
- **Marcador do atleta:** um ponto branco com borda vermelha na ponta do caminho, visível mesmo quando ele passa por cima de um trecho já percorrido.
- Correção: a revisão de uma atividade com um único trecho mostrava "Dividir em 1 atividades".

## 0.5.1: navegação mais simples

- **Tela inicial:** card de **previsão do tempo** no grupo Em terra e card de **vento, ondas, maré e temperatura da água** no grupo Na água, com o local do GPS. Tocando no card: previsão completa (próximas horas e dias, ou vento/ondas hora a hora e gráfico de marés) e opção de **ver outro local** (busca pelo nome ou escolha no mapa) antes de ir para lá
- **Tela da atividade:** tocar numa atividade abre a tela dela, com previsão resumida, sinal do GPS, rota a seguir, última vez que você fez essa atividade e o botão **▶ Iniciar** em destaque
- **Durante a gravação:** **Pausar/Retomar** e **Encerrar** grandes e sempre visíveis logo abaixo dos números; ao desistir de encerrar, a gravação continua
- Maré: estimativa de modelo global (Open-Meteo); confira a tábua de marés oficial da Marinha para navegar

## Fase 5 (0.5.0): vídeo 3D e integração com o Giro 360

- **🎬 Vídeo 3D** de qualquer atividade com GPS (botão na tela da atividade): a câmera percorre o trajeto sobre o relevo 3D (satélite, topográfico ou ruas), com a linha do caminho crescendo e um painel com distância, tempo, altitude, perfil e FC (se houver)
- **Formatos** 9:16 (Stories/Reels), 1:1 e 16:9; trajeto de 15, 30, 45 ou 60 s; abertura vendo o trajeto todo e final com o resumo
- **Paradas nas fotos (itens 53 e 67):** ao chegar no ponto de uma foto 360, o mapa pausa, a foto aparece dando uma volta completa (4 a 10 s) e a câmera volta ao trajeto de onde parou; fotos comuns aparecem com zoom suave. Dá para escolher todas, só as 360 ou nenhuma
- MP4 gerado no próprio iPhone (WebCodecs + mp4-muxer, como no Giro 360) e compartilhado pelo menu do iOS para o Instagram; também gera uma **imagem** do trajeto com as estatísticas
- **Giro 360:** as fotos exportadas pelo Giro são reconhecidas como 360, com o nome e o horário exato da captura gravados pelo Giro, e posicionadas no ponto do trajeto daquele horário
- **Importar fotos em lote** (aba Atividades): cada foto vai sozinha para a atividade do seu horário
- Fotos 360 abertas com o **visualizador do Giro 360** (arrastar, pinçar, zoom e "Mover com o celular")

## Fase 4 (0.4.0): esportes náuticos e segurança

- **Previsão de vento e ondas** para as próximas 24 h no local (vento, rajadas, ondas, período, chuva), antes de sair
- **Camada náutica OpenSeaMap** (boias, faróis, canais) nos mapas das atividades na água
- **Ao vivo na vela:** rumo, vento do momento e ângulo ao vento (boreste/bombordo). **Na remada:** remadas por minuto e ritmo por 500 m
- **Cambadas e jibes** detectadas automaticamente, com horário, rumos e perda de velocidade; marcadas no mapa
- **VMG** contra e a favor do vento, ângulo médio ao vento, tempo em cada amura e em cada ponto de vela, com o vento real do local e do horário (Open-Meteo)
- **Identificação na água:** remada, vela ou motor, ao vivo (pergunta por voz) e no final
- **Replay** animado de qualquer atividade, com rumo, velocidade e ângulo ao vento
- **🛟 Homem ao mar:** um toque marca o ponto; distância, rumo e seta até a pessoa, também no Modo bolso; atalhos para 185 (Marinha) e 193
- **🆘 SOS:** mensagem pronta com a localização para WhatsApp, SMS ou outro app, e atalhos para 193, 192, 190 e 185
- **Pôr do sol:** horário na tela inicial e avisos por voz 45 e 15 minutos antes; com rota, avisa se o ritmo atual vai terminar depois do pôr do sol

## 0.3.2: biometria opcional pelo Strava

- **Regra:** o Trivect grava a atividade com o GPS do iPhone. A biometria da Mi Band é **opcional** e entra por um arquivo do Strava, associado pela data e pelo horário
- Lê **GPX** ("Exportar GPX"), **TCX** e **FIT** ("Exportar original", para treinos sem GPS)
- **Se já existe a atividade no Trivect** (mesmo horário): associa só a frequência cardíaca e a cadência; a rota continua sendo a do Trivect
- **Se não existe:** importa a atividade completa (rota, altitude, horários, distância, velocidade, tipo, FC e cadência). Treinos sem GPS (esteira, só na pulseira) entram com distância e tempo do arquivo, sem mapa
- Na atividade: **❤️ Biometria do Strava**. Na lista: **Importar GPX / biometria do Strava** encontra sozinho a atividade do mesmo horário
- Com a FC do Strava voltam gráfico de FC, zonas, carga de treino e FC por volta do intervalado
- A FC do Mi Fitness pelo app Saúde chega em blocos de 1 hora: o Trivect guarda todos os valores, remove repetidos e mostra só a faixa aproximada

## 0.3.1

- **Importar a exportação do app Saúde** (Saúde → sua foto → Exportar Todos os Dados de Saúde → Salvar em Arquivos → Trivect → Progresso → Importar exportação do Saúde). Não precisa criar atalho. O arquivo é lido aos pedaços, então funciona mesmo com centenas de MB
- **Passo a passo com imagens** dentro do app (Progresso → Passo a passo com imagens)
- O Atalho do iOS virou uma opção avançada

## Fase 3 (0.3.0)

- **Saúde da Mi Band:** Mi Fitness → Apple Saúde → Atalho “Trivect Saúde” → botão **Colar do Atalho** (aba Progresso). Traz FC, sono, passos, FC de repouso e SpO₂. O passo a passo do Atalho está no próprio app
- **Painel de saúde:** FC de repouso, sono da última noite, passos e SpO₂, com gráficos de 14 dias
- **FC nas atividades:** média e máxima, gráfico de FC, tempo em cada zona (FC máx pela idade ou informada) e carga de treino (método de Edwards), com resumo semanal
- **Identificação ao vivo:** pela velocidade do GPS e pela cadência de passos (acelerômetro), percebe quando você passa a correr, volta a caminhar ou começa um treino intervalado
- **Pergunta por voz (item 58):** bipe, pergunta falada e resposta por voz (“sim”/“não”); também aparece em texto, com botões **Ouvir** e **Falar**, inclusive no Modo bolso
- **Revisão no final:** mostra os trechos coloridos no mapa e no gráfico de velocidade e propõe dividir a atividade em partes, mudar o tipo ou manter como foi gravada. Cada parte conta nos recordes do seu tipo
- **Treino intervalado:** tiros e recuperações viram voltas, com tempo, distância, ritmo e FC de cada uma
- Botão **Analisar trechos** para revisar atividades antigas

## Fase 2 (0.2.0)

- **Rotas:** importar GPX (por exemplo, do Wikiloc), planejar tocando no mapa (com altitude do terreno), salvar uma atividade como rota, inverter e exportar
- **Seguir rota:** linha azul no mapa, distância que falta, aviso por voz e bipe ao sair da rota (40 m a pé, 100 m na água) e ao voltar para ela
- **Voltar ao início:** refaz o caminho já percorrido ao contrário (linha roxa)
- **Mapa offline:** baixa o mapa ao longo de uma rota (zoom 12 a 16, com limite de tamanho)
- **Pontos durante a gravação:** mirante, água, bifurcação, perigo, acampamento, ancoragem etc., com nota e foto
- **Fotos no mapa:** local pelo GPS da foto, senão pelo horário em que você passou ali na trilha, senão você marca no mapa
- **Fotos 360:** imagens equirretangulares (proporção 2:1) abrem num visualizador que gira com o dedo ou com o giroscópio
- **Aba Progresso:** metas semanais e mensais, recordes pessoais (melhor 1 km, 5 km, 10 km, meia e maratona; maior subida, distância e tempo; velocidade máxima na água), segmentos pessoais e equipamentos com km acumulado e aviso de troca
- **Aba Mapa:** todas as suas trilhas sobrepostas (mapa de calor), fotos, pontos e rotas
- **Corrigir altitude** de uma atividade pelo modelo de terreno (Open-Meteo)
- Backup completo agora inclui rotas, segmentos, equipamentos, pontos e, opcionalmente, as fotos

## Fase 1 (0.1.0)

- Gravação com o GPS do iPhone: caminhada, corrida, treino intervalado, trilha, vela (barco pequeno e oceano), caiaque, canoa havaiana, remo, barco a motor e jet ski
- Espera um sinal de GPS bom antes de começar (ou "Começar agora")
- Filtro de GPS (Kalman, descarte de pontos imprecisos e de saltos impossíveis)
- Pausa automática nas atividades a pé, mais pausa e retomada manuais
- Tela mantida acesa (Wake Lock) e Modo bolso: tela preta, travada contra toques; segure o botão para sair
- Aviso quando o GPS fica sem sinal e registro dessas falhas na atividade
- Avisos por voz a cada km ou milha náutica
- Unidades: ritmo /km a pé, km/h na trilha e na remada, nós e milhas náuticas na vela e no motor
- Recuperação de gravação interrompida (app fechado ou iPhone reiniciado)
- Mapas: ruas (OpenStreetMap), topográfico (OpenTopoMap) e satélite (Esri). Os mapas já vistos ficam guardados para uso offline
- Histórico com resumo da semana, do mês e do ano
- Detalhe da atividade: mapa, estatísticas, gráfico de altitude e de velocidade, parciais; nome e tipo editáveis
- Importar e exportar GPX
- Backup completo em JSON e restauração
- Teste de GPS e de tela acesa em Ajustes

## Como publicar (GitHub Pages)

1. No repositório `trivect`, clique em **Add file → Upload files**. Ao atualizar, envie os arquivos por cima: o GitHub substitui os que têm o mesmo nome.
2. Arraste **o conteúdo** desta pasta (index.html, sw.js, as pastas css, js, icons e vendor etc.), não a pasta em si. `index.html` precisa ficar na raiz do repositório.
3. Clique em **Commit changes**.
4. Vá em **Settings → Pages**. Em *Build and deployment*, escolha **Deploy from a branch**, branch **main**, pasta **/(root)** e clique em **Save**.
5. Depois de 1 ou 2 minutos, o endereço aparece no topo da página: `https://SEU-USUARIO.github.io/trivect/`.

## Como instalar no iPhone

1. Abra o endereço no **Safari**.
2. Toque em **Compartilhar → Adicionar à Tela de Início**. Deixe a opção *Abrir como app web* ligada.
3. Abra o Trivect pelo ícone e vá em **Ajustes → Testar GPS e tela acesa**. Permita a localização.
4. Se a localização for negada: Ajustes do iPhone → Privacidade e Segurança → Serviços de Localização → **Sites do Safari** → *Ao Usar o App* e *Localização Exata* ligadas.

## Atualizações

Ao subir uma versão nova, altere `VERSION` no `sw.js`. O app avisa "Nova versão disponível" e só atualiza quando você toca no aviso, e nunca durante uma gravação.

## Limitações do iPhone (PWA)

- Com a tela bloqueada, o GPS do app para. Use o Modo bolso.
- Não há Bluetooth: a Mi Band não se conecta ao app. Os dados dela entram depois, pelo Apple Saúde (Fase 3).
- Sem acesso direto ao Apple Saúde: a ponte vai ser um Atalho do iOS (Fase 3).

## Próximas fases

2. ~~Navegação e análise~~ (pronta)
3. ~~Biometria e detecção~~ (pronta)
4. ~~Água~~ (pronta). Água: identificação de vela, remo e motor, cambadas e jibes, vento real, VMG, previsão marinha, OpenSeaMap, homem ao mar, cadência de remada e ritmo /500 m, replay
5. ~~Vídeo 3D para o Instagram~~ (pronta)

Mapas © colaboradores do OpenStreetMap, OpenTopoMap (CC-BY-SA), Esri, OpenSeaMap. Relevo: Terrain Tiles (Mapzen/AWS). Leaflet (BSD-2), MapLibre GL JS (BSD-3), mp4-muxer (MIT), exifr (MIT), fflate (MIT). Visualizador 360 do Giro 360.
