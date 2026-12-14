# Copiloto: como a interface liga o backend real

Estado em 2026-12-14, branch `feat/copilot-mvp`. O backend do copiloto (motor, ferramentas, conhecimento, mercado,
agente, voz) e a interface (aba Copiloto, chat, configurações, voz, janela de item) estão integrados, e o app
empacotado foi conferido (ver `como-testar.md`). Este guia diz o que a interface chama, o que vem de volta e o que entrou
nos arquivos dela (`main/src/main.cjs`, `main/src/preload.cjs`, `ipc/types.ts`, `ipc/copilot.ts`,
`main/src/copilot/copilot-ipc.cjs`, `main/src/shortcuts/hotkeys.cjs`, `package.json` › `build`).

Documentos ao lado: `ferramentas-referencia.md` (todas as ferramentas, gerado do toolbox real, com um exemplo real de
cada), `agente.md` (provedores, isolamento do CLI, o que sai da máquina), `voz.md`, `dados.md`, `ferramentas.md`
(motor), `poc-relatorio.md` (paridade e tempos).

Fonte de tudo o que está aqui: `main/src/copilot/app-host.cjs`, `main/src/copilot/index.cjs`,
`main/src/copilot/agent/`, `main/src/copilot/voice/` e as saídas reais de `scripts/test-copilot-host.mjs`,
`scripts/test-copilot-e2e.mjs` e `scripts/copilot-tools-doc.mjs`.

## 1. Ligar no processo principal

Um objeto só: `createCopilotHost`. Ele monta o copiloto (`createCopilot`), o agente (`createAgent`) e a voz
(`createVoice`), guarda a configuração e as chaves e não faz `require('electron')`: o `main.cjs` injeta o que é do
Electron.

```js
// main/src/main.cjs, dentro de app.whenReady() (depois de cxIpc.registerCxIpc())
const { safeStorage, net, ipcMain } = require('electron');
const { createCopilotHost } = require('./copilot/app-host.cjs');
const { currencyExchange } = require('./economy/cx-ipc.cjs');
const { registerVoiceIpc } = require('./copilot/voice/index.cjs');

const copilotHost = createCopilotHost({
  userDataDir: app.getPath('userData'),          // o copiloto usa <userData>/copilot
  safeStorage,                                    // chaves com DPAPI; sem cifra disponível a chave é recusada
  log: dlog,                                      // nunca recebe segredo
  getAppConfig: () => shared.config,              // usa pob.pobPath e price.league como padrão
  fetchImpl: (url, init) => net.fetch(url, init), // rede do mercado (proxy do sistema, só o main fala com a rede)
  currencyExchange,                               // getter: a aba Economia e o copiloto usam a mesma bolsa e o mesmo cache
  // importer: <importador de links do app>,      // opcional: links que só o app sabe ler (ver ferramentas.md)
  buildSource,                                    // as builds do Upgrader (seção 2.1); sem ele, cadastro próprio
});
shared.copilotHost = copilotHost;
shared.copilotVoice = copilotHost.voice;           // o hotkeys.cjs lê daqui (seção 6)
registerVoiceIpc(ipcMain, copilotHost.voice, { isTrusted: (wc) => wc === shared.mainWin?.webContents });
copilotHost.voice.ready.then(() => registerHotkeys());
copilotHost.voice.onEvent((e) => { if (e.type === 'config') registerHotkeys(); });

// before-quit: encerra turnos abertos, o sidecar da voz e o processo do PoB2
app.on('before-quit', () => { copilotHost.shutdown(); });
```

O `copilot-ipc.cjs` da UI deixa de criar `createCopilot`/`createAgent` e de guardar configuração e chaves: passa a
receber `copilotHost` e repassar as chamadas (seção 5).

## 2. API do `createCopilotHost`

### Opções

| Opção | Obrigatória | O que é |
|---|---|---|
| `userDataDir` | sim | `app.getPath('userData')`. Os arquivos ficam em `<userData>/copilot/`. |
| `safeStorage` | não | O `safeStorage` do Electron (`isEncryptionAvailable`, `encryptString`, `decryptString`). Sem ele, chaves são recusadas. |
| `log` | não | `(msg, meta) => void`. Só metadados; chave e token nunca chegam aqui. |
| `getAppConfig` | não | Devolve a configuração do app. Usa `pob.pobPath` (PoB2) e `price.league` (liga) como padrão. |
| `fetchImpl` | não | Rede do mercado. No app: `net.fetch`. Sem ele, o `fetch` do Node. |
| `currencyExchange` | não | A `CurrencyExchange` do app ou o getter `currencyExchange` de `economy/cx-ipc.cjs`. Liga a bolsa oficial ao mercado. |
| `importer` | não | Importador de links do app, repassado ao motor. |
| `buildSource` | não | Fonte de builds (`createUpgraderBuildSource`, seção 2.1). Com ela, a lista e a build ativa são as do Upgrader. Sem ela (CLI, MCP, testes), o motor usa o cadastro próprio. |
| `env` | não | Ambiente (padrão `process.env`; o motor lê `LODESTAR_POB_PATH`). |
| `copilotOptions`, `agentProviders`, `voiceOptions` | não | Para testes (serviços falsos, provedor roteirizado, sidecar falso). |

### O que devolve

