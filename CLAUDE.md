# CLAUDE.md

Guia para agentes trabalhando neste repositório.

## O projeto
**Lodestar**: app desktop de apoio a **Path of Exile 2** (Windows), em português (pt-BR primeiro, en depois): overlays,
price check, economia, crafting, builds/PoB, loot filter, campanha, regex. Inspirado no PoE2 MultiTool (código fechado),
usado apenas como especificação funcional.
Rumo desde 2026-12-14: **copiloto de IA para PoE2** (build, simulação e assistência; `docs/decisoes.md` D11 e a seção
"Copiloto" abaixo).

Status: **fork do Guia do Exilado** (MIT, Electron 45 + Angular 22), feito na v0.8.0 e sincronizado até a **v0.9.2**
(`docs/decisoes.md` D10 e D20; a versão do `package.json` acompanha a do Guia). Mantemos o login no site de trade e o price
check do Guia; OCR só por tecla (ver `docs/decisoes.md` D2/D3/D6). Nome e distribuição decididos em D8.

Pendências do fork (ver `docs/decisoes.md` D7/D8), não mexa sem combinar com o usuário:
- Updater e `scripts/publish-release.ps1` já apontam para `gucarvalho19/lodestar` (`PROJECT_REPO` em
  `main/src/app/user-agent.cjs`; D7 item 1 e D8, "Updater e publicação"). O repositório é público desde 2026-12-07, mas
  ainda não tem release: a API do GitHub responde 404 em `releases/latest` e o updater responde "sem atualização" até a
  primeira release. Criar tag, draft ou release é decisão do usuário.
- Identidade já é Lodestar (`package.json`, textos, User-Agent, README; ver D8, "Como ficou"). Continuam apontando para o
  Guia/Zahduk: wiki, Discord, selo do canal (Twitch/YouTube) e página de apoio.
- Infra herdada do autor original (`.github/workflows/twitch-status.yml`, `cloudflare/`): fica no repo, com o workflow
  desligado no GitHub (decisão do usuário).

## Onde está cada coisa
- `docs/decisoes.md`: decisões aceitas/pendentes. **Leia antes de propor arquitetura.** Registre decisões novas ali.
- `docs/referencias/guia-do-exilado.md`: avaliação da base do fork (módulos, postura GGG, novidades da v0.8.0 e da v0.9.x) e comparação com o MultiTool.
- `docs/pesquisa/apis-oficiais-poe2.md`: APIs oficiais da GGG (OAuth, endpoints, rate limits, política de UA, regras para ferramentas).
- Código herdado do Guia: `main/src/*.cjs` (processo main do Electron, CommonJS), `renderer/src` (Angular), `ipc/` (contratos
  de IPC tipados), `dataParser/` → `content/` (dados de jogo), `scripts/` (testes `npm run test:*`), `docs/POLITICAS_GGG.md`,
  `docs/SEGURANCA.md`, `docs/PRIVACIDADE.md` (documentos do Guia, em pt-BR).
- **Especificação do MultiTool (engenharia reversa): repositório privado `gucarvalho19/lodestar-docs`** (clone local ao lado
  deste, em `../lodestar-docs`; o README dele explica como consultar a análise). Este repositório é público: nunca traga
  para cá esses relatórios nem trechos deles além do nível funcional.

## Regras inegociáveis
1. **Clean-room.** Nunca copie para o repo código descompilado, assets ou dados do MultiTool (nem do app instalado, nem da
   análise). Use os relatórios como especificação e reimplemente a partir das fontes originais. Código de terceiros só com
   licença compatível, com aviso em `NOTICE.md`.
2. **Regras da GGG** (texto oficial em `docs/pesquisa/apis-oficiais-poe2.md` §7). Macro só por acionamento manual, uma função fixa,
   uma ação no jogo por acionamento; nada disparado por timer, mudança de arquivo ou leitura de tela. Tela/clipboard lidos no
   máximo uma vez por tecla, com o usuário ciente. Nada de memória, injeção ou mexer em arquivos do jogo. Respeite
   `X-Rate-Limit-*`/`Retry-After`; User-Agent `OAuth <clientId>/<versão> (contact: ...)` (nunca se passe por navegador).
   Exiba "This product isn't affiliated with or endorsed by Grinding Gear Games in any way." Sem monetização da IP da GGG.
   O cadastro OAuth da GGG está fechado (2026-12): o app precisa funcionar sem login (ver `docs/decisoes.md` D5/D6).
3. **Privacidade.** Sem telemetria por padrão; tokens/cookies protegidos (DPAPI/cookie encryption), nunca em texto puro;
   nada de fingerprint de máquina; o app deve funcionar sem login para o que não precisa de rede.
4. **Não execute o MultiTool** nem chame os servidores dele (poe2mt.com, `*.poe2-multitool.workers.dev`).

