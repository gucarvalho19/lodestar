# APIs oficiais da GGG para Path of Exile 2

Pesquisa feita em **2026-12-05** para o app desktop de apoio ao PoE2 (overlay, price check, economia, builds, loot filter,
campanha). Todas as páginas foram lidas nesta data; quando a fonte traz data ou versão, ela aparece na tabela de fontes.

**Legenda de status** (vale para o documento inteiro):

- **[OFICIAL-DOC]**: está na documentação de desenvolvedor da GGG, nos Termos de Uso ou num repositório da GGG.
- **[OFICIAL-NÃO-DOC]**: é servido pela GGG (domínio pathofexile.com/poecdn.com), mas não consta da documentação. A GGG não dá
  suporte a esses endpoints.
- **[COMUNIDADE]**: vem de terceiros (poe.ninja, Exiled Exchange 2, RePoE, PoB, fórum/Reddit de jogadores).
- **[OBSERVADO]**: confirmado por requisição única feita nesta pesquisa (2026-12-05), com User-Agent identificado.
- **[INFERIDO]**: conclusão minha a partir das fontes, sem texto explícito que a confirme.

## Fontes

| ID | Fonte | Data/versão |
| --- | --- | --- |
| D-IDX | https://www.pathofexile.com/developer/docs (índice, política, UA, erros, rate limits) | Página sem data; a política de macros/overlays foi reescrita na 3.30.0 (changelog de 12/11/2026) |
| D-AUTH | https://www.pathofexile.com/developer/docs/authorization | Sem data; seção OAuth 2.1 desde a 3.26.0 (11/06/2025) |
| D-REF | https://www.pathofexile.com/developer/docs/reference | Sem data; inclui itens da 3.30.0 |
| D-DATA | https://www.pathofexile.com/developer/docs/data | Sem data |
| D-CHG | https://www.pathofexile.com/developer/docs/changelog | Última entrada: 3.30.0 "Covens of Umbra", "Updated 12/11/2026" (formato DD/MM/AAAA) |
| TOS | https://www.pathofexile.com/legal/terms-of-use-and-privacy-policy | Termos sem data visível; Política de Privacidade "Last Updated: October 2024" |
| IF | https://www.pathofexile.com/item-filter/about | Sem data |
| GH-T2 | https://github.com/grindinggear/poe2-skilltree-export | Último commit "0.5.5" em 2026-09-04 |
| GH-T1 | https://github.com/grindinggear/skilltree-export, https://github.com/grindinggear/atlastree-export | Push em 2026-11-12 e 2026-11-18 (PoE1) |
| F-LISA | https://www.pathofexile.com/forum/view-thread/4007550 (resposta de Lisa_GGG, staff) | 2026-09-22 |
| F-REG | https://www.pathofexile.com/forum/view-thread/4019887 (jogadores, sem resposta da staff) | 2026-11-25 |
| F-BAN | https://www.pathofexile.com/forum/view-thread/3777565 (relato de jogador) | 2025-05-05 |
| F-OVL | https://www.pathofexile.com/forum/view-thread/3870116 (opinião de jogador, não da staff) | 2025-10-30 |
| NINJA | https://poe.ninja/docs/api | Sem data, lida em 2026-12-05 |
| EE2 | https://github.com/Kvan7/Exiled-Exchange-2 e FAQ https://kvan7.github.io/Exiled-Exchange-2/faq | v0.16.3 (2026-09-06), licença MIT |
| EE2-SRC | https://github.com/Kvan7/Exiled-Exchange-2/blob/dev/renderer/src/web/price-check/trade/pathofexile-trade.ts, `.../pathofexile-bulk.ts`, `.../renderer/src/web/background/TradeData.ts` | branch `dev` em 2026-12-05 |
| REPOE | https://github.com/repoe-fork/RePoE e https://repoe-fork.github.io/poe2 | Código MIT; export PoE1 na versão 3.30.0.6 |
| POB2 | https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2 | Push em 2026-12-04; LICENSE.md MIT |
| DATSCHEMA | https://github.com/poe-tool-dev/dat-schema | MIT; push em 2026-11-29 |
| POEDB | https://poedb.tw/us/Developer_API | Sem data |
| RD-2018 | https://www.reddit.com/r/pathofexiledev/comments/7xw0cl/ | 2018; só o trecho do buscador foi lido (Reddit bloqueou o scraping) |
| OBS | Testes próprios: `GET /api/trade2/data/*`, `POST /api/trade2/search/poe2/Standard`, `GET /api/trade2/fetch/...`, `GET https://web.poecdn.com/api/currency-exchange/poe2`, `GET https://api.pathofexile.com/league?realm=poe2` | 2026-12-05 |
| OBS-CX | Testes próprios da fase 1 da D10: `GET https://web.poecdn.com/api/currency-exchange/poe2/<id>` só das horas 13:00, 14:00 e 15:00 UTC de 2026-12-07 (poucos pedidos, sem varrer o histórico; a de 15:00 de novo às 16:06), com o UA do app; depois, as 24 horas que o app baixou no teste em dev | 2026-12-07 |

---

## Resumo executivo

1. **O cadastro de novos apps OAuth está fechado.** A página oficial diz "We are currently unable to process new
   applications" (D-IDX), e a staff confirmou em 2026-09-22 que a seção da documentação vai mudar quando reabrir (F-LISA).
   Sem um client registrado, nenhum endpoint de `api.pathofexile.com` funciona: sem token a resposta é `401` com
   `{"error":{"code":8,"message":"Unauthorized"}}` (OBS).
2. **Um app desktop tem de ser *public client*:** Authorization Code + PKCE (S256), redirect de loopback
   (ex.: `http://127.0.0.1:8080/callback`), apenas scopes `account:*` e nenhum `service:*`. O access token dura 10 h e o
   refresh token 7 dias. O rate limit é compartilhado com todos os outros public clients, e o usuário vê um aviso de
   autenticidade ao autorizar (D-AUTH).
3. **O que existe oficialmente para PoE2 (realm `poe2`):** perfil, ligas da conta, lista e detalhe de personagens (equipamento,
   gemas/skills, jewels, passivas; o inventário saiu na 3.27.0), filtros de item da conta (ler, criar e atualizar com
   `realm: poe2`), ligas e ladder (top 1000; só com `service:*`, ou seja, confidential client com backend), e o **histórico
   da Currency Exchange**, público e sem autenticação, em `https://web.poecdn.com/api/currency-exchange/poe2`, em digests
   por hora e sem dados da hora corrente (D-REF, D-CHG).
4. **O que não existe para PoE2:** stash da conta, Public Stash API (PSAPI), league accounts, guild stash, PvP e event
   ladder, que são todos "PoE1 only" (D-REF). Também não há API de preços de itens, nem de mods/stats/bases, nem dados de
   jogo além da árvore passiva (D-DATA).