| Campo | Uso |
|---|---|
| `config` | Configuração do copiloto: `get()`, `set(patch)`, `defaults()`, `onChange(fn)`, `providers` (ids aceitos), `file`. |
| `secrets` | Chaves: `names` (objeto com os nomes aceitos), `list()`, `has(name)`, `set(name, value)`, `remove(name)`, `available()`. Não existe `get`: a chave nunca volta. |
| `agent` | O agente com a trava de ligado/desligado (abaixo). |
| `voice` | O serviço de voz (`voz.md`): `transcribe`, `synthesize`, `status`, `warmup`, `getConfig`, `setConfig`, `keys`, `setKey`, `onEvent`, `ptt`, `recordingEnded`, `isEnabled`, `currentConfig`, `ready`, `dispose`. |
| `toolbox` | `list()` e `call(name, args, { signal, timeoutMs })` (seção 3). Funciona com o copiloto desligado: as telas do app (Build, simular item, revisões) usam o motor sem IA. |
| `copilot` | O objeto de `createCopilot`: `engine`, `toolbox`, `services` (`engine`, `store`, `knowledge`, `market`), `dataDir`, `shutdown`. |
| `status({ probeProviders })` | Retrato para a tela de configurações e o cabeçalho do chat (abaixo). |
| `isActive()` | `true` quando há provedor escolhido e o copiloto está ligado. |
| `shutdown()` | Cancela turnos, para a voz e o processo do PoB2. Chame no `before-quit`. |
| `dataDir` | `<userData>/copilot`. |

### Configuração (`config.get()`)

Saída real (`scripts/test-copilot-host.mjs`, depois de `config.set({ provider, enabled: true })`):

```json
{
 "v": 1, "enabled": true, "provider": "claude-code",
 "claudeCode": { "path": "", "model": "", "effort": "" },
 "anthropic": { "model": "", "effort": "", "baseUrl": "" },
 "openaiCompatible": { "baseUrl": "", "model": "" },
 "pobPath": "", "league": "", "language": "", "writeTools": null, "limits": null
}
```

| Campo | Regra |
|---|---|
| `enabled` | Começa `false`. Só com `enabled: true` **e** `provider` escolhido o agente conversa. |
| `provider` | `claude-code`, `anthropic`, `openai-compatible` ou `auto`; `null` = não escolhido (estado inicial). Valor desconhecido vira `null`. |
| `claudeCode.path/model/effort` | Caminho do `claude.exe` (vazio = PATH e `~/.local/bin`), modelo (`haiku`, `sonnet`, `opus` ou vazio = padrão do CLI), esforço (`low`…`max`). |
| `anthropic.model/effort/baseUrl` | Vazio = padrão do agente (`claude-opus-5-5`, `medium`, `api.anthropic.com`). |
| `openaiCompatible.baseUrl/model` | Ex.: `http://localhost:11434/v1` e `qwen3` (Ollama, sem chave), ou `https://api.openai.com/v1` com chave. |
| `pobPath` | Pasta do PoB2 só do copiloto. Vazio = `pob.pobPath` do app, depois `LODESTAR_POB_PATH`, depois descoberta automática. Lido a cada chamada, sem reiniciar nada. |
| `league` | Liga do mercado. Vazio = `price.league` do app, depois a liga atual do trade (poe.ninja). |
| `language` | Idioma das respostas (`pt-BR`, `en`…). Vai como `context.language` quando o turno não traz um. Vazio = pt-BR. |
| `writeTools`, `limits` | `null` = padrões do agente (`agente.md`). |

`config.set(patch)` mescla por seção (`{ anthropic: { model } }` muda só esse campo), valida, grava de forma atômica e
avisa os ouvintes de `onChange` com `{ type: 'config', config }`. Desligar (`enabled: false`) cancela o turno em
andamento. Configuração de voz não passa por aqui: use `voice.setConfig` (ela valida e re-registra o atalho).

### Chaves (`secrets`)

Nomes aceitos (`secrets.names` = `{ anthropic, openaiCompatible, voiceOpenai, voiceElevenlabs }`): `anthropic.apiKey`,
`openai-compatible.apiKey`, `copilot.voice.openai`, `copilot.voice.elevenlabs`. São os nomes que o agente e a voz
pedem.

- `secrets.set(name, value)`: cifra com `safeStorage.encryptString` e grava em base64 em
  `<userData>/copilot/copilot-secrets.json`. Valor vazio apaga. Sem cifra disponível lança
  `CopilotError('UNAVAILABLE', …, { reason: 'NO_SECURE_STORAGE' })` e não grava nada. Nome fora da lista: `INVALID_ARGS`.
- `secrets.list()`: `[{ name, present }]`. É o que a UI mostra ("chave salva" / "sem chave").
- As chaves de voz também podem ser gravadas por `voice.setKey('openai' | 'elevenlabs', valor)`, que passa pelo mesmo
  cofre.

Verificado em `test:copilot-host`: o arquivo não contém a chave, nem `status()`, nem o log, nem
`copilot-settings.json`.

### Agente (`agent`)

Mesma API de `createAgent` (`agente.md`), com uma trava:

| Função | O que faz |
|---|---|
| `send({ conversationId?, text, context?, provider? })` | Async iterator de eventos (seção 4). Com o copiloto desligado devolve um único `{ type: 'error', code: 'COPILOT_DISABLED', message }` e não chama nenhum provedor. O iterador tem `.conversationId`. |
| `cancel(conversationId)` | Para o turno de verdade (mata o processo do `claude`, aborta o HTTP). |
| `confirm(id, approved)` | Responde a um `confirm_request`; só `true` aprova. |
| `listConversations()` | `[{ id, title, createdAt, updatedAt, messageCount, provider }]` (mais recente primeiro). |
| `getConversation(id)` | `{ id, title, createdAt, updatedAt, lastProvider, messages: [...] }` ou `null`. |
| `deleteConversation(id)` | Cancela se estiver rodando e apaga. |
| `providers()` | `[{ id, label, ready, reasonCode?, reason?, model, egress, details?, needsSecret, default }]`. Não chama modelo (procura o CLI, olha se há chave). Funciona desligado: é o que a tela de configurações mostra para o jogador escolher. |
| `testProvider(id)` | Manda "Reply with exactly: OK" ao provedor. `{ ok: true, provider, model, latencyMs, text }` ou `{ ok: false, provider, code, error }`. Só no clique do jogador. |

`reason` e `egress` vêm em pt-BR; para en, traduza por `reasonCode` (`CLI_NOT_FOUND`, `CLI_UNSUPPORTED`,
`NO_API_KEY`, `NO_BASE_URL`, `NO_MODEL`, `NO_PROVIDER_READY`, `STATUS_FAILED`, `NOT_READY`).

