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
| `notes` | As notas do jogador como a tela usa (seção 2.2): `list`, `add`, `update`, `remove`, `restore`, `clearOrphan`, `onChange(fn)`, `limits`. Tudo o que passa por aqui é gravado com origem `player`; erros são `CopilotError` (o `copilot-ipc.cjs` os devolve como `{ ok: false, code, error, details }`). Funciona com o copiloto desligado. |
| `poe2db` | A consulta ao PoE2DB pelo Firecrawl (seção 2.4): `status()`, `setKey(valor)` (vazio apaga), `hasKey()`, `testKey({ key? })`. |
| `voice` | O serviço de voz (`voz.md`): `transcribe`, `synthesize`, `status`, `warmup`, `getConfig`, `setConfig`, `keys`, `setKey`, `onEvent`, `ptt`, `recordingEnded`, `isEnabled`, `currentConfig`, `ready`, `dispose`. |
| `toolbox` | `list()` e `call(name, args, { signal, timeoutMs })` (seção 3). Funciona com o copiloto desligado: as telas do app (Build, simular item, revisões) usam o motor sem IA. |
| `copilot` | O objeto de `createCopilot`: `engine`, `toolbox`, `services` (`engine`, `store`, `notes`, `knowledge`, `wiki`, `poe2db`, `market`), `dataDir`, `shutdown`. |
| `status({ probeProviders })` | Retrato para a tela de configurações e o cabeçalho do chat (abaixo). |
| `isActive()` | `true` quando há provedor escolhido e o copiloto está ligado. |
| `warmup()` | Deixa pronto o índice de conhecimento (dados lidos da pasta do PoB2 do jogador) **fora do turno**: quando precisa montar, monta numa thread de trabalho (`knowledge/index-worker.cjs`) e o processo principal só lê o cache em disco (cerca de 0,2 s). Só age com o copiloto ligado e pasta do PoB2 válida; lê arquivos locais, nada de rede nem de jogo; não sobe o PoB2. Resolve sempre: `{ status: 'ready', from: 'worker' \| 'cache' \| 'memory', entries, ms }`, `{ status: 'skipped', reason: 'DISABLED' \| 'NO_POB' \| 'RECENT' \| 'CLOSING' \| 'NO_KNOWLEDGE' }` ou `{ status: 'failed', error, repeated? }` (nesse caso a primeira ferramenta de conhecimento monta como antes; a falha fica lembrada para os mesmos arquivos e não sobe outra thread: as chamadas seguintes respondem `repeated: true`). O `copilot-ipc.cjs` já chama sem esperar a cada `status` pedido pela janela principal e depois de `save`; chamadas repetidas custam nada (a verificação é espaçada em 60 s, também depois de uma falha). A tela não precisa fazer nada. |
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
 "pobPath": "", "league": "", "language": "", "wiki": true, "poe2db": false, "writeTools": null, "limits": null
}
```

| Campo | Regra |
|---|---|
| `enabled` | Começa `false`. Só com `enabled: true` **e** `provider` escolhido o agente conversa. |
| `provider` | `claude-code`, `anthropic`, `openai-compatible` ou `auto`; `null` = não escolhido (estado inicial). Valor desconhecido vira `null`. |
| `claudeCode.path/model/effort` | Caminho do `claude.exe` (vazio = PATH e `~/.local/bin`), modelo (`haiku`, `sonnet`, `opus` ou vazio = padrão do CLI), esforço (`low`…`max`). |
| `anthropic.model/effort/baseUrl` | Vazio = padrão do agente (`claude-opus-5-5`, `medium`, `api.anthropic.com`). |
| `openaiCompatible.baseUrl/model` | Ex.: `http://localhost:11434/v1` e `qwen3` (Ollama, sem chave), ou `https://api.openai.com/v1` com chave. |
| `pobPath` | Pasta do PoB2 só do copiloto. Vazio = `pob.pobPath` do app, depois `LODESTAR_POB_PATH`, depois descoberta automática. Lido a cada chamada, sem reiniciar nada. No app, salvar pela tela também grava a pasta em `pob.pobPath` quando o app não tem pasta (seção 5, "Pasta do PoB2 também no Upgrader"). |
| `wiki` | `true` (padrão) deixa o Copiloto consultar a poe2wiki.net quando o modelo pede (`search_wiki`, `get_wiki_page`; `dados.md`, fonte 5). `false`: as duas ferramentas saem da lista oferecida ao modelo nos três provedores (`toolbox.list()`, `status().tools.count` passa de 51 a 49; `groups[].tools` continua contando as registradas) e a mensagem leva uma linha `wiki_note` no `<app_context>` dizendo que a consulta está desligada; chamadas diretas pelo nome ainda respondem `UNAVAILABLE` (`details.setting: "wiki"`) e nenhum pedido sai. Vale no turno seguinte, sem reiniciar. Em Configurações → Copiloto, marque ou desmarque “Consultar a wiki do PoE2” e clique em Salvar. |
| `poe2db` | `false` (padrão). `true` deixa o Copiloto ler páginas do poe2db.tw pelo Firecrawl quando o modelo pede, **se houver chave do Firecrawl salva** (seção 2.4; `dados.md`, fonte 6). Sem as duas coisas, `search_poe2db` e `get_poe2db_page` não são oferecidas ao modelo (`status().tools.count` fica em 51; com elas, 53) e nenhum pedido sai. Vale no turno seguinte, sem reiniciar. |
| `league` | Liga do mercado. Vazio = `price.league` do app, depois a liga atual do trade (poe.ninja). |
| `language` | Idioma das respostas (`pt-BR`, `en`…). Vai como `context.language` quando o turno não traz um. Vazio = pt-BR. |
| `writeTools`, `limits` | `null` = padrões do agente (`agente.md`). |

`config.set(patch)` mescla por seção (`{ anthropic: { model } }` muda só esse campo), valida, grava de forma atômica e
avisa os ouvintes de `onChange` com `{ type: 'config', config }`. Desligar (`enabled: false`) cancela o turno em
andamento. Configuração de voz não passa por aqui: use `voice.setConfig` (ela valida e re-registra o atalho).

### Chaves (`secrets`)

Nomes aceitos (`secrets.names` = `{ anthropic, openaiCompatible, voiceOpenai, voiceElevenlabs, firecrawl }`):
`anthropic.apiKey`, `openai-compatible.apiKey`, `copilot.voice.openai`, `copilot.voice.elevenlabs`,
`firecrawl.apiKey`. São os nomes que o agente, a voz e a consulta ao PoE2DB pedem.

- `secrets.set(name, value)`: cifra com `safeStorage.encryptString` e grava em base64 em
  `<userData>/copilot/copilot-secrets.json`. Valor vazio apaga. Sem cifra disponível lança
  `CopilotError('UNAVAILABLE', …, { reason: 'NO_SECURE_STORAGE' })` e não grava nada. Nome fora da lista: `INVALID_ARGS`.
- `secrets.list()`: `[{ name, present }]`. É o que a UI mostra ("chave salva" / "sem chave").
- As chaves de voz também podem ser gravadas por `voice.setKey('openai' | 'elevenlabs', valor)`, que passa pelo mesmo
  cofre.
- A chave do Firecrawl é gravada por `poe2db.setKey(valor)` (seção 2.4), no mesmo cofre.

Verificado em `test:copilot-host`: o arquivo não contém a chave, nem `status()`, nem o log, nem
`copilot-settings.json`.

### Agente (`agent`)

Mesma API de `createAgent` (`agente.md`), com uma trava:

| Função | O que faz |
|---|---|
| `send({ conversationId?, text, context?, provider? })` | Async iterator de eventos (seção 4). Com o copiloto desligado devolve um único `{ type: 'error', code: 'COPILOT_DISABLED', message }` e não chama nenhum provedor. O iterador tem `.conversationId`. |
| `cancel(conversationId)` | Para o turno de verdade (mata o processo do `claude`, aborta o HTTP). |
| `confirm(id, approved)` | Responde a um `confirm_request`; só `true` aprova. |
| `listConversations()` | `[{ id, title, createdAt, updatedAt, messageCount, provider, mode }]` (mais recente primeiro). É o que o canal `copilot:list` devolve à tela (`ConversationRow` em `ipc/copilot.ts`). `mode` está explicado abaixo. |
| `getConversation(id)` | `{ id, title, createdAt, updatedAt, lastProvider, messages: [...] }` ou `null`. |
| `deleteConversation(id)` | Cancela se estiver rodando e apaga. |
| `providers()` | `[{ id, label, ready, reasonCode?, reason?, model, modelConfigured, modelEffective, modelSource, egress, details?, needsSecret, default }]` (os três `model*` são os de `modelInfo()`, abaixo). Não chama modelo (procura o CLI, olha se há chave). Funciona desligado: é o que a tela de configurações mostra para o jogador escolher. |
| `modelInfo(id?)` | Que modelo responde pelo provedor escolhido (ou por `id`), sem I/O: `{ provider, configured, effective, source }`. `configured` vazio = o jogador não escolheu. `source`: `settings`; `agent-default` (anthropic: `claude-opus-5-5`); `cli-default` (claude-code sem modelo: roda sem `--model`, e `effective` fica `null` até o CLI rodar uma vez nesta sessão e dizer o modelo, por exemplo `claude-haiku-5-5`); `missing` (openai-compatible não tem padrão: fica `NO_MODEL`). O mesmo objeto vem em `status().model`. |
| `testProvider(id)` | Manda "Reply with exactly: OK" ao provedor. `{ ok: true, provider, model, latencyMs, text }` ou `{ ok: false, provider, code, error, details }` (`error` em pt-BR; `code` e `details` para a tela, seção 4.1). Só no clique do jogador. |

**Modo da conversa (`mode` na lista).** É o `context.mode` da primeira mensagem do jogador: `chat` na aba Copiloto,
`overlay` nas avaliações da janela de item. O agente grava o valor em `mode` no arquivo da conversa quando ela é
criada (`agent/agent.cjs`), e mensagens seguintes não o mudam. Para arquivos anteriores ao campo, a lista lê o
`context` guardado com a primeira mensagem do jogador (`conversationMode` em `agent/conversation-store.cjs`).
Conversa sem esse dado (CLI, testes, quem chama sem `context`) ou com um valor fora de `^[a-z][a-z0-9_-]{0,31}$`
vem como `chat`; o campo nunca falta. O histórico do chat usa só as de modo `chat`
(`renderer/src/web/copilot/chat-history.ts`; o prefixo `overlay_` do id fica como reforço). O backend simulado
não guarda as conversas da janela de item, então lá a lista só tem `chat`.

`reason` e `egress` vêm em pt-BR; para en, traduza por `reasonCode` (`CLI_NOT_FOUND`, `CLI_UNSUPPORTED`,
`NO_API_KEY`, `NO_BASE_URL`, `NO_MODEL`, `BAD_MODEL` (claude-code: nome com caractere que o CLI não recebe; antes era ignorado em silêncio e o padrão do CLI respondia), `NO_PROVIDER_READY`, `STATUS_FAILED`, `NOT_READY`).

### `status()`

Não sobe o PoB2 e não chama modelo. Saída real (copiloto desligado, PoB2 vindo da configuração do app):

```json
{
 "enabled": false, "reason": "NO_PROVIDER", "provider": null,
 "model": { "provider": null, "configured": "", "effective": null, "source": null },
 "data_dir": "<userData>/copilot",
 "engine": {
  "pob": { "path": "<pasta do PoB2>", "source": "argument", "version": "0.26.0", "layout": "installed",
           "tested": "yes", "tested_latest": "0.26.0", "build_planner_export": true, "build_planner_export_since": "0.24.0" },
  "pob_error": null, "pob_change": null, "active": null, "build_count": 0,
  "worker": { "state": "idle", "running": false },
  "simulation": { "context": "MAP", "boss": null, "enemy_level": null, "enemy_resists": null, "pob_config": {} }
 },
 "tools": { "count": 54, "groups": [
  { "name": "build", "status": "loaded", "tools": 22 }, { "name": "knowledge", "status": "loaded", "tools": 13 },
  { "name": "market", "status": "loaded", "tools": 5 }, { "name": "plan", "status": "loaded", "tools": 9 },
  { "name": "notes", "status": "loaded", "tools": 4 }, { "name": "craft", "status": "loaded", "tools": 3 } ] },
 "market": { "providers": [ { "provider": "poe.ninja", "categories": ["Currency", "…"] } ], "ttl_minutes": 20, "min_refresh_minutes": 5, "max_fetches_per_call": 4 },
 "wiki": { "enabled": true, "host": "www.poe2wiki.net", "requests": 0, "last_error": null, "blocked_until": null },
 "poe2db": { "enabled": false, "switch": false, "key": false, "reason": "OFF", "host": "poe2db.tw", "via": "api.firecrawl.dev", "requests": 0,
             "usage": { "session_credits": 0, "month": "2026-12", "month_credits": 0, "month_pages": 0 }, "last_error": null, "blocked_until": null },
 "voice": { "enabled": false },
 "secrets": [ { "name": "anthropic.apiKey", "present": false }, "…" ],
 "secure_storage": true
}
```

`reason`: `NO_PROVIDER` (nenhum escolhido), `DISABLED` (escolhido, mas desligado) ou `null` (ligado). Sem PoB2,
`engine.pob` é `null` e `engine.pob_error` traz `{ code: 'POB_NOT_CONFIGURED', message, details: { attempts } }`
(cada lugar tentado e o problema). `engine.pob.tested` e `engine.pob_change` estão na seção 2.3. `{ probeProviders: true }` acrescenta `providers` (o mesmo de `agent.providers()`).
A bolsa oficial aparece em `market.providers` quando o app passa `currencyExchange`. `tools.count` é o que está em
oferta ao modelo agora (51 por padrão); `groups[].tools` conta as registradas (53 com as duas do PoE2DB).

### Arquivos em `<userData>/copilot/`

| Caminho | Dono | Conteúdo |
|---|---|---|
| `copilot-settings.json` | host | Configuração acima, mais a seção `voice`. |
| `copilot-secrets.json` | host | `{ v: 1, items: { <nome>: <base64 do safeStorage> } }`. |
| `config.json` | motor | Pasta do PoB2 salva pelo motor (`set_pob`), cenário de simulação, a última versão do PoB2 vista (`pob_seen`, seção 2.3) e, só fora do app, a build ativa. |
| `builds/<id>/` | motor | `meta.json` e revisões `r<N>.xml`. No app, `<id>` é o id do perfil do Upgrader e as revisões são cópias de trabalho (seção 2.1). |
| `upgrader-migration.json` | motor | Registro da migração das builds antigas do Copiloto para o Upgrader (uma vez). |
| `conversations/<id>.json` | agente | Conversas. |
| `notes/player.json`, `notes/builds/<id>.json` | notas | Notas do jogador e de cada build (seção 2.2). No backend simulado, `mock-notes/`. |
| `knowledge/index.json` | conhecimento | Índice dos dados do PoB2 (refeito quando o PoB2 ou o app mudam). |
| `wiki/cache/` | wiki | Buscas e páginas da poe2wiki.net que o jogador consultou (no máximo 200 arquivos; pode ser apagada). |
| `poe2db/cache/`, `poe2db/index.json`, `poe2db/usage.json` | PoE2DB | Páginas do poe2db.tw que o jogador consultou (no máximo 200 arquivos), os nomes de página já vistos e o que o app gastou de créditos no mês. Podem ser apagados; apagar o cache faz as páginas serem pagas de novo. |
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
   Upgrader › Minhas builds. Guias do Mobalytics ou do PoE Vault que trazem PoB também entram por aqui desde
   2026-12-14 (`ferramentas.md`, "Importador do app"). Para o que não tem PoB (Maxroll, parte do Mobalytics e do PoE
   Vault), mandar o jogador para a aba Minha build. Links do poe.ninja são recusados (`reason: 'ninja-link'`, D24): a
   tela mostra `cp.NINJA_LINK`, que pede o código do PoB da página.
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

## 2.2 Notas do jogador: a memória entre conversas

Decisão D15 (`docs/decisoes.md`). O Copiloto guarda um bloco de notas curtas que ele lê em toda conversa: notas **do
jogador** (valem para toda build) e notas **da build** (por id de build; no app, o id do perfil do Upgrader). O
jogador vê, edita e apaga tudo; o Copiloto grava por ferramenta quando o jogador pede para lembrar, declara uma
preferência duradoura ou fecha uma decisão sobre a build.