5. **Export oficial de dados:** só a árvore passiva do PoE2 (`grindinggear/poe2-skilltree-export`: `data.json` mais
   spritesheets `.webp`, último commit "0.5.5" em 2026-09-04, **sem arquivo de licença**) (GH-T2, D-DATA). O formato da URL
   da árvore (versão 7) está documentado (D-REF).
6. **O site de trade (`/api/trade2/...`) é [OFICIAL-NÃO-DOC].** A GGG diz que só suporta o que está na referência e nos data
   exports, que pedidos de acesso a outras APIs internas serão negados, e que fazer engenharia reversa de endpoints fora da
   documentação viola os Termos, seção 7(i) (D-IDX). Ainda assim os endpoints respondem a clientes anônimos, com rate limit
   por IP (OBS), e ferramentas da comunidade os usam há anos (EE2). Usá-los é risco, não permissão.
7. **Regras para ferramentas (texto oficial atualizado na 3.30.0):** cada macro é disparada manualmente, tem uma função fixa
   e faz uma única ação no jogo. Ler tela, clipboard ou logs exige que o usuário saiba o que o app faz, e tela e clipboard só
   podem ser lidos uma vez por tecla pressionada. Apps que interagem com o jogo ou com os arquivos do jogo levam a
   encerramento imediato da conta. A GGG não permite uso comercial da sua propriedade intelectual, e o app precisa exibir o
   aviso de não afiliação (D-IDX).
8. **User-Agent obrigatório:** `User-Agent: OAuth {clientId}/{version} (contact: {contact}) ...` (D-IDX).

---

## Tabela-mestra de endpoints

Os endpoints da API oficial ficam em `https://api.pathofexile.com` (D-REF). A coluna "realm poe2?" indica se a referência
aceita `poe2`. A coluna "Uso no app" é minha proposta [INFERIDO].

| Endpoint | Método | Scope | Realm poe2? | Uso no app | Fonte / status |
| --- | --- | --- | --- | --- | --- |
| `/profile` | GET | `account:profile` | n/a (conta) | Nome/UUID da conta logada | D-REF [OFICIAL-DOC] |
| `/account/leagues[/<realm>]` → `/account/leagues/poe2` | GET | `account:leagues` | **Sim** (marcado como habilitado na 3.30.0) | Seletor de liga sem backend (alternativa ao `/league`, que exige `service:*`) | D-REF, D-CHG [OFICIAL-DOC] |
| `/character[/<realm>]` → `/character/poe2` | GET | `account:characters` | **Sim** (desde 0.1.1g) | Lista de personagens (classe, liga, nível) | D-REF, D-CHG [OFICIAL-DOC] |
| `/character[/<realm>]/<name>` → `/character/poe2/<name>` | GET | `account:characters` | **Sim** | Importar build: `equipment`, `skills` (só PoE2), `jewels`, `passives` (`hashes`, `specialisations` `set1..set3`, `quest_stats`). **Sem inventário** desde a 3.27.0 | D-REF, D-CHG [OFICIAL-DOC] |
| `/item-filter` | GET | `account:item_filter` | Sim (campo `realm` do filtro) | Listar os filtros online da conta | D-REF [OFICIAL-DOC] |
| `/item-filter/<id>` | GET | `account:item_filter` | Sim | Ler o conteúdo e a validação de um filtro | D-REF [OFICIAL-DOC] |
| `/item-filter` (`?validate=true`) | POST | `account:item_filter` | **Sim** (`realm: "poe2"`, desde 0.1.1) | Loot filter: criar filtro na conta sem gravar arquivo local | D-REF, D-CHG [OFICIAL-DOC] |
| `/item-filter/<id>` (`?validate=true`) | POST | `account:item_filter` | **Sim** | Atualização parcial; pode devolver `202` com erro "Accepted" | D-REF [OFICIAL-DOC] |
| `/league?realm=poe2&type=main\|event&limit&offset` | GET | `service:leagues` | **Sim** (desde 0.2.0) | Ligas atuais, via backend | D-REF, D-CHG [OFICIAL-DOC] |
| `/league/<league>?realm=poe2` | GET | `service:leagues` | Sim | Detalhe de uma liga | D-REF [OFICIAL-DOC] |
| `/league/<league>/ladder?realm=poe2&limit&offset` | GET | `service:leagues:ladder` | **Sim, top 1000** (desde 0.5.0); `sort` é só PoE1 | Ladder/meta, via backend | D-REF, D-CHG [OFICIAL-DOC] |
| `/league/<league>/event-ladder` | GET | `service:leagues:ladder` | **Não** (PoE1 only) | — | D-REF |
| `/pvp-match`, `/pvp-match/<match>`, `/pvp-match/<match>/ladder` | GET | `service:pvp_matches[:ladder]` | **Não** (PoE1 only) | — | D-REF |
| `/stash[/<realm>]/<league>[/<stash_id>[/<substash_id>]]` | GET | `account:stashes` | **Não** (PoE1 only; realm aceita só `xbox`/`sony`) | — (impede precificar o stash do PoE2 pela via oficial) | D-REF |
| `/league-account[/<realm>]/<league>` | GET | `account:league_accounts` | **Não** (PoE1 only) | — | D-REF |
| `/guild[/<realm>]/stash/<league>[/...]` | GET | `account:guild:stashes` (só por pedido especial) | **Não** (PoE1 only) | — | D-REF, D-CHG |
| `/public-stash-tabs[/<realm>]?id=` | GET | `service:psapi` | **Não** (PoE1 only) | — (não há stream de listagens para indexar preços do PoE2) | D-REF |
| `https://web.poecdn.com/api/currency-exchange/poe2[/<id>]` | GET | **Nenhum** (público via CDN) | **Sim** | Economia: histórico por hora de volume, estoque e razões de cada par de moedas. **Usado na aba Economia (D10)** | D-REF, D-CHG (3.29.0) [OFICIAL-DOC]. **[OBSERVADO 2026-12-07]** (OBS-CX): `<id>` = unix do início da hora; hora fechada `200` (~1,6 MB, ~1.900 mercados), hora aberta `404`, digest publicado 3 a 5 min depois da hora (3:18, 4:13 e 5:09); sem `X-Rate-Limit-*` (ver §2) |
| `/oauth/authorize`, `/oauth/token` (em `www.pathofexile.com`) | GET/POST | — | n/a | Login OAuth (PKCE) e refresh | D-AUTH [OFICIAL-DOC] |
| `/oauth/token/revoke` | POST | `oauth:revoke` | n/a | Logout / revogar token | D-AUTH [OFICIAL-DOC] |
| `/oauth/token/introspect` | POST | `oauth:introspect` | n/a | Checar token | D-AUTH [OFICIAL-DOC] |
| `https://www.pathofexile.com/api/trade2/data/leagues\|items\|stats\|static\|filters` | GET | Nenhum | Sim | Dicionários de stats e itens do trade, ligas atuais | [OFICIAL-NÃO-DOC]; `200` com cache do Cloudflare (OBS); usado por EE2 (EE2-SRC) |
| `https://www.pathofexile.com/api/trade2/search/poe2/<league>` | POST | Nenhum (anônimo funcionou) | Sim | Price check (busca) | [OFICIAL-NÃO-DOC]; `200` anônimo, política `trade-search-request-limit` (OBS); EE2-SRC |
| `https://www.pathofexile.com/api/trade2/fetch/<ids>?query=<id>` | GET | Nenhum | Sim | Detalhe das listagens encontradas | [OFICIAL-NÃO-DOC]; política `trade-fetch-request-limit` (OBS); EE2-SRC |
| `https://www.pathofexile.com/api/trade2/exchange/poe2/<league>` | POST | Nenhum | Sim | Cotação bulk de moedas | [COMUNIDADE] (EE2-SRC, `pathofexile-bulk.ts`); **não testado** |