## Ambiente
- Windows 11, Git Bash + PowerShell 7.
- Git: branch `main`; `origin` = https://github.com/gucarvalho19/lodestar; `upstream` =
  https://github.com/zahduk/guia-do-exilado, só leitura (push bloqueado). Para trazer novidades do Guia:
  `git fetch --no-tags upstream && git merge upstream/main` (o upstream reescreveu o histórico em 2026-12; ver
  `docs/decisoes.md` D10; a lista do que conferir a cada sincronização está em D20). Pergunte antes de push na `main`, de reescrever histórico ou de mexer
  nos workflows. Trabalho que altera código: uma branch e um worktree do Orca por tarefa, merge na `main` só com aprovação.
  O workflow agendado "Twitch status" herdado do Guia fica desligado no GitHub (`gh workflow enable` reativa).
- Dev: o Angular CLI exige **Node >= 24.15** (ou 22.22.3). Se o Node padrão for mais velho, use um Node novo (ex.: o 24.21.0
  do fnm em `%APPDATA%\fnm\node-versions\v24.21.0\installation`) **sozinho no PATH**. `fnm exec` não basta, porque os
  filhos do `concurrently` acabam achando o Node do sistema. Nesta máquina o npm global em `%APPDATA%\npm` está quebrado;
  use o npm que vem com o Node escolhido.
- Comandos: `npm ci`, `npm run dev` (gera `content`, sobe `ng serve` na porta 4300 e abre o Electron), `npm run dist`.
  O Electron 45 baixa o binário na primeira execução para `%LOCALAPPDATA%\electron\Cache` (~150 MB por versão).
- No dev, o `ng serve` pode escutar só em `[::1]:4300`. Por isso os overlays carregam de `<host>.localhost:4300`
  (`overlayUrl` em `main/src/windowing/overlays.cjs`): uma origem por overlay (o zoom do Chromium é por origem) e o Chromium
  tenta `::1` e `127.0.0.1`. O Guia original usava `127.0.0.1` e `[::1]` fixos, e o HUD falhava com `ERR_CONNECTION_REFUSED`.

## Modo de gravação (só em dev)
Controle remoto local para gravar vídeos: o coordenador mostra, esconde e fixa overlays e navega a janela principal pelo
terminal enquanto o jogador joga. Nada vai para o jogo (`docs/decisoes.md` D9). Só existe com o app não empacotado, no
`npm run dev` e com `LODESTAR_REC_CONTROL=1`.
- Subir, com o Node 24 sozinho no PATH (acima): PowerShell `$env:LODESTAR_REC_CONTROL='1'; npm run dev`; Git Bash
  `LODESTAR_REC_CONTROL=1 npm run dev`. O console mostra `[rec] modo gravação ligado em 127.0.0.1:<porta>`.
- Usar: `node scripts/rec.mjs help`, `list`, `show tree`, `hide tree`, `pin layouts`, `tree next`, `main campaign`,
  `main hide`; `--json` devolve o estado em JSON. Saída: 0 feito, 1 recusado pelo app (ex.: PoE2 fora do primeiro plano),
  2 app fora do modo.
- O CLI lê porta e token de `<userData>/rec-control.json` (`%APPDATA%\<name do package.json>`, ou `GDE_USER_DATA`, ou o
  caminho em `LODESTAR_REC_FILE`). Os overlays seguem as condições de sempre (só abrem com o PoE2 na frente); gemas e janela
  de preço só abrem pela tecla do jogador, e `main hide` não devolve o foco ao jogo.

## Copiloto
Backend em `main/src/copilot/`, Node puro (sem `require('electron')`); a interface está em `renderer/src/web/copilot/`
(aba Copiloto, chat, configurações, voz, janela de item) e liga pelo `main/src/copilot/copilot-ipc.cjs`. Documentação em
`docs/copiloto/`: **`como-testar.md`** (passo a passo no app: PoB2, provedor, build, chat, item, voz) e
`integracao-ui.md` (API do host e IPC).
- `app-host.cjs`: `createCopilotHost`, o único ponto que o app chama (configuração, chaves via `safeStorage`, agente, voz,
  `status()`). Começa desligado: nada vai a serviço de IA até o jogador escolher um provedor.
- `site-importer.cjs`: o `importer` do app para links que só a janela de página lê (personagem do poe.ninja, Mobalytics,
  PoE Vault), em cima dos leitores de `main/src/follow` (D14).
- Notas do jogador (D15): a memória entre conversas, em `copilot/notes/` (`player.json` e `builds/<id>.json`). O
  agente põe o bloco `<player_notes>` na frente de toda mensagem; o modelo grava com `add_note`, `update_note` e
  `remove_note` (mexer em nota escrita pelo jogador pede confirmação). Contrato da tela em `integracao-ui.md` §2.2.