**O que o backend já faz** (`main/src/copilot/notes/notes.cjs`, `tools/notes-tools.cjs`, `agent/agent.cjs`,
`copilot-ipc.cjs`; nada foi feito em `renderer/`):

- Guarda as notas em `<userData>/copilot/notes/` (`player.json` e `builds/<id>.json`), com escrita atômica.
- Em toda mensagem enviada a um provedor, põe na frente um bloco `<player_notes>` com as notas do jogador e as da
  build ativa. A tela não precisa mandar nada: `copilot:send` continua igual.
- Dá ao modelo quatro ferramentas (`list_notes`, `add_note`, `update_note`, `remove_note`). No chat elas aparecem
  como qualquer outra (`tool_call` e `tool_result`).
- Avisa a janela principal de toda mudança de nota pelo canal `copilot:notes-changed`.
- Funciona com o Copiloto desligado: as notas são arquivos locais e os canais abaixo não falam com provedor nenhum.

### Forma de uma nota

```json
{ "id": "n_49ab991fd5", "text": "Objetivo da build: farmar mapas T15 com Lightning Arrow.", "origin": "copilot",
  "created_at": "2026-12-14T17:10:58.797Z", "updated_at": "2026-12-14T17:10:58.797Z",
  "scope": "build", "build_id": "pob-1765732000000" }
```

| Campo | Regra |
|---|---|
| `id` | `n_` mais 10 hexadecimais. Único dentro do escopo. |
| `text` | Texto puro, uma linha, 1 a 280 caracteres. O backend troca quebras de linha, tabs e caracteres de controle por um espaço e apara as pontas; a tela deve mostrar o texto que voltou, não o que mandou. |
| `origin` | `player` (escrito na tela) ou `copilot` (gravado pelo modelo). É de quem escreveu o texto **atual**: editar na tela uma nota do Copiloto a torna `player`. |
| `created_at`, `updated_at` | ISO 8601 (UTC). Iguais numa nota nunca editada. |
| `scope` | `player` ou `build`. |
| `build_id` | Só com `scope: "build"`. |

Limites (`limits` em toda resposta de `list`): `note_chars` 280, `scope_notes` 20, `scope_chars` 2000. Valem por
escopo: as notas do jogador têm os delas e cada build tem os dela. A ordem das notas é a de criação.

### Canais (`window.exilado.copilot.notes`, tipos em `ipc/copilot.ts`)

Só a janela principal; a janela de item recebe erro. Todos devolvem `{ ok: true, ... }` ou
`{ ok: false, code, error, details }` (`error` em inglês, para log; a tela traduz pelo `code`). Argumento com forma
errada (escopo desconhecido, id malformado, texto que não é string) rejeita a promessa, como nos outros canais.

Nos pedidos, `scope` é `"player"` ou `"build"`. Com `scope: "build"`, `build` é o id da build (o mesmo de
`list_builds`); sem `build`, vale a build ativa. Com `scope: "player"`, não mande `build`.

| Função | Canal | Pedido | Resposta (`ok: true`) |
|---|---|---|---|
| `list(req?)` | `copilot:notes` | `{ build?: string }` | `{ limits, player, build, active_build_id, orphans }` (abaixo) |
| `add(req)` | `copilot:note-add` | `{ scope, build?, text }` | `{ note, duplicate }`. `duplicate: true` = já havia nota com o mesmo texto (sem contar maiúsculas); nada foi gravado e `note` é a existente. |
| `update(req)` | `copilot:note-update` | `{ scope, build?, id, text }` | `{ note, previous, unchanged }`. `unchanged: true` = o texto era o mesmo; nada mudou. |
| `remove(req)` | `copilot:note-remove` | `{ scope, build?, id }` | `{ removed }`: a nota inteira, para desfazer. |
| `restore(req)` | `copilot:note-restore` | `{ scope, build?, note }` | `{ note, previous }`. Repõe a nota exatamente como era (id, texto, origem e datas). Se o id existe, substitui (`previous` é o que estava lá); se não, insere na ordem de criação (`previous: null`). |
| `clearOrphan(req)` | `copilot:notes-clear-orphan` | `{ build }` | `{ build_id, removed }`. Apaga o arquivo de notas de uma build que não existe mais. |
| `listen(cb)` | `copilot:notes-changed` (evento) | | devolve a função que cancela a escuta |

Resposta de `list` (forma real do host; os ids de build são ilustrativos):

```json
{ "ok": true,
  "limits": { "note_chars": 280, "scope_notes": 20, "scope_chars": 2000 },
  "player": { "notes": [ { "id": "n_c8ce14c4e4", "text": "Joga SSF (sem trade): nunca sugerir comprar itens.", "origin": "copilot", "created_at": "…", "updated_at": "…", "scope": "player" } ], "chars": 50, "unreadable": false },
  "build": { "id": "pob-1765732000000", "name": "Deadeye Lv 97", "notes": [ { "…": "…" } ], "chars": 56, "unreadable": false },
  "active_build_id": "pob-1765732000000",
  "orphans": [ { "build_id": "pob-1765000000000", "notes": [ { "…": "…" } ], "unreadable": false, "updated_at": "…" } ] }
```

- `build` é a build pedida em `req.build`, ou a ativa; `null` quando não há build (nenhuma importada, ou nenhuma
  ativa com mais de uma na lista).
- `chars` é a soma dos caracteres das notas do escopo (o que conta para `scope_chars`).
- `unreadable: true`: o arquivo daquele escopo existe mas não pôde ser lido; `notes` vem vazio. O chat continua. A
  primeira gravação cria um arquivo novo e guarda o ruim ao lado (`<nome>.corrupt-<hora>`).
- `orphans`: notas de builds que não estão mais em Minhas builds. Não vão ao modelo.

Erros (`code`):

| Código | Quando | `details` |
|---|---|---|
| `NOTE_TOO_LONG` | Texto com mais de 280 caracteres. Nada é gravado nem cortado. | `{ limit, length }` |
| `NOTES_FULL` | A mudança deixaria o escopo com mais de 20 notas ou mais de 2.000 caracteres. Nada é gravado. | `{ scope, build_id, limit_notes, limit_chars, notes, chars }` (`notes` e `chars` são o que ficaria) |
| `INVALID_ARGS` | Nota vazia (só espaços); `restore` sem a nota inteira. | |
| `NOT_FOUND` | Nota com esse id não existe mais nesse escopo, ou a build não existe. | |
| `NO_BUILD_LOADED` | `scope: "build"` sem `build` e sem build ativa. | |
| `CONFLICT` | `clearOrphan` numa build que ainda existe (apague as notas uma a uma). | |
| `UNAVAILABLE` | O backend do Copiloto não subiu. | |

### Aviso de mudança (`copilot:notes-changed`)

Chega para **toda** mudança, venha do modelo ou da própria tela:

```json
{ "action": "add", "scope": "player", "build_id": null, "build_name": null,
  "note": { "id": "n_c8ce14c4e4", "text": "Joga SSF (sem trade): nunca sugerir comprar itens.", "origin": "copilot", "…": "…" },
  "previous": null, "by": "copilot", "conversation_id": "c_mxnj46hn_Vk4zk2jm", "at": "2026-12-14T17:10:58.580Z" }
```

| Campo | Valores |
|---|---|
| `action` | `add`, `update`, `remove`, `restore`, `clear` (órfãs apagadas). |
| `note` | A nota depois da mudança; `null` em `remove` e `clear`. |
| `previous` | A nota antes; `null` em `add` e `clear`, e em `restore` quando a nota não existia. |
| `by` | `copilot`: o modelo fez, por ferramenta. `player`: veio da tela. |
| `conversation_id` | Só quando o modelo fez durante uma conversa. |

Durante uma conversa o mesmo fato chega duas vezes, por caminhos diferentes: no fluxo do chat (`copilot:event` com
`tool_call`/`tool_result` de `add_note`, `update_note` ou `remove_note`; `tool_result.data` traz `note`, e `previous`
ou `removed`) e neste canal. Use o chat para mostrar a linha no histórico e este canal para atualizar a lista de notas.

O evento `start` de cada turno ganhou `notes: { player, build, build_id }`: quantas notas foram junto com aquela
mensagem (ausente no backend simulado).

### Confirmação