### `status()`

Não sobe o PoB2 e não chama modelo. Saída real (copiloto desligado, PoB2 vindo da configuração do app):

```json
{
 "enabled": false, "reason": "NO_PROVIDER", "provider": null,
 "data_dir": "<userData>/copilot",
 "engine": {
  "pob": { "path": "<pasta do PoB2>", "source": "argument", "version": "0.25.0", "layout": "installed" },
  "pob_error": null, "active": null, "build_count": 0,
  "worker": { "state": "idle", "running": false },
  "simulation": { "context": "MAP", "boss": null, "enemy_level": null, "enemy_resists": null, "pob_config": {} }
 },
 "tools": { "count": 45, "groups": [
  { "name": "build", "status": "loaded", "tools": 22 }, { "name": "knowledge", "status": "loaded", "tools": 9 },
  { "name": "market", "status": "loaded", "tools": 5 }, { "name": "plan", "status": "loaded", "tools": 9 } ] },
 "market": { "providers": [ { "provider": "poe.ninja", "categories": ["Currency", "…"] } ], "ttl_minutes": 20, "min_refresh_minutes": 5, "max_fetches_per_call": 4 },
 "voice": { "enabled": false },
 "secrets": [ { "name": "anthropic.apiKey", "present": false }, "…" ],
 "secure_storage": true
}
```

`reason`: `NO_PROVIDER` (nenhum escolhido), `DISABLED` (escolhido, mas desligado) ou `null` (ligado). Sem PoB2,
`engine.pob` é `null` e `engine.pob_error` traz `{ code: 'POB_NOT_CONFIGURED', message, details: { attempts } }`
(cada lugar tentado e o problema). `{ probeProviders: true }` acrescenta `providers` (o mesmo de `agent.providers()`).
A bolsa oficial aparece em `market.providers` quando o app passa `currencyExchange`.

### Arquivos em `<userData>/copilot/`

| Caminho | Dono | Conteúdo |
|---|---|---|
| `copilot-settings.json` | host | Configuração acima, mais a seção `voice`. |
| `copilot-secrets.json` | host | `{ v: 1, items: { <nome>: <base64 do safeStorage> } }`. |
| `config.json` | motor | Pasta do PoB2 salva pelo motor (`set_pob`), cenário de simulação e, só fora do app, a build ativa. |
| `builds/<id>/` | motor | `meta.json` e revisões `r<N>.xml`. No app, `<id>` é o id do perfil do Upgrader e as revisões são cópias de trabalho (seção 2.1). |
| `upgrader-migration.json` | motor | Registro da migração das builds antigas do Copiloto para o Upgrader (uma vez). |
| `conversations/<id>.json` | agente | Conversas. |
| `knowledge/index.json` | conhecimento | Índice dos dados do PoB2 (refeito quando o PoB2 ou o app mudam). |
| `plans/<id>.json` | plano | Planos de progressão (`create_progression_plan`, `update_progression_plan`). |
| `planner-backups/` | plano | Cópia do `.build` que `save_build_planner_file` substituiu com `overwrite: true`. |
| `market/` | mercado | Cache de cotações com idade e catálogo de nomes. |
| `pob-worker/` | motor | Pasta de trabalho do processo do PoB2. |

A bolsa oficial guarda o cache dela em `<userData>/currency-exchange/` (o mesmo da aba Economia).

## 2.1 Builds: a lista é a do Upgrader

Decisão D13 (`docs/decisoes.md`). Dentro do app o Copiloto não tem cadastro de builds: usa o do Upgrader PoB2.

**O que o backend já faz** (`main/src/copilot/upgrader-source.cjs` e `engine/build-source.cjs`, ligados no `main.cjs`):

| Ferramenta | Dentro do app |
|---|---|
| `list_builds` | Devolve os perfis de Upgrader › Minhas builds (`config.pob.profiles`), na mesma forma de antes. `id` é o id do perfil. `active` é a build seguida (a build do Upgrader), ou `null`. `source` passa a ser `app builds (upgrader)`. |
| `load_build` | Carrega no PoB2 e torna a build ativa **do app** (o mesmo que clicar nela em Minhas builds: `follow:changed` e `config:changed` chegam à janela). |
| `import_build` | Valida no PoB2, grava em `<userData>/pob-builds/<id>.xml` pelo import do Upgrader e acrescenta o perfil. Com `activate` (padrão), a build também passa a ser a ativa do app. Uma build que o PoB2 recusa não entra no Upgrader. |
| `export_build`, `save_revision`, `list_revisions`, `restore_revision`, `equip_item` | Iguais. Gravam e leem as cópias do Copiloto em `copilot/builds/<id>/`; o arquivo do Upgrader nunca é escrito. |
| `get_engine_status` | Ganha `build_source`: `'upgrader'` no app, `'local'` fora dele. |
| `get_progression_plan { list: true }` | Esconde os planos de builds que não existem mais e informa `orphan_plans` quando há algum. |

Não existe `delete_build`. Para uma build excluída no Upgrader, as ferramentas respondem `NOT_FOUND`; com outra build
ativa ou com uma build só, as chamadas sem `build` continuam funcionando. Sem build nenhuma, respondem
`NO_BUILD_LOADED`.

Quando o XML do perfil muda (salvo de novo no PoB2, reimportado), a próxima chamada cria uma revisão com
`reason: 'upgrader'`, que passa a ser a corrente. A tela de revisões pode mostrar esse motivo como "atualizada no
Upgrader".

**O que a tela precisa mudar** (frente da interface; nada disso foi feito em `renderer/`):

1. **Lista de builds do Copiloto**: continua vindo de `list_builds`, mas agora é a do Upgrader. Trocar o título/ajuda
   para deixar isso claro (ex.: "Builds do Upgrader") e tirar qualquer texto que fale em "builds do Copiloto".
