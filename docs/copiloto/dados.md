# Copiloto: camada de dados (conhecimento do jogo e mercado)

Estado em 2026-12-14. Código em `main/src/copilot/knowledge/`, `main/src/copilot/market/` e nas ferramentas
`main/src/copilot/tools/knowledge-tools.cjs` e `market-tools.cjs`. Tudo em Node puro (sem `require('electron')`); a rede e as
pastas são injetadas.

Convenção: **observado** = visto rodando ou lido no arquivo/resposta; **inferido** = conclusão minha; **desconhecido** = não
verificado.

## Resumo

| Camada | Serviço | Fonte principal | Cache |
| --- | --- | --- | --- |
| Conhecimento | `createKnowledge({ pobPath, contentDir, dataDir, log })` | Pasta do PoB2 do jogador (`Data/`, `TreeData/`) | `<dataDir>/copilot/knowledge/index.json` |
| Mercado | `createMarket({ dataDir, fetchImpl, log, league })` | poe.ninja (API de economia); bolsa oficial da GGG quando a PR #4 entrar | `<dataDir>/copilot/market/` |

`dataDir` é a pasta de dados do app (`app.getPath('userData')`; nos scripts, `--data-dir` ou `LODESTAR_COPILOT_DATA`). Os dois
serviços gravam dentro de `<dataDir>/copilot/`, com escrita atômica (arquivo temporário e `rename`,
`main/src/copilot/knowledge/json-store.cjs`).

## Fontes

### 1. Path of Building 2 do jogador (fonte preferida do conhecimento)

- **O que é lido** (observado no PoB2 0.26.0 portátil; entre parênteses, o que o 0.25.0 trazia):
  - `Data/Gems.lua`: 1243 gemas, 586 de habilidade e 657 de suporte (970: 402 e 568), com tags, divisão de atributos,
    tier e nível máximo. No 0.26.0, 473 entradas do arquivo vêm com `Tier = 0` (286 no 0.25.0): para essas gemas, muitas
    delas as novas da 1.0, o tier que o Copiloto mostra é 0 e não diz nada.
  - `Data/Skills/{act,sup}_{str,dex,int}.lua`, `other.lua`, `minion.lua`: cerca de 1576 efeitos (1176), com descrição,
    `skillTypes`, `requireSkillTypes`/`excludeSkillTypes` dos suportes, custo e requisito por nível e tempo de conjuração.
  - `Data/Bases/*.lua`: 1910 bases, 1890 depois de tirar as marcadas `not_for_sale` (1832 e 1813).
  - `Data/Uniques/*.lua`: 435 únicos nas duas versões (só a variante mais nova de cada linha `{variant:N}`).
  - `Data/ModItem.lua`, `ModCorrupted.lua`, `ModJewel.lua`, `ModFlask.lua`, `ModCharm.lua`: 3326 modificadores (3183), com
    texto com faixas, nome do afixo, prefixo/sufixo, nível mínimo, grupo e as tags de item em que rolam, de
    `weightKey`/`weightVal`.
  - `Data/ModRunes.lua`: 318 runas, núcleos de alma e afins (305), com o efeito por slot.
  - `Data/CurrencyNames.lua`: 459 nomes de moedas e itens de troca (440).
  - `TreeData/<mais nova>/tree.lua`: 4987 nós com nome e stats; receita de unção da árvore mais nova que a tiver (a 1_0 veio
    sem receitas; usa `anointRecipes` de `main/src/pob/pob2-data.cjs`).
  - `manifest.xml` e `changelog.txt`: versão do PoB2 (0.26.0) e data (2026-12-14). A versão do jogo é o nome da pasta de
    árvore mais nova (`1_0` = 1.0, nas duas versões).
  - Arquivos que o 0.26.0 acrescentou em `Data/`: `Bases/coin.lua` e `Uniques/coin.lua` entram no índice, porque
    `readBases` e a leitura dos únicos percorrem a pasta inteira (`pob-data-reader.cjs`); `ModAssassinCoin.lua`,
    `RenamedBases_1_0.lua` e `CharacterSkillDisplayMods.lua` não são lidos (não estão na lista acima).
- **Como**: os `.lua` são lidos como dados pelo parser só de literais do app (`main/src/pob/lua-table.cjs`); nenhum Lua é
  executado. Nos arquivos de skills, blocos com chamadas de função (`statMap`, `baseMods`) e valores `function ... end`
  são cortados antes (`pob-data-reader.cjs`). Índice completo em ~0,6 a 0,8 s; recarga do cache em ~75 ms (observado).
