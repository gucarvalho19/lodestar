# Build Lab: como funciona e como testar

O Build Lab é o MVP do rumo novo do Lodestar (`docs/decisoes.md` D25): um aplicativo separado do jogo para planejar,
modificar, comparar e otimizar builds de Path of Exile 2 por conversa, em que o agente propõe hipóteses e o Path of
Building 2 calcula. Este documento descreve o que existe, onde está no código e como testar.

Regra que vale para tudo abaixo: **os números vêm do PoB2, nunca do modelo**. O agente escolhe o que testar e explica o
resultado; quem mede é o motor (`main/src/copilot/engine/engine.cjs`, sobre `main/src/pob/pob-worker.cjs`).

## 1. O que o MVP faz

| Capacidade | Onde |
|---|---|
| Importar build (código do PoB, XML, link de pobb.in, poe2db, pastebin, rentry, Mobalytics ou PoE Vault com PoB; link do poe.ninja é recusado, D24) | `import_build` (`tools/build-tools.cjs`) |
| Importar o arquivo do planejador do jogo (`.build`), vários de uma vez ou o `.zip` deles, como uma build com estágios (§4.7) | `import_build` (`files`, `zip_base64`), `list_build_stages`; `M.import_build_planner` em `copilot_bridge.lua` |
| Alterar a build por mudanças estruturadas e medir antes/depois | `apply_build_changes` (`tools/lab-tools.cjs`, `lab/lab.cjs`, `M.apply_changes` em `main/src/pob/lua/copilot_bridge.lua`) |
| Revisões que nunca são sobrescritas, em branches | `store/build-store.cjs` (`createBranch`, `switchBranch`, `deleteBranch`, `addRevision`) |
| Diff estrutural entre duas revisões | `diff_build_revisions` |
| Merge de branch, sempre recalculado | `merge_build_branch` |
| Campanha de experimento com candidatos isolados, fronteira de Pareto e finalistas | `run_experiment`, `get_experiment`, `cancel_experiment` |
| Guardar um candidato numa branch | `promote_experiment_candidate` |
| Telas geradas a partir do resultado das ferramentas | `ui/src/features/lab/` |
| "E se eu tivesse este efeito": modificadores hipotéticos lidos pelo PoB2, linha a linha (§9.1) | mudança `custom_modifiers` (`lab/lab.cjs`, `custom_mods` em `copilot_bridge.lua`) |
| Cenários com nome e matriz de cenários (§9.2) | `list_scenarios`, `save_scenario`, `delete_scenario`, `run_scenario_matrix`, `get_scenario_matrix` (`tools/lab-scenarios.cjs`, `lab/scenarios.cjs`) |
| Opções da Configuração do PoB2 para a build (§9.3) | `get_simulation_options` (`M.config_options`) |
| Build do zero (§9.4) | `list_build_classes`, `create_build` (`M.new_build`), mudanças `add_skill_group`, `remove_skill_group`, `set_ascendancy` |
| Progressão por marcos de nível (§9.5) | `simulate_progression` (`planner/milestones.cjs`, `M.milestone`) |

O que **não** entra no MVP (seção 6): sandbox de mecânicas além do que o PoB2 lê, banco de builds públicas, busca
evolutiva própria, benchmark do Jev, OAuth da GGG, automação do jogo.

## 2. Mudanças estruturadas

Uma mudança é um objeto com `type`. O agente nunca escreve XML.

| `type` | Campos |
|---|---|
| `allocate_passive`, `deallocate_passive` | `node` (id ou nome exato); ao alocar, o caminho mais curto vem junto e `attribute` (`str`, `dex`, `int`) escolhe o atributo dos nós de atributo do caminho |
| `set_gem` | `group`, `gem`, `gem_index` (omitir para adicionar), `level` (padrão: o maior que o personagem usa), `quality` |
| `remove_gem` | `group`, `gem_index` |
| `add_skill_group` | `gems` (a habilidade primeiro, depois os suportes; nome ou `{ gem, level, quality }`), `label`, `main` |
| `remove_skill_group` | `group` |
| `equip_item` | `item_text` (texto do jogo), `slot` |
| `unequip_item` | `slot` |
| `set_config` | `key` (variável da Configuração do PoB), `value` (`null` = padrão) |
| `set_level` | `level` |
| `set_main_skill` | `group` |
| `set_ascendancy` | `name` (uma ascendência da classe, ou `None`; os nós da anterior saem) |
| `custom_modifiers` | `lines` (modificadores **hipotéticos**, em inglês, como o jogo escreve), `mode` (`add`, `replace`, `clear`); ver §9.1 |

- A lista é aplicada inteira, na ordem, numa sessão do PoB2; o resultado traz cada mudança com `applied`, `skipped` ou
  `failed` e o motivo, pelo número dela na lista pedida (`index`; uma mudança que não resolve não ocupa posição no
  PoB2, mas mantém o seu número).
- `group` é o número que `list_skills` mostra: a posição do grupo na lista que o PoB2 calcula, a mesma de
  `calc_stats.full_dps`, `simulate_gem_swap` e `optimize_supports` (D35). Numa build importada o arquivo pode numerar
  diferente: o PoB2 junta o grupo dado por item ou passiva ao grupo do jogador com a mesma skill, cria os ataques
  padrão da arma e tira o grupo cuja fonte saiu. O grupo do arquivo que o PoB2 não calcula aparece no fim de
  `list_skills` com `loaded: false`, `index: 'file:N'` (posição no arquivo) e `not_loaded.reason` (`MERGED` com
  `merged_into`, `SOURCE_GONE` ou `DROPPED`). Mudança para `file:N` é recusada (`GROUP_NOT_LOADED`; `GROUP_REF_LOADED`
  com `use` quando aquela posição é calculada com outro número) e nunca vai para outro grupo: sem `save`, as outras
  mudanças da lista seguem com o aviso `CHANGE_UNRESOLVED`; com `save`, nada é gravado. O texto de cada mudança diz
  a skill que ela achou no grupo (`main skill = group 6 (Lightning Spear)`). Um grupo que o PoB2 guarda à parte
  porque o item que dava a skill saiu (`removed="true"` no arquivo) aparece como `SOURCE_GONE`, com `granted_by` e a
  skill concedida primeiro, como o PoB2 o devolve quando o item volta; ele não é grupo do conjunto no resumo nem no
  diff.
- Sem `save`, nada é gravado (é um "e se"). Com `save: true`, a build como o próprio PoB2 a grava
  (`build:SaveDB`) vira uma **revisão nova** na branch pedida, e é carregada de novo do arquivo para conferir os números
  (aviso `VERIFY_DRIFT` se o arquivo salvo não der o mesmo resultado).
- **Gravar é tudo ou nada** (`engine/change-rows.cjs`, D35). Com `save`, uma mudança que não resolve, que o PoB2
  recusa (`failed`), que ele pula por outro motivo que não "a build já está assim" (`UNKNOWN_NODE`, `UNREACHABLE`) ou
  com linha hipotética que ele não leu impede a gravação inteira: nenhuma revisão, nenhuma branch nova. O erro tem
  `details.reason: 'changes-not-applied'` e, pelo número de cada mudança na lista, `failed` (com `status`, `reason` e,
  quando o PoB2 diz, `missing`, `available` ou as `lines` não lidas), `would_apply` e `already_as_asked`. Mudança que
  não resolve sai como `INVALID_ARGS`; a que o PoB2 não aplica, como `CONFLICT`. Pulada porque a build já está como
  pedido (`ALREADY_ALLOCATED`, `NOT_ALLOCATED`, `SLOT_EMPTY`, `ALREADY_SELECTED`, `NO_HYPOTHETICAL_MODIFIERS`,
  `ALREADY_AUTOMATIC`, `NOT_CREATED_BY_LODESTAR`) não impede: gravar sem ela dá a build pedida. Sem `save`, o "e se"
  continua medindo o que deu e `not_applied` lista o que não está nos números, com o aviso `CHANGES_NOT_IN_NUMBERS`.
- A configuração de simulação da sessão (inimigo de mapa ou chefe) não fica gravada na build: antes de salvar, o motor
  devolve a Configuração ao que a revisão de origem tinha, menos as chaves que a própria mudança alterou.
- Gravar na `main` ou na branch atual pede confirmação do jogador no chat; gravar em outra branch não pede, porque nada
  do jogador muda.

## 3. Versões: revisões, branches, diff e merge

- Cada revisão tem `id` (`r1`, `r2`…), `branch`, `parents`, `label`, `reason` (`import`, `lab`, `merge`, `experiment`,
  `restore`…), a lista de mudanças que a produziu e o SHA-256 do XML. O arquivo de uma revisão nunca é reescrito.
- `main` é a build do jogador. Uma branch é um nome que aponta para uma revisão (`head`) e sabe de onde saiu (`base`).
  Apagar uma branch apaga só o nome; as revisões continuam no histórico.
- **Diff** (`diff_build_revisions`): as duas revisões são lidas na forma em que o PoB2 as grava (carregadas e salvas de
  novo, sem mudança), para que um import cru contra uma revisão salva não mostre grupos reordenados ou bases renomeadas
  como diferença. Sai: passivas adicionadas e removidas, grupos de skill, itens por slot, configuração, nível e os
  números dos dois lados sob a mesma configuração de simulação.
- **O mesmo grupo nas duas revisões** (`engine/group-match.cjs`, D35). O número de um grupo é a posição dele na lista
  que o PoB2 calcula e muda quando um grupo antes dele sai ou entra; por isso o diff acha cada grupo dos dois lados pelo
  que ele é: (1) identidade: grupo concedido por item, passiva ou ataque padrão da arma pela fonte, slot e skill (como o
  próprio PoB2 o acha de novo), grupo do jogador pela skill (a primeira gema que não é suporte); identidades diferentes
  nunca são o mesmo grupo; (2) com mais de um grupo da mesma identidade, vence o pareamento com mais gemas em comum e
  menos gemas só de um lado; (3) empate com o mesmo número de grupos dos dois lados segue a ordem da lista (o PoB2 não
  reordena grupos; empatados têm as mesmas gemas); (4) fora isso o grupo é ambíguo e não é pareado. `gems` lista só os
  grupos que mudaram: `change` `changed` (gemas que entraram e saíram, `gems_changed` com nível, qualidade e
  ligada/desligada, e o grupo ligado, principal ou no Full DPS), `removed` ou `added` (com `ambiguous: true` quando o
  pareamento não foi possível), cada um com o número do PoB2 em cada revisão (`group_a`, `group_b`; D35: o número é o
  de cada revisão). `renumbered` lista os grupos que só mudaram de número. Sem a lista de grupos do PoB2 de um lado, o
  diff lê os do arquivo (aviso `SKILL_GROUPS_FROM_FILE`).
- **Merge** (`merge_build_branch`): nunca soma deltas. `reapply` aplica de novo, na ponta da branch de destino, as
  mudanças gravadas nas revisões da branch de origem (todas ou as escolhidas em `revisions`), e o PoB2 recalcula a build
  combinada; `adopt` leva a build da branch como está. O resultado é uma revisão nova com os dois pais. Sempre pede
  confirmação. O `reapply` grava tudo ou nada, como o `save` (§2): cada mudança que falha volta em `failed` com a
  revisão de onde veio (`revision`). A promoção de um candidato que aplica as mudanças de novo (a branch andou depois
  do experimento) segue a mesma regra.
- **Mudança gravada que aponta para um grupo** (`set_gem`, `remove_gem`, `set_main_skill`, `set_full_dps`,
  `remove_skill_group`) vai, no `reapply`, na promoção que aplica de novo e no candidato de experimento que a matriz de
  cenários mede em outra base, para o **mesmo grupo** no destino, pela regra do diff (`lab.resolveRecordedOps`). O
  número gravado é convertido na leitura; a revisão gravada não muda. A conversão segue a lista do destino mudança a
  mudança (um grupo que uma mudança anterior tira ou cria conta) e, num `reapply` de várias revisões encadeadas, a
  numeração de cada uma. Grupo que o destino não tem mais dá `GROUP_NOT_IN_TARGET`; grupo que ele tem mais de uma vez
  sem como distinguir, `GROUP_AMBIGUOUS` (com `candidates`): os dois entram em `failed` com `status: 'unresolved'`,
  `revision`, `group`, `skill` e `granted_by`, e nada é gravado (na matriz, a célula fica `invalid`). A resposta traz `converted_groups` (`index`,
  `revision`, `op`, `group_recorded`, `group`) quando algum número mudou.