2. **Importar**: o botão continua e chama `import_build` como hoje. O texto de sucesso pode dizer que a build entrou em
   Upgrader › Minhas builds. Links de personagem do poe.ninja e guias do Mobalytics ou do
   PoE Vault que trazem PoB também entram por aqui desde 2026-12-14 (`ferramentas.md`, "Importador do app"). Para o
   que não tem PoB (Maxroll, parte do Mobalytics e do PoE Vault), mandar o jogador para a aba Minha build.
3. **Excluir**: não oferecer no Copiloto. Pôr um atalho **Gerenciar builds** ao lado da lista, que navega para
   Upgrader › Minhas builds (a mesma rota que a tela do Upgrader usa; renomear e excluir ficam lá).
4. **Trocar de build**: ao escolher uma build na lista, chamar `load_build` (já é assim). Avisar no texto que isso troca
   a build ativa do app inteiro (Upgrader, Alt+B, Alt+T).
5. **Atualizar quando mudar por fora**: a janela principal já recebe os dois sinais, sem canal novo.
   - `PobService.profiles()` e `PobService.activeProfile()` (sinais de `renderer/src/web/background/pob.service.ts`,
     alimentados por `config:changed`): mudam quando um perfil é criado, renomeado ou excluído e quando a build ativa
     troca.
   - `FollowService.build()` (`follow:changed`): muda quando a build seguida troca ou o XML dela é editado.

   Um `effect` na tela do Copiloto que leia esses sinais e chame `list_builds` de novo (e recarregue o resumo da build
   ativa) resolve. Hoje a tela só chama `list_builds` ao abrir e depois de importar.
6. **Sem build ativa**: `list_builds` pode vir com builds e `active: null` (o jogador parou de seguir, ou segue uma
   build sem PoB). Mostrar a lista com "escolha uma build", e não o passo "importar build" dos Primeiros passos.
7. **Primeiros passos**: o passo "importar build" fica pronto quando `list_builds` tem ao menos uma build, venha de
   onde vier.
8. **Planos**: se `orphan_plans` vier em `get_progression_plan { list: true }`, não há nada a mostrar; é só informação.

Canais usados: `copilot:call` (com `list_builds`, `load_build`, `import_build`), `copilot:status`, e os que a janela já
ouve (`config:changed`, `follow:changed`). Nenhum canal novo, e `ipc/types.ts` não mudou.

## 3. Ferramentas

45 ferramentas em quatro grupos. A lista completa, com argumentos, forma de `data` e um exemplo real de cada, está em
`ferramentas-referencia.md` (gerado por `scripts/copilot-tools-doc.mjs`; rode de novo quando uma ferramenta mudar).

| Grupo | Ferramentas | Serviço |
|---|---|---|
| build (22) | `import_build`, `list_builds`, `load_build`, `export_build`, `get_build_summary`, `calc_stats`, `get_defenses`, `simulate_item`, `compare_builds`, `get_character_state`, `get_simulation_config`, `set_simulation_config`, `list_skills`, `list_items`, `validate_build`, `save_revision`, `list_revisions`, `restore_revision`, `simulate_passives`, `simulate_gem_swap`, `equip_item`, `get_engine_status` | motor PoB2 (sobe no primeiro uso, ~5 s) |
| knowledge (9) | `search_game_knowledge`, `get_skill_gem`, `list_support_gems`, `get_passive_node`, `search_passives`, `get_item_base`, `get_unique_item`, `search_mods`, `get_game_version_info` | arquivos de dados do PoB2 e guias do app (índice no primeiro uso, ~0,7 s) |
| market (5) | `list_leagues`, `get_market_prices`, `convert_currency`, `get_price_history`, `estimate_budget_options` | poe.ninja e bolsa oficial da GGG (só quando chamadas) |
| plan (9) | `diagnose_build`, `suggest_passives`, `optimize_supports`, `rank_upgrade_candidates`, `create_progression_plan`, `get_progression_plan`, `update_progression_plan`, `export_build_planner`, `save_build_planner_file` | motor PoB2, mais conhecimento (nomes e tags das gemas) e mercado (conversão de preços), ambos opcionais |

Regras que valem para a UI:

- `toolbox.call` nunca lança: `{ ok: true, data, duration_ms }` ou `{ ok: false, code, error, details, duration_ms }`.
  Códigos comuns: `INVALID_ARGS`, `UNKNOWN_TOOL`, `UNAVAILABLE`, `NOT_FOUND`, `TIMEOUT`, `CANCELLED`,
  `POB_NOT_CONFIGURED`, `ENGINE_ERROR`, `NO_BUILD_LOADED`, `IMPORT_FAILED`, `ITEM_PARSE_FAILED`, `INTERNAL`; o mercado
  usa também `NETWORK`, `RATE_LIMITED` (com `retry_after_s`), `UPSTREAM_ERROR`.
- Números do motor e do mercado vêm com `source` e `as_of` (ISO 8601) e, quando couber, `warnings` (strings
  `CÓDIGO: detalhe`, ex.: `RES_CAP_LOST: cold_res drops below cap (75 -> 66, cap 75)`) e `assumptions` (contexto MAP ou
  BOSS, inimigo). Mostre origem e idade de cada bloco.
- Argumentos com objeto, não string solta: `compare_builds({ a: { build, revision? }, b: { build, revision? } })`,
  `get_market_prices({ items: [{ name, rarity?, category? }] })`, `estimate_budget_options({ budget: { amount,
  currency? }, candidates: [{ name, gain?, gain_label?, ... }] })`.
- `simulate_item({ item_text, slot?, build?, revision? })`: o texto do item como o jogo copia (cliente em inglês). Não
  muda a build salva (`saved_build_changed: false`). `data.results[]` tem um elemento por slot possível, com
  `verdict`, `verdict_label`, `score`, `primary` (`{ field, before, after, abs, pct }`), `deltas[]`, `resists[]` e
  `warnings[]`.