- `add_note` nunca pede confirmação.
- `update_note` e `remove_note` numa nota de origem `copilot` não pedem.
- `update_note` e `remove_note` numa nota de origem `player` geram um `confirm_request` (o mesmo evento das outras
  escritas, respondido por `copilot:confirm`). `summary` vem pronto em pt-BR:
  `Alterar nota escrita pelo jogador (jogador): "texto antigo" → "texto novo"` ou
  `Apagar nota escrita pelo jogador (build Deadeye): "texto"`. Recusar devolve `DENIED_BY_USER` ao modelo e a nota
  fica como estava.

### O que a tela precisa mostrar

1. **Onde:** uma área "Notas" na aba Copiloto (ao lado do chat ou numa seção própria), com dois grupos: "Sobre você"
   (escopo `player`) e "Sobre esta build: <nome>" (escopo `build`, da build ativa). Sem build (`build: null`), o
   segundo grupo vira um aviso de que notas de build precisam de uma build ativa.
2. **Cada nota:** o texto, quem escreveu (`origin`: "você" ou "Copiloto") e a data de `updated_at`. Ações: editar
   (`update`) e apagar (`remove`).
3. **Criar:** um campo de uma linha por grupo, com contador de caracteres contra `limits.note_chars`. Mostre também o
   uso do grupo ("7 de 20 notas · 640 de 2.000 caracteres", de `notes.length` e `chars`). Os limites vêm de
   `limits`; não fixe os números na tela.
4. **Erros de limite:** `NOTE_TOO_LONG` e `NOTES_FULL` com mensagem clara, mantendo o texto digitado no campo. Nunca
   corte o texto pelo jogador.
5. **Desfazer:** depois de apagar ou editar, ofereça "Desfazer" com `restore` e a nota de `removed` (ou `previous`).
   O mesmo vale para o que o Copiloto fez: ao receber um aviso com `by: "copilot"`, mostre um toque discreto ("O
   Copiloto anotou: …", "alterou: …", "apagou: …") com **Desfazer**: para `add`, chame `remove` com o id de `note`;
   para `update` e `remove`, chame `restore` com `previous`.
6. **No chat:** as chamadas `add_note`, `update_note`, `remove_note` e `list_notes` chegam como as outras
   ferramentas. Dê nomes legíveis ("Anotar", "Alterar nota", "Apagar nota", "Ler notas"); `tool_result.summary` já
   traz o texto da nota (`nota salva (jogador): "…"`).
7. **Atualizar a lista:** chame `list()` ao abrir a aba e quando a build ativa mudar (os mesmos sinais do item 5 da
   seção 2.1), e aplique cada aviso de `listen` (ou chame `list()` de novo; é barato).
8. **Órfãs:** se `orphans` não vier vazio, mostre uma linha recolhida ("Notas de builds que não existem mais (N)") com
   o conteúdo e um botão para apagar (`clearOrphan`). Não as misture com as notas da build ativa.
9. **Arquivo ilegível:** com `unreadable: true`, avise que as notas daquele grupo não puderam ser lidas e que uma
   nota nova começa um arquivo novo (o antigo fica guardado na pasta de dados).
10. **Privacidade, texto fixo perto da lista:** "As notas ficam neste computador. Elas vão junto com cada mensagem
    que você manda ao provedor de IA escolhido. Não guarde nelas nada que não queira enviar." Com o Copiloto
    desligado as notas continuam editáveis e nada é enviado.
11. **Não use `copilot:call` para escrever notas pela tela:** as ferramentas gravam com origem `copilot`. A tela usa
    os canais desta seção (origem `player`).

### Backend simulado (`LODESTAR_COPILOT_MOCK=1`)

O mock usa o serviço de notas real sobre `<userData>/copilot/mock-notes/`: mesmos canais, limites, erros e avisos.
A build ativa é a última importada na tela (id em formato UUID). Para ver o modelo gravando, mande no chat uma
mensagem que comece com "lembre", "lembrar", "anote", "remember" ou "note": o mock emite `tool_call` e `tool_result`
de `add_note` com o resto da frase (escopo de build se a frase tiver a palavra "build", senão do jogador) e o aviso
`copilot:notes-changed` com `by: "copilot"`. O mock não emite `confirm_request` para notas nem o campo `notes` do
evento `start`.

## 2.3 Versão do PoB2 e gema não reconhecida

Esta seção basta para fazer a tela: não é preciso ler o resto. Decisão em `docs/decisoes.md` D16.

**O problema.** O jogador atualiza o PoB2 antes de nós. Uma versão nova pode mudar números, renomear gemas ou quebrar
uma exportação, e nada disso aparecia na tela. Agora o backend diz como a versão da pasta está em relação às versões
que foram **conferidas** com o Lodestar (hoje 0.25.0 e 0.26.0; lista em `main/src/pob/pob-versions.cjs`). A tela só
mostra avisos: **nada é bloqueado**, com qualquer versão o Copiloto funciona como antes.

### Onde vêm os campos

| Onde | Como a tela lê | Campos |
|---|---|---|
| Estado do Copiloto | `window.exilado.copilot.status()` → `Status` (`ipc/copilot.ts`) | `pob` (`PobStatus` ou `null`) e `pobChange` (`PobVersionChange` ou `null`) |
| Botão **Validar** da pasta | `bridge.pob.validate(pasta)` → `PobValidationData` (`ipc/types.ts`), como já é hoje | com `valid: true`: `version`, `tested`, `tested_latest`, `build_planner_export`, `build_planner_export_since` |
| Ferramenta | `copilot.call('get_engine_status', {})` | `data.pob` (os mesmos campos, mais `source` e `layout`) e `data.pob_change` |
| Dispensar o aviso de troca | `window.exilado.copilot.dismissPobChange()` → `Status` novo | `pobChange` volta `null` |

`status()` é o caminho da tela; a ferramenta existe para o modelo e para a CLI. `status()` também responde na janela
de item; `dismissPobChange()` só na janela principal.

```json
{
  "pob": { "path": "<pasta do PoB2>", "version": "0.28.0", "tested": "newer", "tested_latest": "0.27.0",
           "build_planner_export": true, "build_planner_export_since": "0.24.0" },
  "pobChange": { "from": "0.26.0", "to": "0.28.0", "at": "2026-12-15T12:00:00.000Z",
                 "quest_rewards": { "code": "QUEST_REWARDS_NOT_ALLOCATED", "builds": 2, "names": ["…", "…"] } }
}
```

`pob` é `null` quando não há pasta do PoB2 válida (o estado "configure o PoB2", que já existe). `pob.version` é `null`
ou `"unknown"` quando a pasta é válida mas o `manifest.xml` não diz a versão.

### `tested`: os quatro valores

A comparação é por número de versão (0.9.0 é mais velho que 0.26.0), nunca por texto.

| `tested` | Quando | O que mostrar |
|---|---|---|
| `yes` | A versão é uma das conferidas. | Nada além do que já existe ("Pasta válida 0.26.0"). |
| `newer` | Mais nova do que todas as conferidas. | Aviso discreto (texto abaixo), na validação e na aba Copiloto. |
| `older` | Não foi conferida e não é mais nova que a mais nova conferida (mais velha, ou uma versão entre duas conferidas). | Aviso discreto de versão antiga (texto abaixo). Se `build_planner_export` for `false`, some também a frase do Build Planner. |
| `unknown` | A versão da pasta não pôde ser lida. | "Pasta válida. Não foi possível ler a versão do PoB2." Sem tom de erro. |

`tested_latest` é a versão mais nova conferida: entra na frase. Não escreva "0.26.0" fixo no texto da tela.

Textos sugeridos (pt-BR; `{v}` = `pob.version`, `{latest}` = `pob.tested_latest`, `{since}` =
`pob.build_planner_export_since`). A redação final é da frente da interface; o sentido é este:

- `newer`, na validação: "Pasta válida {v}. Versão mais nova do que a conferida com o Lodestar ({latest}): os números
  vêm do seu PoB2, mas algo pode não funcionar."
- `newer`, na aba Copiloto: uma linha discreta com o mesmo sentido, perto de onde aparece a versão do PoB2. Não é
  erro e não some sozinha: fica enquanto `tested` for `newer`.
- `older`: "Pasta válida {v}. Versão mais antiga do que a conferida com o Lodestar ({latest}). Atualize o PoB2 para
  ter os dados atuais do jogo."
- `build_planner_export === false` (só acontece com `older`, abaixo de {since}): "Esta versão do PoB2 não exporta para
  o Build Planner do jogo (existe a partir da {since})." Mostre junto do aviso de `older` e, se a tela tiver o botão
  de exportar para o Planner, perto dele. Não esconda nem desative o botão: a ferramenta `export_build_planner`
  responde `EXPORTER_UNAVAILABLE` com mensagem clara, como já fazia.
- `build_planner_export === null` (versão ilegível): não diga nada sobre o Planner.

### `pobChange`: a versão mudou desde a última vez

O backend guarda a última versão do PoB2 vista (`config.json` da pasta de dados do Copiloto, campo `pob_seen`). Quando
a pasta passa a mostrar outra versão (o jogador atualizou o PoB2, ou apontou para outra pasta), `pobChange` vem com
`{ from, to, at }` em **todo** `status()` até a tela chamar `dismissPobChange()`. Voltar para uma versão anterior
também conta. A primeira versão vista numa instalação não é troca, e uma versão ilegível não muda nada.

O que a tela faz:

1. Com `pobChange` diferente de `null`, mostre **uma vez** um aviso que o jogador possa fechar: "O PoB2 mudou da
   {from} para a {to}. Os números das builds salvas podem mudar: eles são recalculados com a versão nova." (As
   revisões guardam o arquivo da build, não os números; o motor recalcula tudo sozinho.)
