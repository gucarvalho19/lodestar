# CLAUDE.md

Guia para agentes trabalhando neste repositório.

## O projeto
**Lodestar Build Lab**: aplicativo desktop (Windows, Electron 45; interface em React 19 + Vite, em `ui/`), separado do jogo, para planejar,
modificar, comparar e otimizar builds de **Path of Exile 2** por conversa. O agente propõe hipóteses e o Path of
Building 2 calcula; nenhum número vem do modelo. Em português (pt-BR primeiro, en depois). Rumo desde 2026-12-17
(`docs/decisoes.md` D25); como funciona e como testar: **`docs/copiloto/build-lab.md`**.

Origem: fork do Guia do Exilado (MIT), sincronizado até a **v0.9.4** (D26) e depois reduzido ao que o Build Lab usa
(D27): saíram overlays, atalhos, price check, trade, economia, craft, filtro, regex, castelos, Upgrader, voz e o modo de
gravação. O que saiu continua no histórico do Git. A campanha voltou na D33 (`docs/campanha.md`): o app lê, só para
leitura, as linhas de zona, nível, morte e login do `Client.txt` do PoE2 (chat e o resto são descartados; nenhuma linha é
gravada nem vai ao agente) e a classe e o título da janela em primeiro plano, para saber se o PoE2 está na frente. Fora
isso não lê nem toca o jogo: nada de memória, injeção, arquivo do jogo alterado, tecla ou clique enviado.

Pendências, não mexa sem combinar com o usuário:
- Updater e `scripts/publish-release.ps1` apontam para `gucarvalho19/lodestar` (`PROJECT_REPO` em
  `main/src/app/user-agent.cjs`; D7/D8). O repositório ainda não tem release; criar tag, draft ou release é decisão do
  usuário.
- Infra herdada do autor original (`.github/workflows/**`, `cloudflare/`): fica no repo como está; remover ou
  reescrever é decisão do usuário (D27).
- `docs/POLITICAS_GGG.md`, `docs/SEGURANCA.md` e `docs/PRIVACIDADE.md` ainda descrevem o Guia inteiro (D27).

## Onde está cada coisa
- `docs/decisoes.md`: decisões aceitas/pendentes. **Leia antes de propor arquitetura.** Registre decisões novas ali.
- `docs/referencias/guia-do-exilado.md`: avaliação da base do fork (módulos, postura GGG, novidades da v0.8.0 e da v0.9.x) e comparação com o MultiTool.
- `docs/pesquisa/apis-oficiais-poe2.md`: APIs oficiais da GGG (OAuth, endpoints, rate limits, política de UA, regras para ferramentas).
- Código: `main/src/main.cjs` e `main/src/app/` (processo main do Electron, CommonJS), `main/src/copilot/` (backend do
  laboratório), `main/src/pob/` (PoB2 headless), `main/src/follow/` (importadores de link), `main/src/campaign/` (leitura do `Client.txt`, janela do jogo e HUD da campanha, D33), `ui/` (a interface, em React; D31 e D32: `ui/README.md` e
  `ui/DESIGN.md`, este último normativo para qualquer tela), `content/` (guias e tabelas de nomes que vão no pacote),
  `ipc/` (contratos de IPC tipados), `scripts/` (testes `npm run test:*`).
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
   Única exceção, por ordem explícita do dono e só para ela: o fórum oficial lido pelo Firecrawl (D37, abaixo).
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
- Dev: o Vite 8 pede **Node >= 22.12** (ou 20.19); os scripts de teste importam `.ts` direto e pedem o 24. Se o Node
  padrão for mais velho, use um Node novo (ex.: o 24.21.0 do fnm em
  `%APPDATA%\fnm\node-versions\v24.21.0\installation`) **sozinho no PATH**. `fnm exec` não basta, porque os
  filhos do `concurrently` acabam achando o Node do sistema. Nesta máquina o npm global em `%APPDATA%\npm` está quebrado;
  use o npm que vem com o Node escolhido. O atalho `npm` dessa instalação ainda prefere o npm global quando ele existe:
  rode `node <pasta do Node>\node_modules\npm\bin\npm-cli.js <comando>`.
