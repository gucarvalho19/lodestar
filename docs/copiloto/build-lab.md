# Build Lab: como funciona e como testar

O Build Lab é o MVP do rumo novo do Lodestar (`docs/decisoes.md` D25): um aplicativo separado do jogo para planejar,
modificar, comparar e otimizar builds de Path of Exile 2 por conversa, em que o agente propõe hipóteses e o Path of
Building 2 calcula. Este documento descreve o que existe, onde está no código e como testar.

Regra que vale para tudo abaixo: **os números vêm do PoB2, nunca do modelo**. O agente escolhe o que testar e explica o
resultado; quem mede é o motor (`main/src/copilot/engine/engine.cjs`, sobre `main/src/pob/pob-worker.cjs`).

## 1. O que o MVP faz

| Capacidade | Onde |
|---|---|
| Importar build (código do PoB, XML, link de pobb.in, poe.ninja, Mobalytics, PoE Vault) | `import_build` (`tools/build-tools.cjs`) |
| Alterar a build por mudanças estruturadas e medir antes/depois | `apply_build_changes` (`tools/lab-tools.cjs`, `lab/lab.cjs`, `M.apply_changes` em `main/src/pob/lua/copilot_bridge.lua`) |
| Revisões que nunca são sobrescritas, em branches | `store/build-store.cjs` (`createBranch`, `switchBranch`, `deleteBranch`, `addRevision`) |
| Diff estrutural entre duas revisões | `diff_build_revisions` |
| Merge de branch, sempre recalculado | `merge_build_branch` |
| Campanha de experimento com candidatos isolados, fronteira de Pareto e finalistas | `run_experiment`, `get_experiment`, `cancel_experiment` |
| Guardar um candidato numa branch | `promote_experiment_candidate` |
| Telas geradas a partir do resultado das ferramentas | `ui/src/features/lab/` |

O que **não** entra no MVP (seção 6): sandbox de mecânicas, banco de builds públicas, busca evolutiva própria, Jev,
OAuth da GGG, automação do jogo.

## 2. Mudanças estruturadas

Uma mudança é um objeto com `type`. O agente nunca escreve XML.

| `type` | Campos |
|---|---|
| `allocate_passive`, `deallocate_passive` | `node` (id ou nome exato) |
| `set_gem` | `group`, `gem`, `gem_index` (omitir para adicionar), `level`, `quality` |
| `remove_gem` | `group`, `gem_index` |
| `equip_item` | `item_text` (texto do jogo), `slot` |
| `unequip_item` | `slot` |
| `set_config` | `key` (variável da Configuração do PoB), `value` (`null` = padrão) |
| `set_level` | `level` |
| `set_main_skill` | `group` |

- A lista é aplicada inteira, na ordem, numa sessão do PoB2; o resultado traz cada mudança com `applied`, `skipped` ou
  `failed` e o motivo.
- Sem `save`, nada é gravado (é um "e se"). Com `save: true`, a build como o próprio PoB2 a grava
  (`build:SaveDB`) vira uma **revisão nova** na branch pedida, e é carregada de novo do arquivo para conferir os números
  (aviso `VERIFY_DRIFT` se o arquivo salvo não der o mesmo resultado).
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
  como diferença. Sai: passivas adicionadas e removidas, gemas por grupo, itens por slot, configuração, nível e os
  números dos dois lados sob a mesma configuração de simulação.
- **Merge** (`merge_build_branch`): nunca soma deltas. `reapply` aplica de novo, na ponta da branch de destino, as
  mudanças gravadas nas revisões da branch de origem (todas ou as escolhidas em `revisions`), e o PoB2 recalcula a build
  combinada; `adopt` leva a build da branch como está. O resultado é uma revisão nova com os dois pais. Sempre pede
  confirmação.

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

### 4.4 PoB2 gerenciado pelo app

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
  versão anterior", "Atualizar sozinho quando sair versão nova" (desligado por padrão: `AUTO_UPDATE_DEFAULT`), pasta
  base. Os erros chegam como código (`OFFLINE`, `INTEGRITY`, `NO_SPACE`, `SMOKE_FAILED`, `ENGINE_BUSY`, ...) e a tela
  escreve o texto (`settings.pob.m.err.*`).
- **Fora do app:** `npm run pob:managed -- install --dir <pasta de teste>` instala a versão publicada em
  `<pasta>/pob2/<versão>` e faz o cálculo de teste (`check`, `status` e `rollback` também existem). Use uma pasta
  fora do repositório: os arquivos do PoB2 nunca entram nele.
- **Backend simulado** (`LODESTAR_COPILOT_MOCK=1`) e `npm run ui:dev`: um repositório inventado em memória
  (`pob-managed-fake.cjs`) e um download simulado, com os mesmos campos; nenhum pedido sai.
- **PoB2 0.27.0:** está em `TESTED_POB_VERSIONS` (conferida com as três suítes do motor, D36). Nela as recompensas
  de quest passaram da aba Config para nós da árvore; o que o app faz com builds salvas antes está em §4.5.
