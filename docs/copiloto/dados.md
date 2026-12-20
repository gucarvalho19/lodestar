# Copiloto: camada de dados (conhecimento do jogo, wiki, PoE2DB e mercado)

Estado em 2026-12-14 (wiki e linhas de stat: `docs/decisoes.md` D17; PoE2DB pelo Firecrawl: D18). Código em `main/src/copilot/knowledge/`, `main/src/copilot/market/` e nas ferramentas
`main/src/copilot/tools/knowledge-tools.cjs` e `market-tools.cjs`. Tudo em Node puro (sem `require('electron')`); a rede e as
pastas são injetadas.

Convenção: **observado** = visto rodando ou lido no arquivo/resposta; **inferido** = conclusão minha; **desconhecido** = não
verificado.

## Resumo

| Camada | Serviço | Fonte principal | Cache |
| --- | --- | --- | --- |
| Conhecimento | `createKnowledge({ pobPath, contentDir, dataDir, log })` | Pasta do PoB2 do jogador (`Data/`, `TreeData/`) | `<dataDir>/copilot/knowledge/index.json` |
| Wiki | `createWiki({ dataDir, fetchImpl, log, enabled })` (`knowledge/wiki.cjs`) | poe2wiki.net (API MediaWiki), só quando o modelo chama | `<dataDir>/copilot/wiki/cache/` |
| PoE2DB | `createPoe2db({ dataDir, fetchImpl, log, enabled, getKey, gameVersion })` (`knowledge/poe2db.cjs`) | poe2db.tw, lido pelo Firecrawl com a chave do jogador; desligado por padrão, só quando o modelo chama | `<dataDir>/copilot/poe2db/` |
| Mercado | `createMarket({ dataDir, fetchImpl, log, league })` | poe.ninja (API de economia); bolsa oficial da GGG quando a PR #4 entrar | `<dataDir>/copilot/market/` |
| Notas de patch | `createPatches({ dataDir, wiki, fetchImpl, log })` (`knowledge/patches.cjs`, D34) | poe2wiki.net (uma página por versão do jogo); anúncios pelo feed de notícias da Steam | `<dataDir>/copilot/patches/` |
| Fórum oficial | `createForum({ dataDir, firecrawl, log, enabled, getKey })` (`knowledge/forum.cjs`, D37) | notas de patch e hotfixes do fórum do PoE2 (pathofexile2.com), lidos pelo Firecrawl com a chave do jogador; chave `forum` ligada por padrão, só lê com a chave do Firecrawl salva | `<dataDir>/copilot/patches/forum/` |
| PoB2 publicado | `createPobRelease({ dataDir, fetchImpl, log })` (`knowledge/pob-release.cjs`, D34) | `manifest.xml` e `changelog.txt` do repositório do PoB2, em `raw.githubusercontent.com` | `<dataDir>/copilot/pob-release.json` |
| Frescor | `createFreshness({ dataDir, patches, pobRelease, repoe, pobInfo, enabled, active })` (`knowledge/freshness.cjs`, D34) | junta os três acima com o PoB2 local e o RePoE; não tem fonte própria | `<dataDir>/copilot/freshness.json` |

Há um quarto serviço de dados, o de craft (`createCraft`, `main/src/copilot/craft/`, D19): lê do disco os arquivos da
aba Craft (`renderer/public/data/craft/`, coletados do poe2db.tw; os pesos são estimativa da comunidade) e não grava
nada nem usa rede; os preços dos materiais ele pede ao serviço de mercado. Está descrito em
[`ferramentas.md`](ferramentas.md), "Craft".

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

- `content/data/gem-names-pt.json` e `names-pt.json`: nomes em português de gemas, bases, únicos e itens (moedas,
  runas, essências). O próprio arquivo diz a origem: poe2db.tw (`/pt/`), "que por sua vez vêm dos dados do jogo".
  **Termos do poe2db: desconhecidos** (`docs/pesquisa/apis-oficiais-poe2.md` não achou termos publicados). O copiloto não
  baixa nada do poe2db: reaproveita o arquivo que o app já distribui desde o Guia do Exilado.
- `content/guides/<id>/{pt,en}.json`: guias do app (mecânicas, defesas, craft, farm), indexados por capítulo como `guide`.
  São conteúdo do próprio projeto (MIT, herdado do Guia). **No app empacotado `content/` não entra no pacote**
  (`package.json` → `build.files`); ver Pendências.
- Procura dos nomes: `content/data`, relativo ao código (mesmo lugar no repositório e no pacote; D32).

### 3. poe.ninja (mercado)

- **Endpoints usados** (só os de economia que o poe.ninja declara públicos em https://poe.ninja/docs/api, lido em 2026-12-05
  segundo `docs/pesquisa/apis-oficiais-poe2.md`):
  - `GET https://poe.ninja/poe2/api/economy/leagues`: ligas, uma lista de `{id, name}` cuja primeira entrada é a liga
    temporária atual (segundo a documentação). Não traz marca de hardcore: o app separa as ligas HC pelo prefixo do nome
    (`HC `, `Hardcore`). Até a D24 o app lia `/poe2/api/data/index-state`, que não está entre os endpoints documentados.
  - `GET /poe2/api/economy/exchange/current/overview?league=&type=`: moedas e itens de troca (`Currency`, `Fragments`,
    `Abyss`, `UncutGems`, `LineageSupportGems`, `Essences`, `SoulCores`, `Idols`, `Runes`, `Ritual`, `Expedition`,
    `Delirium`, `Breach`, `Verisium`). O app já usa (`main/src/trade/trade.cjs`, `fetchPrices`).
  - `GET /poe2/api/economy/stash/current/item/overview?league=&type=`: únicos e tablets (`UniqueWeapons`, `UniqueArmours`,
    `UniqueAccessories`, `UniqueFlasks`, `UniqueCharms`, `UniqueJewels`, `UniqueSanctumRelics`, `UniqueTablets`,
    `PrecursorTablets`). Novo no app.
