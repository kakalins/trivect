# Trivect

PWA para caminhada, corrida, trilha e esportes náuticos com embarcação. Sem rede social, sem conta, sem servidor: todos os dados ficam no iPhone.

## Fase 1 (esta versão, 0.1.0)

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

1. No repositório `trivect`, clique em **Add file → Upload files**.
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

2. Navegação e análise: seguir rota com alerta de desvio, planejar rota, mapas offline por área, waypoints, recordes, segmentos pessoais, metas, mapa de calor, equipamentos, fotos no mapa (EXIF, horário ou ponto marcado) e fotos 360 equirretangulares
3. Biometria e detecção: ponte Apple Saúde (Atalho), FC por atividade, painel diário, detecção ao vivo de caminhada, corrida e intervalado, divisão da atividade em partes. **Item 58:** pergunta por voz com resposta por voz (fone Bluetooth); sem fone, um bipe chama a atenção, a tela mostra a pergunta em texto, um botão "Ouvir" lê a pergunta e você responde falando
4. Água: cambadas e jibes, vento real, VMG, previsão marinha, OpenSeaMap, homem ao mar, cadência de remada e ritmo /500 m, replay
5. Vídeo 3D para o Instagram (MP4 9:16, 1:1, 16:9)

Mapas © colaboradores do OpenStreetMap, OpenTopoMap (CC-BY-SA), Esri. Leaflet (BSD-2).