- **Conferir uma versão nova do PoB2:** rode `test:copilot-engine`, `-lab-engine` e `-plan-engine` com
  `LODESTAR_POB_PATH` na pasta nova e na última conferida, compare os valores (`KNOWN_DEADEYE` em
  `scripts/test-copilot-engine.mjs` tem os números por versão) e só então acrescente a versão a
  `TESTED_POB_VERSIONS` (`main/src/pob/pob-versions.cjs`; `test:copilot-core` confere a lista).

### 4.5 Recompensas de quest em builds de antes do PoB2 0.27.0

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
- **Backend simulado:** com a pasta simulada em 0.27.0 ou mais (`C:\PoB2-0.27.0`), a build do mock vem afetada até
  o `apply_quest_rewards` com `save`; no `npm run ui:dev` a segunda build do exemplo vem afetada.

## 5. Telas (Generative UI)

O resultado das ferramentas do laboratório leva `view = { type, build, experiment | a, b }`, só com ids. O agente
(`agent/tool-gate.cjs`, `resultInfo`) copia esse `view` para `tool_result.info`, que também é gravado na conversa. A
tela desenha a partir do `view` e lê os dados de novo pelo id (`CopilotApi.call`), então uma conversa reaberta mostra as
mesmas telas com os dados atuais.

| `view.type` | Componente | O que mostra |
|---|---|---|
| `experiment` | `lab-view.component.ts` | progresso e botão de parar; base; gráfico dano × defesa; candidatos com situação, hipótese, mudanças e deltas; "Guardar em branch" |
| `comparison` | idem | dano e defesa dos dois lados, o que mudou na estrutura e a tabela de medidas |
| `version_graph` | idem | branches (usar, comparar com a atual, trazer para a atual, apagar nome) e histórico com as linhas de cada branch |

A aba **Laboratório** (`lab-workspace.component.ts`) junta o resultado em foco, o grafo de versões e a lista de
experimentos da build. Os componentes só leem e formatam; nenhum número é calculado na tela.

## 6. Fora do MVP

- **Sandbox de mecânicas** e validador de regras do jogo além do PoB2: o que o PoB2 não modela aparece como
  "não verificado".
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
   oficial; §4.4). No primeiro uso, "Baixar o Path of Building 2" faz a segunda opção em um clique.
3. **Provedor de IA:** na mesma tela. `claude-code` usa a CLI `claude` já logada na máquina; `anthropic` e
   `openai-compatible` pedem a chave do jogador (guardada com `safeStorage`). Sem provedor, importar, comparar e as telas
   do laboratório funcionam; só o chat fica desligado.
4. **Importar uma build:** aba Build → Importar (código do PoB, XML ou link).
5. **Conversar.** Exemplos que exercitam o ciclo inteiro:
   - "Quais são os pontos fracos desta build?"
   - "Teste quatro ideias diferentes para ganhar dano sem perder mais de 5% de vida efetiva. Inclua uma ideia fora do
     comum."
   - "Guarde o melhor candidato numa branch e compare com a principal."
   - "Faça uma rodada de refino combinando os dois melhores."
   - "Traga a branch para a principal." (pede confirmação)
6. **Aba Laboratório:** o experimento aparece com o gráfico e os candidatos; "Guardar em branch" cria a branch sem
   mexer na principal; no grafo de versões dá para trocar de branch, comparar e trazer para a atual.

## 8. Testes

| Comando | O que cobre |
|---|---|
| `npm run test:pob-managed` | 14 casos do PoB2 gerenciado com rede simulada e arquivos inventados: nomes e manifest, instalação, integridade recusada, saída da pasta e endereço de fora recusados, atualização com troca atômica e volta, cálculo de teste que falha, troca que espera o motor, cancelar e retomar, sem espaço e limites de tamanho, sem rede e limite de pedidos, pasta do jogador intacta, atualizar sozinho desligado por padrão, outra pasta base, ponte da tela |
| `npm run test:copilot-repoe` | 7 casos do catálogo RePoE com tabelas inventadas e rede simulada: desligado, busca, mods, mods por base, runas, cache e versão nova, ferramentas |
| `npm run test:copilot-jev` | 6 casos do Jev com rede simulada: desligado não pede nada, o que vai no pedido, julgamento e fator, falhas, novas tentativas, teste de chave |
| `LODESTAR_POB_PATH=<PoB2> npm run test:copilot-lab-engine` | 13 casos no PoB2 real (o último com o Jev simulado: julga só os simulados e não muda nenhum número): "e se" sem gravar, mudança inválida recusada, gravação em branch nova conferida do arquivo, experimento com candidato inválido, Pareto e finalistas, leitura do disco, promoção, rodada de refino, diff, merge `reapply` e `adopt`, troca e remoção de branch |
| `LODESTAR_POB_PATH=<PoB2> npm run test:copilot-engine` | 12 casos no PoB2 real; o das recompensas de quest (§4.5) segue o modelo da pasta: no antigo, nada é marcado e a revisão corrigida conta em dobro; no novo, aviso em cinco ferramentas, "e se" com aviso, antes e depois, revisão nova igual à referência da 0.26.0 e o modo de nós numa build de árvore 1_0 |
| `npm run test:copilot-core`, `-agent`, `-host`, `-ui` | registro de ferramentas, agente, host e ponte IPC; o `-core` tem três casos das recompensas de quest com pastas e builds inventadas (41 no total) |

Sem `LODESTAR_POB_PATH` o teste do motor é pulado com aviso.
