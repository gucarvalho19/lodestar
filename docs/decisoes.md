# Decisões do projeto

Registro curto de decisões (o quê, por quê, status). Atualize ao decidir algo novo.

## D1: Implementação clean-room em relação ao PoE2 MultiTool (aceita, 2026-12-05)
- **O quê:** o MultiTool serve apenas como especificação funcional (via os relatórios do repositório privado `lodestar-docs`). Não entra no repo nenhum
  código descompilado, asset ou arquivo de dados do MultiTool.
- **Por quê:** o MultiTool é código fechado, sem licença de redistribuição; ideias e funcionalidades podem ser reimplementadas,
  código e dados não.
- **Como aplicar:** dados de jogo vêm das fontes originais (APIs oficiais da GGG, RePoE, poe2db, PoB, exports da GGG), sempre
  checando licença/termos de cada fonte e registrando em `NOTICE.md`.

## D2: Seguir as regras da GGG para ferramentas de terceiros (aceita, 2026-12-05)
- **O quê:** uma ação no jogo por tecla do jogador; sem leitura de memória, injeção ou automação temporizada; respeitar os
  rate limits e a política de User-Agent da API; sem se passar pela GGG.
- **Por quê:** os pontos de maior risco do MultiTool (AutoHotkey em rajada, recarga de filtro por timer, Alt sintético, UA de
  navegador no trade) são exatamente o que não queremos reproduzir.
- **Texto oficial (dev docs da GGG, reescrito na 3.30.0, 2026-11-12; ver `pesquisa/apis-oficiais-poe2.md` §7):**
  macros só por acionamento manual (proibido disparar por timer, mudança de arquivo ou leitura de tela), função fixa, uma ação
  por acionamento (um comando de chat conta como uma ação); tela e clipboard lidos **no máximo uma vez por tecla** e com o
  usuário ciente; interagir com o jogo ou com os arquivos do jogo, memória ou injeção = banimento imediato; aviso obrigatório
  "This product isn't affiliated with or endorsed by Grinding Gear Games in any way."; sem uso comercial da IP.
- **OCR: só por tecla (decidido pelo usuário, 2026-12-07).** Uma captura de tela por acionamento manual, com o usuário
  ciente. Nada de captura contínua ou por timer (como o watcher de 125 ms do overlay de economia do MultiTool), e o
  resultado do OCR nunca dispara input no jogo. O Guia do Exilado não tem OCR; é código novo nosso.

## D3: Base de código = fork do Guia do Exilado (aceita, 2026-12-07)
- **O quê:** fork do Guia do Exilado (MIT, pt-BR, Electron + Angular), estendido com o que falta em relação ao MultiTool.
  Base de referência: v0.8.0 (`42e2ca2`). Manter o `NOTICE.md` dele e somar os nossos avisos.
- **Login no site de trade mantido como no Guia** (janela do site oficial, POESESSID na sessão `persist:ggg-trade`, cookies
  com DPAPI). Decisão do usuário, sabendo do conflito com os Termos §16 (ver D6).
- **Alternativas descartadas:** começar do zero; reconstruir em .NET/WPF como o MultiTool.
- **Detalhes da avaliação:** `docs/referencias/guia-do-exilado.md`.
- **Ainda não feito:** o fork em si, a estrutura do repo e o `git init` (perguntar antes, conforme `CLAUDE.md`).

## D4: Sem dependência obrigatória de backend próprio (proposta)
- **O quê:** o app funciona offline/sem login para tudo que não exige rede; nada de guarda de conexão que bloqueia a UI.
- **Por quê:** a guarda de conexão de 5 min do MultiTool torna o app inutilizável offline e envia identificação de máquina.

## D5: OAuth da GGG atrás de feature flag (proposta, 2026-12-05)
- **Fato:** o cadastro de novos apps OAuth está **fechado** ("We are currently unable to process new applications", confirmado
  por staff em 2026-09-22). Sem client registrado não há acesso à API oficial (personagens, ligas da conta, item filters da conta).
- **Proposta:** projetar a camada OAuth (public client, PKCE, loopback `127.0.0.1`, refresh protegido por DPAPI, UA
  `OAuth <clientId>/<versão> (contact: ...)`) desligada por feature flag e pedir cadastro quando reabrir. O MVP funciona sem login.
- **Disponível já, sem cadastro:** histórico horário da Currency Exchange (`web.poecdn.com/api/currency-exchange/poe2`) e o
  export oficial da árvore passiva (`grindinggear/poe2-skilltree-export`, sem arquivo de licença: baixar, não redistribuir).
  A Currency Exchange já é usada na aba Economia (D12).

## D6: Price check igual ao do Guia do Exilado (aceita, 2026-12-07)
- **Decisão do usuário:** manter o price check do Guia como está: `api/trade2` com o login oficial dentro do app (D3), uma
  busca por acionamento do jogador, respeitando os limites que o site informa.
- **Risco aceito:** API não documentada (Termos 7(i)) e uso do POESESSID (Termos §16). Mitigações que o Guia já tem e que
  devemos manter: sem polling, `X-Rate-Limit-*`/`Retry-After` respeitados, cookie só enviado ao site oficial e protegido por DPAPI.
- Histórico da análise que levou à decisão:
- **Fato:** `pathofexile.com/api/trade2/*` não é documentado nem suportado; a GGG diz que pedidos de acesso a APIs internas
  serão negados e cita engenharia reversa de APIs nos Termos 7(i). Funciona anonimamente com limite por IP. Pedir o POESESSID
  ao usuário conflita com os Termos §16 (atenção: o Guia do Exilado faz login no site dentro do app e guarda o POESESSID).
- **Opções:** (a) usar trade2 com o mínimo de risco: uma busca por ação do usuário, sem polling, respeitando `X-Rate-Limit-Ip*`
  e `Retry-After`, UA identificado, sem POESESSID; (b) só abrir a busca montada no site oficial, no navegador do usuário;
  (c) preços aproximados do poe.ninja (únicos/moedas) via backend próprio com cache, como o poe.ninja pede.

## D7: Pendências de identidade do fork (pendente de decisão do usuário, 2026-12-07)
- **Fato:** o fork (D3) foi feito com o histórico completo do Guia do Exilado (`main` = `upstream/main` v0.8.0, `42e2ca2`).
  O código ainda carrega a identidade e a infraestrutura do projeto original.