Notas:

- A referência abre com o aviso "**There are currently limited APIs that return PoE2 game information.**" (D-REF).
- O changelog 0.3.0 (27/08/2025) criou o endpoint da Currency Exchange com o scope `service:cxapi`. Na 3.29.0 (21/07/2026) ele
  passou a ser público: "Use the CDN API to load cached copies of the data" (D-CHG). A referência atual só documenta a URL do
  CDN, mas a página de autorização ainda lista `service:cxapi` e diz que a API "can also be accessed publicly" (D-AUTH). Não
  encontrei o path autenticado atual em `api.pathofexile.com` documentado (ver Incertezas).

---

## 1. Programa de desenvolvedor (OAuth)

### 1.1 Registro do app

- **Status atual: fechado.** "Registering your Application — **We are currently unable to process new applications.** You
  can manage applications owned by your account by visiting the Manage applications link in your profile." (D-IDX).
- A staff confirmou: "Unfortunately, we are currently unable to process new applications. If that changes the 'Registering
  your Application' area in the Developer Docs will reflect this." (Lisa_GGG, 2026-09-22, F-LISA). [OFICIAL]
- Antes de se registrar, a GGG pede que o desenvolvedor entenda OAuth, os tipos de client, os grant types e os scopes
  (D-IDX, "Getting Started").
- Segundo um jogador, "Applications are sent via a dedicated email address" (F-REG, 2026-11-25). [COMUNIDADE] O endereço
  não aparece na documentação atual e não foi confirmado.
- Regras do cadastro: "One product per registered application"; "Don't include any application keys or credentials in your
  code"; "Don't embed keys or credentials in a distributed binary" (D-IDX).
- O scope `account:guild:stashes` é "on special request" (D-REF), e a GGG "will only grant this to a limited amount of
  applications" (D-CHG 3.25.0).

### 1.2 Tipos de client

| | Confidential | Public (desktop) |
| --- | --- | --- |
| Para quem | App com servidor seguro do dono. "The vast majority of applications should use a Confidential Client." | "an application that runs on the user's desktop" |
| Grants | Qualquer um dos disponíveis | **Só** Authorization Code com PKCE |
| Redirect URI | HTTPS em domínio registrado do dono. "We cannot accept IP addresses or localhost domains even for in-development projects." | **Deve** ser local, ex.: `http://127.0.0.1:8080/callback` |
| Scopes `service:*` | Sim (com `client_credentials`) | **Não** ("Cannot use any `service:*` scopes") |
| Access token | 28 dias | **10 horas** |
| Refresh token | 90 dias | **7 dias** |
| Rate limit | "Usually have individual rate-limits per client" | "**shared rate-limits between all other public clients**" |
| Aviso ao usuário | — | "Display a warning message to the end user when authorizing; stating that the authenticity of the request is unverifiable." |

Fonte: D-AUTH. A documentação geral confirma que um app executável que roda separado do jogo "must use a public OAuth client
if interacting with our APIs" (D-IDX).

### 1.3 Fluxo Authorization Code + PKCE (D-AUTH)

1. Gerar um `code_verifier` com pelo menos 32 bytes de entropia (RFC 7636 §4.1). O `code_challenge` é o base64url do SHA-256
   do verifier.
2. Enviar o usuário para `https://www.pathofexile.com/oauth/authorize?client_id=…&response_type=code&scope=<lista separada por
   espaço>&state=…&redirect_uri=…&code_challenge=…&code_challenge_method=S256`. O método **tem de** ser `S256`.
3. Conferir se o `state` que volta é o mesmo que foi enviado.
4. Trocar o code em `POST https://www.pathofexile.com/oauth/token` (`application/x-www-form-urlencoded`) com `client_id`,
   `client_secret` (se houver), `grant_type=authorization_code`, `code`, `redirect_uri`, `scope` e `code_verifier`. **O code
   expira em 30 segundos.**
5. A resposta traz `access_token`, `expires_in`, `token_type: bearer`, `scope`, `username`, `sub` (UUID) e
   `refresh_token`.
6. Nas chamadas, usar `Authorization: Bearer <token>`. A API devolve `401` para token expirado ou revogado e `403` para scope
   insuficiente.

**Refresh** (D-AUTH): `grant_type=refresh_token`. O token usado expira na hora, e o novo "will inherit the expiry time of the
used token". Não há como estender a validade, então no public client o usuário volta a logar no máximo a cada 7 dias.
[INFERIDO, a partir dessas duas regras]

**Armazenamento** (D-AUTH): "Refresh tokens must always be stored in a secure manner server-side. If your application flow
does not allow for this then refresh tokens can be turned off for your application". Para um desktop sem backend há uma
tensão aqui: na prática o refresh fica criptografado no cliente (DPAPI) ou é desligado. Confirmar com a GGG no cadastro.
[INFERIDO]

**Client credentials** (só confidential): token sem expiração, com a identidade do dono do app. "It is *extremely* important
that you keep your client credentials a secret." (D-AUTH).

O usuário pode revisar e revogar tokens em https://www.pathofexile.com/my-account/applications (D-AUTH).

### 1.4 Scopes existentes (D-AUTH) e validade no PoE2 (D-REF)

| Scope | Descrição oficial | Public client? | Vale para `poe2`? |
| --- | --- | --- | --- |
| `account:profile` | "basic profile information" | Sim | Sim (sem realm) |
| `account:leagues` | "available leagues (including private leagues)" | Sim | **Sim** |
| `account:characters` | "characters and inventories" | Sim | **Sim** (sem inventário desde a 3.27.0) |
| `account:stashes` | "stashes and items" | Sim | **Não** (PoE1 only) |
| `account:league_accounts` | "allocated atlas passives" | Sim | **Não** |
| `account:item_filter` | "managing the account's item filters" | Sim | **Sim** |
| `account:guild:stashes` | (pedido especial) | ? | **Não** |
| `service:leagues` | "fetching leagues" | **Não** | **Sim** |
| `service:leagues:ladder` | "fetching league ladders" | **Não** | **Sim** (top 1000) |
| `service:pvp_matches` / `service:pvp_matches:ladder` | PvP | **Não** | **Não** |
| `service:psapi` | Public Stash API | **Não** | **Não** |
| `service:cxapi` | Currency Exchange API ("can also be accessed publicly") | **Não** | Sim, mas o caminho público dispensa o scope |
| `oauth:revoke`, `oauth:introspect` | Endpoints de token | ? | n/a |

