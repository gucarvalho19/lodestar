# Copiloto: camada de dados (conhecimento do jogo, wiki e mercado)

Estado em 2026-12-14 (wiki e linhas de stat: `docs/decisoes.md` D17). Código em `main/src/copilot/knowledge/`, `main/src/copilot/market/` e nas ferramentas
`main/src/copilot/tools/knowledge-tools.cjs` e `market-tools.cjs`. Tudo em Node puro (sem `require('electron')`); a rede e as
pastas são injetadas.

Convenção: **observado** = visto rodando ou lido no arquivo/resposta; **inferido** = conclusão minha; **desconhecido** = não
verificado.

## Resumo

| Camada | Serviço | Fonte principal | Cache |
| --- | --- | --- | --- |
| Conhecimento | `createKnowledge({ pobPath, contentDir, dataDir, log })` | Pasta do PoB2 do jogador (`Data/`, `TreeData/`) | `<dataDir>/copilot/knowledge/index.json` |
| Wiki | `createWiki({ dataDir, fetchImpl, log, enabled })` (`knowledge/wiki.cjs`) | poe2wiki.net (API MediaWiki), só quando o modelo chama | `<dataDir>/copilot/wiki/cache/` |
| Mercado | `createMarket({ dataDir, fetchImpl, log, league })` | poe.ninja (API de economia); bolsa oficial da GGG quando a PR #4 entrar | `<dataDir>/copilot/market/` |

`dataDir` é a pasta de dados do app (`app.getPath('userData')`; nos scripts, `--data-dir` ou `LODESTAR_COPILOT_DATA`). Os três
serviços gravam dentro de `<dataDir>/copilot/`, com escrita atômica (arquivo temporário e `rename`,
`main/src/copilot/knowledge/json-store.cjs`).

## Fontes

### 1. Path of Building 2 do jogador (fonte preferida do conhecimento)

- **O que é lido** (observado no PoB2 0.26.0 portátil; entre parênteses, o que o 0.25.0 trazia):
  - `Data/Gems.lua`: 1243 gemas, 586 de habilidade e 657 de suporte (970: 402 e 568), com tags, divisão de atributos,
    tier e nível máximo. No 0.26.0, 473 entradas do arquivo vêm com `Tier = 0` (286 no 0.25.0): para essas gemas, muitas
    delas as novas da 1.0, o tier que o Copiloto mostra é 0 e não diz nada.
  - `Data/Skills/{act,sup}_{str,dex,int}.lua`, `other.lua`, `minion.lua`: cerca de 1576 efeitos (1176), com descrição,
    `skillTypes`, `requireSkillTypes`/`excludeSkillTypes` dos suportes, custo e requisito por nível, tempo de conjuração e
    os `statSets` de cada efeito (ids de stat, constantes e valores por nível).
  - `Data/StatDescriptions/*.lua` e `Data/StatDescriptions/Specific_Skill_Stat_Descriptions/*.lua`: as tabelas que
    transformam um id de stat e um valor na linha que o jogo mostra (ver "Linhas de stat" abaixo).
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
- **Linhas de stat** (`knowledge/stat-text.cjs`, D17): reimplementação, em JavaScript, da regra de
  `Modules/StatDescriber.lua` do PoB2 (MIT): escolhe a variante cujo limite casa com o valor, aplica os
  conversores (`divide_by_*`, `milliseconds_to_seconds*`, `per_minute_to_per_second*`, `negate` e afins), segue a
  cadeia `parent` dos arquivos e ignora o que não conhece (conversor desconhecido = sem linha, nunca um número
  inventado). Cada gema ganha, por conjunto de stats (`stat_sets`), as linhas fixas e as que mudam com o nível (no
  nível 1 e no máximo natural), e as linhas de qualidade a 20%. Essas linhas entram na busca. É por elas que o
  Copiloto acha, por exemplo, o conjunto "Cold-Infused" de Ice Nova e a linha de coleta de Remnant à distância de
  Frost Bomb (observado no PoB2 0.26.0, `test:copilot-knowledge`). O índice passou de 7,3 MB para 7,9 MB e leva
  de 1,1 a 1,8 s para montar nesta máquina (observado); com a máquina carregada, de 1,7 a 5,4 s (observado em
  2026-12-14), e 23 s dentro do app empacotado num teste do mesmo dia (causa não reproduzida fora do app).