- Comandos: `npm ci` (o `postinstall` da raiz roda `npm ci --prefix ui`, porque a interface tem `package.json` próprio em `ui/`; `npm run ui:install` refaz só essa parte), `npm run dev` (sobe o
  Vite na porta 4310 e abre o Electron), `npm run build` (`ui/dist`), `npm run ui:lint`, `npm run dist` (instalador e
  portátil em `release/`). `npm run ui:dev` sozinho abre a interface no navegador com a ponte simulada.
  Portátil (D41): `build.portable.unpackDirName` fica `true` (cada abertura com a própria pasta; texto, `false` ou
  ausente fazem uma segunda abertura apagar os arquivos da primeira) e `splashImage` aponta para `build/splash.bmp`,
  gerada por `npm run splash`; `npm run test:portable` confere as duas. `npm run dist:teste` gera só o portátil em
  `release-teste/`; abra-o com `--user-data-dir=<pasta de teste>`, senão ele usa os dados reais.
  O Electron 45 baixa o binário na primeira execução para `%LOCALAPPDATA%\electron\Cache` (~150 MB por versão).

## Build Lab (backend em `main/src/copilot/`)
Node puro (sem `require('electron')`); a interface está em `ui/src/features/` e liga pelo
`main/src/copilot/copilot-ipc.cjs` (`window.exilado` na página, tipado em `ipc/`). Documentação em `docs/copiloto/`: **`build-lab.md`** (o que existe, formatos, como
testar) e `integracao-ui.md` (API do host e IPC; partes sobre voz, Upgrader e janela de item são históricas).
- `app-host.cjs`: `createCopilotHost`, o único ponto que o app chama (configuração, chaves via `safeStorage`, agente,
  `status()`). Começa desligado: nada vai a serviço de IA até o jogador escolher um provedor.
- `index.cjs` (`createCopilot`: motor PoB2, builds, laboratório, conhecimento, mercado e toolbox), `engine/`, `store/`
  (builds, revisões e branches; nenhuma revisão é sobrescrita), **`lab/`** (mudanças estruturadas, experimentos, diff,
  merge, provedor de decisão), `knowledge/`, `market/` (poe.ninja), `optimize/` e `planner/`, `notes/` (notas do
  jogador, D15), `tools/` (grupos `build`, `lab`, `knowledge`, `market`, `plan`, `notes`), `agent/` (provedores
  `claude-code`, `anthropic`, `openai-compatible`), `mcp/`.
- Telas do laboratório: `ui/src/features/lab/` (quadro de experimento, comparação, grafo de versões). Elas
  desenham a partir de `tool_result.info.view` (só ids) e leem os dados de novo pela ferramenta; nada é calculado na tela.
- Regras do produto: os números vêm do motor e das fontes, nunca do modelo; o que o PoB2 não modela é "não verificado",
  não "não funciona"; candidatos de experimento são medidos isolados e um merge é sempre recalculado.
- Builds: importar, tornar ativa, renomear (`rename_build`) e excluir (`delete_build`, leva revisões e experimentos;
  as notas ficam) pelo menu Gerenciar da Visão geral (`ui/src/features/build/BuildActions.tsx`).
- Jev (D28, `lab/jev.cjs`, `build-lab.md` §4.1): provedor de decisão opcional, desligado por padrão, só com a chave do
  jogador (`safeStorage`; TypeSafe direto ou Vercel AI Gateway). Julga candidatos já simulados e reordena finalistas;
  nunca produz número de build e nunca tira um candidato: risco alto é aviso (decisão do dono, D28). Perguntas e pesos ficam só em `QUESTIONS`/`WEIGHTS`. Nunca embuta chave;
  `test:copilot-jev` usa rede simulada.
- RePoE (D29, `knowledge/repoe.cjs`, `build-lab.md` §4.2): catálogo de dados do jogo (mods, mods por base, palavras-chave,
  runas), baixado de `repoe-fork.github.io/poe2` para o cache do jogador quando uma ferramenta pede. Os dados são da
  GGG: nunca traga tabela para o repositório; `test:copilot-repoe` usa tabelas inventadas. A versão do export é lida da
  página dele e não é presumida igual à do PoB2.
