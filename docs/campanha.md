# Campanha: rota dos atos e HUD sobre o jogo

O acompanhamento da campanha (o "act tracker") voltou na D32 (`docs/decisoes.md`). É a única parte do app que lê
algo do jogo: o arquivo de log `Client.txt`, só para leitura, e se a janela do Path of Exile 2 está na frente.

## O que faz

- **Aba Campanha** (`#/campanha`, ícone "Atos" no trilho): rota dos atos 1 a 6 com o passo atual, setas de anterior e
  próximo, recompensas das missões, bônus permanentes (resistências, espírito, vida, pontos passivos), cronômetro por
  ato e total, e as configurações do tracker.
- **HUD** (`#/hud`, janela própria): passo atual, destino, próximo passo, ato, cronômetro e botões de anterior,
  próximo, pausa e esconder. Fica sempre por cima, não pega foco, aparece só com o PoE2 na frente, é arrastado pelo
  corpo e a posição fica salva. O botão de olho esconde; o interruptor "HUD sobre o jogo" da aba traz de volta.
- A rota avança sozinha quando o log diz que o personagem entrou no destino do passo (desligável). O cronômetro começa
  ao entrar em The Riverbank (ou pelo botão) e pausa com o jogo fechado, sem atividade por 10 s ou pelo botão.
- O tracker roda na janela principal em qualquer tela do app (`<CampaignRuntime />` no shell), não só na aba.

## O que é lido e o que fica gravado

| | Onde | Detalhe |
|---|---|---|
| Lido | `Client.txt` do PoE2 | Só as linhas de "Generating level N area", "is now level", morte e tela de login (`main/src/campaign/log-reader.cjs`, `parseLine`). Os padrões são ancorados logo depois do cabeçalho da linha, então uma linha de chat (que começa com `#`, `@`, `$`, `%` ou com o nome de quem falou) nunca casa; ela e qualquer outra linha são descartadas sem sair do módulo. |
| Lido | Janela em primeiro plano | Classe `POEWindowClass` e título da janela da frente, pelo `user32` (`main/src/campaign/game-window.cjs`). Nada é enviado ao jogo. |
| Gravado | `<userData>/campaign.json` | Configurações, id do passo atual, segundos por ato, posição do HUD e uma chave opaca do personagem (HMAC-SHA256 do nome com um sal aleatório guardado no mesmo arquivo, 16 caracteres). Nenhum nome, linha ou trecho do log. |
| Gravado | `<userData>/debug.log` | Só estados: "jogo aberto", "leitura do log {estado}", "HUD escondido pelo botão". |
| Nunca | Rede, agente de IA, ferramentas do copiloto | O log não passa pelo `main/src/copilot/`; a ponte da campanha (`window.exilado.campaign`) é separada. |

O caminho do `Client.txt` é procurado nas pastas de instalação conhecidas (Steam, instalador da GGG, Epic; portado de
`poe-paths.cjs` do Guia) a cada 15 s enquanto não achar, ou é escolhido pelo jogador. Sem o arquivo, a aba e o HUD
dizem "Client.txt não encontrado" e as setas continuam funcionando. Sem o jogo, o HUD não aparece.

## Como testar sem o jogo

Não abra o Path of Exile 2. Use um log inventado e o modo de teste da janela do jogo.

1. Crie uma pasta de trabalho, um `Client.txt` inventado e um arquivo com o estado do jogo:
   ```sh
   W=/f/IA/Trabalhos/lodestar-act-tracker
   mkdir -p $W/userdata
   printf '2026/12/17 20:00:01 1 a [DEBUG Client 1] Generating level 1 area "G1_1" with seed 1\r\n' > $W/Client.txt
   echo focused > $W/fake-game.txt   # focused | running | closed; relido a cada 500 ms
   ```
2. Suba o Vite numa porta livre (`cd ui && npx vite --port 4316 --strictPort`) e o Electron com dados separados:
   ```sh
   ELECTRON_DEV_URL=http://localhost:4316 GDE_USER_DATA='F:\IA\Trabalhos\lodestar-act-tracker\userdata' \
   LODESTAR_FAKE_GAME='F:\IA\Trabalhos\lodestar-act-tracker\fake-game.txt' \
   node scripts/dev-electron.mjs --remote-debugging-port=9351
   ```
   `LODESTAR_FAKE_GAME` só vale fora do app empacotado: `main/src/app/security.cjs` apaga a variável no pacote
   (`TEST_ENV`), como as outras variáveis de teste.
3. Na aba Campanha → Configurações → "Escolher arquivo…", aponte para o `Client.txt` inventado (ou, pelo CDP,
   `window.exilado.campaign.setSettings({ log: { file: 'F:\\…\\Client.txt' } })`).
4. Acrescente linhas ao arquivo e veja a rota e o HUD mudarem:
   ```sh
   printf '2026/12/17 20:02:00 2 a [DEBUG Client 1] Generating level 3 area "G1_town" with seed 1\r\n' >> $W/Client.txt
   ```
   `G1_town` (Clearfell Encampment) é o destino do primeiro passo: a rota vai para o segundo.
5. Troque o conteúdo de `fake-game.txt` para `running` (HUD some, cronômetro conta) ou `closed` (HUD some,
   cronômetro pausa com "jogo fechado").

No navegador (`npm run ui:dev`), a ponte simulada (`ui/src/features/campaign/mock.ts`) usa a rota real e um log
inventado; `http://localhost:4310/#/hud` mostra o HUD sozinho.

## Testes

- `npm run test:campaign-log`: leitor do log com um `Client.txt` inventado (linhas de chat que imitam zona, nível e
  morte têm de ser ignoradas; nenhum nome sai do módulo), linha partida, arquivo truncado, arquivo inexistente,
  configurações e detecção da janela.
- `npm run test:campaign-route`: dados de `content/campaign`, motor da rota e o estado do tracker.
- `npm run test:campaign-timer`: cronômetro (pausas, limite por tique, troca de ato, fim, novo personagem).
- `npm run test:security`: canais só da janela principal e a lista curta de canais do HUD.

## Onde está o código

- `main/src/campaign/`: `campaign-host.cjs` (IPC, estado, sondagem), `log-reader.cjs`, `poe-paths.cjs`,
  `game-window.cjs`, `hud-window.cjs`, `settings.cjs`.
- `ipc/campaign.ts`: contrato da ponte; `main/src/preload.cjs` expõe `window.exilado.campaign`.
- `ui/src/features/campaign/`: a aba, o HUD e a lógica pura (`model.ts`, `route.ts`, `timer.ts`, `tracker.ts`).
- `content/campaign/`: rota, áreas, bônus e missões (créditos em `NOTICE.md`).