2. Ao fechar, chame `dismissPobChange()`. Ela devolve o `Status` novo, com `pobChange: null`. O aviso só volta se a
   versão mudar de novo.
3. `pobChange` e `tested` são independentes: depois de dispensar a troca, o aviso de `newer` continua.
4. Nada espera pelo aviso: a versão nova já está em uso quando ele aparece.

`from`, `to` e `at` são só para o texto. `at` pode ser `null`.

### O que o modelo fica sabendo

Com `newer`, o backend põe uma linha no `<app_context>` da mensagem que vai ao provedor (campo `pob_version_note`,
em inglês), dizendo que o PoB2 do jogador é mais novo do que o conferido e pedindo para mencionar isso **só** quando um
número ou um erro parecer estranho. A tela não envia nem mostra essa linha, ela não fica guardada na conversa, e com
`yes`, `older` e `unknown` ela não existe. Vale para todo provedor e para o chat da CLI.

### Gema que o PoB2 não reconhece

Quando a build tem uma gema que a versão do PoB2 da pasta não conhece (nome que mudou ou saiu do jogo entre versões),
o PoB2 mantém a gema na build mas ela **não conta para nada** nos números. Isso pode acontecer com qualquer `tested`,
inclusive `yes` (exemplo real: "Lightning Penetration" na build de teste Titan, com o PoB2 0.26.0). Vem assim:

| Onde | Campo | Forma |
|---|---|---|
| Toda resposta de ferramenta de build e de plano | `data.warnings[]` | uma string por gema, que começa com `UNRECOGNIZED_GEMS:` e traz nome, grupo e posição |
| `list_skills` | `data.groups[].gems[].unrecognized` | `true` na gema; **o campo só existe nesse caso** (nunca vem `false`) |
| `validate_build` | `data.issues[]` | `{ severity: "warning", code: "UNRECOGNIZED_GEM", message, data: { group, gem_index, name, enabled, message } }` |
| `diagnose_build` | `data.problems[]` | problema de severidade `high`, código `UNRECOGNIZED_GEM` |
| `export_build_planner` | `data.unrecognized_gems[]` e `data.warnings[]` | `{ group, gem_index, name, enabled, message }` por gema deixada de fora do arquivo; aviso `UNRECOGNIZED_GEMS_NOT_EXPORTED: ...` |

`group` e `gem_index` começam em 1 e são os mesmos `index` e `gem_index` de `list_skills`.

O que a tela mostra:

1. **Na lista de habilidades:** marque a gema com `unrecognized: true` (ícone ou cor de aviso, não de erro) e um
   texto de ajuda: "O PoB2 {v} não reconhece esta gema. Ela não conta nos números."
2. **No resumo e na validação da build:** uma linha de aviso por gema: "Gema não reconhecida pelo PoB2 {v}: {name}
   (grupo {group}). Ela não conta nos números; troque a gema no PoB2 ou atualize a build." Use o código
   `UNRECOGNIZED_GEM` de `validate_build` para montar a frase traduzida; o texto em inglês de `warnings`/`message` é a
   reserva para quando o código não for conhecido, como já é com os outros avisos.
3. **Não repita:** a mesma gema chega por `warnings` (string `UNRECOGNIZED_GEMS:`) e por `issues` (código
   `UNRECOGNIZED_GEM`). Mostre uma vez; a tela já tira de `warnings` o que tem código igual em `issues`
   (`adapter.ts`), mas aqui os códigos diferem por um "S": trate `UNRECOGNIZED_GEMS` como o mesmo aviso.
4. **Ao exportar para o Build Planner:** se `unrecognized_gems` não vier vazio, diga depois da exportação: "{n}
   gema(s) ficaram fora do arquivo porque o PoB2 {v} não as reconhece: {nomes}." A exportação deu certo; é um aviso.
5. **Com `tested: "newer"` e gema não reconhecida ao mesmo tempo**, os dois avisos aparecem: são coisas diferentes
   (um é sobre a versão, o outro sobre esta build).

### Backend simulado (`LODESTAR_COPILOT_MOCK=1`)

O mock devolve `pob` e `pobChange` em `status()`, atende `dismissPobChange()` e tem as ferramentas
`get_engine_status`, `list_skills`, `validate_build` e `export_build_planner` com a forma real dos campos desta seção.

- **Versão do PoB2 simulado:** é o primeiro número de versão escrito no caminho da pasta do PoB2 nas configurações.
  Salve a pasta como `C:\PoB2-0.28.0` para ver `newer`, `C:\PoB2-0.23.0` para `older` com
  `build_planner_export: false`, `C:\PoB2-0.26.0` para `yes`. Sem número no caminho vale
  `LODESTAR_COPILOT_MOCK_POB_VERSION`, e sem ela 0.26.0. O mock não lê a pasta: o Validar continua sendo o do app.
- **Troca de versão:** salvar um caminho com outro número é uma troca: `pobChange` vem preenchido até
  `dismissPobChange()`. A última versão vista fica em `<userData>/copilot/mock-pob.json` (apague o arquivo para
  recomeçar).
- **Gema não reconhecida:** enquanto a versão simulada não for uma das conferidas (`tested` diferente de `yes`), a
  build tem a gema "Lightning Penetration" (grupo 1, gema 2) marcada em `list_skills`, em `validate_build` e em
  `export_build_planner`. Com 0.23.0, `export_build_planner` responde `EXPORTER_UNAVAILABLE`.
- Trocar a pasta reinicia o mock (as builds importadas na sessão somem): importe de novo antes de chamar as
  ferramentas de build.

### Quando sair uma versão nova do PoB2 (para quem mantém o backend)

Rode os testes com o motor contra a versão nova (`build-lab.md` §4.5, "Conferir uma versão nova do PoB2"), acerte o que mudou e
acrescente a versão em `TESTED_POB_VERSIONS` (`main/src/pob/pob-versions.cjs`). É o único lugar; `test:copilot-core`
tem a lista escrita e precisa mudar junto. A lista vai dentro do app: uma versão nova conferida chega ao jogador numa
release do Lodestar.

## 2.4 PoE2DB pelo Firecrawl: chave do jogador, interruptor e teste

Esta seção basta para fazer a tela. Decisão em `docs/decisoes.md` D18; o que sai da máquina, custo e cache em
`dados.md`, fonte 6. A tela está em
`renderer/src/web/copilot/settings.component.{ts,html}` (bloco "PoE2DB pelo Firecrawl", textos `cp.fc.*`); o interruptor
é gravado pelo botão Salvar da página, como o da wiki, e a chave tem os botões dela.

**O que é.** Uma fonte opcional: com ela o Copiloto lê páginas do poe2db.tw (vida e resistências de chefes, tabelas
de gema por nível, palavras-chave) por um serviço pago, o Firecrawl, usando a **chave do próprio jogador**. Começa
desligada, o app não traz chave nenhuma, e cada página nova custa 1 crédito da conta do jogador.