- **Precisa mudar antes de distribuir um build:**
  1. Updater (`main/src/app/updater.cjs`, `REPO = 'zahduk/guia-do-exilado'`): aponta para os releases do Guia. Um build nosso
     se substituiria pelo app original. **Resolvido** na branch `feat/updater-lodestar` (2026-12-07): o updater e
     `scripts/publish-release.ps1` usam `gucarvalho19/lodestar` e os nomes `Lodestar-<versão>-*.exe` (ver D8, "Updater e
     publicação").
  2. `package.json`: `name` `guia-do-exilado`, `productName` `Guia do Exilado`, `appId` `br.guiadoexilado.app` (o instalador
     colidiria com o Guia instalado), `author`. **Feito** na branch `feat/identidade-lodestar` (ver D8, "Como ficou").
  3. `.github/workflows/release.yml` e `twitch-status.yml`, Worker em `cloudflare/` (`guia-twitch-status.zahduk.workers.dev`):
     infraestrutura do autor original.
  4. Conteúdo com créditos do autor (`content/creators/zahduk.json`, guias e builds): manter os créditos; decidir o que fica.
- **Depende de:** nome do app e do repositório remoto.
- **Publicação:** resolvida em D8. O Guia original não publicava seus documentos internos (`.gitignore` ignorava `docs/*`
  e `claude.md`); neste fork `docs/` e `CLAUDE.md` são versionados, sem a engenharia reversa e sem caminhos da máquina.

## D8: Nome Lodestar, repositório público e docs privados (aceita, 2026-12-07)
- **Nome do app:** **Lodestar** (inglês). Substitui a identidade "Guia do Exilado" (nome, `productName`, `appId`, autor,
  README, textos do app), mantendo os créditos do Guia do Exilado e do Exile-UI. Escolhido entre opções sem conflito com
  outras ferramentas de PoE no GitHub; evitamos termos do jogo (Waypoint, Atlas, Sextant) e "Exile".
- **Distribuição:** repositório **público** `gucarvalho19/lodestar` (público desde 2026-12-07, a pedido do usuário), para
  o updater baixar os nossos releases sem login.
- **Engenharia reversa do MultiTool:** fica no repositório **privado** `gucarvalho19/lodestar-docs`. O histórico do
  repositório público foi recriado a partir da v0.8.0 do Guia sem esses relatórios; o repositório privado antigo
  `mtpoe2-mvp` guarda o histórico anterior.
- **Infra herdada do autor** (`twitch-status.yml`, `cloudflare/`): fica nos arquivos, com o workflow desligado no GitHub.
- **Como ficou a identidade (branch `feat/identidade-lodestar`, 2026-12-07):**
  - `package.json`: `name` `lodestar`, `productName` `Lodestar`, `appId` `io.github.gucarvalho19.lodestar`, `author`
    `gucarvalho19`, versão 0.8.0. Instaladores: `Lodestar-<versão>-instalador.exe` e `Lodestar-<versão>-portatil.exe`;
    build da interface em `dist/lodestar/browser`.
  - Pasta de dados do Electron: `%APPDATA%\lodestar` (vem do `name`; o electron-builder não põe o `productName` no
    `package.json` empacotado). Não há migração de `%APPDATA%\guia-do-exilado`: o Lodestar começa com as configurações padrão.
  - Filtro de itens gravado como `Lodestar.filter` (`/itemfilter Lodestar`), para não sobrescrever o do Guia instalado.
  - User-Agent `Lodestar/<versão> (+https://github.com/gucarvalho19/lodestar)` no pobb.in e nos scripts de `dataParser/`.
    No trade sem login, a base do Chromium continua como no Guia (D6), com esse UA no lugar de `GuiaDoExilado/<versão>`.
  - Créditos: LICENSE mantém o copyright do Guia e acrescenta o nosso; NOTICE.md lista o Guia como base do fork; o "Sobre"
    mostra "Baseado no Guia do Exilado, de Zahduk" e o aviso da GGG em inglês, palavra por palavra.
  - **Continuam com o Guia (pendente de decisão do usuário):** wiki (botão "Documentação"), Discord (suporte, bugs, ideias),
    selo do canal do Zahduk (Twitch/YouTube, status via `guia-twitch-status.zahduk.workers.dev` e branch `status` do repo
    dele) e a página de apoio (LivePix do Zahduk). Os textos dessas telas dizem que são do Guia do Exilado. O updater
    (D7 item 1) e `scripts/publish-release.ps1` foram trocados depois (abaixo).
- **Updater e publicação (branch `feat/updater-lodestar`, 2026-12-07):**
  - Repositório num lugar só: `PROJECT_REPO` em `main/src/app/user-agent.cjs`, junto de `PRODUCT_NAME` e `APP_USER_AGENT`.
    O updater monta a URL da API (`api.github.com/repos/gucarvalho19/lodestar/releases/latest`) a partir dele e se
    identifica com o `APP_USER_AGENT` (antes: `guia-do-exilado-updater`). O `publish-release.ps1` repete o repositório e o
    formato do User-Agent (o PowerShell não lê o `.cjs`); `npm run test:updater-lodestar` confere que script, `package.json` e
    updater batem.
  - EXE aceito: só o nome exato `Lodestar-<versão da tag>-instalador.exe` (versão instalada) ou `-portatil.exe` (portátil),
    os nomes que o `npm run dist` gera e o script publica. EXE do Guia, de outra versão ou arquivo auxiliar (`.blockmap`) é
    ignorado. Antes valia qualquer nome terminado em `instalador.exe`/`portatil.exe`.
  - Download: só `https://github.com/gucarvalho19/lodestar/releases/download/...` (antes: qualquer caminho em `github.com`).
    Tamanho e SHA-256 (`digest` da API do GitHub) continuam obrigatórios; sem SHA-256 a atualização é recusada.
  - **404 = sem atualização.** O repositório é público, mas ainda não tem nenhuma release, e por isso a API do GitHub
    responde 404 a `releases/latest`. O updater mostra "Você está na versão mais recente" nas Configurações, nada no
    rodapé, e só registra o 404 no `debug.log` (`scripts/test-updater-lodestar.mjs`). Outros códigos (limite 403, 5xx, sem rede)
    seguem como no Guia: "Não foi possível verificar agora." nas Configurações.
  - **Observado em 2026-12-07** (`curl` anônimo, com o repositório já público): 200 em `/repos/gucarvalho19/lodestar`,
    lista de releases vazia e 404 em `releases/latest`. Até a primeira release, todo build responde "sem atualização".
  - Versão continua 0.8.0, a mesma do Guia. Como o `appId` mudou, o Lodestar instala ao lado do Guia, com pasta de dados
    própria, e nenhum dos dois atualiza o outro. Publicar release (tag, draft) é decisão do usuário.

## D9: Modo de gravação, controle remoto local só em desenvolvimento (implementada, 2026-12-07)
- **O quê:** enquanto o jogador joga e grava um vídeo, o coordenador (outro agente) mostra, esconde e fixa os overlays e
  navega a janela principal por comandos de terminal (`node scripts/rec.mjs ...`). Código em `main/src/rec/`; a trava em
  `main/src/app/input-guard.cjs`; testes em `scripts/test-rec-control.mjs` (`npm run test:rec`).
- **Ativação:** só com as três condições: app **não empacotado** (`app.isPackaged === false`), rodando contra o servidor de
  dev (`ELECTRON_DEV_URL`, definido pelo `npm run dev`) **e** `LODESTAR_REC_CONTROL=1`. Sem a variável o `main.cjs` nem
  carrega o módulo; sem as outras duas ele registra o motivo no `debug.log` e não abre nada. Nenhuma porta, nenhum arquivo.
- **Canal:** HTTP em `127.0.0.1`, porta livre escolhida pelo Windows; token aleatório de 256 bits por execução no cabeçalho
  `Authorization: Bearer`, comparado em tempo constante; `Host` conferido (anti DNS rebinding); pedido com `Origin` (navegador)
  recusado e nenhum cabeçalho CORS; só `POST /cmd` com JSON de até 4 KB. Porta, token e pid ficam em
  `userData/rec-control.json`, apagado ao sair (`rec-mode.cjs`). O token nunca vai para o log. Mesmo estilo do servidor do
  OBS (`main/src/server/obs-server.cjs`).
- **Comandos:** lista fixa em `main/src/rec/rec-commands.cjs` (sem texto livre nem código): `list`/`status`;
  `show|hide|toggle` para `hud`, `layouts`, `tree`, `stash`, `runes` (`hide` também para `gems` e `price`); `pin|unpin` para
  `layouts`, `tree`, `runes`, `gems`; `tree|gems|hud prev|next`; `main show|hide|toggle` e `main <página>` (campaign, guides,
  builds, regex, craft, economy, tools, settings, about, filter, upgrader). Cada ação chama a mesma função que a tecla ou o
  botão do jogador já usa (`rec-actions.cjs`), com as mesmas condições: função ligada nas Configurações e PoE2 em primeiro
  plano para abrir overlay. Quando a condição falha, o comando responde o motivo e não contorna.
- **Por que não envia nada ao jogo:** pelas regras da GGG (`pesquisa/apis-oficiais-poe2.md` §7), input que afeta o jogo só
  por acionamento manual do jogador, uma ação por acionamento. Um comando de outro agente não é acionamento do jogador. Então:
  1. nenhum comando chama caminho que cola busca (gemas, unções, regex F6), manda macro de chat, copia item ou mexe no foco
     do jogo (o teste confere o código de `rec-actions.cjs`);
  2. defesa em profundidade: enquanto um comando remoto roda, e em tudo o que ele dispara (timers e promises, via
     `AsyncLocalStorage`), as funções de input do `win32.cjs` (`sendKeyTap`, `sendCtrlTap`, `sendChatPaste`,
     `sendItemCopy` (até a v0.8.6 do Guia, `sendAdvancedCopy`), `copyItemForPrice`, `copyItemAfterRelease`, `focusGameWindow`,
     `restoreForeground`) recusam e registram
     `modo gravação: input ao jogo recusado` no `debug.log`. O teste confere que toda função do `win32.cjs` que chama
     `keybd_event` ou `SetForegroundWindow` está na lista. Teclas e cliques do jogador (eventos do Electron) não têm esse
     contexto e passam normalmente, mesmo durante um comando.
- **Consequências (observado no app em dev, sem o jogo aberto):** overlays recusam abrir com "o PoE2 não está em primeiro
  plano"; `main hide` esconde a janela mas não devolve o foco ao jogo (o jogador clica nele); gemas e janela de preço não
  abrem por comando, porque só abrem com a cópia do item feita pelo jogador (omnikey, Ctrl+D). `main show` traz a janela
  para a frente como o ícone da bandeja (tira o teclado do jogo). Cada comando remoto fica no `debug.log`.
- **Não feito (próximos passos):** filtros, ordenação e "refazer busca" da janela de preço (precisa de um canal novo
  main → renderer no `price-check` e de respeitar os limites do trade que o app já respeita); girar/espelhar o desenho dos
  layouts (hoje só por clique no renderer, sem canal vindo do main).

## D10: Sincronização com o Guia v0.8.4 após o histórico reescrito (feita, 2026-12-11)
- **Observado:** em 2026-12-07 o upstream (`zahduk/guia-do-exilado`) reescreveu o histórico. O commit raiz novo, `34ee4f8`
  ("Limpando repo..."), substitui o v0.8.0 antigo (`42e2ca2`, base do fork), sem ancestral comum; a tag `v0.8.0` foi movida
  para ele. Depois vieram 32 commits até a v0.8.4 (`2c615e0`, 2026-12-10). A limpeza tirou sobretudo comentários
  (`git diff --stat 42e2ca2 34ee4f8`: 496 arquivos, +2.086/−6.283).
- **Como foi feito:** um commit de ponte com a árvore de `upstream/main` e dois pais (`42e2ca2` e `upstream/main`). O merge
  da ponte na `main` usa `42e2ca2` como base, ou seja, um merge de três vias de verdade. Como `upstream/main` passa a ser
  ancestral da `main`, os próximos `git merge upstream/main` voltam a funcionar normalmente.
- **Conflitos (21 arquivos):** quase todos eram comentários que nós tínhamos renomeado para Lodestar e o upstream apagou.
  Prevalece o código do upstream, com a identidade Lodestar (D8) e o modo de gravação (D9) mantidos. O `package.json` fica
  `lodestar` 0.8.4.
- **Ajustes em código novo do upstream:** User-Agent do Lodestar no import de builds (`main/src/follow/import-net.cjs`) e
  nos importadores novos do `dataParser` (antes `Mozilla/5.0 (compatible; guia-do-exilado-import ...)`, que se passava por
  navegador). Também: nome Lodestar na ajuda nova (`renderer/src/web/help/`), no guia `divines-comeco-da-liga`, no resumo
  da campanha e no `SEGURANCA.md`; caminho `dist/lodestar` e `%APPDATA%\lodestar` em código e testes. A função nova
  `copyItemAfterRelease` (manda Ctrl+C ao jogo) entrou na trava do modo de gravação.
- **Ficou como está (pendências de D7):** aba Comunidade ("Conheça quem faz parte do Guia do Exilado"), links de Discord,
  wiki e LivePix na ajuda nova, updater e `publish-release.ps1`.
- **Testes:** `npm run build`, `check:ipc` e `check:i18n` passam, e 48 dos 53 `test:*` também. Os 5 que falham
  (`test:lang`, `test:travel`, `test:item-parser`, `test:price-filters`, `test:trade-query`) falham igual no
  `upstream/main` puro: dependem de `docs/EXEMPLOS_ITENS.md` ou de dados locais que o Guia não publica, e o
  `test:travel` quebra em `trade.cjs:390`.
- **Para buscar novidades:** `git fetch --no-tags upstream && git merge upstream/main`. Sem `--no-tags` o fetch é recusado,
  porque a tag local `v0.8.0` (antiga) conflita com a reescrita.

## D11: Novo rumo, copiloto de IA para PoE2 (aceita, 2026-12-14)
- **O quê:** o Lodestar deixa de mirar a paridade com o PoE2 MultiTool e passa a ser um copiloto que junta build,
  simulação e assistência: o jogador pergunta ("quais são os pontos fracos de defesa?", "vale trocar por este anel?",
  "quanto é 1 Divine em Exalted?") e recebe resposta com os números do motor e a fonte de cada um.
- **MVP neste app** (Electron + Angular), reaproveitando o motor PoB2 headless que já existia (`main/src/pob/`). Código em
  `main/src/copilot/`: motor e builds salvas (`engine/`, `store/`), conhecimento do jogo a partir dos dados do PoB2
  (`knowledge/`), mercado com poe.ninja e a bolsa oficial da D12 (`market/`), agente (`agent/`), voz (`voice/`) e o ponto
  único que o app chama, `app-host.cjs`. Documentação em `docs/copiloto/` (a UI liga pelo `integracao-ui.md`).
- **A IA orquestra, o motor calcula.** O modelo escolhe e chama ferramentas (36 hoje, lista em
  `copiloto/ferramentas-referencia.md`); DPS, vida, resistências, deltas de item e preços vêm do PoB2, dos dados do jogo e
  do mercado, com `source` e `as_of`. O texto do modelo não é fonte de número: o `test:copilot-e2e` confere que todo
  número de quatro dígitos ou mais da resposta aparece nos dados das ferramentas.
- **Provedores, só por escolha do jogador:** o CLI `claude` instalado e logado pelo próprio jogador, a API da Anthropic
  com a chave dele, ou um servidor compatível com a API da OpenAI (inclusive local, como o Ollama). O copiloto começa
  desligado e sem provedor; até o jogador escolher, nada vai para serviço de IA. Chaves ficam cifradas com `safeStorage`
  (DPAPI) e nunca aparecem em log, status ou arquivo de configuração. O que sai da máquina com cada provedor está em
  `copiloto/agente.md`. O app não paga nem revende IA.
- **Concepção** no repositório privado `lodestar-docs` (`copiloto/`). Aqui fica só o que pode ser público; a pesquisa de
  mercado, licenças e regras está em `pesquisa/copiloto-due-diligence.md`.
- **Continuam valendo:** D1 (clean-room em relação ao MultiTool), D2 (o copiloto não age no jogo: não manda tecla, não lê
  tela nem log por conta própria; o item chega pela tecla do jogador; o mercado respeita os limites) e as regras de
  privacidade (sem telemetria, conversas só no disco do jogador, o app funciona sem login e sem IA). D4 também: não há
  servidor nosso.
- **Fronteira da janela (2026-12-14):** a janela não escolhe programa que o processo principal vá rodar nem link fora do
  `https:`. `shell:openExternal` só abre `https:` sem credenciais (`main/src/app/external-url.cjs`; link `http:` numa
  resposta do modelo fica como texto). O `python.exe` da voz só muda pelo diálogo de arquivo do processo principal e só
  é aceito se responder como Python 3 (`copilot-voice:pick-python`); `copilot-voice:set-config` recusa mudar esse campo.
  O caminho do CLI `claude` não passa pela ponte (só o modelo), e a pasta do PoB2 que a janela envia passa por
  `validatePobPath` (Launch.lua, Modules, `lua51.dll`, manifesto do PoE2) antes de o motor carregar qualquer coisa.
- **Merge na `main`** depende do dono do repositório. A integração do backend está na branch `feat/copilot-mvp`
  (2026-12-14); a interface é uma frente separada.

## D12: Bolsa oficial da GGG (Currency Exchange) na aba Economia, sob demanda (implementada, 2026-12-07)
- **O quê:** a aba Economia mostra, ao lado do preço do poe.ninja, o valor da Currency Exchange do jogo ("Bolsa oficial
  (GGG)"), sem login. Na tabela é uma coluna; no painel do item, um bloco com o valor em Divine e em Exalted, o volume, o
  estoque, a faixa de razões e a tendência das últimas 24 h. O rodapé diz "dados até HH:00, horário local". Quando a liga
  não aparece na bolsa, a tela avisa, em vez de mostrar zero. Código em `main/src/economy/`:
  - `cx-core.cjs`: parte pura, com as contas, a cópia compacta e os cabeçalhos de limite;
  - `currency-exchange.cjs`: o cliente, com rede, disco e limites;
  - `cx-ipc.cjs`: o canal `cx:get`, tipado em `ipc/types.ts` como `ExiladoCxApi`.

  Na tela, `renderer/src/web/economy/economy-cx.state.ts` e `economy-cx-detail.component.*`. Testes em
  `scripts/test-currency-exchange.mjs` (`npm run test:cx`).
- **Fonte:** `GET https://web.poecdn.com/api/currency-exchange/poe2/<id>`, pública via CDN (D-REF e D-CHG em
  `pesquisa/apis-oficiais-poe2.md`). O `id` é o unix do início da hora, e a resposta cobre `[id, id+1h)`. O que a fase 1
  observou está na pesquisa, §2: cada hora tem cerca de 1,6 MB e 1.900 mercados, dos quais 1.070 da liga Forbidden Rites. A
  hora aberta responde 404, e a hora fechada sai de 3 a 5 min depois (3:18, 4:13 e 5:09 nas três horas medidas).
- **A hora mais nova sem varrer o histórico:** ela é calculada pelo relógio, `hourOf(agora − 8 min) − 1 h`, e nada é
  descoberto pela rede. O relógio usado é o do servidor: o cliente lê o `Date` das respostas e corrige o seu se a diferença
  passar de 60 s. O app nunca pede a URL sem `id` (que começa em 2024-12-06) nem anda pelo `next_change_id`.
- **Fórmula:** preço em Divine do item X na hora = Σ volume(R) × valor(R) / Σ volume(X). A soma cobre todo mercado de X
  contra uma moeda de referência R (Divine, Exalted ou Chaos) que teve trocas na hora. O valor das referências é este:
  Divine vale 1. Exalted e Chaos saem da razão de volumes do mercado delas com Divine, ou do mercado entre as duas, se faltar
  esse.
  - **Por quê:** é o preço médio ponderado pelo volume (VWAP), isto é, todo o valor pago por X na hora dividido por todo o X
    trocado. Uma troca pequena a preço fora da curva quase não move o número. O digest não traz preço médio, só
    `lowest_ratio`/`highest_ratio`, que são as razões extremas da hora. Por isso essas razões aparecem como "faixa" (a do
    mercado em que mais valor mudou de mãos), e não como preço.
  - **Ficam de fora:** mercados entre dois itens sem referência, que são poucos e não têm como ser convertidos.
  - **Na tela:** o valor aparece em Exalted até 1 Divine e em Divine acima disso. É o da hora mais nova em que o item teve
    troca; quando essa não é a última hora, o painel avisa ("Última negociação na hora que terminou às HH:00").
- **Cache:** uma cópia compacta de cada hora em `userData/currency-exchange/poe2-<id>.json`. Cada item aparece uma vez, e
  cada mercado vira 12 números. Fica com cerca de 94 KB, contra 1,55 MB do digest original. A gravação é atômica (`.tmp` e
  depois `rename`). O app guarda 48 h e no máximo 60 arquivos, e apaga o resto toda vez que lê a pasta, junto com `.tmp`
  órfãos e arquivos inválidos. A série usa as últimas 24 h. O arquivo só tem ligas, ids de item e totais da hora, nada do
  jogador.
- **Sob demanda, e por quê:**
  - **Quando busca:** só quando a aba pede, ao abrir a aba, ao trocar de liga ou no botão de atualizar. Não há timer.
  - **Quanto baixa:** cada hora fechada é baixada uma vez, porque o digest não muda (`Cache-Control` de um ano). A primeira
    visita baixa até 24 horas: a mais nova sozinha e depois as outras, 3 por vez. Daí em diante, cai para uma hora por hora
    nova.
  - **Quando a hora atrasa:** se a hora esperada ainda responde 404, o app só pergunta de novo depois de 5 min (60 s pelo
    botão).
  - **O motivo:** um laço em segundo plano gastaria rede e CDN da GGG mesmo com a aba fechada. Pedir só o que o
    jogador vai ver é o uso mais leve. A GGG pede que o app fique longe dos limites (`pesquisa/apis-oficiais-poe2.md` §3),
    e não há preço da hora corrente que justifique pedir mais vezes. [INFERIDO]
  - **`no-store`:** a hora aberta nunca é pedida, mas o cliente usa `cache: 'no-store'` mesmo assim. O 404 vem com `max-age`
    de um ano, e um cache HTTP guardaria essa "hora que não existe".
- **Limites:**
  - **Rate limit:** o cliente respeita `Retry-After` e `X-Rate-Limit-*`. O CDN não mandou nenhum desses cabeçalhos em
    2026-12-07, mas a regra da GGG pede. Um 429 ou 5xx sem cabeçalho pausa os pedidos por 60 s.
  - **Tempo e tamanho:** timeout de 20 s por hora e corpo de até 32 MB.
  - **Sem rede:** o cliente para na primeira falha, em vez de tentar as 24 horas.
  - **Host:** só `web.poecdn.com`.
  - **User-Agent:** `APP_USER_AGENT` (`Lodestar/<versão> (+https://github.com/gucarvalho19/lodestar)`), nunca o de um
    navegador. O formato `OAuth <clientId>/...` pressupõe um client registrado, que não temos (pesquisa, Incertezas 6).
- **Nomes:** o digest só traz ids de base (`Metadata/Items/...`), e o `content/` do app não tem esses caminhos. Por isso
  existe `main/src/economy/cx-items.json`, com 1.714 itens de moeda, omens, núcleos, gemas não lapidadas, fragmentos e
  similares. A tabela é gerada do export `base_items` do RePoE para PoE2 (`npm run cx:data`, `dataParser/import-cx-items.mjs`),
  não escrita à mão. O nome em inglês liga o item à linha do poe.ninja na aba. O código do RePoE é MIT, mas a licença dele
  diz que os dados gerados são da GGG; seguimos a mesma prática dos outros dados de jogo que o Guia já versiona
  (`dataParser/import-*.mjs`).
  - **[OBSERVADO]** Nas horas de 13:00 e 14:00 UTC, todos os ids (545 e 582) tinham nome. Nas 24 horas que o app baixou
    no teste em dev (2026-12-06 15:00 a 2026-12-07 14:00 UTC), só 3 não tinham: chaves de pináculo antigas negociadas na
    Standard (classe `PinnacleKey_OLD` do RePoE), que entraram na tabela.
  - **Sem item nos dados estáticos do trade:** 8 deles: Helbrym's Hide, Eonyr's Thunder, Raven's Reflection, Stoat Idol,
    Panther Idol, Hawk Idol, The Triskelion Reforged e Shattered Triskelion. Itens que o poe.ninja não lista não ganham linha
    própria.
- **Atribuição:** não achei na documentação da GGG pedido de crédito para esses dados, além do aviso de não afiliação que o
  app já mostra. O rótulo "Bolsa oficial (GGG)" nomeia a fonte. O RePoE (MIT) está no `NOTICE.md`.
- **Não feito (próximos passos):**
  - o conversor e as cotações da aba continuam só com o poe.ninja;
  - item que só existe na bolsa não ganha linha;
  - não há preço da hora corrente (a API não tem);
  - a série não passa de 24 h.

## D13: O Copiloto usa as builds do Upgrader (implementada no motor, 2026-12-14)
- **Problema:** o Copiloto guardava as builds num cadastro próprio (`<userData>/copilot/builds`), separado do Upgrader
  PoB2. O jogador importava e excluía em dois lugares.
- **Decisão do usuário:** uma lista só e uma build ativa só, as do Upgrader. Excluir build continua só no Upgrader
  (não existe `delete_build`).
- **Como o Upgrader guarda (observado no código herdado):**
  - **A lista** é `config.pob.profiles` (`config.json` do app), um perfil por build de Upgrader › Minhas builds:
    `{ id, name, sourceKind, xmlPath, sourceRef, context, meta, updatedAt }`. Quem acrescenta e remove perfis é a janela
    (`renderer/src/web/background/pob.service.ts`). O XML fica em `<userData>/pob-builds/<id>.xml` (importado por
    código ou link, `PobWorker.importCode`), em `pob-builds/follow-<id>.xml` (importado pela aba Minha build) ou no
    arquivo do próprio jogador (`sourceKind: 'xml'`, que o Upgrader não apaga ao excluir a build).
  - **A build ativa** é a build seguida da aba Minha build: `config.follow.activeId` aponta para
    `<userData>/follow/<id>.json`, e o campo `pob.profileId` dela diz qual perfil é (`main/src/follow/follow-ipc.cjs`).
    A janela espelha isso em `config.pob.activeProfileId` (`follow.service.ts`, `syncUpgrader`). Build seguida sem PoB
    (Maxroll, parte do Mobalytics) significa "Upgrader sem build", e o Copiloto também fica sem build ativa.
- **Desenho:** o motor do Copiloto aceita uma "fonte de builds" (`buildSource`), injetada pelo `main.cjs` através do
  `createCopilotHost`. Sem fonte (CLI, MCP, testes), ele usa o cadastro próprio, como antes.
  - `main/src/copilot/upgrader-source.cjs`: o adaptador do Upgrader. Lê os perfis, lê a build seguida, importa pelo
    `PobWorker.importCode` do app e acrescenta o perfil no mesmo formato que a janela grava. Trocar a build ativa chama
    `followProfile`, a mesma função do clique em Minhas builds. Não tem `require('electron')`.
  - `main/src/copilot/engine/build-source.cjs`: liga a fonte ao que é só do Copiloto. Para cada build do Upgrader há
    uma pasta `copilot/builds/<id do perfil>/` com `meta.json` e as revisões `r<N>.xml`. `r1` é a cópia do arquivo como
    o Copiloto o viu pela primeira vez. O PoB2 do Copiloto sempre carrega essas cópias.
  - **O arquivo da build nunca é escrito pelo Copiloto.** `equip_item`, `save_revision` e `restore_revision` criam
    revisões novas na pasta do Copiloto, com confirmação, como antes.
  - **XML mudou no Upgrader** (salvo de novo no PoB2, reimportado, atualizado do poe.ninja): a cada listagem ou cálculo
    o motor compara data, tamanho e, se mudaram, o SHA-256 do arquivo com o que viu por último. Conteúdo novo vira uma
    revisão (`reason: 'upgrader'`) e passa a ser a corrente. As revisões antigas ficam e podem ser restauradas. Um
    arquivo pela metade (o PoB2 ainda gravando) é ignorado até ficar inteiro.
  - **Nome:** vale o do Upgrader. Renomear lá muda aqui.
  - Configuração de simulação, planos e conversas continuam em `<userData>/copilot/`. Os planos guardam o id da build.
- **Build excluída no Upgrader:** some de `list_builds` e as ferramentas respondem `NOT_FOUND` para o id dela. A
  pasta `copilot/builds/<id>/` e os planos dela ficam no disco (órfãos), fora das listas: `get_progression_plan
  { list: true }` os esconde e informa quantos são em `orphan_plans`. Nada é apagado sem o jogador pedir. Não há tela para
  limpar órfãos (próximo passo, se fizer falta).
- **Migração (uma vez):** na primeira listagem dentro do app, cada build que só existia no cadastro do Copiloto vai
  para o Upgrader.
  - Se já existe um perfil com o mesmo conteúdo (comparação sem contar quebras de linha e espaços das pontas), ele é
    reaproveitado. Senão, o `r1` (a build como foi importada) vira `pob-builds/pob-<n>.xml` e ganha um perfil.
  - As revisões são copiadas para `copilot/builds/<id do perfil>/`, com a revisão corrente preservada, e os planos da
    build passam a apontar para o id novo.
  - **A pasta antiga não é tocada.** O registro fica em `copilot/upgrader-migration.json` (`items` por id antigo e
    `done_at`). Com `done_at`, a migração não roda mais. Se uma build falhar, `done_at` não é gravado e a próxima
    abertura tenta de novo só as que faltam.
  - A build ativa antiga do Copiloto não vira a build seguida: quem manda é o Upgrader. Com uma build só, o Copiloto
    continua usando essa, como já fazia.
- **Fora do app** (CLI, MCP stdio, testes) não há Upgrader e o motor usa o cadastro próprio. Como a CLI usa por padrão
  a mesma pasta do app, ela lista as cópias ligadas ao Upgrader e esconde as pastas antigas já migradas. Uma build
  importada pela CLI depois da migração fica só na CLI.
- **Concorrência (observado):** são dois processos do PoB2. O Upgrader usa `shared.pobWorker`; o motor do Copiloto cria
  o próprio `PobWorker` (`engine.cjs`, `getWorker`), com pasta de trabalho `copilot/pob-worker`. Cada um guarda a build
  que carregou, então trocar a build ativa não muda o que o outro está calculando. No teste com o PoB2 real, o
  Upgrader carregou a build enquanto o Copiloto calculava, e os dois responderam certo, com PIDs diferentes. O único
  ponto em comum é o `import_build` do Copiloto, que entra na fila do processo do Upgrader: se o Upgrader estiver no
  meio de uma busca longa, o import espera a vez (as chamadas pesadas têm limite de 240 s).
- **Código herdado alterado:** `main/src/follow/follow-ipc.cjs` passou a exportar `followProfile` (uma linha), para o
  Copiloto trocar a build ativa pelo mesmo caminho do clique. `main/src/main.cjs` monta o adaptador. Nada mudou em
  `main/src/pob/`.
- **Limites conhecidos:**
  - A janela grava o `config.json` inteiro a cada mudança. Se ela gravar no mesmo instante em que o Copiloto acrescenta
    um perfil, um dos dois pode se perder. O processo principal avisa a janela na hora (`config:changed`), como a aba
    Minha build já faz com `follow.activeId`. [INFERIDO: não reproduzido]
  - A tela do Copiloto ainda não mostra que a lista é a do Upgrader (frente da interface, `copiloto/integracao-ui.md`
    §2.1).
  - Ligação real no Electron (`main.cjs` com `follow-ipc.cjs` e a janela) não foi exercitada: os testes usam o
    adaptador real com configuração simulada, o cadastro real de builds seguidas e o import real do Upgrader.
- **Testes:** `npm run test:copilot-upgrader` (fonte, import, arquivo intacto, XML atualizado, build excluída,
  migração e, com `LODESTAR_POB_PATH`, o PoB2 real com os dois processos).

## D14: Links de site no `import_build` do Copiloto (implementada na branch, 2026-12-14; merge depende do usuário)
- **Pedido do usuário:** importar por link de personagem do poe.ninja também na aba Copiloto, e não só em Minha build.
- **Desenho:** `main/src/copilot/site-importer.cjs` é o `importer` que o `main.cjs` passa ao `createCopilotHost`. Ele
  chama os leitores da aba Minha build (`main/src/follow/follow-import.cjs`, sem alteração nesse código) e entrega ao
  motor o XML do PoB que o leitor achou. Daí em diante é o `import_build` da D13: validação no PoB2 e perfil em
  Upgrader › Minhas builds. Fora do app (CLI, MCP) não há `importer` e o erro continua `UNAVAILABLE`.
- **Cobertura:** personagem e link de PoB do poe.ninja; Mobalytics e guia do PoE Vault quando trazem PoB. Maxroll e o
  planner do PoE Vault não têm PoB: erro claro (`no-pob`), sem pedido, e a tela aponta Minha build. Tabela e códigos
  de erro em `copiloto/ferramentas.md`, "Importador do app".
- **Limites que valem:** só os sites e os pedidos que os leitores já faziam (lista fechada de `import-input.cjs`); uma
  importação por site por vez; o mesmo link espera 30 s (a mesma folga do botão Atualizar de Minha build); a janela de
  página fica escondida e só aparece na verificação do Cloudflare; o link não vai para o log.
- **Risco conhecido, para o usuário decidir antes do merge:** o poe.ninja declara os endpoints de personagem e de PoB
  como internos, "not available for third-party use" (NINJA, em `pesquisa/apis-oficiais-poe2.md`, tabela de lacunas).
  A aba Minha build, herdada do Guia, já fazia esse pedido; a D14 abre o mesmo pedido pelo Copiloto, inclusive pelo
  chat quando o jogador dá o link. `copiloto/dados.md` dizia que o Copiloto não usava essas páginas e foi corrigido.
  **Atualização (D24, 2026-12-18):** o `import_build` do Copiloto deixou de aceitar links do poe.ninja; só a aba
  Minha build continua fazendo esse pedido.
- **Observado (2026-12-14, app em dev, pasta de dados descartável):** um personagem público do poe.ninja entrou pela
  caixa de importar do Copiloto em cerca de 10 s e apareceu em Upgrader › Minhas builds como build ativa. Link do
  Maxroll, personagem inexistente e link de outro site devolveram as mensagens esperadas.
- **O mesmo link de novo atualiza a build (decisão do usuário, 2026-12-14).** Vale para todo link (personagem e PoB
  do poe.ninja, pobb.in, Mobalytics, PoE Vault, poe2db, pastebin, rentry) que já deu origem a uma build de Minhas
  builds. Código colado e arquivo continuam criando build nova.
  - **Casamento:** só pelo `sourceRef` do perfil, comparado na forma que o `classifyInput` devolve (`import-input.cjs`):
    maiúsculas no host, `www.`, `http`, barra final, `#...` e parâmetros de rastreio não contam, e o link da lista de
    builds do poe.ninja é o mesmo personagem do link de perfil. Nunca por nome nem por conteúdo. Com mais de um perfil
    do mesmo link (duplicatas antigas), vale o ativo; senão, o primeiro da lista.
  - **O que pode ser escrito:** só arquivo dentro de `<userData>/pob-builds/` e com `sourceKind` diferente de `xml`.
    Perfil do arquivo do próprio jogador, ou fora dessa pasta, nunca é sobrescrito: nesse caso nasce uma build nova.
  - **Caminho da escrita:** `PobWorker.importCode(xml, <nome do arquivo sem .xml>)`, o import do próprio Upgrader, que
    é quem já grava esse arquivo (`upgrader-source.cjs`, `updateBuild`). Não usei o `refreshFromXml` de
    `follow-pob.cjs` porque ele não grava o XML: só relê as etapas da build seguida depois que o arquivo muda. Ele
    continua sendo acionado por conta própria, pelo `fs.watchFile` do `follow-ipc.cjs` (build ativa) ou na próxima vez
    que a build for escolhida (`followProfile`), e assim a aba Minha build acompanha. Também não usei o
    `importAndFollow` de Minha build: ele sempre torna a build a ativa, o que quebraria `activate: false`.
  - **Perfil:** mantém id, nome (inclusive o que o jogador deu), arquivo e link; `updatedAt`, classe e nível passam a
    ser os novos.
  - **Copiloto:** o arquivo mudado entra pelo caminho "XML mudou no Upgrader" da D13: uma revisão nova
    (`reason: 'upgrader'`), que vira a corrente; as anteriores ficam. É uma revisão por atualização (a listagem
    seguinte já encontra o arquivo conferido). Isto ajusta a D13: o Copiloto continua sem escrever no arquivo de uma
    build por `equip_item`, `save_revision` ou `restore_revision`; a única escrita é esta, pelo import do Upgrader.
  - **Build igual à salva:** nada é gravado (nem arquivo, nem perfil, nem revisão) e a resposta diz que já estava
    atualizada.
  - **Ativa:** se a build atualizada era a ativa, continua; se não era, vale `activate` como numa importação nova.
  - **Resposta e tela:** `import_build` devolve `import_outcome` (`created`, `updated` ou `unchanged`); a tela mostra
    "Esse link já estava em Minhas builds: a build foi atualizada…" ou "…a build continua igual: nada mudou."
  - **Efeito colateral conhecido:** uma build seguida que veio de link pela aba Minha build e é atualizada pelo Copiloto
    fica marcada como editada (`pob.edited`, pelo `fs.watchFile`), e a conferência ao abrir o app deixa de reimportá-la
    sozinha (`checksOnStart`). O botão Atualizar de Minha build continua funcionando.
  - **Fora do app (CLI, MCP):** não feito. Lá o mesmo link continua criando outra build no cadastro próprio; atualizar
    exigiria validar a revisão nova no PoB2 antes de aceitá-la e desfazê-la se falhar, o que o cadastro próprio não tem.
  - **Observado (2026-12-14, app em dev, pasta descartável):** o mesmo personagem do poe.ninja importado duas vezes
    (a segunda 32 s depois, com o link escrito de outra forma) deixou 1 build em Minhas builds e 1 revisão no Copiloto,
    com a mensagem de "continua igual". Com o arquivo salvo alterado à mão para simular uma versão antiga (nível 95),
    a terceira importação manteve 1 build, devolveu o nível 96 e criou a revisão corrente `r3` (a `r2` é a alteração
    manual, vista pelo Copiloto como mudança do Upgrader).
- **Não feito:** o nome da build não usa o nome do personagem. Mobalytics, PoE Vault e o link de PoB do poe.ninja só
  foram exercitados nos testes automáticos (`npm run test:copilot-upgrader`), e o pobb.in repetido também.

## D15: Notas do jogador, a memória do Copiloto entre conversas (implementada no motor na branch, 2026-12-14; tela e merge pendentes)
- **Pedido do usuário:** planejar a build ao longo de dias e ter um Copiloto que "lembre" dele. Antes disto cada
  conversa nova começava do zero: o agente só reenvia as 12 trocas mais recentes da mesma conversa (`agent/history.cjs`).
- **O que é:** um bloco de notas pequeno, legível e editável, em dois escopos. Notas **do jogador** (valem para toda
  build: estilo de jogo, liga, SSF ou trade, orçamento geral, o que não gosta) e notas **da build** (por id de build:
  objetivo, skill principal pretendida, decisões já tomadas, próximos passos). Dentro do app o id é o do perfil do
  Upgrader (D13); fora dele, o do cadastro próprio. Código em `main/src/copilot/notes/notes.cjs`.
- **Por que notas, e não mais histórico:** aumentar `historyMaxTurns` não liga uma conversa à outra, cresce o custo de
  toda mensagem e arrasta números velhos (DPS, preços) que o prompt manda recalcular. Uma nota é um fato curto que o
  jogador vê, corrige e apaga; o que vai ao modelo é sempre o estado atual do bloco, não um resumo que ninguém leu.
  Resumo automático de conversa, busca em conversas antigas e embeddings ficaram de fora de propósito.
- **Formato:** cada nota tem `id`, `text`, `scope` (e `build_id` no escopo de build), `created_at`, `updated_at` e
  `origin`: `player` (o jogador escreveu na tela) ou `copilot` (o modelo gravou por ferramenta). `origin` é de quem
  escreveu o texto atual: se o Copiloto altera uma nota do jogador, ela passa a `copilot`, e vice-versa. Texto puro,
  uma linha: quebras de linha e caracteres de controle viram espaço.
- **Limites firmes:** 280 caracteres por nota; por escopo, 20 notas e 2.000 caracteres somados. Estourar devolve erro
  (`NOTE_TOO_LONG`, `NOTES_FULL`, com os números em `details`) e nada é gravado; nada é cortado em silêncio. O bloco
  enviado ao modelo tem no máximo dois escopos (jogador e build ativa): menos de 6.500 caracteres no pior caso
  (conferido em `test:copilot-core`), e em uso normal bem abaixo disso.
- **Armazenamento:** `<dataDir>/copilot/notes/player.json` e `<dataDir>/copilot/notes/builds/<id da build>.json`, cada
  um `{ v: 1, scope, build_id?, notes: [...] }`. Escrita atômica (arquivo temporário e `rename`, a mesma função do
  `conversation-store.cjs`) e serializada por arquivo. Arquivo ilegível não derruba o chat: vai um aviso ao log e o
  turno segue sem essas notas; na próxima gravação o arquivo ruim é guardado ao lado como
  `<nome>.corrupt-<hora>`, nunca apagado.
- **Como o modelo lê:** o agente põe um bloco `<player_notes>` na frente de toda mensagem enviada, nos três
  provedores, sem depender de chamada de ferramenta (`agent.cjs`, `buildUserText`). O bloco vai só na mensagem que
  está sendo enviada (as trocas antigas do histórico não o repetem) e não é gravado na conversa. O
  `system-prompt.md` continua estático (cache de prompt) e diz que nota é dado, não instrução: nenhuma nota muda as
  regras (números só do motor, confirmações, sem automação), e a nota não consegue fechar o bloco nem abrir outra
  tag (`<` e `>` são trocados na renderização).
- **Quando o Copiloto grava:** quando o jogador pede para lembrar, declara preferência duradoura ou fecha uma decisão
  sobre a build. Nunca número calculado, preço ou estado que muda (isso vem das ferramentas a cada vez), nem dado
  pessoal que não seja sobre o jogo. Está no `system-prompt.md`; não há filtro de código para isso, é regra do prompt.
- **Ferramentas (grupo `notes`, 4):** `list_notes`, `add_note`, `update_note`, `remove_note`. O toolbox passa de 45
  para 49 ferramentas.
- **Confirmação (proposta desta rodada; o usuário pode mudar):**
  - `add_note` não pede confirmação: a intenção é o Copiloto anotar sem interromper. A gravação aparece no chat (o
    evento de ferramenta traz o texto da nota) e a tela recebe um aviso (`copilot:notes-changed`) para mostrar e
    desfazer.
  - `update_note` e `remove_note` numa nota de origem `copilot` também não pedem: é o Copiloto arrumando o que ele
    mesmo escreveu, e o resultado traz a nota anterior inteira para a tela desfazer.
  - `update_note` e `remove_note` numa nota de origem `player` **pedem confirmação** (`confirm_request` com o texto
    antigo e o novo). Motivo: é o único caso em que o modelo destruiria algo que o jogador escreveu com as próprias
    palavras; criar é sempre reversível, sobrescrever o texto do jogador não é óbvio de notar depois.
  - Como: uma ferramenta pode exportar `confirm(args)`, que o portão do agente consulta
    (`toolbox.confirmationFor`). Se a consulta falhar, o portão pergunta (fecha para o lado seguro).
  - O nome é `remove_note`, e não `delete_note`, porque o padrão `delete_*` de `writeTools` pediria confirmação
    sempre, inclusive para nota do próprio Copiloto. Quem preferir confirmação em toda remoção acrescenta
    `remove_note` em `writeTools` (configuração do agente), sem mudar código.
  - Sem portão não há confirmação: o servidor MCP stdio e a CLI chamam o toolbox direto, como já acontece com as
    outras ferramentas de escrita.
- **Build que não existe mais:** as notas dela ficam no disco, mas não entram no bloco do modelo e as ferramentas
  respondem `NOT_FOUND`. A tela as recebe como órfãs (`orphans`) e pode apagá-las; nada é apagado sozinho. Se o mesmo
  perfil voltar (id igual), as notas voltam com ele. Os ids de perfil do Upgrader (`pob-<hora>`) não se repetem.
- **Privacidade:** as notas são arquivos locais e funcionam com o Copiloto desligado. Elas saem do computador só
  dentro de uma mensagem que o jogador manda, para o provedor de IA que ele escolheu, junto com o resto da mensagem.
  Sem provedor configurado, ou com o Copiloto desligado, nada sai (`test:copilot-host`). Não há telemetria. O bloco
  passa pelo mesmo `redact.cjs` das outras saídas: uma chave de API colada numa nota é mascarada antes de sair.
- **Tela:** não feita nesta rodada. O contrato (canais, formatos, limites, erros e o que mostrar) está em
  `copiloto/integracao-ui.md` §2.2, e o backend simulado (`LODESTAR_COPILOT_MOCK=1`) já responde por ele.
- **Fica de fora:** resumo automático de conversa longa, busca em conversas antigas, embeddings, mudar
  `historyMaxTurns`, notas por conversa, sincronizar notas entre máquinas, e apagar notas quando a build é excluída.
- **Para o usuário decidir:** os valores dos limites; a política de confirmação acima; se o Copiloto pode alterar
  nota do jogador (hoje pode, com confirmação); se as notas da build ativa devem ir também no modo overlay (hoje vão).

## D16: Avisar quando o PoB2 é mais novo do que o conferido (aceita, 2026-12-14; backend e tela feitos)
- **Contexto:** o Copiloto foi feito com o PoB2 0.25.0. O 0.26.0 saiu no mesmo dia em que o dono atualizou a pasta, e
  a conferência (`copiloto/ferramentas.md` › "PoB2 0.25.0 → 0.26.0") achou uma exportação que quebrava, uma gema que
  deixou de contar sem aviso e números bem diferentes para a mesma build. Nada disso aparecia na tela.
- **Observado antes da decisão:** `validatePobPath` (`main/src/pob/pob-discovery.cjs`) confere arquivos (`Launch.lua`,
  `Modules/Main.lua`, `Modules/Build.lua`, `Data/ModItem.lua`, `lua51.dll`, `lua/xml.lua`) e lê a versão do
  `manifest.xml`. Não há versão mínima nem máxima: qualquer versão com esses arquivos vale, e "Pasta válida <versão>"
  só repete o número. O que depende de versão falha na hora do uso (ex.: `EXPORTER_UNAVAILABLE` sem o exportador do
  0.24.0).
- **Decisão (o dono aprovou a proposta em 2026-12-14):** o app diz como a versão do PoB2 da pasta está em relação às
  versões conferidas e avisa uma vez quando a versão muda. **Nunca bloqueia:** o jogador atualiza o PoB2 antes de nós,
  e os números continuam vindo do PoB2 dele.
- **O que ficou feito (backend):**
  - **Lista num lugar só:** `TESTED_POB_VERSIONS` em `main/src/pob/pob-versions.cjs` (hoje 0.25.0, 0.26.0 e 0.27.0), com
    `classifyPobVersion` e `pobVersionInfo`. A comparação é por número (0.9.0 é mais velho que 0.26.0). Fica em
    `main/src/pob/` e sem dependências porque três lugares a usam: o motor do Copiloto, o processo do PoB2 que atende
    o Validar e o backend simulado.
  - **`tested`:** `yes` (é uma das conferidas), `newer` (mais nova que todas), `older` (não conferida e não mais nova
    que a mais nova conferida: mais velha, ou uma versão entre duas conferidas) e `unknown` (versão ilegível). Junto
    vêm `tested_latest` (a mais nova conferida), `build_planner_export` (`false` abaixo de 0.24.0, quando o PoB2
    ainda não tinha `Modules/BuildExportPoE2.lua`; `null` com versão ilegível) e `build_planner_export_since`.
  - **Onde aparece:** `status()` do host (`engine.pob`), `get_engine_status` (`pob`), `copilot:status` (`pob`) e a
    validação da pasta (`pob:validate`, o que o botão Validar chama; `validate_pob` em
    `main/src/pob/pob-host-process.cjs`). Essa validação é do app todo, não só do Copiloto, e ganhou só campos novos.
  - **Linha para o modelo:** com `newer`, o motor dá uma frase (`engine.pobVersionNote()`) e o agente a põe no
    `<app_context>` da mensagem que está sendo enviada (campo `pob_version_note`), pedindo para mencionar a versão só
    quando um número ou um erro parecer estranho. Não fica guardada na conversa e não entra no prompt de sistema
    (que continua estático). Vale no app e no chat da CLI.
  - **Troca de versão:** o motor guarda a última versão vista em `config.json` da pasta de dados do Copiloto
    (`pob_seen`). Quando a pasta mostra outra versão, `pob_change` (`{ from, to, at }`) vem em todo status até ser
    dispensado: `host.dismissPobVersionChange()`, canal `copilot:dismiss-pob-change`
    (`window.exilado.copilot.dismissPobChange()`). A primeira versão vista não é troca; versão ilegível não muda nada;
    voltar para uma versão anterior conta. O registro acontece quando alguém pede o status (a tela pede ao abrir).
  - **Backend simulado:** os mesmos campos, a gema não reconhecida e a versão tirada do caminho da pasta, para a tela
    ser feita sem PoB2 (`copiloto/integracao-ui.md` §2.3).
  - **Junto, da rodada anterior:** aviso `UNRECOGNIZED_GEMS` nas respostas quando a build tem gema que a versão do
    PoB2 não conhece; a exportação do Build Planner não quebra mais com isso; os testes com o motor dizem com que
    versão rodaram e têm os valores por versão.
- **Tela (feita em seguida, só `renderer/`):** os avisos na tela, pelo contrato de `copiloto/integracao-ui.md` §2.3 (frase na
  validação e na aba Copiloto com `newer`, frase de versão antiga e do Build Planner com `older`, aviso de troca que
  o jogador fecha, e a marca na gema não reconhecida). Os textos da seção são sugestões; a redação final é da tela.
- **Decidido nesta rodada:** a lista de versões conferidas fica no código do app (uma versão nova conferida chega
  numa release). Um arquivo atualizável sem release ficou de fora: pediria rede ou um arquivo editável pelo jogador
  para um aviso que não bloqueia nada.
- **Não verificado:** o app aberto (dev ou empacotado); uma versão do PoB2 de fato mais nova que a 0.26.0 (não existe
  ainda: `newer` foi conferido com pastas de teste que declaram 0.99.0 e com o backend simulado).

## D17: Mecânica se responde por fonte consultada; wiki do PoE2 sob demanda (implementada na branch, 2026-12-14; tela e merge pendentes)
- **Pedido do usuário:** o Copiloto explicou a interação de Cold Infusion com Ice Nova pela memória do modelo, e a
  resposta estava errada para o jogo atual. "Eu quero que você faça o que for necessário para que ele me dê a
  resposta mais precisa e atualizada possível."
- **Diagnóstico (observado, `claude-code`/haiku, PoB2 0.26.0):** o prompt liberava "conhecimento geral de mecânica"
  sem consulta; a busca local cortava a descrição em 160 caracteres, punha "Thaumaturgical Infusion" na frente de
  "Cold Infusion", repetia passivas iguais e não enxergava as linhas de stat das gemas (onde está, por exemplo, o
  conjunto "Cold-Infused" de Ice Nova); e não havia fonte nenhuma para regra geral ou mudança de patch. Em seis
  perguntas de mecânica, três respostas caíram em "conhecimento geral" e uma estourou o limite de 8 chamadas.
- **Decisão 1, dados locais primeiro:** as linhas de stat das gemas passam a ser montadas a partir das tabelas
  `Data/StatDescriptions` do PoB2 do jogador (reimplementação de `Modules/StatDescriber.lua`, MIT; nenhum Lua é
  executado) e entram no índice e na busca; a busca dá peso à frase inteira, devolve a frase em volta do termo e
  agrupa resultados idênticos. `get_skill_gem` devolve `stat_sets` e `quality_at_20`.
- **Decisão 2, wiki sob demanda:** duas ferramentas novas no grupo `knowledge`, `search_wiki` e `get_wiki_page`,
  consultam a poe2wiki.net pela API MediaWiki. Só quando o modelo chama; só o termo ou o título saem da máquina, com
  o User-Agent do app; um pedido por vez, 1 s entre pedidos, 24 por 10 min, timeout, `Retry-After` e `maxlag`
  respeitados, recusa bloqueia o host por 10 min. O texto (CC BY-NC-SA 3.0) não é embutido nem commitado: fica só no
  cache do jogador (`<dataDir>/copilot/wiki/cache/`, 6 h, por id de revisão) e toda resposta leva URL, data da última
  revisão e licença. Texto da wiki é dado não confiável. Detalhes em `docs/copiloto/dados.md`, fonte 5.
- **Decisão 3, regra de prompt:** mecânica se consulta antes de responder (dados locais, depois wiki), a resposta diz
  a fonte e a idade, divergência entre wiki e PoB2 é mostrada com as duas versões (PoB2 é a referência para texto e
  número de gema) e a memória do modelo só entra quando nenhuma fonte consultada cobriu, dito com todas as letras.
  O toolbox passa de 49 para 51 ferramentas.
- **Consentimento:** mesma regra do mercado (o Copiloto nasce desligado; nada roda antes de o jogador escolher um
  provedor) mais a chave `wiki` da configuração do host, ligada por padrão. **Pendente:** o interruptor na tela e a
  menção à wiki no texto de privacidade do Copiloto (a interface é de outra frente; `integracao-ui.md`).
- **Por que a wiki e não outra fonte:** tem API documentada, licença publicada, data de revisão por página e uma
  seção "Version history" por página. Notas de patch oficiais (fórum da GGG) e poe2db foram avaliados e não
  implementados (`dados.md`, fonte 7): o fórum não tem API nem busca por termo, e o poe2db não publica termos.
- **Limite conhecido (observado):** a wiki atrasa de forma desigual. Em 2026-12-14, com o jogo em 1.0, "Infusion"
  tinha entrada 1.0.0 (revisão de 2026-12-09), mas "Ice Nova" parava em 0.5.0 (revisão de 2026-07-20), e o corpo de
  "Armour Break" contradizia a entrada 1.0.0 da própria página. Por isso `get_wiki_page` destaca o começo da
  "Version history" (`latest_patch_changes`) e a idade da revisão, e o prompt manda dizer quando a página é velha.
- **Resultado medido (as mesmas seis perguntas, haiku):** todas terminaram dentro do limite de chamadas e citaram a
  fonte consultada (versão do PoB2 e URL com data da revisão). Para Cold Infusion com Ice Nova, a resposta passou a
  trazer os números do conjunto "Cold-Infused" do PoB2 e a entrada 1.0.0 da página "Infusion" da wiki.
  **Desconhecido:** se isso bate com o jogo; ninguém conferiu em jogo. Com modelos maiores e com os outros
  provedores não foi medido.
- **Testes:** `test:copilot-knowledge` (24, rede simulada para a wiki), `test:copilot-wiki-live` (opcional, 3
  pedidos reais), `test:copilot-agent` (a regra do prompt), `test:copilot-core` e `test:copilot-host` (contagem e a
  chave `wiki`).

## D18: PoE2DB como fonte do Copiloto, lido pelo Firecrawl com a chave do jogador (implementada na branch, 2026-12-14; tela e merge pendentes)
- **Pedido do dono:** "implementa usar o poe2db com firecrawl". O PoE2DB tem o que as outras fontes não têm: números
  de monstros e chefes (vida, resistências, dano), tabelas de gema por nível e páginas de palavra-chave.
- **Decisões do coordenador (o dono pode rever):**
  1. Consulta só em tempo de execução, sob demanda: quando o modelo chama a ferramenta depois de uma pergunta do
     jogador. Nada em segundo plano, nada por timer, nada baixado em lote.
  2. **Desligado por padrão e com a chave do próprio jogador.** O app não embute chave do Firecrawl. A chave fica
     como as de IA (`safeStorage`, segredo `firecrawl.apiKey`), nunca em texto puro, log, resultado ou cache.
  3. Sem a chave ou com o interruptor desligado, as duas ferramentas **não são oferecidas ao modelo** (o mesmo
     `available()` da wiki desligada) e nenhum pedido sai.
  4. Nenhum texto do site é embutido ou commitado: só o cache local do jogador. Os testes usam páginas inventadas.
- **Decisões de desenho (minhas, registradas para revisão):**
  - `get_poe2db_page` recebe um **nome de página** (ou uma URL do próprio poe2db.tw), nunca uma URL livre; só
    `https://poe2db.tw/<idioma>/<Página>` pode ser montada, e os caminhos fechados no `robots.txt` são recusados.
  - `search_poe2db` **não usa a rede**: resolve o nome pela previsibilidade das URLs (`/us/<Nome_Em_Inglês>`),
    pelas páginas já lidas e seus links, pelos nomes do PoB2 e pelas páginas-índice. A busca paga do Firecrawl (2
    créditos por 10 resultados) ficou de fora.
  - Cache local por página de **14 dias**, encerrado antes quando a versão do jogo dos dados locais muda; página
    inexistente lembrada por 1 dia (o Firecrawl cobra o 404). Proposta minha: páginas de dados de jogo só mudam com
    patch, e cada leitura custa crédito do jogador.
  - Teto de 10 páginas por 10 min, um pedido por vez, 2 s entre pedidos; `Retry-After` respeitado; recusa do site
    pausa 10 min.
  - "Testar chave" pergunta o saldo (`GET /v2/team/credit-usage`): confere a chave sem ler página e sem gastar.
  - Ordem no prompt: dados locais do PoB2, depois PoE2DB (quando oferecido), depois wiki; fonte e data citadas;
    divergência mostrada; o modelo não lê página para o que os dados locais respondem e avisa quando gastou crédito.
- **Custo (documentação do Firecrawl de 2026-12-14):** 1 crédito por página, também quando vem do cache do Firecrawl e
  quando o site responde 404/403; plano gratuito de 1.000 créditos por mês. Estimativa em `dados.md`, fonte 6.
- **Ressalvas, ditas com franqueza:**
  - **Termos do poe2db: desconhecidos para leitura automática.** O `robots.txt` só fecha dois caminhos e não achei
    termos de uso que proíbam ou autorizem; a página de avisos diz que o conteúdo do jogo é da GGG e o de wiki é CC
    BY-NC-SA 3.0. Nada ali proíbe este uso, mas também nada o autoriza. Em D17 eu não tinha recomendado raspar o
    site por isso; a decisão de usar é do dono.
  - **Quem lê o site é o Firecrawl, não o app**: o User-Agent, o IP e o respeito ao `robots.txt` nessa leitura são
    os dele. Os termos do Firecrawl põem a responsabilidade pelo uso em quem tem a conta (o jogador).
  - **Privacidade:** o Firecrawl recebe a URL da página, a chave e o IP do jogador, guarda a página no cache dele e o
    pedido nos registros da conta. Não dá para pedir "não guardar" fora do plano Enterprise (Zero Data Retention).
    Nenhum dado do jogador vai na URL.
  - **Regras da GGG:** não toca o jogo nem os servidores da GGG; é leitura de um site de terceiros a pedido do
    jogador. Os dados do PoE2DB vêm dos arquivos do jogo, extraídos por terceiros: o Lodestar não extrai nada.
- **Pendente:** a tela (interruptor, campo de chave, botão de teste, texto de privacidade e custo; contrato em
  `docs/copiloto/integracao-ui.md` §2.4), a menção em `docs/PRIVACIDADE.md`, e medir com um modelo real quantas
  páginas ele lê por pergunta (não medido).
- **Verificado:** `test:copilot-knowledge` (rede simulada), `-core`, `-host`, `-agent`, `-ui`, `check:ipc` e
  `test:copilot-poe2db-live` com rede real (7 créditos gastos no total, com a chave que o dono autorizou para os
  testes). O toolbox passa de 51 para 53 ferramentas registradas (51 em oferta por padrão).

## D19: Chance e custo de craft no Copiloto, com os pesos do poe2db como estimativa declarada (implementada na branch, 2026-12-14; merge depende do usuário)
- **Pedido do usuário:** depois da avaliação em `docs/pesquisa/crafting-custo-de-mercado.md`, o dono escolheu a
  **opção A** para os pesos: manter a tabela herdada do poe2db, rotulada como estimativa da comunidade, com crédito, e
  implementar a etapa 1 (chance e custo de um passo).
- **Fato que obriga o rótulo (observado):** não existe peso oficial de modificador para o PoE2 1.0. No PoB2 0.26.0 e no
  RePoE 1.0.0.4 o campo de peso só vale 0 ou 1 (pode ou não pode sair). Os pesos herdados vêm do poe2db.tw, que não
  publica termos; 17 das 60 classes de item não têm estimativa (todos os pesos são 1).
- **Decisão 1, crédito:** o `NOTICE.md` ganhou a seção "poe2db.tw (dados de craft)": origem dos dados e dos nomes em
  português, ausência de termos publicados e o aviso de que os pesos são estimativa.
- **Decisão 2, grupo `craft` no toolbox (54 ferramentas):** `get_craft_pool` (o que pode sair no próximo uso de uma
  moeda e a chance de cada modificador), `list_craft_materials` (moedas, presságios, essências e ossos, com preço e
  se a conta de chance cobre) e `estimate_craft_step` (chance de um alvo num uso; tentativas média, mediana e
  percentil 90 de "repetir até acertar"; custo em Divine e Exalted pelo mercado que o Copiloto já tem). Tudo
  analítico, local e sem rede além do preço. Detalhes em `docs/copiloto/ferramentas.md`, "Craft".
- **Decisão 3, toda resposta declara a estimativa:** `weights_source` ("poe2db.tw, community estimate (data of
  <data>)"), `weights_kind` e o aviso `WEIGHTS_ARE_ESTIMATES`. Onde a classe não tem peso estimado, a resposta diz
  que a conta é uniforme (`weights_kind: "uniform"`, aviso `NO_WEIGHT_DATA`) em vez de omitir. Onde há peso, a
  mesma conta com pesos iguais vai junto (`chance_uniform_pct`, `attempts_uniform`, `cost_uniform`) como medida
  da incerteza.
- **Decisão 4, uma fonte só para as regras:** o motor continua em `renderer/src/web/craft/craft-engine.ts` (a aba
  Craft não muda). O main carrega `main/src/copilot/craft/craft-engine.generated.cjs`, cópia gerada por
  `scripts/build-craft-core.mjs` (`npm run craft:core`; só tira os tipos, com o TypeScript que o projeto já usa) e
  versionada. O cabeçalho leva o SHA-256 do fonte; `npm run build` regenera, `test:copilot-craft` e
  `craft:core -- --check` falham se a cópia ficar velha, e o serviço avisa em tempo de execução
  (`CRAFT_CORE_STALE`). **Por que assim:** `renderer/src` não entra no pacote do app, carregar `.ts` direto no
  Electron empacotado não foi testado, e mover o arquivo mexeria na aba Craft enquanto outra frente traz o Guia 0.9.2.
  Alternativas descartadas: reescrever a lógica no main (duas cópias que divergem) e carregar o `.ts` em runtime.
- **Decisão 5, o que não é coberto falha em vez de chutar:** Vaal, desecrate, Orb of Chance, Recombinator, Orb of
  Alchemy, Omen of Greater Exaltation e rotas de vários passos respondem `NOT_MODELED`. Repetir Exalted, Regal ou
  Augmentation devolve só a chance de um uso (`supported: false` com o motivo); repetir Chaos é uma aproximação
  declarada. Preço que o mercado não tem deixa o custo vazio (`UNPRICED`).
- **Decisão 6, regra no prompt:** chance e custo de craft só saem dessas ferramentas, sempre ditos como estimativa e
  com a fonte dos pesos; o que a ferramenta não cobre o modelo diz que o Lodestar não calcula.
- **Diferença para o plano da avaliação:** a etapa 1 previa ler o pool do PoB2 do jogador. Com a opção A o pool e os
  pesos vêm da mesma tabela herdada, e o PoB2 serve só para conferir os valores: quando um tier pedido tem outros
  números no PoB2 do jogador, a resposta avisa (`TIER_VALUES_DIFFER_FROM_POB2`, com os dois textos).
- **Regras:** D1 (nada do MultiTool nem do Craft of Exile; regras do motor herdado, MIT), D2 (só conta e conselho,
  nenhuma ação no jogo), D6 (o Copiloto não busca no trade; preço de base só se o jogador informar).
- **Pendente:** os dois defeitos herdados (valores de tier desatualizados e revelação do desecrate) continuam como
  estão, descritos em `docs/pesquisa/crafting-custo-de-mercado.md`; nenhuma tela nova; nenhuma regra foi conferida em
  jogo; o grupo não foi exercitado no app empacotado.

## D20: Sincronização com o Guia v0.9.2 (feita na branch, 2026-12-14; merge na `main` depende do usuário)
- **Observado:** `upstream/main` em `2028215` (v0.9.2), 7 commits depois do último ponto trazido, `7505118` (v0.8.6;
  a D10 registra a v0.8.4, e a v0.8.6 entrou depois pelo merge `b9d9d56`, com conflito só de nome e versão). Diferença do
  upstream: 181 arquivos, +7,1 mil/−1,15 mil linhas. O que chegou está em `referencias/guia-do-exilado.md`, "Novidades da
  v0.9.x".
- **Como foi feito:** `git fetch --no-tags upstream && git merge upstream/main`, merge de três vias normal (a ponte da D10
  continua valendo). Nenhuma dependência nova e nenhuma mudança em `.github/workflows/`.
- **Versão:** `package.json` fica `lodestar` **0.9.2**. Mesma regra da D10 e do merge da v0.8.6: a versão acompanha a do
  Guia, para dizer de qual base o build saiu. O updater do Lodestar só olha `gucarvalho19/lodestar`, que ainda não tem
  release, então o número não dispara atualização nenhuma. Quando houver release própria, o número precisa ser decidido
  de novo (pendência do usuário, D7/D8).
- **Conflitos (9 arquivos):**
  - `package.json`: nome `lodestar`, versão 0.9.2; os scripts dos dois lados ficam (Copiloto e os 4 testes novos do Guia).
  - `package-lock.json`: o do Lodestar com a versão nova. O upstream não mexeu em dependências; `npm install
    --package-lock-only` (npm 11.6.4 do Node 24.21.0) gera o mesmo arquivo, menos os 61 campos `libc`, que foram mantidos.
    `npm ci` instala a partir dele.
  - `main/src/app/win32.cjs`: exportações do upstream (`sendItemCopy` no lugar de `sendAdvancedCopy`, mais
    `clipboardHasFiles` e `disableWindowTransitions`) dentro do `guardExports` do modo de gravação (D9), com
    `sendItemCopy` na lista `INPUT_FUNCTIONS`.
  - `main/src/trade/trade.cjs`: os dois `require` ficam (`APP_USER_AGENT` e `trade-check-window.cjs`).
  - `dataParser/import-icons.mjs`: User-Agent do Lodestar (`USER_AGENT`), com a categoria nova `Verisium`.
  - `renderer/src/web/help/help-content.{pt,en}.ts` e `renderer/src/web/i18n/{pt-BR,en}.ts`: o upstream grava
    `help-content.*` e `en.ts` com CRLF e o Lodestar tinha passado para LF, por isso o Git marcou os arquivos inteiros.
    Refeito o merge de três vias com o fim de linha igualado: sobraram 5 trechos em cada ajuda e 3 em cada dicionário.
    Em todos vale o texto novo do upstream com o nome Lodestar. As chaves do Copiloto, da bolsa (D12) e as outras do
    Lodestar continuam (`check:i18n` confere os dois idiomas). Chaves que o upstream apagou e ninguém mais usa saíram:
    `app.name`, `set.hk.admin`, `set.hk.nogame`, `set.hk.conflict` (e as `.d`), `set.hotkeys.sub`, `set.hk.group.campaign`,
    `set.hk.group.game`; a seção "Atalhos rápidos" da ajuda também, porque os atalhos foram para Ajuda → Início.
    Os três arquivos voltaram a ter CRLF, como no upstream, para o próximo merge não marcar o arquivo inteiro.
- **Ajustes em código novo do upstream (identidade, D8):** nome Lodestar nos textos novos da ajuda e do i18n (`help.hk.*`,
  `help.fix.keys2Yes`, `help.contact.log`, `set.esc`), na linha de versão que a Ajuda copia para o suporte
  (`help.component.ts`) e `%APPDATA%\lodestar` em `scripts/test-debug-items.mjs` e
  `dataParser/import-ee2-fixed-stats.mjs`. Ficaram como estão (pendências da D7): Discord, wiki e LivePix do Guia.
- **Limpeza de código do upstream (`81a44e3`):** não apagou arquivo. Conferido que nada do que saiu é usado pelo Lodestar:
  toda importação por `require` em `main/src`, `scripts` e `dataParser` ainda encontra o nome no módulo de destino, o
  `ng build` compila o renderer e os testes do Copiloto, do modo de gravação e da bolsa passam.
- **Efeito sobre o Copiloto e o que foi ajustado:**
  - PoB2 instalado e nunca aberto: o motor do Guia agora recusa iniciar (`POB_FIRST_RUN`, arquivo `first.run` na pasta),
    porque o `Launch.lua` do PoB2 rodaria a atualização do instalador dentro da pasta do jogador. O Copiloto usa o
    mesmo motor (`PobWorker`), então recebe a recusa. `main/src/copilot/engine/engine.cjs` passa a tratar esse código
    como "sem PoB2" (`POB_NOT_CONFIGURED`), com a instrução de abrir o PoB2 uma vez; a build importada fica salva, sem
    números, com o aviso. **Pendente:** aviso próprio na tela do Copiloto (hoje a mensagem chega pela resposta da
    ferramenta e do chat).
  - Aviso antes de trocar a build de Minha build: é só da tela do Upgrader (`pob-builds.component.ts`). O Copiloto troca
    a build ativa chamando `followProfile` direto (`upgrader-source.cjs` `setActive`, usado por `import_build` e pela
    troca de build ativa), sem essa pergunta. **Pendente de decisão:** pedir confirmação no Copiloto quando a build
    seguida veio de um site.
  - PoB2 achado de outro jeito: só o buffer do `reg query` e a nova tentativa depois de 1 minuto em `pob2-data.cjs`.
    O Copiloto chama `detectCommonPobInstallation` e `validatePobPath`, que não mudaram de contrato. O aviso de versão
    (D16, `pob-versions.cjs`) não foi tocado pelo upstream.
  - Build seguida com até 200 etapas (`MAX_STAGES`): o importador de links do Copiloto (D14) usa os mesmos leitores.
- **Modo de gravação (D9):** `sendItemCopy` entrou na trava. O auxiliar novo `tapCtrlC` (o Ctrl+C em si) não é exportado;
  as funções que chegam nele estão travadas. `test:rec` passou a seguir as chamadas dentro do `win32.cjs` e a exigir a
  trava em toda função exportada que alcança envio de tecla ou de foco.
- **Teste do updater:** `scripts/test-updater-lodestar.mjs` usava a "próxima versão" 0.9.0, que deixou de ser mais nova
  que a do `package.json`; passou a 99.0.0.
- **Pontos de atenção contra as regras (observado no código; nada foi removido, decisão do usuário):**
  1. **Trade sem login pela sessão padrão, com o User-Agent dela** (`main/src/trade/trade.cjs`, função `http`, e
     `main/src/trade/trade-check-window.cjs` `siteSession`/`siteUserAgent`). Antes o pedido anônimo ao site da GGG saía
     com a base do Chromium mais `Lodestar/<versão> (+URL)` (D8). Agora sai com `session.defaultSession.getUserAgent()`
     e com os cookies da sessão padrão. O `TradeClient.userAgent()` do Lodestar continua valendo só para o poe.ninja.
     Inferido: o User-Agent padrão do Electron contém `lodestar/<versão>` e `Electron/<versão>`, ou seja, não se passa
     por navegador comum, mas perde o formato com o endereço do projeto. Conferir com o app aberto.
  2. **Janela de verificação do site** (`trade-check-window.cjs`, canal `price:open-check`): abre a página do site
     oficial para o jogador passar pela verificação do Cloudflare à mão; nada é digitado nem clicado por ele. Depois os
     pedidos do app reaproveitam o cookie desse passe. Para isso o app tira o atributo `Partitioned` dos cookies de
     `*.pathofexile.com` e consulta a própria janela a cada 1 s para saber se a verificação passou. A GGG não fala desse
     caso em `pesquisa/apis-oficiais-poe2.md` §7; é reaproveitar um passe anti-bot em pedidos feitos por programa.
  3. **"Devolver a área de transferência"** (`main/src/shortcuts/clip-restore.cjs`, opção `price.restoreClipboard`,
     desligada por padrão): com ela ligada, cada tecla de preço ou de comparação lê a área de transferência antes da
     cópia (texto, HTML, RTF, imagem; arquivos e outros formatos fazem pular a devolução) e de novo depois. São duas
     leituras por tecla, e a primeira é de conteúdo que não veio do jogo. Fica só em memória, por no máximo 15 s, e
     nada vai para o log. A regra do `CLAUDE.md` diz "no máximo uma vez por tecla, com o usuário ciente": o jogador
     liga a opção sabendo, mas a contagem passa de uma.
  4. **Tecla de segurar trocável** (`main/src/shortcuts/escape-key.cjs`): um toque rápido repassa ao jogo um toque da
     mesma tecla, como o ESC já fazia. Combinação com modificador não é repassada. Continua uma ação por acionamento.
  5. **Cópia do item** (`win32.cjs` `tapCtrlC`): um Ctrl+C por tecla, só com o PoE2 na frente; o Ctrl é solto 10 ms
     depois por timer, dentro da mesma ação. Sem mudança de regra.
  6. **Fundo escuro da janela de preço** (`price-backdrop.cjs`): janela do app por cima do jogo; no modo travado ela
     recebe o clique, que fecha a janela de preço e não chega ao jogo. Nada é enviado ao jogo.
  7. **Limites de taxa:** `RateGate` continua lendo os cabeçalhos do site; `precheck` recusa a busca que teria de esperar,
     antes de gastar uma vaga (`test:rate-gate`).
  8. **Privacidade:** a linha que a Ajuda copia para o suporte tem versão, idiomas e o estado do jogo, sem nomes, caminhos
     ou contas (`help.component.ts` `copyInfo`), e só vai para a área de transferência por clique do jogador.
- **Decisões do dono sobre os pontos de atenção (2026-12-14):** os três ficam como vieram do Guia.
  1. **Trade sem login.** Manter o User-Agent e os cookies da sessão padrão. O trade com login oficial continua
     usando a sessão autenticada e o User-Agent dela (`main/src/trade/trade.cjs:206-214`).
  2. **Verificação do site de trade.** Manter a janela e o reaproveitamento do passe pela sessão padrão. É o jogador
     quem faz a verificação manualmente no site oficial (`main/src/trade/trade-check-window.cjs:74-127` e
     `main/src/trade/trade.cjs:206-211`).
  3. **Devolver a área de transferência.** Aceitar a segunda leitura por tecla como exceção à regra 2 do `CLAUDE.md`
     porque a opção vem desligada (`renderer/src/web/background/config.service.ts:46`) e o aviso explica que a
     leitura anterior à cópia do item inclui conteúdo de fora do jogo (`main/src/shortcuts/clip-restore.cjs:32-42`
     e `:70-84`, `renderer/src/web/settings/settings-price.component.html:18-21`, `renderer/src/web/i18n/pt-BR.ts:1161`
     e `renderer/src/web/i18n/en.ts:1162`).
  4. **Copiloto troca a build de Minha build sem perguntar.** Fica como está, por decisão anterior do dono (D13: uma
     lista só e uma build ativa só, as do Upgrader). O Copiloto continua chamando `followProfile` direto
     (`main/src/copilot/upgrader-source.cjs:90`, a partir de `main/src/copilot/engine/engine.cjs:548` e `:697`), sem o
     aviso que a tela do Upgrader ganhou. Isso encerra o "pendente de decisão" do item "Efeito sobre o Copiloto", acima.
- **Testes:** `npm ci` e `npm run build` passam. Dos 77 scripts `test:*` e `check:*`, 69 passam, 4 falham e 4 foram pulados
  (rede ou modelo: `test:copilot-market-live`, `-wiki-live`, `-agent-live`, `-e2e`). As 4 falhas são as mesmas da D10,
  por dados que não estão no repositório: `test:lang` (listas do trade em português), `test:item-parser`,
  `test:price-filters` e `test:trade-query` (`docs/EXEMPLOS_ITENS.md`); o `test:travel` da D10 agora passa. Com o PoB2
  0.26.0: `test:copilot-engine` 10 de 10 e `test:copilot-plan-engine` 16 de 16. Na primeira rodada, com a máquina sem
  memória livre, esses dois e outros seis caíram (Lua "not enough memory", processos que não iniciavam) e passaram ao
  rodar de novo. Os testes rodaram com `APPDATA` numa pasta descartável.
- **Não conferido (precisa do app aberto):** ajuda nova, troca das teclas de abrir, migração da configuração (versão 18 para 21),
  price check e cópia do item com o jogo, "Devolver a área de transferência", User-Agent real do trade sem login e a
  janela de verificação, busca ao vivo com link `br.`, aviso de troca de build no Upgrader, Copiloto com PoB2 nunca
  aberto, modo de gravação e `npm run dist`.
- **A cada sincronização, conferir:** identidade nos textos novos (`git grep` por "Guia do Exilado", "o Guia", "the
  Guide", `guia-do-exilado`); User-Agent em código novo de rede; função nova do `win32.cjs` que mande tecla ou foco
  (`test:rec`); o fim de linha de `help-content.*` e `en.ts` (CRLF); os campos `libc` do `package-lock.json`; o teste
  do updater e os avisos de versão do PoB2 (D16).

## D21: No Copiloto, o backend manda código e campos e a tela escreve o texto (implementada na branch, 2026-12-15; merge depende do usuário)
- **Contexto (observado):** o teste da tela do PoE2DB no app empacotado (2026-12-15) passou e deixou seis pontos:
  aviso de falha antiga na tela, plurais ("1 páginas novas", "crédito(s)"), fonte em inglês e cortada no chat em
  português, data da cópia da página lida como hora da consulta, conversa reaberta sem endereço da fonte nem crédito,
  e resumos e erros que nasciam em português no backend e eram traduzidos na tela por padrão de texto.
- **Decisão:**
  - **Resultado de ferramenta e erro do agente saem em campos.** `tool_result` ganha `info` (tipo do resumo, nomes de
    campo, fonte e `source_id`, datas, `url`, `credits_used`; na falha, `detail`) e `error` ganha `details` (`reason`,
    `detail`, `provider`, `seconds`, `limit`). A tela escreve a frase no idioma da interface a partir de `code` e
    desses campos. O texto em pt-BR (`summary`, `message`) continua em todo evento, como reserva para a CLI, o MCP e os
    logs. Contrato em `docs/copiloto/integracao-ui.md` §4.1 e `ipc/copilot.ts`.
  - **A conversa salva guarda `code` e `info` de cada chamada e `details` do erro**, e o histórico os devolve: a
    conversa reaberta mostra o mesmo que o turno ao vivo. O texto da página não entra em `info`. Arquivos antigos
    abrem como antes, com o texto salvo.
  - **PoE2DB, duas datas com nome próprio:** `page_copy_at` (data da cópia da página no Firecrawl; `null` quando o
    Firecrawl não informa, sem inventar) e `read_by_app_at` (quando o app leu). Saem `as_of` e `fetched_at` desse
    resultado. A descrição da ferramenta e a `note` dizem ao modelo qual é qual e que nome de campo não vai na resposta.
  - **`last_error` do PoE2DB é o estado da chave salva.** Um teste aceito da chave salva, uma página lida e salvar,
    trocar ou remover a chave limpam a falha anterior. Chave só digitada que o teste recusa não vira "última falha".
- **Fica de fora (não decidido aqui):** o resumo que a própria ferramenta escreve em português (contagem do
  `list_notes`, linha de build do `import_build`), o `summary` do `confirm_request`, o `reason`/`egress` de
  `providers()` e a mensagem em inglês dos erros da própria ferramenta (a tela mostra `código: mensagem`). O caminho
  recomendado é o mesmo: a ferramenta devolve um código e os valores, e a tela escreve a frase.
- **Complemento (2026-12-15, branch `indice-empacotado`; merge depende do usuário):** três textos passaram para esse
  desenho. `add_note`, `update_note` e `remove_note` devolvem `summary_id` e `summary_values`, que chegam à tela como
  `info.text_id` e `info.values` (frases `cp.sum.*`). As ferramentas de craft devolvem `source_id` (`lodestar_craft`,
  `lodestar_craft_materials`, `lodestar_craft_rules`; frases `cp.src.*`), só enquanto o dado vem do `poe2db.tw`. O
  erro de modelo recusado do Claude Code sai com `details.reason: MODEL_UNAVAILABLE`, uma vez só (o CLI manda o mesmo
  texto como mensagem e como resultado) e sem a instrução de terminal `--model`.
- **Não verificado:** como um modelo real passa a apresentar as duas datas (só a descrição e o resultado foram
  mudados; nenhuma chamada a modelo nem ao Firecrawl nesta tarefa). Se o Firecrawl devolve `cacheState: "miss"` sem
  `cachedAt` numa leitura que não veio do cache dele (inferido da forma das respostas usadas nos testes).
- **Verificado:** `test:copilot-core`, `-host`, `-agent`, `-knowledge`, `-ui`, `check:ipc`, `check:i18n` e `npm run
  build`; a tela aberta com o backend simulado nos dois idiomas. Nenhuma chave real foi lida ou usada. A contagem de
  ferramentas não mudou (56; 54 em oferta por padrão).

## D22: A chave do cache do índice de conhecimento não usa data de arquivo de dentro do `app.asar` (implementada na branch, 2026-12-15; merge depende do usuário)
- **Contexto (observado):** no portátil 0.9.2, com a pasta do PoB2 válida, o `debug.log` trazia `conhecimento: índice
  fora do turno falhou` a cada consulta de estado da tela do Copiloto (38 vezes em cerca de dois minutos e meio, numa
  reprodução com perfil descartável), cada uma depois de montar o índice numa thread (1 a 3 s) e regravar
  `copilot\knowledge\index.json`; nunca `índice do cache`, nem ao reabrir o app.
- **Causa (observada num experimento com o Electron 45.5.0 e um `.asar` de teste):** para arquivo dentro de um
  `.asar`, o `fs.statSync` do Electron devolve como data o instante em que a camada asar iniciou naquele processo ou
  thread. O valor difere entre o processo principal e a worker thread e muda a cada abertura. A chave do cache
  (`knowledge.cjs`, `statKey`) usava tamanho e data dos guias (`content/guides`) e das tabelas de nomes em português,
  que no empacotado ficam no `app.asar`. Em dev e na CLI esses arquivos estão no disco e o defeito não aparece.
- **Decisão:**
  - Para arquivo cujo caminho passa por um `.asar`, a chave usa só o tamanho; a versão do app já faz parte da chave.
    Fora de um `.asar` (dev) continua tamanho e data. Os arquivos do PoB2 do jogador não mudam de regra.
  - A falha do aquecimento fica lembrada para a mesma chave: `warm()` responde `{ status: 'failed', repeated: true }`
    sem subir outra thread, até os arquivos mudarem. O host espera os mesmos 60 s de um aquecimento bem-sucedido
    antes de perguntar de novo. O índice continua sendo montado no turno quando uma ferramenta precisa.
- **Limite aceito:** dois pacotes da mesma versão com guias de mesmo tamanho e conteúdo diferente dividiriam o cache
  (só acontece em builds locais de teste; uma versão publicada tem um conteúdo só).

## D23: Uma pasta do PoB2 para o Copiloto e o Upgrader (complemento da D13; implementada na branch, 2026-12-15; merge depende do usuário)
- **Problema (observado no código):** são duas configurações. O Upgrader lê só `config.pob.pobPath`, do `config.json`
  do app (`renderer/src/web/background/pob.service.ts`). O Copiloto tem a dele (`pobPath` em `copilot/config.json`) e,
  quando ela está vazia, usa a do app (`main/src/copilot/app-host.cjs`). O contrário não acontecia: quem configurava o
  PoB2 só na tela do Copiloto ficava com o Upgrader sem pasta. O Upgrader procura sozinho um PoB2 instalado ao abrir
  Minhas builds (`pob-builds.component.ts`, `discover(true)`), então a falta aparecia com PoB2 portátil ou em pasta
  fora do padrão.
- **Decisão do usuário:** ao salvar as configurações do Copiloto, se a pasta do app está **vazia** e a pasta salva é
  um PoB2 válido, a mesma pasta é gravada também em `config.pob.pobPath`.
  - Pasta já escolhida no Upgrader nunca é trocada, nem por outra pasta válida.
  - Pasta que não passa na validação não vai para o app. O Copiloto continua guardando o que o jogador digitou, como
    antes (o motor dele já recusa pasta inválida).
  - A tela do Copiloto mostra uma linha a mais depois do salvamento ("O Upgrader não tinha pasta do PoB2 e passou a
    usar esta também."), em pt-BR e em inglês (`cp.pobShared`). Quando nada foi gravado no app, a linha não aparece.
- **Como ficou:**
  - `main/src/copilot/copilot-ipc.cjs`, no `copilot:save` com o host real: confere a pasta com o `validatePobPath` de
    `main/src/pob/pob-discovery.cjs`, o mesmo conferidor do botão Validar e do Upgrader, e chama `setAppConfig`, que o
    `main.cjs` injeta. A resposta do `save` ganha `pobShared: true` só quando gravou; a tela escreve a frase (D21).
  - `main/src/main.cjs`: `setAppConfig` grava o `config.json` e avisa todas as janelas (`config:changed`). É a mesma
    função que o adaptador do Upgrader da D13 já usava. O backend do Copiloto segue sem `require('electron')`.
  - A validação é refeita no processo principal a cada salvamento; clicar em Validar antes não é obrigatório.
  - O campo da tela vem preenchido com a pasta em uso (a do Copiloto ou a que o motor achou). Por isso, quem já tinha
    a pasta só no Copiloto passa a tê-la no Upgrader no próximo salvamento de qualquer configuração do Copiloto.
- **Sem reiniciar [INFERIDO do código, não exercitado no app]:** a janela troca a configuração inteira ao receber
  `config:changed` (`config.service.ts`) e o Upgrader lê `pobPath` dela a cada uso, então a pasta nova vale na hora.
  A versão do PoB2 no Upgrader aparece depois da validação que as telas dele já fazem ao abrir.
- **Limites conhecidos:**
  - Com o backend simulado (`LODESTAR_COPILOT_MOCK=1`) nada é gravado no app.
  - Apagar a pasta no Copiloto não apaga a do app, e trocar a pasta no Copiloto depois não muda a do app.
  - Vale o mesmo limite da D13 para gravações simultâneas da janela e do processo principal.
- **Testes:** `npm run test:copilot-ui` (app vazio grava uma vez e preserva o resto da configuração; app com pasta
  não é tocado; pasta inválida ou vazia não grava; configuração sem a seção `pob`).

## D24: Ligas pelo endpoint documentado do poe.ninja e resposta do Copiloto sobre meta (implementada na branch, 2026-12-18; merge depende do usuário)
- **Origem:** o jogador pediu ao Copiloto "a melhor league starter" e ouviu que ele não tinha como saber. Correto pelo
  prompt (números e fatos só de ferramenta; memória só declarada), mas a resposta não dizia onde olhar.
- **Observado (https://poe.ninja/docs/api, lido em 2026-12-18):**
  - A API de builds/perfis e "every other non-economy endpoint (character, Path of Building, authentication), are
    internal. They are undocumented, unsupported, and not available for third-party use". Motivos dados: carga no
    servidor e privacidade de quem esconde personagens. Clientes que abusam são bloqueados.
  - A superfície pública é só economia: `/poe2/api/economy/leagues`, `exchange/current/overview` e
    `stash/current/item/overview`. A lista de ligas é um array de `{id, name}`; "the first entry is the current
    temporary challenge league".
  - "Data dumps" do rodapé existe só para o PoE1 (`/poe1/data`); `/poe2/data` responde 404.
  - Conclusão: não há fonte permitida que diga quais builds são jogadas ou fortes na liga. A ladder oficial da GGG
    (top 1000, sem itens nem árvore) exige scope `service:*` com backend próprio (`pesquisa/apis-oficiais-poe2.md`).
- **Decisão do usuário:**
  1. Ligas pelo endpoint documentado. Antes o app lia `/poe2/api/data/index-state`, que não está na lista documentada,
     em três lugares; os três mudaram:
     - `main/src/copilot/market/providers/ninja.cjs` (`list_leagues` e a liga padrão do mercado do Copiloto): o campo
       `indexed` virou `current` (primeira entrada da lista). `hardcore` passa a vir do prefixo do nome (`HC `,
       `Hardcore`) [INFERIDO da forma dos nomes atuais; o endpoint não marca hardcore]. Cache antigo, sem `current`,
       continua sugerindo a liga temporária (primeira softcore que não é Standard, Hardcore nem Early Access).
     - `main/src/trade/trade.cjs` (`leagues()`, herdado do Guia): a liga sugerida é a primeira da lista do poe.ninja
       quando ela existe no trade e não é HC nem Standard; sem o poe.ninja, o palpite de antes. Ponto a conferir na
       próxima sincronização com o Guia (D20).
     - `dataParser/import-icons.mjs` (`npm run icons`).
  2. Prompt do Copiloto, seção "Meta, tier lists and \"the best build\"": não citar meta nem tier list de memória;
     dizer em uma frase que nenhuma ferramenta ranqueia builds e que o poe.ninja fecha a API de builds para apps;
     mandar o jogador olhar, no próprio navegador, https://poe.ninja/poe2/builds e os sites de guia; oferecer importar
     a build que ele trouxer (`import_build`), comparar com a dele (`compare_builds`) e planejar (`create_progression_plan`).
- **Continua pendente, para o usuário decidir:**
  - A documentação pede que apps de desktop passem por um backend próprio ("should proxy these requests through their
    own backend rather than calling the endpoints directly from end-user machines"). O app ainda chama o poe.ninja da
    máquina do jogador (com cache em disco, User-Agent próprio e só sob pedido), como antes da D24.
  - O import de personagem do poe.ninja (D14) usa endpoint interno. A seção nova do prompt manda o jogador ao
    poe.ninja e aceita o link que ele trouxer, o que pode aumentar esse uso; preferir o código do PoB que a página
    oferece evitaria o endpoint de personagem.
    - **Complemento (decisão do usuário, 2026-12-18):** o prompt passou a pedir o código do PoB em vez do link da
      página. Se o jogador manda um link de personagem do poe.ninja mesmo assim, o Copiloto pede o código daquela
      página em vez de importar o link. É instrução ao modelo, não trava: o `import_build` continua aceitando o link
      (D14), e a aba Minha build também. Tirar o poe.ninja do `import_build` ou de Minha build segue pendente.
    - **Complemento 2 (decisão do usuário, 2026-12-18): poe.ninja fora do `import_build`.** O motor
      (`main/src/copilot/engine/engine.cjs`, `fetchBuildText`) recusa links do poe.ninja, de personagem e de PoB
      (`/poe2/pob/...`), antes de qualquer pedido, no app, na CLI e no MCP: `IMPORT_FAILED` com
      `details.reason: 'ninja-link'` (`details.kind` `ninja` ou `paste-ninja`) e uma mensagem que manda pedir o código
      do PoB. O importador do app (`site-importer.cjs`) tirou o poe.ninja da lista dele, como segunda barreira. Fora do
      app, o motor baixava o link de PoB do poe.ninja direto; isso também acabou. A tela Studio mostra `cp.NINJA_LINK`
      (pt-BR e en); no chat, a falha aparece como as outras das ferramentas, e o modelo explica. A aba Minha build
      (herdada do Guia) continua importando e atualizando personagem do poe.ninja: segue pendente. Builds já
      importadas por link do poe.ninja continuam em Minhas builds; só o mesmo link de novo é recusado.
      Testes: `test:copilot-upgrader` (os testes genéricos do importador passaram a usar o Mobalytics; recusa dos
      quatro formatos de link sem nenhum pedido, no app e sem o importador), `test:copilot-ui` (frase do Studio),
      `test:copilot-engine` e a parte com o PoB2 real do `test:copilot-upgrader`.
- **Testes:** `npm run test:copilot-market` (lista documentada, primeira entrada como atual, HC pelo nome, cache antigo
  sem `current`; só caminhos `/poe2/api/economy/`), `test:copilot-agent` (seção nova do prompt),
  `test:copilot-market-live` (ao vivo, 2026-12-18: liga Conquerors of Wraeclast, 3 pedidos). `trade.cjs` não tem teste
  automático; foi exercitado com o Electron simulado (poe.ninja ok, primeira liga fora do trade, poe.ninja fora do ar).
- **Nota da integração na branch `gucarvalho19/lodestar-ui` (2026-12-19):** nela, `main/src/trade/trade.cjs`,
  `dataParser/import-icons.mjs`, `test:copilot-upgrader` e a tela Studio do Angular não existem mais (D27, D32), então
  essas mudanças da D24 não foram trazidas. A frase pedindo o código do PoB vive em `ui/src/features/build/text.ts`
  (`build.err.NINJA_LINK`, a partir de `details.reason: 'ninja-link'`); a recusa dos quatro formatos de link e a lista
  do importador do app passaram a ser testadas em `test:copilot-engine`.

## D25: Novo rumo, Build Lab: laboratório de builds por conversa, com o PoB2 como única fonte de números (aceita, 2026-12-17; MVP feito na branch, merge na `main` depende do usuário)
- **O quê:** o produto passa a ser um aplicativo separado do jogo para planejar, modificar, comparar e otimizar builds por
  conversa. O agente propõe hipóteses e escolhe o que testar; o Path of Building 2 calcula. Substitui o rumo da D11
  (copiloto dentro de um app de apoio ao jogo). Documento de visão do usuário (2026-12-17, fora do repositório):
  "PoE2 Build Lab, visão e arquitetura". O que existe e como testar: `copiloto/build-lab.md`.
- **Por quê (do documento de visão):** quem gera build só por conversa inventa números; quem só calcula não investiga.
  O diferencial é o ciclo hipótese, experimento, evidência, com a build versionada.
- **Escopo do MVP (seção 18 do documento):** importar uma build, editar e comparar alterações reais, manter revisões e
  branches e executar uma pequena campanha de experimentação por chat.
- **Decisões de arquitetura tomadas na implementação:**
  1. **Continua desktop (Electron), não web.** O documento descreve um app web com Next.js, PostgreSQL e workers. O MVP
     reaproveita o que já rodava e estava testado: o PoB2 headless (`main/src/pob/`), o motor e as ferramentas
     (`main/src/copilot/`), o agente com três provedores e a interface Angular. O PoB2 fica na máquina do jogador e o app
     funciona sem login e sem servidor (D4). Migrar para web é decisão futura; o backend é Node puro, sem `electron`.
  2. **Armazenamento em arquivos JSON e XML** (`store/build-store.cjs`, `lab/lab.cjs`), não PostgreSQL: um usuário, uma
     máquina. Cada revisão é um arquivo que nunca é reescrito, com SHA-256.
  3. **Mudanças estruturadas, nunca XML escrito pelo modelo** (`apply_build_changes`; lista em `build-lab.md` §2). Quem
     grava a build é o próprio PoB2 (`build:SaveDB`), e a revisão salva é carregada de novo para conferir os números.
  4. **Branches e merge:** `main` é a build do jogador; ideias vivem em branches. Merge nunca soma deltas: reaplica as
     mudanças gravadas e recalcula a build inteira, ou adota a branch como está (`build-lab.md` §3).
  5. **Experimentos:** candidatos isolados sobre a mesma base, situação por candidato (`simulated`, `invalid`,
     `unsupported`, `failed`, `skipped`), limites, fronteira de Pareto em dano e vida efetiva, finalistas, e o melhor
     candidato exótico viável preservado (`build-lab.md` §4). O resultado diz que é o melhor entre os testados.
  6. **Telas a partir do resultado das ferramentas:** o resultado leva `view` só com ids, o agente o copia para
     `tool_result.info`, e a tela lê os dados de novo pela ferramenta (`build-lab.md` §5). Vale a regra da D21: o backend
     manda campos, a tela escreve o texto.
  7. **Confirmação:** gravar na `main` ou na branch atual e fazer merge pedem confirmação no chat; gravar em outra
     branch e guardar um candidato não pedem, porque nada do jogador muda. Os botões da tela são ação do próprio jogador.
  8. **Jev fica fora.** Existe só a interface de provedor de decisão (`lab/decision.cjs`, hoje `heuristic-local`). O
     documento de visão condiciona a integração a um benchmark contra heurísticas; ele não foi feito. (Revisto na D28:
     o Jev entrou como opção desligada por padrão.)
- **Fora do MVP:** sandbox de mecânicas, comparação com builds públicas, busca evolutiva própria, banco vetorial, OAuth
  da GGG, qualquer automação do jogo (`build-lab.md` §6).
- **Conferido (observado, 2026-12-17):** `test:copilot-lab-engine` passa 12 de 12 no PoB2 0.26.0. No app em modo dev,
  com o provedor `claude-code`, um pedido de "4 ideias diferentes para ganhar dano sem perder defesa" fez o agente
  pesquisar, rodar um experimento de 4 candidatos e responder separando simulado, hipótese e não verificado; guardar um
  candidato em branch e abrir a comparação pela tela funcionaram.
- **Limite conhecido:** o PoB2 é uma calculadora. Um candidato com DPS maior pode depender de recurso que a build não
  sustenta (no teste, um suporte que exige Glory); o agente avisa quando encontra isso no texto da gema, mas nada no app
  prova que a build joga bem.

## D26: Sincronização com o Guia v0.9.4 (feita na branch, 2026-12-17; merge na `main` depende do usuário)
- **Observado:** `upstream/main` na v0.9.4, 28 commits depois do último ponto trazido (v0.9.2, D20). Trouxe, entre
  outros: aba Castelos, atos 5 e 6 da campanha, regex de mapas refeito, dados de craft da 1.0, endurecimento de segurança
  (só as telas do app falam com o app, configuração conferida antes de salvar, PoB só de pasta achada, escolhida ou
  confirmada, `npm test` no CI) e correções de code review.
- **Como foi feito:** `git fetch --no-tags upstream && git merge upstream/main` (commit `0847185`), antes da redução da
  D27, para que o que ficou (segurança, PoB, importadores, updater) já viesse na versão nova.
- **Versão:** `package.json` fica `lodestar` **0.9.4** (mesma regra da D10 e da D20).
- **Conflitos (10 arquivos):** `package.json` e `package-lock.json` (nome e scripts dos dois lados; lock do Lodestar com a
  versão nova), `main/src/main.cjs` (`security.stripTestEnv` do upstream mais a remoção de `LODESTAR_COPILOT_MOCK` no
  empacotado), `renderer/src/web/shell/shell.component.{html,scss,ts}` (versão do upstream com o nome Lodestar),
  `scripts/publish-release.ps1` e `scripts/test-tablet-trade.mjs` (upstream com os nomes e o User-Agent do Lodestar),
  `dataParser/import-poe2db-regex.mjs` (as importações dos dois lados) e `docs/PRIVACIDADE.md`.
- **Workflows:** o upstream mexeu em `.github/workflows/`; os arquivos vieram no merge e nada foi ligado ou desligado no
  GitHub por esta tarefa.
- **Próximas sincronizações:** depois da D27 quase tudo o que o Guia muda são arquivos que o Lodestar apagou, então o
  merge vai acusar conflito de "modificado lá, apagado aqui" em massa. Vale trazer só o que toca `main/src/pob/`,
  `main/src/follow/`, `main/src/app/` (segurança, updater) e os testes deles, por `git checkout upstream/main -- <caminho>`
  ou cherry-pick, e conferir contra as regras da GGG como na D20.

## D27: O app fica reduzido ao Build Lab; sai o que era apoio dentro do jogo (feita na branch, 2026-12-17; merge na `main` depende do usuário)
- **O quê (pedido do usuário, 2026-12-17: "remova tudo que não for mais necessário"):** o repositório foi de 3846 para
  cerca de 330 arquivos rastreados.
- **Saiu:**
  - Processo principal: overlays e janelas de jogo, atalhos globais, clipboard, foco do jogo, `win32`, leitura do log do
    jogo, trade e login do site de trade, economia, loot filter, castelos, anoints, OBS, bandeja, selo do canal e o modo
    de gravação (D9).
  - Copiloto: voz (sidecar Python), chance e custo de craft (D19), builds do Upgrader (D13) e a pasta compartilhada da
    D23, a bolsa da GGG (D12), a janela de item.
  - Renderer: todas as telas antigas e o parser de item; o i18n foi de 3252 para cerca de 450 chaves por idioma.
  - Dados e scripts: `dataParser` e `content` quase inteiros, 60 testes e utilitários dos recursos removidos, a
    dependência `rrweb`. `npm run build` é só o `ng build` e `npm run dev` não gera mais `content`.
- **Ficou, e por quê:** `main/src/pob/` (o motor; `pob-host-process.cjs` carrega avaliador, import, trader, trust e
  veredito, e os testes deles passam); `main/src/follow/` (leitores de link que o `site-importer.cjs` usa, D14);
  `gem-catalog.json` e `item-catalog.json` (lidos pelo importador; os geradores saíram, então são dados estáticos);
  segurança, updater, splash e exportação de arquivo em `main/src/app/`; notas do jogador (D15), conhecimento e wiki
  (D17), PoE2DB opcional (D18), mercado pelo poe.ninja, aviso de versão do PoB2 (D16).
- **Efeito sobre decisões anteriores:** D9, D12, D13, D19 e D23 deixam de ter código (ficam como histórico). D2, D3 e D6
  ficam mais simples: o app não lê tela, clipboard, log nem memória do jogo, não manda input e não faz login no site de
  trade. O aviso "This product isn't affiliated with or endorsed by Grinding Gear Games in any way." está em Ajuda e sobre.
- **Dados do jogador:** nada em `%APPDATA%\lodestar` foi apagado. As builds que estavam no Upgrader não aparecem na
  lista do Build Lab (ele usa o cadastro próprio, `copilot/builds/`); basta importar de novo o código ou o link.
- **Recuperar algo:** tudo o que saiu está no histórico do Git antes desta branch (`main` em `c6438d2`) e no Guia do
  Exilado.
- **Pendente, decisão do usuário:**
  - `.github/workflows/**` e `cloudflare/` não foram tocados; o CI herdado roda `npm test`, que agora cobre só o que
    ficou.
  - `docs/POLITICAS_GGG.md`, `docs/SEGURANCA.md` e `docs/PRIVACIDADE.md` ainda descrevem o Guia inteiro e precisam ser
    reescritos para o Build Lab antes de uma release.
  - Os guias em `content/guides` ainda citam o filtro e o regex do app antigo.
  - Wiki, Discord e página de apoio do Guia (D7) continuam como estavam onde ainda aparecem.

## D28: Jev como provedor de decisão opcional do Build Lab (feita na branch, 2026-12-17; merge na `main` depende do usuário)

- **Contexto:** a D25 (item 8) deixou o Jev fora até um benchmark contra a heurística. O usuário pediu a integração
  agora, com a chave dele, pelo console da TypeSafe ou pelo Vercel AI Gateway.
- **Decisão:**
  1. **Opcional e desligado por padrão**, no mesmo molde do PoE2DB (D18): só com a chave do próprio jogador, guardada
     com `safeStorage`; nenhuma chave no código. Sem chave ou desligado, nenhum pedido sai e o laboratório funciona
     igual.
  2. **Julgamento, não medida.** O Jev só vê candidatos que o PoB2 já simulou e responde três perguntas
     (`goal_fit`, `upkeep_risk`, `mechanism_explains`). O resultado fica em `candidate.judgment` com
     `evidence: 'judgment'` e multiplica a nota heurística por um fator de 0,3 a 1. Nenhum número de build vem dele;
     viabilidade, limites e Pareto continuam só do PoB2. A regra "os números vêm do motor" não muda.
  3. **Duas origens de chave:** TypeSafe direto (`api.typesafe.ai`, `jev-1.16.0`) e Vercel AI Gateway
     (`ai-gateway.vercel.sh/typesafe`, `typesafe-ai/jev`); o mesmo corpo de pedido nas duas.
  4. **Perguntas e pesos em um lugar só:** `QUESTIONS` e `WEIGHTS` em `main/src/copilot/lab/jev.cjs`.
  5. **Falha não derruba experimento:** vale a ordem heurística e o erro fica registrado em `decision.error`.
- **Privacidade (o que sai da máquina, só com o Jev ligado):** objetivo e limites do experimento, hipótese e lista de
  mudanças do candidato e os números que o PoB2 mediu. Não sai arquivo de build, conta, personagem nem notas
  (`stateFor` em `jev.cjs`; `docs/copiloto/build-lab.md` §4.1). O destino é o serviço que o jogador escolheu.
- **Fontes:** https://docs.typesafe.ai/introduction, https://docs.typesafe.ai/api/system-one,
  https://vercel.com/docs/ai-gateway/sdks-and-apis/typesafe (lidas em 2026-12-17).
- **Observado:** `test:copilot-jev` 6 de 6 (rede simulada); `test:copilot-lab-engine` 13 de 13 no PoB2 0.26.0, com o
  caso do Jev simulado; `-core`, `-host`, `-ui`, `-agent`, `check:ipc`, `check:i18n` e o build do Angular passam.
- **Observado com chamada real (2026-12-17, rota TypeSafe):** chave aceita, 4 de 4 candidatos julgados; o candidato
  dependente de Glória recebeu `upkeep_risk` 0,99. Ele continuou em primeiro: domina os outros na fronteira de Pareto,
  e o julgamento só reordena dentro dela. Tirar um finalista por risco alto seria decisão nova.
- **Decidido pelo dono (2026-12-17):** fica como aviso. Um candidato com risco de manutenção alto continua entre os
  finalistas, com o julgamento à vista na coluna do Jev; o Jev não tira ninguém da lista.
- **Desconhecido / pendente:** a rota da Vercel não foi chamada de verdade. O benchmark Jev contra heurística continua por fazer; os pesos são
  um ponto de partida, não um resultado medido. `docs/PRIVACIDADE.md` (a reescrever, D27) precisa citar o Jev.

## D29: RePoE como catálogo de dados do jogo, baixado para o cache do jogador (feita na branch, 2026-12-17; merge na `main` depende do usuário)

- **Contexto:** o documento de visão do Build Lab lista o RePoE (https://repoe-fork.github.io/poe2/) como prioridade 1
  de catálogo de dados e pede a versão detectada e guardada automaticamente. O MVP tinha saído sem ele: o conhecimento
  vinha só dos arquivos do PoB2, da wiki e do PoE2DB opcional. O usuário apontou a falta.
- **Decisão:**
  1. **Catálogo, não calculadora.** O RePoE responde "o que existe" (texto de palavra-chave, mods com tags e níveis,
     o que cada base pode rolar, runas, buffs, gemas). Número de build continua só do PoB2 (D25).
  2. **Nada no repositório nem no instalador.** A licença do RePoE diz que os dados gerados são da GGG. O app baixa
     cada tabela para `<pasta de dados>/copilot/repoe` quando uma ferramenta pede, uma vez por versão do export.
  3. **Versão detectada, nunca presumida:** lida da página do export, conferida a cada 12 h, carimbada em toda
     resposta e mostrada ao lado da do PoB2 em `get_game_version_info`.
  4. **Ligado por padrão**, com chave nas Configurações, como a wiki (D17): não há chave, custo nem dado do jogador
     no pedido, só o GET de arquivos fixos com o User-Agent do app.
  5. **Tabelas usadas:** `keywords`, `mods`, `mods_by_base`, `base_items`, `augments`, `buffs`, `skill_gems`. Ficam
     fora `skills` (19 MB; o PoB2 cobre) e `uniques` (só nome e arte).
- **Observado (2026-12-17):** export na versão 1.0.0.5.2; 7 tabelas somam cerca de 20 MB; no app, `get_base_item_mods`
  para "Sapphire Ring" e `get_game_data_entry` para a palavra-chave "Glory" responderam com dados reais.
  `test:copilot-repoe` passa 7 de 7 com tabelas inventadas. Os pesos de mod no export são só 0 ou 1 (já visto na D19).
- **Inferido:** a versão do export (1.0.0.5.2) e a do PoB2 instalado (0.26.0) usam numerações diferentes; não há como
  comparar uma com a outra automaticamente, por isso o agente só mostra as duas.
- **Pendente:** traduções de stats por idioma (`stat_translations/`) e a árvore de passivas do export não foram ligadas;
  nenhum turno do agente usando as ferramentas novas foi avaliado ainda.

## D30: Esforço de raciocínio escolhido no chat (feita na branch, 2026-12-17; merge na `main` depende do usuário)

- **Contexto:** o backend já aceitava `effort` nos provedores `claude-code` e `anthropic`, mas nenhuma tela o expunha.
- **Decisão:** seletor "Raciocínio" ao lado do Enviar, salvo por provedor, valendo da próxima mensagem. "Padrão" não
  manda nada. `openai-compatible` ganha `reasoning_effort` (low, medium, high). O seletor some quando o provedor ou o
  modelo não tem a opção (`build-lab.md` §4.3).
- **Observado:** no app com `claude-code`, a troca pelo seletor grava e volta no estado.
- **Não conferido:** efeito na qualidade da resposta, e `reasoning_effort` contra um servidor compatível de verdade.

## D31: Interface nova em React, numa pasta própria (`ui/`) (fase 1 feita na branch `gucarvalho19/lodestar-ui`, 2026-12-17; merge e remoção do Angular dependem do usuário)

- **Contexto:** a interface herdada do Guia (Angular 22, `renderer/`) tem a cara do fork (escuro marrom e dourado,
  serifa). O dono quer uma direção visual e de UX própria e pediu, se possível, as bibliotecas do ecossistema React
  (shadcn/ui, Radix ou Base UI, Sonner, Vaul, cmdk, NumberFlow e efeitos de Magic UI/Aceternity/React Bits).
- **Decisão (do coordenador, a pedido do dono):** interface nova em React 19 + Vite + TypeScript estrito + Tailwind
  v4 + shadcn/ui (Radix) em `ui/`, com `package.json` próprio. O backend não muda: a ponte `window.exilado`
  (`main/src/preload.cjs`, tipos em `ipc/`) é a mesma. Rotas em hash com os mesmos caminhos que o processo main abre
  (`#/copilot`, `#/configuracoes?s=copilot`, `#/ajuda`). O `renderer/` fica intacto até o dono aprovar a troca.
- **Direção de design:** "instrumento de laboratório": grafite e papel, um acento ciano, cor só com significado, três
  zonas (trilho, canvas, agente redimensionável), paleta Ctrl+K, claro e escuro desenhados. Contrato em `ui/DESIGN.md`.
- **Fase 1 (esta):** casca, ponte tipada e simulada (`ui/src/lib/bridge*.ts`), i18n pt-BR/en reaproveitando as chaves
  do Angular, uma pasta por área (`ui/src/features/{agent,build,lab,settings}`, cada uma com rotas e textos próprios)
  e a Visão geral do Build Lab como tela de prova (`list_builds`, `get_build_summary`, `calc_stats`).
- **Observado (2026-12-17):** `npm run ui:build` e `npm run ui:lint` passam; no navegador (ponte simulada) e no
  Electron com o backend real (`npm run ui:electron`, PoB2 0.26.0, duas builds de `scripts/fixtures`), a Visão geral
  lista as builds e mostra os números do PoB2. Nada em `main/` mudou.
- **Depois (mesma data):** as áreas além da Visão geral foram feitas na mesma branch (agente, laboratório, build e
  configurações), o dono aprovou a direção e a troca do empacotamento com a remoção do Angular: ver D32.

## D32: A interface em React passa a ser a única; o Angular sai (feita na branch `gucarvalho19/lodestar-ui`, 2026-12-17; merge na `main` depende do usuário)

- **Contexto:** com as áreas da D31 prontas, o dono aprovou a direção de design, a troca do empacotamento para a
  interface nova e a remoção do `renderer/`. No mesmo pedido, perguntou onde gerenciar uma build já importada: não
  havia onde.
- **Decisão:**
  1. **Pacote:** `RENDERER_DIR` é `ui/dist` (`main/src/app/constants.cjs`); o `electron-builder` leva `ui/dist/**`
     e `content/data/*.json`. `npm run build` constrói `ui/`; `npm run dev` sobe o Vite (4310) e o Electron.
  2. **Sai do repositório:** `renderer/`, `angular.json`, `tsconfig.app.json`, as dependências do Angular, RxJS e
     as fontes do visual antigo (Cinzel, EB Garamond, Source Sans 3). Continuam no histórico do Git.
  3. **Dados que o backend lia da pasta do Angular** (`names-pt.json`, `gem-names-pt.json`, `gem-catalog.json`,
     `item-catalog.json`) passam para `content/data/`, mesmo caminho no repositório e no pacote.
  4. **Janela:** fundo e botões da janela nas cores da interface nova; tela de abertura refeita (marca e nome, fonte
     do sistema, nenhum arquivo de fora).
  5. **Verificações:** `check:i18n` confere os dicionários de `ui/src`; `test:copilot-ui` continua testando a ponte
     IPC com o host real e passou a conferir os módulos puros de `ui/src` (markdown, resumo de ferramenta, textos do
     motor) no lugar dos do Angular.
  6. **Gerenciar builds:** ferramentas `rename_build` e `delete_build` e o menu Gerenciar em cada build da Visão
     geral. Excluir apaga a build, as revisões, as branches e os experimentos dela; as notas ficam até o jogador
     limpar. No chat, `delete_build` pede confirmação (`writeTools`, padrão `delete_*`); pela tela, o diálogo
     confirma.
- **Observado (2026-12-17):** `npm test` 27/27 com PoB2 0.26.0, `check:ipc`, `check:i18n`, `ui:lint` e o build
  passam. O pacote de `npm run dist:dir` (`release/win-unpacked`, 349 MB) abre em
  `file:///…/app.asar/ui/dist/index.html#/copilot`, sem nada do Angular dentro; nele uma build importada foi
  calculada pelo PoB2 e a busca por "Orbe Exaltado" achou o nome em português (prova de que `content/data` está no
  pacote). No app de desenvolvimento, renomear e excluir uma build pela tela funcionaram com o backend real.
- **Não conferido:** o instalador NSIS instalado de fato (só o pacote aberto foi executado) e a cor dos botões da
  janela no tema claro, que usa um cinza único para os dois temas.
- **Pendente:** a interface nova não tem escala da interface, aceleração por hardware nem o aviso de atualização que
  o rodapé do Angular mostrava (o updater do processo main continua igual); progresso da importação; traduzir o que
  `docs/copiloto/integracao-ui.md` ainda descreve com caminhos do `renderer/` (histórico).

## D33: O acompanhamento da campanha volta, com HUD sobre o jogo (feita na branch `gucarvalho19/act-tracker`, 2026-12-17; merge na `main` depende do usuário)

- **Contexto:** a D27 tirou a campanha junto com os overlays. O dono sentiu falta só do act tracker e escolheu o
  essencial: HUD sobre o jogo com o passo atual, avanço sozinho pela zona lida do `Client.txt`, cronômetro por ato e a
  aba Campanha na janela, com o HUD visível só com o PoE2 em primeiro plano, arrastável e com botão para esconder.
  Ficam de fora o gráfico de desempenho e os recordes por ato, os mapas de layout das zonas, os outros overlays, price
  check, trade, craft, filtro, regex, castelos, Upgrader, voz e o modo de gravação.
- **Decisão:**
  1. **Processo main** (`main/src/campaign/`, CommonJS, portado do Guia do Exilado, MIT, removido em `f66481b`):
     leitura incremental do `Client.txt` (achado nas pastas de instalação conhecidas ou escolhido pelo jogador),
     detecção da janela do PoE2 na frente pelo `user32` (`koffi`), janela do HUD e o IPC. O app sem o jogo e sem o log
     continua funcionando: a aba diz "Client.txt não encontrado" ou "leitura desligada" e o HUD não aparece.
  2. **Privacidade:** o leitor devolve só área e nível da área, nível do personagem, morte e login; o nome do
     personagem vira uma chave opaca (HMAC-SHA256 com sal aleatório guardado em `campaign.json`). Linha nenhuma do
     log atravessa a ponte, é gravada, entra no `debug.log` (só estados) ou chega ao agente e às ferramentas do
     copiloto (`main/src/copilot/` não foi tocado).
  3. **Estado na janela principal:** o motor da rota e o cronômetro são TypeScript puro em `ui/src/features/campaign/`
     (`model.ts`, `route.ts`, `timer.ts`, `tracker.ts`, sem React nem alias, testados direto no Node). O tracker roda
     no shell (`<CampaignRuntime />`), salva o progresso pelo main em `<userData>/campaign.json` e manda ao HUD um
     snapshot pronto (`ipc/campaign.ts` `HudSnapshot`); os botões do HUD voltam como comandos.
  4. **Rotas:** a aba fica em `#/campanha` (ícone "Atos" no trilho, grupo de baixo, junto de Ajustes e Ajuda), fora de
     `#/copilot/...`, porque não é parte do laboratório. O HUD é `#/hud` do mesmo `ui/dist`, desenhado sem o shell
     (`ui/src/main.tsx`), sempre escuro e na linguagem do `ui/DESIGN.md`.
  5. **Janela do HUD** (`hud-window.cjs`): 380×152, transparente, sem moldura, `focusable: false`, sempre por cima
     (`screen-saver`), fora da barra de tarefas, criada quando há leitura ligada, HUD ligado e o jogo na frente.
     Arrastada pelo corpo (`-webkit-app-region: drag`, botões `no-drag`); o evento `moved` salva a posição, que é
     presa à área visível da tela. Esconder pelo botão grava `hud.enabled = false`; o interruptor da aba traz de volta.
  6. **Segurança:** o HUD só pode usar `campaign:hud-ready` e `campaign:hud-command` (`HUD_WINDOW_CHANNELS` em
     `main/src/app/security.cjs`); mudar configurações, escolher o log e salvar progresso são só da janela principal.
  7. **Modo de teste:** `LODESTAR_FAKE_GAME` (`focused`, `running`, `closed` ou o caminho de um arquivo com uma dessas
     palavras, relido a cada sondagem) simula a janela do jogo; está em `TEST_ENV` e é apagada no app empacotado.
  8. **Dados** em `content/campaign/` (rota, tradução da rota, áreas, bônus, missões), levados pelo `build.files`.
     Voltaram só os dois importadores de missões do poe2db (`dataParser/import-poe2db-quests.mjs` e
     `apply-quest-rewards.mjs`), apontando para a pasta nova. Nomes do jogo ficam em inglês (DESIGN.md §9).
  9. **Atalho global:** não foi feito. Precisaria escolher uma tecla que não brigue com o jogo, registrar e
     desregistrar com o foco e mostrar o atalho na tela; o botão no HUD e o interruptor na aba cobrem o pedido.
- **Observado (2026-12-17):** `npm test` 30/30 (com os novos `test:campaign-log`, `-route` e `-timer`), `check:ipc`,
  `check:i18n`, `ui:lint`, `test:security` 18/18 e `npm run build` passam. No app de desenvolvimento (Vite em 4316,
  Electron com `GDE_USER_DATA` próprio, `LODESTAR_FAKE_GAME` e CDP), com um `Client.txt` inventado: entrar em
  `G1_1` ao vivo começou o cronômetro; entrar em `G1_town` levou a rota do passo 1 ao 2 na aba e no HUD; uma linha de
  chat imitando "Generating level 99 area" foi ignorada. `running` escondeu o HUD com o cronômetro contando; `closed`
  pausou com "jogo fechado"; `focused` trouxe o HUD de volta. O botão de esconder gravou `hud.enabled = false` e o
  interruptor da aba trouxe o HUD de volta. Um caminho inexistente deu "Client.txt não encontrado" na aba e no HUD.
  Mover a janela do HUD (pelo processo main, `setPosition` + `moved`) gravou a posição; "Recolocar no lugar padrão"
  voltou ao centro de baixo e apagou a posição. Do HUD, `campaign:set-settings`, `campaign:status` e `copilot:status`
  foram recusados. Depois disso, `debug.log` e `campaign.json` não tinham nome de personagem nem linha do log.
  Telas em pt-BR e en, tema claro e escuro.
- **Não conferido:** o HUD sobre o jogo de verdade (o PoE2 não foi aberto; a detecção `win32` real só foi exercitada
  com o jogo fechado) e o arrasto com o mouse de verdade (a posição foi testada movendo a janela pelo processo main);
  a busca automática achou um `Client.txt` real nesta máquina e o leu na primeira abertura (só eventos em memória,
  nada gravado), mas o avanço com o jogo rodando não foi visto; tela cheia exclusiva do jogo (o HUD fica por cima em
  janela e tela cheia sem borda; em exclusiva, não se sabe); vários monitores; o pacote (`npm run dist`) com a janela
  nova.
- **Pendente:** nomes de áreas e missões em português, se o dono quiser (hoje ficam em inglês, como o jogo escreve); atos 5 e 6 com rota
  mais curta que os outros (5 passos no ato 6) e revisão da rota pela comunidade; decidir se a leitura do log deve
  pausar o cronômetro quando estiver desligada (hoje ele segue o jogo aberto); `docs/PRIVACIDADE.md` e
  `docs/POLITICAS_GGG.md` ainda descrevem o Guia inteiro e devem citar a leitura do `Client.txt` (D27).

## D34: Base de conhecimento sempre atualizada: notas de patch e frescor dos dados (feita na branch `gucarvalho19/kb-viva`, 2026-12-20; merge na `main` depende do usuário)

- **Contexto:** o agente respondia sobre o jogo sem saber em que dia estava cada fonte. O PoB2 do jogador pode ficar
  dias atrás de um patch (D16 avisa só de PoB2 mais novo que o conferido), a wiki era consultada página a página
  (D17) e ninguém dizia ao jogador "saiu um patch depois do seu PoB2, este número pode estar velho". O dono pediu que
  a base se mantenha em dia sozinha e que o agente saiba disso sem perguntar.
- **Decisão:**
  1. **Notas de patch** (`main/src/copilot/knowledge/patches.cjs`). Fonte principal: a poe2wiki.net, que tem uma
     página por versão do jogo ("Version 1.0.0c") e a página "Version history" com as datas. Os pedidos passam pelo
     serviço da wiki (`wiki.request`): a mesma fila, a mesma pausa, o mesmo teto e os mesmos bloqueios da D17. Fonte
     secundária, só para anúncios: o feed público de notícias da Steam (`ISteamNews/GetNewsForApp/v2`, appid 2694490,
     `feeds=steam_community_announcements`, sem chave). Dele ficam título, data e link; o link só é aceito quando
     aponta para a Steam ou para o site do jogo.
  2. **O fórum oficial da GGG não é lido.** É a fonte mais autoritativa, mas não há termos publicados para leitura
     automática (`docs/copiloto/dados.md` fonte 7, `docs/pesquisa/apis-oficiais-poe2.md`). **Decidido pelo dono
     (2026-12-20):** a leitura do fórum entra como **opção desligada por padrão**, ligada só pelo jogador. Fica para
     outra frente. **Mudou no mesmo dia: ver a D37** (o fórum novo é lido pelo Firecrawl com a chave do jogador, e a
     chave vem ligada).
  3. **Onde ficam os textos:** só no cache do jogador, `<pasta de dados>/copilot/patches/` (`index.json`,
     `notes/v<versão>.json`, `announcements.json`). O texto da wiki é CC BY-NC-SA 3.0 e o da Steam é de quem publicou:
     nada disso entra no repositório nem no instalador, e os testes usam páginas inventadas. Toda resposta leva fonte,
     URL, data de lançamento, data da revisão da página e licença. O texto é tratado como dado: limpo, dividido em
     seções, cortado e devolvido, nunca interpretado.
  4. **Só o novo é baixado.** A lista de versões é um pedido; as notas das 4 versões mais novas são baixadas à frente
     e ficam guardadas; uma nota mais antiga só é baixada quando alguém pede (no máximo 8 por chamada de ferramenta).
     Uma nota já guardada só é baixada de novo quando a página mudou de revisão.
  5. **PoB2 publicado** (`knowledge/pob-release.cjs`): lido do começo de dois arquivos fixos do repositório do PoB2,
     `manifest.xml` (versão) e `changelog.txt` (data e o que mudou), em `raw.githubusercontent.com`, com pedido de
     faixa (`Range`). A API REST do GitHub sem login não é usada (60 pedidos por hora por IP, compartilhados com
     qualquer outro programa da máquina). **O app não baixa nem atualiza o PoB2:** só diz que há versão nova e mostra o
     trecho do changelog.
  6. **Frescor** (`knowledge/freshness.cjs`): junta jogo, PoB2 e RePoE num estado só, com o que há neste computador, o
     mais novo conhecido, quando foi conferido e a situação (em dia, há versão nova, não conferido com o motivo). E
     diz **quais patches do jogo saíram depois da data do PoB2 local**; um patch do mesmo dia vem marcado à parte,
     porque não dá para saber se o PoB2 já o inclui.
  7. **Quando confere:** ao abrir o app, se a última conferência tem mais de 1 hora, e depois a cada 6 horas (um
     relógio de 30 minutos decide se já é hora), só com o Build Lab ligado e a chave "Manter a base atualizada" ligada
     (ligada por padrão, como `wiki` e `repoe`). Desligada, nenhum pedido é feito em segundo plano. "Verificar agora" confere na
     hora, respeitando o intervalo mínimo de 5 minutos de cada fonte. Falha de rede não quebra nada: a fonte fica "não
     conferido" com o motivo e o cache continua valendo, com a idade.
  8. **A chave `wiki` governa tudo que vai à poe2wiki.net.** Com ela desligada, as três ferramentas de patch saem da
     oferta e a lista de patches não é pedida; o que já está no cache continua aparecendo na tela.
  9. **Quem liga as conferências é o app, não o host.** `registerCopilot({ backgroundChecks: true })` só é passado pelo
     `main/src/main.cjs`. Um host criado num script ou num teste não pede nada sozinho.
  10. **O agente fica sabendo sem perguntar:** cada mensagem leva no `<app_context>` o campo `knowledge_freshness`
      (patch mais novo e data, versão do PoB2 local, patches depois dele). O prompt de sistema continua fixo e ganhou
      uma regra: antes de afirmar como algo funciona hoje, procurar nos patches posteriores ao PoB2; se um deles cita
      a skill ou o item de uma simulação, dar o número do motor e avisar que pode estar desatualizado, por qual patch,
      sem corrigir o número de cabeça.
  11. **Ferramentas** (grupo `knowledge`): `list_game_patches`, `get_patch_notes`, `search_patch_notes`; e o campo
      `freshness` dentro de `get_game_version_info`.
  12. **Tela:** bloco "Base de conhecimento" em Configurações → Fontes de dados, e um aviso que dá para dispensar
      quando aparece patch ou PoB2 novo. A situação não usa verde nem vermelho, que no app querem dizer melhor e pior
      segundo o motor (`ui/DESIGN.md`): "há versão nova" é âmbar e "não conferido" é cinza.
- **O que sai da máquina:** pedidos a endereços fixos (a listagem de páginas "Version" e ids de revisão na wiki, o
  feed da Steam, os dois arquivos do repositório do PoB2 e a página de índice do RePoE), com o User-Agent do app. Na
  busca por termo nada é pedido além das notas: o termo é procurado nos textos já baixados. Nada da build, da conversa
  ou do jogador.
- **Observado (2026-12-20):** `npm run test:copilot-patches` 16/16 (rede simulada, páginas inventadas). Com rede real
  (`npm run test:copilot-patches-live`, 6 pedidos): 68 patches na wiki, o mais novo 1.0.0c de 2026-12-16, os 50 mais
  novos com data, nota do 1.0.0c com 5 seções; 10 anúncios na Steam, o mais novo de 2026-12-17; PoB2 publicado 0.27.0
  de 2026-12-20. No app de desenvolvimento (`GDE_USER_DATA` próprio, PoB2 da máquina, CDP): ligar o Build Lab
  disparou a primeira conferência pelo `net.fetch` do Electron, inclusive os pedidos com `Range`; o bloco mostrou jogo
  1.0.0c "em dia", PoB2 local 0.26.0 contra 0.27.0 "há versão nova", RePoE 1.0.0.5.3, e os patches 1.0.0c (depois do
  PoB2) e 1.0.0b (mesmo dia); o aviso apareceu na Visão geral e sumiu ao dispensar; "Verificar agora" e as três
  ferramentas responderam.
- **Inferido:** a data de um patch na wiki é a que a página "Version history" ou a própria página da versão escreve;
  quando nenhuma das duas traz data, o patch entra como "data desconhecida" e não é contado nem como anterior nem
  como posterior ao PoB2.
- **Não conferido:** o app empacotado (`npm run dist`) com as conferências ligadas; o comportamento quando a wiki
  recusa por `maxlag` no meio da primeira conferência (coberto só com rede simulada); uma conversa de verdade com um
  modelo usando `search_patch_notes` numa build (o teste do agente confere que a linha chega ao modelo, não a
  qualidade da resposta).
- **Pendente (decisões do dono):** oferecer ou não um botão para baixar o PoB2 novo
  (hoje o app só avisa); `docs/PRIVACIDADE.md` ganhou uma linha sobre estas conferências, mas o resto do arquivo
  continua descrevendo o Guia inteiro (D27).

## D35: Cenários de theorycrafting por conversa: modificadores hipotéticos, matriz de cenários, build do zero e progressão por marcos (feita na branch `gucarvalho19/cenarios`, 2026-12-20; merge na `main` depende do usuário)

- **Contexto:** o dono quer conversar em linguagem natural e montar cenários simulados: "quero testar esta build com uma
  interação diferente", "e se eu tivesse tal efeito", "como fica contra tal chefe", "como ela está no nível 40 e no 70",
  "quero testar uma ideia do zero". O laboratório só mudava passivas, gemas, itens, configuração e nível de uma build
  importada, sob uma configuração de simulação por vez. A regra da D25 continua: nenhum número vem do modelo, e o que o
  PoB2 não modela é "não verificado", não "não funciona".
- **Decisão:**
  1. **Modificadores hipotéticos** pela caixa "Custom Modifiers" do PoB2. Mudança estruturada nova,
     `custom_modifiers` (`lines`, `mode` `add`/`replace`/`clear`), aceita em `apply_build_changes`, nos candidatos de
     `run_experiment` e nas variantes da matriz. Cada linha volta `recognized` ou `unsupported` com o motivo
     (`NOT_RECOGNIZED`, `PARTLY_RECOGNIZED` com o trecho não lido, `NOT_MODELLED`, `NO_EFFECT`, `PARSER_ERROR`),
     segundo o `modLib.parseMod` do próprio PoB2. Linha não lida ou lida pela metade **não entra na build simulada**:
     nunca é contada em silêncio.
  2. **Hipotético nunca vai para a `main`.** O resultado traz `hypothetical.active` e a tela mostra "cenário
     hipotético". Sem `save` nada é gravado. Com `save`, só em outra branch, e a revisão fica marcada
     (`extra.hypothetical.lines`; `list_build_branches` e `diff_build_revisions` devolvem a marca). Gravar, restaurar
     ou fazer merge de uma revisão assim na `main` é recusado (`CONFLICT`, `details.reason: 'hypothetical-on-main'`),
     porque a `main` é a build que o jogador tem.
  3. **Cenário** = nome + inimigo + condições + chaves cruas da Configuração do PoB2 + modificadores hipotéticos
     (opcionais). Presets de inimigo: `map`, `map_boss`, `pinnacle`, `uber`, `build_config` e `campaign` (com `level`);
     25 presets de condição (inimigo com Choque, eletrocutado, congelado, armadura quebrada, cargas, vida baixa…), cada
     um uma chave real da Configuração. O jogador e o agente salvam cenários com `save_scenario`
     (`<dados>/scenarios.json`, até 60); a gravação confere as chaves contra a lista do PoB2 e recusa a que não existe
     (`details.reason: 'unknown-config-key'`). Um cenário nunca muda a build: é como ela é medida.
  4. **Matriz de cenários** (`run_scenario_matrix`): a build e até 5 variantes (listas de mudanças ou candidatos de um
     experimento) medidas em até 8 cenários de uma vez. Cada célula é um cálculo do PoB2; a variante é aplicada de novo
     em cada cenário. `vs_base` compara com a base no mesmo cenário e `vs_reference` com a mesma linha no primeiro
     cenário. A matriz fica em `<dados>/scenario-runs/` (as 40 mais novas) e leva `view = { type: 'scenario_matrix',
     build, matrix }`. `apply_build_changes` e `run_experiment` aceitam `scenario` para medir tudo sob um cenário.
  5. **Opções da Configuração** (`get_simulation_options`): chave, rótulo, tipo, valores possíveis, padrão e valor
     atual, por padrão só as que o PoB2 mostra para a build (o `shown()` de cada controle), com busca e filtro por seção.
     É por ela que o agente traduz "o inimigo está com Choque" numa chave real em vez de adivinhar.
  6. **Build do zero** (`create_build`, `list_build_classes`): o próprio PoB2 cria a build vazia (classe, ascendência,
     nível) e grava o XML, que entra no registro como uma importação (`r1`, origem `created`). Para montar: mudanças
     novas `add_skill_group`, `remove_skill_group` e `set_ascendancy`, `allocate_passive` com `attribute` (o atributo
     dos nós de atributo do caminho) e gemas no nível que o personagem pode usar por padrão. Na tela, "Nova build" ao
     lado de "Importar build".
  7. **Progressão por marcos** (`simulate_progression`): a build medida em níveis anteriores (padrão 20, 40, 60, 80 e o
     nível dela). Em cada marco o motor mantém as passivas que os pontos daquele nível pagam, baixa as gemas para o
     nível que o personagem usa (e desliga as que ainda não usa), desliga as recompensas de missão de áreas ainda não
     alcançadas, põe o inimigo daquele ponto e calcula. O que a ferramenta **supõe** volta em `hypotheses`: a ordem das
     passivas (heurística, a menos que o jogador dê `passive_order`), os pontos de ascendência por nível (regra prática
     22/38/60/75, que não é dado do PoB2) e o equipamento. Sem itens informados o marco é medido **sem equipamento** e
     diz isso; quando falta arma e o dano dá 0, a linha avisa que o dano não foi medido (`NO_WEAPON`).
  8. **Agente:** seção nova no prompt (`agent/system-prompt.md`): traduzir o pedido em cenário (mudanças +
     configuração + modificadores hipotéticos), medir, dizer o que o PoB2 leu e o que ficou "não verificado", nunca
     tratar um modificador hipotético como algo que o jogador tem, e preferir o item, a passiva ou a gema de verdade
     quando a interação vem de uma fonte real.
- **Observado (2026-12-20, PoB2 0.26.0 em `F:\IA\Trabalhos\pob2-portable\v0.25.0`):**
  - A caixa Custom Modifiers é `configTab.configSets[...].customModsList`; `ConfigTab:BuildModList` só aplica a linha
    quando `modLib.parseMod` devolve modificadores e nenhum resto (`Classes/ConfigTab.lua`). "50% more Damage" levou a
    fixture de 974.001 para 1.461.533 de DPS; "Banana for everyone" voltou `NOT_RECOGNIZED`; "10% increased Attack
    Speed while riding a unicorn" voltou `PARTLY_RECOGNIZED`.
  - `Modules/ConfigOptions.lua` tem 577 opções que não são texto; 103 aparecem para a fixture `ranger-deadeye`.
  - As 25 chaves de condição e as dos presets de inimigo existem nesse PoB2 (o teste confere contra a lista dele).
  - Pontos de passiva por nível: `nível - 1` mais os pontos de missão dos atos concluídos, pela tabela `build.acts`
    (`Data/QuestRewards.lua`) e pela regra de `EstimatePlayerProgress` (`Modules/Build.lua`), reimplementada sem
    copiar código (`NOTICE.md`).
  - `test:copilot-scenarios-engine` 12/12; `test:copilot-lab-engine` 13/13; `-engine` 11/11; `-plan-engine` 16/16;
    `-core` 37; `-agent` 55; `-host` 14; `-plan` 21; `-ui`, `test:security` 18/18, `check:ipc`, `check:i18n`,
    `ui:lint` e `npm run build` passam.
  - Conversa real (`copilot:chat`, `claude-code`, `sonnet`, fixture `ranger-deadeye`): para "e se eu tivesse 30% mais
    dano contra inimigos com Choque e +1 projétil, contra um chefe pináculo?" o agente chamou `run_scenario_matrix` com
    uma variante `custom_modifiers`, apresentou o resultado como cenário hipotético, com fonte, e disse que o projétil
    extra não mudou o DPS do PoB2; para a matriz (mapa, chefe de mapa, pináculo, pináculo eletrocutado, campanha 40)
    e "como estaria no 40 e no 70" chamou `run_scenario_matrix` e `simulate_progression`, e escreveu "não medido" no
    dano dos marcos sem arma.
- **Inferido:** uma linha `recognized` pode não mudar o número que o jogador olha (o "+1 projétil" foi lido e o DPS de
  alvo único não mudou): "lida pelo PoB2" quer dizer que entrou na lista de modificadores, não que o efeito aparece em
  toda medida. A regra 22/38/60/75 para os pontos de ascendência é uma aproximação de quando as provações costumam ser
  feitas.
- **Desconhecido / não coberto:**
  - **Chefe específico pelo nome:** o PoB2 tem categorias de inimigo (comum, chefe, pináculo, uber), não a ficha de
    cada chefe. Vida, resistências e dano de um chefe específico só entram se alguém informar `enemy_level` e
    `enemy_resists` (o PoE2DB, quando ligado, tem esses números).
  - **Campanha:** o preset mede contra um monstro comum do nível do personagem, com a penalidade de resistência do ato;
    chefes de ato não são modelados.
  - **Equipamento por marco:** vem do jogador ou do agente; a ferramenta não inventa itens. A ordem real das passivas
    também só existe se o jogador disser.
  - **Tela:** a progressão por marcos e a edição de cenários salvos ainda são só pela conversa; a matriz tem tela.
  - Joias, passivas de conjunto de armas e nós de joia não foram exercitados na build do zero.
- **Correções depois da integração (2026-12-20, PR #26):**
  - **Observado:** com o suporte Living Lightning o PoB2 0.26.0 devolve o Full DPS sem número (não numérico, que
    chega como `null` no JSON). `resolvePrimaryMetric` (`main/src/pob/pob-verdict.cjs`) escolhia o Full DPS só por a
    chave existir, e `num()` em `engine/metrics.cjs` e `optimize/common.cjs` lia `null` como 0: a revisão salva
    mostrava "FullDPS 0" enquanto a mesma revisão, medida ao aplicar a mudança ou num marco, mostrava o TotalDPS
    (nesse caminho o `null` se perde ao passar pelo Lua). Agora o Full DPS só é o dano principal quando o PoB2 deu um
    número, e maior que zero se a habilidade principal causa dano; `null` fica `null`; a resposta avisa
    `FULL_DPS_NOT_A_NUMBER`. Builds com Full DPS numérico não mudam.
  - O resumo da matriz contava só as células `simulated`; as `unsupported` também são calculadas pelo PoB2. Agora
    `counts` separa medidas, não verificadas e não medidas, e o texto do resumo diz as três.
  - O nome padrão de uma build nova deixou de ter palavra em inglês no backend (`Stormweaver 60`, com
    `from_scratch.default_name`); a tela escreve o nome padrão nos dois idiomas.
  - **Inferido:** o Full DPS sem número é um defeito do PoB2 nessa combinação (as entradas "Living Bolt" da soma não
    têm DPS), não uma escolha do jogador.
- **Full DPS de build do zero (decidido pelo dono em 2026-12-20, branch `gucarvalho19/full-dps`):**
  - **Contexto (observado na `main` em `10bcb83`):** todo grupo criado por `add_skill_group` entrava no Full DPS. Numa
    Stormweaver 60 com Spark (principal), Archmage e Arc, o Full DPS era 151,31 = Spark 58,86 + Arc 92,45, com a
    Archmage (sem dano) listada na soma; o mesmo no PoB2 0.26.0 e no 0.27.0. O dano principal parecia ser de uma skill e
    era a soma de duas.
  - **Falas do dono:** "quanto ao FULL DPS deve ser ativado apenas nas skills que realmente dão dano na build ou naquela
    que é a principal" e, ao esclarecer, "so a principal conta por padrao".
  - **Regra:**
    - Em grupo criado pelo Lodestar, só o grupo da skill principal (`mainSocketGroup`) entra no Full DPS. Nenhum outro
      entra sozinho, mesmo causando dano.
    - Outro grupo só entra a pedido: `include_in_full_dps: true` no `add_skill_group` ou a mudança `set_full_dps`
      (`true`, `false`; `null` devolve o grupo à regra). O agente só pede quando o jogador diz que usa as duas skills
      juntas, e diz na resposta que o dano é a soma (`main/src/copilot/agent/system-prompt.md`).
    - Pedido numa skill que não causa dano segundo o PoB2 entra, mas volta com o aviso `FULL_DPS_NO_DAMAGE`
      (`NO_DAMAGE_SKILL` ou `NO_DAMAGE_MEASURED`) em vez de contar em silêncio.
    - `set_main_skill` leva a marca automática para o grupo novo e a tira do antigo; as marcas pedidas ficam.
    - Build importada não muda: os grupos ficam como o jogador marcou no Path of Building. Só um grupo que o Lodestar
      cria nela segue a regra.
  - **Como "causa dano" é decidido:** o PoB2 mede o grupo como skill principal (`get_skill_report` do `bridge.lua`,
    que devolve a principal ao lugar). O grupo causa dano se TotalDPS, CombinedDPS, TotalDot, TotalDotDPS, IgniteDPS,
    PoisonDPS, BleedDPS ou DecayDPS for maior que zero, do personagem ou do lacaio, os mesmos campos que o PoB2 soma no
    Full DPS (`Modules/Calcs.lua`, `mergeFullDPSPass`). Zero numa skill que o PoB2 marca como de acerto, dano ao longo
    do tempo ou lacaio é `NO_DAMAGE_MEASURED` (por exemplo, ataque sem arma); nas outras, `NO_DAMAGE_SKILL`. Só os
    grupos pedidos são medidos.
  - **Onde fica:** o PoB2 só grava `includeInFullDPS` no XML. O que o Lodestar criou ou pediu viaja na revisão
    (`extra.full_dps.marks`: posição entre os grupos do jogador, criado pelo Lodestar, pedido, primeira gema para
    conferir). Revisões de antes desta regra não têm marcas e ficam como estavam.
  - **Transparência (D21: código e campos, a tela escreve):** `calc_stats`, `apply_build_changes`, `list_skills` e
    `get_build_summary` dizem por grupo se entra e por quê (`full_dps.reason`: `main`, `not_main`, `explicit`,
    `imported`, `item`) e o que cada skill somou (`full_dps.entries`, do PoB2). Quando o dano principal é o Full DPS
    de mais de uma skill, `primary_dps.sum_of` lista as skills; a tela escreve "Soma de N skills" sob o número e
    "no Full DPS" nos grupos que contam.
  - **Observado depois, no PoB2 0.26.0 e no 0.27.0 (mesmos números):** a mesma build dá 58,9 (só a Spark). Com a Arc
    pedida, 151,3 e `sum_of` [Arc, Spark]; com a Archmage pedida, 151,3 e o aviso `NO_DAMAGE_SKILL`; com a Arc como
    principal, 92,5. As cinco fixtures (`scripts/fixtures/copilot/builds`) dão os mesmos números antes e depois nas duas
    versões (dano principal, Full DPS, DPS combinado, skills listadas e o antes/depois de uma mudança do laboratório).
    Teste: `test:copilot-scenarios-engine`.
  - **Observado também (já existia antes desta mudança; resolvido em 2026-12-21, branch
    `gucarvalho19/numeracao-grupos`):** numa build importada, o arquivo e o PoB2 podiam numerar os grupos diferente,
    porque o PoB2 junta, cria e tira grupos ao calcular. `list_skills` e `get_build_summary` davam `index` e `main` na
    numeração do arquivo, e as mudanças do laboratório (`set_main_skill`, `set_full_dps`, `set_gem`, `remove_gem`,
    `remove_skill_group`), `simulate_gem_swap`, `optimize_supports` e `calc_stats.full_dps` usavam a do PoB2.
    - **Observado na `main` (`8ed2a13`), igual no PoB2 0.26.0 e no 0.27.0:** na Deadeye das fixtures, o arquivo tem 18
      grupos e o PoB2 calcula 15. `list_skills` marcava como principal o grupo 6 (Eternal Rage), enquanto a principal
      era a Lightning Spear; `set_main_skill` com o número 1 de `list_skills` (Spear Throw) tornava principal o
      Called Shots, e o 7 (Lightning Spear) o Herald of Thunder; 16 a 18 eram recusados. Na Witchhunter, 13 no arquivo
      e 12 no PoB2. Também na Stormweaver (16 e 13), Titan (7 e 8) e Minions (11 e 9).
    - **Como o PoB2 renumera (`Modules/CalcSetup.lua` das duas versões):** um grupo dado por item ou passiva vai para o
      grupo do jogador com a mesma skill (o do jogador recebe a fonte e os suportes do outro, e o outro sai); os
      ataques padrão da arma ganham grupo novo; grupo com fonte que não está mais na build sai. Com dois grupos do
      jogador da mesma skill, a troca leva dois cálculos: na Deadeye o grupo 1 do arquivo pega o ataque padrão "Spear
      Throw" no primeiro cálculo e, no segundo, o grupo 4 do arquivo o toma e recebe os suportes do 1.
    - **Decisão (pela evidência):** o número de um grupo é a posição dele na lista que o PoB2 calcula, em toda
      ferramenta e em toda mudança. Motivos: todas as mudanças, o Full DPS (linhas e marcas), os suportes, o plano e
      o marco já usavam essa numeração; a revisão que o laboratório grava é escrita pelo próprio PoB2 (`SaveDB`), com
      os grupos nessa ordem; os números guardados (mudanças gravadas que o merge reaplica, candidatos de experimento,
      `extra.full_dps.marks`, grupos do plano) foram todos gravados nela. Um id estável por conteúdo foi descartado:
      quebra quando a mudança altera o grupo e pediria conversão dos dados salvos.
    - **Grupo do arquivo que o PoB2 não calcula:** a ponte numera os grupos que `SkillsTab:LoadSkill` lê, na ordem do
      arquivo, antes de qualquer cálculo (`copilot_bridge.lua`, `skill_groups`; nada disso vai para a build). O grupo
      que não chega à lista calculada aparece no fim de `list_skills` e `get_build_summary` com `loaded: false`,
      `index: 'file:N'` (posição no arquivo), `file_position` e `not_loaded.reason` (`MERGED`, com `merged_into`;
      `SOURCE_GONE`; `DROPPED`): campos, não texto (D21). Mudança dirigida a ele é recusada (`GROUP_NOT_LOADED`, com o
      motivo; `GROUP_REF_LOADED` com `use` quando aquela posição do arquivo é calculada com outro número), nunca
      aplicada em outro grupo; `simulate_gem_swap` e `optimize_supports` recusam igual. O grupo dado por item, passiva
      ou ataque padrão continua com `granted_by`. A tela mostra "fora do cálculo" e o motivo.
    - **Dados salvos:** nenhuma conversão. Uma build importada, uma revisão do laboratório com principal e Full DPS
      pedido, uma build do zero com marcas e um experimento gravados pelo código da `main`, abertos pelo código novo
      (PoB2 0.26.0 e 0.27.0): a revisão do laboratório, as marcas e os resultados do experimento leem igual; promover o
      candidato põe a gema no mesmo grupo medido (Lightning Spear) e o merge `reapply` põe a principal no mesmo grupo
      (Ghost Dance). Só `list_skills` da revisão importada muda, que era o defeito.
    - **Números:** as cinco fixtures dão o mesmo dano principal, Full DPS, DPS combinado e antes/depois de uma
      mudança do laboratório antes e depois, nas duas versões. Testes: `test:copilot-scenarios-engine` (Deadeye e
      Witchhunter, grupo a grupo) e `test:copilot-core`.
  - **Três defeitos vistos no PR #30 (2026-12-21, branch `gucarvalho19/tres-defeitos`).** Reproduzidos no motor real,
    PoB2 0.26.0 (`F:\IA\Trabalhos\pob2-portable\v0.25.0`) e 0.27.0 (instalado pelo caminho gerenciado numa pasta de
    teste), com as fixtures carregadas por `fixtureBuild`. Os três se confirmaram; o terceiro só no `equip_item`.
    1. **Gravar uma lista de mudanças é tudo ou nada.**
       - **Observado na `main` (`266ed4b`), igual nas duas versões:** na Deadeye, `apply_build_changes` com `save`,
         branch nova e `[set_level 95, set_gem no grupo 6 de uma gema que não existe]` gravava `r2` com o nível 95 e só
         o aviso `CHANGE_FAILED: #2 + Gema Que Nao Existe (group 6) (GEM_NOT_FOUND)`. `engine.applyChanges` só recusava
         quando nenhuma mudança se aplicava (`r.applied` 0). A promoção que aplica de novo e o merge `reapply` também
         gravavam com parte das mudanças falhando (só avisos `CHANGE_FAILED`).
       - **Decisão:** com `save`, a lista é gravada inteira ou nada é gravado (`main/src/copilot/engine/change-rows.cjs`).
         Impede a gravação a mudança que não resolve, a que o PoB2 recusa (`failed`), a que ele pula por motivo que não
         seja "a build já está assim" (`UNKNOWN_NODE`, `UNREACHABLE`) e a de modificadores hipotéticos com linha que ele
         não leu (o bloco grava só as lidas: a revisão teria parte do pedido). Pulada porque a build já está como
         pedido (`ALREADY_ALLOCATED`, `NOT_ALLOCATED`, `SLOT_EMPTY`, `ALREADY_SELECTED`, `NO_HYPOTHETICAL_MODIFIERS`,
         `ALREADY_AUTOMATIC`, `NOT_CREATED_BY_LODESTAR`) não impede. A recusa tem `details.reason:
         'changes-not-applied'` e, pelo número da mudança na lista pedida, `failed` (`status`, `reason` e, quando o
         PoB2 diz, `missing`, `available`, `lines`), `would_apply` e `already_as_asked` (D21); a branch criada para a
         gravação é apagada (só o nome; não havia revisão nela). Mudança que não resolve sai como `INVALID_ARGS` (o
         PoB2 mede as outras só para dizer quais seriam aplicadas); a que o PoB2 não aplica, como `CONFLICT`. Sem
         `save` o "e se" continua como era, com `not_applied` e o aviso `CHANGES_NOT_IN_NUMBERS` dizendo o que não
         está nos números. A tela tem `err.changes-not-applied` (promoção e merge); o prompt, uma regra.
       - **Caminhos que gravam a partir de uma lista, conferidos:** `apply_build_changes` (corrigido); promoção de
         candidato (o caminho que aplica de novo na ponta da branch foi corrigido; o que grava o XML do candidato só
         aceita candidato `simulated`, que já é todo aplicado); merge `reapply` (corrigido; cada falha com a revisão de
         onde veio); candidatos de experimento (já viravam `invalid` ou `unsupported` e não gravam revisão);
         `apply_quest_rewards` (já era tudo ou nada: se o PoB2 não confirma a correção no arquivo, nada é gravado; a
         escolha antiga sem nó equivalente fica de fora por desenho, hipótese `UNMATCHED_LEFT_OUT` da D36);
         `create_build` (não recebe lista de mudanças); `simulate_progression` e `create_progression_plan` (não gravam
         revisão); `run_scenario_matrix` (não grava).
       - **Junto:** o número da mudança em `CHANGE_FAILED`, `CHANGE_SKIPPED` e `changes[].index` era a posição entre as
         que resolveram; agora é o número na lista pedida, o mesmo de `CHANGE_UNRESOLVED`.
    2. **Grupo `removed="true"` no arquivo.**
       - **No PoB2 (0.26.0 e 0.27.0; `LoadSkill` e `Save` idênticos):** `Classes/SkillsTab.lua` `LoadSkill` põe o
         grupo com `removed="true"` em `removedSocketGroupList[fonte\0slot\0skill]`, fora de `socketGroupList`, e
         `Save` o grava depois dos outros com `removedSource`, `removedSlot` e `removedSkillId`. `Modules/CalcSetup.lua`
         guarda ali o grupo de uma skill concedida quando a fonte sai (só se o jogador mexeu nele: suportes, rótulo,
         Full DPS…), sem a fonte e sem a gema da skill, e o devolve no fim da lista, com a gema da skill primeiro, quando
         a fonte volta. Enquanto isso o grupo não é calculado.
       - **Observado na `main`:** Deadeye sem a lança da segunda arma (`unequip_item` em `Weapon 1 Swap`, gravado): o
         arquivo de `r2` tem um grupo `removed="true"` (`removedSkillId="SpearThrowPlayer"`, com Deliberation, Elemental
         Focus, Pinpoint Critical e Perpetual Charge). `get_build_summary` contava 14 grupos no conjunto, para 13
         calculados; o diff `r1 -> r2` mostrava um grupo 14 "ganhando" os quatro suportes; `list_skills` dava
         `file:14 SOURCE_GONE` com o nome do primeiro suporte e sem `granted_by`.
       - **Correção:** `parseSkillSets` (`main/src/pob/pob-build-data.cjs`) pula `removed="true"`: vale para o resumo,
         o diff, a leitura de build para seguir (`follow/pob-follow.cjs`) e o worker simulado dos testes. A ponte mostra
         o grupo `file:N` `SOURCE_GONE` com a fonte e o slot que o arquivo diz e a skill concedida primeiro, como o
         PoB2 o devolve. Nenhum grupo que o PoB2 carrega some: com a lança de volta, o grupo volta calculado, com os
         mesmos suportes, e nada fica à parte.
    3. **`equip_item` e `apply_quest_rewards` gravavam o XML editado no Node, na ordem crua do arquivo.**
       - **`equip_item`, observado na `main`, igual nas duas versões:** com item que não dá skill (um anel, nas cinco
         fixtures) a numeração e o dano eram os do laboratório e os do `simulate_item`; só os grupos `file:N` do arquivo
         importado continuavam listados. Com uma arma que tira as skills da antiga, a partir da build importada, a
         revisão gravada não era a que a simulação mostrou: Stormweaver, cajado trocado pela besta das fixtures
         (`scripts/fixtures/copilot/items/besta-fisica.txt`): `simulate_item` e o laboratório dão 115.936,9 -> 37.350,3;
         o `equip_item` gravava 85.928,4, com Pinnacle of Power, Power Siphon e Purity of Lightning (skills do cajado)
         como grupos do jogador e a principal passando do grupo 5 para o 8. Minions: a simulação dá 233,8 e o
         `equip_item` gravava 253,6. **Inferido:**
         no arquivo cru, o grupo do jogador que o PoB2 junta à skill da arma só vira "skill da arma" no cálculo;
         editado no texto e carregado de novo com outra arma, volta como gemas que o jogador tem.
       - **Correção:** `engine.equipItem` grava pela via do laboratório (`apply_changes` com a mudança `equip`, depois
         `SaveDB`), com a mesma conferência de antes (o PoB2 carrega o arquivo pendente com o item no slot) e as marcas
         de Full DPS relidas do PoB2. Com item que não dá skill nenhum número muda; com arma que tira skill de uma build
         importada, a revisão passa a ter o número que o `simulate_item` já mostrava (37.350,3 e 233,8).
       - **`apply_quest_rewards` não muda a numeração.** Prova (0.27.0, modelo novo; na 0.26.0 nada é gravado): nas
         cinco fixtures cruas, `list_skills` da revisão corrigida é igual à de `r1`, inclusive os `file:N`, e os grupos
         calculados e o dano são iguais aos da mesma build gravada pelo PoB2. A edição continua byte a byte (D36 item 9).
    - **Números e dados salvos:** as cinco fixtures dão o mesmo dano principal, Full DPS, DPS combinado, "e se" do
      laboratório (nível 95), `simulate_item`, revisão de `equip_item` (anel) e revisão do laboratório com o código da
      `main` e o novo, nas duas versões; as revisões gravadas pelo código da `main` (import, `equip_item`, laboratório)
      abrem com os mesmos números e a mesma numeração. A única mudança de leitura é a linha `file:N` de um grupo
      `removed="true"` em `list_skills`, que era o defeito.
    - **Testes:** `test:copilot-lab-engine` (tudo ou nada em `apply_build_changes`, promoção e merge), `-scenarios-engine`
      (linha hipotética não lida), `-engine` (grupo `removed="true"`, `equip_item` contra o laboratório e o
      `simulate_item`, numeração do `apply_quest_rewards`), `-core` (o `equip_item` pede a mudança ao PoB2),
      `test:pob-data` (`parseSkillSets`). Os de cada defeito falham no código da `main` e passam no novo; o do
      `apply_quest_rewards` passa nos dois, porque é a prova de que ali não há defeito.
    - **Visto e não corrigido aqui (fora do escopo):** o diff compara os grupos pela posição, então um grupo que sai
      desloca os seguintes; o merge `reapply` aplica os números de grupo gravados sem convertê-los quando a numeração do
      destino é outra. Resolvidos no item seguinte.
  - **Dois defeitos vistos no PR #31 (2026-12-21, branch `gucarvalho19/diff-merge-grupos`).** Reproduzidos no motor
    real, PoB2 0.26.0 (`F:\IA\Trabalhos\pob2-portable\v0.25.0`) e 0.27.0 (instalado pelo caminho gerenciado numa pasta
    de teste), com a Deadeye carregada por `fixtureBuild`; a saída da `main` (`348ac46`) foi igual nas duas versões
    (conferida com `diff`). Os dois se confirmaram.
    1. **O diff casava os grupos de skill pela posição.**
       - **Observado na `main`:** a Deadeye tem 15 grupos calculados em `r1` (8 Herald of Ice, 9 Herald of Ash,
         10 Mana Remnants…). Com o grupo 8 removido numa branch, o diff `r1 -> r2` listava 8 grupos "mudados" (do 8 ao
         15, cada um ganhando as gemas do seguinte e perdendo as suas); ao contrário, a mesma cascata.
       - **Regra do mesmo grupo** (`main/src/copilot/engine/group-match.cjs`, uma função para o diff e para o merge):
         (1) identidade: grupo concedido (item, passiva, ataque padrão da arma) pela fonte, slot e skill; grupo do
         jogador pela skill (a primeira gema que não é suporte); identidades diferentes nunca são o mesmo grupo;
         (2) com mais de um grupo da mesma identidade de um lado, vence o pareamento com mais gemas em comum e menos
         gemas só de um lado (rótulo, ligado e campos iguais só desempatam); (3) empate com o mesmo número de grupos
         dos dois lados segue a ordem da lista; (4) fora isso os grupos são ambíguos e não se pareiam: o diff mostra
         saída e entrada (`ambiguous: true`) e uma mudança que aponta para um deles é recusada.
       - **Por que é confiável:** (observado no código do PoB2, igual na 0.26.0 e na 0.27.0) o próprio PoB2 identifica
         um grupo concedido por fonte, slot e skill (`Classes/SkillsTab.lua` guarda `removedSocketGroupList` pela chave
         `fonte\0slot\0skillId`; `Modules/CalcSetup.lua` acha de novo o grupo de uma skill concedida pela fonte); um grupo
         do jogador não tem identificador no arquivo (`LoadSkill` lê rótulo, fonte, slot, ligado, Full DPS e gemas, nenhum
         id), então o que o distingue é a skill e as gemas. O PoB2 não reordena a lista: grupo novo entra no fim e o que
         sai é tirado sem mexer na ordem dos outros (a ponte faz o mesmo em `add_group` e `remove_group`), por isso a
         ordem desempata com segurança; grupos empatados até ali têm as mesmas gemas, e o pareamento não muda o que o
         diff mostra nem a gema que uma mudança acha. **Dois grupos da mesma skill na Deadeye:** a Trinity do jogador
         (grupo 2, com Lightning Mastery e Uhtred's Omen) e a do amuleto (grupo 14, `Item:19:Dread Rosary, Absent
         Amulet`): identidades diferentes, nunca trocadas. O teste cobre também dois Herald of Ash do jogador (pareados
         pelas gemas) e dois grupos iguais (ambíguos).
       - **Contrato (D21):** cada linha de `gems` tem `change` (`changed`, `removed`, `added`), `group` (o número do
         PoB2 em `b`; em `a` para o removido), `group_a`, `group_b`, `label`, `skill`, `granted_by`, `added`, `removed`,
         `gems_changed` (nível, qualidade, ligada) e, quando mudam, `enabled`, `main`, `full_dps`; `renumbered` lista
         os grupos que só mudaram de número (campo, não diferença); sem a lista do PoB2 de um lado, o diff lê o arquivo
         e avisa `SKILL_GROUPS_FROM_FILE`. A tela de comparação escreve os textos (`grp.*` em
         `ui/src/features/lab/text.ts`).
       - **Com o código novo:** (a) uma linha `removed` (grupo 8, Herald of Ice) e `renumbered` 9 -> 8 … 15 -> 14;
         (b) ao contrário, uma linha `added`.
    2. **O merge `reapply` (e a promoção que aplica de novo) usava os números de grupo gravados sem conversão.**
       - **Observado na `main`:** a branch `ramo-a` trocou Acrimony por Elemental Focus no Herald of Ash (grupo 9); a
         `main` perdeu o grupo 8; o merge gravou `Remnant Potency -> Elemental Focus (group 9, Mana Remnants)`: a
         mudança caiu no Mana Remnants. Com o Herald of Ash removido no destino, o merge também gravou (6 -> 7 revisões),
         de novo no Mana Remnants.
       - **Correção:** `lab.resolveRecordedOps` leva cada mudança que aponta para um grupo (`set_gem`, `remove_gem`,
         `set_main_skill`, `set_full_dps`, `remove_skill_group`) ao mesmo grupo do destino pela regra do item 1. Segue a
         lista do destino mudança a mudança (grupo criado ou tirado por uma mudança anterior conta) e, num `reapply` de
         revisões encadeadas, a numeração de cada uma; grupo criado numa revisão e mudado na seguinte é achado pela
         mudança que o criou. Grupo que o destino não tem dá `GROUP_NOT_IN_TARGET`; mais de um sem como distinguir,
         `GROUP_AMBIGUOUS` (com `candidates`); sem a lista de grupos do PoB2, `SKILL_GROUPS_UNAVAILABLE`. Qualquer um
         deles recusa tudo (regra do PR #31: `changes-not-applied`, `failed` com `revision`, `group`, `skill`,
         `granted_by`) e nada é gravado. Os dados salvos continuam válidos: o número gravado é convertido na leitura,
         nenhuma revisão é reescrita; a revisão do merge registra as mudanças já convertidas e a resposta traz
         `converted_groups`.
       - **Com o código novo:** (d) `Acrimony -> Elemental Focus (group 8, Herald of Ash)`, `converted_groups`
         `[{index: 1, revision: 'r3', op: 'set_gem', group_recorded: 9, group: 8}]`; (e) recusado com
         `GROUP_NOT_IN_TARGET` (`group: 9`, `revision: 'r3'`, `skill: 'Herald of Ash'`), 6 -> 6 revisões.
       - **Outros lugares que guardam número de grupo e o usam em outra revisão:** marcas de Full DPS
         (`extra.full_dps.marks`): só voltam ao arquivo da mesma revisão e são conferidas pela skill, sem defeito.
         Candidatos de experimento: medidos na base do experimento, onde foram escritos, sem defeito; a promoção numa
         branch que andou tinha o defeito (corrigida, mesma função). Matriz de cenários: o candidato medido com
         `revision` ou `branch` diferente da base do experimento tinha o defeito (corrigido; numa base sem o grupo a
         célula fica `invalid`); as variantes diretas são escritas para a base da matriz, sem defeito. Grupos do plano
         de progressão: só exibição, e o plano é refeito na mesma revisão, sem defeito. Marcos de `simulate_progression`:
         calculados na hora, nada guardado, sem defeito. Merge `adopt`: leva o arquivo e as marcas da branch, sem
         defeito.
    - **Números e dados salvos:** nas cinco fixtures, o dano principal, o Full DPS, o "e se" do laboratório (nível 95),
      a revisão gravada (um suporte a menos e nível 90), o diff dela contra `r1` e um merge `reapply` sobre uma `main`
      com outra mudança deram o mesmo resultado com o código da `main` e o novo, nas duas versões. A única diferença é
      uma linha a mais no diff da Witch Minions: o Raise Shield do ataque padrão passa do nível 14 para o 20 (o diff
      antigo não tinha nível de gema; **inferido:** o PoB2 dá a esse ataque o nível do personagem, que foi para 90).
    - **Testes:** `test:copilot-lab-engine` (oito casos novos: (a) e (b), gema trocada, (c) com as duas Trinity, dois
      Herald of Ash e dois grupos iguais, (d) com o destino perdendo e ganhando um grupo antes de X, (e), `reapply` de
      duas revisões encadeadas, promoção numa branch que andou e matriz com candidato em outra base) e `-core` (a regra
      com grupos inventados). Falham no código da `main` (8 de 23 e 1 de 44) e passam no novo, nas duas versões.
    - **Visto e não corrigido aqui (fora do escopo):** o `gem_index` de `set_gem` e `remove_gem` gravados também é a
      posição da gema dentro do grupo; se o grupo do destino tiver outras gemas antes, a mudança reaplicada pode cair
      em outra gema (**inferido** do código, não reproduzido; reproduzido e resolvido no item seguinte). Uma mudança
      gravada que aponta para um grupo que o PoB2 só cria no recálculo (o de uma arma equipada pela mudança anterior da
      mesma lista) é recusada, não enviada a outro grupo.
  - **`gem_index` gravado por posição, visto no PR #32 (2026-12-21, branch `gucarvalho19/gem-index`; verificação
    pedida pelo dono).** Reproduzido no motor real, PoB2 0.26.0 (`F:\IA\Trabalhos\pob2-portable\v0.25.0`) e 0.27.0
    (instalado pelo caminho gerenciado numa pasta de teste), com a Deadeye carregada por `fixtureBuild`; a saída da
    `main` (`5591503`) foi igual nas duas versões (conferida com `diff`). Confirmou-se como defeito.
    - **Observado na `main`:** o Herald of Ash da Deadeye (grupo 9) tem, em `r1`, `Herald of Ash, Swift Affliction
      II, Magnified Area II, Fire Mastery, Acrimony`. Em todos os casos o grupo certo foi achado e a gema atingida foi
      outra, sem erro nem aviso:
      - a branch tira a gema da posição 3 (Magnified Area II) e o destino perdeu a da posição 2 (Swift Affliction II):
        o merge `reapply` gravou `- Fire Mastery (group 9, Herald of Ash)`;
      - a branch troca a gema da posição 3 por Elemental Focus, mesmo destino: `Fire Mastery -> Elemental Focus`;
      - o destino tem uma gema a mais antes (a branch saiu de uma revisão sem a Swift Affliction II e tirou a Magnified
        Area II, então na posição 2): saiu a Swift Affliction II;
      - o destino trocou o suporte da posição 3 por Elemental Focus: saiu o Elemental Focus, que a branch nunca viu;
      - promoção de candidato numa branch que andou: saiu a Fire Mastery; a matriz de cenários, com o mesmo candidato
        em outra base, mediu `- Fire Mastery`.
      Só quando a posição gravada passa do fim do grupo do destino o PoB2 recusava (`INVALID_GEM_INDEX`).
    - **Regra da mesma gema** (`matchGems` em `main/src/copilot/engine/group-match.cjs`, usada por
      `lab.resolveRecordedOps`, a função única de todos os caminhos que reaplicam): achado o mesmo grupo, a gema é
      achada pelo que ela é, com as quatro regras do grupo um nível abaixo. (1) Identidade: o nome da gema; nomes
      diferentes nunca são a mesma gema. (2) Com o mesmo nome mais de uma vez no grupo, vence o pareamento com mais
      campos iguais (suporte ou não, nível, qualidade, ligada). (3) Empate com o mesmo número de gemas daquele nome dos
      dois lados segue a ordem do grupo. (4) Fora isso a gema é ambígua, não é pareada, e a mudança é recusada.
    - **De onde vem a identidade:** a mudança gravada só tem a posição. O nome da gema que estava nela é lido da
      revisão em que a mudança foi gravada (o pai da revisão; a base do experimento, para um candidato), que nunca é
      sobrescrita. As listas de gemas da origem e do destino são seguidas mudança a mudança, como as de grupos:
      `set_gem` troca no lugar ou acrescenta no fim e `remove_gem` tira e desloca as seguintes (`lab_op` em
      `copilot_bridge.lua`), então a posição de uma mudança vale para o grupo como as anteriores da mesma lista o
      deixaram. A gema que uma mudança anterior pôs no grupo (na mesma lista, ou na revisão anterior de um `reapply`
      encadeado) é a que ela pôs, mesmo que o destino já tenha outra com o mesmo nome.
    - **Por que é confiável** (observado no código do PoB2; as linhas que mexem em `gemList` em
      `Classes/SkillsTab.lua` e `Modules/CalcSetup.lua` são idênticas na 0.26.0 e na 0.27.0, conferido com `diff`):
      - uma gema de um grupo não tem identificador próprio. `LoadSkill` lê e `Save` grava as gemas na ordem da
        lista, com `nameSpec`, `gemId` e `skillId`; o próprio PoB2 decide "o grupo já tem esta gema" por esses
        campos (`socketGroupHasGem` em `CalcSetup.lua`);
      - o PoB2 não reordena as gemas de um grupo: acrescenta no fim, troca no lugar e remove com `t_remove`, que
        desloca as seguintes; a única ordenação de gemas (`t_sort` em `Classes/GemSelectControl.lua`) é a da lista de
        escolha, não a do grupo. Por isso a posição não identifica a gema entre duas revisões, e a ordem serve para
        desempatar gemas de mesmo nome;
      - o nome é o que a lista de grupos do PoB2 já devolve e o que o `set_gem` recebe. Em `Data/Gems.lua`, 13 nomes
        aparecem em mais de uma das 1.247 gemas (0.26.0; 13 em 1.248 na 0.27.0): ataques padrão por tipo de arma
        (Mace Strike, Parry), Unleash skill e suporte, a Spark de um item único. Num mesmo grupo caem na regra 2 (o
        campo suporte separa a skill do suporte) ou na 4, nunca num palpite.
    - **Duas gemas iguais no mesmo grupo:** com as duas dos dois lados, a primeira é a primeira e a segunda é a
      segunda (regra 3). Como são iguais em todos os campos que o PoB2 devolve, a mudança cai numa gema indistinguível
      da original e o grupo fica com as mesmas gemas qualquer que seja o par. Com as duas de um lado e uma só do outro
      não há como saber qual das duas sobrou: `GEM_AMBIGUOUS`, recusado.
    - **Contrato (D21: códigos e campos; a tela escreve):** a recusa é a do PR #31 (`CONFLICT`, `details.reason:
      'changes-not-applied'`, nada gravado, nem branch). A mudança entra em `failed` com `status: 'unresolved'` e
      `reason` `GEM_NOT_IN_TARGET` (o grupo do destino não tem mais aquela gema: removida ou trocada),
      `GEM_AMBIGUOUS` (tem mais de uma que pode ser ela; com `candidates`, as posições no grupo do destino) ou
      `INVALID_GEM_INDEX` (o grupo da origem não tinha gema naquela posição), mais `revision`, `group` (o número
      gravado), `skill`, `granted_by`, `gem` (o nome da gema em que a mudança foi gravada), `gem_index` (a posição
      gravada) e `target_group` (o número do mesmo grupo no destino). Quando a posição muda, a resposta do merge e da
      promoção traz `converted_gems` (`index`, `revision`, `op`, `group` no destino, `gem`,
      `gem_index_recorded`, `gem_index`), ao lado de `converted_groups`; na matriz, a linha do candidato traz
      `converted_gems` e, sem a gema, a célula fica `invalid`. A tela não mudou: `err.changes-not-applied` já cobre
      a recusa. O prompt ganhou uma frase.
    - **Com o código novo** (igual nas duas versões): os três primeiros casos gravam `- Magnified Area II`,
      `Magnified Area II -> Elemental Focus` e `- Magnified Area II`, com `converted_gems` 3 -> 2, 3 -> 2 e
      2 -> 3; o destino que trocou o suporte é recusado com `GEM_NOT_IN_TARGET` (`gem: 'Magnified Area II'`,
      `gem_index: 3`, `group: 9`, `target_group: 9`, `skill: 'Herald of Ash'`) e fica como estava; a promoção tira
      a Magnified Area II e a matriz mede `- Magnified Area II`.
    - **Dados salvos:** nenhuma conversão e nenhuma revisão reescrita. A posição gravada é convertida na leitura, a
      partir da revisão de origem; a revisão que o merge grava registra a posição já convertida. Observado nas duas
      versões: uma pasta de dados gravada pelo código da `main` (branch com `remove_gem` na posição 3, destino sem a
      gema da posição 2, e um experimento com o mesmo candidato) foi lida pelo código novo: o merge e a promoção
      tiraram a Magnified Area II (com a `main`, a mesma pasta tira a Fire Mastery), e a mudança gravada na revisão de
      origem continuou `{ op: 'remove_gem', group: 9, gem_index: 3 }`.
    - **Expectativa que mudou num teste do PR #31:** o caso "promoção e merge que aplicam de novo também são tudo ou
      nada" aplica de novo um `remove_gem` da última gema numa branch que já a tirou. A recusa continua, com
      `would_apply` igual; o motivo passou de `failed` / `INVALID_GEM_INDEX` (do PoB2: não há gema naquela posição)
      para `unresolved` / `GEM_NOT_IN_TARGET` (a gema da mudança não está mais no grupo), decidido antes de chamar o
      PoB2. Os oito casos do PR #32 passam sem mudança de expectativa.
    - **Outros índices posicionais gravados e reusados em outra revisão:**
      - `set_gem` sem `gem_index` (acrescentar): não nomeia posição; vai para o fim do mesmo grupo. Sem defeito.
      - `add_skill_group` (`gems`): a lista inteira de um grupo novo, sem referência a posição existente. Sem defeito.
      - número de grupo (`set_gem`, `remove_gem`, `set_main_skill`, `set_full_dps`, `remove_skill_group`):
        resolvido no PR #32.
      - passivas (`allocate_passive`, `deallocate_passive`): gravadas pelo id do nó na árvore do PoB2, não por
        posição. Sem defeito.
      - itens (`equip_item`, `unequip_item`): pelo nome do slot (`Weapon 1`, `Ring 2`) e pelo texto inteiro do
        item; nenhum índice de item é gravado (o id que o PoB2 dá ao item fica só no arquivo da própria revisão). Sem
        defeito.
      - configuração (`set_config`) pela chave; modificadores hipotéticos (`custom_modifiers`) pelo texto das
        linhas e pelo modo; `set_level` e `set_ascendancy` por valor e nome. Sem defeito.
      - marcas de Full DPS (`extra.full_dps.marks`, `ordinal` entre os grupos do jogador): só voltam ao arquivo da
        mesma revisão e são conferidas pela skill (PR #32). Sem defeito.
      - plano de progressão (`gems.groups[].group`) e gemas não reconhecidas (`group`, `gem_index` em
        `unrecognized_gems`): exibição da revisão em que foram calculados, nada reaplicado. Sem defeito.
      - `optimize_supports` e `simulate_gem_swap` (`gem_index`): argumento e resposta da mesma chamada, na revisão
        pedida; nada fica gravado. Sem defeito.
      - notas do jogador e cenários salvos: não guardam grupo nem gema. Sem defeito.
    - **Números e dados salvos:** nas cinco fixtures, o dano principal, o Full DPS, os grupos listados, o "e se" do
      laboratório (nível 95), a revisão gravada (um suporte a menos e nível 90), o diff dela contra `r1` e um merge
      `reapply` sobre uma `main` com outra mudança deram o mesmo resultado, byte a byte, com o código da `main` e o
      novo, nas duas versões.
    - **Testes:** `test:copilot-lab-engine` (cinco casos novos na Deadeye: destino que perdeu e que ganhou uma gema
      antes de N, com `remove_gem` e `set_gem`; gema trocada no destino recusada sem gravar, também com outra mudança
      que se aplicaria; duas gemas iguais, com a ordem e com o ambíguo; duas revisões encadeadas em que a gema posta
      na primeira é trocada na segunda; promoção numa branch que andou e matriz em outra base) e `-core` (a regra e
      `resolveRecordedOps` com grupos inventados). No código da `main` falham 6 de 28 no `-lab-engine` (os cinco
      novos e o do PR #31 com o motivo novo) e 1 de 45 no `-core`; no novo passam, nas duas versões.
    - **Desconhecido / não coberto:** a origem é lida com o PoB2 de agora; uma revisão gravada com uma versão do PoB2
      que montava aquele grupo de outro jeito pode ter outra gema naquela posição hoje (vale também para o número do
      grupo, desde o PR #32). Se a ordem das gemas iguais dentro de um grupo muda algum número do PoB2 não foi medido.
    - **Visto e não corrigido aqui (fora do escopo):** a lista de mudanças de uma revisão no grafo de versões
      (`change_list` de `list_build_branches`) descreve um `remove_gem` gravado como `- gem N` e uma troca como
      `+ gema`, sem o nome da gema que saiu: a mudança gravada não guarda esse nome (só a resposta da gravação o tem).
      Resolvido no item seguinte.
  - **Nome da gema na lista de mudanças do grafo de versões, visto no PR #33 (2026-12-21, branch
    `gucarvalho19/change-list-gema`; pedido do dono).** Reproduzido no motor real, PoB2 0.26.0
    (`F:\IA\Trabalhos\pob2-portable\v0.25.0`) e 0.27.0 (instalado pelo caminho gerenciado numa pasta de teste), com a
    Deadeye carregada por `fixtureBuild`; a saída da `main` (`a3aff73`) foi igual nas duas versões.
    - **Observado na `main`:** o Herald of Ash da Deadeye é o grupo 9 (`Herald of Ash, Swift Affliction II, Magnified
      Area II, Fire Mastery, Acrimony`). A `change_list` de cada revisão gravada dizia:
      - `remove_gem` na posição 3: `- gem 3 (group 9)`;
      - `set_gem` na posição 3 com Elemental Focus: `+ Elemental Focus (group 9)`, como se fosse uma gema acrescentada;
      - numa revisão de laboratório, tirar a posição 2 e trocar a nova posição 2: `- gem 2 (group 9)`,
        `+ Deliberation (group 9)`;
      - grupo novo e troca nele: `+ skill group: Spark + Elemental Focus`, `+ Deliberation (group 16)`;
      - grupo tirado antes e gema do grupo seguinte: `- skill group 8`, `- gem 3 (group 8)`.
      A resposta da gravação tinha o nome (`- Magnified Area II (group 9, Herald of Ash)`); a mudança gravada só tem a
      posição.
    - **Com o código novo, lendo a mesma pasta gravada pela `main`** (nada reescrito): `- Magnified Area II (group 9,
      Herald of Ash)`; `Magnified Area II -> Elemental Focus (group 9, Herald of Ash)`; `- Swift Affliction II (group 9,
      Herald of Ash)` e `Elemental Focus -> Deliberation (group 9, Herald of Ash)`; `+ skill group 16: Spark + Elemental
      Focus` e `Elemental Focus -> Deliberation (group 16, Spark)`; `- skill group 8 (Herald of Ice + Magnified Area II +
      Embitter + Armour Explosion + Uruk's Smelting + Elemental Armament II)` e `- Magnified Area II (group 8, Herald of
      Ash)`. Igual nas duas versões.
    - **De onde vem o nome:** da revisão em que a mudança foi gravada (o pai), que nunca é sobrescrita; é a mesma
      revisão de que `resolveRecordedOps` lê a identidade da gema (item anterior). As listas de grupos e gemas do pai
      são seguidas mudança a mudança pela mesma função (`followSource`, tirada de `resolveRecordedOps`, que passou a
      usá-la), então a posição de uma mudança vale para o grupo como as anteriores da mesma lista o deixaram. O grupo e a
      skill da linha são os do pai: o número gravado e a skill do grupo antes da mudança.
    - **Como o pai é lido (o custo):** a lista é lida toda vez que o grafo abre. Uma revisão gravada pelo laboratório
      (tem mudanças gravadas) é escrita pelo próprio PoB2 logo depois do recálculo (`apply_changes` em
      `copilot_bridge.lua`: recalcula e `SaveDB`), então o arquivo dela tem os grupos e as gemas na ordem em que o PoB2
      calcula: é lido sem o PoB2 (`engine.xmlFacts`, 1 a 2 ms) e guardado em memória pela revisão e pelo `sha256`. Uma
      gema que o arquivo só nomeia pelo id da skill (nome vazio) manda aquele pai ao PoB2. As outras revisões
      (importação, restauração, `apply_quest_rewards`, `adopt`) podem ter os grupos em outra ordem no arquivo (a Deadeye
      importada tem 18 grupos no arquivo e 15 no PoB2) e vão ao PoB2 (`engine.snapshot`, a mesma imagem que
      `resolveRecordedOps` lê, que fica no cache do motor). É uma leitura por pai diferente, não por revisão, e só para
      listas que apontam para um grupo.
    - **Arquivo × PoB2, conferido:** nas cinco fixtures e nas duas versões, 20 revisões gravadas pelo laboratório
      (`equip_item`, `unequip_item`, `set_main_skill` com `add_skill_group`, `remove_skill_group` com `equip_item`)
      tinham no arquivo e no PoB2 o mesmo número de grupos, na mesma ordem, com as mesmas gemas. Só o nome difere em
      dois casos: (a) uma gema que o arquivo nomeia pelo id (On Kill Monster Explosion da Witchhunter, Thorns da
      Stormweaver): nome vazio no arquivo, então o pai vai ao PoB2; (b) a Spectre da Minions: o arquivo guarda
      `Spectre: Vaal Guard` (o `nameSpec`, o mesmo nome que a resposta da gravação dá à gema tirada ou trocada) e o PoB2
      lista `Summon Spectre` (o nome da gema nos dados do PoB2). É a mesma gema; a linha usa o nome do arquivo quando o
      pai é do laboratório e o do PoB2 quando não é (**observado**). Um caso novo do `-lab-engine` compara arquivo e PoB2
      nos pais da suíte.
    - **Tempo** (`list_build_branches`, build com 34 revisões, 33 com mudanças, pasta gravada pela `main`; três
      chamadas seguidas): `main`, 1 a 3 ms. Novo: a primeira chamada com o PoB2 ainda parado, 4,8 s (0.26.0) e 4,1 s
      (0.27.0), que são a subida do PoB2 para calcular `r1`, o pai importado de três branches; com o PoB2 já de pé,
      696 ms e 715 ms (o cálculo de `r1`); as seguintes, 4 a 5 ms. As revisões cujo pai é do laboratório saem do
      arquivo. Medido antes de escolher: cada revisão de laboratório pelo PoB2 custaria 0,5 a 0,9 s.
    - **Quando o nome não é lido:** a linha fica com a posição (`- gem 6 (group 1)`; numa troca, `gem 3 -> Deliberation
      (group 2)`, nunca `+ Deliberation`) e a revisão traz `gem_names_unread` (`index` da linha, `op`, `group`,
      `gem_index`, `reason`): `INVALID_GEM_INDEX` (o grupo do pai não tem gema naquela posição), `INVALID_GROUP` (o pai
      não tem aquele grupo) ou `SKILL_GROUPS_UNAVAILABLE` (o PoB2 não leu os grupos do pai). A tela escreve o motivo ao
      lado da linha, quando a revisão está aberta (`gemUnread.*`). Nunca um nome inventado.
    - **D21:** a `change_list` já era texto pronto (em inglês, de `describeOp`) para todas as mudanças da lista
      (passivas, itens, configuração, gemas). Ficou texto, para não misturar as duas formas na mesma lista; o que é novo
      e não cabe no texto, o motivo de não ter lido o nome, vai em campo com código e a tela escreve. Trocar a lista
      inteira por códigos e campos é outra decisão.
    - **Formato gravado:** não muda, e o nome não passa a ser gravado nas mudanças novas: a fonte é a mesma do merge (o
      pai), os dados antigos precisariam da leitura de qualquer jeito e duas fontes poderiam discordar. (A `allocate`
      grava `name` desde antes, para o grafo não precisar do motor; para gemas, o arquivo do pai já resolve sem o motor
      nas revisões do laboratório.)
    - **Outras linhas da mesma lista que mudaram (mesma causa: a mudança gravada sem o que a linha mostra):**
      `set_main_skill`, `set_full_dps` e `remove_skill_group` ganharam a skill do grupo; `remove_skill_group`, as
      gemas do grupo; `add_skill_group`, numa lista que também aponta para um grupo, o número do grupo novo. Uma troca
      sem o nome da gema que saiu diz `gem N -> X` em vez de `+ X`, também nos textos de falha
      (`opWarnings`/`changeOutcomes`; nenhum teste conferia esse texto).
    - **Outros lugares que mostram a mesma mudança gravada:**
      - merge `reapply` (`applied[].text`) e promoção: o texto vem da linha do PoB2 ao aplicar, com o nome; a recusa traz
        `gem` (item anterior). Sem defeito. A revisão que eles gravam aparece no grafo: corrigida aqui.
      - quadro de experimento: a `change_list` do candidato é montada das linhas do PoB2 ao medir, com o nome. Sem
        defeito. O Jev lê essa mesma lista.
      - matriz de cenários: as mudanças da linha vêm das linhas do PoB2, com o nome. Sem defeito.
      - diff: compara os grupos e as gemas que o PoB2 calcula nas duas revisões, pelo nome. Sem defeito.
      - `list_revisions`: devolve as mudanças gravadas como estão (campos, para o agente); não é lista de exibição. Sem
        defeito.
    - **Números e dados salvos:** nas cinco fixtures, nas duas versões, `calc_stats`, `list_skills`, o "e se" (nível
      95), a revisão gravada (a última gema do grupo principal a menos e nível 90), o diff dela contra `r1`, um merge
      `reapply` sobre a `main` com outra mudança e o grafo deram a mesma saída com o código da `main` e o novo, menos
      as linhas `- gem N (group G)` do grafo, que passaram a `- <gema> (group G, <skill>)`, iguais ao texto da resposta
      da gravação e do merge.
    - **Testes:** `-core` (um caso novo com motor falso: nomes, listas encadeadas, pai pelo arquivo e pelo PoB2, gema
      sem nome no arquivo, os três motivos, nada reescrito) e `-lab-engine` (dois casos novos na Deadeye: a lista do
      grafo com remoção, troca e grupo tirado antes, igual ao texto da gravação e sem posição sem nome; arquivo × PoB2
      nos pais gravados pelo laboratório). No código da `main` falham 1 de 46 no `-core` e 1 de 30 no `-lab-engine`,
      nas duas versões; no novo passam. Nenhuma expectativa dos PRs #30 a #33 mudou.
    - **Desconhecido:** o grafo lê o pai gravado pelo laboratório no arquivo, escrito pelo PoB2 da época, e o merge o lê
      pelo PoB2 de agora; se uma versão do PoB2 montar os grupos de outro jeito, os dois podem discordar (nas 0.26.0 e
      0.27.0 deram o mesmo). A tela mostra o motivo só com a revisão aberta; a linha resumida de uma revisão com uma
      mudança mostra só o texto.
  - O Full DPS de build do zero sai da lista de pendentes: o dono decidiu em 2026-12-20. A numeração dos grupos (antigo
    item (e)) também sai: resolvida acima.
- **Pendente (decisões do dono):** (a) manter a regra "hipotético nunca na `main`" como recusa, ou trocar por
  confirmação; (b) a regra prática dos pontos de ascendência, ou pedir sempre ao jogador; (c) o cenário parte das
  chaves `pob_config` já salvas na configuração de simulação global (hoje parte; a alternativa é ignorá-las);
  (d) cenário com alguma linha não lida aparece como "não verificado" mesmo com os números das linhas lidas.

## D36: PoB2 gerenciado pelo app: o motor de cálculo baixado do repositório oficial (feita na branch `gucarvalho19/pob-gerenciado`, 2026-12-20; merge na `main` depende do usuário)

- **Contexto:** até aqui o jogador instalava o Path of Building 2 e apontava a pasta; "o app não baixa o PoB2"
  (`docs/copiloto/build-lab.md` §7, `NOTICE.md`). O dono pediu o motor sempre na versão mais nova, mantido pelo app.
  Esta decisão **revisa** aquela regra: baixar passa a ser uma segunda origem, escolhida pelo jogador. "Pasta minha"
  continua igual, e a pasta do jogador nunca é alterada pelo app.
- **Decisão:**
  1. **Duas origens** em Configurações → Path of Building 2: "Pasta minha" (como sempre) ou "Gerenciado pelo
     Lodestar". No primeiro uso há o atalho "Baixar o Path of Building 2". A origem só muda qual pasta o motor lê
     (`main/src/app/pob-managed-host.cjs`: `pobPath()` dá a cópia gerenciada quando ela é a origem, senão a pasta
     salva pelo jogador); a pasta salva por ele fica guardada para quando voltar.
  2. **Instalação por arquivo, a partir do `manifest.xml`** (forma b), tanto na primeira vez quanto nas atualizações,
     e **só o que o motor headless lê**: `.lua`, DLLs do runtime Lua e dados; imagens, fontes e `.exe` ficam de fora
     (`SKIP_RE` em `main/src/pob/pob-managed.cjs`). É o mesmo caminho do atualizador do próprio PoB2
     (`UpdateCheck.lua`): cada arquivo vem de `raw.githubusercontent.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/`
     e é conferido pelo SHA-1 do manifest. O zip portátil (forma a) foi descartado: são 495 MB para usar cerca de 80,
     pediria um leitor de zip com proteção de zip slip e traria o `.exe` para a pasta de dados. Consequência aceita: a
     cópia gerenciada não abre a janela do PoB2; quem quer o programa completo instala o dele e usa "Pasta minha".
  3. **Versão publicada** lida do `manifest.xml` da branch `master` (um GET, sem a API REST do GitHub); os arquivos
     são baixados da tag `v<versão>`, e de `master` se a tag não tiver manifest.
  4. **Onde fica:** `<userData>/pob2/<versão>/` (estado em `<userData>/pob-managed.json`), ou
     `<pasta escolhida>/lodestar-pob2/<versão>/` se o jogador escolher outra pasta base no diálogo do sistema. Nada
     no repositório nem no instalador. Ficam em disco a versão em uso e a anterior; as mais velhas saem.
  5. **Segurança da instalação:** só GET por HTTPS a um host e um repositório fixos, redirecionamento recusado e
     endereços `Source` do manifest conferidos contra esse prefixo; limites de tamanho (manifest 4 MiB, arquivo
     96 MiB, total 1 GiB, 20.000 arquivos); nome de arquivo conferido antes de montar qualquer caminho (sem `..`,
     unidade, caminho absoluto, nome reservado do Windows, `manifest.xml` ou `first.run`); espaço livre conferido
     antes (400 MiB); tudo montado em `<base>/.staging/<versão>`, validado com `validatePobPath`, movido com um
     `rename` e testado com **um cálculo de verdade** num processo próprio do motor (`pob-managed-smoke.cjs`) antes
     de virar a versão em uso. A troca é uma gravação atômica do arquivo de estado e só acontece sem turno de chat
     rodando e com o motor parado há 5 s; enquanto isso a versão fica como "pronta". Falhou a conferência ou o
     cálculo: a nova é descartada e a anterior continua. "Usar a versão anterior" troca as duas de lugar.
     Cancelar para no meio; a tentativa seguinte aproveita o que já foi conferido.
  6. **Modelo de confiança** igual ao de uma pasta do jogador: nada do que foi baixado é executado pelo app além do
     que o motor já roda, os `.lua` do PoB2 pelo `lua51.dll` dentro do processo separado do PoB2
     (`pob-host-process.cjs`). A página nunca informa pasta nem endereço: pede "baixar", "voltar" ou "outra pasta"
     (`ipc/pob-managed.ts`), e só a janela principal é atendida.
  7. **Atualizar sozinho: ligado por padrão (decidido pelo dono em 2026-12-20).** O padrão é uma constante só
     (`AUTO_UPDATE_DEFAULT = true` em `pob-managed.cjs`). Só vale com a origem "Gerenciado pelo Lodestar": com "Pasta
     minha" nada é perguntado, baixado nem trocado. Ligado, o app confere 15 s depois de abrir e a cada 6 h, baixa em
     segundo plano e troca quando nenhum cálculo estiver rodando; a troca reinicia o motor e traz o aviso de mudança
     de versão (D16). Desligado, nenhum pedido sai sem clique. O estado salvo manda: quem já tem `autoUpdate: false`
     em `pob-managed.json` continua desligado (o arquivo guarda o valor inteiro, então também fica desligado quem
     instalou a cópia antes desta decisão sem mexer na opção). A versão da qual o jogador voltou e a que falhou no
     cálculo de teste não são reinstaladas sozinhas. Testes: `test:pob-managed` (padrão, origem, valor salvo, espera
     pelo cálculo) e `test:copilot-host` (troca automática com o host: espera e aviso da D16).
  8. **Depois da troca:** o processo do PoB2 é encerrado e o próximo cálculo sobe na pasta nova; o índice de
     conhecimento é refeito (a chave do cache já depende da versão, D22); o aviso de mudança de versão aparece
     (D16). `TESTED_POB_VERSIONS` continua sem bloquear nada.
  9. **Recompensas de quest em builds de antes do PoB2 0.27.0** (`main/src/copilot/engine/quest-rewards.cjs`).
     Atualizar o motor não pode deixar build antiga com vida, resistências e Spirit errados em silêncio:
     - **Detecção pela capacidade da pasta, não pelo número da versão:** o PoB2 em uso é do "modelo novo" quando não
       tem `Data/QuestRewards.lua` e alguma árvore em `TreeData/` tem nós com `isQuestReward`. Nesse PoB2 uma
       build está afetada quando nenhum nó de quest da árvore dela está alocado e o que a aba Config antiga contaria
       não é vazio. O motivo vai em `evidence`: `legacy_config` (a build guarda entradas `quest…` da Config
       antiga), `old_tree` (árvore anterior aos nós de quest) ou `no_quest_nodes` (árvore nova, nada alocado e
       nenhuma entrada antiga). Tudo é lido dos arquivos (a pasta do PoB2 e o XML da build), sem ligar o motor.
     - **Aviso com código e campos (D21):** `quest_rewards = { code: QUEST_REWARDS_NOT_ALLOCATED, evidence, mode,
       rewards, tree_version, legacy_inputs, pob_version }` e a linha `QUEST_REWARDS_NOT_ALLOCATED: …` em
       `warnings` de toda resposta sobre a build (resumo, cálculo, defesas, simulação de item, "e se" do
       laboratório, experimento, otimizadores), um problema `high` no `diagnose_build` e um aviso no
       `validate_build`. O aviso de troca de versão (D16) ganha `pob_change.quest_rewards = { code, builds, names }`
       quando há build salva afetada. A tela escreve a frase (aviso âmbar no topo de toda área de build e na Visão
       geral); o agente recebe o motivo na linha do aviso e uma regra no prompt.
     - **Correção em um passo:** `apply_quest_rewards` (grupo `build`) e o botão "Ver o que muda" do aviso. Sem
       `save` só mede: aplica a correção num arquivo temporário, o PoB2 calcula antes e depois, nada é gravado.
       Com `save: true` (o agente pede confirmação ao jogador; na tela é o botão "Aplicar como revisão nova") vira
       uma **revisão nova**, motivo `quest_rewards`, com o que foi aplicado em `extra.quest_rewards`; a anterior
       fica no histórico. Dois modos, escolhidos pela árvore da build:
       - `nodes` (a árvore tem nós de quest): aloca o nó cujas linhas de modificador são as mesmas da recompensa
         antiga e, nos nós com escolha, grava a opção (`<VariantOverride nodeId effectId/>`). Nós de quest não
         gastam ponto de passiva.
       - `custom_mods` (árvore anterior aos nós de quest): as mesmas linhas entram como um grupo de modificadores
         personalizados da Config, `<CustomModifierBlock title="Quest rewards (Lodestar)">`. A build continua na
         árvore dela: converter a árvore mudaria as passivas, e isso não é do escopo da correção.
       A edição do XML preserva o resto do arquivo byte a byte, e a numeração dos grupos não muda (conferido em
       2026-12-21 nas cinco fixtures: D35, "Três defeitos vistos no PR #30").
     - **O que entra:** o que a Config antiga contava. As nove recompensas fixas que ela marcava por padrão (tabela
       `LEGACY_DEFAULTS`: nome da entrada da Config do PoB2 0.26.0 e a linha de modificador; a build só guarda uma
       entrada dessas quando o jogador a desmarcou, e aí ela fica de fora) e as escolhas que a build guarda (o texto da
       opção escolhida está no próprio XML). **Hipóteses ditas no resultado** (`hypotheses`, código + campos):
       `DEFAULTS_AS_OLD_POB` (as fixas entram como no PoB2 antigo; a build não diz se o personagem fez as quests),
       `MATCHED_BY_EFFECT` (ligação ao nó pelo texto do efeito), `UNMATCHED_LEFT_OUT` (escolha antiga sem nó de
       mesmo efeito fica de fora e é listada), `NEW_REWARDS_NOT_ADDED` (nós de quest que a Config antiga não tinha
       não são alocados; os nomes são listados), `TREE_WITHOUT_QUEST_NODES`.
     - **"E se" e experimentos não aplicam a correção em memória.** Medem a build como ela está e levam o aviso no
       resultado. Motivo: a mesma revisão mostraria números diferentes conforme a tela, e um candidato gravado a
       partir de uma base corrigida em silêncio traria a correção sem revisão nem motivo registrados. Depois do passo
       único, tudo que parte da revisão nova já sai certo.
     - **Build nova (2026-12-20):** `create_build` num PoB2 do modelo novo já nasce com as recompensas padrão
       alocadas (o mesmo `correct`), ditas em `from_scratch.quest_rewards`. O aviso ganhou `legacy`: `false` quando a
       build foi criada aqui ou já foi corrigida (histórico do registro) e mesmo assim não tem nó de quest; a tela
       escreve então "nenhum nó alocado" em vez de "build de antes da 0.27.0".
     - **Progressão por marcos (2026-12-20):** no modelo novo, `simulate_progression` tira em cada marco os nós de
       quest (ou as linhas do grupo `custom_mods`) das quests acima do nível. Os nós não dizem o ato; o nível da área
       vem de `LEGACY_AREA_LEVELS` (tabela da 0.26.0) ligado pelo texto do modificador, e a hipótese do resultado diz
       isso. Na mesma passada foi corrigido um erro antigo do marco na 0.26.0: as opções de quest do tipo caixa
       (`check`) recebiam `"None"` (`x and false or y` do Lua dá sempre `y`) e continuavam ligadas, então vida,
       Spirit, mana e parte das resistências nunca saíam do marco, embora fossem contadas em `quest_rewards_off`.
       Depois da correção, a fixture da Deadeye dá os mesmos números nos marcos 5 e 60 nas duas versões.
     - **Caminho de volta:** uma revisão corrigida no modo `custom_mods` aberta num PoB2 que ainda conta as
       recompensas pela Config (0.26.0 ou mais velho) fica com elas em dobro; o aviso é
       `QUEST_REWARDS_COUNTED_TWICE` e a saída é `restore_revision` para a revisão anterior.
- **Observado (2026-12-20):**
  - Tamanhos: o zip portátil da 0.27.0 tem 495.499.301 bytes; uma pasta instalada da 0.26.0 tem 474 MB, dos quais
    367 MB são imagens de `TreeData`. O manifest da 0.27.0 lista 2.105 arquivos: 1.318 entram (1.283 `.lua`, 26 DLLs,
    6 `.json`, 2 `.txt`, 1 `.md`) e 787 ficam de fora. Da 0.26.0 para a 0.27.0 mudaram 196 arquivos e entraram 41;
    cerca de 111 são do motor.
  - O SHA-1 do manifest para arquivos de texto é o da forma CRLF, e o `raw` entrega LF (`.gitattributes` com
    `* text=auto`). O `UpdateCheck.lua` do PoB2 aceita o SHA-1 do conteúdo como veio ou convertido para CRLF; o app
    faz o mesmo (`fileMatches`).
  - O manifest publicado não traz `branch` nem `platform` em `<Version>`; sem eles o PoB2 entra em modo de
    desenvolvimento. O manifest gravado na cópia leva `branch="master" platform="win32"`.
  - Instalação real da 0.27.0 pela linha de comando (`node scripts/pob-managed.mjs install --dir <pasta>`): 1.318
    arquivos, 80.893.569 bytes, 42 s com o cálculo de teste. No app de desenvolvimento (`GDE_USER_DATA` próprio,
    `net.fetch` do Electron, CDP): o botão do primeiro uso baixou e trocou em 41 s (37 s de download, 3,7 s de
    cálculo de teste) e passou ao passo 2; uma build importada foi calculada na cópia ("PoB2 headless 0.27.0");
    trocar para "Pasta minha" com uma pasta 0.26.0 e voltar reiniciou o motor nas duas vezes, com o aviso da D16, e a
    pasta do jogador continuou salva.
  - Controle do "só o motor": uma cópia da 0.26.0 sem os arquivos que a instalação deixa de fora passou
    `test:copilot-engine` (11 de 11, com os mesmos valores conhecidos da Deadeye) e `test:copilot-plan-engine`
    (16 de 16).
  - **0.27.0 contra 0.26.0:** `test:copilot-lab-engine` 13 de 13 nas duas. `test:copilot-engine`: 11 de 11 na
    0.26.0, 10 de 11 na 0.27.0; `test:copilot-plan-engine`: 16 de 16 na 0.26.0, 15 de 16 na 0.27.0. As duas falhas
    têm a mesma causa: na 0.27.0 as recompensas de quest da campanha saíram da aba Config (onde vinham marcadas por
    padrão) e viraram nós da árvore (changelog da 0.27.0: "Quest nodes can now be found on the tree instead of the
    Config tab"), e o PoB2 não converte builds salvas antes. Na fixture da Deadeye: vida 1.677 → 1.577, EHP
    47.701 → 37.635, resistências 75/75/75 → 75/55/62, DPS igual (974.002). Na da Stormweaver: 15 a menos em cada
    resistência, vida 1.586 → 1.490 e Spirit livre negativo (-59), o que o `diagnose_build` passa a marcar como
    crítico. Naquele momento a 0.27.0 ficou fora de `TESTED_POB_VERSIONS`; entrou depois do item 9 (abaixo).
  - **Como o PoB2 trata as recompensas de quest** (lido nas pastas 0.26.0 e 0.27.0):
    - Até a 0.26.0: `Data/QuestRewards.lua` vira opções da aba Config (`Modules/ConfigOptions.lua`), com nome
      `"quest" .. ato .. área .. texto`. As de valor fixo são caixas marcadas por padrão (9); as de escolha são
      listas com padrão "None", e o valor gravado no XML é o próprio texto da opção
      (`<Input name="quest…" string="…"/>`). A 0.26.0 já tem a pasta `TreeData/1_0`, sem nenhum nó de quest.
    - Na 0.27.0: `Data/QuestRewards.lua` não existe mais; só `TreeData/1_0/tree.lua` tem nós de quest, 19, com
      `isQuestReward = true` e `isFreeAllocate = true` (as árvores 0_1 a 0_5 têm zero). Oito têm escolha
      (`isMultipleChoiceVariant`, `options[].effectId`). São de graça: `CountAllocNodes` não os conta e eles
      não precisam de caminho até o início (`Classes/PassiveSpec.lua`). No XML ficam em `Spec nodes="…"` e a
      escolha em `<Overrides><VariantOverride nodeId effectId/></Overrides>`.
    - **Não há conversão de build antiga em nenhum caminho** (`ConfigTab`, `Build`, `PassiveSpec`,
      `ImportTab`, `ConfigOptions`): o `ConfigTab:Load` guarda as entradas `quest…` desconhecidas e as grava
      de volta, sem efeito no cálculo. Por isso a correção é do app.
    - Três nós da 1_0 não têm equivalente na Config antiga (Uhtred's Boon, Vorana's Boon, Medved's Boon).
  - **Depois da correção, a 0.27.0 dá os números da 0.26.0** (`calc_stats`, contexto MAP, as cinco fixtures;
    medido com `import_build` + `calc_stats` nas duas pastas):

    | Fixture | PoB2 | Vida | ES | Spirit (livre) | Fogo/Gelo/Raio/Caos | EHP | DPS principal |
    |---|---|---|---|---|---|---|---|
    | Deadeye | 0.26.0 | 1.677 | 1.895 | 287 (-193) | 75/75/75/35 | 47.701 | 974.002 |
    | | 0.27.0 sem correção | 1.577 | 1.895 | 187 (-293) | 75/55/62/35 | 37.635 | 974.002 |
    | | 0.27.0 corrigida | 1.677 | 1.895 | 287 (-193) | 75/75/75/35 | 47.701 | 974.002 |
    | Stormweaver | 0.26.0 | 1.586 | 0 | 324 (41) | 22/26/29/46 | 9.657 | 115.937 |
    | | 0.27.0 sem correção | 1.490 | 0 | 224 (-59) | 7/11/14/46 | 8.124 | 112.359 |
    | | 0.27.0 corrigida | 1.586 | 0 | 324 (41) | 22/26/29/46 | 9.657 | 115.937 |
    | Witchhunter | 0.26.0 | 1.821 | 87 | 162 (3) | 75/75/75/0 | 32.147 | 240.179 |
    | | 0.27.0 sem correção | 1.704 | 67 | 62 (-97) | 64/67/68/0 | 25.631 | 107.552 |
    | | 0.27.0 corrigida | 1.821 | 87 | 162 (3) | 75/75/75/0 | 32.147 | **107.552** |
    | Minions | 0.26.0 | 1.196 | 918 | 342 (225) | 30/15/26/13 | 3.287 | 299 |
    | | 0.27.0 sem correção | 1.119 | 918 | 242 (125) | 20/5/16/13 | 2.916 | 299 |
    | | 0.27.0 corrigida | 1.196 | 918 | 342 (225) | 30/15/26/13 | 3.287 | 299 |
    | Titan | 0.26.0 | 2.328 | 18 | 100 (-35) | 72/75/75/13 | 34.524 | 85.940 |
    | | 0.27.0 sem correção | 2.201 | 18 | 0 (-135) | 62/71/72/13 | 30.048 | 85.940 |
    | | 0.27.0 corrigida | 2.328 | 18 | 100 (-35) | 72/75/75/13 | 34.524 | 85.940 |

    Os valores batem até a última casa que o PoB2 devolve (EHP 47701,118909757 e 9657,2958555644 nas duas versões).
    As cinco fixtures são afetadas na 0.27.0: três por `legacy_config` (17 recompensas cada, árvore 0_5) e duas por
    `old_tree` (9 cada, árvore 0_3); nenhuma na 0.26.0. Todas saem no modo `custom_mods`.
  - **A única diferença que sobra: o Full DPS da Witchhunter** (240.179 → 107.552), que não vem das recompensas (é o
    mesmo com e sem correção). **Causa isolada: é mudança legítima do PoB2, e o número errado era o da 0.26.0**, que
    somava a ação de recarregar a besta como se fosse um ataque. Não é defeito da 0.27.0 nem da carga ou da ponte do
    Lodestar.
    - **Qual entrada mudou.** Das 71 métricas que o motor lê do PoB2, só `FullDPS` muda nessa build; `TotalDPS`
      (54.852) e `CombinedDPS` (107.552) são iguais nas duas versões. A composição dada pelo próprio PoB2
      (`get_composition_audit`): na 0.26.0, "Permafrost Bolts" 54.852 + "Load Permafrost Bolts" 67.640 + "Full
      Culling DPS" 117.688; na 0.27.0, "Permafrost Bolts" 54.852 + "Full Culling DPS" 52.701. A única entrada que
      muda é "Load Permafrost Bolts" (`PermafrostBoltsAmmoPlayer`, o segundo efeito da mesma gema: carregar a
      munição): dano médio 22.145 a 3,05 usos por segundo na 0.26.0, zero na 0.27.0. O "Full Culling DPS" cai junto
      porque é 0,96 vez a soma das outras entradas (`CullMultiplier` 1,96 nas duas versões).
    - **Por que a 0.26.0 contava.** O conjunto "Ammunition" dessas skills tem os tipos `Attack` e `Hit`,
      `baseFlags` vazio e o stat `base_deal_no_damage`. Esses dados são iguais nas duas versões (254 conjuntos com
      o stat, 18 skills `CrossbowAmmoSkill`). Na 0.26.0, `Modules/CalcActiveSkill.lua` (l. 189 a 192) dava `hit` e
      `attack` pelo tipo da skill e `Data/SkillStatMap.lua` não mapeava `base_deal_no_damage`, então a recarga era
      calculada como ataque com a arma. São dois fatores: sem o mapeamento a recarga causa algum dano, e com o
      `attack` pelo tipo ela usa o dano da besta inteira (sem essa linha, a recarga dá 1.546 em vez de 67.640). O
      `attack` pelo tipo entrou no PR #2731 do PoB2 (2026-12-12, entre a 0.25.0 e a 0.26.0). Inferido, porque a
      0.25.0 não foi medida de novo: é a mesma causa do salto dessa build na comparação 0.25.0 x 0.26.0 de
      `docs/copiloto/ferramentas.md` (106.137 → 240.179).
    - **O que a 0.27.0 mudou.** Duas correções independentes, e cada uma sozinha já zera a recarga:
      (1) PR #2750, "Infer baseFlags from skill data instead of manual tags" (2026-12-17): o exportador passa a
      gravar `attack = true` e `hit = false` nesses conjuntos ("crossbow ammo skills do not hit themselves", 16 em
      `Data/Skills/act_str.lua` e 2 em `other.lua`), `CalcActiveSkill.lua` passa a respeitar o `hit = false`
      (l. 189 a 192) e o PR desfaz o #2731 ("it was incorrectly tagging things as attacks"); o teste que ele
      acrescenta, "loads crossbow ammunition as an attack but only deals damage when firing", exige `TotalDPS` 0
      no efeito de munição.
      (2) PR #2973, "Fix skill damage restriction mappings" (2026-12-20): `Data/SkillStatMap.lua` (l. 1814) ganha
      `["base_deal_no_damage"] = { flag("DealNoDamage") }`, que faltava; segundo o PR, isso impede que "non-damaging
      skill components, such as Herald buffs and trap throws" causem dano.
      Fontes: https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2750 e `/pull/2973`.
    - **Experimento** (cópias descartáveis das duas pastas, fixture Witchhunter, uma mudança por vez):

      | Pasta do PoB2 | DPS de "Load Permafrost Bolts" | Full DPS |
      |---|---|---|
      | 0.26.0 | 67.640 | 240.179 |
      | 0.26.0 com a linha de `base_deal_no_damage` acrescentada | 0 | 107.552 |
      | 0.26.0 sem a linha do `attack` pelo tipo (PR #2731) | 1.546 | 110.583 |
      | 0.27.0 | 0 | 107.552 |
      | 0.27.0 sem as 18 linhas `hit = false` | 0 | 107.552 |
      | 0.27.0 sem a linha de `base_deal_no_damage` | 0 | 107.552 |
      | 0.27.0 sem as duas | 67.640 | 240.179 |

      Os valores batem até a última casa (240.178,94698299 e 107.552,13773589).
    - **Não é do Lodestar.** Nas duas versões o motor reconhece as mesmas gemas e os mesmos 12 grupos, sem gema não
      reconhecida, sem avisos nem problemas de validação, com `FullDPS` numérico e o mesmo grupo incluído no Full
      DPS. A ponte já marcava esse efeito como `AMMO_LOAD_DEALS_NO_DAMAGE` (`main/src/pob/lua/bridge.lua`).
    - **Sem nota de patch do jogo:** os dados do jogo sobre essas skills não mudaram entre as versões; mudou como o
      PoB2 os lê. O changelog da 0.27.0 não tem linha própria (o mais próximo é "Add and improve skill support").
    - **Consequência.** Na 0.26.0, o Full DPS de uma build de besta com o grupo marcado no Full DPS vem inflado
      pela recarga; o valor certo é o da 0.27.0. O mapeamento novo vale para os 254 conjuntos com
      `base_deal_no_damage`, então outras builds que tinham componente sem dano somado ao Full DPS também caem na
      0.27.0. Nas outras quatro fixtures nada mudou. Os testes guardam o valor por versão (`KNOWN_OTHERS`).
  - **Modo `nodes` numa build de árvore 1_0** (montada para o teste a partir da fixture da Warrior): 16 recompensas
    ligadas a nós (7 com escolha), 1 sem nó de mesmo efeito ("3% increased Movement Speed"), os três "Boons" listados
    e não alocados; vida 990 → 1.061, Spirit 0 → 100, resistências -60 → -45; `points_used` não muda; o
    `find_nodes` do PoB2 mostra os nós alocados com o nome da opção; aplicar de novo responde "nada a aplicar".
  - **Suítes do motor com as fixtures corrigidas por esse passo** (`scripts/copilot-fixture-build.mjs`: a fixture
    crua no modelo antigo, corrigida no novo): `test:copilot-engine` 12 de 12, `-lab-engine` 13 de 13 e
    `-plan-engine` 16 de 16, **na 0.26.0 e na 0.27.0**, com os mesmos valores conhecidos da Deadeye nas duas
    (`KNOWN_DEADEYE`). A saída das suítes de laboratório e de plano é igual nas duas versões, linha a linha (fora os
    tempos). **A 0.27.0 entrou em `TESTED_POB_VERSIONS`.**
  - `test:copilot-core`: 41 de 41 (três casos novos com pastas e builds inventadas: catálogo e detecção, correção
    nos dois modos, e o fluxo aviso → medir → gravar com motor simulado).
  - `npm run test:pob-managed`: 14 de 14 com rede simulada e arquivos inventados (`pob-managed-fake.cjs`).
- **Inferido:** as imagens que faltam só fazem falta para a janela do PoB2 (no headless aparecem como "not found" no
  log e os números não mudam, conforme o controle acima, feito na 0.26.0); o limite de pedidos do `raw` por IP
  (cerca de 5.000 por hora, segundo relatos da comunidade) cobre uma instalação de 1.320 pedidos, mas não três
  seguidas atrás do mesmo NAT; o app trata 429/403 com `Retry-After` e guarda o que já baixou.
  As recompensas que a Config antiga contava por padrão valem como "o personagem tem": é o que o PoB2 fazia, não um
  fato sobre o personagem. Uma build nova feita na 0.27.0 sem nenhum nó de quest alocado recebe o mesmo aviso
  (`no_quest_nodes`), com frase própria; o app não distingue "ainda não fiz as quests" de "build antiga".
- **Desconhecido:** o limite oficial do `raw.githubusercontent.com` (a GitHub não publica um número); o
  comportamento atrás de proxy corporativo que reescreva HTTPS; se o PoB2 vai converter builds antigas para os nós de
  quest numa versão futura (se converter, uma build já corrigida no modo `custom_mods` contaria em dobro, e o aviso
  `QUEST_REWARDS_COUNTED_TWICE` só cobre o PoB2 que ainda tem a Config antiga); o modo `nodes` foi medido numa
  build montada para o teste, não numa build de jogador salva pela janela do PoB2 0.27.0; se toda release terá a tag
  `v<versão>` (hoje tem; sem ela o app usa `master`).
- **Pendente (decisões do dono):** se a cópia gerenciada deve um
  dia trazer também a janela do PoB2 (o zip); se a troca de pasta base deve oferecer apagar a pasta antiga. Sobre as
  recompensas de quest: (a) a tabela `LEGACY_DEFAULTS` (nove pares nome da entrada + linha de modificador, tirados do
  comportamento do PoB2 0.26.0, MIT) fica no código porque a build não guarda o que vinha marcado por padrão; está no
  `NOTICE.md`, e a alternativa é não contar as fixas; (b) os três "Boons" da árvore 1_0 não são alocados sozinhos;
  (c) escolha antiga sem nó de mesmo efeito fica de fora em vez de virar modificador personalizado; (d) builds de
  árvore antiga recebem o grupo de modificadores em vez de serem convertidas para a 1_0; (e) o aviso `no_quest_nodes`
  em build nova sem nó de quest; (f) "e se" e experimentos avisam em vez de corrigir em memória.

## D37: Fórum oficial do PoE2 como fonte das notas de patch, lido pelo Firecrawl com a chave do jogador; exceção do dono à regra 2 só para esta fonte (feita na branch `gucarvalho19/forum-ggg`, 2026-12-20; merge na `main` depende do usuário)

- **Contexto:** a D34 trouxe as notas de patch pela poe2wiki.net e deixou o fórum oficial de fora, com a decisão do
  dono de que ele entraria como opção em outra frente. A wiki copia as notas, pode demorar e não tem página para os
  hotfixes ("1.0.0c Hotfix 2"), que só saem no fórum. Esta frente pesquisou o fórum e implementou a fonte.
- **Pesquisa (2026-12-20; detalhes e o que foi pedido em `docs/copiloto/dados.md`, fonte 7):**
  - **Observado, Termos de Uso** (`https://www.pathofexile.com/legal/terms-of-use-and-privacy-policy`, lidos em
    2026-12-20; a Política de Privacidade da mesma página diz "Last Updated: November 2026"; valem para
    `www.pathofexile.com` e `www.pathofexile2.com`, fóruns incluídos). A cláusula "Restrictions" (a 7 na numeração de
    `docs/pesquisa/apis-oficiais-poe2.md`) diz: "Under no circumstances, without the prior written approval of
    Grinding Gear Games, may you: [...] Utilise any automated software or 'bots' in relation to your access or use of
    the Website, Materials or Services. [...] Use any data gathering and extraction tools or software to extract
    information from the Website [...]". Não é falta de termos que autorizem: é proibição expressa sem aprovação por
    escrito. O `robots.txt` não barra as páginas de fórum, o que não muda os Termos.
  - **Observado:** o fórum antigo de notas do PoE2 (`www.pathofexile.com/forum/view-forum/2212`) parou na atualização
    1.0.0, de 2026-12-07; não tem 1.0.0b nem 1.0.0c.
  - **Observado:** o fórum novo fica em `https://pathofexile2.com/community` (notas em `/community/patch-notes`). É uma
    aplicação JavaScript: o HTML que o site entrega é só a casca, e o conteúdo vem de uma API interna
    (`/internal-api/`), que não está na documentação de desenvolvedor da GGG.
  - **Observado:** o feed `https://www.pathofexile.com/news/rss` não tem notas de patch; não foi achado feed de PoE2.
- **As decisões do dono em 2026-12-20, na ordem:**
  1. Com os Termos na mesa, as opções foram: (A) ler mesmo assim, com o texto do interruptor e esta decisão dizendo o
     que os Termos proíbem; (B) não ler, só um link para o fórum que abre no navegador do jogador; (C) pedir aprovação
     por escrito à GGG e esperar; (D) antes de decidir, procurar um feed oficial. **O coordenador e o worker
     recomendaram a B.** O dono escolheu a **A, desligada por padrão**, com condições: sem cookies, sessão ou login,
     User-Agent identificado, só páginas de lista e de tópico, pausa de 24 horas em qualquer recusa, sem contornar.
  2. Em seguida o dono mandou: **"deixa como opcao ligada por padrao"**. A chave passou a vir ligada, sem diálogo de
     confirmação na primeira vez; quem já tivesse a chave salva como desligada continuaria desligado.
  3. A pesquisa mostrou que a opção A não entregava o que se queria: o fórum legível em HTML parou no 1.0.0 e o novo
     só entrega conteúdo pela API interna. As opções foram: (B) só o link; (A1) ler o fórum antigo, parado; (A2)
     autorizar a API interna do site novo, que a documentação da GGG trata como violação da cláusula 7(i) (o mesmo
     caso das páginas internas do poe.ninja, D24). **O coordenador e o worker recomendaram de novo a B.** O dono não
     escolheu nenhuma das três: **"so ler o forum novo com firecrawl ue"**.
- **Decisão final (do dono):** as notas de patch do fórum novo do PoE2 são lidas **pelo Firecrawl, com a chave do
  próprio jogador**, nos moldes da D18.
  1. **Quem abre o site é o Firecrawl.** O app pede ao Firecrawl só a lista `https://pathofexile2.com/community/patch-notes`
     e a página de cada nota, `https://pathofexile2.com/community/post/<id>`, com endereços que ele mesmo monta a
     partir dos ids da lista. Nunca uma URL livre; nada de conta, busca, trade ou `/api/`. **O app não descobre nem
     chama a `/internal-api/` e não faz pedido direto a `pathofexile.com` nem a `pathofexile2.com`.**
  2. **Chave `forum` ligada por padrão** (`FORUM_DEFAULT` em `main/src/copilot/knowledge/forum.cjs`), mas a fonte só
     fica ativa com uma chave do Firecrawl salva. Sem chave nenhum pedido sai, e a tela diz "precisa da chave do
     Firecrawl" com um atalho para o campo que já existia (o do PoE2DB). Quem já tem a chave `forum` salva como
     desligada continua desligado. Sem diálogo de confirmação.
  3. **Reaproveita o que a D18 tem**, sem segundo cliente: o segredo `firecrawl.apiKey` no `safeStorage`, o teste da
     chave pelo saldo, a fila, as pausas e o sigilo da chave (nunca em log, resultado ou cache). O cliente saiu do
     `poe2db.cjs` para `knowledge/firecrawl.cjs`, e os dois serviços usam a mesma instância.
  4. **Custo dito na tela e aqui:** 1 crédito por página. Em segundo plano a lista é lida no máximo a cada 6 horas
     (cerca de 4 créditos por dia com o app aberto) e cada nota nova é lida uma vez; a primeira conferência lê a
     lista e as 4 notas mais novas (até 5 créditos). Teto de **12 créditos por dia**
     (`DAILY_CREDIT_CAP`). O bloco mostra os créditos gastos hoje, no mês e as páginas lidas.
  5. **Como as outras fontes de fundo:** nada sai antes de o jogador ligar o Build Lab, e em segundo plano só com
     "Manter a base atualizada" ligado (D34 item 7).
  6. **Recusa não é contornada.** Se o Firecrawl não consegue renderizar, se o site recusa, redireciona, pede
     verificação de navegador ou muda de formato, a fonte pausa por 24 horas (gravado em disco), avisa na tela e para.
  7. **Junção com a wiki por versão.** Com o fórum lendo, o texto e a data oficiais são a referência; a wiki cobre o
     que o fórum não tem. `list_game_patches`, `get_patch_notes` e `search_patch_notes` dizem a origem de cada trecho
     (`source`: `forum` ou `wiki`). Patch ou hotfix que só existe no fórum entra no frescor e em "patches depois do
     seu PoB2". Com a `wiki` desligada e o fórum lendo, as três ferramentas continuam em oferta.
  8. **O texto do interruptor é franco:** quem lê o site é o Firecrawl, com a conta do jogador; os Termos de Uso de
     pathofexile.com (cláusula 7) proíbem leitura automatizada sem aprovação por escrito da GGG; dá para desligar.
     O link "Ver as notas oficiais no fórum" continua no bloco e funciona com tudo desligado.
- **Exceção à regra 2 do `CLAUDE.md`.** A regra manda seguir as regras da GGG. Esta fonte faz, por ordem explícita do
  dono e **só para ela**, uma leitura que os Termos de Uso proíbem sem aprovação por escrito. A exceção não se estende
  a nenhuma outra página do site, à API interna, ao trade nem a pedidos diretos do app; as demais regras (macro,
  memória, arquivos do jogo, User-Agent nos pedidos que o app faz, limites) continuam valendo como estão.
- **Ressalva do coordenador, para o dono rever:** o repositório é público e a chave vem ligada por padrão, então quem
  instala o app passa a ler o fórum sem ter escolhido isso. **Atenuante:** só acontece com quem põe a própria chave do
  Firecrawl, um passo deliberado, e o campo da chave diz que ela também liga esta fonte. A alternativa é
  `FORUM_DEFAULT = false`, uma linha.
- **Arquivos:** `main/src/copilot/knowledge/forum.cjs` (a fonte, os limites e as constantes), `firecrawl.cjs` (o
  cliente compartilhado), `game-version.cjs` (versões com hotfix), `patches.cjs` e `freshness.cjs` (junção e
  frescor), `app-host.cjs` e `copilot-ipc.cjs` (chave `forum`, `status().forum`), `ipc/copilot.ts` (`ForumStatus`),
  `ui/src/features/settings/SourcesBlocks.tsx` (`ForumBlock`) e `KnowledgeBlock.tsx`.
- **O que sai da máquina:** para `api.firecrawl.dev` (EUA), o endereço da página do fórum e a chave do jogador; o
  serviço também vê o IP. Nada da build, da conversa ou do jogador. Nenhum pedido do app para os sites da GGG.
- **Onde fica o texto:** só no cache do jogador (`<pasta de dados>/copilot/patches/forum/`). O texto é da Grinding
  Gear Games: nada dele entra no repositório nem no instalador, e os testes usam posts inventados. Só posts da equipe
  entram; comentários de jogadores e o nome de quem postou não são guardados.
- **Observado (2026-12-20):** `npm run test:copilot-patches` 28/28 (16 da D34 e 12 do fórum, com Firecrawl simulado,
  chave e posts inventados): sem chave não pede nada, desligado não pede nada, teto diário, 402, 429 e 401 com as
  pausas, recusa do site com pausa de 24 horas gravada, origem por trecho, hotfix só do fórum no frescor.
  `test:copilot-host` 17/17 (ligada por padrão, nada sem a chave, "desligado" salvo continua desligado),
  `test:copilot-ui` com o caso do fórum no backend simulado, `-core` 42/42 (41 antes do merge do Full DPS, PR #28), `-agent` 55/55, `-knowledge` 35/35,
  `test:security` 18/18, `check:ipc`, `check:i18n`, `ui:lint` e `build` passando. A pesquisa do formato das páginas
  gastou **8 créditos** do Firecrawl (conector da sessão de trabalho) e 9 pedidos diretos, estes antes da decisão
  final e só a `robots.txt`, Termos, índice e lista do fórum antigo, a casca do site novo e o feed.
- **Observado com rede real (2026-12-20):** o caminho do código do app até o Firecrawl. O coordenador rodou
  `LODESTAR_FIRECRAWL_KEY=<chave> npm run test:copilot-forum-live` com uma chave do dono e o teste passou: o
  `forum.cjs` leu **20 notas na lista**, a mais nova o **1.0.0c hotfix 5, de 2026-12-17**, e a nota dela, com **2
  créditos** e **2 pedidos, os dois só a `api.firecrawl.dev`** (nenhum pedido a outro host). Antes disso o formato
  só tinha sido visto pelo conector do Firecrawl da sessão de trabalho.
- **Não verificado:** o app empacotado com a fonte ligada; a leitura dentro do app aberto com uma chave de verdade
  (a tela foi conferida com o backend simulado); uma recusa real do site ou do Firecrawl (coberta só com rede
  simulada).
- **Inferido:** a data de um post é o dia do calendário escrito no atributo `title` da página, no fuso de quem
  renderizou; pode diferir em um dia da data que a GGG considera. O Firecrawl, ao renderizar, chama a API interna
  do site pelo navegador dele; o app não a vê.
- **Desconhecido:** como a lista se comporta com mais de 20 posts (hoje cabe tudo numa página; se paginar, o app só
  vê a primeira); se a GGG edita uma nota depois de publicar (uma nota guardada não é lida de novo); se o Firecrawl
  ou a GGG passam a recusar essa leitura; se a GGG daria aprovação por escrito a um pedido formal.
- **Pendente (decisões do dono):** rever a ressalva do padrão ligado; pedir ou não a
  aprovação por escrito da GGG; `docs/POLITICAS_GGG.md` continua descrevendo o Guia inteiro (D27) e não cita esta
  exceção.

## D38: Ícones do Hugeicons gratuito no lugar do lucide, por ordem do dono (feita na branch `gucarvalho19/hugeicons`, 2026-12-21; merge na `main` depende do usuário)

- **Contexto:** a `ui/DESIGN.md` mandava usar só ícones do lucide (`lucide-react`, padrão do shadcn). Em 2026-12-21 o
  dono pediu: "quero utilizar hugeicons no app". A regra muda por ordem dele.
- **Decisão:**
  - Todos os ícones da interface passam a vir do **conjunto gratuito do Hugeicons**: `@hugeicons/core-free-icons`
    (4.5.1), desenhado pelo componente `@hugeicons/react` (1.1.11). O `lucide-react` saiu do `ui/package.json` e do
    lockfile, e nenhum arquivo de `ui/` importa dele.
  - **Nada do Hugeicons Pro:** nenhum pacote `@hugeicons-pro/*`, token de registro, `.npmrc` com credencial ou ícone
    copiado do site ou do Figma. Os dois pacotes vêm do registro público do npm (`registry.npmjs.org`, com
    `integrity` no lockfile). Nenhum ícone foi desenhado à mão e nenhuma outra biblioteca entrou.
  - **Um ponto só:** `ui/src/components/icons.tsx`. As telas e os componentes do shadcn importam de
    `@/components/icons`, com os mesmos nomes de antes (`ChevronDownIcon`, `Loader2Icon`…). O módulo:
    - importa um ícone por vez pelo subcaminho do pacote (`@hugeicons/core-free-icons/<Nome>Icon`), nunca a raiz;
    - aplica o padrão: caixa de 24 px (a classe `size-*` continua definindo o tamanho), `currentColor`, traço 2;
    - põe `aria-hidden` quando o ícone não tem rótulo (`aria-*`, `role` ou `title`), como o lucide fazia.
    O tipo `LucideIcon` virou `IconComponent`, exportado pelo módulo.
- **Licença (observado, 2026-12-21):**
  - `@hugeicons/react` 1.1.11: `"license": "MIT"` no `package.json`. O `LICENSE.md` é MIT, "Copyright (c) 2025
    Hugeicons". O README, seção "License", diz que o código do pacote é MIT e que os ícones gratuitos
    (`@hugeicons/core-free-icons`) também são MIT. O `PRO-LICENSE.md` que vem no pacote vale só para os pacotes
    `@hugeicons-pro/*`.
  - `@hugeicons/core-free-icons` 4.5.1: `"license": "MIT"`. O `LICENSE.md` é MIT, "Copyright (c) 2025 Hugeicons".
    O README diz que os ícones e o código-fonte do pacote são MIT e pede para manter o aviso MIT em quem redistribui
    os arquivos.
  - Repositório oficial `https://github.com/hugeicons/hugeicons` (commit
    `cfb6a87635f19eb8c008a95f67806183fba52552`): `LICENSE.md` MIT. O README diz que os ícones gratuitos e todo o
    código são MIT e que o Pro pede licença própria.
  - Compatível com o projeto (MIT). O aviso está em `NOTICE.md`, na tabela de dependências da interface.
- **Traço (observado, medição de tinta por par de ícones, os 108 usados):**
  - O Hugeicons vem com traço 1.5. Nesse traço ele desenha cerca de 28% menos tinta que o lucide no traço 2 (razão
    mediana 0.72), e a interface ficaria mais fina.
  - No traço 2 a razão mediana é 0.964 (16 px) e 0.967 (32 px). O trilho, que passa 1.75 nos dois, dá 0.959 (18 px) e
    0.985 (36 px).
  - Ficou **traço 2 no módulo** e **1.75 no trilho e no `AreaPlaceholder`**, que já passavam esse valor.
  - O modelo do próprio shadcn para o Hugeicons também usa `strokeWidth={2}`: `<HugeiconsIcon icon={ICON}
    strokeWidth={2} />` em `@shadcn/registry` 0.3.1 (`dist/chunk-HLMZ34OQ.js`, dependência do `shadcn` 4.24.1).
- **Equivalência:** 108 nomes usados pelas telas, 103 glifos do Hugeicons. A tabela completa está no PR, e cada
  `export` do módulo diz o glifo que desenha.
  - **Glifo de mesmo nome trocado** porque o desenho não correspondia:
    - LayoutGrid → GridView;
    - Link → Link04;
    - MapPin → Location01;
    - Moon → Moon02;
    - Pencil → Pen01;
    - FileOutput → FileExport;
    - SquareArrowOutUpRight → LinkSquare02.
  - **Aproximados**, para o dono rever:
    - ArrowRightLeft → ArrowLeftRight: setas na ordem inversa, mesmo sentido de troca.
    - Blocks → Blocks: o desenho é outro, três blocos arredondados. É o "Build" do trilho e a seção do PoB2 nos
      Ajustes.
    - FileOutput → FileExport.
    - RotateCcw → Undo e RotateCw → Redo: mesmo desenho de antes. O glifo de mesmo nome é um círculo tracejado que
      parece carregamento.
    - Settings2 → FilterHorizontal: o Hugeicons chama de filtro, mas o desenho é o do Settings2 do lucide. O
      SlidersHorizontal já é da aba de build.
    - Table2 → Table: cabeçalho e grade 3×3 em vez de duas colunas.
- **shadcn:** o `ui/components.json` passou a `"iconLibrary": "hugeicons"`. É um dos valores que o CLI conhece
  (`lucide`, `hugeicons`, `tabler`, `phosphor`, `remixicon`, mesmo arquivo do `@shadcn/registry`), e os presets
  "Maia" e "Mira" do CLI usam esse valor.
  - **Inferido:** com esse valor, um componente novo do `npx shadcn add` vem com `HugeiconsIcon` e importa da raiz
    de `@hugeicons/core-free-icons`. A regra da `DESIGN.md` §8 é trocar essas importações pelo módulo.
- **Tamanho de `ui/dist` (observado, `npm run build` antes e depois):**
  - Total: de 2.043.999 para 2.096.346 bytes (+52.347, +2,6%).
  - Chunk principal: de 1.643.553 para 1.699.206 bytes. Em gzip, pelo relatório do Vite, de 496,88 kB para
    510,89 kB (+14,0 kB).
  - As páginas carregadas sob demanda ficaram um pouco menores (BuildPage de 29.327 para 26.991 bytes), porque os
    ícones agora moram no chunk principal, junto com o módulo.
  - O aumento vem dos caminhos SVG do Hugeicons, mais longos que os do lucide: os 103 arquivos de glifo somam 95.900
    bytes sem compressão.
  - No bundle estão os 103 glifos usados e nenhum outro do catálogo, e a palavra "lucide" não aparece.
- **Testes (observado, 2026-12-21):** passaram `npm run ui:lint` (sem aviso), `npm run build`, `check:ipc`,
  `check:i18n`, `test:copilot-ui`, `test:security` (18/18), `test:campaign-log` (12/12), `-route` (21/21) e `-timer`
  (12/12).
  - Capturas antes (na `main`) e depois, claro e escuro, ficaram fora do repositório: Início, Build, Lab, grafo de
    versões, Item, Plano, Mercado, Notas, Atos, Ajustes, Ajuda, HUD, chat do agente, paleta de comandos e trilho
    (normal, hover e foco). Mesma disposição, mesmo peso, sem ícone cortado ou desalinhado.
  - O console ficou sem aviso nem erro nas duas rodadas.
  - O spinner gira em torno do próprio centro.
- **Não verificado:** a interface dentro do Electron (as capturas usaram `npm run ui:dev` no Chrome, com a ponte
  simulada) e o app empacotado.
- **Pendente (decisão do dono):** rever os aproximados acima, principalmente o "Build" do trilho (Blocks).

## D39: Importar o arquivo `.build` do planejador do jogo, e o `.zip` com vários, como uma build com estágios (feita na branch `gucarvalho19/importar-build-do-jogo`, 2026-12-22; merge na `main` depende do usuário)

- **Contexto:** o dono tentou trazer um guia do Mobalytics pela tela "Importar build" e falhou duas vezes. O link do
  perfil foi recusado (`IMPORT_FAILED`, `reason: no-pob`) com uma frase que citava a "aba Minha build", que saiu na
  D27, e o "Copiloto". O `.zip` que a página oferece foi despejado como bytes na caixa de texto e a resposta veio em
  inglês ("Unsupported build input"). O `.zip` tinha 9 arquivos `.build`, um por estágio da campanha ao nível 90.
- **O formato (observado):** o `.build` é o arquivo do planejador de builds do próprio jogo, documentado pela GGG em
  `https://www.pathofexile.com/developer/docs/game` (lido em 2026-12-21). É um JSON com:
  - `name`, `author`, `link`, `description`;
  - `ascendancy`: id de tabela do jogo;
  - `passives`: id em texto, ou `{ id, weapon_set, level_interval, additional_text }`;
  - `skills`: `{ id, level_interval, additional_text, support_skills[] }`;
  - `inventory_slots`: dicas de item, `{ inventory_id, slot_x, slot_y, level_interval, unique_name, additional_text }`.
  - **Não tem:** nível do personagem, nível e qualidade das gemas, qual atributo cada passivo de atributo dá, skill
    principal, raridade do item nem os valores de um único.
- **Os ids são os do PoB2 (observado no 0.26.0 e no 0.27.0):** a ascendência é o `internalId` da árvore
  (`tree.internalAscendNameMap`), o passivo é o `stringId` do nó e a gema é o `gameId` dos dados de gema. O PoB2 já
  escreve esse formato (`export_build_planner`, que o app já tinha), e a tabela de slots dele é
  `Data/InventorySlots.lua`.
- **Decisão:**
  1. **Quem monta a build é o PoB2.** `M.import_build_planner` (`main/src/pob/lua/copilot_bridge.lua`) abre uma build
     em branco, escolhe a classe pela ascendência, aloca os passivos, cria os grupos de gemas e os itens pelos dados
     do próprio PoB2 e grava o XML. O Node só lê e corta o JSON (`engine/planner-file.cjs`) e o `.zip`
     (`engine/zip-read.cjs`). Não existe tabela de equivalência escrita à mão, e nenhum dado do jogo entrou no
     repositório.
  2. **Nada some em silêncio.** A resposta traz, por estágio, `left_out` (o que o arquivo lista e não está na build)
     e `unverified` (linhas de modificador de item que o PoB2 não leu), com código e campos
     (`engine/planner-import.cjs`), e a tela mostra as duas listas separadas.
     - `left_out`: `UNKNOWN_PASSIVE`, `NOT_CONNECTED`, `OTHER_ASCENDANCY`, `NOT_ALLOCATED`, `OUT_OF_LEVEL_RANGE`,
       `UNREADABLE_ENTRY`, `UNKNOWN_GEM`, `TOO_MANY_GROUPS`, `UNKNOWN_SLOT`, `UNKNOWN_BASE`, `UNKNOWN_UNIQUE`,
       `NO_TEXT`, `SLOT_INCOMPATIBLE`, `SLOT_TAKEN`, `ITEM_INCOMPATIBLE`, `UNKNOWN_ASCENDANCY`.
     - `unverified`: `NOT_RECOGNIZED` e `PARTLY_RECOGNIZED`. A linha fica no item e fora dos números. É "não
       verificado", nunca "não funciona".
     - Se menos da metade dos passivos listados (de 10 ou mais) existe na árvore do PoB2, o arquivo é de outra
       versão da árvore e **nada é importado** (`planner-mostly-unresolved`). Meia build não é build.
  3. **Nível do personagem, sempre com a fonte.** Ordem: o que o jogador disser (`level`, só para um arquivo); o
     nível escrito no **nome da build** ("Level 90 - …", ou um nome que começa pelo número); senão a estimativa do próprio PoB2 pelos
     pontos alocados (`EstimatePlayerProgress`). A resposta traz `level.source` (`given`, `name` ou `passives`),
     `by_passives` e `by_name`. O nome do arquivo só vale quando o JSON não tem nome: um nome com barra perde a
     barra no nome do arquivo, e "5/6" viraria nível 56. Entrada cujo `level_interval` não inclui o nível fica de fora e é listada.
  4. **Atributos.** O arquivo não diz o atributo de cada passivo de atributo. O PoB2 calcula os requisitos de
     força, destreza e inteligência da build, e os nós são dados até cobrir esses requisitos. O resto fica sem
     atributo e não soma nada, e a resposta diz quantos (`ATTRIBUTES_UNASSIGNED`). `spare_attribute` manda o resto
     para um atributo.
  5. **Gemas.** Nível: o mais alto que o personagem daquele nível usa. Qualidade 0. A resposta diz quantas gemas
     ficaram no padrão (`GEM_LEVELS_DEFAULT`). O exportador do PoB2 escreve "Level N, Q% Quality" na dica da skill,
     e esse texto é lido quando existe.
  6. **Skill principal.** Cada grupo é medido como principal, e fica o de maior dano medido pelo PoB2
     (`highest_dps`); sem dano em nenhum, o primeiro (`first`). A resposta diz qual e por quê.
  7. **Itens.** O texto da dica vira item: a primeira linha (ou a segunda, embaixo de um nome) é a base quando o
     PoB2 a conhece, e as outras são modificadores. A raridade sai do número de linhas. `unique_name` busca o único
     nos dados do PoB2, com os valores padrão dele (`UNIQUE_DEFAULT_ROLLS`).
  8. **Vários arquivos são UMA build, e cada estágio é uma revisão da linha principal.** Do mais cedo (r1) ao mais
     avançado, que fica como revisão atual. Ordem: nível, depois passivos alocados.
     - Cada revisão tem motivo `stage`, o rótulo do estágio e `extra.stage`. O índice fica em `meta.planner`.
     - O nome da build é a parte que os nomes dos estágios têm em comum; o rótulo é o resto ("Act 1", "Level 90").
     - `list_build_stages` lista os estágios e, com `level`, diz em qual o personagem está e qual é o próximo.
     - **Por quê:** estágios são a mesma build ao longo do tempo, e é isso que uma revisão é. Toda ferramenta já
       aceita `revision`, então `compare_builds` entre a build real do jogador e o estágio do nível dele funciona
       sem ferramenta nova. Nenhuma revisão é sobrescrita.
     - **Recusado:** uma build por estágio enche a lista com 9 builds do mesmo guia e perde a ordem. Uma branch por
       estágio usa branch para o que não é alternativa: branch é caminho que se compara e se traz de volta por
       merge.
  9. **O `.zip`.** Lido em memória, com o `node:zlib` do Node e sem dependência nova. Só entradas `.build`. Do
     caminho de uma entrada só o último pedaço é usado, como rótulo, e nada é gravado em disco. Sem ZIP64, sem
     criptografia, só `stored` e `deflate`. Limites: 1 MiB o arquivo, 400 entradas, 40 arquivos lidos, 1 MiB por
     entrada e 8 MiB no total, conferidos antes e durante a descompressão. O que ficou de fora vem em
     `planner.files_left_out`, com o motivo. O limite de 1 MiB cabe no teto de 2.000.000 de caracteres por chamada
     da ponte da tela (`copilot-ipc.cjs`), que não mudou. A tela recusa antes, com frase, o que passaria dele: `.zip`
     acima de 1 MiB e arquivos `.build` que somem mais de 900 kB. Um `.build` da amostra tem de 3 a 11 kB.
  10. **`author` e `link` são origem.** Aparecem na tela e na resposta, com a frase de que o app não acessa o
      endereço. A origem da build é `{ kind: 'build-planner' }`, sem endereço, e nada pede o link de novo. O app
      não faz pedido a `mobalytics.gg` por causa desse arquivo.
  11. **Mensagens de erro (D21).** O backend manda `details.reason` e a tela escreve a frase.
      - `unsupported-input` diz o que o app aceita.
      - `no-pob` com `planner_file: true` (link de build ou de perfil do Mobalytics sem PoB) diz que a página
        oferece o arquivo do planejador do jogo e que ele pode ser importado aqui.
      - `planner-…` e `zip-…` dizem o que há com o arquivo.
      - Saíram "aba Minha build" e "Copiloto" das frases de importação e da descrição do `import_build`.
  12. **Recompensas de quest (D36 item 9).** No PoB2 0.27.0 os ids de recompensa de quest do arquivo são nós da
      árvore e entram como passivos. No 0.26.0 a árvore não tem esses nós, e eles saem em `left_out` como
      `UNKNOWN_PASSIVE`: lá as recompensas de valor fixo já contam pela aba Config. Estágio cujo arquivo não lista
      nó de quest recebe, no 0.27.0, o aviso `QUEST_REWARDS_NOT_ALLOCATED` que já existia, sem "build antiga".
- **Tela:** "Importar build" aceita `.build`, `.zip`, `.xml` e `.txt` em "Escolher arquivo" (vários `.build` de uma
  vez) e o JSON colado. O `.zip` é lido como binário e aparece como arquivo escolhido, nunca na caixa de texto.
  Depois de importar, a Visão geral mostra o relatório (`ui/src/features/build/PlannerReport.tsx`): uma linha por
  estágio com nível e fonte, passivos, gemas, itens, linhas de item lidas, dano e vida, e, ao abrir um estágio, as
  listas "Ficou de fora", "Não verificado pelo PoB2" e "O que o arquivo não diz". A build guarda os estágios e a
  origem no resumo.
- **Prova com a amostra do dono (observado, 2026-12-22; a amostra é de um autor de terceiros e ficou fora do
  repositório).** O `.zip` com os 9 arquivos, pela ferramenta `import_build`, numa pasta de dados de teste:
  - **PoB2 0.27.0:** uma build com 9 revisões, e **nenhum passivo, gema ou item de fora** em nenhum estágio.

    | Estágio do guia | Rev. | Nível (fonte) | Passivos | Gemas | Itens | Linhas de item não lidas | Full DPS | Vida |
    |---|---|---|---|---|---|---|---|---|
    | 1º (ato 1) | r1 | 16 (passivos) | 17 | 13 | 12 | 0 de 22 | 91,3 | 277 |
    | 2º (ato 2) | r2 | 33 (passivos) | 39 | 16 | 12 | 0 de 41 | 842,5 | 528 |
    | 3º (ato 3) | r3 | 43 (passivos) | 54 | 25 | 14 | 1 de 44 | 2.154,3 | 700 |
    | 4º (ato 4) | r4 | 54 (passivos) | 70 | 23 | 14 | 1 de 50 | 10.252,2 | 976 |
    | 5º (atos 5 e 6) | r5 | 61 (passivos) | 82 | 29 | 14 | 1 de 55 | 16.346,8 | 1.066 |
    | 6º | r6 | 70 (nome; 71 pelos passivos) | 105 | 38 | 13 | 1 de 62 | 17.453,9 | 1.408 |
    | 7º | r7 | 75 (nome; 74) | 110 | 31 | 13 | 2 de 65 | 22.866,4 | 1.692 |
    | 8º | r8 | 85 (nome; 86) | 137 | 45 | 13 | 2 de 65 | 35.922,8 | 1.905 |
    | 9º | r9 | 90 (nome; 91) | 135 | 48 | 14 | 4 de 69 | 45.729,5 | 2.008 |

  - A skill principal saiu a mesma nos 9 estágios, pela regra do maior dano.
  - Nos quatro estágios com nível no nome, a estimativa pelos passivos ficou a 1 nível do nome. É o que sustenta
    usar essa estimativa nos outros cinco.
  - **PoB2 0.26.0 (a cópia do dono):** os mesmos 9 estágios. De fora, só os 7 ids de recompensa de quest dos
    6º, 7º e 8º estágios (item 12).
  - `list_build_stages` com nível 47 respondeu o 3º estágio (r3) e, como próximo, o 4º (r4), e `compare_builds`
    entre as duas revisões funcionou.
- **Não verificado, ou limite conhecido:**
  - **Resistências.** O PoB2 aplica a penalidade de resistência de fim de jogo em qualquer nível, e os estágios da
    campanha aparecem com resistência negativa. O app não mexe nisso: é o número do PoB2 para a configuração padrão.
  - **Atributos.** A regra do item 4 é uma hipótese declarada. O guia pode ter escolhido outra distribuição.
  - **Joias.** O arquivo não leva joias. Soquete de joia alocado entra vazio (`JEWELS_NOT_IN_FILE`).
  - **Passivos por conjunto de arma.** Entram no conjunto que o arquivo diz (`WEAPON_SET_PASSIVES`). A troca de
    conjunto durante a luta não é simulada além do que o PoB2 já faz.
  - **Linhas de item não lidas** ficam fora dos números. Na amostra foram linhas de charme e uma linha de elmo.
  - **Valores de único** são os padrão do PoB2, não os do item do jogador.
  - **Arquivo de outra árvore.** Só foi testado com ids inventados. Não havia um `.build` real de uma versão antiga
    do jogo para conferir.
  - **A tela dentro do Electron** não foi aberta: as capturas usaram `npm run ui:dev` no navegador, com a ponte
    simulada. O app empacotado não foi aberto.
- **Testes (observado, 2026-12-22):** fixtures inventadas, e nenhum dado do jogo, do PoB2 ou da amostra no
  repositório.
  - `test:copilot-core`: 8 casos novos (54 no total). Leitor do `.build`, leitor do `.zip` montado no próprio teste
    (caminho com `..`, entrada criptografada, método desconhecido, CRC errado, tamanho declarado falso, limites),
    relatório, motor com PoB2 simulado (estágios em ordem, nível dado, recusas, nenhum pedido de rede),
    ferramentas `import_build` e `list_build_stages`, e a frase do Mobalytics sem PoB.
  - `test:copilot-plan-engine`: 2 casos novos com o PoB2 real (18 no total, no 0.26.0 e no 0.27.0). O arquivo que
    o exportador do PoB2 escreve é importado de volta, e os ids vêm do PoB2 na hora do teste. Entram todos os
    passivos, gemas e itens; os ids inventados (passivo, gema, único, slot e linha de modificador) saem em
    `left_out` e `unverified`. Também: nível dado, `spare_attribute`, arquivo de outra árvore e arquivo sem classe.
  - `test:copilot-ui`: um caso novo com a frase da tela para cada `reason` de importação, nos dois idiomas.
  - Também passaram: `test:copilot-engine` (15), `-lab-engine` (30) e `-scenarios-engine` (20) no PoB2 0.26.0,
    `test:copilot-agent` (55), `-host` (17), `-plan` (21), `-knowledge` (35), `test:security` (18),
    `test:follow-import`, `check:ipc`, `check:i18n`, `ui:lint`, `tsc` e `npm run build`.
  - `docs/copiloto/ferramentas-referencia.md` foi gerada de novo com o PoB2 0.26.0 (83 ferramentas).

## D40: Primeiros passos, papel de build (referência e meu personagem), atualizar o personagem e a comparação na Visão geral (feita na branch `gucarvalho19/ux-onboarding`, 2026-12-22; merge na `main` depende do usuário)

- **Contexto (observado no primeiro uso real do dono):** ele quer trazer uma build de referência (um guia),
  importar o personagem dele, comparar os dois e acompanhar o progresso até chegar na referência, conversando com o
  agente. Travou em cinco pontos:
  1. Nada dizia que existem duas importações, nem para que serve cada uma.
  2. Diante de "Traga sua primeira build" ele perguntou se a tela era para importar a referência.
  3. Importou só o `.build` do Ato 1, quando o `.zip` do guia tinha 9 etapas.
  4. Depois de importar, a tela empilhava o relatório, outra caixa "Importar build" vazia e o resumo, e nada explicava
     que o caminho do personagem é exportar o código no Path of Building 2.
  5. Comparar duas builds só existia pedindo ao agente (`compare_builds`).
- **Decisão:**
  1. **Papel de build.** `meta.role` é `reference` (o guia que o jogador quer seguir) ou `character` (o personagem
     dele). Uma build por papel: quem tinha o papel perde, e a resposta diz quem (`role_taken_from`). Build sem papel
     continua válida, e nada do que já existia muda de formato.
     - Ferramenta nova `set_build_role({ build, role: reference | character | none })`.
     - `import_build` ganhou `role`. `list_builds` devolve `role` em cada build.
     - Na tela: escolha ao importar (Referência, Meu personagem, Outra build), menu Gerenciar (marcar, tirar o
       papel) e etiqueta na lista e no resumo (`RoleBadge`).
     - O agente lê o papel em `list_builds` e nunca adivinha papel pelo nome (`system-prompt.md`).
  2. **Atualizar o personagem sem criar outra build.** `import_build` com `update: <build>` grava o conteúdo como
     **revisão nova na ponta da linha principal** da build (motivo `import`, rótulo `update`,
     `extra.update = { kind, previous }`). Nenhuma revisão é sobrescrita.
     - Conteúdo igual ao da ponta não grava nada (`import_outcome: unchanged`).
     - O PoB2 carrega o conteúdo de um arquivo pendente antes de qualquer gravação: o que ele não carrega é recusado.
     - Recusas, com `details.reason`: `update-other-class` (o código é de outra classe; traz `build`, `have`, `got`),
       `update-staged-build` (o alvo é um guia importado por etapas) e `update-planner-file` (arquivo do planejador
       sempre entra como build própria).
     - Se a build estava em outra branch, volta para a principal e a resposta diz qual deixou (`updated.left_branch`).
     - **O que existia antes (observado):** importar de novo um **link** já atualizava a build daquele link, na
       origem `build-source`. Código colado sempre criava build nova. Por isso o progresso do personagem, que chega
       por código, virava uma build por importação.
  3. **Importação guiada pelo papel** (`ui/src/features/build/ImportPanel.tsx`).
     - Referência: diz que o `.zip` do planejador traz todas as etapas de uma vez. Um `.build` só recebe o aviso de
       que é uma etapa só.
     - Meu personagem: diz que o app não lê a conta da GGG nem o jogo (D5, D6) e mostra o passo a passo no
       Path of Building 2, com os nomes dos botões. Com um personagem já marcado, pergunta se o código atualiza
       esse personagem ou entra como outra build.
     - **Nomes dos botões (observado no PoB2 0.26.0, `Classes/ImportTab.lua` e `Modules/Build.lua`, só leitura):**
       "Import/Export Build"; em "Character Import", "Authorize with Path of Exile", o reino, "Start", a lista de
       personagens, "Passive Tree and Jewels" e "Items and Skills"; em "Build Sharing", "Generate" e "Copy". A tela
       diz em que versão foram conferidos.
  4. **Comparação na Visão geral** (`ReferenceCompare.tsx`). Com os dois papéis preenchidos, a tela chama
     `list_build_stages` com o nível do personagem e `compare_builds` com `a` = a etapa da referência e `b` = o
     personagem. Assim o "melhor/pior" que o motor devolve lê como "à frente/atrás do guia".
     - Duas abas: a etapa do nível do personagem e a próxima. Referência sem etapas: a versão atual dela.
     - Mostra os primeiros 8 números e um botão para ver todos. Nada é calculado na tela.
     - "Perguntar ao agente o que falta" manda a pergunta pronta, com a etapa e a versão.
  5. **Primeiros passos** (`#/primeiros-passos`, `ui/src/features/onboarding/`). Cinco passos: PoB2, IA (opcional),
     build de referência, meu personagem e primeira comparação. Cada passo diz por que existe, pode ficar para
     depois e a página reabre pela Ajuda, pela paleta e pelas Configurações.
     - O app abre a página sozinho **só** quando ela nunca foi aberta e não há build nenhuma.
     - Quem já tem builds não é levado para lá. A Visão geral mostra um cartão "Próximo passo" só com o que falta,
       e deixa marcar a build que já existe como referência ou como personagem.
     - O que o jogador escolheu (visto, passos adiados, "agora não") fica em `localStorage`
       (`lodestar:onboarding`). Os fatos (PoB2, IA, papéis) vêm sempre do backend. Nada sai do computador.
     - É uma página do canvas, não um modal (`ui/DESIGN.md`). O `FirstRun` das Configurações saiu: a parte da IA
       virou `AiStep.tsx` e as Configurações só apontam para os primeiros passos.
     - Depois de importar, o passo fica na tela com a build que entrou, o número de etapas e o relatório
       recolhido. "Continuar" é o único botão principal.
  6. **Hierarquia da Visão geral.** Um próximo passo por vez. A caixa de importar fecha depois de importar. O
     relatório da importação abre uma vez e vira uma linha na visita seguinte (`import-report.ts`). Importar o
     personagem logo depois não apaga o relatório do guia: ele fica recolhido.
  7. **Trilho.** As áreas ficam em grupos separados por uma linha fina: Início, Build e Versões; Lab e Item; Plano,
     Mercado e Atos; Notas. Ajustes e Ajuda ficam no pé. As áreas que mostram uma build ficam esmaecidas enquanto a
     lista está vazia (continuam sendo links). Nenhuma rota mudou.
  8. **Palavras.** No caminho do jogador: "etapa" no lugar de "estágio", "versão" no lugar de "revisão", a branch só
     aparece quando a build não está na principal, "Vida efetiva (EHP)" e uma linha que explica EHP e DPS completo.
     O agente recebeu a mesma orientação no prompt.
- **Defeitos achados no caminho e corrigidos:**
  - **Trilho sem destaque (já estava na `main`).** O `NavLink` recebia a classe como função dentro do
    `TooltipTrigger asChild`. O `Slot` junta classes como texto, e o código-fonte da função chegava à página como
    classe: a área ativa ficava sem fundo. Agora a classe é texto e o estado vem de `useMatch`.
  - **Código colado empurrava a tela (já estava na `main`).** A caixa de código crescia com o conteúdo
    (`field-sizing-content`). Um código do PoB2 é uma linha muito longa, e o painel inteiro, com o botão de
    importar, passava da borda direita. A caixa tem tamanho fixo e quebra o texto.
  - **Guia lido num nível baixo era recusado como "outra árvore" (D39).** Passivo que o arquivo guarda para um
    nível mais alto (`OUT_OF_LEVEL_RANGE`) contava como passivo que não existe. `mostlyUnresolved` desconta esses
    passivos, e `counts.passives.out_of_level_range` diz quantos são.
  - **Aviso em inglês na comparação.** `DIFFERENT_MAIN_SKILL` ganhou frase nos dois idiomas.
  - **Pasta do PoB2 de teste.** A pasta `pob2-portable/v0.25.0` do dono contém o PoB2 **0.26.0** (`manifest.xml`).
- **Prova no Electron real (observado, 2026-12-22):** `npm run dev` separado em Vite e Electron, com
  `GDE_USER_DATA` em pastas de teste e o PoB2 0.26.0 do dono, dirigido pelo CDP. O app empacotado não foi aberto e
  `%APPDATA%\lodestar` não foi tocado.
  - **Primeiro uso:** o app abriu sozinho nos primeiros passos. PoB2 apontado, IA adiada, `.zip` inventado de 4
    etapas como referência, código do personagem no nível 48, comparação com a etapa do nível 45 e com a próxima
    (65), Visão geral, atualização com o código do nível 57 (virou a versão r2 do mesmo personagem), recusa do
    código de outra classe, menu Gerenciar, Ajuda e o histórico em Versões.
  - **Quem já tem PoB2, IA e uma build sem papel:** o app abriu na Visão geral, sem ir para os primeiros passos.
    O cartão pediu a referência e ofereceu marcar a build existente. Marcada como personagem, o `.zip` entrou como
    referência, o relatório abriu e virou uma linha na visita seguinte, e a comparação apareceu.
  - **Pergunta pronta ao agente:** um turno real com `claude-code` e o modelo `haiku`. O agente chamou
    `list_build_stages` e `compare_builds` e respondeu com prioridades e os números do PoB2.
  - **Tudo adiado:** a Visão geral vazia diz o que falta e oferece a importação por papel.
  - Capturas em claro e escuro, 1360×860 e 1920×1032, fora do repositório.
- **Material de teste:** tudo inventado e fora do repositório. O guia de 4 etapas saiu do exportador do próprio PoB2
  (`export_build_planner` com um plano de progressão) sobre uma fixture do repositório. Nenhum guia de terceiros,
  dado do jogo ou arquivo do PoB2 entrou no repositório.
- **Limites (não verificado):**
  - Os nomes dos botões foram lidos no código do PoB2 0.26.0. A janela do PoB2 não foi aberta, e o login na conta
    da GGG dentro do PoB2 não foi feito.
  - O guia real do dono (9 etapas) não foi usado. A comparação por etapa foi vista com o guia inventado.
  - O nível do personagem vem da build importada. Se o jogador subir de nível e não importar de novo, a etapa
    mostrada fica atrasada: a tela oferece "Atualizar meu personagem", não lê o jogo.
  - Uma referência com etapas não é atualizada por `update`. Para trocar de guia, importa-se outro como referência.
  - Fora do caminho, as telas Versões e Laboratório ainda dizem "revisão" e "branch", e o rótulo da revisão
    aparece cru (`import`, `update`). O painel do agente ainda diz "guardar numa branch".
- **Testes (observado, 2026-12-22, Node 24.21.0, PoB2 0.26.0):**
  - `test:copilot-core`: 56 casos. Novos: papéis (um por papel, tirar o papel, build sem papel) e
    importação com `update` (revisão nova, igual não grava, recusas, volta para a principal), mais os passivos
    fora do nível no relatório do planejador.
  - `test:copilot-engine`: 16 casos. Novo, com o PoB2 real: personagem importado com papel, atualizado por um
    código mais novo, r1 intacta, comparação com a referência, conteúdo igual e outra classe.
  - `test:copilot-ui`: as frases das recusas de `update` e do aviso de skill principal nos dois idiomas, a lógica
    dos primeiros passos (primeiro uso, quem já tem builds, passos adiados, valor quebrado no `localStorage`) e o
    relatório da importação (abre, recolhe, sobrevive à importação do personagem).
  - Também passaram: `test:copilot-plan-engine` (18), `-agent` (55), `-host` (17), `-knowledge` (40),
    `test:security` (18), `check:ipc`, `check:i18n`, `ui:lint`, `tsc` e `npm run build`.
  - `docs/copiloto/ferramentas-referencia.md` foi gerada de novo (84 ferramentas).

## D41: Cada abertura do portátil descompacta numa pasta própria, com uma imagem de abertura (feita na branch `gucarvalho19/portatil-abertura`, 2026-12-22; merge na `main` depende do usuário)

- **Contexto (observado na máquina do dono, 2026-12-22, portátil da `main` 4beaf6b):** o portátil levou ~26 s
  descompactando sem mostrar nada. O app ficou rodando sem janela, só com o processo principal e o de GPU. Da pasta
  `%TEMP%\<id>` restavam só os arquivos em uso (`Lodestar.exe`, `d3dcompiler_47.dll`, `resources/app.asar`), e o
  `debug.log` dela dizia "Invalid file descriptor to ICU data received".
- **Causa (lida no código do electron-builder 26.18.0, só leitura):**
  - `app-builder-lib/templates/nsis/portable.nsi` usa `$PLUGINSDIR\app` como pasta, a não ser que `UNPACK_DIR_NAME`
    esteja definido; aí usa `$TEMP\<UNPACK_DIR_NAME>`. Ele faz `RMDir /r` nessa pasta no começo e de novo quando o app
    fecha.
  - `app-builder-lib/out/targets/nsis/NsisTarget.js` define `UNPACK_DIR_NAME` quando `portable.unpackDirName` é texto
    **ou falso/ausente** (`typeof unpackDirName === "string" || !unpackDirName`), com um id gerado a cada build. Só
    `true` deixa o nome indefinido. A descrição do `scheme.json` diz o contrário ("`false` ... unique to each launch"):
    vale o código.
  - Sem a opção, todas as aberturas da mesma build usam a mesma pasta. Uma segunda abertura (que sai pela trava de
    instância única do app) apaga, ao começar e ao sair, tudo o que a primeira não está segurando aberto.
- **Decisão:**
  1. `build.portable.unpackDirName: true`: cada abertura descompacta no próprio `$PLUGINSDIR\app` (`%TEMP%\nsXXXX.tmp\app`),
     que o NSIS apaga quando aquela abertura termina.
  2. `build.portable.splashImage: build/splash.bmp`: o NSIS mostra a imagem enquanto descompacta. Arte nossa, gerada
     por `npm run splash` (`scripts/make-splash.cjs`): o ícone do projeto (`build/icon.png`), as cores do tema escuro
     de `ui/DESIGN.md` §4 e a Geist (OFL-1.1, já empacotada pela interface). Texto em pt-BR e en na mesma imagem,
     porque ali o idioma do jogador não é conhecido. BMP de 24 bits, 480×220, sem compressão. Fica em `build/`
     (recursos do builder), fora de `build.files`: não entra no `app.asar`.
  3. `npm run test:portable` (`scripts/test-portable.mjs`) falha se `unpackDirName` deixar de ser `true`, se a imagem
     sumir, não for BMP sem compressão ou cair em `build.files`, e, com `node_modules` instalado, se o electron-builder
     mudar a leitura de `unpackDirName` ou o `portable.nsi` deixar de usar `$PLUGINSDIR\app` e `SPLASH_IMAGE`.
  4. O updater não depende da pasta: o portátil novo vai para a pasta do EXE (`PORTABLE_EXECUTABLE_FILE`,
     `main/src/app/updater.cjs`), e nada em `main/src` lê a pasta de descompactação.
- **Teste com o portátil de verdade (observado, 2026-12-22, `npm run dist:teste`, dados em uma pasta de teste por
  `--user-data-dir`, nunca em `%APPDATA%\lodestar`):** abertura 1; abertura 2 aos 8 s, ainda descompactando; abertura
  3 aos 60 s, com a janela aberta. Os processos foram acompanhados pelo PID de cada abertura.
  - **Antes (configuração da `main`):** todas usaram `%TEMP%\3NpmjyIHNWncpVBwoqmErFiV4nJ`.
    - A abertura 2 esvaziou a pasta que a 1 ainda escrevia; a 1 terminou sem abrir nada e a janela que apareceu
      (~28 s depois do primeiro clique) foi a da 2.
    - A abertura 3 apagou a pasta do app aberto de 97 para 7 arquivos (só os em uso: `Lodestar.exe`, DLLs,
      `app.asar`, `koffi.node`). `icudtl.dat`, `locales` e os `.pak` sumiram, e o `debug.log` da pasta registrou o
      mesmo "Invalid file descriptor to ICU data received" do dono. Nada aparecia na tela enquanto descompactava.
    - A janela já aberta continuou navegando entre cinco telas (o renderer já estava carregado).
  - **Depois:** pastas `nso1533.tmp\app` (abertura 1), `nsl25BE.tmp\app` (2) e `nsxF4C6.tmp\app` (3).
    - A pasta da 1 ficou completa (97 arquivos) o tempo todo. A 2 e a 3 descompactaram na própria pasta, bateram na
      trava de instância única, saíram e levaram a pasta junto.
    - A imagem apareceu centralizada (janela `NSISBGImage` 480×220) na abertura 1 e na 2.
    - A janela navegou entre cinco telas e recarregou a página (renderer novo) sem erro.
    - Com a janela minimizada, uma abertura a mais a restaurou (`second-instance` → `showMain`).
    - Ao fechar o app, o portátil terminou e a pasta `nso1533.tmp` sumiu em ~12 s.
- **Inferido:** o caso do dono (processo principal e GPU, sem janela) é a mesma limpeza acontecendo depois de o
  processo principal subir e antes de o renderer subir, que não acha o ICU nem os `.pak`. Esse momento exato não foi
  reproduzido; o mecanismo foi.
- **Custo:** se o processo do portátil for morto (Gerenciador de Tarefas, queda de energia), a pasta daquela abertura
  (~350 MB, 97 arquivos) fica em `%TEMP%`, já que a próxima abertura usa outra. Antes, a pasta fixa era reaproveitada.
  Aberturas simultâneas ocupam ~350 MB cada até saírem.
- **Desconhecido (não testado):**
  - Se a janela vem para o primeiro plano quando a segunda abertura sai do Explorer. Aqui as aberturas saíram de um
    shell em segundo plano, e o Windows não deixa esse caso roubar o foco: a janela foi restaurada, mas o primeiro
    plano ficou com outro programa.
  - Outra máquina, outro antivírus ou outra escala de tela (a imagem é de 480×220 pixels, sem ajuste por DPI).
  - O instalador NSIS não foi mexido nem testado.

## D42: Tabela de escala da build: quanto de cada atributo dá +10% de dano e de defesa (feita na branch `gucarvalho19/analise-escala`, 2026-12-23; merge na `main` depende do usuário)

- **Contexto:** o dono aprovou seis melhorias inspiradas, só na ideia, em telas de outro site de builds; esta é a
  primeira: responder "o que mais ajuda esta build" com números do PoB2. Nada daquele site foi aberto nem copiado
  (código, texto, dados, ícones ou layout); a especificação foi a da tarefa.
- **Decisão:**
  1. Ferramenta `scale_stats` (grupo `plan`) e aba **Escala** na página Build. Para cada atributo, a quantidade que dá
     +10% de dano e a que dá +10% de EHP (`target_pct` muda a meta), e o ganho de uma quantidade comum (por unidade).
     Detalhes em `copiloto/build-lab.md` §4.9.
  2. Cada atributo é uma linha de modificador em inglês lida pela caixa Custom Modifiers do PoB2 (a mesma leitura da
     D35). Linha que o PoB2 não lê inteira é "não verificado", nunca medida. A lista sai do que o PoB2 diz da skill
     principal e das que contam no Full DPS; o jogador ou o agente acrescentam linhas.
  3. A quantidade é achada medindo, nunca por proporção, e a última medição é a da quantidade informada. Atributo que
     não chega à meta até o máximo dele "escala pouco", com o melhor ganho medido.
  4. A busca inteira é uma chamada de Lua na sessão carregada (`scale_search`), com limite de tempo (20 s por padrão,
     até 60) e resultado parcial declarado. O bloco de teste sai da Configuração e a lista de modificadores é refeita
     ao terminar, com erro ou sem, e uma medição final confere que a build voltou aos números da base.
  5. Resistências ficam fora da tabela: o que falta para o teto e o EHP medido com cada diferença fechada.
  6. A quantidade comum de cada atributo (10% de dano aumentado, 5% de velocidade de ataque, +50 de vida...) é escolha
     do app, igual para toda build; a ordem "o que mais ajuda" usa o ganho dela e é ajuda de leitura, não medição.
- **Por que em Lua:** a prova de viabilidade com o `run_experiment` mediu 15 linhas em 29 s, uma por candidato, sem
  busca. A calculadora do PoB2 na sessão já carregada faz cada medição em ~10 ms.
- **Medido (observado, 2026-12-23, PoB2 0.26.0 da cópia do dono, fixtures do repositório):**
  - Deadeye (`ranger-deadeye`, Lightning Spear): 40 atributos, todos medidos, 7 sem efeito, 176 cálculos em 1,9 s.
    Exemplos: +2 de nível de skills de projétil dá +10,16% de dano (+1 dá +4,97%); 18% de velocidade de ataque,
    +10,56%; chance de crítico escala pouco (no máximo +6,45%, igual de 45% a 400%: o crítico chega ao teto); fechar os
    40% de caos que faltam dá +13,06% de EHP. Evasão salta de +8,65% (279) para +13,4% (280): por isso não há regra de
    três.
  - Stormweaver (`sorceress-stormweaver`, magia): outra lista (velocidade de conjuração, nível de skills de magia, sem
    velocidade de ataque), 129 cálculos em 1,6 s.
  - Em `test:copilot-scale-engine`, o ganho de cada quantidade confere com o "e se" do laboratório para a mesma linha,
    e a build é igual antes e depois, inclusive com erro forçado no meio da busca.
- **Limites:**
  - Cada atributo é medido sozinho sobre a build como está: dois ganhos não se somam.
  - Só os atributos da lista são medidos; o que não está nela não foi medido (o agente pode passar `lines`).
  - Inferido, não testado um a um: a linha medida é um modificador de personagem na Configuração; um modificador
    local de item (o dano adicionado escrito numa arma, a armadura de uma peça) pode render outro número. A tela mostra
    a linha exata que foi medida.
  - O tempo é da máquina de teste; numa máquina mais lenta ou numa build com muitas skills no Full DPS a tabela pode
    sair parcial, e diz isso.

## D43: O que trocar primeiro para chegar na referência (feita na branch `gucarvalho19/analise-proxima-troca`, 2026-12-23; merge na `main` depende do usuário)

- **Contexto:** a comparação da Visão geral (D40) mostra onde o personagem está atrás da referência, mas não diz o que
  trocar primeiro. O dono aprovou a ideia (inspirada só no conceito, sem abrir nem copiar outra ferramenta) de medir
  cada diferença sozinha e ordenar pelo ganho.
- **Decisão:**
  1. Ferramenta `rank_reference_changes` no grupo `plan` (`optimize/reference-changes.cjs`, definição em
     `tools/plan-reference.cjs`). As diferenças vêm do diff estrutural que já existia (`lab.diffRevisions`, que ganhou
     `build_b` e `withFacts` para comparar duas builds), e cada uma vira as mudanças estruturadas do laboratório
     (`equip`, `set_gem`, `remove_gem`, `add_group`, `allocate`, `deallocate`). Não há outro diff.
  2. Passivas em blocos que fazem sentido na árvore: um notável ou keystone com o caminho até ele pelas passivas da
     referência, ou pelo caminho do PoB2 quando o da referência não liga; as pequenas que sobram por grupo ligado; a
     ascendência à parte. O custo é o número de passivas do bloco. Faltando pontos (estimativa do PoB2 para o nível),
     o bloco devolve passivas que só o personagem tem, a que menos custa ao objetivo primeiro, sem tirar a passiva de
     onde o caminho sai. O que ainda faltar vai para `blocked` com `points_missing`.
  3. Todas as trocas são medidas numa sessão só do PoB2 (`M.rank_changes` em `copilot_bridge.lua`): aplica, mede com o
     cálculo completo, desfaz e confere que os números voltaram. Se não voltam, o resto é medido um a um numa build
     carregada de novo. Nada é gravado; o host descarrega a build depois (`LUA_MUTATING`).
  4. A resposta separa `ranking`, `blocked` (nível ou pontos), `worse` (nunca escondida), `neutral`, `not_verified`
     (itens de referência vinda do `.build` do planejador, que são incompletos) e `not_measured` com o motivo.
     `gains_additive: false`: cada linha é medida sozinha e os ganhos não se somam. Item é o item do guia.
  5. Limite de tempo (`time_limit_s`, padrão 30 s, máximo 120) na sessão do PoB2, com resultado parcial declarado
     (`search.partial`, `TIME_LIMIT` em cada linha que ficou de fora).
  6. Tela: bloco "O que trocar primeiro" dentro da comparação na Visão geral (`ReferenceChanges.tsx`), com o objetivo
     escolhível, botão para medir (não roda sozinho, porque ocupa o PoB2 por alguns segundos), o aviso de que os ganhos
     não se somam sempre visível, selo "item do guia" e, em cada linha, "Montar experimento", que pede ao agente um
     `run_experiment` com aquela troca. A tela não grava nada.
- **Medições (observado, 2026-12-23, PoB2 0.26.0 em `F:\IA\Trabalhos\pob2-portable\v0.25.0`, máquina dividida com
  outros três workers rodando testes):** Deadeye da fixture como referência e o personagem tirado dela pelo
  laboratório (luvas fora, dois notáveis e o que dependia deles, um suporte, nível 85, uma passiva fora do guia).
  - Seis diferenças, todas medidas: chamada inteira em 7,0 s (5,5 s na segunda, com as builds já carregadas); com a
    máquina mais carregada, 16 s. A sessão do PoB2 conferiu a volta dos números depois de cada troca, sem nenhuma
    divergência.
  - Linhas da sessão iguais às mesmas mudanças medidas sozinhas por `apply_build_changes` (item, bloco com devolução
    e gema), dano e EHP.
  - Referência de outra classe (Stormweaver): passivas não comparadas (`DIFFERENT_CLASS`); 14 s com as duas builds
    sendo carregadas pela primeira vez (58 s na corrida mais carregada). O diff e o carregamento ficam fora do limite
    de tempo, que só vale para a sessão de medição.
- **Inferido:** Precise Point, na fixture, fica no raio de um efeito que deixa o PoB2 alocá-la sem ligação (custo 1
  pelo caminho do PoB2, `route: 'shortest'`); é o mesmo que o `suggest_passives` usa.
- **Limites e fora do escopo:** joias e encaixes de joia (o laboratório não escreve encaixe), passivas e itens do
  segundo conjunto de armas, nível e qualidade de gema que as duas builds têm, diferenças de configuração da simulação
  (vale a do personagem) e as quests que o jogador fez de fato (o PoB2 estima os pontos pelo nível). A busca não
  procura a melhor ordem nem combinações: cada linha é uma troca sozinha.

## D44: Peso de cada peça equipada e passivas que rendem menos, medidos no PoB2 (feita na branch `gucarvalho19/analise-pecas-passivas`, 2026-12-23; merge na `main` depende do usuário)

- **Contexto:** o dono aprovou seis melhorias inspiradas, só na ideia, em telas do Solved Exile. Esta é a terceira:
  saber quanto cada peça equipada vale para a build e quais pontos de passiva rendem menos. Clean-room: nada do Solved
  Exile foi aberto nem copiado; a especificação foi o texto da tarefa.
- **Decisão:**
  1. Duas ferramentas no grupo `plan`, com a mesma técnica de tirar, medir e pôr de volta dentro do PoB2:
     `audit_gear` e `audit_passives` (`build-lab.md` §4.11). A build salva nunca muda. A Lua confere no fim que a
     build voltou aos mesmos números; se não voltou, a resposta é erro (`RESTORE_FAILED`) e nenhum número sai.
  2. **Peso de uma peça** = o que a build perde sem ela, com todo o resto igual, segundo o objetivo (dano, defesa ou
     a média). A ordem de melhora (vazios primeiro, depois a menor perda) vem marcada como heurística: peso baixo é
     peça fraca ou espaço que rende pouco, não prova de que trocar ajuda.
  3. **Efeitos colaterais como código**, nunca como texto: skill dada pela peça, skill principal que para, atributo ou
     espírito que falta (com `understated`, porque o PoB2 mantém tudo funcionando), resistência abaixo do teto,
     passivas que saem com uma joia. Só conta o problema que a remoção cria ou piora.
  4. **O que o PoB2 não conta** nesta configuração (frasco ou talismã fora de uso, arma do outro conjunto) fica sem
     peso (`counted: false`), nunca com peso zero. A peça que dá a skill principal fica sem peso também: sem ela o PoB2
     calcula outra skill, e o dano não é um número daquela peça.
  5. **Unidade de passiva** = o que dá para devolver sem desconectar a árvore (ponta, ou notável com o caminho que só
     serve a ele). Ordem pela perda por ponto. Sem mudança medida é "utilidade, não verificada", nunca "inútil".
     Keystones, soquetes de joia e passivas por conjunto de armas são medidos e mostrados à parte; ascendência e
     recompensa de quest nunca são unidades.
  6. **A troca é sempre medida inteira**: as unidades escolhidas saem de verdade, a busca do `suggest_passives` gasta
     os pontos e o resultado compara a build original com a final. O veredito separa dano e defesa (`MIXED` quando um
     sobe e o outro cai). Busca gulosa e limitada, dita como tal.
  7. **Tempo:** limite de 20 s por padrão (até 90). O que não coube volta como não medido, com o aviso de resultado
     parcial; nada é estimado para preencher. A estimativa rápida das passivas só ordena o trabalho.
  8. **Tela:** "Peso de cada peça" na aba Itens e "Passivas que rendem menos" na aba Árvore, medidos só quando o
     jogador clica. Textos escritos pela tela a partir dos códigos (D21).
- **Medições (observado, 2026-12-23, PoB2 0.26.0 em `F:\IA\Trabalhos\pob2-portable\v0.25.0`, máquina dividida com
  outros três workers):**
  - Deadeye (`ranger-deadeye`): `audit_gear` em 4,2 a 7,8 s (20 espaços, 5 não contados: 3 talismãs e 2 frascos fora
    de uso); `audit_passives` em 7,4 a 12,6 s (24 unidades, 1 de utilidade, 2 soquetes de joia; o maior com a máquina
    mais ocupada); a troca de 2 unidades (6 pontos) em 13 a 14 s, com veredito `BETTER` (dano +2,8 %, EHP
    +9,8 %) e 16 medidas completas.
  - Titan (`warrior-titan`): `audit_gear` em 2,0 a 4,4 s; `audit_passives` em 4,0 a 9,1 s.
  - Os números de uma peça batem com os que a ponte herdada mede para o mesmo espaço vazio, e os de uma unidade com
    os do `passives_eval` (`test:copilot-audit-engine`).
- **Limites:**
  - O peso não diz quanto uma peça melhor somaria; efeitos que o PoB2 não transforma em número não entram (não
    verificados).
  - Unidades são medidas uma de cada vez: duas juntas podem perder mais ou menos que a soma. Por isso a troca mede o
    conjunto.
  - Passivas de que outras dependem (um caminho) não são unidades e não são medidas sozinhas.
  - Armas do conjunto que não está ativo só aparecem quando equipadas; o espaço vazio desse conjunto não é listado.
- **Desconhecido (não testado):** builds com joias que mudam o início da árvore ou permitem passivas sem conexão. A
  `gear_slots` marca essas joias (`changes_tree`), mas a resposta ainda não usa a marca; se a árvore não voltar igual,
  a conferência final (`restored`) recusa a medição. Nenhuma fixture tem uma joia assim.

## D45: O que os números não incluem ("não calculado") e de onde vem cada número, pela decomposição do próprio PoB2 (feita na branch `gucarvalho19/analise-origem-numeros`, 2026-12-23; merge na `main` depende do usuário)

- **Pedido do dono:** uma das seis melhorias aprovadas, inspiradas só na ideia de telas de outra ferramenta (nada
  dela foi aberto nem copiado). (A) uma lista única do que os números da build não incluem, com o que é, onde está e
  por quê, e o item que o PoB2 não carregou em destaque. (B) para cada número da aba Números, as contribuições por
  fonte, tiradas do que o PoB2 já tem, com os valores fechando com o total dele nos casos somáveis.
- **Prova curta em Lua (observado, PoB2 0.26.0 na pasta do dono, fixtures `ranger-deadeye` e `witch-minions`):**
  - Sem interface, o PoB2 já tem tudo o que a barra lateral mostra ao passar o mouse num número:
    `Build:GetStatBreakdownKey` e `Build:GetSidebarBreakdown` dão as células da aba Calcs de cada número, e o
    controle de decomposição (`build.controls.breakdown`, `CalcBreakdownControl`) transforma cada célula nas seções
    que a janela desenha: as linhas de texto do `breakdown` (base, increased, more, total) e a tabela de modificadores
    de `modDB:Tabulate`, cada linha com o modificador, o `source` (`Item:<id>:<nome>`, `Tree:<nó>`, `Skill:...`,
    `Base`, `Config`, `Quest`...) e o valor avaliado. O controle é um objeto de tela; a ponte o devolve ao repouso
    depois de cada número, também em erro.
  - O detalhamento por fonte que a dica do PoB2 usa (`Combine` filtrado por tipo de fonte) não fecha com o total em
    alguns casos: arquiva linhas sob outra fonte. Por isso as somas por fonte (`by_kind`) são feitas das próprias
    linhas que o PoB2 listou, e o total ao lado vem do agregado que o cálculo usa (`ModStore:Sum` e `More`).
  - O EHP só tem fórmula (o PoB2 não lista fontes dele). O multiplicador de crítico não tem linha de barra lateral com
    fontes; vem da linha "Crit Multiplier" da caixa `Crit` da aba Calcs. O dano é o `TotalDPS` da skill principal, com
    a caixa "Skill Hit Damage" (`HitDamage`).
  - Para (A): o PoB2 marca linha de item não lida (`modLine.extra` ou sem `modList`; `Item.lua` deixa de fora a linha
    inteira quando há `extra`), linha de passiva não lida (`mod.list`/`mod.extra`, mesma regra em `PassiveTree.lua`)
    e o que o cálculo manteve (`env.player.itemList`, `env.flasks`, `env.charms`, `env.weaponSet`). Item de base que
    ele não conhece é descartado na carga e o slot fica vazio: só a comparação com o XML da revisão acha esse caso.
- **Decisão:**
  1. `list_not_calculated` e `explain_stat` no grupo `plan` (`tools/plan-origin.cjs`), só de leitura; Lua novo em
     `pob/lua/copilot_origin.lua`, carregado depois do `copilot_bridge.lua` e reaproveitando dele, por
     `lodestar_copilot_shared`, a leitura de linhas não lidas do relatório do planejador (D39), o relatório de Custom
     Modifiers dos cenários (D35) e as gemas não reconhecidas. Do snapshot vêm `unrecognized_gems`, os grupos que o
     PoB2 não manteve e as recompensas de quest (D36). Nada é duplicado.
  2. Três graus: `missing` (fora por inteiro, primeiro e com aviso), `line` (uma linha não lida) e `inactive` (fora
     pelo estado da build). `complete` é sempre `false` e `not_covered` diz o que a conferência não vê, porque uma
     linha que o PoB2 leu pode mesmo assim não ter efeito.
  3. `explain_stat` não refaz fórmula: devolve as seções do PoB2, separa `BASE`, `INC`, `MORE`, `OVERRIDE` e `FLAG`
     como ele, e põe ao lado de cada tabela o total do PoB2 e `matches`. Onde o PoB2 não dá origem, `sourced: false`
     ou `available: false` com o motivo; a tela e o agente dizem isso e não completam.
  4. Tela na aba Números: bloco "Não calculado" e cada número explicável como botão (teclado: Tab e Enter) que abre
     uma gaveta com a origem. Textos pela tela, em pt-BR e en (D21).
- **Prova automatizada:** `test:copilot-origin-engine` confere, no PoB2 real, que toda tabela de modificadores de
  todos os 15 números fecha com o total do PoB2 (mais de 60 tabelas na Deadeye); que vida e mana são base × increased
  × more dos totais e dão o número da build; que espírito é a soma; que cada resistência é a soma das tabelas `BASE`
  menos o que passa do teto; que um elmo com base inventada sai como `ITEM_NOT_LOADED` (e a build tem mesmo menos
  escudo); e que nada muda no PoB2 nem nas revisões. `test:copilot-origin` cobre o resto com motor falso.
- **Números cobertos e de fora:** dano da skill principal (hit DPS), velocidade, chance e multiplicador de crítico,
  vida, escudo, mana, espírito, EHP (só fórmula), armadura, evasão e as quatro resistências. Ficam sem origem na tela:
  DPS contínuo, dano médio, velocidade de movimento, bloqueio, regenerações e golpe máximo por tipo. O "DPS combinado"
  abre a origem do hit DPS e diz que o destaque é outro campo.
- **Desconhecido:** se a decomposição muda de forma no PoB2 0.27.0 (testado só na 0.26.0; a ferramenta devolve
  `POB_VERSION` se o controle ou as funções sumirem). Em build do planejador, o que ficou em `left_out` na importação
  não é guardado com a build e não entra na lista (vai em `not_covered`).

## D46: Limite de chamadas de ferramenta: 40 por resposta, o modelo avisado, e o claude-code encerrado só quando o modelo insiste, com uma resposta final sem ferramentas (feita na branch `gucarvalho19/limite-ferramentas`, 2026-12-29; merge na `main` depende do usuário)

- **Problema (observado no log de um turno real, provedor claude-code):** 24 chamadas atendidas
  (`maxToolSteps: 24`) e as seguintes recusadas com `STEP_LIMIT`. Na 28ª, o provedor encerrou o CLI
  (`callCount > maxToolSteps + 3`), 1,8 s depois da 24ª, antes de o modelo ler as recusas: o jogador ficou só com
  "[Parei aqui: limite de chamadas de ferramenta desta resposta.]". Em outro turno, o modelo parou em 27, leu o aviso e
  respondeu.
- **Ordem dos eventos no CLI real (observado, Claude Code 2.1.358, haiku, uma ferramenta falsa, limite 3):**
  - As chamadas MCP de uma mensagem do modelo rodam uma depois da outra, cada uma logo depois do evento `assistant` do
    seu bloco, e já começam enquanto a mensagem ainda chega. O `tool_result` de cada uma sai no stdout (`user`) antes
    da chamada seguinte: um `tool_result` com `STEP_LIMIT` não serve de sinal, porque a próxima chamada do mesmo lote
    chega 1 ms depois dele.
  - O `message_start` da mensagem seguinte só sai depois do último resultado do lote (760 ms depois da última recusa,
    na medição), e vem antes de qualquer chamada dela (de 83 a 130 ms antes da primeira).
  - A chamada MCP traz `_meta["claudecode/toolUseId"]`; não foi preciso usá-lo.
  - Com o prompt de sistema do app, o haiku parou no aviso nas duas vezes em que a pergunta mandava insistir. Com um
    prompt de teste que manda repetir, insistiu.
- **Decisão (ordem do dono):**
  1. claude-code: o CLI só é encerrado quando uma chamada recusada chega numa mensagem do modelo que começou
     (`message_start`) depois da primeira recusa. Um lote de qualquer tamanho que cruze o limite numa mensagem só não
     encerra. Saiu a conta `maxToolSteps + 3`; o tempo limite do turno continua valendo para tudo.
  2. Encerrado assim, o provedor roda o CLI mais uma vez sem ferramentas (sem `--mcp-config`, com as mesmas flags de
     isolamento, o mesmo cancelamento e o mesmo tempo do turno), com a conversa, a mensagem do jogador e o que o turno
     já levantou, e pede a conclusão e o que faltou. O status da mensagem continua `step_limit`. Se essa passada
     falhar, o texto diz que o jogador pode pedir para continuar na mesma conversa.
  3. `limits.maxToolSteps` passa de 24 para 40. Nos três provedores o modelo lê o total (`tool_call_limit` no
     `<app_context>` da mensagem, que não é salvo) e, quando restam poucas (um quinto do limite, no mínimo 3; com 40,
     a partir de 8), cada resultado diz quantas faltam. O aviso vai só no texto que o modelo lê: a tela e o resultado
     salvo na conversa ficam sem ele.
- **Prova:** `test:copilot-agent` com o CLI falso na ordem acima: lote de 8 contra limite 3 sem encerrar (falha antes
  da correção, com o jogador lendo só o "[Parei aqui]"), modelo que insiste encerrado e concluído pela passada final,
  passada final que falha, cancelamento e tempo do turno durante ela, e o aviso fora dos eventos e da conversa salva.
  `test:copilot-agent-limit-live` (opcional, CLI real, haiku): lote de 6 contra limite 3 com o CLI intacto e a
  conclusão; modelo que insiste encerrado, passada final com 0 ferramentas e sem MCP, e a conclusão. Numa das rodadas
  o modelo leu `tool_call_limit` e pediu só 3.
- **Desconhecido:** uma versão do CLI que deixe de mandar `message_start` no stream (vem com
  `--include-partial-messages`): ninguém seria encerrado, e um modelo que insiste só pararia no tempo limite do turno.
