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

### 4.4 Base de conhecimento sempre atualizada (D34)

O que o agente sabe do jogo tem data. Este bloco mantém três datas à vista e faz o agente levar isso em conta: o patch
mais novo do jogo, a versão do PoB2 do jogador contra a publicada, e a versão do catálogo RePoE. Fontes, pedidos,
cache e licenças estão em [`dados.md`](dados.md), fonte 9.

- **Arquivos:** `main/src/copilot/knowledge/patches.cjs` (notas de patch), `pob-release.cjs` (PoB2 publicado) e
  `freshness.cjs` (junta tudo e agenda). Criados em `createCopilot` (`index.cjs`): `services.patches`,
  `services.pobRelease`, `services.freshness`.
- **Ferramentas** (grupo `knowledge`):

  | Ferramenta | Para quê |
  |---|---|
  | `list_game_patches` | os patches conhecidos, do mais novo para o mais antigo: versão, data, URL da nota, se a nota está guardada e `pob_relation` |
  | `get_patch_notes` | a nota de um patch em texto (`version` ou `"latest"`), inteira aos pedaços, uma seção (`section`) ou a partir de uma linha (`find`) |
  | `search_patch_notes` | o que os patches dizem de um termo: por patch, a seção e o trecho; olha os `versions` mais novos e toda nota antiga já guardada |

  As três levam `pob_relation` (`after`, `same_day`, `before`, `unknown`) em relação ao PoB2 do jogador.
  `get_game_version_info` passa a trazer `freshness`, com o mesmo estado da tela. Com a chave `wiki` desligada as
  três saem da oferta, porque todo pedido delas vai à poe2wiki.net.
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
2. **PoB2:** em Configurações → Build Lab, escolha a pasta do Path of Building 2 (PoE2). O app não baixa o PoB2.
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
| `npm run test:copilot-repoe` | 7 casos do catálogo RePoE com tabelas inventadas e rede simulada: desligado, busca, mods, mods por base, runas, cache e versão nova, ferramentas |
| `npm run test:copilot-patches` | 16 casos da base de conhecimento (D34) com rede simulada e páginas inventadas: versões e datas, notas em seções, busca por termo, só o novo é baixado, cache sem rede, anúncios da Steam, PoB2 publicado, frescor e patches depois do PoB2, relógio das conferências, aviso, ferramentas. `npm run test:copilot-patches-live` confere as três fontes com rede real (6 pedidos) |
| `npm run test:copilot-jev` | 6 casos do Jev com rede simulada: desligado não pede nada, o que vai no pedido, julgamento e fator, falhas, novas tentativas, teste de chave |
| `LODESTAR_POB_PATH=<PoB2> npm run test:copilot-lab-engine` | 13 casos no PoB2 real (o último com o Jev simulado: julga só os simulados e não muda nenhum número): "e se" sem gravar, mudança inválida recusada, gravação em branch nova conferida do arquivo, experimento com candidato inválido, Pareto e finalistas, leitura do disco, promoção, rodada de refino, diff, merge `reapply` e `adopt`, troca e remoção de branch |
| `npm run test:copilot-core`, `-agent`, `-host`, `-ui` | registro de ferramentas, agente, host e ponte IPC |

Sem `LODESTAR_POB_PATH` o teste do motor é pulado com aviso.