### Canais (`window.exilado.copilot`, tipos em `ipc/copilot.ts`)

| Membro | Canal | O que faz |
|---|---|---|
| `status()` → `Status.poe2db` | `copilot:status` | `{ enabled, key, reason, usage, last_error, blocked_until }` (tipo `Poe2dbStatus`). `key` só diz se há chave salva. |
| `save(config)` com `config.poe2db: boolean` | `copilot:save` | Liga ou desliga. O campo é opcional: uma tela que não o manda mantém o valor salvo. |
| `poe2dbKey(chave \| null)` | `copilot:poe2db-key` | Salva a chave cifrada (`safeStorage`) ou, com `null`, apaga. Devolve o `Status` novo. Só a janela principal; recusa com um turno em andamento, chave vazia, com espaço ou com mais de 512 caracteres. |
| `poe2dbTest(chave?)` | `copilot:poe2db-test` | Confere a chave perguntando o saldo ao Firecrawl: **não lê página e não gasta crédito**. Com argumento, testa a chave digitada antes de salvar; sem, a salva. Só a janela principal. |

`poe2dbTest` devolve (`Poe2dbTest`):

```json
{ "ok": true, "remaining_credits": 4814, "plan_credits": 8000, "period_end": "2026-12-25T15:49:01.000Z" }
{ "ok": false, "code": "AUTH", "error": "Firecrawl refused the key (HTTP 401): it is invalid or was revoked. …" }
```

`code` quando falha: `NO_KEY` (nada salvo nem digitado), `AUTH` (chave recusada), `NO_CREDITS`, `RATE_LIMITED`,
`NETWORK`, `TIMEOUT`, `UPSTREAM_ERROR`, `UNAVAILABLE`. O `error` é em inglês, para o log: a tela escreve o texto
dela a partir do `code`.

`Status.poe2db`:

| Campo | Significado |
|---|---|
| `enabled` | `true` só com o interruptor ligado **e** chave salva. Só então o modelo recebe `search_poe2db` e `get_poe2db_page`. |
| `key` | Há chave salva. A chave nunca vem para a tela. |
| `reason` | `OFF` (interruptor desligado), `NO_KEY` (ligado, sem chave) ou `null`. |
| `usage` | `{ session_credits, month, month_credits, month_pages }`: créditos que **este app** gastou desde que abriu e no mês (`YYYY-MM`). A conta do jogador pode ter outros usos. |
| `last_error` | `{ code, at }` da última falha **da chave salva** (teste dela ou leitura de página), ou `null`. Não é gravado entre sessões. Volta a `null` quando o teste da chave salva é aceito, quando uma página é lida e quando a chave é salva, trocada ou removida (`host.poe2db.setKey`). Uma chave só digitada que o teste recusa não entra aqui: a resposta do `poe2dbTest` já diz. Depois de um teste a tela pede o `status()` de novo. |
| `blocked_until` | Data ISO até quando a consulta está em pausa (limite ou recusa), ou `null`. |

### O que a tela precisa ter (Configurações → Copiloto)

1. **Interruptor** "Consultar o PoE2DB pelo Firecrawl" (`config.poe2db`), desligado por padrão. Com `reason:
   "NO_KEY"`, dizer que falta a chave.
2. **Campo de chave** do Firecrawl (tipo senha, nunca preenchido de volta): mostra "chave salva" quando
   `Status.poe2db.key`, com Salvar (`poe2dbKey(valor)`) e Remover (`poe2dbKey(null)`).
3. **Botão "Testar chave"** (`poe2dbTest(valor digitado)` ou `poe2dbTest()`): mostrar "chave aceita, N créditos
   restantes" ou o motivo. Só no clique do jogador.
4. **Texto de privacidade e custo**, visível antes de ligar. Precisa dizer, no mínimo:
   - a chave é do jogador (conta dele em firecrawl.dev; o plano gratuito tem 1.000 créditos por mês) e fica cifrada
     neste computador;
   - cada página nova do poe2db lida custa 1 crédito; páginas já lidas ficam salvas aqui por 14 dias e não custam de novo;
   - o que sai do computador: o endereço da página do poe2db e a chave, para o Firecrawl (empresa dos EUA), que
     também vê o IP; nada da build nem da conversa. O Firecrawl guarda a página e o registro do pedido na conta do jogador;
   - o PoE2DB é um site de terceiros sem ligação com o Lodestar nem com a GGG; o texto dele pode divergir do PoB2.
5. **Gasto**: mostrar `usage.month_credits` ("N créditos gastos por este app em <mês>") e, depois de um teste, o saldo.
6. No chat, `get_poe2db_page` aparece como qualquer ferramenta. O `tool_result.info` (seção 4.1) traz `url`,
   `credits_used`, `source_id: "poe2db"` e as duas datas: `page_copy_at` (data da cópia da página no Firecrawl, que
   pode ser até 2 dias mais velha que o pedido, ou ausente quando o Firecrawl não informou) e `read_by_app_at` (quando
   o app leu). A tela rotula as duas ("cópia da página de …", "lida pelo app em …"), mostra "Abrir a fonte" e o
   crédito ("1 crédito", "2 créditos"), ao vivo e na conversa reaberta do histórico.

### Backend simulado (`LODESTAR_COPILOT_MOCK=1`)

O interruptor e a chave são gravados em `mock-settings.json` (a chave cifrada, como as outras). A consulta do
simulado é o serviço de verdade (`knowledge/poe2db.cjs`: cache, `usage`, `last_error`, as duas datas) sobre uma rede
que não existe (`createMockPoe2db` em `mock/index.cjs`); os dados ficam em `<dataDir>/mock-poe2db`. Nada sai do
computador e nenhuma chave real é conferida:

- `poe2dbTest` responde `{ ok: true, remaining_credits: 500, plan_credits: 1000, period_end: null }` para qualquer
  chave, menos as que têm `invalid` no texto ou são `fc-` seguido só de zeros: essas são recusadas com `AUTH`, como
  uma chave revogada. Sem chave, `{ ok: false, code: "NO_KEY", error }`.
- Com o interruptor ligado e chave salva, as duas ferramentas existem. Uma mensagem com "poe2db" no chat faz o modelo
  simulado chamar `get_poe2db_page`: a página é sempre a mesma, inventada (nada do poe2db.tw), "copiada" duas horas
  antes do pedido, e custa 1 crédito na primeira leitura (`usage` conta).

## 2.5 Base de conhecimento: frescor, "Verificar agora" e aviso de versão nova (D34)

O que é e de onde vem: [`build-lab.md`](build-lab.md) §4.4 e [`dados.md`](dados.md) fonte 9. Tela:
`ui/src/features/settings/KnowledgeBlock.tsx` (bloco em Configurações → Fontes de dados e o aviso `KnowledgeNotice`).

| Membro | Canal | O que faz |
|---|---|---|
| `status()` → `Status.freshness` | `copilot:status` | O estado inteiro (tipo `Freshness`), lido do que está salvo: pedir o status não vai à rede. `null` quando o backend não tem o serviço. |
| `save(config)` com `config.freshness: boolean` | `copilot:save` | Liga ou desliga as conferências em segundo plano. Campo opcional: uma tela que não o manda mantém o valor salvo. Padrão ligado. |
| `freshness.check()` | `copilot:freshness-check` | "Verificar agora": manda as fontes ligadas conferirem, espera e devolve o `Status` novo. Nunca falha: fonte que não respondeu fica `unknown` com `reason` e `error`. Só a janela principal. |
| `freshness.dismiss()` | `copilot:freshness-dismiss` | O jogador fechou o aviso: o que é mais novo agora deixa de ser novidade. Devolve o `Status` novo. Só a janela principal. |
| `freshness.listen(fn)` | `copilot:freshness-changed` | Avisa, sem dados, que uma conferência terminou; a tela lê o status de novo (`useFreshnessSync` em `settings/lib.ts`). |

Campos de `Freshness` que a tela usa: `enabled` (o interruptor), `active` (Build Lab ligado), `checking`,
`checked_at`, `next_check_at`, `interval_hours`; por fonte (`game`, `pob`, `repoe`) `status` (`current`, `behind`,
`unknown`, `off`), `reason`, `stale`, `local`, `latest`, `checked_at`, `error`; `patches_after_pob`
(`{ basis, patches[] }` com `relation` `after`, `same_day` ou `date_unknown`); `recent_patches`; `announcements`;
`pob.changes` (linhas do changelog do PoB2 publicado); `notice` (`{ patches[], pob }` ou `null`).