- Builds: dentro do app o Copiloto usa as do Upgrader (`upgrader-source.cjs`, `engine/build-source.cjs`; D13). Em
  `copilot/builds/<id do perfil>/` ficam só as revisões (cópias de trabalho); o arquivo da build só é regravado quando o mesmo link é
  importado de novo, pelo import do Upgrader (D14). Fora do
  app (CLI, MCP, testes) vale o cadastro próprio.
- `index.cjs` (`createCopilot`: motor PoB2, builds salvas, conhecimento, mercado e toolbox), `engine/`, `store/`,
  `knowledge/`, `market/`, `optimize/` e `planner/` (grupo `plan`), `notes/` (notas do jogador, D15), `craft/` (chance e custo de um passo de craft, D19; `craft-engine.generated.cjs` é cópia gerada do motor da aba Craft: mude o `.ts` e rode `npm run craft:core`), `tools/` (56 ferramentas; 54 em oferta por padrão, as duas do PoE2DB só com a chave do jogador), `agent/` (provedores
  `claude-code`, `anthropic`,
  `openai-compatible`), `voice/` (sidecar Python opcional), `mcp/`. Os números vêm do motor e das fontes, nunca do modelo.
- Rodar (o Node 24.11 basta para scripts; o motor precisa de uma pasta do PoB2): `LODESTAR_POB_PATH=<PoB2> npm run copilot -- stats`
  (`node scripts/copilot.mjs help`), chat `npm run copilot:chat -- --provider claude-code --model sonnet --build
  scripts/fixtures/copilot/builds/ranger-deadeye.xml` (`--tool-log <arquivo>` grava as chamadas de ferramenta), MCP stdio `npm run copilot:mcp` (só pelo repositório).
- Sem `--data-dir`/`LODESTAR_COPILOT_DATA`, a CLI e o chat usam `%APPDATA%\lodestar\copilot`, a mesma pasta do app:
  em testes, aponte para uma pasta própria.
- Testes: `npm run test:copilot-core`, `-upgrader` (builds do Upgrader, D13), `-engine` (com PoB2), `-host`, `-agent`, `-knowledge`, `-market`, `-craft`, `-voice`,
  `-plan`, `-plan-engine` (com PoB2), `-ui` (ponte IPC com o host real), `test:cx`, `check:ipc`. Com Electron:
  `test:copilot-voice-capture` (precisa de `powershell.exe` no PATH). Com rede ou modelo: `test:copilot-market-live`, `test:copilot-wiki-live`, `test:copilot-poe2db-live`, `test:copilot-agent-live`, `test:copilot-e2e` (CLI `claude`
  logado e PoB2; pula com aviso sem eles). `node scripts/copilot-tools-doc.mjs` regenera
  `docs/copiloto/ferramentas-referencia.md`.
- App empacotado: `npm run dist` gera `release\Lodestar-<versão>-portatil.exe` e o instalador (Node 24.21.0 sozinho
  no PATH). Para testar sem mexer nos dados reais, abra com `GDE_USER_DATA=<pasta descartável>`. O modo de gravação não
  existe no empacotado: para dirigir a janela num teste, abra com `--remote-debugging-port=<porta>` e use o CDP
  (`Runtime.evaluate`, `DOM.setFileInputFiles`, `Page.captureScreenshot`); feche com `Browser.close`.
  `LODESTAR_COPILOT_MOCK=1` liga o backend simulado da UI (só fora do empacotado, para desenvolver a interface).
- PoE2DB pelo Firecrawl (D18): `knowledge/poe2db.cjs`, desligado por padrão e só com a chave do Firecrawl do próprio
  jogador (`safeStorage`); cada página nova custa 1 crédito dele. Nunca embuta chave nem texto do site; os testes usam
  páginas inventadas. `test:copilot-poe2db-live` usa `LODESTAR_FIRECRAWL_KEY` e gasta até 4 créditos (pula sem ela).
- Variáveis: `LODESTAR_POB_PATH`, `LODESTAR_COPILOT_DATA`, `LODESTAR_CLAUDE_PATH` (caminho do `claude.exe` no chat e nos testes),
  `LODESTAR_E2E_MODEL` (padrão `haiku`), `LODESTAR_LIVE_MODEL`, `LODESTAR_VOICE_PYTHON` (Python do sidecar; nesta máquina
  `F:\IA\Trabalhos\lodestar-voz-runtime\.venv\Scripts\python.exe`), `LODESTAR_VOICE_MODEL` (demo de voz), `LODESTAR_CHAT_DEBUG`.

## Convenções de documentação
- Português; afirmações técnicas com fonte (arquivo ou URL).
- Separe **observado** / **inferido** / **desconhecido**.
- Ao concluir uma pesquisa ou decisão, atualize `docs/README.md` e `docs/decisoes.md`.