- **Quando o índice é montado**: numa thread de trabalho (`knowledge/index-worker.cjs`, `warm()`), que grava o cache
  em disco; o processo principal só lê o cache. No app isso acontece quando a tela do Copiloto pede o estado com o
  copiloto ligado e a pasta do PoB2 válida (`host.warmup()`), antes da primeira pergunta; se ninguém pediu, a
  primeira ferramenta de conhecimento espera a mesma thread. Medido em 2026-12-14 (PoB2 0.26.0, 12.788 entradas):
  montar na thread principal travava o processo por 2,1 a 2,4 s; com a thread de trabalho o maior travamento é de
  0,15 a 0,18 s (a leitura do cache), e a primeira busca depois disso leva de 35 a 55 ms. Só lê a pasta do PoB2 do
  jogador e arquivos do app: nada de rede.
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

### 5. Path of Exile 2 Wiki (poe2wiki.net): mecânicas, só quando o modelo consulta

Entrou em 2026-12-14 (D17) para perguntas de mecânica que os dados do PoB2 não respondem (regra geral de um efeito,
o que um patch mudou).

- **O que é pedido** (observado, `knowledge/wiki.cjs`): só `https://www.poe2wiki.net/api.php`, a API MediaWiki do site.
  Busca: `action=query&list=search`. Página: `action=query&prop=revisions|info` (id e data da última revisão, URL
  canônica, redirecionamento) e `action=parse&oldid=<revisão>&prop=text` (HTML renderizado daquela revisão). Todo
  pedido leva `maxlag=5`.
- **O que sai da máquina**: o termo de busca ou o título da página, com o User-Agent do app (`APP_USER_AGENT`). Nada
  da build, da conversa ou do jogador vai para a wiki. O termo é o que o modelo escreveu; o prompt manda usar o termo
  do jogo em inglês.
- **Quando**: só quando o modelo chama `search_wiki` ou `get_wiki_page`, ou seja, depois de uma pergunta do jogador.
  Nada em segundo plano, nada por timer, nenhuma varredura.
- **Texto**: o HTML vira texto puro num conversor próprio (`htmlToSections`): tira navegação, índice, caixas de
  tooltip repetidas, referências, scripts e estilos; mantém títulos de seção, listas e tabelas (uma linha por linha
  de tabela). A resposta traz `title`, `url`, `last_revised` (data da última edição da página), `last_revised_days_ago`,
  `revision_id`, `sections`, `text` (3.000 caracteres por padrão, até 8.000, com `offset` e `section` para o resto),
  `source`, `license`, `attribution`, `as_of` (igual a `last_revised`), `fetched_at` e `checked_at`. Quando a leitura
  começa do topo e o texto foi cortado, o começo da seção "Version history" vem à parte em `latest_patch_changes`,
  antes do texto: é ali que a wiki registra o que cada patch mudou, e o corpo da página às vezes fica com a redação
  antiga.
- **Cache**: `<dataDir>/copilot/wiki/cache/` (memória e disco, no máximo 200 arquivos). Busca e conferência de revisão
  valem 6 h; o texto de uma página é guardado por id de revisão, então uma página que não mudou não é baixada de novo
  (um pedido leve confere a revisão). `refresh` não repete o mesmo pedido em menos de 5 min. Sem rede, uma cópia
  antiga volta com `stale: true` e aviso.
- **Limites**: um pedido por vez, 1 s entre pedidos, no máximo 24 pedidos a cada 10 min, timeout de 15 s;
  `Retry-After` é respeitado; `maxlag` e `ratelimited` da API viram `RATE_LIMITED`; uma recusa (403, 429, 5xx)
  bloqueia o host por 10 min em vez de insistir, com erro claro ("The wiki refused the request (HTTP 403)…"). Lista
  fechada de hosts (`www.poe2wiki.net`), só https. É o mesmo cliente HTTP do mercado (`market/http-client.cjs`).
- **Licença**: CC BY-NC-SA 3.0. Observado em 2026-12-14 no `rightsinfo` da API (`meta=siteinfo`): a URL é
  `https://creativecommons.org/licenses/by-nc-sa/3.0/` e o rótulo diz "Creative Commons
  Attribution-NonCommercial 3.0 Unported" (sem o "ShareAlike"); o app segue a URL, que é a mais restritiva. O app **não embute nem distribui** texto da wiki: ele é baixado a pedido do jogador, fica só no cache
  da máquina dele e cada resposta leva a página, a data e a licença para o modelo citar. O repositório não contém
  texto da wiki (os testes usam um `api.php` falso com texto inventado). O app não tem monetização (regra 2 do
  `CLAUDE.md`), o que combina com o "NC". **Inferido**: mostrar ao jogador um trecho com fonte e link, a pedido dele,
  cabe na licença; não é parecer jurídico.
