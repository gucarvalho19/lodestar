# Copiloto: núcleo, ferramentas de build e de plano

Estado em 2026-12-14 (branch `gucarvalho19/copilot-core`). O núcleo transforma o PoB2 headless herdado do Guia
(`main/src/pob/`) em ferramentas que um agente de IA chama. Os números de dano e defesa vêm sempre do motor do PoB2, nunca
do modelo. Medições e paridade estão em [`poc-relatorio.md`](poc-relatorio.md). Catálogo de jogo e preços (grupos
`knowledge` e `market`) estão em [`dados.md`](dados.md); as ferramentas de plano (otimização, diagnóstico, plano de
progressão e exportação para o planner do jogo) estão em [Ferramentas de plano](#ferramentas-de-plano-grupo-plan).

## Peças

| Arquivo | O que faz |
|---|---|
| `main/src/copilot/index.cjs` | `createCopilot({ dataDir, pobPath, log, extraServices, groups, engineOptions, knowledge, wiki, market, fetchImpl, league, cx })` devolve `{ engine, toolbox, services, store, dataDir, shutdown }`. Registra os serviços `engine`, `store`, `knowledge`, `wiki`, `market` e `craft` (os três últimos desligáveis com `false`; `wiki` é a consulta à poe2wiki.net do grupo `knowledge`, [`dados.md`](dados.md)); `cx` é a bolsa oficial (instância ou getter), que entra no mercado como segunda fonte. Node puro (sem `require('electron')`); `defaultDataDir()` para CLI e MCP. O app não chama isto direto: usa `app-host.cjs` ([`integracao-ui.md`](integracao-ui.md)). |
| `main/src/copilot/errors.cjs` | `CopilotError(code, message, details)` e os códigos (`INVALID_ARGS`, `UNKNOWN_TOOL`, `UNAVAILABLE`, `NOT_FOUND`, `TIMEOUT`, `CANCELLED`, `POB_NOT_CONFIGURED`, `ENGINE_ERROR`, `NO_BUILD_LOADED`, `IMPORT_FAILED`, `ITEM_PARSE_FAILED`, `CONFLICT`, `INTERNAL`; mais os da voz e dos provedores: `DISABLED`, `INVALID_INPUT`, `AUTH`, `RATE_LIMITED`, `ABORTED`, `PROVIDER_ERROR`). É o único `CopilotError`: conhecimento, mercado, agente e voz usam este. |
| `main/src/copilot/tools/registry.cjs` | `createToolbox({ groups, services, log })`: `list()`, `call(name, args, { timeoutMs, signal })`. Valida o JSON Schema de entrada, aplica timeout, nunca lança (devolve `{ ok, data, duration_ms }` ou `{ ok: false, code, error, details, duration_ms }`) e registra a duração. Grupos opcionais `knowledge`, `market`, `plan`, `notes`, `craft` são carregados de `tools/<nome>-tools.cjs` se existirem. |
| `main/src/copilot/tools/build-tools.cjs` | As 25 ferramentas de build (tabela abaixo). |
| `main/src/copilot/tools/plan-tools.cjs` | As 16 ferramentas de plano (grupo `plan`): esquemas e ligação com `optimize/` e `planner/`. As de análise ficam em arquivos próprios, carregados por este: `plan-scale.cjs` (D42), `plan-reference.cjs` (D43), `plan-audit.cjs` (D44) e `plan-origin.cjs` (D45). |
| `main/src/copilot/tools/notes-tools.cjs`, `main/src/copilot/notes/notes.cjs` | As 4 ferramentas de notas (grupo `notes`) e o serviço `notes`: as notas do jogador, a memória entre conversas ([Notas do jogador](#notas-do-jogador-grupo-notes)). |
| `main/src/copilot/optimize/*.cjs` | Buscas limitadas e diagnóstico: `supports.cjs`, `passives.cjs`, `upgrades.cjs`, `diagnose.cjs`, `common.cjs` (objetivos, variações, avisos comparativos, relatório da busca). |
| `main/src/copilot/planner/*.cjs` | Plano de progressão (`progression.cjs`, `plan-store.cjs`) e exportação/gravação do arquivo `.build` do planner do jogo (`build-planner.cjs`). |
| `main/src/copilot/engine/engine.cjs` | `createEngine(...)`: builds e revisões no data dir, build ativa, fila (uma chamada por vez), caminho do PoB2, contextos de simulação, cache de snapshots. |
| `main/src/copilot/engine/host-handlers.cjs` | Métodos `copilot_*` que rodam dentro do processo do PoB (sessão com overrides de configuração, lista de métodos do `bridge.lua` permitidos, chamadas a `copilot_bridge.lua`). `LUA_MUTATING` lista as operações que mexem na build carregada: depois delas o host descarrega a build, e a próxima chamada a recarrega do XML salvo. |
| `main/src/pob/lua/copilot_bridge.lua` | Operações Lua novas: aplicar configuração, resumo da árvore, achar nós, simular passivas, normalizar item, trocar gema, stats do próprio PoB (paridade), memória Lua; e, para o grupo `plan`, `support_search`, `passive_search`, `plan_data`, `export_build_planner` e `export_build_planner_convert`. O `bridge.lua` herdado não foi tocado. |
| `main/src/pob/pob-host-process.cjs` | Único arquivo herdado alterado: 7 linhas marcadas ("Lodestar copilot hook") que juntam os métodos `copilot_*` aos HANDLERS. Manter em merges do upstream. |
| `main/src/copilot/engine/xml.cjs`, `metrics.cjs` | XML do PoB (código de exportação, `PlayerStat`, Configuration, gravar item num slot) e leitura das métricas cruas do PoB. |
| `main/src/copilot/store/*.cjs` | Arquivos JSON com escrita atômica e o armazenamento de builds. |
| `main/src/copilot/mcp/server.cjs` | `createMcpServer(toolbox)` (sem transporte) e servidor stdio (`npm run copilot:mcp`). |
| `scripts/copilot.mjs` | CLI (`npm run copilot -- <comando>`). |

## Dados no disco

Tudo em `<dataDir>/copilot/` (no app, `dataDir` é o `userData`; CLI e MCP usam `LODESTAR_COPILOT_DATA`, depois
`GDE_USER_DATA`, depois `%APPDATA%/<name do package.json>`):

```
copilot/
  config.json                 caminho do PoB2 salvo, build ativa, configuração de simulação
  builds/<id>/meta.json       nome, classe, ascendência, nível, origem, lista de revisões (sha256, data, motivo, rótulo)
  builds/<id>/r1.xml, r2.xml  uma cópia do XML por revisão; revisões nunca são sobrescritas
  plans/plan-<build>-<n>.json planos de progressão (create/update_progression_plan), com histórico das mudanças
  notes/player.json           notas do jogador (valem para toda build)
  notes/builds/<id>.json      notas de uma build (o mesmo id de builds/<id>/)
  planner-backups/            cópia de um .build do jogo antes de save_build_planner_file sobrescrevê-lo
  pob-worker/                 pasta de trabalho do processo do PoB2
```

Dentro do app a lista de builds e a build ativa são as do Upgrader PoB2 (`docs/decisoes.md` D13): `builds/<id>/` usa
o id do perfil do Upgrader e guarda só as revisões (cópias de trabalho), e `config.json` não guarda a build ativa. O
motor recebe isso como uma "fonte de builds" (`createEngine({ buildSource })`, `engine/build-source.cjs`); a CLI e o
MCP não passam fonte e usam o cadastro descrito acima.

Nada sai da máquina: não há telemetria. A única rede é baixar uma build quando o usuário passa um link (pobb.in,
poe2db, pastebin, rentry), uma vez, pelo `import-net.cjs` herdado (User-Agent do Lodestar). Dentro do app, os links que
só a janela de página lê passam pelo importador do app (abaixo). Links do poe.ninja (personagem e PoB) são recusados
antes de qualquer pedido (`docs/decisoes.md` D24).

## Caminho do PoB2

Ordem: argumento (`pobPath`, string ou função que devolve a configuração atual do app), `config.json` do copiloto
(`set-pob`/`setPobPath`), `LODESTAR_POB_PATH`, descoberta automática (`pob-discovery.cjs`). Sem nenhum válido, as
ferramentas que precisam do motor devolvem `POB_NOT_CONFIGURED` com as tentativas; `import_build` ainda salva a build e avisa
que ela não foi validada.

## Contextos de simulação

| Contexto | Inimigo |
|---|---|
| `MAP` (padrão) | preset do `bridge.lua`: não é chefe, nível 82, resistências 40/40/40/20 |
| `BOSS` | preset do `bridge.lua`: chefe padrão, nível 84, resistências 50/50/50/30 |
| `BUILD` | a aba Configuration da própria build; chaves ausentes voltam ao padrão do PoB (que trata o inimigo como chefe Pinnacle) |

Por cima do contexto: `boss` (None/Boss/Pinnacle/Uber), `enemy_level`, `enemy_resists` e `pob_config` (entradas cruas da aba
Configuration pelo nome da variável do PoB; `null` remove). Todo resultado traz `assumptions` com o inimigo efetivo.
Só `BUILD` reproduz os números que o PoB2 mostra ao abrir o arquivo (ver relatório).

## Convenções dos resultados

- Toda resposta com números traz `source` (versão do PoB2), `as_of` (ISO 8601), `assumptions` e `warnings`.
- `warnings` são textos `CÓDIGO: detalhe` (ex.: `RESIST_BELOW_CAP`, `RES_CAP_LOST`, `ATTRIBUTE_REQUIREMENT_UNMET`,
  `SLOT_INCOMPATIBLE`, `DIFFERENT_MAIN_SKILL`, `NODE_UNRESOLVED`).
- Deltas: `{ field, label, before, after, abs, pct, direction }`, só campos que mudaram; `primary` é a métrica de DPS que o
  PoB usa na barra lateral (escolhida pelo `pob-verdict.cjs` herdado: `CombinedDPS`, `FullDPS`, `Minion.CombinedDPS`...).
- Referência de build: id, nome exato ou prefixo único (`CONFLICT` se ambíguo). Sem build, a ferramenta usa a ativa.

## Ferramentas (grupo `build`)

| Ferramenta | Entrada principal | Saída / efeito |
|---|---|---|
| `import_build` | `input` (código, XML ou link; no app também Mobalytics e PoE Vault com PoB; poe.ninja recusado, D24), ou `files` / `zip_base64` com o arquivo `.build` do planejador do jogo (D39; `level?`, `class?`, `spare_attribute?`), `name?`, `activate?`, `role?` (`reference` ou `character`, D40), `update?` (build a atualizar: o conteúdo vira revisão nova na ponta da principal; só código, XML ou link) | salva como r1 (ou, no app, atualiza a build do mesmo link), valida no PoB2, ativa; com `update`, `updated` diz a revisão nova e a anterior; `import_outcome` e resumo com DPS, vida, ES, EHP |
| `list_build_stages` | `build?`, `level?`, `numbers?` | estágios de uma build que veio de arquivos do planejador do jogo (D39), em ordem, cada um com a revisão e o nível; com `level`, o estágio do personagem (`at`) e o próximo (`next`); com `numbers`, os números do PoB2 de cada estágio |
| `list_builds` | — | builds salvas, qual está ativa e o `role` de cada uma (D40) |
| `load_build` | `build`, `revision?` | torna ativa e carrega no PoB2 |
| `rename_build` | `build`, `name` | muda só o nome mostrado |
| `set_build_role` | `build`, `role` (`reference`, `character` ou `none`) | diz o que a build é para o jogador (D40): a referência ou o personagem dele; uma build por papel, e `role_taken_from` diz quem perdeu o papel |
| `delete_build` | `build` | apaga a build, as revisões e os experimentos dela (pede confirmação no chat; as notas ficam) |
| `export_build` | `build?`, `revision?`, `format` (code/xml/both) | código de importação do PoB2 e/ou XML |
| `get_build_summary` | `build?`, `revision?`, `include_notables?` | classe, nível, skill principal, grupos de gemas, itens por slot, árvore (keystones, notáveis, ascendência, pontos), sets e loadouts |
| `calc_stats` | `build?`, `revision?` | ataque, defesa, recursos, atributos, requisitos não cumpridos |
| `get_defenses` | `build?`, `revision?` | resistências com teto/overcap/falta, golpe máximo por tipo, EHP, reservas, mitigação, regeneração |
| `simulate_item` | `item_text` (Ctrl+C do jogo, em inglês), `slot?`, `build?`, `revision?` | por slot compatível: item substituído, antes/depois, deltas, veredito, avisos; `recommended_slot`. Não altera a build. |
| `compare_builds` | `a`, `b` (`{ build?, revision? }`) | resumos e deltas de b menos a, mesma configuração |
| `get_character_state` | `refresh_stats?` | blocos (build, equipamento, passivas, gemas, stats, configuração) com origem e data, e a lista do que é desconhecido |
| `get_simulation_config` | — | configuração atual e inimigo efetivo |
| `set_simulation_config` | `context?`, `boss?`, `enemy_level?`, `enemy_resists?`, `pob_config?`, `reset?` | nova configuração (vale para as chamadas seguintes) |
| `list_skills` | `build?`, `revision?` | grupos com índice, gemas com índice, nível e qualidade |
| `list_items` | `build?`, `revision?`, `include_text?` | itens equipados com mods implícitos e explícitos |
| `validate_build` | `build?`, `revision?` | problemas com severidade: atributos, resistências, slots vazios, reserva negativa, mana não sustentada, skill sem dano |
| `save_revision` | `build?`, `label?`, `code?`/`xml?` | nova revisão (checkpoint ou conteúdo exportado do PoB) |
| `list_revisions` | `build?` | revisões, mais nova primeiro |
| `restore_revision` | `build?`, `revision`, `label?` | nova revisão com o conteúdo da antiga (o histórico fica) |
| `simulate_passives` | `build?`, `allocate?`, `deallocate?` (id ou nome exato) | caminho mais curto do PoB, pontos, deltas. Não altera a build. |
| `simulate_gem_swap` | `build?`, `group`, `gem_index?`, `new_gem`, `level?`, `quality?` | troca (ou acrescenta) uma gema e devolve os deltas. Não altera a build. |
| `equip_item` | `item_text`, `slot?`, `build?`, `label?` | grava o item como nova revisão, depois de o PoB2 carregá-la com o item no lugar; deltas contra a revisão anterior |
| `apply_quest_rewards` | `build?`, `save?`, `label?` | build de antes do PoB2 0.27.0 (aviso `QUEST_REWARDS_NOT_ALLOCATED`): mede antes e depois de aplicar as recompensas de quest da campanha; com `save: true` grava como revisão nova (motivo `quest_rewards`; D36) |
| `get_engine_status` | — | caminho e versão do PoB2 (ou o motivo de não estar configurado), build ativa, configuração, processo |

### Opcionais

- Feitas: `simulate_passives`, `simulate_gem_swap`, `equip_item`.
- `optimize_supports` saiu na segunda rodada, no grupo `plan`, e não por cima de `simulate_gem_swap`: a busca roda dentro do
  PoB2 com a calculadora rápida do próprio PoB (a mesma do ordenador de gemas da aba Skills), ~6 ms por candidata em vez
  de ~0,4 s, e a compatibilidade vem do PoB (`canGrantedEffectSupportActiveSkill`), não de tags.

### Limites conhecidos

- Itens só em inglês (o parser do PoB2 só lê o cliente em inglês); texto em outra língua devolve `ITEM_PARSE_FAILED` com
  `reason: UNSUPPORTED_GAME_LANGUAGE`.
- `equip_item` não grava joias em sockets da árvore. `simulate_passives` não escolhe atributo de nós de atributo nem
  pontos de weapon set; usa a árvore ativa.
- As ferramentas usam o item set, tree set e loadout ativos da build; trocar de set não está exposto.
- Links de Mobalytics e PoE Vault precisam do importador do app (`engineOptions.importer`); na CLI e no MCP devolvem
  `UNAVAILABLE` (cole o código do PoB). Maxroll não tem PoB para importar em lugar nenhum.
- Links do poe.ninja, de personagem (`/poe2/profile/...`, `/poe2/builds/.../character/...`) ou de PoB (`/poe2/pob/...`),
  são recusados pelo motor antes de qualquer pedido, no app, na CLI e no MCP: `IMPORT_FAILED` com
  `details.reason: 'ninja-link'` e `details.kind` `ninja` ou `paste-ninja`. O poe.ninja declara esses endpoints internos,
  "not available for third-party use" (https://poe.ninja/docs/api; `docs/decisoes.md` D24). O jogador cola o código do
  PoB que a página oferece; a tela Studio mostra `cp.NINJA_LINK`.

### Importador do app (`site-importer.cjs`)

O `main.cjs` passa `importer: createSiteImporter()` ao `createCopilotHost`, que o repassa ao motor. Ele chama o
`importBuild` de `main/src/follow/follow-import.cjs` (os leitores da aba Minha build, sem alteração) e devolve o XML do
PoB que o leitor achou; o resto do `import_build` é o de sempre (validação no PoB2, perfil no Upgrader, D13).

| Link | Resultado |
|---|---|
| Personagem ou PoB do poe.ninja | não chega aqui: o motor recusa antes (`ninja-link`, D24); se chegasse, `unsupported` |
| Mobalytics (build pública ou de perfil) | importa se o guia traz código do PoB; senão `no-pob` |
| Guia do PoE Vault | importa se o guia traz link do pobb.in; senão `no-pob` |
| Maxroll (planner e guia), planner do PoE Vault | `no-pob`, sem nenhum pedido |

- **Só os sites do app.** O importador classifica o texto de novo com `classifyInput` (`import-input.cjs`, lista fechada
  de hosts, só https) e recusa o que não for desses tipos; os pedidos, o User-Agent e a janela são os dos leitores.
- **Erros** chegam como `CopilotError` com o código do leitor em `details.reason` e o tipo do link em `details.kind`
  (nunca o link, que traz conta e personagem). A mensagem é a da aba Minha build, no idioma do app.

  | `details.reason` | `code` |
  |---|---|
  | `not-found` | `NOT_FOUND` |
  | `cancelled` (janela fechada pelo jogador) | `CANCELLED` |
  | `wait` (mesmo link em menos de 30 s) | `RATE_LIMITED` |
  | `busy` (outra importação por site em andamento) | `CONFLICT` |
  | `blocked`, `network`, `invalid`, `no-pob`, `unsupported`, `error` | `IMPORT_FAILED` |
- **Janela.** Escondida; só aparece quando o site pede a verificação do Cloudflare, igual a Minha build.
- **O mesmo link de novo atualiza a build** (no app; `docs/decisoes.md` D14): casa pelo `sourceRef` do perfil na forma
  do `classifyInput`, só em arquivo que o app gravou em `pob-builds/`, e grava pelo `PobWorker.importCode`. A versão
  nova vira a revisão corrente (`reason: 'upgrader'`). `import_outcome` na resposta: `created`, `updated` ou
  `unchanged` (build igual à salva: nada é gravado). Código colado e arquivo sempre criam build nova; na CLI e no MCP
  o link repetido ainda cria outra.
- **poe.ninja fora (D24, 2026-12-18)**: o poe.ninja declara os endpoints de personagem e de PoB como internos
  (`dados.md`, seção do poe.ninja). O Copiloto não os chama mais; a aba Minha build, herdada do Guia, continua chamando.

## Ferramentas de plano (grupo `plan`)

Arquivo `main/src/copilot/tools/plan-tools.cjs`; o registro carrega o grupo se o arquivo existir. As ferramentas recebem
`knowledge` (catálogo de gemas) e `market` (preços) por `ctx.services` e funcionam sem eles: sem catálogo, o ranking de
suportes sai sem nome em português e sem tier; sem mercado, preços em moedas diferentes não são convertidos (aviso
`MARKET_UNAVAILABLE`). Nenhuma delas altera a build salva; só `save_build_planner_file` grava algo fora do data dir.

| Ferramenta | Entrada principal | Saída / efeito |
|---|---|---|
| `optimize_supports` | `build?`, `group?` (padrão: grupo da skill principal), `objective` (damage/defense/balanced), `max_candidates` (300), `max_supports` (5), `combos`, `top` (10), `time_limit_s` (20, máx. 90) | ranking de suportes compatíveis, um por família (a melhor tier; as outras contam em `other_tiers_evaluated`), com variação de dano e EHP, efeitos colaterais (mana, espírito, requisitos), avisos; contribuição de cada suporte atual; melhores pares entre os 5 primeiros; `search` |
| `suggest_passives` | `points` (1–40), `objective` (damage), `include_keystones` (false), `max_tradeoff_pct` (5; 100 desliga), `attribute?` (str/dex/int dos nós de atributo no caminho), `exclude?`, `max_candidates` (250), `small_reach` (2), `alternatives` (8), `verify_top` (6), `time_limit_s` (20) | passos gulosos (alvo, nós realmente alocados, pontos, ganho medido com o cálculo completo e o efeito em dano, EHP e golpe máximo; a estimativa rápida vem só como referência), total, alternativas do primeiro passo (também medidas), `strong_tradeoffs` (candidatos com ganho que derrubam dano, EHP ou golpe máximo além do limite, com o motivo), `not_covered`, `search` |
| `rank_upgrade_candidates` | `items` (1–20: `text`, `price?{amount,currency}`, `label?`, `slot?`), `budget?`, `currency?`, `league?`, `objective` (balanced), `time_limit_s` (90) | cada item simulado em todo slot compatível (fica o melhor), ranking pelo objetivo (NOT_VIABLE por último), preço convertido, ganho por unidade de moeda, dentro do orçamento, fronteira de Pareto (dano, defesa, custo; só itens viáveis que melhoram dano ou defesa em pelo menos 0,5%, porque manter o equipamento atual é um ponto de custo zero), itens que falharam |
| `rank_reference_changes` | `character?`, `character_revision?`, `reference?` (padrão: as builds com os papéis), `stage` (at/next) ou `reference_revision?`, `objective` (balanced), `kinds?` (item/gem/passive), `time_limit_s` (30, máx. 120) | cada diferença entre o personagem e a referência (item por espaço, gema ou grupo, bloco de passivas com custo e devolução) aplicada sozinha e medida numa sessão do PoB2: `ranking`, `blocked`, `worse`, `neutral`, `not_verified`, `not_measured`; os ganhos não se somam (`gains_additive: false`). `build-lab.md` §4.10 |
| `scale_stats` | `build?`, `revision?`, `objective` (both/damage/defense), `target_pct` (10), `lines?`, `only_lines` (false), `scenario?`, `time_limit_s` (20, máx. 60) | quanto de cada atributo a build precisa para ganhar a meta em dano e em defesa, medido no PoB2; tempo esgotado sai como parcial. Ver `build-lab.md` §4.9 |
| `audit_gear` | `build?`, `revision?`, `objective` (balanced), `time_limit_s` (20, máx. 90) | o que a build perde em dano, defesa e maior golpe sem cada peça equipada, com as causas; `upgrade_order` é regra prática, não prova de que trocar ajuda; o que o PoB2 não conta sai com `counted: false`. Ver §4.11 |
| `audit_passives` | `build?`, `revision?`, `objective` (balanced), `top` (40), `reinvest` (0, máx. 6) ou `refund?` (ids), `attribute?`, `max_units` (80), `time_limit_s` (20, máx. 90) | unidades que dá para devolver, da menor perda por ponto; sem mudança medida vai para `utility` (não verificado); com `reinvest` ou `refund`, a troca completa contra a build original. Ver §4.11 |
| `list_not_calculated` | `build?`, `revision?` | o que os números da build não incluem, por grau (`missing`, `line`, `inactive`), com lugar e motivo; a lista nunca é dada como completa. Ver §4.12 |
| `explain_stat` | `stat` ou `stats` (até 6), `build?`, `revision?`, `detail` (summary/full), `max_rows` (15) | a decomposição do próprio PoB2 para um número: fórmula, modificadores por fonte e totais; onde ele não dá origem, `available` ou `sourced` é falso. Ver §4.12 |
| `diagnose_build` | `build?`, `revision?` | problemas priorizados (severidade, depois tamanho), cada um com o número do PoB2, a base (`engine` ou `heuristic`) e uma sugestão curta; `not_checked` |
| `create_progression_plan` | `build?` (a build alvo), `objective`, `checkpoint_levels?` (12, 24, 36, 48, 60, 70, 80, 90 + nível alvo), `bonus_points?` (padrão: inferido da árvore), `title?`, `time_limit_s` (30) | plano salvo em `copilot/plans/`: checkpoints por nível com passivas novas em ordem, gemas e nível delas, atributos pedidos pelas gemas, prioridades de equipamento, origem de cada parte; ordem da ascendência; quanto vale cada notável/keystone |
| `get_progression_plan` | `plan?`, `build?`, `list?` | um plano (padrão: o mais novo da build ativa) ou a lista |
| `update_progression_plan` | `plan`, `title?`, `notes?`, `current_level?`, `checkpoints?[{index, done?, notes?}]`, `checkpoint_levels?`/`bonus_points?`/`objective?` | revisão nova do plano; mudar níveis, pontos bônus ou objetivo recalcula pelo motor na mesma revisão da build e mantém `done`/notas dos checkpoints que terminam no mesmo nível |
| `export_build_planner` | `build?`, `name?`, `author?`, `description?`, `tree_set?`, `skill_set?`, `item_set?`, `plan?`, `convert_tree?` (`latest` ou `0_5`...) | conteúdo `.build` gerado pelo exportador do próprio PoB2, nome de arquivo e caminho sugeridos, resumo, versão da árvore, avisos. Não grava nada. |
| `save_build_planner_file` | `content`, `file_name?`, `directory?`, `confirm` (obrigatório `true`), `overwrite?` | grava o arquivo na pasta BuildPlanner (escrita atômica); sem `confirm: true` recusa; arquivo existente sem `overwrite: true` dá `CONFLICT`; ao sobrescrever guarda cópia em `copilot/planner-backups/` |

### Como as buscas são limitadas

Toda resposta de busca traz `search` com: método, candidatos avaliados e considerados, se cortou (`truncated`), motivo de
parada, tempo usado e limite, `same_simulation_config: true` e a nota "best among the candidates evaluated ... not a global
optimum". Todas usam a configuração de simulação atual (`get_simulation_config`) e a mesma calculadora para base e
candidatos.

- `optimize_supports`: o PoB2 lista os suportes que servem para a skill ativa do grupo (descarta os que vêm de item ou da
  árvore e os já presentes). Com menos suportes que `max_supports`, cada candidato é acrescentado; com o grupo cheio,
  substitui o suporte atual que menos contribui (medido desligando cada um). Pula candidatos da mesma família de um suporte
  que fica no grupo (`skipped_same_family`). Cada candidata entra no nível que a regra de nível padrão de gema da build dá
  (`ProcessGemLevel` do PoB2, normalmente o máximo natural) e com a qualidade padrão da aba Skills.
  Avisos por candidato só para o que ele piora em relação à build atual (ex.: `SPIRIT_OVER_RESERVED` só se a reserva piora);
  `LINEAGE_SUPPORT` (suporte de linhagem, raro) e `ALSO_USED_IN` (gema já usada em outro grupo).
- `suggest_passives`: busca gulosa em duas fases por passo. (1) Estimativa rápida (calculadora do PoB com `addNodes`)
  para até `max_candidates` alvos (notáveis e keystones alcançáveis, e passivas pequenas a até `small_reach` pontos), com
  os nós que uma alocação real adicionaria: só o próprio nó quando um efeito de "salto" deixa alocá-lo sem conexão (joia
  From Nothing e parecidas: `node.intuitiveLeapLikesAffecting`), senão o caminho efetivo do PoB
  (`GetEffectiveAllocationPath`). (2) Os `verify_top` melhores pela estimativa (no primeiro passo, também as
  `alternatives`) são alocados de verdade, medidos com o cálculo completo do PoB2 e desfeitos com o undo da árvore do
  próprio PoB (`CreateUndoState`/`RestoreUndoState`); o passo fica com o melhor ganho medido por ponto realmente gasto.
  A estimativa só poda: todo número devolvido é medição completa, e `search.estimates_not_confirmed` conta as
  estimativas que a medição não confirmou. Para quando os pontos acabam, nada mais ajuda, nada cabe ou o tempo acaba.
  Keystones só entram como alvo com `include_keystones: true`. Todo candidato medido traz a variação de dano, de EHP e do
  pior golpe máximo entre os tipos de dano (`max_hit`); quem derruba qualquer um dos três em mais de
  `max_tradeoff_pct` (padrão 5%) nunca vira passo nem alternativa: vai para `strong_tradeoffs` com o motivo (se teve
  ganho no objetivo) e não ocupa a vaga de medição, então até `verify_top` candidatos a mais são medidos no lugar. Na
  Deadeye de teste, com objetivo dano e keystones liberadas, Chaos Inoculation (+8,3% de DPS) fica fora da sugestão por
  derrubar o EHP em 32,9% e o golpe máximo de fogo em 46,6%; com o limite em 100% ela volta a ser o primeiro passo.
  Um candidato que a estimativa põe abaixo dos `verify_top` primeiros não é medido. Fora da busca: escolha de atributo
  nó a nó, passivas de weapon set, joias, ascendência e efeitos de keystone que o PoB2 não transforma em número
  (`not_covered`).
  Por que (rodada 3, observado na Deadeye): o nó 23253 fica no raio de uma From Nothing; o PoB aloca só ele, mas o
  `node.path` lista 23253 + 15625. A estimativa somava os dois nós (+5,94% de EHP previstos contra +0,84% reais) e o passo
  cobrava 2 pontos por 1 nó. `simulate_passives` tinha o mesmo erro na contagem de pontos e também foi corrigido.
- `optimize_supports` e `rank_upgrade_candidates` não têm esse problema: a gema candidata entra na lista real de gemas
  do grupo (a calculadora rápida só reaproveita passivas e requisitos de itens, que não mudam), e o item é equipado de
  verdade com recálculo completo (transação herdada do Guia). Conferido na rodada 3: 80 de 80 linhas de suportes (5
  builds, objetivos dano e defesa, 8 melhores) iguais ao recálculo completo.
- `rank_upgrade_candidates`: usa a mesma simulação do `simulate_item`. `verdict` é o julgamento do price check para a troca
  (dano, resistências e requisitos com os pesos dele); `score_pct` e o ranking seguem o objetivo da ferramenta (balanced =
  média da variação de dano e de EHP). Quando discordam, a linha traz `VERDICT_DIFFERS` (ex.: anel que troca 19% de dano
  por 31% de EHP é downgrade no veredito e +6% balanced).

### Diagnóstico (`diagnose_build`)

Lê um snapshot do PoB2 (3–4 ms) e aplica regras. Base `engine` (o PoB2 calcula o número e o limite): atributo abaixo do
requisito (crítico), reserva acima do disponível (crítico), custo de mana acima do total (crítico), skill principal sem
dano, resistência abaixo do teto (alta se faltam ≥ 30, média se ≥ 10, baixa abaixo disso), resistência ao caos negativa,
regeneração + leech abaixo do gasto de mana por segundo, slot principal vazio (arma 1 e corpo: alta; mão secundária só sem
arma de duas mãos), gema que a versão do PoB2 não reconhece (alta; ver "PoB2 0.25.0 → 0.26.0"). Base `heuristic` (regra de bolso, não do jogo): golpe máximo de um tipo abaixo de 0,6 × a mediana dos
tipos, vida+ES abaixo de 4000 no nível 85+, 3000 no 70+, 1800 no 50+, e EHP menor que 1,25 × vida+ES (pouca mitigação).

### Plano de progressão

Observado (o motor calcula): a ordem das passivas é a da árvore alvo, andando a partir do início da classe e pegando a
cada vez o notável/keystone com maior valor por ponto de caminho (valor = perda de dano ou EHP ao tirá-lo da build pronta);
nós de atributo guardam a escolha da build (`attribute_choice`); gemas com o nível que o personagem alcança em cada
checkpoint e o requisito de atributo correspondente (`calcLib.getGemStatRequirement`, mesma regra do PoB2).

Inferido (regra do Lodestar, marcado em `provenance.heuristic`): pontos por nível = nível − 1 + pontos de missão, com os
pontos de missão crescendo linearmente até o fim da campanha (nível 65); quando não informados, os pontos de missão são o
que a árvore alvo usa além de nível − 1. Fases: campanha até 64, mapas iniciais até 84, endgame depois. Prioridades de
equipamento vêm do diagnóstico da build alvo e dos itens dela.

Desconhecido / fora do plano (`provenance.not_covered`): quando cada gema de suporte fica disponível no jogo, pontos de
ascendência por fase, itens de campanha, custo de respec, pontos de weapon set (aparecem na ordem, mas não gastam pontos
do orçamento principal).

### Exportação para o planner do jogo

Formato (observado em https://www.pathofexile.com/developer/docs/game, "Build Planner", versão 1 marcada como
experimental): arquivo JSON `.build` com `name`, `author?`, `description?`, `ascendancy?`, `passives` (id do
`PassiveSkills`, como `lightning14`, com `level_interval`, `weapon_set` e `additional_text` opcionais), `skills` (id do
`BaseItemTypes`, `support_skills`) e `inventory_slots`. O jogo observa a pasta `Documents/My Games/Path of Exile 2/
BuildPlanner`. Gemas meta não são suportadas.

Exportador (observado no PoB2 0.25.0 e no 0.26.0, em que o arquivo é idêntico; `Modules/BuildExportPoE2.lua`, PR #2432):
`M.Export(build, metadata, selection)` gera
o JSON de um loadout (um tree set, um skill set, um item set); nível e qualidade das gemas vão em `additional_text`
("Level N, Q% Quality"); nome do arquivo `nome [versão da árvore].build`. O Lodestar chama esse módulo pelo motor
(`export_build_planner` em `copilot_bridge.lua`) e só acrescenta `level_interval` às passivas quando recebe um plano
(nível em que o checkpoint começa até 100).

Versão da árvore: o exportador escreve `node.stringId` como id do jogo. Observado nos dois PoB2:

| Árvore no PoB2 | Ids no arquivo (0.26.0) | No 0.25.0 | Fixtures |
|---|---|---|---|
| 0_1, 0_2, 0_3 | nenhum (os nós não têm `stringId`; o arquivo sai sem passivas, aviso `TREE_WITHOUT_GAME_IDS`) | igual | Titan, Minions |
| 0_4, 0_5 | ids do jogo (`lightning14`, `being_surrounded7`) | igual | Stormweaver, Deadeye, Witchhunter |
| 1_0 (`latest`) | ids do jogo (`lightning14`, `AscendancyRanger3Small6`) | o nome do nó (`Attack Speed`): aviso `PASSIVE_IDS_ARE_NAMES` | — |

O caso 1_0 do 0.25.0 é a issue
[PathOfBuilding-PoE2#2728](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/issues/2728): os 5422 nós de
`TreeData/1_0/tree.lua` tinham `stringId` igual ao nome. No 0.26.0 o mesmo arquivo traz os ids (observado: 5422 linhas
`stringId=`, nenhuma igual ao nome nas builds de teste convertidas; o estado da issue no GitHub não foi consultado). O
Copiloto continua contando os ids iguais ao nome e só avisa quando há algum, então o aviso some sozinho com o PoB2
atualizado e volta se uma versão futura repetir o problema; o texto manda atualizar o PoB2.
`convert_tree` aceita `latest` ou uma versão: converte a árvore com o `ConvertToVersion` do próprio PoB2 (nós que não
existem mais saem; o aviso `TREE_CONVERTED` diz quantos ficaram, ex.: Titan 137 → 132 para a 0_5) e só dentro da
exportação: o host descarrega a build depois e a build salva não muda (o teste real confere). Com o 0.26.0, `latest`
(1_0) é a árvore do jogo atual e já sai com ids; a conversão de uma build antiga para a 1_0 perde muitos nós (na
Deadeye, 15 de 120 ficaram), porque a árvore mudou.
Desconhecido: se o jogo aceita o arquivo (ids da 1_0 ou da 0_5); não há cliente do jogo nesta máquina para testar a
importação.

Gemas que o PoB2 não reconhece: o exportador do PoB2 (igual no 0.25.0 e no 0.26.0) lê `gemData.grantedEffect` de toda
gema que não é a habilidade ativa do grupo, e para com erro de Lua quando a gema não tem `gemData` (laço dos suportes em
`buildSkills`). Isso acontece com uma build salva com uma gema que a versão do PoB2 não tem mais (ver "PoB2 0.25.0 →
0.26.0"). O `copilot_bridge.lua` tira essas gemas da lista só durante a chamada, devolve a lista como estava e as
informa em `unrecognized_gems`, com o aviso `UNRECOGNIZED_GEMS_NOT_EXPORTED`. Elas não teriam id para ir ao arquivo.

Gravação: `save_build_planner_file` só grava com `confirm: true` (o agente pergunta ao jogador antes), nunca sobrescreve
sem `overwrite: true` (devolve `CONFLICT` com o caminho) e guarda cópia do arquivo antigo. Pasta padrão: a de documentos
do usuário (também as variantes do OneDrive) onde já existe `My Games/Path of Exile 2`; cria só a subpasta `BuildPlanner`
dentro dela e recusa (`UNAVAILABLE`) se a pasta do jogo não existe. `LODESTAR_BUILDPLANNER_DIR` troca a pasta (testes).
Inferido: gravar ali não é "mexer em arquivos do jogo" (regra 2 do CLAUDE.md), porque é a pasta de importação que a GGG
documenta e o arquivo é do jogador; a decisão formal fica para `docs/decisoes.md`.

### PoB2 0.25.0 → 0.26.0

Conferido em 2026-12-14 rodando as mesmas chamadas (as cinco fixtures, 19 chamadas por build) contra o 0.25.0
(extraído do zip portátil) e o 0.26.0 (`changelog.txt`: `VERSION[0.26.0][2026/12/14]`), e comparando os Lua das duas
pastas.

Observado:

- **Nenhuma ferramenta deixou de responder**, fora `export_build_planner` na Titan (erro de Lua do exportador do PoB2,
  corrigido do nosso lado como descrito acima). Importar XML e código, `calc_stats`, `get_defenses`, simulações de item,
  passiva e gema, `optimize_supports`, `suggest_passives`, `diagnose_build`, `create_progression_plan` e as exportações
  funcionam nas cinco builds.
- **Dados do jogo 1.0.** O 0.26.0 traz gemas, bases e modificadores novos (contagens em `dados.md`). Gemas mudaram de
  nome ou de família (`Blind II` → `Blinding Potency`, `Remnant Potency I` → `Remnant Potency`, `Projectile Acceleration
  III` → `Ballistics`; suportes de linhagem passam a ter a família do suporte comum, ex.: Rigwald's Ferocity na família
  Rapid Attacks) e bases de item foram renomeadas (`Data/RenamedBases_1_0.lua`; `Armoured Vest` aparece como `Adorned
  Coat`). O PoB2 resolve esses nomes ao carregar a build.
- **Números** (preset MAP; DPS é a métrica principal de cada build):

  | Fixture | DPS 0.25.0 → 0.26.0 | Vida / ES / EHP |
  |---|---|---|
  | Stormweaver | 64.845 → 115.937 | iguais |
  | Deadeye | 2.529.885 → 974.002 | vida igual; ES 1.918 → 1.895; EHP 48.037 → 47.701; espírito livre −91 → −193 |
  | Witchhunter | 106.137 → 240.179 (Full DPS; o DPS combinado foi de 102.517 para 107.552) | vida 1.833 → 1.821; EHP 32.210 → 32.147; nível 97 → 96 (a build usa nível automático) |
  | Minions | igual | iguais |
  | Titan | 87.104 → 85.940 | iguais |

- **Witchhunter, o salto do Full DPS.** O 0.26.0 soma ao Full DPS a ação de recarregar a besta ("Load Permafrost
  Bolts", 67.640) como se fosse um ataque com a arma (observado). Que o salto a partir do 0.25.0 vem daí é inferido:
  o 0.25.0 não foi medido de novo. O PoB2 0.27.0 corrigiu isso e o valor fica em 107.552; a causa e o experimento
  estão em `docs/decisoes.md` D36.
- **Deadeye, a maior diferença.** O suporte Rakiata's Flow contava +120% de dano no 0.25.0 e 0% no 0.26.0: o efeito
  dele em `Data/Skills/sup_dex.lua` trocou o stat `treat_enemy_resistances_as_negated_on_elemental_damage_hit_%_chance`
  por `empowered_skills_treat_enemy_resistances_as_negated_...` (inferido pelo nome do stat: o efeito passou a valer só
  para habilidades empoderadas). Além disso o nó 43082 (Acceleration,
  notável sem ligação na árvore 0_5, presente na lista de nós da build) deixa de estar alocado depois de carregar: 131
  nós em vez de 132. O mesmo acontece na Witchhunter com o nó 19722 (Thin Ice), e por isso o nível automático dela cai
  de 97 para 96.
- **Titan: uma gema que sumiu.** A build tem `Lightning Penetration` (`gemId` do jogo
  `Metadata/Items/Gems/SupportGemLightningPenetration`, `variantId` `LightningPenetrationSupport`). No 0.26.0 esse id é
  de `Elemental Penetration`, com outro `variantId`, e o PoB2 fica com a gema sem dados e a mensagem "Unrecognised gem
  name 'Lightning Penetration'". Ela não conta nos números, e o Copiloto não dizia nada.
- **Árvore.** `Classes/PassiveSpec.lua` ganhou as passivas com variante (`variantRequirement`, só na árvore 1_0, 16
  ocorrências) e `TreeData/1_0/tree.lua` mudou (ids do jogo no lugar dos nomes). As árvores 0_1 a 0_5 são os mesmos
  arquivos.

Inferido: os nós 43082 e 19722 eram dados por um item da build (joia única com "Allocates ...") e a mudança está em
como o 0.26.0 trata esse item; a causa exata no Lua do PoB2 não foi isolada.

O que mudou no Copiloto por causa disso:

- Gema que o PoB2 não reconhece (`unrecognized_gems` em `copilot_bridge.lua`: gema sem `gemData` e sem
  `grantedEffect`): toda resposta que passa pelo `envelope` (as ferramentas de build e de plano) ganha o aviso
  `UNRECOGNIZED_GEMS: ...` com nome, grupo e posição; `list_skills` marca a gema com `unrecognized: true`;
  `validate_build` traz a issue `UNRECOGNIZED_GEM` (warning) e `diagnose_build` o problema `UNRECOGNIZED_GEM` (high).
- `export_build_planner` não quebra mais com essas gemas e as lista.
- Os testes com o motor deixaram de depender em silêncio da versão: `test:copilot-engine` tem os valores da Deadeye por
  versão do PoB2 (0.25.0 e 0.26.0) e avisa quando roda com uma versão sem linha; `test:copilot-plan-engine` confere a
  exportação pela relação entre as respostas (a gema fora do arquivo é a mesma que `list_skills` marca; aviso de ids
  iguais ao nome só quando há algum).

Desconhecido: se os números do 0.26.0 batem com o jogo 1.0 (não há cliente do jogo nesta máquina); o que uma versão
do PoB2 mais nova que a 0.26.0 muda. O backend diz quando a versão da pasta é mais nova do que as conferidas
(`get_engine_status`: `pob.tested`, `pob.tested_latest`, `pob.build_planner_export`, `pob_change`; lista em
`main/src/pob/pob-versions.cjs`; `docs/decisoes.md` D16); os avisos na tela ainda não existem.

### Tempos medidos (PoB2 0.25.0, esta máquina, 2026-12-14)

Faixas de 2–3 rodadas (amostras e teste real); a máquina tinha outros trabalhos rodando.

| Ferramenta | Titan | Stormweaver | Minions |
|---|---|---|---|
| `diagnose_build` | 4 ms | 3 ms | 4 ms |
| `optimize_supports` (padrões) | 1,8–2,5 s (258 candidatos) | 1,8 s (183) | 2,0 s (217) |
| `suggest_passives` 6 pontos, dano (com a medição completa da rodada 3) | ~8,9 s | ~9,5 s | — |
| `rank_upgrade_candidates` 5 itens | 1,5–2,9 s | 2,2 s | 1,6 s |
| `create_progression_plan` | 0,4–0,9 s | 0,4 s | 0,2 s |
| `export_build_planner` sem / com conversão | 9 ms / 0,14–1,1 s | 11–13 ms / 0,4 s | 8 ms / 0,3 s |

## Craft (grupo `craft`)

Decisão D19 (`docs/decisoes.md`). Arquivos `main/src/copilot/craft/craft.cjs` (serviço `services.craft`,
`createCraft({ dataDirs, knowledge, market, log })`), `main/src/copilot/craft/craft-engine.generated.cjs` (as regras) e
`main/src/copilot/tools/craft-tools.cjs`. Responde "qual a chance de sair X com esta moeda e quanto custa insistir".
Tudo é conta fechada (sem sorteio), local; a única rede é o preço dos materiais pelo serviço `market`.

| Ferramenta | O que faz |
|---|---|
| `get_craft_pool` | Modificadores que podem sair no próximo uso de uma moeda, com a chance de cada família e de cada tier, para uma classe de item, nível de item e estado do item. Filtro por texto (`query`, inglês ou português) ou lado; paginado. Serve também para achar o id da família. |
| `list_craft_materials` | Moedas, presságios, essências e ossos (`kind`): o que cada um faz, o preço de mercado e se a conta de chance cobre. Devolve também `not_covered`, a lista do que nenhuma ferramenta estima. |
| `estimate_craft_step` | Chance de um alvo (`target.mod`, com `min_tier` opcional) num uso; com `repeat: "until_hit"`, tentativas (média, mediana, percentil 90) e custo de insistir. Custo em Divine e Exalted, com `source` e `as_of` de cada preço. |

**De onde vêm as regras.** Do motor da aba Craft, `renderer/src/web/craft/craft-engine.ts`, que continua sendo a única
fonte. O main carrega a cópia gerada `craft-engine.generated.cjs` (`npm run craft:core`, que só tira os tipos; o
cabeçalho guarda o SHA-256 do fonte). `npm run build` regenera; `npm run test:copilot-craft` e
`node scripts/build-craft-core.mjs --check` falham se a cópia estiver velha. **Ao mudar o motor da aba Craft, rode
`npm run craft:core` e commite o arquivo gerado.** Não edite o gerado à mão.

**De onde vêm os dados.** Dos arquivos da aba Craft (`renderer/public/data/craft/`; no app empacotado,
`dist/lodestar/browser/data/craft`), coletados do poe2db.tw (`NOTICE.md`). Lidos do disco na primeira chamada.

**Pesos são estimativa.** O jogo não publica pesos. Toda resposta de `get_craft_pool` e `estimate_craft_step` leva:

- `weights_source`: "poe2db.tw, community estimate (data of 2026-12-10)" (a data é a do `index.json` dos dados);
- `weights_kind`: `community_estimate`, ou `uniform` nas 17 classes em que o poe2db não tem estimativa (todo tier
  que pode sair conta igual; a resposta diz isso no aviso `NO_WEIGHT_DATA`);
- `chance_uniform_pct`, `one_in_uniform`, `attempts_uniform` e `cost_uniform`: a mesma conta com pesos iguais,
  como medida de quanto o resultado depende da estimativa (só quando a classe tem peso estimado);
- `warnings`, sempre com `WEIGHTS_ARE_ESTIMATES` ou `NO_WEIGHT_DATA`.

**O que a conta cobre.** Um modificador sorteado por uso: Orb of Transmutation, Orb of Augmentation, Regal Orb, Exalted
Orb e Chaos Orb, nas versões normal, Greater e Perfect, com os presságios Sinistral/Dextral Exaltation,
Sinistral/Dextral Erasure e Whittling. O item é descrito por `item`: raridade, modificadores com nome (bloqueiam a
própria família e ocupam o lado) e contagem de prefixos e sufixos. No Chaos Orb a chance é a média exata sobre cada
modificador que ele pode remover. As regras de uso (raridade exigida, lado cheio, presságio incompatível) são conferidas
pelo próprio motor antes da conta.

**Repetir até acertar.** Distribuição geométrica: média `1/p`, mediana `ceil(ln 0,5 / ln(1−p))`, percentil 90
`ceil(ln 0,1 / ln(1−p))`.

| Moeda | `repeat: "until_hit"` |
|---|---|
| Transmutation | Exato. `reset: "new_base"` (padrão: uma base nova por tentativa; a base só entra no custo se o jogador informar `base_price_exalted`) ou `"annulment"` (um Orb of Annulment por tentativa errada). |
| Chaos | Aproximação declarada (`approximate: true`): usa a chance do primeiro uso em todos; o item muda a cada uso. |
| Exalted, Regal, Augmentation | `supported: false` com o motivo: depois de errar, o item tem um mod a mais. Só a chance de um uso. |

**O que não cobre.** Vaal, desecrate (ossos), Orb of Chance, Recombinator, catalisadores, Orb of Alchemy, Omen of
Greater Exaltation e rotas de vários passos: erro `NOT_MODELED`, sem número. Material sem cotação: custo `null` e
aviso `UNPRICED`; sem serviço de mercado, `NO_MARKET`. O Copiloto não busca preço de base no trade (D6).

**Avisos** (`warnings`, cada um começa pelo código): `WEIGHTS_ARE_ESTIMATES`, `NO_WEIGHT_DATA`, `UNKNOWN_WEIGHT`
(o alvo tem peso desconhecido nos dados), `ITEM_MODS_NOT_NAMED` (mods do item dados só por contagem),
`TIER_VALUES_DIFFER_FROM_POB2`, `UNPRICED`, `NO_MARKET`, `MARKET_ERROR`, `STALE_PRICES`, `CRAFT_CORE_STALE`.

**Conferência com o PoB2.** `estimate_craft_step` compara o texto de cada tier pedido com os mods de item do PoB2 do
jogador (mesmo lado, mesmo nível exigido, mesma frase sem os números; índice do serviço `knowledge`). Se os números
diferem, devolve os dois textos em `pob2_check.tiers_differing` e o aviso `TIER_VALUES_DIFFER_FROM_POB2`. Sem PoB2, a
conferência é pulada (`pob2_check.status: "unavailable"`). Observado com o PoB2 0.26.0: vida máxima em anel diverge em
4 dos 8 tiers; resistência a fogo em nenhum. A primeira chamada numa pasta de dados nova monta o índice do conhecimento
(cerca de 30 s nesta máquina; depois vem do cache em ~0,1 s).

**Erros:** `INVALID_ARGS` (classe ambígua com as opções em `details.options`; alvo ambíguo com
`details.candidates`; moeda que não cabe no item, com a regra do motor em `details.rule`), `NOT_FOUND` (classe, base,
modificador ou presságio), `NOT_MODELED`, `UNAVAILABLE` (dados ou regras ausentes na instalação).

**Limites conhecidos.** As regras são as do simulador herdado (escrito para a 0.5.x, com algumas regras da 1.0) e não
foram conferidas em jogo. Os dois defeitos herdados dos dados (valores de tier desatualizados e revelação do desecrate)
continuam pendentes: `docs/pesquisa/crafting-custo-de-mercado.md`. O item não é lido do texto colado: o modelo descreve
raridade e modificadores pelos argumentos.

**Testes:** `npm run test:copilot-craft` (`scripts/test-copilot-craft.mjs`; 30 testes sem PoB2, 31 com
`LODESTAR_POB_PATH`): cópia gerada em dia, chance igual à do motor e a 40.000 aplicações simuladas (Transmutation e
Chaos), referência uniforme, classe sem peso, repetição, custo com mercado falso, o que não é coberto, conferência com
o PoB2, as 60 classes. Sem rede.

## Notas do jogador (grupo `notes`)

Decisão D15 (`docs/decisoes.md`). Arquivos `main/src/copilot/notes/notes.cjs` (serviço `services.notes`) e
`main/src/copilot/tools/notes-tools.cjs`. É a memória do Copiloto entre conversas: notas curtas em dois escopos,
`player` (sobre o jogador, valem para toda build) e `build` (sobre uma build, pelo id). O agente já entrega ao modelo
as notas do jogador e as da build ativa em toda mensagem (`agente.md`, "Notas do jogador"); as ferramentas servem
para escrever e para ler as notas de outra build.

| Ferramenta | Entrada principal | Saída / efeito |
|---|---|---|
| `list_notes` | `scope?` (`all`, `player`, `build`; padrão `all`), `build?` | `player: { notes, chars }`, `build: { id, name, notes, chars }` (ou `null` sem build, com `scope: all`), `limits`, `source`, `as_of`. |
| `add_note` | `scope`, `text`, `build?` | Grava uma nota com origem `copilot`. `{ saved, note, usage: { notes, chars, limit_notes, limit_chars } }`; texto igual a uma nota existente não duplica (`duplicate: true`). |
| `update_note` | `id`, `text`, `build?` | Troca o texto; a origem passa a `copilot`. `{ updated, note, previous, usage }`. |
| `remove_note` | `id`, `build?` | Apaga. `{ removed, usage }` (a nota inteira volta, para desfazer). |

- **Nota:** `{ id, text, origin, created_at, updated_at, scope, build_id? }`. `origin` é `player` (o jogador escreveu na
  tela) ou `copilot` (gravada por ferramenta); vale para quem escreveu o texto atual.
- **Texto:** puro, uma linha. Quebras de linha, tabs e caracteres de controle viram um espaço.
- **Limites firmes:** 280 caracteres por nota; 20 notas e 2.000 caracteres somados por escopo. Estourar devolve
  `NOTE_TOO_LONG` (`details: { limit, length }`) ou `NOTES_FULL` (`details` com os limites e o que ficaria); nada é
  gravado e nada é cortado.
- **Build:** `build` aceita id ou nome, como nas outras ferramentas; sem ele, `scope: build` usa a build ativa
  (`NO_BUILD_LOADED` sem nenhuma). `update_note` e `remove_note` acham a nota pelo id: primeiro nas notas do jogador,
  depois nas da build ativa (ou da build passada em `build`).
- **Build que não existe mais:** as notas ficam no disco (`notes/builds/<id>.json`), mas as ferramentas respondem
  `NOT_FOUND` e elas não entram no contexto do modelo. A tela do app as lista como órfãs e pode apagá-las.
- **Confirmação:** pelo agente, `add_note` nunca pede; `update_note` e `remove_note` pedem só quando a nota é de
  origem `player` (a ferramenta exporta `confirm(args)`, lido pelo portão por `toolbox.confirmationFor`). Pela CLI e
  pelo MCP stdio não há portão nem confirmação, como nas outras ferramentas de escrita.
- **Arquivos:** escrita atômica e serializada por arquivo. Arquivo ilegível: aviso no log, o escopo lê como vazio
  (`unreadable: true` em `list_notes`) e a próxima gravação guarda o arquivo ruim como `<nome>.corrupt-<hora>`.
- **Fora do app:** as ferramentas existem na CLI e no MCP (são do toolbox). `--data-dir` e `LODESTAR_COPILOT_DATA`
  isolam as notas como isolam builds e conversas (`test:copilot-core`):

```
npm run copilot -- call add_note --json '{"scope":"player","text":"Joga SSF"}' --data-dir <pasta>
npm run copilot -- call list_notes --data-dir <pasta>
```

## CLI

```
npm run copilot -- tools
npm run copilot -- import --file scripts/fixtures/copilot/builds/ranger-deadeye.xml --pob <pasta do PoB2>
npm run copilot -- stats [--build deadeye] [--json]
npm run copilot -- simulate-item --file scripts/fixtures/copilot/items/anel-vida-resist.txt [--slot "Ring 1"]
npm run copilot -- compare deadeye titan@r1
npm run copilot -- call set_simulation_config --json '{"context":"BUILD"}'
npm run copilot -- set-pob <pasta do PoB2>
```

Opções globais: `--data-dir`, `--pob`, `--json`, `--verbose` (logs no stderr), `--timeout`. Código de saída: 0 ok, 1 a
ferramenta falhou, 2 uso errado. Também há `builds`, `status`, `load`, `defenses`, `summary`, `skills`, `items`,
`validate`, `revisions`, `export` e `mcp`.

## Servidor MCP

`npm run copilot:mcp` (ou `node main/src/copilot/mcp/server.cjs [--data-dir <dir>] [--pob <pasta do PoB2>] [--verbose]`)
sobe um servidor MCP por stdio com as mesmas ferramentas. stdout é só protocolo; logs vão para o stderr.

Claude Code (`.mcp.json` no projeto, ou `claude mcp add lodestar -- node <repo>/main/src/copilot/mcp/server.cjs --pob <pasta do PoB2>`):

```json
{
  "mcpServers": {
    "lodestar": {
      "command": "node",
      "args": ["<repo>/main/src/copilot/mcp/server.cjs", "--pob", "<pasta do PoB2>"]
    }
  }
}
```

Codex (`~/.codex/config.toml`):

```toml
[mcp_servers.lodestar]
command = "node"
args = ["<repo>/main/src/copilot/mcp/server.cjs", "--pob", "<pasta do PoB2>"]
```

No app empacotado o `runAsNode` está desligado (fuse do Electron), então o servidor stdio acima é para desenvolvimento ou
para quem tem o repositório. Para expor o MCP a partir do app, o integrador usa `createMcpServer(toolbox)` com outro
transporte.

## Integração no app (para o integrador)

```js
const { createCopilot } = require('./copilot/index.cjs');
const copilot = createCopilot({
  dataDir: app.getPath('userData'),
  pobPath: () => config.get().pob?.pobPath || '',   // segue a configuração atual do app
  log: (msg, meta) => logger.info(msg, meta),
  engineOptions: { importer: (input) => importPobCode(input) },  // links que só o app sabe ler
});
// copilot.toolbox.list() / copilot.toolbox.call(name, args); no before-quit: await copilot.shutdown()
```

Para as ferramentas de plano terem catálogo e preços, passe os serviços da frente de dados em `extraServices`
(`createCopilot({ ..., extraServices: { knowledge, market } })`); sem eles o grupo `plan` funciona degradado, como descrito
acima. A CLI e o servidor MCP ainda não fazem isso.

O engine sobe um processo do PoB2 só para ele (~1 GB de memória em uso contínuo, ver relatório). `engineOptions.worker`
aceita outro objeto com a interface do `PobWorker` (os métodos `copilot_*` já estão no host herdado), o que permitiria um
processo só. Não testado e com um porém conhecido: a sessão do copiloto carrega a build sem item set/tree set/loadout e
zera o preset que o upgrader escolheu no host (`state.itemSet`, `state.treeSet`, `state.loadout`). Compartilhar exige
guardar e restaurar esse estado, e as chamadas passariam a dividir a mesma fila.