- **Licença/termos**: o PoB2 é MIT (`LICENSE.md` da instalação; crédito já em `NOTICE.md`). Os arquivos `Data/` dizem
  "Item data (c) Grinding Gear Games": são dados do jogo extraídos pelo PoB2. **Nada disso é distribuído pelo app**: é lido
  da instalação do jogador, como já faz `pob2-data.cjs`. O índice em cache fica só na máquina do jogador.
- **Regra de suporte**: reimplementação de `calcLib.canGrantedEffectSupportActiveSkill` e `doesTypeExpressionMatch`
  (`Modules/CalcTools.lua` do PoB2, MIT): expressão pós-fixa com `AND`, `OR`, `NOT`. Fórmula de requisito de atributo:
  `calcLib.getGemStatRequirement`.
- **Por que essa fonte**: os dados ficam coerentes com o motor de cálculo (o mesmo PoB2) e com a versão que o jogador usa.

### 2. Dados já embutidos no app

- `renderer/public/data/gem-names-pt.json` e `names-pt.json`: nomes em português de gemas, bases, únicos e itens (moedas,
  runas, essências). O próprio arquivo diz a origem: poe2db.tw (`/pt/`), "que por sua vez vêm dos dados do jogo".
  **Termos do poe2db: desconhecidos** (`docs/pesquisa/apis-oficiais-poe2.md` não achou termos publicados). O copiloto não
  baixa nada do poe2db: reaproveita o arquivo que o app já distribui desde o Guia do Exilado.
- `content/guides/<id>/{pt,en}.json`: guias do app (mecânicas, defesas, craft, farm), indexados por capítulo como `guide`.
  São conteúdo do próprio projeto (MIT, herdado do Guia). **No app empacotado `content/` não entra no pacote**
  (`package.json` → `build.files`); ver Pendências.
- Procura dos nomes: `renderer/public/data` (dev) e `dist/lodestar/browser/data` (empacotado), relativo ao código.

### 3. poe.ninja (mercado)

- **Endpoints usados** (só os de economia que o poe.ninja declara públicos em https://poe.ninja/docs/api, lido em 2026-12-05
  segundo `docs/pesquisa/apis-oficiais-poe2.md`):
  - `GET https://poe.ninja/poe2/api/data/index-state`: ligas (`economyLeagues`, com `indexed` e `hardcore`). O app já usa.
  - `GET /poe2/api/economy/exchange/current/overview?league=&type=`: moedas e itens de troca (`Currency`, `Fragments`,
    `Abyss`, `UncutGems`, `LineageSupportGems`, `Essences`, `SoulCores`, `Idols`, `Runes`, `Ritual`, `Expedition`,
    `Delirium`, `Breach`, `Verisium`). O app já usa (`main/src/trade/trade.cjs`, `fetchPrices`).
  - `GET /poe2/api/economy/stash/current/item/overview?league=&type=`: únicos e tablets (`UniqueWeapons`, `UniqueArmours`,
    `UniqueAccessories`, `UniqueFlasks`, `UniqueCharms`, `UniqueJewels`, `UniqueSanctumRelics`, `UniqueTablets`,
    `PrecursorTablets`). Novo no app.