- **Dado não confiável**: a wiki é editável por qualquer pessoa. O texto volta como dado (`note` em toda resposta e
  a descrição das ferramentas dizem isso ao modelo); o serviço não interpreta nada do que está nele.
- **Consentimento**: igual ao mercado. O Copiloto nasce desligado e nenhuma ferramenta roda antes de o jogador
  escolher um provedor; a wiki só é consultada dentro de uma conversa. Além disso há a chave `wiki` na configuração
  do host (padrão ligada); desligada, as duas ferramentas respondem `UNAVAILABLE` e nenhum pedido sai
  (`integracao-ui.md`). Falta o interruptor na tela (relatado ao coordenador).
- **Como a wiki se comportou** (observado em 2026-12-14, cerca de 30 pedidos no dia, espaçados): respondeu 200 ao
  User-Agent do app, atrás de Cloudflare e Varnish, sem bloqueio e sem cabeçalho de limite; o `robots.txt` permite
  `/` e barra `Special:` e `index.php`, sem `crawl-delay`. **Desconhecido**: o limite real por IP e se o site tem
  regra própria para clientes automáticos além do `robots.txt`.
- **Atraso em relação ao jogo** (observado em 2026-12-14, jogo em 1.0): varia por página. "Infusion" foi revisada em
  2026-12-09 e a "Version history" dela tem entrada 1.0.0; "Freeze" (2026-12-09) e "Armour Break" (2026-12-11)
  também, mas o corpo de "Armour Break" ainda trazia números que a própria entrada 1.0.0 da página contradiz; "Ice
  Nova" foi revisada em 2026-07-20 e o histórico dela para em 0.5.0; "Spirit" é de 2026-06-01. Por isso a resposta
  sempre leva a data da revisão e o prompt manda dizer a idade e apontar divergência com o PoB2.

### 6. Outras fontes avaliadas e não implementadas (2026-12-14)