Fórum oficial (D37): `save(config)` aceita `config.forum: boolean` (padrão ligado, `FORUM_DEFAULT`; campo opcional) e o
status traz `Status.forum` (tipo `ForumStatus`): `enabled` (interruptor ligado **e** chave do Firecrawl salva),
`switch`, `key`, `reason` (`OFF`, `NO_KEY` ou `null`), `usage` (`day_credits`, `daily_cap`, `month_credits`,
`month_pages`, `session_credits`), `last_error`, `blocked_until` e `blocked_reason` (a pausa e o motivo, em código),
`checked_at`, `posts`, `notes_saved` e `list_interval_hours`. A chave é a do PoE2DB (`poe2dbKey`, `poe2dbTest`): não
há campo de chave próprio. Cada `PatchRef` leva `source` (`forum` ou `wiki`) e, num hotfix, `kind: 'hotfix'`;
`Freshness.game.forum` repete o estado para quem só lê o frescor. Tela: `ForumBlock` em
`ui/src/features/settings/SourcesBlocks.tsx`; textos `forum.*` e `kb.forum.*`.

O backend manda códigos e a tela escreve o texto (D21): `kb.*` em `ui/src/features/settings/text.ts`, pt-BR e en.
A situação não usa verde nem vermelho (`ui/DESIGN.md`): "há versão nova" é âmbar, "não conferido" é cinza tracejado.

O host (`createCopilotHost`) expõe `host.freshness = { state, start, check, dismissNotice, onChange }` e não começa
conferência sozinho: quem chama `start()` é o `copilot-ipc.cjs`, quando a janela principal pede o status ou salva a
configuração, e só se `registerCopilot` recebeu `backgroundChecks: true` (o `main.cjs` passa). O backend simulado
(`LODESTAR_COPILOT_MOCK=1`) roda os serviços de verdade sobre páginas inventadas e já abre com um aviso para a tela
poder ser vista.

## 3. Ferramentas

56 ferramentas em seis grupos, 54 em oferta por padrão (as duas do PoE2DB só com o interruptor e a chave; o sexto grupo é `craft`, D19: chance e custo de um passo de craft; `ferramentas.md`, "Craft"). A lista completa, com argumentos, forma de `data` e um exemplo real de cada, está em
`ferramentas-referencia.md` (gerado por `scripts/copilot-tools-doc.mjs`; rode de novo quando uma ferramenta mudar).

| Grupo | Ferramentas | Serviço |
|---|---|---|
| build (22) | `import_build`, `list_builds`, `load_build`, `export_build`, `get_build_summary`, `calc_stats`, `get_defenses`, `simulate_item`, `compare_builds`, `get_character_state`, `get_simulation_config`, `set_simulation_config`, `list_skills`, `list_items`, `validate_build`, `save_revision`, `list_revisions`, `restore_revision`, `simulate_passives`, `simulate_gem_swap`, `equip_item`, `get_engine_status` | motor PoB2 (sobe no primeiro uso, ~5 s) |
| knowledge (13) | `search_game_knowledge`, `get_skill_gem`, `list_support_gems`, `get_passive_node`, `search_passives`, `get_item_base`, `get_unique_item`, `search_mods`, `search_wiki`, `get_wiki_page`, `search_poe2db`, `get_poe2db_page`, `get_game_version_info` | arquivos de dados do PoB2 e guias do app (índice no primeiro uso, ~1,5 s); `search_wiki` e `get_wiki_page` consultam a poe2wiki.net, só quando chamadas; `get_poe2db_page` lê o poe2db.tw pelo Firecrawl (1 crédito do jogador por página nova) e `search_poe2db` é local, as duas só com o PoE2DB ligado e chave salva (seção 2.4) |
| market (5) | `list_leagues`, `get_market_prices`, `convert_currency`, `get_price_history`, `estimate_budget_options` | poe.ninja e bolsa oficial da GGG (só quando chamadas) |
| plan (9) | `diagnose_build`, `suggest_passives`, `optimize_supports`, `rank_upgrade_candidates`, `create_progression_plan`, `get_progression_plan`, `update_progression_plan`, `export_build_planner`, `save_build_planner_file` | motor PoB2, mais conhecimento (nomes e tags das gemas) e mercado (conversão de preços), ambos opcionais |
| notes (4) | `list_notes`, `add_note`, `update_note`, `remove_note` | notas do jogador (arquivos locais; seção 2.2) |

Regras que valem para a UI:

- `toolbox.call` nunca lança: `{ ok: true, data, duration_ms }` ou `{ ok: false, code, error, details, duration_ms }`.
  Códigos comuns: `INVALID_ARGS`, `UNKNOWN_TOOL`, `UNAVAILABLE`, `NOT_FOUND`, `TIMEOUT`, `CANCELLED`,
  `POB_NOT_CONFIGURED`, `ENGINE_ERROR`, `NO_BUILD_LOADED`, `IMPORT_FAILED`, `ITEM_PARSE_FAILED`, `INTERNAL`; o mercado
  usa também `NETWORK`, `RATE_LIMITED` (com `retry_after_s`), `UPSTREAM_ERROR`.
- Números do motor e do mercado vêm com `source` e `as_of` (ISO 8601) e, quando couber, `warnings` (strings
  `CÓDIGO: detalhe`, ex.: `RES_CAP_LOST: cold_res drops below cap (75 -> 66, cap 75)`) e `assumptions` (contexto MAP ou
  BOSS, inimigo). Mostre origem e idade de cada bloco.
- Gema que a versão do PoB2 não reconhece (renomeada ou tirada por uma atualização do PoB2; ver `ferramentas.md` ›
  "PoB2 0.25.0 → 0.26.0"): as respostas das ferramentas de build e de plano trazem em `warnings` uma string
  `UNRECOGNIZED_GEMS: ...`; `list_skills` marca a gema com `unrecognized: true` (o campo só existe nesse caso);
  `validate_build` traz a issue `UNRECOGNIZED_GEM`, `diagnose_build` o problema de mesmo código, e
  `export_build_planner` devolve `unrecognized_gems[]` (`{ group, gem_index, name, enabled, message }`) e o aviso
  `UNRECOGNIZED_GEMS_NOT_EXPORTED`. A tela pode mostrar a gema riscada ou com um aviso; hoje nada na interface usa
  esses campos.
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
  nada). As ferramentas de nota seguem a regra da seção 2.2: `add_note` não pede; `update_note` e `remove_note` só
  pedem quando a nota foi escrita pelo jogador.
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
| `start` | `conversationId, provider, model, newConversation`, e `notes: { player, build, build_id }` (quantas notas foram com a mensagem; seção 2.2) |
| `text_delta` | `text` (juntando todos dá `message.text`) |
| `tool_call` | `id, name, args` |
| `confirm_request` | `id, name, args, summary`: espera `agent.confirm(id, true/false)` (5 min, depois recusa). Para nota do jogador, `summary` é uma frase em pt-BR (seção 2.2) |
| `tool_result` | `id, name, ok, summary, info, durationMs`, mais `data` (o que a ferramenta devolveu, inteiro) quando `ok`, ou `code` quando falhou. `summary` é a frase em pt-BR, de reserva; `info` são os campos para a tela escrever a frase (seção 4.1) |
| `done` | `message, usage`: `message` é o objeto salvo na conversa (abaixo), `message.status` é `complete` ou `step_limit` |
| `error` | `code, message, details`: `message` em pt-BR, de reserva, sem chave nem token; `details` são os campos para a tela escrever a frase (seção 4.1) |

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

### 4.1 Código e campos: a tela escreve o texto (`info` e `details`)

O backend manda **código e campos**; a tela escreve a frase no idioma da interface (`resultSummary` e `errorText` em
`renderer/src/web/copilot/adapter.ts`, textos `cp.sum*`, `cp.src.*`, `cp.toolErr.*` e `cp.err.*`). O texto em pt-BR
(`tool_result.summary`, `error.message`) continua em todo evento, como reserva para quem não tem tela (CLI
`copilot:chat`, MCP, logs). Tipos em `ipc/copilot.ts`: `ToolResultInfo` e `ErrorDetails`.