### 1.5 Restrições gerais a apps de terceiros (D-IDX)

- "We reserve the right to remove access to any or all of our APIs and services without notice at our discretion."
- "We make no guarantee of website uptime, or that API endpoints will remain available indefinitely."
- "Ordinarily we only allow the creation of applications that run completely separate from the game." Sobre executáveis: "We
  don't encourage players to download or run 'tools' on their machine". A GGG considera um site a opção mais segura.
- Executáveis independentes do jogo: "While not encouraged, these are permitted."
- "Depending on your use case, you must also respect the privacy of players who grant you access to their personal data."

---

## 2. Endpoints da API: detalhes de resposta

A tabela-mestra traz paths, métodos e scopes. Abaixo, o formato resumido das respostas (todas de D-REF).

- **Profile**: `{uuid, name, locale?, twitch?: {name}}`.
- **Account Leagues**: `{leagues: League[]}`. **League**: `id`, `realm?`, `name?`, `description?`, `category?{id,current?}`,
  `rules?[{id,name,description?}]` (ex.: `Hardcore`, `NoParties` = SSF), `registerAt?`, `startAt?`, `endAt?`, flags de evento.
- **List Characters**: `{characters: Character[]}`. **Get Character**: `{character: Character?}`. Campos de **Character**:
  `id` (hex de 64), `name`, `realm`, `class`, `league?`, `level`, `experience`, `expired?`, `deleted?`, `current?`,
  `equipment?: Item[]`, `skills?: Item[]` (**PoE2 only**), `jewels?: Item[]`, `passives?{hashes[], specialisations{set1,set2,set3}
  (PoE2), skill_overrides, jewel_data, quest_stats[] (PoE2)}`, `metadata?{version}` (versão do jogo no realm). O campo
  `inventory` é PoE1 only: "The PoE2 Character endpoint will no longer return inventory (unequipped) items." (D-CHG 3.27.0).
- **Item** (resumo dos campos do PoE2): `realm?` ("always `poe2` if present"), `name`, `typeLine`, `baseType`, `rarity`, `ilvl`,
  `identified`, `corrupted?`, `doubleCorrupted?`, `sanctified?`, `desecrated?`, `mutated?` (Vaal Uniques no PoE2),
  `properties`, `requirements`, `weaponRequirements`, `supportGemRequirements`, `grantedSkills`, `implicitMods`/`explicitMods`
  como `ItemMod{description, flags{fractured,crafted,desecrated,...}}` (mudou na 3.29.0), `runeMods`, `bondedMods`,
  `enchantMods`, `sockets[{group,type: gem|jewel|rune, item: emerald|...|soulcore|...|supportgem}]`, `socketedItems`,
  `gemSockets`, `gemTabs`/`gemBackground`/`gemSkill`, `icon` (URL), `socketedIcon`, `frameTypeId` (`frameType` está
  depreciado), `x`/`y`/`inventoryId`.
- **Item Filters**: GET devolve `{filters: ItemFilter[]}` (sem `filter` nem `validation` na listagem). **ItemFilter**: `id`,
  `filter_name`, `realm`, `description`, `version`, `type` (`Normal`|`Ruthless`), `public?`, `filter?` (texto),
  `validation?{valid, version?, validated?}`. Corpo do POST: `filter_name`, `realm` (`pc|xbox|sony|poe2`), `description?`,
  `version?`, `type?`, `public?`, `filter`. "A public filter cannot be made private again." A sintaxe dos filtros está em IF,
  que marca condições exclusivas do PoE2 como `WaystoneTier`, `IsVaalUnique`, `HasVaalUniqueMod` e `AlwaysShow`.
- **League (service)**: `{leagues: League[]}` (`limit` máximo de 50) ou `{league: League?}`.
- **Ladder**: `{league, ladder{total, cached_since?, entries: LadderEntry[]}}`, com `limit` padrão de 20 e máximo de 500.
  "Each ladder only contains ... the top 1000 entries for PoE2." **LadderEntry**: `rank`, `dead?`, `retired?`, `ineligible?`,
  `public?`, `character{id,name,level,class,time?,score?,progress?,experience?}`, `account?{name, realm?, guild?, challenges?,
  twitch?}`. A ladder não traz itens nem árvore.
