# Copiloto: núcleo e ferramentas de build

Estado em 2026-12-14 (branch `gucarvalho19/copilot-core`). O núcleo transforma o PoB2 headless herdado do Guia
(`main/src/pob/`) em ferramentas que um agente de IA chama. Os números de dano e defesa vêm sempre do motor do PoB2, nunca
do modelo. Medições e paridade estão em [`poc-relatorio.md`](poc-relatorio.md).

## Peças

| Arquivo | O que faz |
|---|---|
| `main/src/copilot/index.cjs` | `createCopilot({ dataDir, pobPath, log, extraServices, groups, engineOptions, knowledge, market, fetchImpl, league, cx })` devolve `{ engine, toolbox, services, store, dataDir, shutdown }`. Registra os serviços `engine`, `store`, `knowledge` e `market` (os dois últimos desligáveis com `false`); `cx` é a bolsa oficial (instância ou getter), que entra no mercado como segunda fonte. Node puro (sem `require('electron')`); `defaultDataDir()` para CLI e MCP. O app não chama isto direto: usa `app-host.cjs` ([`integracao-ui.md`](integracao-ui.md)). |
| `main/src/copilot/errors.cjs` | `CopilotError(code, message, details)` e os códigos (`INVALID_ARGS`, `UNKNOWN_TOOL`, `UNAVAILABLE`, `NOT_FOUND`, `TIMEOUT`, `CANCELLED`, `POB_NOT_CONFIGURED`, `ENGINE_ERROR`, `NO_BUILD_LOADED`, `IMPORT_FAILED`, `ITEM_PARSE_FAILED`, `CONFLICT`, `INTERNAL`; mais os da voz e dos provedores: `DISABLED`, `INVALID_INPUT`, `AUTH`, `RATE_LIMITED`, `ABORTED`, `PROVIDER_ERROR`). É o único `CopilotError`: conhecimento, mercado, agente e voz usam este. |
| `main/src/copilot/tools/registry.cjs` | `createToolbox({ groups, services, log })`: `list()`, `call(name, args, { timeoutMs, signal })`. Valida o JSON Schema de entrada, aplica timeout, nunca lança (devolve `{ ok, data, duration_ms }` ou `{ ok: false, code, error, details, duration_ms }`) e registra a duração. Grupos opcionais `knowledge`, `market`, `plan` são carregados de `tools/<nome>-tools.cjs` se existirem. |
| `main/src/copilot/tools/build-tools.cjs` | As 22 ferramentas de build (tabela abaixo). |
| `main/src/copilot/engine/engine.cjs` | `createEngine(...)`: builds e revisões no data dir, build ativa, fila (uma chamada por vez), caminho do PoB2, contextos de simulação, cache de snapshots. |
| `main/src/copilot/engine/host-handlers.cjs` | Métodos `copilot_*` que rodam dentro do processo do PoB (sessão com overrides de configuração, lista de métodos do `bridge.lua` permitidos, chamadas a `copilot_bridge.lua`). |
| `main/src/pob/lua/copilot_bridge.lua` | Operações Lua novas: aplicar configuração, resumo da árvore, achar nós, simular passivas, normalizar item, trocar gema, stats do próprio PoB (paridade), memória Lua. O `bridge.lua` herdado não foi tocado. |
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
  pob-worker/                 pasta de trabalho do processo do PoB2
```

Nada sai da máquina: não há telemetria. A única rede é baixar uma build quando o usuário passa um link (pobb.in,
poe.ninja/pob, poe2db, pastebin, rentry), uma vez, pelo `import-net.cjs` herdado (User-Agent do Lodestar).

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
| `import_build` | `input` (código, XML ou link), `name?`, `activate?` | salva como r1, valida no PoB2, ativa; resumo com DPS, vida, ES, EHP |
| `list_builds` | — | builds salvas, qual está ativa |
| `load_build` | `build`, `revision?` | torna ativa e carrega no PoB2 |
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
| `get_engine_status` | — | caminho e versão do PoB2 (ou o motivo de não estar configurado), build ativa, configuração, processo |

### Opcionais

- Feitas: `simulate_passives`, `simulate_gem_swap`, `equip_item`.
- Não feita: `optimize_supports`. Precisa de um catálogo de gemas de suporte com as tags de cada skill para saber quais
  candidatas cabem num grupo (isso é da frente de conhecimento) e de N chamadas a `simulate_gem_swap` (~0,4 s cada no
  PoB2 0.25.0, ou seja ~12 s para 30 candidatas). Dá para montar por cima de `simulate_gem_swap` quando o catálogo existir.

### Limites conhecidos

- Itens só em inglês (o parser do PoB2 só lê o cliente em inglês); texto em outra língua devolve `ITEM_PARSE_FAILED` com
  `reason: UNSUPPORTED_GAME_LANGUAGE`.
- `equip_item` não grava joias em sockets da árvore. `simulate_passives` não escolhe atributo de nós de atributo nem
  pontos de weapon set; usa a árvore ativa.
- As ferramentas usam o item set, tree set e loadout ativos da build; trocar de set não está exposto.
- Links de poe.ninja (personagem), maxroll e mobalytics precisam do importador do app (`engineOptions.importer`); na CLI e
  no MCP devolvem `UNAVAILABLE` (cole o código do PoB).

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

O engine sobe um processo do PoB2 só para ele (~1 GB de memória em uso contínuo, ver relatório). `engineOptions.worker`
aceita outro objeto com a interface do `PobWorker` (os métodos `copilot_*` já estão no host herdado), o que permitiria um
processo só. Não testado e com um porém conhecido: a sessão do copiloto carrega a build sem item set/tree set/loadout e
zera o preset que o upgrader escolheu no host (`state.itemSet`, `state.treeSet`, `state.loadout`). Compartilhar exige
guardar e restaurar esse estado, e as chamadas passariam a dividir a mesma fila.