- **Notas de patch oficiais da GGG** (fórum `https://www.pathofexile.com/forum/view-forum/2212`, "Early Access Patch
  Notes"). Observado: a página respondeu 200 ao User-Agent do app (um pedido), atrás de Cloudflare; o `robots.txt`
  do site barra `/api/` e `/forum/view-post/`, não `/forum/view-thread/` nem `/forum/view-forum/`. É a fonte mais
  autoritativa para "o que mudou", mas é HTML de fórum sem API documentada, uma nota de patch tem dezenas de
  milhares de caracteres e não há busca por termo. **Inferido**: vale como fonte seguinte (baixar só a nota do patch
  atual quando o jogador perguntar de mudança, com o mesmo cache e limites), mas pede decisão do usuário: não há
  termos publicados para leitura automática do fórum (`docs/pesquisa/apis-oficiais-poe2.md`). Hoje a wiki cobre parte
  disso pela "Version history" de cada página.
- **poe2db.tw**. Observado: a página `/us/Infusion` respondeu 200 (um pedido) e traz texto extraído do jogo, inclusive
  trechos das notas de patch; o `robots.txt` só barra `/*/marked` e `/*/markdown_history`. Não há API, a página mostra
  só "Copyright © PoE2DB" e os termos de uso continuam **desconhecidos** (`docs/pesquisa/apis-oficiais-poe2.md`). Os
  dados de gema que ele mostra são os mesmos que o PoB2 já entrega localmente. Não recomendo raspar sem termos claros.
- **Dados do próprio jogo** (arquivos do cliente): fora de questão pelas regras do projeto (nada de mexer em arquivos
  do jogo).

### 7. Site de trade da GGG: não usado

As ferramentas do copiloto **não** chamam `/api/trade2` (busca nem dados). Para um raro, a resposta é `confidence: 'none'`
sem valor, com o motivo e a indicação do price check e do Upgrader do app, que pesquisam o trade com o login do jogador.

## Ferramentas

Todas devolvem JSON enxuto, paginado onde há lista (`limit` até 50, `offset`), e citam a fonte. Textos do jogo e dos guias
voltam como dados (a descrição de cada ferramenta avisa o modelo); o serviço nunca interpreta o que está neles.

| Ferramenta | O que devolve |
| --- | --- |
| `search_game_knowledge` | Busca geral (en e pt-BR) em gemas, suportes, passivas, bases, únicos, mods, runas/núcleos, moedas e guias, também por termo de mecânica (procura nas linhas de stat das gemas); o trecho devolvido é a frase em volta do termo, e resultados idênticos são agrupados (`same_name_and_text`); `source`, `pob_version`, `game_version` |
| `get_skill_gem` | Tipo, tags, tier, descrição, requisito de nível e de atributo e custo num nível (padrão: 1 e máximo), `stat_sets` (linhas de stat por conjunto, fixas e por nível), `quality_at_20`, suportes compatíveis (mais relacionados primeiro) |
| `list_support_gems` | Suportes por skill (compatíveis), tag e termos |
| `get_passive_node` / `search_passives` | Nó por id ou nome (tipo, ascendência, stats, receita de unção); busca por termos, tipo e ascendência |
| `get_item_base` | Tipo, implícito, requisitos, stats de armadura/arma/frasco |
| `get_unique_item` | Base, nível, implícitos e explícitos com faixas (variante mais nova) |
| `search_mods` | Texto com faixas, afixo, prefixo/sufixo, nível mínimo e onde rola, filtros por tag de item, tipo e arquivo |
| `search_wiki` | Busca na poe2wiki.net: até 10 títulos com trecho, URL e data da última revisão; `source`, `license`, `as_of` |
| `get_wiki_page` | Texto limpo de uma página (ou de uma seção), com `url`, `last_revised`, `latest_patch_changes`, `sections`, `truncated`/`next_offset`, `source`, `license`, `attribution`, `as_of` |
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
  glacial", "Chaos Inoculation", "orbe divino", "kaoms heart") e as linhas de stat de "Cold Infusion"/Ice Nova.
  Os casos de linhas de stat, busca por mecânica e wiki (rede simulada: conversão de HTML, busca, página, cache e
  conferência de revisão, redirecionamento, falhas, limites, chave desligada, ferramentas) ficam em
  `scripts/test-copilot-knowledge-mechanics.mjs`, que o mesmo comando roda. 24 testes em 2026-12-14.
- `npm run test:copilot-wiki-live` (`scripts/test-copilot-wiki-live.mjs`): opcional, rede real, 3 pedidos à wiki
  (busca e página "Infusion"); pula com aviso sem rede.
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
- **Mecânicas do jogo**: além dos guias do app e do texto das gemas (descrição e linhas de stat do PoB2), a wiki é
  consultada na hora (fonte 5). Limites: a wiki pode estar atrás do patch (a resposta leva a data), não há fonte
  oficial ligada (fonte 6), e o que nenhuma fonte cobre o modelo só responde avisando que é conhecimento geral
  (regra do prompt, `agente.md`). Passivas, mods e únicos continuam sem linhas além do texto que o PoB2 já traz.
- **Traduções**: só nomes (gemas, bases, únicos, itens). Stats, mods e passivas só em inglês.
- **Mods de único (`ModItemExclusive.lua`), essências, presságios, `ModScalability`**: não indexados.
- **Nós da árvore**: sem posição/conexões (a árvore em si é da tela de árvore do app).
- **Bolsa oficial**: integrada; entra como segunda fonte (`other_sources`) quando o app passa a instância de `economy/cx-ipc.cjs` (ou `createCurrencyExchange()` fora do Electron).
- **Histórico do poe.ninja**: só a sparkline de 7 dias do overview (pontos diários derivados da variação %); o endpoint de
  detalhes não foi usado (não verifiquei se está na superfície pública).
- **Versão do jogo**: inferida do nome da árvore mais nova do PoB2; o PoB2 pode atrasar dias em relação a um patch.

## Integração (feita em 2026-12-14, branch `feat/copilot-mvp`; wiki em `gucarvalho19/mecanicas-fonte-atual`)

- Scripts `test:copilot-knowledge`, `test:copilot-market` e `test:copilot-market-live` no `package.json`.
- `createCopilot` registra conhecimento e mercado por padrão: o conhecimento lê a pasta do PoB2 que o motor resolve, e
  o mercado recebe `fetchImpl`, `league` e a bolsa oficial (`cx`, instância ou getter) como provedor extra. No app, o
  `createCopilotHost` (`main/src/copilot/app-host.cjs`) passa `net.fetch`, a liga das configurações (`price.league`) e o
  `currencyExchange` de `economy/cx-ipc.cjs` (ver `integracao-ui.md`).
- A wiki entra junto com o conhecimento: `createCopilot({ wiki })` (padrão ligada; `false` ou um getter desliga) cria
  `services.wiki` com o mesmo `fetchImpl`. No app, o host passa a chave `wiki` da configuração.
- Registrado em `docs/decisoes.md` (D11, D17) e `docs/README.md`.
- `content/guides/**/*.json` entrou em `build.files` do `package.json`, para os guias entrarem no conhecimento do app
  empacotado (não testado com `npm run dist`).
