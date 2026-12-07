# Referência: Guia do Exilado (candidato a base do projeto)

- Repositório: https://github.com/zahduk/guia-do-exilado (licença **MIT**). Avaliado primeiro no commit `4cd54f7`
  (v0.7.0, 2026-12-05) e reavaliado em **v0.8.0**, commit `42e2ca28bd55f5601eb7b1cad9e6aff3970d79b7` (2026-12-06).
  Criado em 2026-11-27, 1 mantenedor. **Escolhido como base do projeto** (`../decisoes.md` D3).
- Clone local para consulta: `F:\IA\Trabalhos\guia-do-exilado-src\repo` (sem `npm install`). O que mudou de uma versão para
  outra está em "Novidades da v0.8.0", abaixo.
- Descrição: app gratuito para PoE2 em pt-BR/en: campanha, price check, regex, checagem de mapas, simulador de craft (beta),
  guias/builds, economia (poe.ninja), alarmes, notas, macros.
- Origem: fork reescrito do Exile-UI; incorpora/credita Exiled Exchange 2, poe.re, ExileLens e Path of Building Community
  (todos MIT; avisos em `NOTICE.md`, que precisam ser mantidos num fork).

## Stack
- Electron 45 (processo main em CommonJS `main/src/*.cjs`) + Angular 22 / TypeScript 6 no renderer (`renderer/src`),
  contratos de IPC tipados em `ipc/` (`types.ts`, `models.ts`).
- Win32 via `koffi` (FFI), sem módulo nativo compilado.
- Empacotamento: electron-builder (NSIS + portátil, x64), Electron fuses endurecidos (`runAsNode: false`, sem
  `NODE_OPTIONS`/inspect, criptografia de cookies).
- Update: GitHub Releases do próprio repo, confere tamanho + SHA-256 do GitHub (recusa sem SHA-256). Executável não assinado.
- Requisito de dev: Node.js 22+. Scripts: `npm run dev`, `npm run dist`, testes `npm run test:{craft,regex,lang,trade,upgrade,verdict,lootfilter,keys,worker}`
  e, desde a v0.8.0, `test:{tree,stash,layouts,items,anoints,pob-data,gems,obs,runes,log-paths}`. Nenhuma dependência nova
  no `package.json` na v0.8.0.
- Dados: `dataParser/` (importa de poe2db, ícones etc.) → `content/`.

## Módulos
Processo main (`main/src/`): `app/` (IPC, win32, updater, logs), `host-files/` (Client.txt watcher, caminhos do PoE),
`lootfilter/` (parser/escrita de `.filter`), `pob/` (host Lua do Path of Building: avaliação de item, "verdict", trader bridge),
`server/` (espelho do app para OBS via rrweb), `shortcuts/` (hotkeys, clipboard watch, chat, "one-press"), `trade/`
(cliente do trade + login oficial), `windowing/` (overlays, janela de preço, comparação, menus de regex/macro, tray).

Desde a v0.8.0 também: `anoints/` (busca de unções colada no jogo) e, em `windowing/`, `gems-window`, `tree-window` +
`tree-pan`, `stash-window`, `runes-window`, `layout-window`, `overlay-exclusive` (um overlay por vez), `overlay-drag`,
`game-place` (posição relativa à janela do jogo); `app/item-route.cjs` (decide para onde vai o item copiado) e
`pob/pob2-data.cjs` + `pob-build-data.cjs` (dados da build do PoB2).

Renderer (`renderer/src/web/`): alarms, anoints, background, builds, compare, craft, economy, gems, guides, i18n, item-check,
leveling, lootfilter, macros, map-check, notes, passive-tree, price-check (40 arquivos), runes, settings, shell, stash-prices,
stash-search, tools, ui, upgrader.
Parser de itens em `renderer/src/parser/` (multi-idioma, inclusive pt-BR do cliente do jogo).

## Postura em relação às regras da GGG (de `docs/POLITICAS_GGG.md` e `docs/SEGURANCA.md` do repo)
- Uma ação por tecla, sempre disparada pelo jogador (há teste: `test:keys`).
- Não lê memória, não injeta, **não captura a tela nem faz OCR**.
- Lê só: `Client.txt` (campanha), o item copiado com o PoE2 em foco, qual janela está em primeiro plano.
- Trade: login no site oficial dentro de uma janela do app (no estilo do Exiled Exchange 2); POESESSID fica numa sessão Electron
  isolada (`persist:ggg-trade`), cookies criptografados com DPAPI, enviados só ao site oficial; respeita os limites informados pelo site.
- Sem monetização (sem anúncios, assinatura ou pagamento); aviso de não afiliação com a GGG.

Hosts referenciados no código: pathofexile.com / br.pathofexile.com, web.poecdn.com, poe.ninja, pobb.in, poe2db.tw,
poe2wiki.net, craftofexile.com, github.com / api.github.com / raw.githubusercontent.com, um Worker próprio
(`guia-twitch-status.zahduk.workers.dev`, status da Twitch), Twitch, YouTube, Discord, livepix.gg.

## Novidades da v0.8.0 (7 commits, 2026-12-06; 567 arquivos, +20,6 mil linhas, sendo ~43% imagens de layouts)
Funcionalidades (das mensagens de commit, conferidas no código):
- **Layouts das áreas** sobre o jogo (Alt+L): 61 pastas de desenhos em `renderer/public/layouts` (5,8 MB, derivados das
  imagens do Exile-UI, MIT, já listado no `NOTICE.md`). Segue a área pelo `Client.txt`; o jogador compara com o minimapa.