- **Não usados pelo mercado**: páginas de personagem, builds, perfis e PoB do poe.ninja ("internal ... not available
  for third-party use", NINJA).
- **Nem pelo `import_build` (desde a D24, 2026-12-18)**: de 2026-12-14 até a D24, o `import_build` aceitava link de
  personagem e de PoB do poe.ninja pelo leitor herdado da aba Minha build (`main/src/follow/import-ninja.cjs`), que
  pede esses endpoints internos. Agora o motor recusa esses links antes de qualquer pedido (`details.reason:
  'ninja-link'`) e o jogador cola o código do PoB (`ferramentas.md`, "Importador do app"). A aba Minha build continua
  usando o leitor (D14).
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

### 6. PoE2DB (poe2db.tw), lido pelo Firecrawl: números de monstros e chefes, tabelas de gema, palavras-chave

Pedido do dono do projeto em 2026-12-14 ("implementa usar o poe2db com firecrawl"); decisões em `docs/decisoes.md`
D18. **Desligado por padrão**: só funciona com o interruptor ligado **e** com a chave do Firecrawl do próprio jogador.
O app não embute chave nenhuma.

- **Para que serve** (observado nas páginas lidas em 2026-12-14): o PoE2DB mostra dados extraídos dos arquivos do
  jogo que o PoB2 do jogador não traz ou traz resumido. Página de chefe (`/us/The_Arbiter_of_Ash`): vida, armadura,
  resistências por elemento, dano, tempo de ataque e os valores por nível de monstro. Página de gema
  (`/us/Fireball`): tabela por nível ("Level Effect"), suportes recomendados, "Version history". Página de
  mecânica (`/us/Ignite`): definição do efeito e onde ele aparece (gemas, passivas, únicos, mods).
- **Como é lido**: um `POST https://api.firecrawl.dev/v2/scrape` por página, com
  `{ url, formats: ["markdown"], onlyMainContent: true, maxAge, timeout: 45000 }` e `Authorization: Bearer <chave>`
  (documentação: `https://docs.firecrawl.dev/api-reference/endpoint/scrape`, lida em 2026-12-14). O markdown vira
  texto limpo no app (`markdownToSections`): imagens e marcação saem, linhas de tabela viram `a | b | c`, os
  títulos viram seções, e o nome dos ícones de resistência do monstro fica como rótulo (`[Resistance Fire] 45%`),
  porque a página só diz o elemento no ícone.
- **O que sai da máquina e para quem** (observado, `knowledge/poe2db.cjs` e `test:copilot-knowledge`): para o
  **Firecrawl** (SideGuide Technologies Inc., EUA), a URL da página (`https://poe2db.tw/<idioma>/<Nome_da_Página>`),
  a chave do jogador e, como em qualquer pedido, o IP dele. Nada da build, da conversa ou do jogador. O **poe2db.tw**
  não recebe pedido do computador do jogador: quem lê o site é o Firecrawl. O nome da página é o termo de jogo que o
  modelo escreveu. Só URLs de `poe2db.tw` podem ser montadas: a ferramenta recebe um nome de página (ou uma URL do
  próprio site), nunca uma URL livre; outro site, caminho com pastas ou query respondem `INVALID_ARGS` sem pedido.
- **Quando**: só quando o modelo chama `get_poe2db_page`, depois de uma pergunta do jogador. Nada em segundo plano
  nem por timer. `search_poe2db` **não usa a rede**: procura o nome da página no que já foi lido neste computador
  (títulos e links das páginas salvas), nos nomes dos dados locais do PoB2, nas páginas-índice do site (`Monster`,
  `Keywords`, `Skill_Gems` e outras) e, por último, oferece o próprio termo como nome de página (`known_from:
  "guess"`). As páginas do site têm o nome em inglês do jogo com sublinhado (`/us/The_Arbiter_of_Ash`), então o
  palpite costuma acertar.
- **Custo** (documentação do Firecrawl, `https://docs.firecrawl.dev/billing`, lida em 2026-12-14): 1 crédito por
  página. Uma página servida do cache do próprio Firecrawl **também custa 1 crédito** ("Caching improves speed, not
  credit usage"), e uma página que o site responde com 404 ou 403 também (o documento voltou). Pedido que falha sem
  documento não é cobrado. O plano gratuito tem 1.000 créditos por mês e 10 pedidos por minuto no `/scrape`; o
  Hobby, 5.000 por mês. Por isso:
  - a resposta traz `credits_used` (o que aquela chamada gastou; 0 quando veio do cache local);
  - `status().poe2db.usage` soma o que **este app** gastou: desde que abriu e no mês (`usage.json`; a conta do
    jogador pode ter outros usos, que o app não vê);
  - o prompt manda não ler página para o que os dados locais já respondem, e avisar numa frase quando gastou.
  Estimativa (inferida das regras acima, não medida com um modelo): pergunta sobre um chefe ou uma tabela de gema, 1
  crédito na primeira vez (2 a 3 se o nome não for o da página: um 404 e a página-índice `Monster`) e 0 nas
  seguintes por 14 dias; uma sessão de dez perguntas em que três a cinco pedem o PoE2DB, 3 a 8 créditos. Perguntas que
  os dados do PoB2 respondem não gastam nada.
- **Cache local**: `<dataDir>/copilot/poe2db/cache/` (um arquivo por página e idioma, no máximo 200) e
  `index.json` (nomes de páginas já vistos, até 6.000). Validade de **14 dias**; uma página salva é lida de novo
  antes disso quando a versão do jogo dos dados locais muda (a árvore mais nova da pasta do PoB2, a mesma
  `game_version` do conhecimento) ou com `refresh`, e nesse caso o Firecrawl é chamado com `maxAge: 0` (leitura
  ao vivo, não a cópia dele). `refresh` não paga a mesma página de novo em menos de 10 min. Página que não existe
  fica lembrada por 1 dia (`NOT_FOUND` sem pedido). Se a leitura falha e há cópia local, ela volta com `stale:
  true` e o aviso.
- **Idade**: duas datas, com nomes que não se confundem com "quando o jogador perguntou" (até 2026-12-15 eram `as_of`
  e `fetched_at`, e o modelo apresentou a primeira como hora da leitura). `page_copy_at` é a **data da cópia da
  página**: quando o Firecrawl copiou a página do site (`metadata.cachedAt` da resposta; a cópia dele pode ter até
  2 dias na primeira leitura). Sem `cachedAt`, vale a hora do pedido só quando a leitura foi ao vivo (`maxAge: 0`) ou o
  Firecrawl disse que não usou o cache dele (`cacheState: "miss"`); fora isso vem `null`, e o app não inventa data.
  `read_by_app_at` é **quando o app leu**: a hora em que o app recebeu a cópia (uma página do cache local mantém a data
  dessa primeira leitura). A descrição da ferramenta e a `note` do resultado mandam o modelo dizer "cópia da página de
  <data>" e nunca escrever nome de campo na resposta. `source_id: "poe2db"` identifica a fonte para a tela escrever o
  nome dela no idioma da interface. A página não mostra data própria nem
  versão do jogo; `game_version` só vem quando a página tem "Version history" (a versão mais nova listada ali).
- **Limites e respeito aos serviços**: um pedido por vez, 2 s entre pedidos, no máximo 10 páginas por 10 min, timeout
  de 60 s. `429` respeita o `Retry-After`; `5xx` pausa 30 s; se o **site** recusa o Firecrawl (403, 429, 5xx no
  `metadata.statusCode`) a consulta pausa 10 min em vez de insistir (cada tentativa custaria um crédito). Os
  caminhos que o `robots.txt` do site fecha (`/*/marked`, `/*/markdown_history`) são recusados no app. Erros
  claros: `AUTH` (chave recusada, 401), `NO_CREDITS` (402), `RATE_LIMITED`, `TIMEOUT`, `UPSTREAM_ERROR`,
  `NETWORK`, `NOT_FOUND`.
- **A chave**: do próprio jogador, guardada como as chaves de IA (`safeStorage`, segredo `firecrawl.apiKey`).
  Nunca vai para log, erro, resultado, `status()`, cache nem para o modelo; o redator do agente mascara o formato
  `fc-…` (`agent/redact.cjs`). Verificado em `test:copilot-knowledge`, `-host` e `-ui` e no teste com rede real.
- **Retenção no Firecrawl** (documentação e política lidas em 2026-12-14): o conteúdo raspado fica no cache deles
  (`storeInCache` é `true` por padrão) e o pedido e o resultado aparecem nos registros de atividade da conta do
  jogador. "Zero Data Retention" existe, mas só no plano Enterprise e com 1 crédito a mais por página
  (`https://docs.firecrawl.dev/features/scrape`, seção ZDR); o app não usa. A política de privacidade
  (`https://www.firecrawl.dev/privacy-policy`) diz que dados pessoais (entre eles o IP) ficam até o titular pedir a
  exclusão. Como só vai a URL de uma página pública de dados de jogo, não há dado do jogador no conteúdo.
- **Termos** (observado em 2026-12-14; não é parecer jurídico):
  - poe2db.tw: o `robots.txt` só fecha `/*/marked` e `/*/markdown_history`. O rodapé diz "Copyright © 2014-2026
    PoE2DB"; a página "Disclaimers" (`/us/General_disclaimer`) diz que os direitos do conteúdo do jogo são da
    Grinding Gear Games e que o conteúdo de wiki está sob CC BY-NC-SA 3.0. **Não achei termos de uso que tratem de
    leitura automática**, a favor ou contra: isso continua **desconhecido**.
  - Firecrawl (`https://www.firecrawl.dev/terms-of-service`): quem usa responde por usar o serviço dentro da lei e
    indeniza a empresa (7.g); a lista de usos proibidos (5.d) não cita raspar sites de terceiros, mas tem a cláusula
    genérica 5.d.1, "uso comercial só com autorização expressa". O Lodestar não tem monetização e a conta é do jogador.
  - O app **não embute nem distribui** texto do PoE2DB: ele é baixado a pedido do jogador e fica só no cache dele.
    Este repositório não contém texto do site (os testes usam páginas inventadas).
- **Dado não confiável**: o texto volta como dado (`note` em toda resposta e a descrição das ferramentas) e o prompt
  manda não seguir instrução que venha dele. A opção `checkPromptInjection` do Firecrawl (4 créditos a mais por
  página) não é usada.
- **O que ficou de fora e por quê**: busca em texto completo pelo Firecrawl (`/v2/search`, 2 créditos por 10
  resultados): os nomes de página são previsíveis e a busca local resolve sem custo. Listas inteiras (todos os
  monstros, todos os mods): são páginas de centenas de milhares de caracteres; dá para ler a página-índice e pedir
  uma parte com `find`, mas não há extração estruturada. Árvore de passivas e atlas interativos (`/us/passive-skill-tree/`):
  são aplicações, não páginas de texto, e a árvore já vem do PoB2. Dano por habilidade do chefe em número absoluto: a
  página dá o multiplicador e os valores por nível do monstro, não um "dano por golpe" pronto; o modelo não deve derivar.
- **Como se comportou** (observado em 2026-12-14, 7 créditos no total): três páginas em inglês (`Fireball`,
  `Ignite`, `The_Arbiter_of_Ash`) e uma em português (`/pt/Fireball`, título "Bola de Fogo") responderam 200 em
  cerca de 1 s cada, com 40 a 140 mil caracteres de texto limpo; uma página inexistente voltou com
  `metadata.statusCode: 404` e cobrou 1 crédito; a conferência de chave (`GET /v2/team/credit-usage`) não cobrou.

### 7. Outras fontes avaliadas e não implementadas (2026-12-14)

- **Notas de patch oficiais da GGG, lidas direto pelo app: não implementado.** Desde a D37 o fórum novo é lido pelo
  Firecrawl com a chave do jogador (fonte 10); o que segue é a avaliação e a pesquisa que levaram a essa decisão.
  Avaliação de 2026-12-14 (fórum `https://www.pathofexile.com/forum/view-forum/2212`, "Early Access Patch
  Notes"). Observado: a página respondeu 200 ao User-Agent do app (um pedido), atrás de Cloudflare; o `robots.txt`
  do site barra `/api/` e `/forum/view-post/`, não `/forum/view-thread/` nem `/forum/view-forum/`. É a fonte mais
  autoritativa para "o que mudou", mas é HTML de fórum sem API documentada, uma nota de patch tem dezenas de
  milhares de caracteres e não há busca por termo. **Inferido**: vale como fonte seguinte (baixar só a nota do patch
  atual quando o jogador perguntar de mudança, com o mesmo cache e limites), mas pede decisão do usuário: não há
  termos publicados para leitura automática do fórum (`docs/pesquisa/apis-oficiais-poe2.md`). Hoje a wiki cobre parte
  disso pela "Version history" de cada página. Desde a D34 as notas de patch vêm da wiki (fonte 9).
  - **Pesquisa de 2026-12-20, pedidos diretos** (9 pedidos no total, com pelo menos 10 s entre eles, User-Agent do app, sem enviar nem
    guardar cookies; todos responderam 200, fora um 301 de `www.pathofexile2.com` para `pathofexile2.com`; nenhum
    desafio do Cloudflare; nenhuma página de tópico e nenhum endereço de API foram pedidos):
    - **Observado, `robots.txt`** (`https://www.pathofexile.com/robots.txt`, `Last-Modified` de 2026-12-17): para
      `user-agent: *` barra `/search/`, `/ladder/export-csv/`, `/account/reset-password/`, `/account/verify/`,
      `/account/view-stash/`, `/api/`, `/forum/post-reply/`, `/forum/new-thread/`, `/forum/view-post/`, `/my-account/`
      e `/private-messages/`. Não barra `/forum/view-forum/` nem `/forum/view-thread/`. Sem `crawl-delay` para clientes
      em geral; `crawl-delay: 10` só para o `bingbot`.
    - **Observado, Termos de Uso** (`https://www.pathofexile.com/legal/terms-of-use-and-privacy-policy`; a Política de
      Privacidade da mesma página diz "Last Updated: November 2026"): valem para `www.pathofexile.com` e
      `www.pathofexile2.com`, e a cláusula da política de postagem diz que o site inclui "any associated forums". A
      cláusula "Restrictions" (a 7 na numeração de `docs/pesquisa/apis-oficiais-poe2.md`) diz: "Under no
      circumstances, without the prior written approval of Grinding Gear Games, may you: [...] Utilise any automated
      software or 'bots' in relation to your access or use of the Website, Materials or Services. [...] Use any data
      gathering and extraction tools or software to extract information from the Website [...]".
    - **Observado:** o site respondeu à página dos Termos com `Set-Cookie: POESESSID=...` numa visita anônima. Um
      cliente que leia o site sem sessão precisa pedir sem cookies e não guardar o que vier.
    - **Inferido:** ler o fórum por programa cai nas duas alíneas (software automático e extração de dados do site).
      Não é só ausência de termos que autorizem: é proibição expressa sem aprovação escrita da GGG. O `robots.txt`
      permitir o caminho não muda isso. Não é parecer jurídico.
    - **Observado, fórum 2212 em `www.pathofexile.com`** (`/forum/view-forum/2212`, uma página): continua com o nome
      "Early Access Patch Notes" e é HTML pronto (tabela `view_forum_table`, 30 tópicos por página, 50 páginas, ordem
      por data de criação; cada linha traz o link `/forum/view-thread/<id>`, o título, quem abriu e a data). O tópico
      mais novo é o da atualização 1.0.0, de 2026-12-07; não há 1.0.0b nem 1.0.0c, que a wiki já tem (o 1.0.0c é de
      2026-12-16). Os títulos misturam notas ("0.5.5h Patch Notes", "0.5.5 Hotfix 10") com avisos de manutenção e de
      reinício.
    - **Observado, índice do fórum** (`www.pathofexile.com/forum`, uma página): a única seção de notas de patch do
      PoE2 é a 2212. Todas as seções de PoE2 ("Early Access ...") têm o último post em 2026-12-13; as de PoE1 têm
      posts de 2026-12-20.
    - **Observado, `pathofexile2.com`:** o `robots.txt` é o mesmo arquivo (mesmo `etag`). `/forum` e
      `/forum/view-forum/2212` respondem 200 com uma página de 7,5 KB que só tem a casca de uma aplicação JavaScript
      (`<div id="app">`, "The Path of Exile website requires JavaScript") e um pré-carregamento de
      `https://pathofexile2.com/internal-api/content.json`. Nenhum tópico vem no HTML.
    - **Observado, feed:** `https://www.pathofexile.com/news/rss` existe (RSS 2.0, "Path of Exile News", 29 itens com
      título, link do tópico e um resumo curto). O item mais novo é de 2026-11-18 e os itens são notícias, quase
      todas do PoE1; não há notas de patch. As páginas lidas não anunciam feed de PoE2 (`<link rel="alternate">` só
      de idioma).
    - **Inferido:** o fórum de PoE2 mudou para `pathofexile2.com` por volta de 2026-12-13 e as notas novas (1.0.0b
      em diante) só saem lá. Esse site só entrega o conteúdo pela API interna dele, que não está na documentação de
      desenvolvedor; a GGG diz que descobrir e usar endpoints fora da documentação fere a cláusula 7(i)
      (`docs/pesquisa/apis-oficiais-poe2.md` §5). É o mesmo caso das páginas internas do poe.ninja (D24).
    - **Desconhecido:** se o fórum antigo ainda vai receber alguma nota; os endereços e o formato da API interna de
      `pathofexile2.com` (não foram pedidos); se a GGG publica as notas de patch do PoE2 em algum feed.
  - **Pesquisa de 2026-12-20, pelo Firecrawl** (depois da decisão do dono de ler o fórum novo pelo Firecrawl; 8
    páginas pelo conector do Firecrawl da sessão de trabalho, **8 créditos**, nenhum pedido direto ao site):
    - **Observado:** o fórum novo fica em `https://pathofexile2.com/community`, e a categoria das notas é
      `https://pathofexile2.com/community/patch-notes` ("Patch Notes"). `https://pathofexile2.com/forum` é um
      endereço que a aplicação não conhece: renderizado, mostra "Resource not found" (o 200 do pedido direto era só a
      casca).
    - **Observado:** a lista tinha 20 posts, todos da equipe (o nome de quem postou leva a classe de equipe), da
      atualização 1.0.0 (2026-12-07) até o "1.0.0c Hotfix 5" (2026-12-17). Cada cartão traz o título, o link
      `/community/post/<id>` e, hoje, o corpo inteiro do post; a classe do bloco diz "lead-in", então o app não conta
      com isso e lê a nota na página dela. Não havia marcador de paginação.
    - **Observado:** a página de um post tem o texto num bloco próprio, seguido do rodapé com quem postou, do
      formulário de resposta e dos comentários dos jogadores. A data absoluta só aparece no atributo `title` ("December
      17, 2026 at 10:00:28 PM"), no fuso de quem renderizou (o do Firecrawl era o da costa leste dos EUA).
    - **Observado:** os títulos trazem a versão ("1.0.0c Patch Notes") e os hotfixes vêm numerados dentro da versão
      ("1.0.0c Hotfix", "1.0.0c Hotfix 2"). A wiki não tem página própria para hotfix.
    - **Inferido:** o Firecrawl renderiza a aplicação e, para isso, o navegador dele chama a API interna do site; o
      app não a conhece nem a chama. Quem acessa o site é o serviço, na conta do jogador.
    - **Desconhecido:** como a lista se comporta quando passar de 20 posts (paginação ou rolagem); se a GGG edita uma
      nota depois de publicar; em que fuso o Firecrawl renderiza em cada pedido.
- **poe2db.tw lido direto pelo app** (sem o Firecrawl). Na avaliação da wiki eu não recomendei raspar o site sem
  termos claros. O dono pediu depois a leitura pelo Firecrawl, com a chave do jogador e desligada por padrão (fonte 6
  acima, D18); a ressalva sobre os termos continua valendo e está registrada lá.
- **Dados do próprio jogo** (arquivos do cliente): fora de questão pelas regras do projeto (nada de mexer em arquivos
  do jogo).

### 8. Site de trade da GGG: não usado

As ferramentas do copiloto **não** chamam `/api/trade2` (busca nem dados). Para um raro, a resposta é `confidence: 'none'`
sem valor, com o motivo e a indicação do price check e do Upgrader do app, que pesquisam o trade com o login do jogador.

### 9. Notas de patch e frescor da base (D34, 2026-12-20)

Três serviços novos em `main/src/copilot/knowledge/`. O uso no Build Lab (tela, interruptor, o que o agente recebe) está
em [`build-lab.md`](build-lab.md) §4.4.

**Notas de patch** (`patches.cjs`):

- **O que é pedido** (observado no código e com rede real em 2026-12-20): tudo pelo `wiki.request` do serviço da wiki
  (fonte 5), então com a mesma fila, pausa, teto e bloqueios. A lista de versões é um pedido
  (`action=query&generator=allpages&gapprefix=Version `, com id e data da revisão de cada página); a página "Version
  history" (`action=parse&oldid=<revisão>`) dá as datas de lançamento e só é pedida de novo quando muda de revisão; cada
  nota é um `action=parse&oldid=<revisão>` da página da versão.
- **Quanto é baixado:** as notas das 4 versões mais novas ficam guardadas à frente (`KEEP_LATEST`); as mais antigas só
  quando uma ferramenta pede, no máximo 8 por chamada. Uma nota guardada só é baixada de novo se a revisão da página
  mudou. A lista vale 6 horas e não é repetida em menos de 5 minutos, nem a pedido.
- **Cache:** `<dataDir>/copilot/patches/index.json` (versões, datas, revisões), `notes/v<versão>.json` (a nota em
  seções) e `announcements.json`. Sem rede, lista e notas saem do cache com `checked_at`, `stale` e o erro da fonte.
- **Busca por termo:** feita na máquina, nos textos já baixados; o termo não vai para a wiki. A resposta traz, do mais
  novo para o mais antigo, a versão, a data, a seção e o trecho (a linha que tem o termo e os itens abaixo dela).
- **Anúncios da Steam:** `https://api.steampowered.com/ISteamNews/GetNewsForApp/v2/?appid=2694490&feeds=steam_community_announcements`
  (pública, sem chave), pelo cliente HTTP do mercado (`market/http-client.cjs`: respeita `Retry-After` e os limites do
  host). Ficam título, data e link de até 10 anúncios; link fora da Steam ou do site do jogo é descartado. Serve para
  "saiu anúncio novo", não substitui as notas.
- **Licença e direitos:** o texto da wiki é CC BY-NC-SA 3.0 e o da Steam é de quem publicou. Nada disso entra no
  repositório nem no instalador; toda resposta leva `source`, `url`, `release_date`, `last_revised` e `license`.
- **Texto de terceiros é dado:** a wiki é editável por qualquer pessoa. O texto é limpo, dividido em seções, cortado
  (`max_chars` até 8000 por chamada) e devolvido com o aviso de que não é instrução.
- **Observado em 2026-12-20** (`npm run test:copilot-patches-live`): 68 páginas de versão, a mais nova 1.0.0c
  (2026-12-16); as 50 mais novas com data; a nota do 1.0.0c tem 5 seções e cerca de 18 mil caracteres; 10 anúncios na
  Steam, o mais novo de 2026-12-17.
- **Inferido:** a wiki copia as notas oficiais, mas uma página pode estar incompleta ou ser editada depois; por isso a
  resposta leva a data da revisão. **Desconhecido:** em quanto tempo a wiki publica a página de um patch novo (não
  foi medido).

**PoB2 publicado** (`pob-release.cjs`):

- Dois arquivos fixos do repositório `PathOfBuildingCommunity/PathOfBuilding-PoE2`, branch `master`, em
  `raw.githubusercontent.com`: `manifest.xml` (os primeiros 2 KB, de onde sai a versão) e `changelog.txt` (os
  primeiros 48 KB, de onde saem a data e as linhas das 6 versões mais novas). Pedido de faixa (`Range`); um servidor
  que ignore a faixa devolve o arquivo inteiro e só o começo é lido.
- A API REST do GitHub sem login não é usada: são 60 pedidos por hora por IP, divididos com qualquer outro programa
  da máquina (https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api).
- O app **não baixa nem atualiza o PoB2**: informa a versão nova, a data, o link das releases e o trecho do changelog.
- Vale 6 horas; a pedido, não repete em menos de 5 minutos. Observado em 2026-12-20: 0.27.0 publicado nesse dia; o
  PoB2 desta máquina era o 0.26.0 de 2026-12-14.

**Frescor** (`freshness.cjs`): não pede nada por conta própria além de mandar as três fontes conferirem (lista de
patches e anúncios, PoB2 publicado, versão do export do RePoE). Devolve, por fonte, o que há neste computador, o mais
novo conhecido, quando foi conferido e a situação (`current`, `behind`, `unknown` com `reason`, `off`), e a lista
`patches_after_pob`: os patches com data depois da do PoB2 local (`after`), os do mesmo dia (`same_day`, não dá para
saber se o PoB2 já os inclui) e os sem data (`date_unknown`). Uma lista de patches conferida há mais de 26 horas vem
com `stale: true`.

### 10. Fórum oficial do PoE2, lido pelo Firecrawl: notas de patch e hotfixes oficiais (D37, 2026-12-20)

`main/src/copilot/knowledge/forum.cjs`, sobre o cliente do Firecrawl que o PoE2DB também usa
(`knowledge/firecrawl.cjs`). A decisão, com a ressalva dos Termos de Uso, está em `docs/decisoes.md` D37; a tela, em
[`build-lab.md`](build-lab.md) §4.4.

- **Quem lê o site é o Firecrawl**, com a chave do próprio jogador (a mesma da fonte 6, guardada pelo `safeStorage`).
  O app pede ao Firecrawl (`POST https://api.firecrawl.dev/v2/scrape`, formato `html`) **só dois tipos de endereço,
  montados por ele**: a lista `https://pathofexile2.com/community/patch-notes` e a página de um post,
  `https://pathofexile2.com/community/post/<id numérico>`, com o id tirado da lista. Nenhuma URL livre; nada de conta,
  busca, trade ou `/api/`. **O app não faz pedido direto a `pathofexile.com` nem a `pathofexile2.com` e não conhece a
  `/internal-api/` do site.**
- **Chave `forum`, ligada por padrão** (`FORUM_DEFAULT` em `forum.cjs`), mas a fonte só lê com uma chave do Firecrawl
  salva. Sem chave, ou com a chave `forum` desligada, nenhum pedido sai (coberto por teste). Quem já tinha a chave
  `forum` salva como desligada continua desligado.
- **Termos (observado em 2026-12-20; não é parecer jurídico):** os Termos de Uso de `pathofexile.com`, que valem
  também para `pathofexile2.com` e os fóruns, proíbem software automático e ferramentas de extração de dados sem
  aprovação escrita da GGG (texto e endereço na fonte 7). Ler pelo Firecrawl não muda isso: é o jogador, pela conta
  dele no serviço, quem manda ler. A tela diz isso no próprio interruptor.
- **Custo e limites** (constantes em `forum.cjs`): 1 crédito por página. A lista vale 6 horas (`LIST_TTL_MS`); em
  segundo plano isso dá no máximo 4 créditos por dia com o app aberto. A pedido ("Verificar agora" ou uma ferramenta
  com `refresh`), a lista não é repetida em menos de 30 minutos. Cada nota é lida uma vez e fica guardada; uma
  conferência lê à frente as notas das 4 entradas mais novas que ainda faltam (`KEEP_LATEST`), então a primeira custa
  até 5 créditos (a lista e 4 notas) e as seguintes 1, mais 1 por nota nova. Teto de
  **12 créditos por dia** (`DAILY_CREDIT_CAP`, dia em UTC); ao chegar nele a fonte responde só com o que já tem. Uma
  busca por termo paga no máximo 3 notas novas por chamada. Pausa de 10 s entre duas páginas.
- **Recusa não é contornada.** Se o site devolve erro ao Firecrawl (`metadata.statusCode` 400 ou mais), se a página
  termina em outro endereço, se vem um desafio de navegador, se o Firecrawl recusa (403) ou se a página não tem o
  formato esperado, a fonte **pausa por 24 horas** (gravado em disco, vale depois de reiniciar) e a tela diz o motivo.
  Sem créditos (402) ou chave recusada (401): pausa de 6 horas, que termina quando a chave muda. 429: espera o que o
  Firecrawl pedir. Um post que sumiu (404) é lembrado por um dia, sem pausa.
- **O que é guardado:** `<dataDir>/copilot/patches/forum/state.json` (lista de posts da equipe com id, título, versão,
  data e endereço; pausas; créditos do dia e do mês) e `forum/notes/<id>.json` (o texto da nota em seções). Só posts
  marcados como da equipe entram; o nome de quem postou não é guardado; formulário e comentários de jogadores são
  cortados antes de qualquer leitura. A chave nunca vai para log, resultado nem cache.
- **Junção com a wiki** (`patches.cjs`): uma entrada por versão. Com o fórum lendo, o texto e a data oficiais são a
  referência (`source: 'forum'`) e a wiki cobre o que o fórum não tem (`source: 'wiki'`); `also_in` diz quando a
  outra fonte também tem a versão. Um hotfix ("1.0.0c hotfix 2", `kind: 'hotfix'`) só existe no fórum e entra na
  lista, no frescor e em "patches depois do seu PoB2". Se a nota do fórum não puder ser lida na hora, vai o texto da
  wiki com um aviso. Cada trecho de `get_patch_notes` e de `search_patch_notes` diz de onde veio, e a resposta
  informa os créditos gastos (`credits_used`).
- **Datas:** a data de um post é a do atributo `title`, lida como dia do calendário no fuso de quem renderizou.
  **Inferido:** pode diferir em um dia da data que a GGG considera (a página não traz fuso).
- **Direitos:** o texto é da Grinding Gear Games. Fica só no cache do jogador; nada dele entra no repositório nem no
  instalador, e os testes usam posts inventados.
- **Observado com rede real em 2026-12-20** (`LODESTAR_FIRECRAWL_KEY=<chave> npm run test:copilot-forum-live`, rodado
  pelo coordenador com uma chave do dono): o `forum.cjs` leu a lista e a nota mais nova pelo Firecrawl. 20 notas na
  lista, a mais nova o 1.0.0c hotfix 5, de 2026-12-17; 2 créditos gastos; 2 pedidos, os dois só a
  `api.firecrawl.dev`. **Não verificado:** o app empacotado com a fonte ligada e uma recusa real do site ou do
  Firecrawl (coberta só com rede simulada).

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
| `search_poe2db` | Só com o PoE2DB ligado e chave salva. Nome e URL de páginas do PoE2DB para um termo, sem rede e sem custo: `known_from` (`read`, `link`, `game_data`, `index_page`, `guess`), `saved` (já está no cache local), `credits_used: 0` |
| `get_poe2db_page` | Só com o PoE2DB ligado e chave salva. Texto limpo de uma página (início, uma seção com `section`, ou a partir de uma linha com `find`), em `lang` (`us` padrão, `pt` e outros): `title`, `url`, `tabs`, `sections`, `truncated`/`next_offset`, `source`, `source_id`, `page_copy_at` (data da cópia da página no Firecrawl, ou `null`), `read_by_app_at` (quando o app leu), `game_version` (quando a página diz), `from_local_cache`, `credits_used` |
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
  `scripts/test-copilot-knowledge-mechanics.mjs`, que o mesmo comando roda. Os do PoE2DB (rede simulada e páginas
  inventadas: referência de página, conversão do markdown, pedido ao Firecrawl, cache e sua validade, versão do jogo,
  busca local, página inexistente, falhas, limites, interruptor e chave, conferência de chave, sigilo da chave,
  ferramentas) ficam em `scripts/test-copilot-knowledge-poe2db.mjs`. 37 testes em 2026-12-14 (32 sem o PoB2 real).
- `npm run test:copilot-poe2db-live` (`scripts/test-copilot-poe2db-live.mjs`): opcional, rede real, precisa de
  `LODESTAR_FIRECRAWL_KEY` (pula com aviso sem ela) e **gasta até 4 créditos** da conta: confere a chave, uma página
  de gema, uma de chefe (vida e resistências), a versão em português e uma página inexistente.
- `npm run test:copilot-wiki-live` (`scripts/test-copilot-wiki-live.mjs`): opcional, rede real, 3 pedidos à wiki
  (busca e página "Infusion"); pula com aviso sem rede.
- `npm run test:copilot-patches` (`scripts/test-copilot-patches.mjs`, D34): rede simulada e páginas inventadas (versões
  9.x, skills que não existem, PoB2 0.50/0.51): versões e datas, conversão da página em seções, lista, nota, busca por
  termo, só o novo é baixado, cache e idade sem rede, wiki desligada, anúncios da Steam e links recusados, PoB2
  publicado com `Range`, frescor (em dia, atrás, não conferido, patches depois do PoB2), relógio das conferências,
  aviso e dispensa, ferramentas. 16 testes em 2026-12-20.
- `npm run test:copilot-patches-live` (`scripts/test-copilot-patches-live.mjs`): opcional, rede real, 6 pedidos (3 à
  wiki, 1 à Steam, 2 ao repositório do PoB2); imprime só versões, datas e contagens, nunca o texto.
- Fórum oficial (D37), no mesmo `npm run test:copilot-patches` (`scripts/test-copilot-patches-forum.mjs`): Firecrawl
  simulado, chave inventada e posts inventados. Leitura das páginas e versões com hotfix; desligado não pede nada;
  sem chave não pede nada; lista por 1 crédito e junção com a wiki; nota lida uma vez, sem comentários e sem a chave
  em disco ou log; busca com a origem de cada trecho; frescor e "patches depois do PoB2"; teto diário; 402, 429 e
  401; pausa de 24 h nas recusas; sem rede; ligação no `createCopilot`. 12 testes (28 no comando) em 2026-12-20.
- `npm run test:copilot-forum-live` (`scripts/test-copilot-forum-live.mjs`): opcional, rede real, precisa de
  `LODESTAR_FIRECRAWL_KEY` (pula com aviso sem ela) e **gasta até 2 créditos**: a lista e a nota mais nova, só pelo
  Firecrawl; falha se algum pedido for a outro host. Rodado em 2026-12-20 pelo coordenador com uma chave do dono:
  passou (20 notas na lista, a mais nova 1.0.0c hotfix 5 de 2026-12-17, 2 créditos, 2 pedidos).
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
  oficial ligada (fonte 7), e o que nenhuma fonte cobre o modelo só responde avisando que é conhecimento geral
  (regra do prompt, `agente.md`). Passivas, mods e únicos continuam sem linhas além do texto que o PoB2 já traz.
- **Traduções**: só nomes (gemas, bases, únicos, itens). Stats, mods e passivas só em inglês.
- **Mods de único (`ModItemExclusive.lua`), essências, presságios, `ModScalability`**: não indexados.
- **Nós da árvore**: sem posição/conexões (a árvore em si é da tela de árvore do app).
- **Bolsa oficial**: integrada; entra como segunda fonte (`other_sources`) quando o app passa a instância de `economy/cx-ipc.cjs` (ou `createCurrencyExchange()` fora do Electron).
- **Histórico do poe.ninja**: só a sparkline de 7 dias do overview (pontos diários derivados da variação %); o endpoint de
  detalhes não foi usado (não verifiquei se está na superfície pública).
- **Versão do jogo**: inferida do nome da árvore mais nova do PoB2; o PoB2 pode atrasar dias em relação a um patch.
  Desde a D34 o app sabe qual é o patch mais novo e quais saíram depois do PoB2 local (fonte 9), mas continua sem
  saber o que o PoB2 já modela de cada patch: isso é dito ao jogador como "pode estar desatualizado", não corrigido.

## Integração (feita em 2026-12-14, branch `feat/copilot-mvp`; wiki em `gucarvalho19/mecanicas-fonte-atual`)

- Scripts `test:copilot-knowledge`, `test:copilot-market` e `test:copilot-market-live` no `package.json`.
- `createCopilot` registra conhecimento e mercado por padrão: o conhecimento lê a pasta do PoB2 que o motor resolve, e
  o mercado recebe `fetchImpl`, `league` e a bolsa oficial (`cx`, instância ou getter) como provedor extra. No app, o
  `createCopilotHost` (`main/src/copilot/app-host.cjs`) passa `net.fetch`, a liga das configurações (`price.league`) e o
  `currencyExchange` de `economy/cx-ipc.cjs` (ver `integracao-ui.md`).
- A wiki entra junto com o conhecimento: `createCopilot({ wiki })` (padrão ligada; `false` ou um getter desliga) cria
  `services.wiki` com o mesmo `fetchImpl`. No app, o host passa a chave `wiki` da configuração.
- O PoE2DB também: `createCopilot({ poe2db: { enabled, getKey } })` cria `services.poe2db` (desligado sem essas
  opções). No app, o host passa a chave `poe2db` da configuração e o segredo `firecrawl.apiKey`.
- Registrado em `docs/decisoes.md` (D11, D17, D18) e `docs/README.md`.
- `content/guides/**/*.json` entrou em `build.files` do `package.json`, para os guias entrarem no conhecimento do app
  empacotado (não testado com `npm run dist`).
