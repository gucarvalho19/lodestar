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
     se substituiria pelo app original. Trocar para o nosso repositório ou desligar até existir um.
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
- **Distribuição:** repositório **público** `gucarvalho19/lodestar`, para o updater baixar os nossos releases sem login.
  A troca para público é o último passo, depois da identidade e do updater, com confirmação do usuário.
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
    (D7 item 1) e `scripts/publish-release.ps1` ficam para a tarefa B.