- **Mudança gravada numa gema pela posição** (`set_gem` com `gem_index`, `remove_gem`): achado o mesmo grupo, a
  mudança vai para a **mesma gema**, onde quer que ela esteja no grupo do destino (`matchGems` em
  `engine/group-match.cjs`, pela mesma `lab.resolveRecordedOps`). A posição de uma gema muda quando outra antes dela
  sai do grupo, e o PoB2 não dá identificador a uma gema; por isso a gema é achada pelo que ela é: (1) o nome; nomes
  diferentes nunca são a mesma gema; (2) com o mesmo nome mais de uma vez no grupo, vence o pareamento com mais campos
  iguais (suporte ou não, nível, qualidade, ligada); (3) empate com o mesmo número de gemas daquele nome dos dois lados
  segue a ordem do grupo (o PoB2 não reordena as gemas de um grupo); (4) fora isso a gema é ambígua. O nome da gema que
  estava na posição gravada é lido da revisão em que a mudança foi gravada (a base do experimento, para um candidato);
  as listas de gemas dos dois lados são seguidas mudança a mudança, e a gema que uma mudança anterior pôs no grupo é a
  que ela pôs. Gema que o grupo do destino não tem mais (removida ou trocada) dá `GEM_NOT_IN_TARGET`; mais de uma sem
  como distinguir, `GEM_AMBIGUOUS` (com `candidates`, posições no grupo do destino); posição que a origem não tinha,
  `INVALID_GEM_INDEX`. Os três entram em `failed` com `status: 'unresolved'`, `revision`, `group`, `skill`,
  `gem` (a gema em que a mudança foi gravada), `gem_index` (a posição gravada) e `target_group`, e nada é gravado
  (na matriz, a célula fica `invalid`). A resposta traz `converted_gems` (`index`, `revision`, `op`, `group`,
  `gem`, `gem_index_recorded`, `gem_index`) quando alguma posição mudou. Acrescentar uma gema (`set_gem` sem
  `gem_index`) não nomeia posição.
- **Lista de mudanças de uma revisão no grafo de versões** (`change_list` de `list_build_branches`, até 12 linhas por
  revisão): uma mudança gravada que aponta para um grupo é descrita com o grupo, a skill e as gemas **da revisão em que
  foi gravada** (o pai), lidos na hora; nada é gravado nem convertido. `remove_gem` diz a gema que saiu
  (`- Magnified Area II (group 9, Herald of Ash)`), uma troca diz a que saiu e a que entrou
  (`Magnified Area II -> Elemental Focus (group 9, Herald of Ash)`), `remove_skill_group` diz as gemas do grupo e,
  numa lista que também aponta para um grupo, `add_skill_group` diz o número que o grupo novo recebe. As listas de grupos e gemas são seguidas mudança a mudança, como
  em `resolveRecordedOps` (mesma função, `followSource`). O pai gravado pelo laboratório (tem mudanças gravadas; o
  PoB2 escreveu o arquivo depois do recálculo) é lido do arquivo da revisão, sem o PoB2; os outros (importação,
  restauração, `apply_quest_rewards`, `adopt_into_build` e as demais revisões sem mudanças) pelo PoB2, como o
  `resolveRecordedOps` faz. Quando o nome não pode ser lido, a linha sai com a posição (`- gem 6 (group 1)`,
  `gem 3 -> Deliberation (group 2)`) e a revisão traz `gem_names_unread` (`index` da linha, `op`, `group`,
  `gem_index`, `reason`: `INVALID_GEM_INDEX` quando o grupo do pai não tem gema naquela posição, `INVALID_GROUP`
  quando o pai não tem aquele grupo, `SKILL_GROUPS_UNAVAILABLE` quando o PoB2 não leu os grupos do pai); a tela
  escreve o motivo ao lado da linha (`gemUnread.*` em `ui/src/features/lab/text.ts`). As linhas continuam em texto,
  como as das outras mudanças da mesma lista (passivas, itens, configuração).
- **`equip_item`** grava pela mesma via do laboratório: o PoB2 equipa o item e escreve a build (`SaveDB`), como o
  `simulate_item` e o `apply_build_changes` medem. Quando a arma antiga dava uma skill, o PoB2 guarda à parte ou tira o
  grupo dela, e a revisão numera os grupos como o PoB2 calcula (D35).

## 4. Experimentos

`run_experiment` recebe até 24 candidatos. Cada candidato é um título, uma hipótese (mecanismo esperado, condição de
sucesso, de onde veio a ideia, se é exótica) e uma lista de mudanças.

- **Isolamento:** cada candidato é aplicado sozinho sobre a mesma revisão de base, com a mesma configuração de
  simulação. A build não muda.
- **Situação de cada candidato** (a mesma palavra aparece no chat e na tela):

  | Situação | Significado |
  |---|---|
  | `simulated` | o PoB2 calculou; os números são dele |
  | `invalid` | a lista de mudanças não resolve ou só se aplica em parte; nada é medido |
  | `unsupported` | o PoB2 não conhece uma gema usada; o número não testaria a hipótese. Não é "não funciona" |
  | `failed` | erro do motor naquele candidato |
  | `skipped` | o experimento parou antes (cancelado, limite de tempo) |

  Um candidato simulado em que nenhuma medida mudou recebe o veredito `no_measured_effect`.
- **Limites** (`constraints`): perda máxima aceita de dano e de defesa, e se problemas novos são aceitos (atributo
  faltando, resistência abaixo do teto, espírito reservado além do que há). Quem quebra um limite fica na lista, marcado
  como fora dos limites, e não vira finalista.
- **Fronteira de Pareto:** sobre dois eixos, variação percentual do dano principal e da vida efetiva (EHP), contra a
  base em (0, 0). Um candidato dominado guarda por quem.
- **Finalistas:** os da fronteira, ordenados pelo provedor de decisão (`lab/decision.cjs`); o melhor candidato exótico
  viável é mantido entre eles (`kept_as: 'exotic'`), para a busca não devolver só o óbvio.
- **Rodadas:** `parent_experiment` liga um experimento ao anterior. Dois bons candidatos não se somam: a combinação é um
  candidato novo, simulado inteiro, na rodada seguinte.
- **Persistência:** `<pasta de dados>/copilot/experiments/<exp-id>.json` e o XML de cada candidato simulado ao lado. Um
  experimento em andamento quando o app fecha volta como `interrupted`.
- **Provedor de decisão:** por padrão o heurístico local (`heuristic-local`). O Jev é o provedor opcional (§4.1): ele
  não mede nada e não é fonte de verdade.

### 4.1 Jev (opcional, desligado por padrão)