- Escrita: `save_revision`, `restore_revision` e `equip_item` mudam a build salva; `update_progression_plan` muda um
  plano salvo; `save_build_planner_file` grava um `.build` na pasta do Build Planner do jogo. Pelo agente as cinco (e
  qualquer `delete_*`) param num `confirm_request` (`writeTools` em `agent/config.cjs`); chamadas diretas pela UI não
  pedem confirmação (a tela confirma antes). `create_progression_plan` grava um plano novo sem pedir (não substitui
  nada).
- Item raro não tem preço agregado: `get_market_prices` devolve `price: null, confidence: 'none'` com o motivo e a
  dica de usar o price check do app. Moedas e únicos trazem `other_sources` quando a bolsa oficial também tem o item
  (ex.: Divine Orb: poe.ninja 119 ex, bolsa oficial 124,4 ex, cada um com `as_of`).
- Grupo `plan` (a tela de plano liga aqui; formas de `data` e exemplos em `ferramentas-referencia.md`):
  - `diagnose_build({ build?, revision? })`: `summary` (contagem por gravidade), `problems[]` em ordem de
    gravidade (`severity` critical/high/medium/low, `code`, `title`, `evidence` com os números do PoB2, `basis`
    `engine` ou `heuristic`, `suggestion`) e `numbers` (vida, ES, EHP, maior golpe por tipo, resistências).
    Rápido (milissegundos com o motor já de pé).
  - `suggest_passives({ points, objective?, include_keystones?, max_tradeoff_pct?, attribute?, exclude?, verify_top? })`:
    `steps[]` (caminho na árvore ponto a ponto, com o ganho de cada passo e o efeito em dano, EHP e `max_hit`),
    `total`, `side_effects`, `alternatives_first_step` e `strong_tradeoffs` (fora da sugestão, com `drops` e
    `reason`). A aba Progressão chama com `points: 3` e o objetivo do seletor (padrão `balanced`). Ganhos, custos e
    alternativas são medidos com o cálculo completo do PoB2 (os `verify_top` melhores de cada passo, padrão 6, são
    alocados de verdade e desfeitos); `predicted_score_pct` é só a estimativa que podou a busca. Leva de 6 a 13 s.
  - `optimize_supports({ build?, group?, objective?, top? })`: `current_supports`, `ranking[]` (um suporte por família,
    simulado no PoB2) e `combos[]` (pares). Leva cerca de 2 s.
  - `rank_upgrade_candidates({ candidates: [{ text, label?, price?, slot? }], budget?, currency? })`: `ranking[]`
    (cada item simulado, com o preço convertido pela bolsa ou pelo poe.ninja), `best_gain_per_currency` e
    `pareto_front`; sem mercado, compara só o ganho. Leva de 2 a 3 s.
  - `create_progression_plan({ build?, objective?, checkpoint_levels?, bonus_points? })` → `plan` com `checkpoints[]` (nível,
    passivas na ordem, gemas, itens), `ascendancy_order` e `target_diagnosis`, mais `saved`; `get_progression_plan({ plan? | build? | list: true })`;
    `update_progression_plan({ plan, current_level?, checkpoints: [{ index, done }] , ... })`.
  - `export_build_planner({ build?, plan?, convert_tree?, name?, author? })` devolve o JSON do `.build` do Build
    Planner do jogo em `content` (não grava nada), `suggested_path`, `game_folder_exists`, `file_exists` e `summary`. `save_build_planner_file({ content,
    file_name?, directory?, confirm: true, overwrite? })` grava: sem `confirm: true` recusa (`INVALID_ARGS`); com um
    arquivo do mesmo nome e sem `overwrite`, devolve `CONFLICT` (pergunte ao jogador e chame de novo com
    `overwrite: true`; o anterior vai para `planner-backups/`). Sem a pasta `Documents/My Games/Path of Exile 2`,
    devolve `UNAVAILABLE` e pede `directory`. A tela pode ter um botão próprio "Salvar no jogo" com confirmação.
  - Gravar o `.build` na pasta do jogo é um arquivo que o jogo lê, escrito só quando o jogador confirma. Ainda falta a
    decisão do usuário em `docs/decisoes.md`, e a importação no jogo não foi testada.

## 4. Eventos do agente

`agent.send()` devolve um async iterator. Todo turno termina com exatamente um `done` ou um `error`; sair do
`for await` (ou `it.return()`) cancela o turno.

| Evento | Campos |
|---|---|
| `start` | `conversationId, provider, model, newConversation` |
| `text_delta` | `text` (juntando todos dá `message.text`) |
| `tool_call` | `id, name, args` |
| `confirm_request` | `id, name, args, summary`: espera `agent.confirm(id, true/false)` (5 min, depois recusa) |
| `tool_result` | `id, name, ok, summary, durationMs`, mais `data` (o que a ferramenta devolveu, inteiro) quando `ok`, ou `code` quando falhou |
| `done` | `message, usage`: `message` é o objeto salvo na conversa (abaixo), `message.status` é `complete` ou `step_limit` |
| `error` | `code, message` (pt-BR, sem chave nem token) |

Sequência real (provedor roteirizado sobre o toolbox real, `calc_stats` da Deadeye; `data` encurtado aqui):

```json
{"type":"start","conversationId":"c_mxmsk8fy_eOETI1Ys","provider":"scripted","model":"scripted-1","newConversation":true}
{"type":"text_delta","text":"Vou calcular."}
{"type":"tool_call","id":"tc_LAcYmW6TiqqS","name":"calc_stats","args":{}}
{"type":"tool_result","id":"tc_LAcYmW6TiqqS","name":"calc_stats","ok":true,"summary":"build, main_skill, stats · fonte: PoB2 headless 0.25.0 (Path of Building … · de 2026-12-14T04:47:36.378Z","durationMs":4,"data":{"…":"(build, main_skill, stats, warnings, assumptions, source, as_of)"}}
{"type":"text_delta","text":"\n\nSeu DPS principal é "}
{"type":"text_delta","text":"2.529.885 (CombinedDPS)."}
{"type":"done","message":{"id":"m_tZ_qwAEtEx23","role":"assistant","parts":[{"type":"text","text":"Vou calcular."},{"type":"tool_call","id":"tc_LAcYmW6TiqqS","name":"calc_stats","args":{},"ok":true,"summary":"…","result":"{\"build\":{…","durationMs":4},{"type":"text","text":"\n\nSeu DPS principal é 2.529.885 (CombinedDPS)."}],"text":"Vou calcular.\n\nSeu DPS principal é 2.529.885 (CombinedDPS).","status":"complete","provider":"scripted","model":"scripted-1","usage":{"input_tokens":1,"output_tokens":1},"createdAt":"2026-12-14T04:47:36.398Z","durationMs":12},"usage":{"input_tokens":1,"output_tokens":1}}
```