`tool_result.info` (`resultInfo` em `agent/tool-gate.cjs`), quando `ok`:

| Campo | Significado |
|---|---|
| `kind` | `empty` (sem dados), `text` (a ferramenta escreveu o resumo dela; vem em `text`, como ela escreveu), `list` (`count` entradas) ou `fields` |
| `text_id`, `values` | Com `text`, quando a ferramenta também manda o resumo em campos (`summary_id` e `summary_values` no resultado): a tela escreve a frase `cp.sum.<text_id>` com `values` (até 6 textos curtos ou números) e usa `text` quando não conhece o id. Hoje: as notas (`note_saved`, `note_duplicate`, `note_updated`, `note_unchanged`, `note_removed`; `values`: `scope` `player` ou `build`, `build` com o nome, `text` com a nota cortada em 90 caracteres) |
| `keys` | Com `fields`: os primeiros 6 nomes de campo do resultado (sem `source`, `source_id`, datas, `warnings`, `assumptions`) |
| `source`, `source_id` | A fonte por extenso (até 200 caracteres, sem corte no meio) e, quando a fonte tem um id fixo, o id (`poe2db`; no craft, `lodestar_craft`, `lodestar_craft_materials` e `lodestar_craft_rules`): com ele a tela usa o nome dela para a fonte (`cp.src.<id>`) |
| `as_of` | Data do dado |
| `page_copy_at`, `read_by_app_at` | PoE2DB: data da cópia da página no Firecrawl e quando o app leu (seção 2.4) |
| `url` | Endereço `https` da página lida (wiki, PoE2DB), para "Abrir a fonte" |
| `credits_used` | O que a chamada custou ao jogador; ausente quando não custou |

Quando a chamada falhou, `info` só tem `detail`, e o `code` decide a frase: `DENIED_BY_USER` (o jogador recusou),
`UNKNOWN_TOOL` (`detail` é o nome pedido), `INVALID_ARGS` (`detail` é o que está errado), `TIMEOUT`, `CANCELLED`; para
qualquer outro código a tela mostra `código: detail`, e `detail` é a mensagem da ferramenta, em inglês, a mesma que o
modelo recebeu. `info` nunca traz o conteúdo do resultado: o texto de uma página não entra nele.

`error.details` (e `details` do `testProvider`), sempre um objeto nos eventos novos:

| Campo | Significado |
|---|---|
| `reason` | Um código mais fino: `EMPTY` ou `TOO_LONG` em `BAD_INPUT`; o `reasonCode` do provedor em `PROVIDER_NOT_READY` (`NO_API_KEY`, `CLI_NOT_FOUND`…); `NO_PROVIDER` em `COPILOT_DISABLED`; `MODEL_UNAVAILABLE` em `PROVIDER_ERROR` (o provedor não aceitou o modelo escolhido: a frase manda trocar o modelo nas configurações, e `detail` traz as palavras do provedor sem a instrução de terminal `--model`) |
| `detail` | As palavras do provedor ou da exceção (o que vinha depois dos dois-pontos na mensagem), já sem chave nem token |
| `provider`, `seconds`, `limit` | Os valores da frase (`UNKNOWN_PROVIDER`, `TIMEOUT`, `BAD_INPUT`/`TOO_LONG`) |

A tela procura a frase em `cp.err.<code>.<reason>`, depois `cp.err.<reason>`, depois `cp.err.<code>`, e põe
"Detalhe: <detail>" no fim quando há; código sem frase na tela mostra o `message` do backend.

**Conversa salva.** Cada chamada de ferramenta é gravada com `code` e `info`, e o erro do turno com `details`
(`<userData>/copilot/conversations/<id>.json`; `info` tem poucas centenas de caracteres). O canal `copilot:get`
(`history()` em `copilot-ipc.cjs`) devolve os dois em cada `tool_result` e devolve o erro do turno como evento
`error` (antes vinha como texto de um `done`, e o texto parcial se perdia): a conversa reaberta mostra o mesmo que o
turno ao vivo (endereço da fonte, crédito, código da recusa), sem o `data`. Conversas gravadas antes desses campos
abrem igual, sem eles: a tela cai no `summary` salvo e troca só as partes fixas dele (`savedSummary`), e mostra o
`message` salvo do erro.

**Fica em pt-BR no backend, de propósito ou por enquanto:** o resumo que a própria ferramenta escreve sem `text_id`
(`kind: text`: contagem do `list_notes`, linha de build no `import_build`), o `summary` do `confirm_request` e o
`reason`/`egress` de `providers()`.

`context` do `send`: `{ mode: 'chat' | 'overlay', language?, ...dados }`. `mode: 'overlay'` pede resposta de até 4
linhas. O resto (tela de origem, item em foco) vai ao modelo como dado num bloco `<app_context>`. Antes dele o
agente põe o bloco `<player_notes>` (seção 2.2); a tela não o monta nem o recebe de volta.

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
| `test()` → `{ ok }`. | `testProvider(id)` → `{ ok, provider, model, latencyMs, text }` ou `{ ok: false, code, error, details }`; o canal `copilot:test` repassa `{ ok, error, code, details }`. |
| `done.message: string`. | `done.message` é objeto; o texto está em `message.text`. |
| `get(id)` → `Turn[]`. | `getConversation(id)` → `{ id, title, ..., messages: [{ role: 'user', text, context? } \| { role: 'assistant', parts, text, status, provider, model, usage, error? }] }`. |
| `tool_result` sem dados. | `tool_result.data` traz o resultado inteiro (para cartões e tabelas no chat) e `tool_result.info` os campos do resumo (seção 4.1). |
| Evento `start` não previsto. | Primeiro evento de todo turno. |
| `send` exige `enabled` no IPC. | O host já recusa com `COPILOT_DISABLED`; a checagem no IPC pode ficar, mas a mensagem certa vem do host. |

O overlay continua com a regra atual: só `simulate_item` com o último item lido pela tecla e confirmação sempre
recusada no overlay (o código da UI já faz isso).

### Pasta do PoB2 também no Upgrader (D23)

O Upgrader lê só `config.pob.pobPath`, do app. Para quem configura o PoB2 pela tela do Copiloto não ficar com o
Upgrader sem pasta, o `copilot:save` grava a mesma pasta na configuração do app quando as três coisas valem:

- o app não tem pasta (`config.pob.pobPath` vazio);
- a pasta salva passa no `validatePobPath` (`main/src/pob/pob-discovery.cjs`), conferido no processo principal;
- o `registerCopilot` recebeu `setAppConfig` (o `main.cjs` passa a função que grava o `config.json` e manda
  `config:changed` a todas as janelas).

```js
registerCopilot({ ipcMain, safeStorage, shared, host, dataDir, setAppConfig: (next) => { /* grava e avisa as janelas */ } });
```

A resposta do `save()` traz `pobShared: true` só quando a configuração do app foi gravada (`Status.pobShared` em
`ipc/copilot.ts`); nas outras respostas o campo não existe. A tela mostra então a frase `cp.pobShared`, no idioma da
interface, numa linha própria (`#cp-pob-shared`), até a próxima ação. Uma pasta que o app já tem nunca é trocada.
Com o backend simulado nada é gravado no app.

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
- **`createCopilot`** recebe também `fetchImpl`, `league`, `cx`, `knowledge`, `wiki`, `market`, `groups`, `engineOptions` e
  devolve `{ engine, toolbox, services, store, dataDir, shutdown }`. Conhecimento e mercado vêm registrados por padrão.
- **Toolbox:** `call` devolve também `duration_ms`; `list({ group })` filtra por grupo; `groups()` diz o que carregou.
- **Ferramentas:** 54 (45, mais o grupo `notes`, seção 2.2, mais `search_wiki` e `get_wiki_page`, D17, mais o grupo `craft`, D19). Existem além do previsto `get_engine_status`, `get_simulation_config`, `simulate_gem_swap`,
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

Rodado em 2026-12-14 com o Node 24.21.0 sozinho no PATH e o PoB2 0.25.0 em `LODESTAR_POB_PATH` (registro daquela
rodada; a conferência com o PoB2 0.26.0 está em `ferramentas.md` › "PoB2 0.25.0 → 0.26.0"):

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