- poe.ninja (D24, `market/providers/ninja.cjs`, `engine.cjs`): só os endpoints de economia que ele documenta
  (https://poe.ninja/docs/api); a lista de ligas é `/poe2/api/economy/leagues` (a primeira é a liga atual). Páginas de
  personagem e de PoB dele são internas: `import_build` recusa esses links antes de qualquer pedido
  (`details.reason: 'ninja-link'`; a tela mostra `build.err.NINJA_LINK`) e o prompt manda pedir o código do PoB.
  Nunca reabra esses endpoints sem o dono decidir.
- Base de conhecimento (D34, `knowledge/patches.cjs`, `pob-release.cjs`, `freshness.cjs`, `build-lab.md` §4.4): notas de
  patch pela poe2wiki.net (os pedidos passam pelo serviço da wiki; a chave `wiki` desliga também as ferramentas de
  patch), anúncios pelo feed da Steam, versão publicada do PoB2 por dois arquivos fixos em `raw.githubusercontent.com`
  (sem a API REST do GitHub) e o frescor de tudo, com os patches que saíram depois do PoB2 local. O app só avisa:
  nunca baixa nem atualiza o PoB2. Conferências em segundo plano só no app (`backgroundChecks` em `main.cjs`), com o
  Build Lab e "Manter a base atualizada" ligados. Textos da wiki e da Steam ficam só no cache do jogador: nunca traga
  nota de patch para o repositório; `test:copilot-patches` usa páginas inventadas (`-patches-live` usa rede real).
- Fórum oficial (D37, `knowledge/forum.cjs`, `firecrawl.cjs`, `build-lab.md` §4.4): notas de patch e hotfixes do fórum
  novo do PoE2, lidos **só pelo Firecrawl** com a chave do jogador (o mesmo cliente e a mesma chave do PoE2DB). A chave
  `forum` vem ligada (`FORUM_DEFAULT`), mas sem chave do Firecrawl nada é pedido. É exceção explícita do dono à regra 2,
  só para esta fonte: os Termos da GGG proíbem leitura automatizada sem aprovação por escrito. O app nunca pede direto
  a pathofexile.com nem a pathofexile2.com, nunca chama a `/internal-api/` e só monta os endereços da lista e de um
  post; recusa pausa a fonte por 24 h, sem contornar. Nunca traga texto do fórum para o repositório; os casos em
  `test:copilot-patches` usam posts inventados e `test:copilot-forum-live` gasta créditos da chave de quem roda.
- Esforço de raciocínio (D30): seletor no chat, salvo por provedor (`copilot:effort`).
- Cenários (D35, `lab/scenarios.cjs`, `planner/milestones.cjs`, `build-lab.md` §9): modificadores hipotéticos pela caixa Custom Modifiers do PoB2 (`custom_modifiers`; linha não lida é `unsupported` e não conta; nunca na `main`), cenários com nome e `run_scenario_matrix`, `get_simulation_options`, `create_build` e `simulate_progression`. Presets só com chaves reais da Configuração; `test:copilot-scenarios-engine` (com PoB2).
- PoB2 gerenciado (D36, `main/src/pob/pob-managed.cjs`, `build-lab.md` §4.5): segunda origem do PoB2, baixada do
  repositório oficial para `<userData>/pob2/<versão>` (só o motor, conferido pelo SHA-1 do manifest, com cálculo de
  teste antes da troca). Nenhum arquivo do PoB2 entra no repositório; `test:pob-managed` usa rede e arquivos
  inventados; a pasta do jogador nunca é alterada; atualizar sozinho vem ligado por padrão e só age com a origem gerenciada (`AUTO_UPDATE_DEFAULT`, decisão do dono, D36).
- Recompensas de quest (D36 item 9, `engine/quest-rewards.cjs`, `build-lab.md` §4.6): o PoB2 0.27.0 trocou as opções da
  Config por nós da árvore e não converte build antiga. A build afetada leva `quest_rewards` e o aviso
  `QUEST_REWARDS_NOT_ALLOCATED` em toda resposta; `apply_quest_rewards` mede antes/depois e só grava revisão nova com
  `save`. "E se" e experimentos avisam, não corrigem em memória. Nos testes do motor, importe fixtures por
  `scripts/copilot-fixture-build.mjs` (`fixtureBuild`), que as entrega corrigidas no PoB2 do modelo novo.
- Arquivo do planejador do jogo (D39, `engine/planner-file.cjs`, `zip-read.cjs`, `planner-import.cjs`, `build-lab.md` §4.7):
  o `import_build` aceita o `.build` (JSON por ids do jogo), vários deles ou o `.zip`. Quem monta a build é o PoB2
  (`M.import_build_planner`): nunca escreva tabela de equivalência à mão. Vários arquivos viram uma build, um estágio
  por revisão da `main` (motivo `stage`, `meta.planner`, `list_build_stages`). O que o arquivo lista e o PoB2 não tem
  sai em `left_out`, e linha de item não lida em `unverified` ("não verificado"); nível, gemas, atributos e skill
  principal supostos saem em `notes`. `author` e `link` são só origem: nada é pedido a esse endereço. O `.zip` é lido
  em memória, só entradas `.build`, com limites. Fixtures inventadas: nenhum `.build` de guia entra no repositório;
  o teste com PoB2 importa de volta o que o `export_build_planner` escreve.
- Referência, meu personagem e primeiros passos (D40, `build-lab.md` §4.8): uma build pode ter o papel `reference`
  (o guia) ou `character` (o personagem do jogador), uma por papel (`set_build_role`, `role` no `import_build`);
  build sem papel continua válida. `import_build` com `update` grava uma revisão nova na ponta da principal e nunca
  sobrescreve; recusa outra classe, build com estágios e arquivo do planejador. A Visão geral compara o personagem
  com a etapa da referência do nível dele (`ui/src/features/build/ReferenceCompare.tsx`, só `list_build_stages` e
  `compare_builds`). Os primeiros passos são a página `#/primeiros-passos` (`ui/src/features/onboarding/`): o app
  só a abre sozinho sem build nenhuma e nunca vista; as escolhas do jogador ficam em `localStorage`. O app não lê a
  conta da GGG: o personagem vem do código que o PoB2 gera, e os nomes dos botões do PoB2 mostrados na tela foram
  conferidos no código dele (confira de novo se o PoB2 mudar).
- Rodar fora do app (o motor precisa de uma pasta do PoB2): `LODESTAR_POB_PATH=<PoB2> npm run copilot -- stats`
  (`node scripts/copilot.mjs help`), chat `npm run copilot:chat -- --provider claude-code --model sonnet --build
  scripts/fixtures/copilot/builds/ranger-deadeye.xml`, MCP stdio `npm run copilot:mcp`.
- Sem `--data-dir`/`LODESTAR_COPILOT_DATA`, a CLI e o chat usam `%APPDATA%\lodestar\copilot`, a mesma pasta do app:
  em testes, aponte para uma pasta própria. O app aceita `GDE_USER_DATA=<pasta>` para rodar com dados separados.
- O app empacotado (portátil, instalador, `release/win-unpacked`) ignora `GDE_USER_DATA` e as outras variáveis de teste
  (`TEST_ENV` em `main/src/app/security.cjs`) e abre os dados reais do dono em `%APPDATA%\lodestar`: teste de
  empacotado não salva configuração, não importa build nem liga o Build Lab. Para testar com dados separados, use `npm run dev`.
- Testes: `npm run test:copilot-core`, `-engine`, `-lab-engine` e `-plan-engine` (com PoB2), `-host`, `-agent`,
  `-knowledge`, `-market`, `-plan`, `-ui` (ponte IPC com o host real), `test:security`, `check:ipc`, `check:i18n`. Com
  rede ou modelo: `test:copilot-market-live`, `test:copilot-wiki-live`, `test:copilot-poe2db-live`,
  `test:copilot-forum-live`, `test:copilot-agent-live`, `test:copilot-e2e`. `node scripts/copilot-tools-doc.mjs` regenera
  `docs/copiloto/ferramentas-referencia.md`. Campanha: `test:campaign-log`, `-route` e `-timer`.
- Para dirigir a janela num teste: abra o Electron com `--remote-debugging-port=<porta>` e use o CDP
  (`Runtime.evaluate`, `Page.captureScreenshot`); a ponte do app na página é `window.exilado.copilot`.
- PoE2DB pelo Firecrawl (D18): desligado por padrão e só com a chave do próprio jogador; nunca embuta chave nem texto do
  site.
- Variáveis: `LODESTAR_POB_PATH`, `LODESTAR_COPILOT_DATA`, `LODESTAR_CLAUDE_PATH`, `LODESTAR_E2E_MODEL` (padrão
  `haiku`), `LODESTAR_LIVE_MODEL`, `LODESTAR_CHAT_DEBUG`, `LODESTAR_COPILOT_MOCK=1` (backend simulado da UI, só fora do
  empacotado), `LODESTAR_FAKE_GAME=focused|running|closed` ou o caminho de um arquivo com uma dessas palavras (janela do
  PoE2 simulada para testar a campanha, só fora do empacotado; nunca abra o jogo para testar, ver `docs/campanha.md`).

## Convenções de documentação
- Português; afirmações técnicas com fonte (arquivo ou URL).
- Separe **observado** / **inferido** / **desconhecido**.
- Ao concluir uma pesquisa ou decisão, atualize `docs/README.md` e `docs/decisoes.md`.