- **Não usados pelo mercado**: páginas de personagem, builds, perfis e PoB do poe.ninja ("internal ... not available
  for third-party use", NINJA).
- **Exceção, fora do mercado (2026-12-14)**: `import_build` dentro do app aceita link de personagem e de PoB do
  poe.ninja pelo leitor herdado da aba Minha build (`main/src/follow/import-ninja.cjs`, janela de página do app), que
  pede o modelo do personagem ao próprio site. É um desses endpoints internos. **Risco conhecido**: o site pode barrar
  ou mudar isso sem aviso. O pedido só sai quando o jogador cola o link, um por vez, e o mesmo link espera 30 s
  (`ferramentas.md`, "Importador do app"; `docs/decisoes.md` D14).
- **Unidade**: `core.primary = "divine"`; `primaryValue` em Divine Orb; `core.rates.exalted` dá o Exalted equivalente
  (observado em 2026-12-14: 1 div = 117,2 ex; Kaom's Heart 0,4613 div com 61 anúncios).
- **Termos e regras** (NINJA, citado em `docs/pesquisa/apis-oficiais-poe2.md` §8): User-Agent descritivo com contato; cache
  HTTP de ~5 min; dados do PoE2 atualizados "roughly hourly"; clientes abusivos são bloqueados; "Desktop apps ... should
  proxy these requests through their own backend". **Risco conhecido** (inferido): o app chama o poe.ninja direto da
  máquina do jogador, como o Guia já fazia na aba Economia; um backend próprio não existe hoje.
- **O que o serviço faz para respeitar isso**: só pede quando uma ferramenta é chamada (nada por timer); cache de 20 min por
  categoria e no máximo um pedido novo a cada 5 min por categoria mesmo com `refresh`; no máximo 4 downloads por chamada
  de ferramenta; um pedido por vez, com 750 ms entre pedidos ao mesmo host; `Retry-After` e `X-Rate-Limit-*` bloqueiam o host
  pelo tempo pedido; 429 sem `Retry-After` bloqueia 60 s; timeout de 15 s; lista fechada de hosts (`poe.ninja`), só https.
  User-Agent do app (`APP_USER_AGENT` de `main/src/app/user-agent.cjs`: `Lodestar/<versão> (+https://github.com/...)`).

### 4. Bolsa oficial da GGG (Currency Exchange), provedor plugável

- Código na branch `feat/currency-exchange` (PR #4, ainda não integrada): `main/src/economy/currency-exchange.cjs`
  (`CurrencyExchange.get(league)` devolve `CxLeague`, `ipc/types.ts` daquela branch). Fonte:
  `https://web.poecdn.com/api/currency-exchange/poe2/<hora>`, documentada pela GGG (D-REF em
  `docs/pesquisa/apis-oficiais-poe2.md`), por hora, sem a hora corrente.
- `main/src/copilot/market/providers/currency-exchange.cjs` adapta `CxLeague` para cotações (preço médio ponderado da
  hora em Divine, volume, faixa, série de 24 h). Ele não baixa nada: usa a instância do app. Para ligar:
  `market.addProvider(createCxProvider({ cx }))` (ou `providers: [...]` no `createMarket`). Testado com um `cx` falso.
- Quando presente, a cotação do poe.ninja continua a principal e a da bolsa vem em `other_sources`; o histórico ganha a
  série por hora.

### 5. Site de trade da GGG: não usado

As ferramentas do copiloto **não** chamam `/api/trade2` (busca nem dados). Para um raro, a resposta é `confidence: 'none'`
sem valor, com o motivo e a indicação do price check e do Upgrader do app, que pesquisam o trade com o login do jogador.

## Ferramentas

Todas devolvem JSON enxuto, paginado onde há lista (`limit` até 50, `offset`), e citam a fonte. Textos do jogo e dos guias
voltam como dados (a descrição de cada ferramenta avisa o modelo); o serviço nunca interpreta o que está neles.

| Ferramenta | O que devolve |
| --- | --- |
| `search_game_knowledge` | Busca geral (en e pt-BR) em gemas, suportes, passivas, bases, únicos, mods, runas/núcleos, moedas e guias; `source`, `pob_version`, `game_version` |
| `get_skill_gem` | Tipo, tags, tier, descrição, requisito de nível e de atributo e custo num nível (padrão: 1 e máximo), suportes compatíveis (mais relacionados primeiro) |
| `list_support_gems` | Suportes por skill (compatíveis), tag e termos |
| `get_passive_node` / `search_passives` | Nó por id ou nome (tipo, ascendência, stats, receita de unção); busca por termos, tipo e ascendência |
| `get_item_base` | Tipo, implícito, requisitos, stats de armadura/arma/frasco |
| `get_unique_item` | Base, nível, implícitos e explícitos com faixas (variante mais nova) |
| `search_mods` | Texto com faixas, afixo, prefixo/sufixo, nível mínimo e onde rola, filtros por tag de item, tipo e arquivo |
| `get_game_version_info` | Versões do PoB2 e do jogo, data do PoB2 e dos arquivos, quando o índice foi montado, contagens, fontes |
| `list_leagues` | Ligas, a liga atual de trade sugerida, categorias por provedor |
| `get_market_prices` | Por item (nome en/pt, apelidos `div`, `ex`, `c`) ou por categoria: `price` (Divine), `unit`, `price_exalted`, `volume` ou `listings`, `change_7d_pct`, `source`, `as_of`, `fetched_at`, `age_minutes`, `confidence` |
| `convert_currency` | Conversão via Divine com taxa, fonte, `as_of` e confiança |
| `get_price_history` | Tendência (up/down/flat): sparkline de 7 dias do poe.ninja convertida em preços (pontos diários aproximados) e, com a bolsa, série por hora |
| `estimate_budget_options` | Dado orçamento e candidatos: o que cabe (do mais barato), o que passa, os sem preço (raros), parcela do orçamento, um conjunto guloso que cabe junto e ganho/custo quando o ganho vem do motor |

Erros usam `CopilotError(code, message, details)`: `UNAVAILABLE` (serviço ou PoB2 ausente), `NOT_FOUND`, `INVALID_ARGS`,
`NETWORK`, `RATE_LIMITED` (com `retry_after_s`), `UPSTREAM_ERROR`, `FORBIDDEN_HOST`. A classe é a única do copiloto,
`main/src/copilot/errors.cjs`.

### Idade e confiança das cotações

- `as_of`: quando a fonte produziu o dado. poe.ninja: cabeçalho `Date` menos `Age` (a cópia do CDN pode ter minutos);
  bolsa: fim da hora agregada. `fetched_at`: quando o app baixou. `age_minutes`: idade de `as_of`.
- Confiança (inferido, regra minha): troca com volume ≥ 50 div = `high`, ≥ 5 = `medium`, abaixo = `low`; único com ≥ 20
  anúncios = `high`, ≥ 5 = `medium`, abaixo (ou acima de 50 div com menos de 10) = `low`. Cache velho servido por falha de
  rede, ou dado com mais de 48 h, cai um nível e vem com `stale: true` e aviso.
- `none`: raro, mágico, normal, base sem nome de único (`hintItem` consulta o conhecimento: uma base como "Sapphire Ring" é
  tratada como raro) ou item que as fontes não cobrem.

## Testes

- `npm run test:copilot-knowledge` (`scripts/test-copilot-knowledge.mjs`): parte sempre executada com uma pasta PoB2
  sintética (parsers, regra de suporte, fórmula de atributo, cache e invalidação quando um arquivo do PoB2 muda, sem PoB2,
  ferramentas); parte real com `LODESTAR_POB_PATH` (pula com aviso se faltar): buscas conhecidas ("Ice Nova", "nova
  glacial", "Chaos Inoculation", "orbe divino", "kaoms heart").
- `npm run test:copilot-market` (`scripts/test-copilot-market.mjs`): `fetch` falso com respostas gravadas do poe.ninja
  (`scripts/fixtures/copilot-market/`, cortadas de respostas reais de 2026-12-14): cache em memória e disco, idade, TTL,
  refresh mínimo, erro de rede com e sem cache, 429 com `Retry-After`, `X-Rate-Limit` restrito, hosts fechados, conversão,
  únicos (linha corrompida), raros, limite de downloads por chamada, histórico, orçamento, provedor da bolsa.
- `npm run test:copilot-market-live` (`scripts/test-copilot-market-live.mjs`): opcional, rede real, 3 pedidos ao poe.ninja.
- `node scripts/copilot-data-demo.mjs` (com `LODESTAR_POB_PATH`): 5 buscas de conhecimento e 3 cotações reais pelas
  ferramentas.

## Cobertura e o que falta

Coberto: gemas (atributos, custo, requisitos, suportes compatíveis), passivas (nós, tipos, ascendências, unções), bases,
únicos, mods de item/jewel/frasco/talismã/corrompidos, runas e núcleos, nomes de moedas, guias do app; preços de moedas,
itens de troca e únicos; conversão; tendência; orçamento.

Falta ou é limitado:
- **Preço de raro**: fora de propósito (sem agregado confiável); aponta para o price check/Upgrader.
- **Mecânicas do jogo** além dos guias do app e das descrições do PoB2: não há texto de mecânica (ex.: fórmula de armadura)
  numa fonte com licença clara. Não acrescentei fonte externa.
- **Traduções**: só nomes (gemas, bases, únicos, itens). Stats, mods e passivas só em inglês.
- **Mods de único (`ModItemExclusive.lua`), essências, presságios, `ModScalability`**: não indexados.
- **Nós da árvore**: sem posição/conexões (a árvore em si é da tela de árvore do app).
- **Bolsa oficial**: integrada; entra como segunda fonte (`other_sources`) quando o app passa a instância de `economy/cx-ipc.cjs` (ou `createCurrencyExchange()` fora do Electron).
- **Histórico do poe.ninja**: só a sparkline de 7 dias do overview (pontos diários derivados da variação %); o endpoint de
  detalhes não foi usado (não verifiquei se está na superfície pública).
- **Versão do jogo**: inferida do nome da árvore mais nova do PoB2; o PoB2 pode atrasar dias em relação a um patch.

## Integração (feita em 2026-12-14, branch `feat/copilot-mvp`)

- Scripts `test:copilot-knowledge`, `test:copilot-market` e `test:copilot-market-live` no `package.json`.
- `createCopilot` registra conhecimento e mercado por padrão: o conhecimento lê a pasta do PoB2 que o motor resolve, e
  o mercado recebe `fetchImpl`, `league` e a bolsa oficial (`cx`, instância ou getter) como provedor extra. No app, o
  `createCopilotHost` (`main/src/copilot/app-host.cjs`) passa `net.fetch`, a liga das configurações (`price.league`) e o
  `currencyExchange` de `economy/cx-ipc.cjs` (ver `integracao-ui.md`).
- Registrado em `docs/decisoes.md` (D11) e `docs/README.md`.
- `content/guides/**/*.json` entrou em `build.files` do `package.json`, para os guias entrarem no conhecimento do app
  empacotado (não testado com `npm run dist`).