- **Currency Exchange (público)**: `{next_change_id: uint (unix truncado na hora), markets: [{league, market_id
  ("Metadata/...|Metadata/..."), market_pair[], volume_traded{}, lowest_stock{}, highest_stock{}, lowest_ratio{},
  highest_ratio{}}]}`. Regras da referência: "If the `next_change_id` is the same unix timestamp as the one you passed in, then you
  have reached the current end of the stream. You should wait until the next hourly boundary"; "purely historical and that
  there isn't any way to get data from the current hour"; "we may, at a later date, remove old history entries". Quando o
  `id` é omitido, "first hour of history is assumed". **[OBSERVADO]** `GET .../currency-exchange/poe2` sem id devolveu
  `{"next_change_id":1733515200,"markets":[]}` (2024-12-06 20:00 UTC, perto do lançamento do Early Access) com
  `Cache-Control: max-age=30354831`. Ou seja, as horas passadas são imutáveis e o app pode guardá-las em cache para sempre.
  [INFERIDO]
  **[OBSERVADO 2026-12-07]** (OBS-CX, fase 1 da D10):
  - **Semântica do id:** `GET .../poe2/<X>` com `X` = unix do início de uma hora devolve as trocas de `[X, X+1h)` com
    `next_change_id = X+3600`. Pedido às 15:31 UTC: `X` = 13:00 UTC (duas horas antes) deu `200`, 1.886 mercados,
    `next_change_id` = 14:00; `X` = 14:00 UTC (hora anterior) deu `200`, 1.927 mercados, `next_change_id` = 15:00;
    `X` = 15:00 UTC (hora ainda aberta) deu **`404`** com `{"next_change_id":1796655600,"markets":[]}` (o próprio `X`) e
    `Cache-Control: max-age=31536000`. Ou seja, o "fim do stream" da referência vem como 404, e esse 404 também diz para
    guardar em cache por um ano; o cliente precisa pedir sem cache HTTP (`no-store`) ou nunca pedir a hora aberta.
  - **Quando sai:** a hora de 13:00 tem `Expires` de 2027-12-07 14:04:13 e a de 14:00, 15:03:18. Se o `Expires` é a
    publicação mais um ano [INFERIDO: o 404 recém-gerado tem `max-age` de exatamente um ano], elas saíram 4 min 13 s e
    3 min 18 s depois de fechar. A hora mais nova se calcula pelo relógio (`hora_cheia(agora − margem) − 1 h`), sem andar
    pelo histórico.
  - **O 404 não fica preso:** a hora de 15:00, que deu 404 às 15:31, deu `200` às 16:06:46 (1.856 mercados,
    `next_change_id` = 16:00, `Akamai-Cache-Status: Miss from child, Hit from parent`, `Expires` 2027-12-07 16:05:09, ou
    seja, publicada 5 min 9 s depois de fechar). Apesar do `max-age` de um ano, o CDN não guardou o 404.
  - **Tamanho:** 1,53 a 1,59 MB por hora (JSON, todas as ligas); com `Content-Encoding: gzip` a transferência foi de 89 KB. Na hora de 14:00:
    Forbidden Rites 1.070 mercados, Runes of Aldur 532, Standard 262, HC Forbidden Rites 53, HC Runes of Aldur 7, Hardcore 1
    e uma liga privada (PL) com 2. Cerca de 500 mercados por hora têm volume zero (só estoque). 545 a 582 itens distintos,
    todos com caminho `Metadata/Items/...` (moedas, núcleos e ídolos, gemas, fragmentos, chaves).
  - **Campos:** `market_id` = `"A|B"`; `market_pair` = `[A, B]` (a ordem não é alfabética); `volume_traded`,
    `lowest_stock`, `highest_stock`, `lowest_ratio`, `highest_ratio` são objetos `{A: n, B: n}` com inteiros. As razões são
    pares inteiros como no jogo (ex.: `{Divine: 1, Exalted: 477}`); mercado sem troca tem razão `0:0`. Não há preço médio.
  - **Cabeçalhos:** `Cache-Control`/`Expires` (acima), `Akamai-Cache-Status`. **Nenhum `X-Rate-Limit-*` nem `Retry-After`.**
  - **Nomes:** o digest não traz nome nem ícone. Todos os ids das duas horas têm nome no export `base_items` do RePoE
    (REPOE); 8 deles não aparecem nos dados estáticos do trade [INFERIDO: itens novos]. Ver D10.
- **Passive Skill Tree URL v7** (PoE2, desde 0.5.0): base64url de `uint32 version=7, uint8 class, uint8 ascendancy, uint16 n,
  data[n]`. Cada `data` é `uint16 node hash, uint16 flags, ?uint8 weapon set (flags&1), ?uint16 skill override hash (flags&2)`.
  Exemplo: `https://pathofexile2.com/game/passive-skill-tree/AAAABwoAAAXO9AAArTcAAjpP1-wAAjpPNGMAAjpPvEYAAA==` (D-REF).
- **Guild**, **PvP**: PoE1 only, sem uso para o app.

---

## 3. Rate limits (D-IDX)

- "These limits are dynamic and can change at any time". O app deve ler os headers a cada resposta, não fixar números.
- Headers:
  - `X-Rate-Limit-Policy`: nome da política. Endpoints diferentes podem compartilhar a mesma política.
  - `X-Rate-Limit-Rules`: regras aplicáveis, separadas por vírgula. "Common rules are: ip, account, and client."
  - `X-Rate-Limit-{rule}`: lista de `max_hits:período_s:restrição_s`.
  - `X-Rate-Limit-{rule}-State`: lista de `hits_atuais:período_s:restrição_ativa_s` (0 quando não há restrição).
  - `Retry-After`: segundos até o limite expirar (vem com o `429`).
- Exemplo oficial: `X-Rate-Limit-Policy: ladder-view`, `X-Rate-Limit-Rules: client`, `X-Rate-Limit-Client: 10:5:10`,
  `X-Rate-Limit-Client-State: 11:5:10`, `Retry-After: 10`.
- **Limite de requisições inválidas:** "Applications (and users) that make too many invalid requests in a short period of time
  will be restricted". Todo `4xx` conta como inválido, incluindo `401`, `403` e `429`. "Reasonable attempts **must** be made
  in order to avoid passing the threshold."
- **Penalidade:** "Exceeding these limits frequently will result in your application access being revoked." Os Termos, cláusula
  22, acrescentam: "you must comply with the Website API call limits ... and not attempt to circumvent those limits" (TOS).
- O public client divide o rate limit com todos os outros public clients (D-AUTH), então a margem por usuário é
  imprevisível. [INFERIDO]
- Erros: JSON `{"error":{"code":N,"message":"..."}}`. A decisão deve se basear no `code`, porque a mensagem pode mudar. Códigos:
  0 Accepted, 1 Resource not found, 2 Invalid query, 3 Rate limit exceeded, 4 Internal error, 5 Unexpected content type,
  6 Forbidden, 7 Temporarily Unavailable, 8 Unauthorized, 9 Method not allowed, 10 Unprocessable Entity. Os endpoints OAuth
  devolvem erros no formato da RFC (D-IDX, D-AUTH).
- **[OBSERVADO] Limites do trade2 (não documentado), anônimo, por IP, em 2026-12-05:**
  - Busca: `X-Rate-Limit-Policy: trade-search-request-limit`, `X-Rate-Limit-Ip: 5:10:60,15:60:300,30:300:1800,600:21600:3600`.
  - Fetch: `trade-fetch-request-limit`, `X-Rate-Limit-Ip: 12:4:10,16:12:300,50:300:300,1000:21600:1800`.
  - Os headers vêm em `Access-Control-Expose-Headers`. Os valores servem só como referência e podem mudar.

---

## 4. Política de User-Agent (D-IDX)

> "Any application that interacts with our API must set an identifiable User Agent header prefixed using the following format:
> `User-Agent: OAuth {$clientId}/{$version} (contact: {$contact}) ...`"
> Exemplo: `User-Agent: OAuth mypoeapp/1.0.0 (contact: mypoeapp@gmail.com) SomeOptionalThingHere`

- O prefixo `OAuth {clientId}` pressupõe um client registrado. Enquanto o app não tiver client, o formato correto para
  endpoints não OAuth (CDN, poe.ninja) não está definido. Ver Incertezas.
- O poe.ninja também pede "a descriptive User-Agent that identifies your app and a contact" (NINJA).

---

## 5. Site de trade (`pathofexile.com/api/trade2/...`)

**Status: [OFICIAL-NÃO-DOC], sem suporte e com risco pelos Termos.**

O que a GGG diz oficialmente:

- "We can only support resources defined in our API Reference or listed in our Data Exports. Requests for access to any other
  internal website APIs or in-game resources will be denied. It is against our Terms of Use (section 7i) to reverse-engineer
  endpoints outside of this documentation." (D-IDX). O trade não aparece na referência (D-REF).