Com o `claude` de verdade (`test:copilot-e2e`, pergunta "Quais são os pontos fracos de defesa desta build?") a
sequência foi `start`, `tool_call get_defenses`, `tool_result`, `tool_call validate_build`, `tool_result`, dezenas de
`text_delta`, `done` em 6–8 s.

Erros de turno (`error.code`): `COPILOT_DISABLED` (host), `PROVIDER_NOT_READY`, `NO_PROVIDER_READY`,
`UNKNOWN_PROVIDER`, `AUTH_FAILED`, `RATE_LIMITED`, `BAD_REQUEST`, `NETWORK`, `PROVIDER_ERROR`, `MAX_TOKENS`, `TIMEOUT`,
`CANCELLED`, `CLI_NOT_FOUND`, `CLI_UNSUPPORTED`, `CLI_FAILED`, `ISOLATION_FAILED`, `BAD_ID`, `BAD_INPUT`, `BUSY`,
`INTERNAL`.

Para ligar a resposta à chamada que a sustenta: o `message.parts` guarda texto e chamadas na ordem em que
aconteceram; o resultado salvo em `parts[].result` é cortado em 2.000 caracteres, por isso a UI deve guardar o
`data` do evento `tool_result` se quiser redesenhar a tabela depois.

`context` do `send`: `{ mode: 'chat' | 'overlay', language?, ...dados }`. `mode: 'overlay'` pede resposta de até 4
linhas. O resto (tela de origem, item em foco) vai ao modelo como dado num bloco `<app_context>`.

## 5. IPC do copiloto: o que muda no `copilot-ipc.cjs` da UI

A UI escreveu `copilot-ipc.cjs`, `ipc/copilot.ts` e o preload contra o backend simulado (trabalho ainda sem commit no
worktree dela). Com o host, a forma recomendada é:

```js
// main/src/copilot/copilot-ipc.cjs (esboço): repassa ao host; validação de remetente e argumentos como já está
exports.registerCopilot = ({ ipcMain, host, shared }) => {
  handle('status', () => host.status({ probeProviders: true }));
  handle('config:get', () => host.config.get());
  handle('config:set', (_, patch) => host.config.set(patch));
  handle('secrets:list', () => host.secrets.list());
  handle('secrets:set', (_, name, value) => host.secrets.set(name, value)); // a chave entra e nunca volta
  handle('providers', () => host.agent.providers());
  handle('test', (_, id) => host.agent.testProvider(id ?? host.config.get().provider));
  handle('call', (_, name, args) => host.toolbox.call(name, args));
  handle('send', async (sender, conversationId, text, context) => {
    for await (const event of host.agent.send({ conversationId, text, context })) sender.send('copilot:event', { conversationId, event });
  });
  // confirm, cancel, list, get, delete: host.agent.confirm/cancel/listConversations/getConversation/deleteConversation
};
```

Diferenças entre o que o código da UI espera hoje e o backend real:

| No código da UI (mock) | No backend real |
|---|---|
| Configuração e chaves em `<userData>/copilot/settings.json` (`{ config, keys }`), chave por id do provedor. | O host guarda tudo (`copilot-settings.json`, `copilot-secrets.json`). Os nomes das chaves são `anthropic.apiKey` e `openai-compatible.apiKey`: um `getSecret(name)` que procura pelo id do provedor nunca acha a chave com o agente real. |
| `Config { enabled, provider: '' \| ..., model, url, pobPath, language }` passado direto como `getConfig` do agente. | O agente lê `claudeCode.model`, `anthropic.model`, `openaiCompatible.baseUrl/model`; `model` e `url` soltos são ignorados. Use `host.config.set({ provider, enabled, claudeCode: { model }, openaiCompatible: { baseUrl, model }, pobPath, language })`. Provedor não escolhido é `null`, não `''`. |
| `createCopilot({ dataDir: <userData>/copilot })`. | O host recebe `userDataDir: <userData>` e põe tudo em `<userData>/copilot/`. Com `<userData>/copilot` o copiloto criaria `<userData>/copilot/copilot/`. |
| Reinicia o core quando muda o `pobPath`. | Não precisa: o caminho do PoB2 é lido a cada chamada. |
| `simulate_item` com `args.item` (overlay confere `args.item === lastItem`). | O argumento é `item_text`. |
| `providers()` → `string[]`. | `[{ id, label, ready, reasonCode, reason, model, egress, needsSecret, default }]`. |
| `test()` → `{ ok }`. | `testProvider(id)` → `{ ok, provider, model, latencyMs, text }` ou `{ ok: false, code, error }`. |
| `done.message: string`. | `done.message` é objeto; o texto está em `message.text`. |
| `get(id)` → `Turn[]`. | `getConversation(id)` → `{ id, title, ..., messages: [{ role: 'user', text, context? } \| { role: 'assistant', parts, text, status, provider, model, usage, error? }] }`. |
| `tool_result` sem dados. | `tool_result.data` traz o resultado inteiro (para cartões e tabelas no chat). |
| Evento `start` não previsto. | Primeiro evento de todo turno. |
| `send` exige `enabled` no IPC. | O host já recusa com `COPILOT_DISABLED`; a checagem no IPC pode ficar, mas a mensagem certa vem do host. |