O Jev é o modelo System One da TypeSafe: responde perguntas tipadas com probabilidades
(https://docs.typesafe.ai/introduction). No Build Lab ele dá um **julgamento** sobre cada candidato que o PoB2 já
simulou e com isso reordena os finalistas. Tudo fica em `main/src/copilot/lab/jev.cjs` (D28).

- **Ligar:** Configurações, bloco "Jev": a chave do próprio jogador, a origem dela e a chave liga/desliga. A chave fica
  no `safeStorage` (nunca em texto puro, nunca volta para a tela). O botão "Testar" faz uma pergunta mínima.
- **Origem da chave** (`ROUTES`):

  | Origem | Endereço | Modelo padrão | Fonte |
  |---|---|---|---|
  | Console da TypeSafe | `https://api.typesafe.ai/v1/systemone` | `jev-1.16.0` | https://docs.typesafe.ai/api/system-one |
  | Vercel AI Gateway | `https://ai-gateway.vercel.sh/typesafe/v1/systemone` | `typesafe-ai/jev` | https://vercel.com/docs/ai-gateway/sdks-and-apis/typesafe |

- **Quando roda:** no fim de `run_experiment`, depois de todos os candidatos simulados; um pedido por candidato
  `simulated` (até 4 ao mesmo tempo). Inválidos, não suportados e com erro não são enviados. Experimento cancelado não
  é julgado.
- **O que sai da máquina, por candidato** (`stateFor`): o objetivo e os limites do experimento, os números da base, o
  título, a hipótese e a lista de mudanças do candidato, e o que o PoB2 mediu (variações, problemas novos, avisos). Não
  sai o arquivo da build, nome de personagem ou de conta, nem notas do jogador.
- **As três perguntas** (`QUESTIONS`), cada uma sobre uma coisa só:

  | Pergunta | Tipo | O que pergunta |
  |---|---|---|
  | `goal_fit` | nota de 0 a 3 | o candidato serve ao objetivo e aos limites do jogador, pelos números medidos? |
  | `upkeep_risk` | probabilidade | o ganho depende de recurso, carga, buff ou condição que a build precisa sustentar e nada mostra que sustenta? |
  | `mechanism_explains` | probabilidade | o mecanismo da hipótese explica a direção do que foi medido? |

- **Como entra na ordem** (`WEIGHTS`, `factorOf`): a nota heurística é multiplicada por um fator entre 0,3 e 1. Nota de
  objetivo baixa segura no mínimo 60% da nota; risco de sustentação alto, no mínimo 50%. `mechanism_explains` só é
  mostrado, não entra na conta. Viabilidade, limites e fronteira de Pareto continuam saindo só dos números do PoB2.
- **Onde aparece:** em cada candidato, `judgment` (`evidence: 'judgment'`); no experimento, `decision` (provedor,
  modelo, quantos julgados, erro). A tela mostra o bloco "Julgamento do Jev" no detalhe e o aviso "depende de algo a
  sustentar" quando o risco passa de 0,5. O resultado da ferramenta diz ao agente que isso é opinião de um modelo de
  decisão, não medida.
- **Falha:** chave recusada, sem saldo, limite de requisições ou rede fora não derrubam o experimento: os candidatos
  ficam com a ordem heurística e o erro vai em `decision.error`. Em 429, 529 e 5xx há até 3 tentativas, respeitando
  `Retry-After`.
- **Custo** (observado na documentação da TypeSafe em 2026-12-17): cobrança por tokens de entrada, saída grátis; um
  candidato gasta algumas centenas de tokens. O bloco das Configurações mostra pedidos e tokens da sessão.
- **Conferido com chamada real** (observado, 2026-12-17, chave do console da TypeSafe, `jev-1.16.0`): o teste de chave
  gastou 277 tokens; um experimento de 4 candidatos foi julgado inteiro (4 de 4) em menos de 1 s. O candidato que gasta
  Glória, recurso que a build não gera, recebeu `upkeep_risk` 0,99 e `mechanism_explains` 0,20.
- **Limite conhecido:** o julgamento só reordena dentro da fronteira de Pareto. No caso acima o candidato de risco alto
  domina os outros pelos números do PoB2 e continua em primeiro, só com o aviso na tela.
- **Não feito:** a rota da Vercel não foi chamada de verdade (só a documentação e a rede simulada). O benchmark Jev
  contra heurística não foi feito: por isso o padrão é desligado.

### 4.2 Catálogo de dados do jogo (RePoE)

O documento de visão põe o RePoE como primeira fonte de catálogo (§5.1 dele). No Build Lab ele fica ao lado do PoB2: o
PoB2 calcula, o RePoE diz o que existe. Tudo em `main/src/copilot/knowledge/repoe.cjs` (D29).

- **Fonte:** https://repoe-fork.github.io/poe2/ (tabelas extraídas dos arquivos do jogo pelo projeto RePoE).
- **Ferramentas** (grupo `knowledge`):

  | Ferramenta | Para quê |
  |---|---|
  | `search_game_data` | busca por texto em palavras-chave, mods, bases, runas e soul cores, buffs e gemas |
  | `get_game_data_entry` | um registro inteiro: definição da palavra-chave, mod com stats, faixas e tags, base, runa |
  | `get_base_item_mods` | as famílias de mod que uma base pode rolar, com os tiers e o nível de item de cada um |

  `get_game_version_info` passa a trazer `game_data_export`, com a versão do export.
- **Versão:** lida do título da página do export (em 2026-12-17, `1.0.0.5.2`) e conferida de novo a cada 12 h. Toda
  resposta traz `game_version` e `as_of`. Ela não é tratada como igual à do PoB2 nem à do jogo: o agente é instruído
  a dizer quando divergem e a ficar com o PoB2 para o que é calculado.
- **Download e cache:** só quando uma ferramenta pede; cada tabela uma vez por versão do export, para
  `<pasta de dados>/copilot/repoe`. São 7 tabelas, cerca de 20 MB no total (a de mods tem 9,6 MB). Versão nova baixa
  de novo na próxima pergunta. Sem rede, vale a cópia que houver, e a resposta diz de que versão é.
- **O que sai da máquina:** só o pedido dos arquivos fixos, com o User-Agent do app. Nada da build nem do jogador.
- **Ligar e desligar:** Configurações, "Usar o catálogo de dados do jogo (RePoE)". Ligado por padrão, como a wiki;
  desligado, as três ferramentas saem da oferta e nenhum pedido é feito.
- **Limites:** os pesos de mod no export só valem 0 ou 1, então ele diz o que pode rolar, não a chance. As tabelas
  `skills` (19 MB) e `uniques` (só nome e arte) não são usadas: skills e únicos continuam vindo do PoB2.
- **Direitos:** o código do RePoE é MIT; a licença dele diz que os dados gerados são da GGG. Por isso nenhuma tabela
  entra no repositório nem no instalador, e os testes usam tabelas inventadas.

### 4.3 Esforço de raciocínio no chat

Ao lado do botão Enviar há o seletor "Raciocínio" (Padrão, Baixo, Médio, Alto, Muito alto, Máximo). Vale a partir da
próxima mensagem e fica salvo por provedor.

| Provedor | Opções | Como vai |
|---|---|---|
| `claude-code` | low, medium, high, xhigh, max | `--effort` do CLI |
| `anthropic` | as mesmas, nos modelos que aceitam | `output_config.effort` |
| `openai-compatible` | low, medium, high | `reasoning_effort` no corpo do pedido |

"Padrão" não manda nada e deixa o provedor decidir. O seletor some quando o provedor ou o modelo não tem essa opção.
Não conferido: nenhum servidor `openai-compatible` foi testado com `reasoning_effort`; um servidor que recuse o campo
devolve erro, e a saída é voltar para "Padrão".

### 4.4 Base de conhecimento sempre atualizada (D34; fórum oficial pelo Firecrawl, D37)

O que o agente sabe do jogo tem data. Este bloco mantém três datas à vista e faz o agente levar isso em conta: o patch
mais novo do jogo, a versão do PoB2 do jogador contra a publicada, e a versão do catálogo RePoE. Fontes, pedidos,
cache e licenças estão em [`dados.md`](dados.md), fontes 9 e 10.

- **Arquivos:** `main/src/copilot/knowledge/patches.cjs` (notas de patch), `forum.cjs` (o fórum oficial, D37),
  `pob-release.cjs` (PoB2 publicado) e `freshness.cjs` (junta tudo e agenda). Criados em `createCopilot` (`index.cjs`): `services.patches`,
  `services.pobRelease`, `services.freshness`.
- **Ferramentas** (grupo `knowledge`):

  | Ferramenta | Para quê |
  |---|---|
  | `list_game_patches` | os patches conhecidos, do mais novo para o mais antigo: versão, data, URL da nota, se a nota está guardada e `pob_relation` |
  | `get_patch_notes` | a nota de um patch em texto (`version` ou `"latest"`), inteira aos pedaços, uma seção (`section`) ou a partir de uma linha (`find`) |
  | `search_patch_notes` | o que os patches dizem de um termo: por patch, a seção e o trecho; olha os `versions` mais novos e toda nota antiga já guardada |

  As três levam `pob_relation` (`after`, `same_day`, `before`, `unknown`) em relação ao PoB2 do jogador.
  `get_game_version_info` passa a trazer `freshness`, com o mesmo estado da tela. Com a chave `wiki` desligada as
  três saem da oferta, a não ser que o fórum oficial esteja lendo (abaixo). Cada patch e cada trecho leva `source`
  (`forum` ou `wiki`); um hotfix vem com `kind: 'hotfix'`; `credits_used` diz quantos créditos do Firecrawl a
  chamada gastou.
- **Fórum oficial pelo Firecrawl (D37).** Segunda origem das notas, a oficial. A chave `forum` vem **ligada**
  (`FORUM_DEFAULT` em `forum.cjs`), mas a fonte só lê com uma chave do Firecrawl salva, a mesma do PoE2DB (D18); sem
  chave nenhum pedido sai e a tela diz que falta a chave. Quem lê o site é o Firecrawl: o app pede a ele só a lista
  `pathofexile2.com/community/patch-notes` e a página de cada nota, e não faz pedido direto aos sites da GGG. Os
  Termos de Uso de pathofexile.com proíbem leitura automatizada sem aprovação por escrito da GGG; é exceção do dono
  à regra 2, só para esta fonte, e o interruptor diz isso. Custo: 1 crédito por página; a lista no máximo a cada 6
  horas em segundo plano, cada nota uma vez, teto de 12 créditos por dia (`DAILY_CREDIT_CAP`). Recusa do site ou do
  Firecrawl pausa a fonte por 24 horas e avisa na tela, sem contornar. Com o fórum lendo, o texto e a data oficiais
  são a referência e a wiki cobre o resto; um hotfix só do fórum entra no frescor e em "patches depois do seu PoB2".
  Tela: bloco "Fórum oficial (notas de patch)" em Configurações → Fontes de dados (`ForumBlock` em
  `ui/src/features/settings/SourcesBlocks.tsx`), com o interruptor, o estado (ligada, precisa da chave, em pausa), o
  atalho para o campo da chave e os créditos gastos; a "Base de conhecimento" mostra de onde veio cada patch e o
  link "Ver as notas oficiais no fórum", que abre no navegador e funciona com tudo desligado. IPC: `config.forum` e
  `Status.forum` (tipo `ForumStatus`). Testes: os casos do fórum em `npm run test:copilot-patches` (Firecrawl
  simulado, posts inventados) e `npm run test:copilot-forum-live` (rede real, com `LODESTAR_FIRECRAWL_KEY`, até 2
  créditos; passou em 2026-12-20 com uma chave do dono: 20 notas na lista, a mais nova 1.0.0c hotfix 5).
- **O que o agente recebe sem pedir:** o campo `knowledge_freshness` no `<app_context>` de cada mensagem
  (`agent/agent.cjs`, texto montado por `freshness.contextNote()`): patch mais novo e data, PoB2 local e, se houver, o
  publicado, e os patches depois do PoB2. Não é gravado na conversa. O prompt de sistema (`agent/system-prompt.md`)
  continua fixo e manda: procurar nos patches posteriores ao PoB2 antes de afirmar como algo funciona hoje; se um
  deles cita a skill ou o item de uma simulação, dar o número do motor e dizer que pode estar desatualizado, por qual
  patch, e que só o PoB2 atualizado confirma. O agente não corrige número de cabeça.
- **Quando confere:** ao abrir o app, se a última conferência tem mais de 1 hora, e depois a cada 6 horas; só com o
  Build Lab ligado e "Manter a base atualizada" ligado (padrão ligado, chave `freshness` da configuração). O app
  liga isso com `registerCopilot({ backgroundChecks: true })` em `main/src/main.cjs`; fora do app (CLI, MCP, testes)
  nada é pedido em segundo plano. Cada conferência são poucos pedidos a endereços fixos; na primeira vez baixa também
  as notas das 4 versões mais novas.
- **Sem rede:** nada quebra. A fonte fica "não conferido" com o motivo, o cache continua valendo e as respostas dizem
  de quando ele é.
- **Tela:** Configurações → Fontes de dados → "Base de conhecimento" (`ui/src/features/settings/KnowledgeBlock.tsx`):
  uma linha por fonte com o que há neste computador, o mais novo conhecido e a situação (em dia, há versão nova, não
  conferido), os patches que saíram depois do PoB2, o que muda no PoB2 publicado, os anúncios recentes, o botão
  "Verificar agora" e o interruptor. Quando aparece patch ou PoB2 novo, um aviso que dá para dispensar entra na Visão
  geral e no Mercado (`KnowledgeNotice`, dentro de `EngineNotices`), com o link da fonte. A primeira conferência não
  gera aviso de patch: ela só registra o ponto de partida.
- **IPC** (`ipc/copilot.ts`): `Status.freshness` (tipo `Freshness`), `config.freshness`,
  `copilot.freshness.check()` (`copilot:freshness-check`), `.dismiss()` (`copilot:freshness-dismiss`) e
  `.listen(fn)` (`copilot:freshness-changed`, sem dados: a tela lê o status de novo). Os dois pedidos só valem da
  janela principal. O backend simulado (`LODESTAR_COPILOT_MOCK=1`) roda os mesmos serviços sobre páginas inventadas.
- **O app não atualiza o PoB2.** Ele avisa que há versão nova e mostra o changelog; atualizar é pelo próprio PoB2.
- **Como ver:** `npm run dev` com `GDE_USER_DATA=<pasta de teste>`, Build Lab ligado, Configurações → Fontes de dados.
  Arquivos gravados: `<pasta>/copilot/patches/`, `pob-release.json` e `freshness.json`.

### 4.5 PoB2 gerenciado pelo app

Decisão e medições em `docs/decisoes.md` D36. Código: `main/src/pob/pob-managed.cjs` (o gerenciador, Node puro),
`pob-managed-smoke.cjs` (o cálculo de teste), `pob-managed-ipc.cjs` (a ponte), `main/src/app/pob-managed-host.cjs` (a
ligação com o app e com o motor), `ipc/pob-managed.ts` (contrato) e `ui/src/features/settings/PobManaged.tsx` (a tela).

- **O que é baixado:** os arquivos que o motor headless lê (`.lua`, DLLs do Lua, dados), cerca de 80 MB e 1.300
  arquivos, do repositório oficial `PathOfBuildingCommunity/PathOfBuilding-PoE2` por `raw.githubusercontent.com`,
  cada um conferido pelo SHA-1 do `manifest.xml`. Imagens, fontes e o `.exe` não vêm: a cópia calcula, mas não abre a
  janela do PoB2.
- **Onde fica:** `<userData>/pob2/<versão>/`, ou `<pasta escolhida>/lodestar-pob2/<versão>/`. Estado em
  `<userData>/pob-managed.json`. Ficam a versão em uso e a anterior.
- **Ciclo:** baixar em `.staging` → conferir cada arquivo → `validatePobPath` → um cálculo de teste num processo
  próprio → troca atômica quando nenhum cálculo estiver rodando → motor reiniciado na pasta nova, índice de
  conhecimento refeito e aviso de mudança de versão (D16). Qualquer falha deixa a versão anterior em uso.
- **Tela:** origem, versão instalada e publicada, "Baixar"/"Atualizar para X" com progresso e "Cancelar", "Usar a
  versão anterior", "Atualizar sozinho quando sair versão nova" (ligado por padrão, só para a origem gerenciada; quem salvou desligado continua desligado: `AUTO_UPDATE_DEFAULT`, D36), pasta
  base. Os erros chegam como código (`OFFLINE`, `INTEGRITY`, `NO_SPACE`, `SMOKE_FAILED`, `ENGINE_BUSY`, ...) e a tela
  escreve o texto (`settings.pob.m.err.*`).
- **Fora do app:** `npm run pob:managed -- install --dir <pasta de teste>` instala a versão publicada em
  `<pasta>/pob2/<versão>` e faz o cálculo de teste (`check`, `status` e `rollback` também existem). Use uma pasta
  fora do repositório: os arquivos do PoB2 nunca entram nele.
- **Backend simulado** (`LODESTAR_COPILOT_MOCK=1`) e `npm run ui:dev`: um repositório inventado em memória
  (`pob-managed-fake.cjs`) e um download simulado, com os mesmos campos; nenhum pedido sai.
- **PoB2 0.27.0:** está em `TESTED_POB_VERSIONS` (conferida com as três suítes do motor, D36). Nela as recompensas
  de quest passaram da aba Config para nós da árvore; o que o app faz com builds salvas antes está em §4.6.
- **Conferir uma versão nova do PoB2:** rode `test:copilot-engine`, `-lab-engine` e `-plan-engine` com
  `LODESTAR_POB_PATH` na pasta nova e na última conferida, compare os valores (`KNOWN_DEADEYE` em
  `scripts/test-copilot-engine.mjs` tem os números por versão) e só então acrescente a versão a
  `TESTED_POB_VERSIONS` (`main/src/pob/pob-versions.cjs`; `test:copilot-core` confere a lista).

### 4.6 Recompensas de quest em builds de antes do PoB2 0.27.0

Decisão, leitura do código do PoB2 e medições em `docs/decisoes.md` D36 (item 9). Código:
`main/src/copilot/engine/quest-rewards.cjs` (detecção, plano e edição do XML; Node puro, sem motor),
`engine.cjs` (`questRewardsOf`, `applyQuestRewards`), `tools/build-tools.cjs` (`apply_quest_rewards`) e
`ui/src/features/build/QuestRewards.tsx` (o aviso e o passo único).

- **O problema:** até a 0.26.0 as recompensas de quest da campanha eram opções da aba Config do PoB2, as de valor
  fixo marcadas por padrão. Na 0.27.0 viraram nós da árvore 1_0, e o PoB2 não converte build antiga: ela abre com
  menos vida, resistências e Spirit do que tem no jogo (na fixture da Deadeye, 100 de vida, 100 de Spirit e até 20 de
  resistência a menos).
- **Aviso:** toda resposta sobre uma build afetada traz `quest_rewards` (código `QUEST_REWARDS_NOT_ALLOCATED` e
  campos) e a linha correspondente em `warnings`; o `diagnose_build` lista como problema `high` e o
  `validate_build` como aviso; o aviso de troca de versão conta as builds salvas afetadas
  (`pob_change.quest_rewards`). Na tela: aviso âmbar no topo da Visão geral e de cada área de build.
- **Passo único:** "Ver o que muda" chama `apply_quest_rewards` sem `save` e mostra o antes e depois medido pelo
  PoB2, as recompensas e as hipóteses usadas; "Aplicar como revisão nova" chama com `save: true`. A revisão anterior
  fica no histórico (motivo da nova: `quest_rewards`). Pelo agente o `save` pede confirmação.
- **Como aplica:** se a árvore da build tem nós de quest, aloca os de mesmo efeito (de graça) com a opção escolhida;
  senão grava as mesmas linhas num grupo de modificadores personalizados da Config
  ("Quest rewards (Lodestar)"). Escolha antiga sem nó de mesmo efeito fica de fora e é listada; nós de quest que a
  Config antiga não tinha não são alocados e são listados.
- **"E se" e experimentos** medem a build como ela está e levam o aviso; não aplicam a correção em memória.
- **Voltar para um PoB2 antigo** com uma revisão corrigida conta as recompensas em dobro: o aviso passa a ser
  `QUEST_REWARDS_COUNTED_TWICE` e a saída é restaurar a revisão anterior.
- **Fixtures dos testes do motor:** `scripts/copilot-fixture-build.mjs` entrega a fixture crua num PoB2 do modelo
  antigo e corrigida por esse mesmo passo num PoB2 do modelo novo, e assim os valores conhecidos valem nas duas.
- **Build nova e build que perdeu os nós:** num PoB2 do modelo novo, `create_build` já nasce com as recompensas
  padrão alocadas (as mesmas que `apply_quest_rewards` aplicaria; `from_scratch.quest_rewards` lista os nós). Se o
  jogador tirar esses nós, o aviso volta com `legacy: false` e a tela diz que nenhum nó de quest está alocado, sem
  chamar a build de antiga (`build.quest.why.no_quest_nodes.current`). `legacy` sai do registro: origem `created` ou
  uma revisão `quest_rewards` no histórico; a evidência `legacy_config` ou `old_tree` é sempre `legacy: true`.
- **Progressão por nível (§9.5):** os nós de quest não dizem o ato. O nível da área de cada recompensa vem de
  `LEGACY_AREA_LEVELS` (o `Data/QuestRewards.lua` da 0.26.0), ligado pelo texto do modificador (`rewardTimeline`); em
  cada marco saem os nós, ou as linhas do grupo "Quest rewards (Lodestar)", das quests acima do nível. Nó de quest sem
  equivalente na 0.26.0 (Uhtred's Boon, Medved's Boon) fica em todo marco, e a hipótese diz quais.
- **Backend simulado:** com a pasta simulada em 0.27.0 ou mais (`C:\PoB2-0.27.0`), a build do mock vem afetada até
  o `apply_quest_rewards` com `save`; no `npm run ui:dev` a segunda build do exemplo vem afetada.

### 4.7 Arquivo do planejador do jogo (`.build`) e estágios de um guia

Decisão, formato, regras e a prova com uma amostra real em `docs/decisoes.md` D39. Código:
`main/src/copilot/engine/planner-file.cjs` (lê e corta o JSON), `zip-read.cjs` (lê o `.zip` em memória),
`planner-import.cjs` (o relatório), `engine.cjs` (`importPlannerUnlocked`, `buildStages`),
`M.import_build_planner` em `main/src/pob/lua/copilot_bridge.lua` (a conversão, dentro do PoB2) e, na tela,
`ui/src/features/build/ImportPanel.tsx` e `PlannerReport.tsx`.

- **O que é:** o `.build` é o arquivo do planejador de builds do próprio jogo
  (`https://www.pathofexile.com/developer/docs/game`): ascendência, passivos, gemas e dicas de item, tudo por id do
  jogo. Sites de guia oferecem esse arquivo para baixar, um por estágio, às vezes num `.zip`.
- **Como entra:** pela tela "Importar build" (colar o JSON, ou "Escolher arquivo" com `.build`, vários `.build` ou
  o `.zip`) e pela ferramenta `import_build` (`input` com o texto de um arquivo, `files`, ou `zip_base64`).
- **Quem converte:** o PoB2. Ele monta a build pelos ids dos dados dele e calcula. O app não tem tabela de
  equivalência e não guarda dado do jogo.
- **Estágios:** vários arquivos viram **uma** build. Cada estágio é uma revisão da linha principal, do mais cedo
  (r1) ao mais avançado (a revisão atual), com motivo `stage`. `list_build_stages` lista os estágios e, com
  `level`, diz em qual o personagem está e qual é o próximo. Como toda ferramenta aceita `revision`,
  `compare_builds` entre a build real do jogador e o estágio do nível dele já funciona.
- **O que o arquivo não diz, e o que o app supõe** (`planner.stages[].notes` e os avisos `PLANNER_*`):

  | Falta no arquivo | O que o app faz | Código |
  |---|---|---|
  | Nível do personagem | o que o jogador disser (`level`, um arquivo só); senão o nível escrito no nome da build; senão a estimativa do PoB2 pelos pontos alocados | `LEVEL_INFERRED` |
  | Nível e qualidade das gemas | o nível mais alto que o personagem usa, qualidade 0 | `GEM_LEVELS_DEFAULT` |
  | Atributo de cada passivo de atributo | dá o bastante para os requisitos que o PoB2 calcula; o resto fica sem atributo, ou vai para `spare_attribute` | `ATTRIBUTES_ASSIGNED`, `ATTRIBUTES_UNASSIGNED` |
  | Skill principal | o grupo com o maior dano medido pelo PoB2 | `MAIN_SKILL_INFERRED` |
  | Raridade do item e valores de único | raridade pelo número de linhas; único com os valores padrão do PoB2 | `ITEM_RARITY_INFERRED`, `UNIQUE_DEFAULT_ROLLS` |
  | Joias | soquete alocado entra vazio | `JEWELS_NOT_IN_FILE` |

- **O que não entrou:** `planner.stages[].left_out` lista cada passivo, gema ou item do arquivo que não está na
  build, com tipo, código e campos (`UNKNOWN_PASSIVE`, `UNKNOWN_GEM`, `UNKNOWN_UNIQUE`, `UNKNOWN_SLOT`,
  `OUT_OF_LEVEL_RANGE` e os outros da D39). `planner.stages[].unverified` lista as linhas de modificador de item
  que o PoB2 não leu: ficam no item e fora dos números, e são "não verificado", não "não funciona". Com menos da
  metade dos passivos na árvore do PoB2, o arquivo é de outra versão da árvore e nada é importado.
- **O `.zip`:** só entradas `.build`, lidas em memória, com limites de tamanho e de quantidade. Nada é extraído
  para o disco e o caminho de uma entrada nunca é usado como caminho.
- **Origem:** `author` e `link` aparecem na tela e na resposta. O app nunca pede esse endereço.
- **Erros:** o backend manda `details.reason` e a tela escreve a frase (`build.err.reason.*` em
  `ui/src/features/build/text.ts`, D21). `unsupported-input` diz o que o app aceita. `no-pob` com
  `planner_file` (link do Mobalytics sem PoB) manda baixar o arquivo do planejador na página e importar aqui.
- **Recompensas de quest:** no PoB2 0.27.0 os nós de quest do arquivo entram como passivos; estágio que não lista
  nenhum recebe o aviso da §4.6. No 0.26.0 esses ids não existem na árvore e saem em `left_out`.
- **Backend simulado:** no `npm run ui:dev`, um `.build`, um `.zip` ou um JSON colado devolve um relatório
  inventado de três estágios, e os links de exemplo devolvem as recusas com `reason`.

### 4.8 Referência, meu personagem e os primeiros passos

Decisão, prova e limites em `docs/decisoes.md` D40.

- **Papel de build.** `meta.role` é `reference` (o guia que o jogador segue) ou `character` (o personagem dele). Uma
  build por papel; build sem papel continua válida. `set_build_role` marca e tira (`role: none`), `import_build`
  aceita `role`, e `list_builds` devolve `role`. Código: `engine.cjs` (`setRoleUnlocked`, `BUILD_ROLES`),
  `tools/build-tools.cjs`.
- **Atualizar o personagem.** `import_build` com `update: <build>` grava o conteúdo como revisão nova na ponta da
  linha principal (rótulo `update`), sem criar outra build. Igual ao que já está na ponta: `import_outcome:
  unchanged`. Recusas em `details.reason`: `update-other-class`, `update-staged-build`, `update-planner-file`. A
  resposta traz `updated = { revision, previous_revision, branch, left_branch? }`. Código: `updateBuildUnlocked`.
- **De onde vem o personagem.** O app não lê a conta da GGG nem o jogo (D5, D6). O jogador importa o personagem no
  Path of Building 2 ("Import/Export Build") e cola aqui o código que o PoB2 gera. A tela mostra o passo a passo.
- **Comparação na Visão geral** (`ui/src/features/build/ReferenceCompare.tsx`). Com os dois papéis preenchidos:
  `list_build_stages({ build: <referência>, level: <nível do personagem> })` dá a etapa do nível (`at`) e a próxima
  (`next`); `compare_builds({ a: { build: <referência>, revision }, b: { build: <personagem> } })` dá os números.
  Como `b` é o personagem, o "melhor/pior" do motor lê como "à frente/atrás do guia". Referência sem etapas: a
  versão atual dela.
- **Primeiros passos** (`#/primeiros-passos`, `ui/src/features/onboarding/`): PoB2, IA (opcional), referência, meu
  personagem e primeira comparação. O app abre a página sozinho só quando ela nunca foi aberta e não há build. Quem
  já tem builds vê, na Visão geral, o cartão "Próximo passo" com o que falta. As escolhas do jogador ficam em
  `localStorage` (`lodestar:onboarding`); os fatos vêm de `copilot.status()` e `list_builds`.
- **Backend simulado:** `npm run ui:dev` com `?firstrun` começa sem build nenhuma; a importação por papel devolve
  uma build inventada por papel, e `set_build_role` guarda o papel em memória.

### 4.9 Escala: quanto de cada atributo dá +10%

Decisão, prova e limites em `docs/decisoes.md` D42.

- **O que responde.** "O que mais ajuda esta build": para cada atributo, quanto dele dá +10% de dano e quanto dá +10%
  de defesa (EHP), e o que uma quantidade comum dele dá (`per_unit`: mais ou menos um modificador de item ou um passivo
  pequeno, a mesma para toda build). Ferramenta `scale_stats` (grupo `plan`; definição em `tools/plan-scale.cjs`,
  trabalho em `optimize/scale.cjs` e `copilot_bridge.lua` `scale_profile`/`scale_search`). Nada grava na build.
- **Atributo = linha de modificador.** Cada atributo é uma linha em inglês com `{n}` no lugar da quantidade, escrita na
  caixa Custom Modifiers do PoB2 (a mesma leitura dos modificadores hipotéticos, §9.1). Linha que o PoB2 não lê inteira
  sai `unsupported` ("não verificado") e não é medida. A lista depende da build (`scale_profile` lê as flags da skill
  principal e das que contam no Full DPS): ataque ou magia, projétil ou corpo a corpo, lacaios, os tipos de dano,
  crítico, e porcentagem de ES, evasão, armadura e bloqueio só quando a build tem algum. `lines` acrescenta linhas do
  jogador (até 8; `only_lines` mede só elas).
- **A quantidade é medida.** Para cada atributo: uma medição da quantidade comum; depois, para dano e para defesa
  separados, passos medidos (secante até passar da meta, depois interpolação e bisseção dentro do intervalo) até a
  menor quantidade inteira que chega à meta, e uma última medição completa dessa quantidade, que é a informada
  (`reached`; `not_enough` é a maior quantidade medida que não chegou). Não há regra de três: tetos e crítico em 100%
  aparecem como saltos e platôs. Sem chegar à meta até `max_amount`: `scales_little`, com o melhor ganho medido
  (`best`) e o da quantidade máxima (`at_most`; `capped` quando parou de ajudar). Sem mexer no número: `no_effect`,
  listado à parte. O tempo acabou no meio: `not_reached` ou `skipped`, com `search.truncated` e o aviso
  `PARTIAL_RESULT`.
- **Uma sessão só.** Toda a busca roda numa chamada de Lua na sessão já carregada (`scale_search`): um bloco próprio na
  Configuração recebe a linha, a lista de modificadores da Configuração é refeita e a calculadora do PoB2 mede. O bloco
  sai e a lista é refeita ao terminar, com erro ou sem; uma medição final sem linha nenhuma confere que os números
  voltaram aos da base (senão, `BASELINE_DRIFT`). Limite de tempo `time_limit_s` (padrão 20 s, máximo 60).
- **Resistências à parte.** `resistances.rows` traz, por elemento, o valor, o teto, o que passa do teto e o que falta;
  para cada uma abaixo do teto, o EHP medido com a diferença fechada (`closing`) e o golpe máximo daquele elemento; e,
  com duas ou mais elementais abaixo, as elementais fechadas juntas (`all_elemental`).
- **Contra quem.** Mede com a configuração de simulação da build ou com `scenario` (o mesmo das ferramentas do
  laboratório, sem gravar a configuração); `assumptions` traz o inimigo e a tela mostra.
- **Ordem.** `order.damage` e `order.defense` listam os atributos que mexem naquele número pelo ganho da quantidade
  comum. A quantidade comum é escolha do app, então a ordem é ajuda de leitura, não medição própria.
- **Tela:** aba **Escala** da página Build (`ui/src/features/build/ScaleTab.tsx`). A medição começa ao abrir a aba,
  com o tempo correndo; Dano/Defesa e "Para +10%"/"Por unidade" só trocam a leitura, sem medir de novo. Resultado
  parcial traz "Medir com 60 s". "Perguntar ao agente" manda a pergunta para o chat com a build. Os textos são da tela
  (D21); os números, todos do backend.
- **Backend simulado:** `npm run ui:dev` mostra uma tabela inventada (`scale-mock.ts`); builds diferentes mostram o
  resultado parcial e a linha não verificada.
- **Testes:** `test:copilot-scale` (motor falso: lista por build, formas da resposta, avisos, cenário, limite de
  tempo) e `test:copilot-scale-engine` (PoB2 real, Deadeye e Stormweaver: cada quantidade confirmada, ganhos iguais ao
  "e se" do laboratório para a mesma linha, cenário, erro no meio da busca e a build igual ao fim).

### 4.10 O que trocar primeiro para chegar na referência

Decisão, medições e limites em `docs/decisoes.md` D43. Código: `main/src/copilot/optimize/reference-changes.cjs`
(ferramenta `rank_reference_changes`, definida em `tools/plan-reference.cjs`) e `M.rank_changes` em
`main/src/pob/lua/copilot_bridge.lua`.

- **Diferenças.** Vêm do diff estrutural do laboratório (`lab.diffRevisions`, agora com `build_b` para pôr outra
  build do lado b e `withFacts` para devolver os dois arquivos como o PoB2 os escreve): o personagem é o lado a e a
  referência, na etapa do nível dele (`stage: 'at'`, padrão), na próxima (`'next'`) ou numa revisão dada
  (`reference_revision`), o lado b. Sem `character`/`reference`, valem as builds com esses papéis (§4.8).
  - **Item por espaço:** o texto do item da referência no espaço dela (`equip`). Anel que o personagem já usa no outro
    espaço do par não conta; espaço que só o personagem tem preenchido não é linha (`skipped`).
  - **Gemas:** uma por uma no lugar da do personagem (`set_gem` com `gem_index`) quando o grupo troca uma por uma;
    cada gema nova ao lado das que ele tem; e o grupo inteiro como o da referência (`remove_gem` + `set_gem`). Grupo
    que só a referência tem entra inteiro (`add_group`). Nível e qualidade de gema que as duas têm não são linha.
  - **Passivas em blocos** (planejados no Lua, na árvore do personagem): cada notável ou keystone que falta, com o
    caminho até ele pelas passivas da referência (`route: 'reference'`) ou, se não houver, pelo caminho do próprio PoB2
    (`'shortest'`, que também cobre passiva alocável sem ligação, como num raio de Intuitive Leap); as pequenas que
    sobram, por grupo ligado. A ascendência tem blocos à parte (pontos de ascendência).
- **Pontos.** `points` é a estimativa do PoB2 para o nível do personagem (`EstimatePlayerProgress`: nível − 1, pontos
  de quest dos atos até aquele nível e pontos extras da build) contra o que a árvore gasta. Bloco que custa mais que o
  disponível devolve passivas que o personagem tem e a referência não, sempre uma de que nada depende, a que menos
  custa ao objetivo pela calculadora do PoB2 (`refunds`). Se nem assim fecha, a linha é medida e vai para `blocked`
  com `usable.points_missing`.
- **Medição.** Cada candidato é aplicado SOZINHO pelas mesmas operações do `apply_build_changes` (`lab_op`), medido
  pelo cálculo completo do PoB2 e desfeito, tudo numa sessão. Depois de cada um, os números têm de voltar aos de
  antes; se não voltam, o resto é medido um a um numa build carregada de novo (`SESSION_RESTORE_FALLBACK`). Nada é
  gravado; o host descarrega a build no fim (`LUA_MUTATING`).
- **Resposta.** `ranking` (melhora o objetivo, do maior ganho), `blocked` (o personagem não pode usar ainda: nível do
  item ou da gema, ou pontos), `worse` (piora, à parte e nunca escondida), `neutral`, `not_verified` (itens de
  referência que veio do `.build` do planejador, incompletos) e `not_measured` (com o código do motivo: joia,
  grupo dado por item, conjunto de armas, outra classe ou árvore, bloco sem ligação, tempo...). Cada linha leva ganho
  de dano e de defesa, `side_effects`, `problems` (atributo faltando, resistência que sai do teto, spirit),
  `usable`, `changes` no formato do `apply_build_changes` e, nas passivas, `cost`, `path`, `includes` e `refunds`.
  `gains_additive: false` e `notes` dizem que os ganhos não se somam e que item é o item do guia.
- **Tempo.** `time_limit_s` (padrão 30, máximo 120) limita a sessão do PoB2; o que não coube sai em `not_measured`
  com `TIME_LIMIT` e `search.partial: true`. O diff e o carregamento das duas builds ficam fora do limite.
- **Tela.** Bloco "O que trocar primeiro" dentro da comparação da Visão geral
  (`ui/src/features/build/ReferenceChanges.tsx`, para a etapa que a comparação mostra): objetivo escolhível, botão
  para medir (não roda sozinho), o aviso de que os ganhos não se somam sempre visível, selo "item do guia" em toda
  linha de item, "não verificado" tracejado e, em cada linha, "Montar experimento", que pede ao agente um
  `run_experiment` com as `changes` daquela linha. Nada é gravado pela tela. Backend simulado:
  `reference-changes-mock.ts`.

### 4.11 Peso de cada peça e passivas que rendem menos

Decisão, medições e limites em `docs/decisoes.md` D44. As duas ferramentas são do grupo `plan` (definição em
`tools/plan-audit.cjs`) e usam a mesma técnica: tirar uma coisa da build dentro do PoB2, medir com o cálculo completo
e pôr de volta. A build salva nunca muda; o host descarrega a build da sessão do PoB2 depois de cada medição
(`LUA_MUTATING` em `engine/host-handlers.cjs`), e a Lua confere no fim que a build voltou aos mesmos números
(`restored`; se não voltou, a resposta é erro `RESTORE_FAILED` e nenhum número sai).

- **`audit_gear`** (`optimize/gear-audit.cjs`; Lua `gear_slots` e `gear_audit`): para cada item, joia, frasco e
  talismã equipado, o que a build perde em dano (a métrica principal), defesa (EHP) e maior golpe sem ele.
  - `weight_pct` é essa perda segundo o objetivo (`balanced` é a média de dano e defesa). `upgrade_order` é
    **heurística** (`heuristic.basis`): espaços vazios primeiro, depois as peças com menor perda. Peso baixo quer dizer
    peça fraca ou espaço que rende pouco nesta build, não prova que trocar ajuda; a troca se mede com
    `rank_upgrade_candidates` ou `simulate_item`.
  - O que explica a perda além dos modificadores da peça vem em `causes` (código e campos): `MAIN_SKILL_GRANTED` (a
    peça dá a skill principal; sem ela o PoB2 calcula outra skill, então o dano fica `null` e a peça fica sem peso),
    `SKILLS_LOST`, `MAIN_SKILL_STOPS`, `PASSIVES_LOST` (joia que segura passivas), `ALSO_UNEQUIPPED`,
    `ATTRIBUTE_REQUIREMENT_UNMET`, `SPIRIT_OVER_RESERVED`, `MANA_COST_ABOVE_POOL` e `RESIST_BELOW_CAP`. Só entra o
    problema que a remoção cria ou piora. Quando falta atributo ou espírito, o PoB2 mantém tudo funcionando: a linha
    leva `understated` (no jogo perde mais).
  - O que o PoB2 não conta nesta configuração tem `counted: false` e peso `null`, nunca zero: frasco ou talismã não
    marcado como em uso (`NOT_IN_USE`) e arma do outro conjunto (`OTHER_WEAPON_SET`, com `in_full_dps` quando uma skill
    do Full DPS usa aquele conjunto). Arma e segunda mão levam `weapon_set` (I ou II); a segunda mão vazia quando a
    arma ocupa as duas mãos é `MAIN_HAND_TAKES_BOTH` e não entra na ordem. Runas, joias encaixadas, espaços de talismã
    do cinto e skills dadas pela peça vêm em `notes`.
  - Espaço listado: o que tem item, mais os espaços abertos da build (os de equipamento, as armas do conjunto ativo, os
    frascos, os talismãs que o cinto permite e os soquetes de joia alocados). Vazio aparece como `status: empty`.
- **`audit_passives`** (`optimize/passive-audit.cjs`; Lua `passive_audit` e `passive_swap`): entre os pontos já
  gastos, quais rendem menos.
  - A unidade é o que dá para devolver agora sem desconectar a árvore: um nó de ponta, ou um notável (keystone,
    soquete) com as pequenas que levam só a ele. Cada unidade sai sozinha, é medida e volta. Uma estimativa rápida só
    ordena o trabalho (as mais fracas primeiro, para um corte de tempo deixar de fora as fortes); nenhum número
    mostrado é estimado.
  - `units` vêm da menor perda por ponto (`loss_per_point.score_pct`) para a maior, com pontos devolvidos, dano,
    defesa e maior golpe. Unidade sem mudança medida vai para `utility`: não verificada, nunca "inútil". Keystones,
    soquetes de joia (medidos com a joia: a perda é do soquete, do caminho e da joia) e passivas por conjunto de armas
    vêm à parte, fora da ordem. Nós de ascendência e de recompensa de quest nunca são unidades; `points` conta o que
    ficou de fora e os pontos em caminhos de que outras passivas dependem (`connecting`).
  - **Troca completa:** `reinvest: N` (as N mais fracas) ou `refund: [ids]` (no máximo 6) devolvem as unidades de
    verdade e a mesma busca gulosa do `suggest_passives` gasta os pontos. `trade.total` compara a build original com a
    final; `trade.verdict` é `BETTER`, `WORSE`, `MIXED` (um de dano e defesa sobe e o outro cai), `NEUTRAL` ou
    `SAME_TREE`. Busca limitada (`trade.search`): uma troca que não melhora ali não prova que nenhuma melhora.
- **Limite de tempo:** `time_limit_s` (20 s por padrão, até 90). O que não coube volta `not_measured` com
  `reason: TIME_LIMIT`, e `search.truncated` com o aviso `PARTIAL_RESULT`; a troca tem o próprio limite.
- **Tela:** a aba Itens da área Build tem "Peso de cada peça" e a aba Árvore tem "Passivas que rendem menos"
  (`ui/src/features/build/GearAudit.tsx` e `PassiveAudit.tsx`, ligados em `BuildLoadout.tsx`). Nada é medido ao abrir:
  o jogador escolhe o objetivo e clica em medir; o resultado fica no cache daquela build e objetivo
  (`audit-lib.ts`, `useAudit`). Na árvore, o jogador marca até 6 unidades e mede a troca. Os textos são da tela
  (`audit-text.ts`, D21). Backend simulado: `mock-audit.ts`, com dados inventados.
- **Testes:** `npm run test:copilot-audit` (motor falso) e `LODESTAR_POB_PATH=<PoB2> npm run test:copilot-audit-engine`
  (Deadeye e Titan no PoB2 real; §8).

### 4.12 Não calculado e de onde vem cada número

Decisão, prova e limites em `docs/decisoes.md` D45. Duas ferramentas do grupo `plan` (`tools/plan-origin.cjs`), só
de leitura: nenhuma grava na build nem muda o estado do PoB2.

- **`list_not_calculated`** (`optimize/not-calculated.cjs`, `M.not_calculated` em `pob/lua/copilot_origin.lua`):
  uma lista do que os números da build não incluem, do jeito que o próprio PoB2 marca. Cada entrada tem `kind`
  (`item`, `jewel`, `flask`, `charm`, `gem`, `skill_group`, `passive`, `quest_rewards`, `custom_modifier`), `code`,
  `severity`, onde está (`slot`, `node`, `group`/`gem_index`, `block`) e o motivo (`reason`). Três graus:
  - `missing`, fora por inteiro: item que o arquivo da build equipa e o PoB2 não carregou (`ITEM_NOT_LOADED`; o PoB2
    descarta item de base que não conhece e esvazia o slot, então só a comparação com o XML da revisão acha o caso),
    gema que o PoB2 não conhece (`UNKNOWN_GEM`, junto com `unrecognized_gems` do snapshot, sem repetir), grupo que o
    PoB2 não manteve (`GROUP_NOT_LOADED`, de `skill_groups.unloaded`) e recompensas de quest de build antiga
    (`QUEST_REWARDS_NOT_ALLOCATED`, §4.6). É o mais grave e vem primeiro, com o aviso `NOT_CALCULATED_MISSING`.
  - `line`, uma linha não lida: de item, joia, frasco ou charm contado (`ITEM_LINE_NOT_READ`, a mesma leitura do
    relatório do planejador, D39), de passiva alocada (`PASSIVE_LINE_NOT_READ`) e de Custom Modifiers
    (`CUSTOM_MODIFIER_NOT_READ`, a mesma leitura dos cenários, D35). `PARTLY_RECOGNIZED` traz em `unparsed` a parte
    não lida: o PoB2 deixa a linha inteira de fora nesse caso (`Item.lua` e `PassiveTree.lua` só usam a linha sem
    `extra`).
  - `inactive`, na build mas fora do cálculo pelo estado dela: frasco ou charm não ativo, gema ou grupo desligado,
    suporte que não se aplica a nenhuma skill do grupo ou foi substituído, joia em encaixe não alocado, item da outra
    arma (`OTHER_WEAPON_SET`), bloco de Custom Modifiers desligado. Se o item foi contado é lido do ambiente do
    cálculo (`env.player.itemList`, `env.flasks`, `env.charms`), não suposto pelo slot.
  - `complete` é sempre `false` e `not_covered` diz o que a conferência não vê: linha lida que não tem efeito no
    cálculo, modificador que espera uma opção da Configuração, mecânica de skill que o PoB2 não simula, mudança do
    jogo depois do PoB2 e, em build do planejador, o que ficou em `left_out` na importação (D39; não é guardado com a
    build). `checked` diz quanto foi conferido (itens, linhas, passivas, gemas, blocos, `file_compared`).
- **`explain_stat`** (`optimize/explain-stat.cjs`, `M.explain_stat`): para `damage`, `speed`, `crit_chance`,
  `crit_multiplier`, `life`, `energy_shield`, `mana`, `spirit`, `ehp`, `armour`, `evasion` e as quatro resistências
  (até 6 por chamada), a decomposição que o próprio PoB2 mostra ao passar o mouse no número da barra lateral
  (`Build:GetStatBreakdownKey`/`GetSidebarBreakdown`), passada pelo controle de decomposição dele
  (`CalcBreakdownControl:SetBreakdownData`), como a janela do PoB2 faz. Nenhuma fórmula é refeita aqui. O controle é
  um objeto de tela: volta ao estado de repouso depois de cada número, também em erro.
  - Seções: `formula` (as linhas do PoB2: base, increased, more, total), `mods` (os modificadores de um tipo, cada um
    com `kind` da fonte, `item`, `passive`, `gem`, `base`, `config`, `custom`, `quest` ou `other` com a palavra do
    PoB2 em `source_type`, o slot ou o nó, `type` `BASE`/`INC`/`MORE`/`OVERRIDE`/`FLAG` e o valor) e `table` (outras
    tabelas do PoB2, como slots e tipos de dano).
  - `totals` de cada tabela `mods`: o total do PoB2 por tipo de modificador, pelo mesmo agregado que o cálculo usa
    (`ModStore:Sum` e `More` com a configuração da skill que o controle usou), ao lado das linhas somadas (`listed`;
    produto para `MORE`) e `matches`. `by_kind` é a mesma soma por tipo de fonte. Não se usa o detalhamento por fonte
    da dica do PoB2: ele arquiva algumas linhas sob outra fonte e as partes não fecham com o total.
  - `damage` é o `TotalDPS` da skill principal, com a caixa "Skill Hit Damage" da aba Calcs (`HitDamage`); `summary`
    traz a coluna de todos os tipos, `detail: 'full'` acrescenta as colunas por tipo, o lado do inimigo e as conversões.
    Quando o dano de destaque da build é outro campo (DPS combinado, de lacaio), `screen_damage` e o aviso
    `DAMAGE_FIELD` dizem qual. `crit_multiplier` usa a linha "Crit Multiplier" da caixa `Crit`.
    O PoB2 devolve esse campo como fator (8,99) e o escreve como 899% (`pc = true` em `BuildDisplayStats.lua`); as
    ferramentas passam o fator e toda tela escreve a porcentagem por `shownValue` (`ui/src/lib/engine-text.ts`).
  - Onde o PoB2 não dá a origem, a ferramenta diz: `sourced: false` quando há só a fórmula (o `ehp` é assim: o PoB2
    não lista fontes do EHP), `available: false` com `reason` (`NO_SIDEBAR_ROW`, `NO_BREAKDOWN`, `BREAKDOWN_FAILED`,
    `POB_VERSION`) quando não há nada. `max_rows` corta linhas (`rows_more`), nunca os totais.
- **Tela** (aba Números, `ui/src/features/build/`): `NotCalculated.tsx` é o bloco "Não calculado" (fora por
  inteiro em tom de aviso, linhas não lidas no cinza tracejado do "não verificado", o que a build desligou fechado até
  pedir); `StatOrigin.tsx` faz cada número explicável virar botão (lupa nos cartões, sublinhado pontilhado nas
  tabelas; Tab e Enter abrem) que abre uma gaveta com a origem. Textos em `origin-text.ts`, tipos em
  `origin-types.ts`, backend simulado em `origin-mock.ts`. Sem a ferramenta no backend, a tela fica como antes.
- **Tempo** com o PoB2 0.26.0 na fixture `ranger-deadeye`, build já carregada: `list_not_calculated` ~10 ms,
  `explain_stat` 2 a 4 ms por número e ~16 ms para `damage`.

## 5. Telas (Generative UI)

O resultado das ferramentas do laboratório leva `view = { type, build, experiment | matrix | a, b }`, só com ids. O agente
(`agent/tool-gate.cjs`, `resultInfo`) copia esse `view` para `tool_result.info`, que também é gravado na conversa. A
tela desenha a partir do `view` e lê os dados de novo pelo id (`CopilotApi.call`), então uma conversa reaberta mostra as
mesmas telas com os dados atuais.

| `view.type` | Componente | O que mostra |
|---|---|---|
| `experiment` | `ui/src/features/lab/ExperimentBoard.tsx` | progresso e botão de parar; base; gráfico dano × defesa; candidatos com situação, hipótese, mudanças e deltas; "Guardar em branch"; o cenário do experimento e a marca "cenário hipotético" quando houver |
| `comparison` | `ComparisonView.tsx` | dano e defesa dos dois lados, o que mudou na estrutura e a tabela de medidas |
| `version_graph` | `VersionGraph.tsx` | branches (usar, comparar com a atual, trazer para a atual, apagar nome) e histórico com as linhas de cada branch; a lista de mudanças de cada revisão (§3), com o motivo ao lado da linha cujo nome de gema não foi lido; revisão com modificadores hipotéticos leva a marca |
| `scenario_matrix` | `ScenarioMatrix.tsx` | uma coluna por cenário e uma linha por variante: dano, EHP, vida, ES e resistências de cada célula, a variação contra a base no mesmo cenário, o que cada cenário configura e como o PoB2 leu cada linha hipotética |

A área **Laboratório** (`LabPage.tsx`) junta o resultado em foco (`LabView.tsx` escolhe o componente), a lista de
experimentos e a lista de matrizes de cenários da build. Os componentes só leem e formatam; nenhum número é calculado na
tela. A marca "cenário hipotético" (`HypotheticalBadge` em `shared.tsx`, âmbar) aparece em tudo que inclui modificadores
que o jogador não tem; linha que o PoB2 não leu aparece em cinza tracejado, com "não verificado" e o motivo.

## 6. Fora do MVP

- **Sandbox de mecânicas** e validador de regras do jogo além do PoB2: os modificadores hipotéticos (§9.1) cobrem o
  que a caixa Custom Modifiers do PoB2 lê; o que ela não lê, e toda mecânica que o PoB2 não modela, aparece como
  "não verificado".
- **Chefe específico pelo nome** e chefes de ato: o PoB2 tem categorias de inimigo (comum, chefe, pináculo, uber), não
  a ficha de cada chefe (§9.2).
- **Equipamento de cada nível** na progressão: vem do jogador ou do agente; a ferramenta não inventa itens (§9.5).
- **Tela da progressão por marcos e editor de cenários salvos:** hoje só pela conversa.
- **Novidade contra builds públicas:** não há banco de builds públicas; o agente não chama nada de inédito.
- **Busca evolutiva, MAP-Elites, banco vetorial, grafo de conhecimento:** as buscas que existem são as do motor
  (`suggest_passives`, `optimize_supports`) e a campanha de candidatos proposta pelo agente.
- **Benchmark do Jev:** o Jev entra como opção desligada (§4.1); medir se a ordem dele é melhor que a da heurística
  ainda não foi feito.
- **OAuth da GGG, leitura do personagem logado:** o cadastro OAuth está fechado (D5/D6); o MVP funciona sem login.
- **Automação do jogo:** nunca (regras da GGG, D2).

## 7. Como testar no app

1. **Abrir:** `npm run dev` com o Node 24.21.0 sozinho no PATH (ver `CLAUDE.md`, "Ambiente").
2. **PoB2:** em Configurações → Path of Building 2, escolha a origem: "Pasta minha" (a pasta do Path of Building 2
   que você instalou; o app só lê) ou "Gerenciado pelo Lodestar" (o app baixa o motor de cálculo do repositório
   oficial; §4.5). No primeiro uso, "Baixar o Path of Building 2" faz a segunda opção em um clique.
3. **Provedor de IA:** na mesma tela. `claude-code` usa a CLI `claude` já logada na máquina; `anthropic` e
   `openai-compatible` pedem a chave do jogador (guardada com `safeStorage`). Sem provedor, importar, comparar e as telas
   do laboratório funcionam; só o chat fica desligado.
4. **Importar uma build:** Visão geral → Importar build (código do PoB, XML, link, ou o arquivo `.build` do
   planejador do jogo; "Escolher arquivo" aceita vários `.build` e o `.zip` deles, §4.7). A tela pergunta se é a
   referência, o seu personagem ou outra build (§4.8). No primeiro uso, o app abre os primeiros passos
   (`#/primeiros-passos`), que levam do PoB2 até a primeira comparação.
5. **Conversar.** Exemplos que exercitam o ciclo inteiro:
   - "Quais são os pontos fracos desta build?"
   - "Teste quatro ideias diferentes para ganhar dano sem perder mais de 5% de vida efetiva. Inclua uma ideia fora do
     comum."
   - "Guarde o melhor candidato numa branch e compare com a principal."
   - "Faça uma rodada de refino combinando os dois melhores."
   - "Traga a branch para a principal." (pede confirmação)
   - "E se eu tivesse 30% mais dano contra inimigos com Choque? Como fica contra um chefe pináculo?" (cenário
     hipotético, §9.1)
   - "Compare a build em mapa, contra chefe de mapa, contra pináculo e com o inimigo eletrocutado." (matriz, §9.2)
   - "Como esta build estaria no nível 40 e no 70?" (progressão, §9.5)
   - Visão geral → **Nova build**, e depois "monte uma build de Spark do zero" (§9.4)
6. **Aba Laboratório:** o experimento aparece com o gráfico e os candidatos; "Guardar em branch" cria a branch sem
   mexer na principal; no grafo de versões dá para trocar de branch, comparar e trazer para a atual.

## 8. Testes

| Comando | O que cobre |
|---|---|
| `npm run test:pob-managed` | 16 casos do PoB2 gerenciado com rede simulada e arquivos inventados: nomes e manifest, instalação, integridade recusada, saída da pasta e endereço de fora recusados, atualização com troca atômica e volta, cálculo de teste que falha, troca que espera o motor, cancelar e retomar, sem espaço e limites de tamanho, sem rede e limite de pedidos, pasta do jogador intacta, atualizar sozinho ligado por padrão só no gerenciado (desligado salvo continua desligado; a troca espera o cálculo), outra pasta base, ponte da tela |
| `npm run test:copilot-repoe` | 7 casos do catálogo RePoE com tabelas inventadas e rede simulada: desligado, busca, mods, mods por base, runas, cache e versão nova, ferramentas |
| `npm run test:copilot-patches` | 16 casos da base de conhecimento (D34) com rede simulada e páginas inventadas: versões e datas, notas em seções, busca por termo, só o novo é baixado, cache sem rede, anúncios da Steam, PoB2 publicado, frescor e patches depois do PoB2, relógio das conferências, aviso, ferramentas. `npm run test:copilot-patches-live` confere as três fontes com rede real (6 pedidos) |
| `npm run test:copilot-jev` | 6 casos do Jev com rede simulada: desligado não pede nada, o que vai no pedido, julgamento e fator, falhas, novas tentativas, teste de chave |
| `LODESTAR_POB_PATH=<PoB2> npm run test:copilot-lab-engine` | 28 casos no PoB2 real (o último com o Jev simulado: julga só os simulados e não muda nenhum número): "e se" sem gravar, mudança inválida recusada, gravar é tudo ou nada (mudança que o PoB2 não aplica e mudança que não resolve: nada gravado, nem branch, com `failed` e `would_apply` pelo número na lista; sem `save`, `not_applied`), gravação em branch nova conferida do arquivo, experimento com candidato inválido, Pareto e finalistas, leitura do disco, promoção, rodada de refino, diff, merge `reapply` e `adopt`, troca e remoção de branch, promoção e merge que aplicam de novo também tudo ou nada e mudança já feita que não impede; o mesmo grupo nas duas revisões na Deadeye (grupo que sai ou entra no meio é uma linha, gema trocada, a Trinity do jogador e a do amuleto, dois Herald of Ash, dois grupos iguais ambíguos) e no `reapply` (destino com um grupo a menos ou a mais antes do grupo mudado, grupo removido no destino recusado sem gravar, duas revisões encadeadas), na promoção numa branch que andou e no candidato medido pela matriz em outra base; a mesma gema no mesmo grupo (destino que perdeu ou ganhou uma gema antes da posição gravada, gema trocada no destino recusada sem gravar, duas gemas iguais pela ordem ou ambíguas, gema posta numa revisão e trocada na seguinte, promoção e matriz) |
| `LODESTAR_POB_PATH=<PoB2> npm run test:copilot-scenarios-engine` | 20 casos no PoB2 real (D35): modificador reconhecido muda o número e o não lido volta marcado; hipotético recusado na `main`, salvo e marcado em branch, merge recusado; opções da Configuração; chaves dos presets conferidas contra o PoB2; cenário salvo e matriz (presets, salvo, campanha, hipotético, variante, candidatos de experimento); `scenario` em `apply_build_changes` e `run_experiment`; progressão por marcos com e sem itens; build do zero criada, montada e medida; recompensas de quest nos marcos com o mesmo efeito na 0.26.0 e na 0.27.0, build do zero com os nós de quest e aviso com `legacy: false`; linha hipotética não lida impede a gravação; Full DPS que o PoB2 não calcula, de build do zero e de build importada; numeração única dos grupos na Deadeye e na Witchhunter, grupo a grupo (`set_main_skill`, `set_full_dps` e `set_gem` acertam o grupo que `list_skills` mostra, nome e gemas; grupo fora do cálculo recusado; revisão salva no mesmo grupo) |
| `LODESTAR_POB_PATH=<PoB2> npm run test:copilot-engine` | 15 casos no PoB2 real; o das recompensas de quest (§4.6) segue o modelo da pasta: no antigo, nada é marcado e a revisão corrigida conta em dobro; no novo, aviso em cinco ferramentas, "e se" com aviso, antes e depois, revisão nova igual à referência da 0.26.0 e o modo de nós numa build de árvore 1_0. Também: grupo guardado à parte (`removed="true"`) na Deadeye sem a lança (listado como `SOURCE_GONE` com a skill, fora do resumo e do diff, de volta com a lança); `equip_item` com a numeração, os números e as marcas do laboratório e o dano do `simulate_item` (anel nas cinco fixtures; arma que tira as skills da antiga na Stormweaver e na Minions); `apply_quest_rewards` mantém a numeração dos grupos (só no modelo novo) |
| `npm run test:copilot-audit` | 9 casos de `audit_gear` e `audit_passives` (§4.11) com o motor falso: ordem dos espaços e vazios, peça que não conta, skill principal dada pela peça, causas e `understated`, unidades por perda por ponto, utilidade, grupos à parte, troca com veredito e passos, objetivo que muda o peso e a ordem mas não os números medidos, e erro `RESTORE_FAILED` |
| `LODESTAR_POB_PATH=<PoB2> npm run test:copilot-audit-engine` | 8 casos no PoB2 real (§4.11): Deadeye (conjunto de armas II) e Titan (keystones, passivas por conjunto). A build fica igual depois de cada medição, os números de uma peça e de uma unidade são os mesmos que a ponte herdada e o `passives_eval` medem, limite curto dá resultado parcial declarado, a troca é medida contra a build original, e os tempos são impressos |
| `LODESTAR_POB_PATH=<PoB2> npm run test:copilot-plan-engine` | 18 casos no PoB2 real (otimização de suportes e de passivos, candidatos de upgrade, plano de progressão, exportação para o planejador do jogo). Dois são da importação do `.build` (§4.7): o arquivo que o exportador do PoB2 escreve é importado de volta, com os ids vindos do PoB2 na hora do teste, e tudo o que ele lista entra na build; ids inventados (passivo, gema, único, slot, linha de modificador) saem em `left_out` e `unverified`; dois arquivos viram duas revisões, `list_build_stages` acha o estágio do nível e `compare_builds` compara com a build de origem; nível dado, `spare_attribute`, arquivo de outra árvore e arquivo sem classe |
| `npm run test:copilot-scale` e `LODESTAR_POB_PATH=<PoB2> npm run test:copilot-scale-engine` | 12 casos com motor falso e 8 no PoB2 real da tabela de escala (§4.9, D42): lista de atributos por build, linhas do jogador, esquema, tabela por meta e por unidade, resistências à parte, objetivo só de dano, linha não verificada, limite de tempo, avisos e cenário; no PoB2, Deadeye e Stormweaver dentro do tempo, cada quantidade confirmada pela última medição, ganhos iguais ao "e se" do laboratório, cenário sem mudar a configuração salva, erro no meio da busca e a build igual ao fim |
| `npm run test:copilot-reference` | 14 casos do `rank_reference_changes` (§4.10) com o PoB2 simulado e builds inventadas: o que vira candidato e vai à sessão, as listas (melhora, bloqueada, piora, neutra, não medida), objetivo, `changes` que o laboratório resolve, `kinds`, tempo esgotado, volta ao carregamento por candidato, etapas, referência do planejador, outra classe e outra árvore, nada gravado |
| `LODESTAR_POB_PATH=<PoB2> npm run test:copilot-reference-engine` | 7 casos no PoB2 real com a Deadeye como referência e o personagem tirado dela pelo laboratório: toda diferença vira linha, blocos com custo e devolução, a linha da sessão igual ao `apply_build_changes` sozinho, objetivo, nada gravado, referência de outra classe; imprime os tempos |
| `npm run test:copilot-origin` | 8 casos de `list_not_calculated` e `explain_stat` com motor falso (D45): grupo e leitura só, leitura do XML por slot e encaixe, ordem e graus, grupos fora e recompensas de quest, cortes sem mexer nos totais, sem origem, linhas que não fecham, PoB2 antigo, argumentos |
| `LODESTAR_POB_PATH=<PoB2> npm run test:copilot-origin-engine` | 8 casos no PoB2 real (D45): Deadeye, Minions e uma Deadeye com elmo de base inventada, linha de Custom Modifiers inventada e suporte inventado; toda tabela de modificadores fecha com o total do PoB2 em todos os números; vida, mana, espírito e resistências chegam ao número da build pelas partes; dano por fonte e por tipo; EHP só com fórmula; nada muda no PoB2 nem nas revisões |
| `npm run test:copilot-core`, `-agent`, `-host`, `-ui` | registro de ferramentas, agente, host e ponte IPC; o `-core` tem três casos das recompensas de quest com pastas e builds inventadas um da numeração dos grupos, um do pareamento de grupos entre revisões, um da mesma gema no mesmo grupo (a regra e `resolveRecordedOps` com grupos inventados) e oito do arquivo do planejador do jogo (§4.7, com arquivos `.build` inventados e o `.zip` montado no teste: leitor, limites do `.zip`, relatório, estágios como revisões com o PoB2 simulado, recusas com `reason`, `import_build` e `list_build_stages`, a frase do Mobalytics sem PoB; 54 no total); `npm run test:pob-data` lê o XML da build, inclusive o grupo `removed="true"` que fica de fora |

Sem `LODESTAR_POB_PATH` o teste do motor é pulado com aviso.

## 9. Cenários de theorycrafting (D35)

O jogador descreve uma situação em linguagem natural e o agente a traduz num cenário que o PoB2 mede. Um cenário tem
até três partes: **mudanças** na build (§2), **configuração de simulação** (inimigo e condições) e **modificadores
hipotéticos**. O agente diz o que o PoB2 mediu e o que ficou "não verificado" (`agent/system-prompt.md`, seção
"Scenarios").

### 9.1 Modificadores hipotéticos ("e se eu tivesse este efeito")

- A mudança `custom_modifiers` escreve as linhas na caixa **Custom Modifiers** do PoB2, num bloco próprio
  ("Lodestar hypothetical"); `mode`: `add` (padrão), `replace` ou `clear`. As linhas são em inglês, como o jogo escreve
  modificadores ("20% more Damage against Shocked Enemies").
- Cada linha volta em `hypothetical.modifiers` com `status`:
  - `recognized`: o `modLib.parseMod` do PoB2 leu a linha inteira; `parsed` traz o que ele entendeu (nome, tipo, valor).
  - `unsupported`: não entrou na build simulada. `reason` diz por quê: `NOT_RECOGNIZED` (o PoB2 não conhece a linha),
    `PARTLY_RECOGNIZED` (leu só uma parte; `unparsed` é o resto), `NOT_MODELLED`, `NO_EFFECT`, `PARSER_ERROR`.
- Linha lida pela metade **não é contada**: o próprio PoB2 a ignoraria na caixa, e contar meia linha seria um número
  que ninguém pediu. O resultado avisa `MODIFIER_NOT_VERIFIED` ("not verified", nunca "does not work").
- `hypothetical.active` e o aviso `HYPOTHETICAL` marcam que os números incluem efeitos que o jogador não tem. Sem
  `save` nada é gravado. Com `save`, só em outra branch: gravar, restaurar ou trazer para a `main` uma revisão com
  linhas hipotéticas é recusado (`CONFLICT`, `details.reason: 'hypothetical-on-main'`). A revisão guarda as linhas
  (`extra.hypothetical.lines`) e o grafo de versões e o diff as devolvem.
- Num experimento, o candidato com alguma linha não lida fica `unsupported` (não entra na disputa com um número
  incompleto).
- Limites: 20 linhas por mudança ou cenário, 300 caracteres por linha.

### 9.2 Cenários com nome e matriz de cenários

Um cenário é `{ name, enemy, level, enemy_level, enemy_resists, conditions, pob_config, custom_modifiers, note }`, ou
uma string: o nome de um cenário salvo, um preset, `campaign:<nível>` ou `current`. `use` parte de um cenário salvo ou
preset e acrescenta campos.

| Preset de inimigo | O que configura |
|---|---|
| `map` | monstro comum de mapa (contexto `MAP` do motor) |
| `map_boss` | chefe de mapa (contexto `BOSS`) |
| `pinnacle`, `uber` | `enemyIsBoss` = `Pinnacle` ou `Uber`, com nível e resistências no padrão do PoB2 |
| `build_config` | a aba Configuração da própria build |
| `campaign` (com `level`) | não é chefe, inimigo no nível do personagem e a penalidade de resistência do ato em que aquele nível cai, pela tabela do PoB2 |

- 25 presets de condição (`enemy_shocked`, `enemy_electrocuted`, `enemy_frozen`, `enemy_armour_broken`,
  `power_charges`, `low_life`…), cada um uma chave real da Configuração; `list_scenarios` mostra a chave de cada um. O
  teste confere todas contra a lista de opções do PoB2 do jogador.
- O cenário é montado **por cima** das chaves `pob_config` já salvas na configuração de simulação global
  (`set_simulation_config`); o que o cenário define ganha.
- `save_scenario` guarda em `<dados>/scenarios.json` (até 60; mesmo nome substitui) e, com uma build à mão, confere as
  chaves cruas contra o PoB2 (`unknown-config-key`) e classifica as linhas hipotéticas. `created_by` diz se foi o
  jogador ou o agente.
- `run_scenario_matrix`: `scenarios` (até 8) e, opcionais, `variants` (até 5 listas de mudanças) e/ou `experiment` +
  `candidates` (padrão: os finalistas). Cada célula é um cálculo do PoB2; a variante é aplicada de novo em cada
  cenário. Estados da célula: `simulated`, `unsupported` (alguma linha ou chave não lida: os números não a incluem),
  `invalid`, `failed`, `skipped`. `vs_base`: contra a base no mesmo cenário. `vs_reference`: contra a mesma linha no
  primeiro cenário. Nada é gravado na build. `counts` traz `cells`, `measured`, `not_verified` e `not_measured`: uma
  célula `unsupported` também foi calculada pelo PoB2, então conta como medida e, à parte, como não verificada; só
  `invalid`, `failed` e `skipped` são não medidas. A tela escreve a contagem no cabeçalho da matriz.
- A matriz fica em `<dados>/scenario-runs/mx-<id>.json` (as 40 mais novas); `get_scenario_matrix` lê uma pelo id ou
  lista as de uma build. `delete_build` leva as matrizes da build.
- `apply_build_changes` e `run_experiment` aceitam `scenario`: o "antes", o "depois" e todos os candidatos são medidos
  sob ele.
- **Não coberto:** chefe específico pelo nome. O PoB2 só tem categorias; para um chefe em particular é preciso
  informar `enemy_level` e `enemy_resists` (o PoE2DB, quando ligado, tem os números). Linhas de inimigos diferentes
  não se comparam como se fossem a mesma luta; o agente é instruído a dizer isso.

### 9.3 Opções da Configuração do PoB2

`get_simulation_options` lê `Modules/ConfigOptions.lua` pela sessão da build: `key` (a que `set_simulation_config`,
`set_config` e um cenário aceitam), `label`, `type` (`check`, `count`, `list`…), `options` de uma lista, `default`,
`value` (o valor em vigor), `set`, `section` e `relevant`. Por padrão só as que o PoB2 mostra para a build (o `shown()`
do controle; 103 de 577 na fixture `ranger-deadeye`); `search`, `section`, `keys` e `all` ampliam. Também devolve os
blocos de Custom Modifiers da build, com a origem (`build`, `hypothetical`, `scenario`).

### 9.4 Build do zero

- `list_build_classes`: classes e ascendências da árvore do PoB2 do jogador (nada disso fica no repositório).
- `create_build({ class, ascendancy?, level?, name? })`: o PoB2 cria a build vazia e grava o XML; ela entra no registro
  como `r1` (origem `created`) e vira a ativa. Sem `name`, o backend grava só o que o PoB2 sabe (ascendência ou
  classe e o nível, como `Stormweaver 60`) e marca `from_scratch.default_name`; palavra de idioma é com a tela (D21),
  que escreve o nome padrão em pt-BR ou en (`build.new.defaultName`) e manda como `name`. Classe ou ascendência que não existe: `INVALID_ARGS` com
  `details.reason` `unknown-class` ou `unknown-ascendancy` e a lista válida. Num PoB2 com as recompensas de quest como
  nós da árvore (0.27.0 ou mais), a build nasce com os nós de quest padrão alocados (de graça), ditos em
  `from_scratch.quest_rewards` e no `next` (§4.6).
- Montagem só com mudanças estruturadas (§2): `set_ascendancy`, `add_skill_group`, `allocate_passive` por nome (com o
  caminho e `attribute`), `equip_item` pelo texto do item, `set_level`. Uma gema nova entra no maior nível que o
  personagem pode usar.
- Na tela: **Nova build** ao lado de **Importar build** na Visão geral (`ui/src/features/build/NewBuildPanel.tsx`),
  com classe, ascendência, nível e nome; depois de criar, o aviso oferece "Montar com o agente".
- Enquanto faltar arma, equipamento ou atributo, o agente é instruído a dizer o que falta em vez de interpretar os
  números de um personagem pela metade.
- **Full DPS** (decidido pelo dono em 2026-12-20, D35): num grupo criado pelo Lodestar, só a skill principal entra no
  Full DPS. Outro grupo entra só a pedido: `include_in_full_dps: true` no `add_skill_group` ou a mudança
  `{ type: 'set_full_dps', group, include_in_full_dps: true | false | null }` (`null` devolve à regra; num grupo que
  não foi criado pelo Lodestar volta `skipped` com `NOT_CREATED_BY_LODESTAR`). O agente só pede quando o jogador diz
  que usa as duas skills juntas.
  - Pedido numa skill sem dano segundo o PoB2 entra, mas volta com `FULL_DPS_NO_DAMAGE` e
    `full_dps.groups[].deals_damage: false`, com `damage_reason` `NO_DAMAGE_SKILL` (aura, buff, marca) ou
    `NO_DAMAGE_MEASURED` (skill de dano que o PoB2 mede como zero agora, por exemplo um ataque sem arma). Para decidir,
    o PoB2 mede o grupo como skill principal (`get_skill_report`) e olha os campos que ele soma no Full DPS.
  - `set_main_skill` leva a marca automática para a nova principal; a marca pedida fica. Build importada fica como o
    jogador marcou (`reason: 'imported'`; grupo dado por item ou passiva: `item`).
  - Respostas: `full_dps.groups` (grupo, skill, `included`, `reason`: `main`, `not_main`, `explicit`, `imported`
    ou `item`), `full_dps.counted` e `full_dps.entries` (o que cada skill somou, do PoB2) em `calc_stats` e
    `apply_build_changes`; `full_dps: { included, reason }` por grupo em `list_skills` e `get_build_summary` (pelo
    mesmo número do grupo; `null` no grupo do arquivo que o PoB2 não calcula, §2). Quando o dano principal é o Full DPS de mais de uma skill,
    `primary_dps.sum_of` lista as skills e a Visão geral escreve "Soma de N skills" sob o número.
  - As marcas viajam na revisão (`extra.full_dps.marks`), porque o XML do PoB2 só guarda `includeInFullDPS`;
    revisões de antes desta regra não têm marcas e ficam como estavam.

### 9.5 Progressão por marcos de nível

`simulate_progression({ levels | milestones, gear, enemy, passive_order, objective, quest_rewards })` mede a build em
níveis anteriores (padrão 20, 40, 60 e 80; a última linha é sempre a build como está). Em cada marco o PoB2 calcula a
build com:

| O que muda no marco | De onde vem |
|---|---|
| Pontos de passiva: `nível - 1` + pontos de missão dos atos concluídos | regra e tabela do PoB2 (`build.acts`, `Data/QuestRewards.lua`); ou `milestones[].passive_points` |
| Quais passivas ficam | a ordem da build pronta: as de `passive_order` primeiro (com o caminho), depois a heurística do plano (`M.plan_data`) |
| Pontos de ascendência | regra prática: 2 no 22, 4 no 38, 6 no 60, 8 no 75 (não é dado do PoB2); ou `milestones[].ascendancy_points` |
| Gemas | no maior nível que o personagem usa, nunca acima do nível na build pronta; a que ainda não pode ser usada é desligada |
| Equipamento | `gear`: `none` (padrão, sem equipamento), `target_usable` (os itens da build pronta que o nível já equipa) ou `target`; `milestones[].items` equipa por cima os itens daquele nível |
| Recompensas de missão | desligadas quando a área está acima do nível do marco: as opções da Configuração (até a 0.26.0) ou, da 0.27.0 em diante, os nós de quest e as linhas do grupo "Quest rewards (Lodestar)", com o nível da área tirado da tabela da 0.26.0 (§4.6) |
| Inimigo | na campanha, o preset `campaign` daquele nível; depois dela, a configuração atual com o nível do inimigo limitado ao do personagem |

- A última linha (`phase: target`) é a build como toda outra ferramenta mede. O dano principal é o Full DPS só
  quando a build lista habilidades nele **e** o PoB2 devolveu um número: com uma habilidade disparada sem taxa (o
  suporte Living Lightning, no PoB2 0.26.0) o Full DPS sai sem número e chega como `null`; aí vale o número da
  habilidade principal e a resposta traz o aviso `FULL_DPS_NOT_A_NUMBER` (`main/src/pob/pob-verdict.cjs`,
  `engine/metrics.cjs`). `null` do PoB2 nunca é lido como zero medido.
- A resposta traz `hypotheses`: o que a ferramenta supôs (`passive_order`, `passive_points`, `ascendancy_points`,
  `gems`, `gear`, `enemy`, `quest_rewards`), cada uma com a base (`heuristic`, `given`, `pob2 rule`…). O agente deve
  dizê-las ao jogador.
- Marco sem itens é medido **sem equipamento**. Sem arma, uma habilidade de ataque dá dano 0: a linha leva o problema
  `NO_WEAPON` e o agente diz "não medido", não "0 de dano".
- Diferente de `create_progression_plan` (a lista do que pegar e quando), esta ferramenta mede. Nada é gravado.