- Termos, cláusula 7: proíbe, "without the prior written approval of Grinding Gear Games", (c) "Utilise any automated software
  or 'bots' in relation to your access or use of the Website...", (f) "Use any data gathering and extraction tools or software
  to extract information from the Website..." e (i) "Reverse engineer ... or seek to establish the technical processes,
  operations and communication protocols of the Website ... including ... by reference to the input or output" (TOS).
- Termos, cláusula 23: permite negociar Virtual Items "using the in-game trading mechanisms provided by Grinding Gear Games and
  through use of official Grinding Gear Games Website APIs" (TOS). O site de trade é oficial, mas sua API não está entre as
  "Website APIs" documentadas. [INFERIDO]
- **POESESSID:** a documentação de desenvolvedor não menciona esse cookie. Os Termos, cláusula 16, dizem: "You must keep all
  password and login information associated with your Member Account confidential and not disclose such information to any
  third-party or allow a third-party access to your Member Account without first obtaining Grinding Gear Games' written
  consent." (TOS). Pedir ao usuário que cole o cookie de sessão no app entra em conflito com essa cláusula. [INFERIDO]
- Um comentário de 2018 citado por buscadores diz: "these APIs are not officially supported for third-party use and can be
  changed or restricted at any time" (RD-2018). Não consegui abrir a thread para confirmar quem escreveu. [COMUNIDADE, autoria
  não verificada]

O que se observa e o que a comunidade faz:

- `GET /api/trade2/data/leagues|items|stats|static|filters` respondem `200` sem login, com `cf-cache-status: HIT` (OBS). Em
  2026-12-05, `data/leagues` listava `Forbidden Rites`, `HC Forbidden Rites`, `Runes of Aldur`, `HC Runes of Aldur`,
  `Standard` e `Hardcore`, todas com `realm: poe2` (OBS).
- `POST /api/trade2/search/poe2/Standard` respondeu `200` **sem POESESSID**, com rate limit por IP (OBS).
- O Exiled Exchange 2 (fork do Awakened PoE Trade, MIT) usa `/api/trade2/search/<leagueId>`, `/api/trade2/fetch/<ids>?query=<id>`,
  `/api/trade2/exchange/<leagueId>`, `/api/trade2/data/stats` e `/api/trade2/data/items` (EE2-SRC). Ele lê o item do clipboard
  depois de um `Ctrl+C` (FAQ do EE2) e só pede login no navegador embutido para ligas privadas: "Do Private Leagues work? Yes,
  but you will need to sign in via the builtin browser." (EE2).
- A FAQ do EE2 diz: "There are no approved apps created by community." (EE2) [COMUNIDADE]
- Há relato de banimento associado ao EE2, provavelmente por excesso de requisições, mas sem confirmação da GGG (F-BAN,
  2025-05-05). [COMUNIDADE, anedótico]
- O POEDB documenta a "Official Trade API (POESESSID)" (POEDB). [COMUNIDADE]

---

## 6. Exports de dados oficiais e assets

- **Política geral:** "We do not officially provide access to any in-game data outside of our supported APIs. The exception
  to this is the Passive trees which you can find below." (D-DATA)
- **Árvore passiva do PoE2:** https://github.com/grindinggear/poe2-skilltree-export (D-DATA, GH-T2).
  - Conteúdo: `README.md` (só aponta para a documentação OAuth), `data.json` (cerca de 5,1 MB) e `assets/` com spritesheets
    `.webp` e um `.json` de coordenadas para cada um (fundos por classe: druid, huntress, mercenary, monk, ranger, sorceress,
    warrior, witch; frame, group-background, jewel, jewel-radius, line, mastery-effect, skills, skills-disabled). [OBSERVADO]
  - Chaves de topo do `data.json`: `tree` ("Default"), `classes` (12: Marauder, Witch, Ranger, Duelist, Shadow, Templar,
    Warrior, Sorceress, Huntress, Mercenary, Monk, Druid), `groups` (1623), `nodes` (5153), `edges` (6076), `skillOverrides` (80),
    `jewelSlots` (31), `min_x/min_y/max_x/max_y`. [OBSERVADO no commit 0.5.5]
  - Versões: commits "0.5.0 Preview 2" (2026-05-28), "0.5.1", "0.5.2", "0.5.4" e "0.5.5" (2026-09-04). [OBSERVADO]
  - **Licença: o repositório não tem arquivo LICENSE** (GitHub informa `license: null`). Valem os Termos: direitos da GGG
    (cláusula 4) e licença pessoal e não comercial (cláusula 6) (TOS).
  - Os tipos `PassiveNode` e `PassiveGroup` estão em D-REF. O README do export do PoE1 (GH-T1) traz notas de formato, como
    orbits e group backgrounds.