O overlay continua com a regra atual: só `simulate_item` com o último item lido pela tecla e confirmação sempre
recusada no overlay (o código da UI já faz isso).

## 6. Voz: o que entra nos arquivos da UI

O host já cria a voz com a configuração no `copilot-settings.json` (seção `voice`) e as chaves no cofre. Falta (texto
da frente de voz, ajustado ao host):

1. `main/src/preload.cjs`, dentro de `contextBridge.exposeInMainWorld('exilado', { ... })`:

```js
  copilotVoice: {
    status: (opts) => ipcRenderer.invoke('copilot-voice:status', opts),
    getConfig: () => ipcRenderer.invoke('copilot-voice:get-config'),
    setConfig: (patch) => ipcRenderer.invoke('copilot-voice:set-config', patch),
    pickPython: (req) => ipcRenderer.invoke('copilot-voice:pick-python', req),
    transcribe: (req) => ipcRenderer.invoke('copilot-voice:transcribe', req),
    synthesize: (req) => ipcRenderer.invoke('copilot-voice:synthesize', req),
    warmup: () => ipcRenderer.invoke('copilot-voice:warmup'),
    keys: () => ipcRenderer.invoke('copilot-voice:keys'),
    setKey: (req) => ipcRenderer.invoke('copilot-voice:set-key', req),
    subscribe: () => ipcRenderer.invoke('copilot-voice:subscribe'),
    unsubscribe: () => ipcRenderer.invoke('copilot-voice:unsubscribe'),
    recordingEnded: () => ipcRenderer.send('copilot-voice:recording-ended'),
    onEvent: on('copilot-voice:event'),
  },
```

2. `ipc/types.ts`: no topo `import type { CopilotVoiceBridge } from '../renderer/src/web/copilot/voice/voice-bridge';`
   e em `export interface ExiladoBridge`:

```ts
  /** Copilot voice (main/src/copilot/voice/voice-ipc.cjs). Payload types: renderer/src/web/copilot/voice/voice-bridge.ts. */
  copilotVoice?: {
    status: CopilotVoiceBridge['status'];
    getConfig: CopilotVoiceBridge['getConfig'];
    setConfig: CopilotVoiceBridge['setConfig'];
    pickPython: CopilotVoiceBridge['pickPython'];
    transcribe: CopilotVoiceBridge['transcribe'];
    synthesize: CopilotVoiceBridge['synthesize'];
    warmup: CopilotVoiceBridge['warmup'];
    keys: CopilotVoiceBridge['keys'];
    setKey: CopilotVoiceBridge['setKey'];
    subscribe: CopilotVoiceBridge['subscribe'];
    unsubscribe: CopilotVoiceBridge['unsubscribe'];
    recordingEnded: CopilotVoiceBridge['recordingEnded'];
    onEvent: CopilotVoiceBridge['onEvent'];
  };
```

   Sem os itens 1 e 2, `npm run check:ipc` acusa 1 erro (o main manda `copilot-voice:event` e o preload não escuta) e
   avisos de handlers sem uso. É o estado atual desta branch (seção 9).

3. `main/src/main.cjs`: o trecho da seção 1 (`registerVoiceIpc`, `voice.ready`, `onEvent`). `getSecret`/`setSecret`
   já são do host; não crie outro cofre.

4. `main/src/shortcuts/hotkeys.cjs`: no topo `const { registerPushToTalk } = require('../copilot/voice/push-to-talk.cjs');`
   e no fim de `registerHotkeys()` (sempre, mesmo com a voz desligada, para desfazer o registro anterior):

```js
  // --- slot: copilot voice ---
  if (shared.copilotVoice) registerPushToTalk({ bind: tryRegister, voice: shared.copilotVoice, isKeyDown, vkOf });
```

   `tryRegister`, `isKeyDown` e `vkOf` já existem no arquivo. O atalho padrão é `F9`; segurar = falar, tocar = liga e
   desliga (`ptt.mode: 'auto'`).

5. `package.json` › `build`: já feito na integração. `asarUnpack` tem `"main/src/copilot/voice/sidecar/**"` (o Python
   não lê dentro do asar) e `files` tem `"!main/src/copilot/voice/sidecar/.venv/**"`.

6. Microfone: a sessão padrão não tem `setPermissionRequestHandler` (o Electron concede). Se a UI criar um, libere
   `media` com `mediaTypes: ['audio']` para as janelas do app.

7. Renderer: `<copilot-voice-button>` no chat (`(transcript)` → `send`; `[speak]` ← resposta) e
   `<copilot-voice-settings>` na seção de configurações do copiloto. Imports em
   `renderer/src/web/copilot/voice/`. Textos pt-BR/en em `voice-i18n.ts` (mover para `i18n/` é opcional).

8. Runtime local: o STT local usa um sidecar Python instalado pelo usuário (não vai no instalador). Nesta máquina:
   defina `LODESTAR_VOICE_PYTHON=F:\IA\Trabalhos\lodestar-voz-runtime\.venv\Scripts\python.exe` antes do
   `npm run dev`, ou escolha o `python.exe` pelo botão "Escolher Python…" da tela de voz. O renderer não grava
   `stt.local.python`: `copilot-voice:set-config` responde `FORBIDDEN` (`PATH_FROM_RENDERER`) se o patch muda esse
   campo, e `copilot-voice:pick-python` abre o diálogo de arquivo no processo principal, que só aceita um arquivo
   `python.exe` (ou `python3*.exe`) que responda `--version` como Python 3 (`checkPython` em
   `voice/local-provider.cjs`). `{ clear: true }` volta à busca automática.

## 7. Empacotamento (para o `npm run dist`)

- `build.files` ganhou `"content/guides/**/*.json"` (os guias do app entram no conhecimento do app empacotado) e
  `asarUnpack` ganhou o sidecar da voz (seção 6). `main/src/pob/lua/**` já estava em `asarUnpack` e cobre o
  `copilot_bridge.lua` do motor. O `npm run dist` passou (2026-12-14, 202 s) sem mudança nessa configuração. No
  portátil conferimos: motor do PoB2 (utilityProcess e koffi), chat pelo claude-code com a ponte MCP, simulação de item,
  `suggest_passives` e o sidecar da voz a partir de `app.asar.unpacked`, com transcrição na GPU. O passo a passo e a
  lista do que ficou de fora estão em `como-testar.md`.