- **Árvore passiva do PoB2 sobre o jogo** (Alt+T): verde = novo, branco = mantém, vermelho = sai. O desenho acompanha quando
  o jogador arrasta a árvore do jogo: `tree-pan.cjs` lê só a posição do cursor e o estado do botão, sem hook e sem enviar nada.
- **Preços do poe.ninja no baú** (segurar F7): posições dos slots vêm de uma tabela fixa (`renderer/public/data/stash-tabs.json`)
  escalada ao tamanho da janela do jogo. Adaptado do Stash-Ninja do Exile-UI.
- **Runas** (Alt+R): painel com preços das recompensas, posicionado por frações fixas da janela (a região que o Exile-UI usava
  para OCR), sem ler a tela. Dados de `dataParser/import-poe2db-runeshape.mjs` (poe2db).
- **Gemas**: a omnikey numa gema mostra os grupos da build do PoB2; numa gema bruta, os grupos do tipo dela. Clique numa
  opção cola a busca no jogo.
- **Instill/unções** em Ferramentas: conta as emoções pela omnikey; clique cola a busca no jogo.
- HUD em barra horizontal, overlays 10% maiores e ajustáveis até 200%, um overlay por vez, guias novos de endgame e farm,
  criador dos guias com YouTube/Twitch, espelho OBS reescrito.

O que isso muda em relação às regras da GGG (observado no código):
- **Continua sem captura de tela.** Só achamos `capturePage` em `main/src/app/snapshot.cjs`, que tira print das janelas do
  próprio app para testes visuais em desenvolvimento (`GDE_SNAPSHOT_DIR`).
- **Leituras novas do Win32** (`app/win32.cjs`): `GetClientRect`/`ClientToScreen`/`IsIconic` para posicionar overlays em
  frações da janela do jogo; `GetTopWindow`/`GetWindow` para a ordem das janelas do próprio app no OBS. Nenhuma escreve no jogo.
- **Teclas dos overlays sem `globalShortcut`** (`overlay-exclusive.cjs`): consulta o estado da tecla a cada 25 ms enquanto o
  overlay está aberto. O jogo continua recebendo a tecla. É leitura de teclado, não envio.
- **Colar busca no jogo** (`gems-window.cjs` `pasteSearch`, `anoints-ipc.cjs` `searchInGame`): um clique do jogador grava o
  texto no clipboard e envia **Ctrl+F e Ctrl+V**, conferindo o foco do jogo antes de cada tecla. É o mesmo par do menu F6
  que já existia. São dois toques para uma ação ("buscar"), disparados por clique, não por timer. Na leitura mais estrita da
  regra "uma ação por acionamento" isso é discutível; o Guia trata como uma ação.
- `main/src/trade/` (login no site e POESESSID) **não mudou** entre as duas versões. `README.md`, `NOTICE.md` e `docs/` do repo
  também não.
- Hosts novos no código: nenhum além de `web.poecdn.com` (já usado) e `127.0.0.1` (OBS).
- Dados de terceiros a conferir antes de redistribuir no fork: runas do poe2db e as tabelas de layout da stash.

## Comparação com o PoE2 MultiTool (resumo; detalhe no repositório privado `lodestar-docs`)
| Área | MultiTool | Guia do Exilado |
|---|---|---|
| Campanha/leveling | overlay 374 passos, marcação manual, Client.txt | avança sozinho pelo Client.txt, cronômetro, bônus por área |
| Price check | Ctrl+E, trade anônimo, recomendação por mediana/IQR | Ctrl+D / Ctrl+Alt+D, trade com login oficial, filtros montados |
| Regex | 5 builders + presets (Apply travado) | buscas prontas + menu rápido (F6), map-check |
| Crafting | simulador completo + Monte Carlo + custo de mercado | simulador (beta) |
| Economia | backend próprio (poe2mt.com), histórico 30 d, investimento/flip, stash tracker | poe.ninja, alarmes |
| Builds/PoB | planner web embutido + PoB headless via LuaJIT, import de personagem | host Lua do PoB (verdict/upgrader), guias e builds; v0.8.0: árvore do PoB2 sobre o jogo, grupos de gemas da build |
| Stash/runas | OCR + fingerprint de pixels (125 ms) para preços na stash, OCR de runas | v0.8.0: preços do poe.ninja no baú e painel de runas por posição fixa, sem ler a tela |
| Layouts de área | não tem | v0.8.0: desenhos dos layouts por área (Alt+L) |
| Loot filter | editor + tiering por economia + /itemfilter automático | parser/editor de `.filter` |
| Leitura de tela | OCR + OpenCV (Ritual, Runas, Well of Souls, loot) | **não faz** (por política) |
| Social | Trust/MT Coins, Service Board (backend + Discord) | não tem |
| Licença/online | guarda de conexão a cada 5 min, tiers pagos | grátis, sem backend obrigatório |
| Extras | roda de ações, whiteboard, mapa de teclado, Discord RPC | espelho para OBS, notas, macros |

## Ressalvas
- Projeto muito novo, mantenedor único, parcialmente feito com ajuda de IA (declarado no README): revisar e rodar os testes antes de confiar.
- Executável sem assinatura de código (SmartScreen).