- **PoE1:** `grindinggear/skilltree-export` e `grindinggear/atlastree-export` (D-DATA). O PoE2 não tem export do atlas.
- **Ícones/CDN (`web.poecdn.com`):** os objetos `Item` trazem `icon` e `socketedIcon` como URLs de imagem (D-REF). **Não
  encontrei termos específicos para uso de assets ou para o CDN.** Nesse caso valem os Termos: 4 (a GGG detém "all graphics,
  logos, text, images"), 6 (licença pessoal e não comercial) e 7(a) (proíbe reproduzir ou distribuir "any part of the Website,
  Materials or Services" sem aprovação). Também vale a política: "we cannot allow our Intellectual Property to be used to
  generate commercial revenue. This includes ... copying our assets to make other games." (D-IDX). Exibir o ícone pela URL
  que a própria API devolve é o uso de menor risco. Redistribuir o pacote de imagens dentro do app é de maior risco.
  [INFERIDO]
- **Currency Exchange no CDN:** "Use the CDN API to load cached copies of the data." (D-CHG 3.29.0)

---

## 7. Regras para ferramentas de terceiros (texto oficial)

A fonte é D-IDX, "API Policies and Third-Party Requirements". A redação foi atualizada na 3.30.0 ("Updated the Policy wording
around macros and overlays to be clearer about when they apply", D-CHG, 12/11/2026).

**Executáveis que rodam separados do jogo:** "While not encouraged, these are permitted. They must use a public OAuth client if
interacting with our APIs."

**Macros:**
> "Automation of key-strokes (or other inputs) that affect the game in any way **must** follow our macro rules:
> - Macros must be invoked manually by the user (automated invocations such as but not limited to: timers, reacting to file
>   changes, or from reading the screen are not allowed).
> - Each macro invocation must have one set function (it cannot cycle between actions).
> - The resulting function may only perform one action that interacts with the game (sending a single chat message or command
>   counts as one action)."

**Overlays e leitura de tela, clipboard e logs:**
> "Apps that use information sourced from the screen, the clipboard, or the game's logs **must** follow our overlay rules:
> - You may only read this information as long as the user is aware of what you are doing with that data.
> - Reading from the screen or clipboard may only be performed once per manual key press."

**Consequência:** "Introducing features against these guidelines or our Terms of Use can result in account termination for you
*as well as* your users."

**Executáveis que interagem com o jogo ou com os arquivos do jogo (inclui leitura de memória e injeção):**
> "This behaviour is strictly against our Terms of Use (sections 7b, 7c, 7i). Creation or use of these type of applications will
> result in immediate account termination."

Nos Termos, as seções correspondem a 7(b) "Modify or adapt (including through third parties and third-party tools) the game
client or its data", 7(c) "automated software or 'bots'" e 7(i) engenharia reversa. A 7(e) acrescenta: "Connect to the Servers
through any software other than the authorised game client software." (TOS)

**Uso comercial / monetização:** "As a general rule, we cannot allow our Intellectual Property to be used to generate commercial
revenue. This includes creating and selling physical items, or copying our assets to make other games." (D-IDX). A licença dos
Termos é "for your own personal and non-commercial use" (TOS 6). Não achei texto oficial sobre doações ou anúncios em
ferramentas (ver Incertezas).

**Marca / aviso obrigatório:**
> "You may not present your project or tool in a way that could be construed as it being developed or officially authorised by
> Grinding Gear Games. This includes but is not limited to using our company or game logos in a way that imitates official
> platforms. Every public or widely available application should include some form of the following statement in a visible
> location: `This product isn't affiliated with or endorsed by Grinding Gear Games in any way.`" (D-IDX)

Os Termos, 7(g), proíbem ainda "meta tags or other hidden text which incorporate Grinding Gear Games' name or any of its
intellectual property including trade marks" (TOS).

**Privacidade:** "you must also respect the privacy of players who grant you access to their personal data"; "You must not
share access tokens with anyone but their owner." (D-IDX, D-AUTH)

**Interpretações da comunidade (não oficiais):** um jogador resume que overlays "cannot interact with the server in any way
(game or website)" (F-OVL). Isso é mais restritivo do que o texto oficial e não deve ser tratado como regra da GGG.
[COMUNIDADE]

---

## 8. O que NÃO existe oficialmente para PoE2, e as alternativas

| Necessidade | Oficial para PoE2? | Alternativa | Status / termos da alternativa |
| --- | --- | --- | --- |
| Preço de itens (raros, únicos) | **Não existe** | Trade2 (busca + fetch) | [OFICIAL-NÃO-DOC]; ver §5 |
| | | poe.ninja `GET /poe2/api/economy/stash/current/item/overview?league=&type=` (tipos `UniqueWeapons`, `UniqueArmours`, `UniqueAccessories`, `UniqueFlasks`, `UniqueCharms`, `UniqueJewels`, `UniqueSanctumRelics`, `UniqueTablets`, `PrecursorTablets`) | [COMUNIDADE] Superfície pública declarada pelo poe.ninja (NINJA) |
| Preço de moedas e consumíveis | Parcial: Currency Exchange, histórico por hora, sem a hora corrente (D-REF) | poe.ninja `GET /poe2/api/economy/exchange/current/overview?league=&type=` (`Currency`, `Fragments`, `Abyss`, `UncutGems`, `LineageSupportGems`, `Essences`, `SoulCores`, `Idols`, `Runes`, `Ritual`, `Expedition`, `Delirium`, `Breach`, `Verisium`), e `GET /poe2/api/economy/leagues` | [COMUNIDADE] Idem; dados do PoE2 atualizados "roughly hourly" (NINJA) |
| Stream de listagens (PSAPI) | **Não** (PoE1 only) | Nenhuma oficial | — |
| Stash da conta | **Não** (PoE1 only) | Nenhuma oficial | — |
| Itens de personagem de **outras** contas | **Não** (a API só dá acesso à conta que autorizou; a ladder não traz itens) | Builds/profiles do poe.ninja | **Proibido para terceiros:** "The builds / profiles API, and every other non-economy endpoint (character, Path of Building, authentication), are internal. They are undocumented, unsupported, and not available for third-party use" (NINJA) |
| Mods, stats, bases, gemas, traduções | **Não** (só a árvore é exportada, D-DATA) | RePoE fork (`repoe-fork.github.io/poe2`), extraído dos arquivos do jogo com PyPoE e dat-schema | [COMUNIDADE] Código MIT (REPOE, DATSCHEMA). Os **dados** são extraídos do jogo, ou seja, propriedade intelectual da GGG, e "the file formats are not final" (REPOE) |
| | | Dicionários do trade2 (`data/stats`, `data/items`, `data/static`) | [OFICIAL-NÃO-DOC] (OBS) |
| | | poe2db.tw | [COMUNIDADE] Não achei API nem termos de uso publicados |
| Cálculo de build / DPS | **Não** | Path of Building PoE2 | [COMUNIDADE] LICENSE.md MIT (POB2); o export `repoe-fork.github.io/pob-data/poe2` cita "Uniques ... hand maintained by the Path of Building team" (REPOE) |
| Ícones / arte | Só as URLs `icon` nos objetos Item e as spritesheets do export da árvore | ggpk-exposed / `image.ggpk.exposed` (citado pelo RePoE) | [COMUNIDADE] Arte da GGG (TOS 4) |
| Campanha / quests / zonas | **Não há API** | Leitura do log do cliente (`Client.txt`), que a política oficial cita como fonte permitida sob as regras de overlay (D-IDX) | O local e o formato do log não estão documentados pela GGG [INFERIDO/COMUNIDADE] |
| Loot filter | **Sim**: API `account:item_filter` (precisa de OAuth) | Arquivo `.filter` local | O arquivo local não é tratado na documentação de desenvolvedor. Ver Incertezas |
| Atlas tree do PoE2 | **Não** | — | — |

Sobre o poe.ninja, as regras relevantes são: "Desktop apps and other clients should proxy these requests through their own
backend rather than calling the endpoints directly from end-user machines"; "Responses are HTTP-cached (roughly 5 minutes,
ETag-based)"; "Clients that misbehave ... or make excessive use of the economy endpoints, will be blocked"; "There is no
versioning and no SLA"; "Don't use the API to directly replicate the site." (NINJA)

---

## Implicações para o nosso app

Esta seção é análise minha [INFERIDO], apoiada nas seções anteriores.

**Dá para usar oficialmente já, sem cadastro na GGG:**

1. **Economia de moedas:** histórico por hora da Currency Exchange em `https://web.poecdn.com/api/currency-exchange/poe2/<id>`.
   O app (ou um backend nosso) pode varrer as horas passadas e guardá-las em cache para sempre, porque o conteúdo é imutável.
   Não há dados da hora corrente, então o preço "ao vivo" exige outra fonte. **Feito na D10:** o app baixa sob demanda só as
   últimas 24 horas, ao lado do poe.ninja.
2. **Builds:** a árvore passiva oficial (`poe2-skilltree-export`), para renderizar e calcular caminhos, e o formato de URL v7,
   para gerar links do viewer oficial em `pathofexile2.com`. Atenção: o repositório não tem licença, então convém baixar em
   runtime ou no build sem redistribuir os assets, e não monetizar.
3. **Campanha:** a leitura de `Client.txt` é permitida sob as regras de overlay (o usuário precisa saber o que o app faz).
   Pela regra de macros, o app **não pode disparar input** a partir de mudanças no arquivo.

**Depende de OAuth, com cadastro hoje fechado (aprovação manual da GGG):**

4. Importar personagens (equipamento, skills, passivas) com `account:characters`.
5. Ligas da conta com `account:leagues` (dispensa backend).
6. Loot filter na conta (criar ou atualizar com `realm: poe2`, `validate=true`) com `account:item_filter`.
7. Perfil com `account:profile`.
8. Ligas e ladder com `service:*`. Isso exige **confidential client + backend nosso**; um public client não acessa esses
   scopes.

Recomendação: projetar a camada OAuth (PKCE, loopback `127.0.0.1`, refresh protegido por DPAPI, revogação, leitura dos
`X-Rate-Limit-*`, UA `OAuth <clientId>/<versão> (contact: ...)`) **atrás de uma feature flag**, e solicitar o cadastro quando a
GGG reabrir. Até lá, o app precisa funcionar sem login.

**Depende do trade ou de terceiros, com risco:**

9. **Price check de raros:** só existe via trade2 (não suportado e em tensão com os Termos 7(c), 7(f) e 7(i)) ou via
   aproximações do poe.ninja (únicos e moedas). Se usarmos trade2:
   - leitura do clipboard uma vez por tecla;
   - uma busca por ação do usuário, sem pré-busca nem polling;
   - respeito estrito aos `X-Rate-Limit-Ip*` e ao `Retry-After`;
   - UA identificado;
   - **nunca pedir POESESSID** (Termos 16).

   A alternativa de menor risco é abrir o site oficial de trade no navegador do usuário com a busca montada. O formato exato
   de link para isso não foi verificado.
10. **Únicos e moedas "ao vivo":** poe.ninja por meio de **um backend nosso com cache** (o poe.ninja pede isso
    explicitamente), com UA identificado.
11. **Dados de mods, stats e bases (regex, crafting):** RePoE/poe2db/dicionários do trade. Não são oficiais, e os dados
    pertencem à GGG. Não ler arquivos do jogo instalado em runtime: "Executable apps that interact with ... game files" levam a
    banimento.

**Exige aprovação da GGG ou é vetado:**

- Qualquer client OAuth (cadastro fechado em 2026-12-05).
- `account:guild:stashes` ("special request"), que de todo modo é só PoE1.
- Acesso oficial ao trade: "Requests for access to any other internal website APIs ... will be denied."
- Qualquer monetização baseada na propriedade intelectual da GGG: a regra geral é não.
- Obrigatório em qualquer caso: o aviso "This product isn't affiliated with or endorsed by Grinding Gear Games in any way.",
  e nada de logos da GGG que imitem plataformas oficiais.

---

## Incertezas (o que não consegui confirmar)

1. **Reabertura do cadastro OAuth:** não há data. O endereço de e-mail para pedidos não aparece na documentação atual (só um
   jogador o menciona, F-REG).
2. **Path autenticado da Currency Exchange:** a referência atual documenta só a URL pública do CDN. Não encontrei o path em
   `api.pathofexile.com` associado ao `service:cxapi`, nem se ele ainda funciona. Também não sei se o CDN tem rate limit
   (não manda `X-Rate-Limit-*`), por quanto tempo a GGG guarda o histórico ("we may ... remove old history entries") nem se o
   atraso de publicação de 3 a 5 min (três horas observadas: 3:18, 4:13 e 5:09) vale sempre. O app espera 8 min.
3. **Tipo `Character.realm`:** a referência lista só `pc`, `xbox` e `sony`, embora os endpoints aceitem `poe2`. Parece
   desatualização da documentação, mas não confirmei qual valor volta para personagens do PoE2.
4. **Duração do token:** o texto diz 28 dias para confidential, mas o exemplo de resposta mostra `expires_in: 2592000` (30 dias).
   Para public client, 10 h. Só um teste real confirmaria.
5. **Refresh token em public client:** a documentação exige guarda "server-side" ou o desligamento do refresh. Não está claro
   como a GGG trata isso para apps desktop (D-AUTH).
6. **User-Agent sem client registrado:** o formato `OAuth {clientId}/...` pressupõe um client id. Não há orientação oficial
   para chamadas ao CDN público sem OAuth.
7. **Versão atual do jogo vs. export da árvore:** o último commit do export é "0.5.5" (2026-09-04). As ligas ativas no trade em
   2026-12-05 eram `Runes of Aldur` e `Forbidden Rites` (OBS). Não confirmei qual versão do PoE2 está no ar nem se o export
   está atualizado para ela. Um jogador cita a saída do Early Access como iminente (F-REG), sem confirmação oficial.
8. **Licença do `poe2-skilltree-export`:** não tem arquivo de licença. Não achei permissão explícita para redistribuir o
   `data.json` e os `.webp` dentro de um app.
9. **Termos de uso dos assets do `web.poecdn.com`:** não achei texto específico.
10. **Doações, anúncios e versão paga:** não achei texto oficial específico para ferramentas. Só a regra geral contra receita
    comercial com a propriedade intelectual da GGG.
11. **Arquivo `.filter` local:** gravar o filtro na pasta de documentos do jogo não é tratado na documentação de
    desenvolvedor. Não está claro se conta como "interact with ... game files". A prática da comunidade é comum, mas não achei
    declaração oficial.
12. **Filtro online no PoE2 dentro do jogo:** a API aceita `realm: poe2`, mas não confirmei na documentação como o jogador
    seleciona, dentro do PoE2, um filtro online criado pela API.
13. **Trade2:** o limite de ids por `fetch`, o formato de link de busca para abrir no navegador e o comportamento do endpoint
    `exchange` não foram verificados. Os rate limits observados valem para 2026-12-05 e para requisições anônimas por IP.
14. **Leitura contínua do `Client.txt`:** a regra "once per manual key press" cita só tela e clipboard. Concluí que tail
    contínuo do log é aceitável se o usuário souber, mas isso é interpretação minha.
15. **Citação de 2018 sobre o trade:** a autoria (se é da GGG) não foi confirmada porque o Reddit bloqueou o scraping.
16. **Datas das páginas da documentação:** as páginas não trazem data de revisão. Usei o changelog (última entrada em
    12/11/2026) como referência de atualidade.