- O servidor MCP stdio (`npm run copilot:mcp`) só roda pelo repositório: o fuse `runAsNode` está desligado. Expor MCP
  no app exige outro transporte sobre `createMcpServer(toolbox)`.
- O `@modelcontextprotocol/sdk` traz express e hono (transportes HTTP que o copiloto não usa) para o app empacotado.

## 8. Diferenças em relação ao contrato original

Contrato comum das frentes e tarefa da UI (rodada com backend simulado):

- **Ponto de entrada:** a UI chama `createCopilotHost`, não `createCopilot` + `createAgent`. Configuração e chaves
  ficam no host.
- **`createCopilot`** recebe também `fetchImpl`, `league`, `cx`, `knowledge`, `market`, `groups`, `engineOptions` e
  devolve `{ engine, toolbox, services, store, dataDir, shutdown }`. Conhecimento e mercado vêm registrados por padrão.
- **Toolbox:** `call` devolve também `duration_ms`; `list({ group })` filtra por grupo; `groups()` diz o que carregou.
- **Ferramentas:** 45. Existem além do previsto `get_engine_status`, `get_simulation_config`, `simulate_gem_swap`,
  `list_leagues`, `get_price_history`, `estimate_budget_options` e o grupo de conhecimento inteiro. No grupo `plan`,
  `get_upgrade_candidates` se chama `rank_upgrade_candidates`, e há também `diagnose_build`, `suggest_passives`,
  `get/update_progression_plan`, `export_build_planner` e `save_build_planner_file`. `optimize_runes` não existe.
- **`warnings`** são strings `CÓDIGO: detalhe`, não objetos.
- **Eventos do agente:** `start` a mais; `tool_result` com `data`/`code`; `send` aceita `provider` (troca só naquele
  turno) e `context.mode`/`context.language`; entrada inválida vira um único `error` (`BAD_ID`, `BAD_INPUT`, `BUSY`) em
  vez de exceção.
- **`CopilotError`:** um só, `main/src/copilot/errors.cjs`. Os códigos da voz (`DISABLED`, `INVALID_INPUT`, `AUTH`,
  `RATE_LIMITED`, `ABORTED`, `PROVIDER_ERROR`) entraram na lista comum.
- **MCP do claude-code:** o agente mantém a ponte HTTP própria (`agent/providers/mcp-bridge.cjs`), não usa
  `createMcpServer(toolbox)` da frente core. A ponte recebe o portão do agente (`{ list, call }`), que aplica
  confirmação de escrita, limite de passos, timeout e corte de resultado; o `createMcpServer` expõe o toolbox cru, sem
  esse portão. Trocar exigiria o transporte HTTP do SDK com token e checagem de Host/Origin por turno, sem simplificar
  nada. O `createMcpServer` segue servindo o servidor stdio para agentes externos.
- **Bolsa oficial:** `economy/cx-ipc.cjs` exporta `currencyExchange()` (a instância única) e
  `economy/currency-exchange.cjs` exporta `createCurrencyExchange()` (para scripts sem Electron). A CLI
  (`scripts/copilot.mjs`) e o servidor MCP stdio também ligam a bolsa, com o cache em `<data-dir>/currency-exchange/`.

## 9. Verificação desta branch

Rodado em 2026-12-14 com o Node 24.21.0 sozinho no PATH e o PoB2 0.25.0 em `LODESTAR_POB_PATH`:

- Passam: `test:copilot-core` (26), `test:copilot-host` (8), `test:copilot-agent` (41), `test:copilot-knowledge` (12,
  com o PoB2 real), `test:copilot-market` (16), `test:copilot-voice` (47), `test:copilot-engine` (9),
  `test:copilot-plan` (20, motor e serviços falsos), `test:copilot-plan-engine` (12, com o PoB2 real), `test:cx` (17),
  `test:worker`, `test:pob-evaluator`, `test:verdict`, `test:pob-data`, `npm run build` (conteúdo e `ng build`) e
  `check:i18n`.
- Com rede, modelo ou Electron, também passam: `test:copilot-market-live` (poe.ninja), `test:copilot-agent-live` e
  `test:copilot-e2e` (CLI `claude`, modelo haiku) e `test:copilot-voice-capture` (microfone falso no Chromium do
  Electron, transcrição local na GPU).
- `check:ipc`: 1 erro e 11 avisos, todos da voz sem os blocos da seção 6 no `preload.cjs`. Some quando a UI aplicar a
  seção 6.
- `check:i18n` passa porque o checador agora confere dicionários locais (`copilot/voice/voice-i18n.ts`) nos arquivos
  da mesma pasta. Se a UI mover esses textos para `i18n/pt-BR.ts` e `i18n/en.ts`, mantenha as chaves.

- Conjunto de armas: o PoB2 0.25 guarda o conjunto ativo em `weaponSet` (1 a 3). O `bridge.lua` agora lê esse campo,
  e `Weapon 1`/`Weapon 2` correspondem aos slots do conjunto ativo (`Weapon 1 Swap`, `Weapon 1 Set 3`...). Na Deadeye
  de teste (conjunto 2), `items` do `get_build_summary` traz a arma em `Weapon 1` e em `Weapon 1 Swap`. A UI deve
  mostrar o slot lógico.

Para conferir à mão sem subir o app (`--tool-log <arquivo>` grava cada chamada de ferramenta com o resultado inteiro,
para conferir os números da resposta):

```sh
LODESTAR_POB_PATH=<PoB2> node scripts/copilot-chat.mjs --provider claude-code --model sonnet \
  --build scripts/fixtures/copilot/builds/ranger-deadeye.xml --once "Quais são os pontos fracos de defesa desta build?"
```
