# Due diligence: copiloto de IA para PoE2 com PoB2 headless

Pesquisa feita em 2026-12-14 para a decisão D11 (`docs/decisoes.md`), antes do MVP do copiloto. Revisada para este
repositório público em 2026-12-14: só fontes públicas, nenhum trecho da concepção (que fica no repositório privado
`lodestar-docs`). A seção final, "O que o MVP fez com isso", foi acrescentada na integração e liga cada risco ao código.

Data da verificação: 2026-12-14. Método: `gh api` para metadados, README e licenças dos repositórios; leitura direta das
páginas da GGG (HTML bruto); leitura por ferramenta de busca e de raspagem para os demais sites. Nada foi clonado nem
executado e nenhum endpoint de jogo ou de mercado foi chamado durante a pesquisa.

Legenda: **Observado** = li na fonte. **Inferido** = conclusão minha. **Desconhecido** = não consegui confirmar.

Ressalva de método: parte das páginas foi lida por uma ferramenta que resume o conteúdo. Onde a citação importa (GGG,
PoB2, poe.ninja, poe2wiki, PoE Bro), conferi no texto bruto. Onde só tive o resumo, está indicado ("via resumo").

---

## 1. Repositórios

Todos os 13 existem. Metadados de `gh api repos/<dono>/<repo>` em 2026-12-14.

| Repositório | Arquivado | Último commit / release | Licença | PoE2? | O que faz |
|---|---|---|---|---|---|
| [PathOfBuildingCommunity/PathOfBuilding-PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) | não | commit 2026-12-14; release v0.25.0 em 2026-12-11 (v0.24.0 em 12-08; v0.23.1 em 07-28) | MIT segundo o README; a API do GitHub devolve `NOASSERTION` porque o `LICENSE.md` junta várias licenças | sim | Motor e GUI do PoB para PoE2; branch padrão `dev`; `src/` tem `HeadlessWrapper.lua`, `Data`, `TreeData`, `Export` |
| [FabricioCasali/path-of-building-2-mcp](https://github.com/FabricioCasali/path-of-building-2-mcp) | não | commit 2026-07-15; sem release; 0 estrelas | MIT (GitHub mostra `NOASSERTION` por causa do aviso anexado) | sim | MCP em Python sobre o PoB2 headless |
| [BPL-v2/pob-server](https://github.com/BPL-v2/pob-server) | não | commit 2026-10-21; sem release | **nenhuma** | sim (PoE1 e PoE2) | Servidor HTTP em Go que despacha para workers `luajit` do PoB |
| [JoeMarsh/Pathofexile2BuildEngine](https://github.com/JoeMarsh/Pathofexile2BuildEngine) | não | commit 2026-12-13; release v1.0.1 em 2026-12-13 | Apache-2.0, com `NOTICE` de atribuição obrigatória | sim | Descoberta de builds, simulador de boss/mapa, gerador de `.build` e MCP, sobre PoB2 headless; site poeengine.com |
| [rajtik76/poe2-toolkit](https://github.com/rajtik76/poe2-toolkit) | não | commit 2026-12-13; releases por pacote em 2026-12-13 | MIT | sim | Bibliotecas TypeScript: leitura do GGPK/servidor de patch, extratores e renderizador da árvore. Não embute dados do jogo |
| [poe2-tools/poe2-build-planner](https://github.com/poe2-tools/poe2-build-planner) | não | commit 2026-06-23 (dados da 0.5.2); sem release | MIT só para o código; dados e arte declarados como da GGG, "personal, non-commercial use" | sim | Web app offline que lê, edita e grava `.build` |
| [Hindukash/poe2-leveling-overlay](https://github.com/Hindukash/poe2-leveling-overlay) | não | commit 2026-12-07; release v0.4.1 em 2026-12-07; 0 estrelas | GPL-3.0 | sim | Overlay de leveling: guia de atos pelo `Client.txt`, importa PoB/pobb.in/Maxroll/Mobalytics |
| [sergeyklay/poe2-mcp-server](https://github.com/sergeyklay/poe2-mcp-server) | **sim** | commit 2026-03-15 | MIT | sim | MCP de dados (preços, wiki, poe2db, logs, decodificação de PoB). Não roda o motor do PoB |
| [zgrummons/pob2-mcp](https://github.com/zgrummons/pob2-mcp) | não | commit 2026-07-06; release v0.2.2 em 2026-07-06 | GPL-3.0 | sim | MCP em TypeScript com 91 ferramentas, ponte `luajit` para o PoB2 |
| [grindinggear/poe2-skilltree-export](https://github.com/grindinggear/poe2-skilltree-export) | não | commit 2026-12-11 ("1.0.0 preview"); releases 1.0.0 e 0.5.5 em 2026-12-11 | **nenhuma** | sim | Export oficial da árvore passiva (`data.json` + `assets`) |
| [repoe-fork/repoe](https://github.com/repoe-fork/repoe) | não | commit 2026-12-12; sem release | MIT para o código; arquivos em `data` "owned by Grinding Gear Games" | sim (há `repoe-fork.github.io/poe2/`, citado por terceiros) | Dados do jogo em JSON para ferramentas |
| [poe2scout/poe2scout](https://github.com/poe2scout/poe2scout) | não | último commit na `main` em 2026-10-23; push em outra branch em 2026-12-11 | MIT | sim | Código do site e da API de preços poe2scout.com |
| [Lailloken/Exile-UI](https://github.com/Lailloken/Exile-UI) | não | commit 2026-12-13; release v1.67.1 em 2026-12-13 | MIT | sim (PoE1 e PoE2) | Overlay de QoL em AutoHotkey; lê o `client.txt` |

### MCPs e servidores que rodam o PoB2

**Observado**

- **FabricioCasali/path-of-building-2-mcp** ([README](https://github.com/FabricioCasali/path-of-building-2-mcp#readme)). Ferramentas: `import_build`, `calc_stats`, `get_defenses`, `list_skills`, `list_items`, `get_equipped`, `list_runes`, `set_config`, `simulate_item`, `optimize_supports`, `optimize_runes`, `compare_builds`, `poe_login_start`, `poe_login_finish`, `list_characters`, `import_character`. Execução: servidor Python (FastMCP) conversa por JSON em stdin/stdout com `mcp_entry.lua` em **LuaJIT dentro de uma imagem Docker** do PoB; o `setup` clona o PoB2 num commit fixo. Limitações declaradas: sem rede dentro do motor; skills de gatilho/detonador não têm DPS útil no headless. O login reutiliza o cliente OAuth do próprio PoB: "it reuses Path of Building's registered OAuth client (`client_id=pob`)".
- **zgrummons/pob2-mcp** ([README](https://github.com/zgrummons/pob2-mcp#readme)). "The server registers **91 tools** across 10 categories". Nomes (amostra): `lua_start`, `lua_load_build`, `lua_get_stats`, `lua_set_tree`, `add_item`, `setup_skill_with_gems`, `analyze_defenses`, `optimize_tree`, `suggest_supports`, `set_config`, `set_enemy_stats`, `validate_build`, `check_boss_readiness`, `export_build`, `get_currency_rates`, `search_trade_items`, `find_item_upgrades`, `generate_shopping_list`. Execução: processo **`luajit` do sistema** rodando `pob-api/bootstrap.lua` (ponte JSON por stdio) com diretório de trabalho no `src/` de um checkout **não modificado** do PoB2. Os preços vêm do poe.ninja; as ferramentas de trade usam `POESESSID` e os endpoints `trade2` e vêm desligadas por padrão.
- **JoeMarsh/Pathofexile2BuildEngine** ([README](https://github.com/JoeMarsh/Pathofexile2BuildEngine#readme)). 12 ferramentas: `poe2_engine_status`, `poe2_update_pob2`, `poe2_best_builds`, `poe2_find_build_for`, `poe2_improve_build`, `poe2_list_combos`, `poe2_evaluate_pob`, `poe2_simulate_pob`, `poe2_audit_pob`, `poe2_generate_guide`, `poe2_start_discovery`, `poe2_discovery_status`. Execução: Python 3.11+ com workers LuaJIT em paralelo; no Windows usa o `lua51.dll` que vem com o PoB2, no Linux/macOS carrega o `libluajit-5.1` do sistema ("PoB2 only bundles a Windows `lua51.dll`"). Gera e instala arquivos `.build` (`--install-poe2`).
- **BPL-v2/pob-server** ([README](https://github.com/BPL-v2/pob-server#readme)). Não é MCP. Rotas: `POST /poe2/import-character`, `POST /poe2/update-config`, `GET /healthz`, `GET /metrics`. Workers `luajit` de uso único; dependências `lua-zlib`, `luautf8`, `luafilesystem`. Números do README: boot do PoB "~1.1s"; log de exemplo com 2 workers PoE1 somando 1650 MiB de RSS.
- **sergeyklay/poe2-mcp-server** ([README](https://github.com/sergeyklay/poe2-mcp-server#readme)). 13 ferramentas de dados (`poe2_currency_prices`, `poe2_item_price`, `poe2_wiki_search`, `poe2_db_lookup`, `poe2_pob_decode`, `poe2_pob_compare`, `poe2_parse_item` etc.). Não executa o motor do PoB.

**Inferido**

- O padrão comum aos quatro projetos é o mesmo: LuaJIT 5.1 fora da GUI, `HeadlessWrapper.lua` ou um bootstrap próprio, e protocolo JSON por stdio. A hipótese "PoB2 roda headless como motor de cálculo" está confirmada por quatro implementações independentes.
- Para um app MIT, só dá para reaproveitar código do FabricioCasali (MIT), do JoeMarsh (Apache-2.0, com NOTICE) e do rajtik76 (MIT). zgrummons e Hindukash são GPL-3.0 (copiar código obrigaria o app a virar GPL). O pob-server não tem licença, então serve só como referência de arquitetura.
- O login do FabricioCasali com `client_id=pob` é um caminho a evitar: o cliente pertence ao PoB e a GGG pede "One product per registered application" ([docs](https://www.pathofexile.com/developer/docs)).

**Desconhecido**

- A fidelidade do headless em relação à GUI. O JoeMarsh afirma "0.00% desktop PoB2 parity", mas é alegação do autor, não testada aqui.
- Quanto de memória um worker PoE2 usa: o único número encontrado é de PoE1.

---

## 2. Planner nativo do PoE2 e o formato `.build`

**Observado**

- A GGG documenta o formato em [developer/docs/game](https://www.pathofexile.com/developer/docs/game), seção "Build Planner (PoE2 only)": "The game expects *.build files to be written in JSON format containing a single Build object."
- O objeto `Build` está marcado como "Version: 1 (Experimental)". Campos: `name`, `author`, `link`, `description`, `ascendancy`, `passives`, `skills`, `inventory_slots`. Cada passiva, skill, suporte e slot aceita `level_interval` e `additional_text` (com marcação de cor e fonte). A página traz um exemplo completo ("Titan Warrior").
- Pasta no Windows: `C:/Users/Name/Documents/My Games/Path of Exile 2/BuildPlanner`. A página também dá o caminho do SteamOS.
- O jogo observa a pasta: "Our automated File Watcher system has been designed to detect changes in the BuildPlanner directory."
- Há um segundo caminho: assinar builds pelo site pathofexile2.com ("Builds you subscribe to will automatically be loaded by the game. You can also upload your own *.build files.").
- Limites declarados: "Editing or creating builds within Path Of Exile 2 is currently not supported." e "Meta gems are currently not supported."
- **O PoB2 exporta `.build` a partir da v0.24.0** (2026-12-08): "Add Path of Exile 2 BuildPlanner (.build) export" ([release v0.24.0](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/releases/tag/v0.24.0), [PR #2432](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/pull/2432), mesclado em 2026-08-27). As notas das v0.23.0, v0.23.1 e v0.25.0 não citam o recurso; a v0.25.0 traz a árvore da 1.0.
- O PR descreve a limitação: o export é de um loadout por arquivo e "does NOT include any level details in the build file", porque "The GGG file format is not really compatible with putting a whole leveling experience in one file due to level interval limitations."
- Outros que já gravam `.build`: poe.ninja ([post do protótipo](https://poe.ninja/posts/poe2-build-planner-prototype), só passivas e skills; lido via resumo), Maxroll (resultado de busca, não aberto), JoeMarsh (6 arquivos por guia) e o poe2-build-planner.

**Inferido**

- Gravar um `.build` na pasta `BuildPlanner` é o mecanismo oficial e documentado, não "mexer em arquivos do jogo" no sentido proibido. Ainda assim é a única escrita do app em pasta que o jogo observa; convém que aconteça só por ação explícita do usuário.
- O formato é de mão única (terceiros → jogo). Não há leitura do estado do personagem por ele.
- O exportador está no código MIT do PoB2, então pode ser reutilizado pelo headless em vez de reimplementado.

**Desconhecido**

- Se a "Version: 1 (Experimental)" mudou na 1.0: a página não tem data própria e o [changelog](https://www.pathofexile.com/developer/docs/changelog) não cita o Build Planner.
- Se existe API para publicar ou assinar builds no site: não aparece na referência.

---

## 3. Regras da GGG para ferramentas de terceiros

Fonte principal: [pathofexile.com/developer/docs](https://www.pathofexile.com/developer/docs) (texto bruto lido em 2026-12-14).

**Observado**

- Postura geral: "Ordinarily we only allow the creation of applications that run completely separate from the game." Sobre executáveis independentes do jogo: "While not encouraged, these are permitted. They must use a public OAuth client if interacting with our APIs."
- Macros: "Macros must be invoked manually by the user (automated invocations such as but not limited to: timers, reacting to file changes, or from reading the screen are not allowed)." / "Each macro invocation must have one set function (it cannot cycle between actions)." / "The resulting function may only perform one action that interacts with the game (sending a single chat message or command counts as one action)."
- Overlays (tela, clipboard, logs): "Apps that use information sourced from the screen, the clipboard, or the game's logs must follow our overlay rules: You may only read this information as long as the user is aware of what you are doing with that data. Reading from the screen or clipboard may only be performed once per manual key press."
- Interagir com o jogo ou seus arquivos: "This behaviour is strictly against our Terms of Use (sections 7b, 7c, 7i). Creation or use of these type of applications will result in immediate account termination."
- Uso comercial: "As a general rule, we cannot allow our Intellectual Property to be used to generate commercial revenue. This includes creating and selling physical items, or copying our assets to make other games."
- Cadastro OAuth: "We are currently unable to process new applications."
- Recursos permitidos: "We can only support resources defined in our API Reference or listed in our Data Exports. [...] It is against our Terms of Use (section 7i) to reverse-engineer endpoints outside of this documentation."
- User-Agent: `User-Agent: OAuth {$clientId}/{$version} (contact: {$contact}) ...`
- Aviso obrigatório: "This product isn't affiliated with or endorsed by Grinding Gear Games in any way."
- Rate limit: os cabeçalhos `X-Rate-Limit-*` e `Retry-After` "should be parsed and followed by your application"; "Exceeding these limits frequently will result in your application access being revoked." Respostas 4xx em excesso também restringem o acesso.
- Clientes públicos ([authorization](https://www.pathofexile.com/developer/docs/authorization)): só Authorization Code com PKCE e redirect local, "Cannot use any service:* scopes", token de 10 horas, "shared rate-limits between all other public clients".
- O [changelog](https://www.pathofexile.com/developer/docs/changelog) da 3.30.0 (atualizado em 12/11/2026) diz: "Updated the Policy wording around macros and overlays to be clearer about when they apply."
- [Termos de Uso](https://www.pathofexile.com/legal/terms-of-use-and-privacy-policy): a licença é "for your own personal and non-commercial use". Restrições, na ordem das alíneas: "Modify or adapt (including through third parties and third-party tools) the game client or its data"; "Utilise any automated software or 'bots'"; "Use any data gathering and extraction tools or software to extract information from the Website"; "Reverse engineer, de-compile or disassemble the Website, Materials or Services".

**Inferido**

- Os logs entram na regra de consentimento ("user is aware"), mas o limite de uma leitura por tecla está escrito só para tela e clipboard. Acompanhar o `Client.txt` continuamente é, portanto, compatível com o texto, e é o que Exile-UI, ePOE e PoE Bro declaram fazer.
- A data "12/11/2026" do changelog é ambígua (11 de dezembro ou 12 de novembro); a entrada anterior, "21/07/2026", indica formato dia/mês, logo 12 de novembro. Vale comparar o texto atual com o que está em `apis-oficiais-poe2.md` §7.
- Um copiloto que calcula no PoB local, lê clipboard uma vez por tecla e não envia nada ao jogo cabe em "Executable apps that run independently from the game". O que não cabe é disparar leitura de tela ou conselho a partir de mudança de arquivo ou de timer.
- Sem OAuth novo, o app não acessa `account:characters`. A entrada de build fica restrita a código PoB, link público e texto do item copiado.
- Monetização direta (assinatura, paywall de recurso) esbarra na regra de IP. Doação e anúncios existem no mercado (ver item 5), mas não achei texto da GGG que os autorize expressamente.

**Desconhecido**

- Quando o cadastro OAuth reabre: a página não dá prazo.
- A fronteira exata de "commercial revenue" para apps gratuitos com anúncio ou doação: não há texto oficial; só a prática dos concorrentes.

---

## 4. Fontes de dados e economia

**poe.ninja**: [poe.ninja/docs/api](https://poe.ninja/docs/api)

- **Observado.** Existe documentação oficial: "The economy overview endpoints documented on this page are the supported public surface of the poe.ninja API. They cover economy pricing for Path of Exile 1 and Path of Exile 2." Rotas PoE2 documentadas: `/poe2/api/economy/leagues`, `/poe2/api/economy/exchange/current/overview`, `/poe2/api/economy/stash/current/item/overview` (únicos, relíquias, tablets).
- **Observado.** Proibido: "The builds / profiles API, and every other non-economy endpoint (character, Path of Building, authentication), are internal. [...] not available for third-party use".
- **Observado.** Sem garantia: "There is no versioning and no SLA, and breaking changes can happen to the economy endpoints without notice."
- **Observado.** Para apps desktop: "Desktop apps and other clients should proxy these requests through their own backend rather than calling the endpoints directly from end-user machines." Demais regras: cache HTTP de cerca de 5 min com ETag, dados de PoE2 atualizados "roughly hourly", User-Agent descritivo com contato, "Don't use the API to directly replicate the site."
- **Inferido.** Importar build por link do poe.ninja depende da API interna de builds, que a própria documentação fecha para terceiros. Concorrentes fazem isso (ePOE, PoE Bro, Hindukash), mas é um risco. Os preços de itens raros não vêm do poe.ninja.
- **Desconhecido.** Termos de uso formais além dessa página: não encontrei.

**poe2scout**: [poe2scout.com](https://poe2scout.com), [api.poe2scout.com/swagger](https://api.poe2scout.com/swagger)

- **Observado.** Código MIT. O README diz "The public API is available at api.poe2scout.com/swagger". O Swagger (OAS 3.1, v1.0.0) lista, entre outros, `/{realm}/Leagues`, `/{realm}/Leagues/{leagueName}/Items`, `.../Items/{itemId}/History`, `.../Currencies/ByCategory`, `.../Currencies/Pairs/{a}/{b}/History`, `.../ExchangeSnapshot`, `.../Uniques/ByCategory`.
- **Desconhecido.** Termos de uso, limite de requisições e exigência de User-Agent: nem a página inicial, nem `/privacy`, nem o Swagger trazem esse texto (o JSON em `/swagger/v1/swagger.json` devolveu 404; o caminho real é `/openapi/v1.json`, que não abri). A licença MIT cobre o código, não os dados servidos.

**poe2wiki.net**

- **Observado.** Licença ([Copyrights](https://www.poe2wiki.net/wiki/Path_of_Exile_2_Wiki:Copyrights)): "All textual and graphical content on Path of Exile 2 Wiki that we may lawfully license is licensed to you under the Creative Commons Attribution-NonCommercial-ShareAlike 3.0 Unported (CC BY-NC-SA 3.0) license." e "Path of Exile 2 content and materials are the intellectual property of their respective owners."
- **Observado.** É MediaWiki 1.40 com Cargo: [Special:CargoTables](https://www.poe2wiki.net/wiki/Special:CargoTables) lista tabelas de itens (3.915 linhas), stats, mapas e skills (lido via resumo). Aviso do site: a wiki "may take some time to be updated for the full release".
- **Observado.** O site usa proteção anti-bot (Anubis): o WebFetch recebeu "Access Denied"; só o Firecrawl abriu.
- **Inferido.** NC e SA impedem embutir o texto da wiki num produto com receita e exigem a mesma licença em derivados. Consultar em tempo de execução com atribuição é mais seguro que copiar. A proteção anti-bot pode bloquear chamadas automáticas.
- **Desconhecido.** Política de uso de `api.php`/Cargo por apps: não localizei página própria.

**poe2db.tw**

- **Observado.** O rodapé só traz "Copyright © 2014-2026 PoE2DB" e links "Privacy", "Disclaimers", "Patreon" ([poe2db.tw/us](https://poe2db.tw/us/), via resumo). Nenhuma menção a API.
- **Desconhecido.** Termos: `poe2db.tw/us/Disclaimers` devolveu 404 e não achei a URL correta. Sem API e sem licença declaradas, qualquer uso seria raspagem.

**ExileData**: [docs.exiledata.dev](https://docs.exiledata.dev), [juddisjudd/exiledata](https://github.com/juddisjudd/exiledata)

- **Observado.** "Normalized Path of Exile 1 & 2 data for developers." Repositório MIT, push em 2026-12-11. Serviço em preview: `GET /v1/{game}/bases` e `GET /v1/versions` com chave em `x-api-key`, pedida ao mantenedor; itens, mods, gemas e skills ainda devolvem 501; downloads por patch sem chave (lido via resumo).
- **Inferido.** Projeto de uma pessoa, em preview e com chave manual: não serve de dependência central agora. MIT cobre o código; os dados são da GGG.

**Currency Exchange da GGG (histórico)**

- **Observado.** Está na [referência oficial](https://www.pathofexile.com/developer/docs/reference), marcado "Public API": `GET https://web.poecdn.com/api/currency-exchange[/<realm>][/<id>]`, com `realm` podendo ser `poe2`. Devolve "aggregate Currency Exchange trade history across all leagues grouped into hourly digests"; o `id` é um timestamp unix e `next_change_id` indica a próxima hora.
- **Observado.** Sem autenticação: o changelog da 3.29.0 (21/07/2026) diz "The Currency Exchange endpoint is now available publicly. Use the CDN API to load cached copies of the data." O escopo `service:cxapi` continua existindo, com a nota "this API can also be accessed publicly".
- **Inferido.** É a única fonte oficial de economia que funciona sem OAuth. É só histórico por hora (nada da hora corrente) e só de moedas negociadas na Exchange; não cobre itens raros nem únicos.
- **Desconhecido.** Limite de requisições do CDN e por quanto tempo o histórico fica disponível: a referência só diz que os resumos são por hora.

**Dados de jogo**

- **Observado.** A GGG só oferece a árvore: "We do not officially provide access to any in-game data outside of our supported APIs. The exception to this is the Passive trees" ([data exports](https://www.pathofexile.com/developer/docs/data)). O repositório do export não tem arquivo de licença.

---

## 5. Concorrentes

| Produto | PoE2 hoje | IA | Simula upgrade com PoB | Preço / modelo | Plataforma | Confiança |
|---|---|---|---|---|---|---|
| [ePOE](https://epoe.io) | Price check por texto copiado, sessão pelo log, scanners por OCR local, simulador de craft, leveling, regex, filtro, hub de build | Sem IA generativa declarada; "local OCR and vision assist" | **Sim**: "real ΔDPS and ΔEHP from headless Path of Building, sorted by gain", sobre anúncios do trade; pontua runas e suportes; "Apply to Path of Building" | Grátis, "No ads or subscription", doação; conta ePOE obrigatória para baixar | Windows, Linux, macOS beta; mobile em lista de espera | Página do produto lida (v0.23); app não testado |
| [PoE Bro 2](https://poebro.com) | Verificador de build, prontidão para boss, leveling pelo log, Crafting Lab, regex de waystone, overlay, item check | **Sim**: "Bro, an AI coach"; exige chave Anthropic do usuário | **Sim, segundo a página**: "It runs the Path of Building engine for Path of Exile 2 inside the app"; "Gains measured by Path of Building, not guessed" | Grátis, sem conta, anúncios próprios desligáveis | Windows 10/11 | **Só marketing**: em 2026-12-14 a página ainda diz "The download is not open yet"; a página está marcada `noindex` |
| [PoE Overlay II](https://www.poeoverlay.com/faq) | Avaliação de preço por tecla, painel de mercado | Modelo de machine learning para estimar preço de raros; sem assistente | Não mencionado | Grátis com anúncios; Premium mensal, anual ou passe de 60 dias, preço regional só dentro do app | Windows (Overwolf ou standalone) | FAQ lida via resumo; versão 1.37.0 (2026-04-24) veio de resultado de busca |
| [AnnaExile](https://www.annaexile.com/) | "Free In-Game Leveling Guide Overlay for Path of Exile 1 & 2" | Desconhecido | Desconhecido | Grátis segundo o título | Desconhecido | **Só o trecho do buscador**: o site devolveu erro 530 (túnel Cloudflare fora do ar) |
| [Mobalytics](https://mobalytics.gg/poe-2) | Builds, guias, "live build tracker", app para baixar | Não mencionado | Não mencionado | Desconhecido | Web e app desktop (listado na Overwolf) | Só resumo automático da página; WebFetch recebeu 403 |
| [Maxroll](https://maxroll.gg/poe2/news/pob2-release-and-pob-team-partnership) | Guias, PoE2Planner com import de personagem, hospedagem de builds do PoB2; suporte a `.build` segundo resultado de busca | Não mencionado | Planner próprio; carregar PoB no planner estava em "Coming Later" (artigo de janeiro de 2025) | Anúncios ("This website is supported by ads"); opção sem anúncios citada num post de Diablo 3 | Web | Artigo antigo; estado de 2026 não confirmado |

**Inferido**

- A ideia central do produto (PoB headless calculando ganho real de DPS/EHP por upgrade) **já está no ar no ePOE**, de graça e em três sistemas. A combinação de PoB com IA conversacional é a proposta do PoE Bro, ainda não lançado.
- O ePOE não redistribui o PoB: "ePOE bundles the runtime and driver; your PoB installation supplies the engine and game data." É uma decisão de arquitetura que evita embutir dados da GGG.
- O PoE Bro repassa o custo da IA ao usuário (chave própria). Nenhum concorrente lido cobra pela IA.
- O que ninguém declara: interface e conteúdo em português, e IA sem chave do usuário.

**Desconhecido**

- Se o PoE Bro já foi lançado depois de 11/12 e como funciona de fato.
- Preço do Premium do PoE Overlay II; ofertas pagas atuais de Mobalytics e Maxroll para PoE2.
- Uma busca citou "Solved Exile", projeto atribuído ao LocalIdentity (mantenedor do PoB), num título de vídeo. Não verifiquei; vale checar, porque afetaria o futuro do PoB2.

---

## 6. Licença do PoB2 e dos dados embutidos

**Observado**

- README: "Licence: MIT. For 3rd-party licences, see LICENSE. The licencing information is considered to be part of the documentation." ([README](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2#readme))
- [`LICENSE.md`](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/blob/dev/LICENSE.md) (1.361 linhas): começa com o MIT do PoB ("Copyright (c) 2016 David Gowor") e segue com as licenças de terceiros: Lua (PUC-Rio), Lua-cURL, libcurl, base64.lua, dkjson, sha1, sha2, xml.lua, fontes Bitstream Vera e Liberation, SimpleGraphic, Khronos, GLEXT, LuaJIT, fmtlib, libsodium, re2, abseil, ANGLE, stb, libjpeg-turbo, GIFLIB, luasocket, lua-utf8.
- **O arquivo não menciona "Grinding Gear", "GGG" nem "Path of Exile"** (busca no texto: zero ocorrências). Não há cláusula sobre os dados de jogo.
- O repositório embute dados e arte do jogo em `src/Data`, `src/TreeData` e `src/Assets`.
- Projetos vizinhos tratam os dados à parte: o repoe declara "Contents of generated files (all files in the `data` directory) are owned by Grinding Gear Games and shall not be used or published without being in accordance with their terms of use" ([LICENSE](https://github.com/repoe-fork/repoe/blob/master/LICENSE.md)); o poe2-build-planner diz que o MIT "applies ONLY to this project's own source code"; o poe2-toolkit e o ePOE optam por não embutir nada.

**Inferido**

- O MIT do PoB2 cobre o código Lua e a GUI. Os dados extraídos do jogo não ficam licenciados por ele: quem os redistribui se apoia na tolerância da GGG, não numa licença. Um app MIT que empacote o PoB2 inteiro herda essa zona cinzenta, que pesa mais se houver receita.
- Há três formas de reduzir o risco, em ordem de segurança: usar a instalação de PoB2 do usuário (ePOE); baixar o PoB2 do GitHub na primeira execução, em commit fixo (FabricioCasali, JoeMarsh); empacotar tudo com aviso em `NOTICE.md`.
- O `lua51.dll` e demais binários do runtime têm licenças próprias listadas no `LICENSE.md`; redistribuí-los exige reproduzir os avisos.

**Desconhecido**

- Posição formal da GGG sobre a redistribuição dos dados pelo PoB: não achei declaração escrita.
- Se a equipe do PoB aceita uso embarcado por terceiros com alguma condição além do MIT: não procurei em issues ou no Discord.

---

## Hipóteses

| Hipótese | Resultado |
|---|---|
| Os 13 repositórios existem | **Confirmada** |
| Algum deles está arquivado | **Confirmada**: só `sergeyklay/poe2-mcp-server` |
| O PoB2 roda headless e serve de motor de cálculo | **Confirmada** (4 projetos independentes; `HeadlessWrapper.lua` no repo) |
| Já existem MCPs de PoB2 reaproveitáveis | **Parcial**: existem 3; só FabricioCasali (MIT) e JoeMarsh (Apache-2.0) têm licença compatível, e o mais completo (zgrummons) é GPL-3.0 |
| O PoB2 é MIT | **Confirmada** para o código; **em aberto** para os dados de jogo embutidos |
| A GGG documenta o formato `.build` | **Confirmada** (developer/docs/game, "Version: 1 (Experimental)") |
| O jogo lê `.build` de uma pasta local | **Confirmada** (`Documents/My Games/Path of Exile 2/BuildPlanner`, com File Watcher) |
| O PoB2 exporta `.build` nas versões 0.23 a 0.25 | **Confirmada com correção**: entrou na v0.24.0 (2026-12-08); não está na 0.23.x; sem dados de nível |
| Overlay, clipboard, tela e logs são permitidos com condições | **Confirmada** (usuário ciente; tela e clipboard uma vez por tecla) |
| Macro: manual, uma função, uma ação | **Confirmada** |
| O cadastro OAuth está fechado | **Confirmada** ("We are currently unable to process new applications.") |
| Monetizar a IP da GGG é proibido | **Confirmada** como regra geral; limites para anúncio e doação **em aberto** |
| O poe.ninja tem API documentada para PoE2 | **Confirmada** só para economia; builds/perfis são vedados a terceiros; sem SLA |
| O poe2scout tem API pública e código MIT | **Confirmada**; termos de uso da API **em aberto** |
| O conteúdo do poe2wiki é reutilizável | **Parcial**: CC BY-NC-SA 3.0 (não comercial, compartilha igual); Cargo existe |
| O poe2db tem API ou termos claros | **Refutada/em aberto**: nenhuma API ou licença encontrada |
| ExileData é uma fonte de dados pronta | **Parcial**: existe, MIT, mas em preview, com chave manual e só bases |
| O histórico da Currency Exchange é público e cobre PoE2 | **Confirmada**: está na referência oficial, sem autenticação, via CDN |
| Nenhum concorrente simula upgrades com PoB | **Refutada**: o ePOE faz e o PoE Bro anuncia |
| Nenhum concorrente combina PoB com IA | **Refutada no anúncio**: o PoE Bro promete; lançamento não confirmado |

## Riscos para o produto

1. **Diferenciação.** O ePOE já entrega ΔDPS/ΔEHP por PoB headless sobre anúncios do trade, de graça. O PoE Bro anuncia PoB com coach de IA. O que sobra de diferencial são o português, a qualidade do conselho e IA sem chave própria.
2. **Dados de jogo dentro do PoB2.** O MIT não os cobre. Empacotar o PoB2 no instalador coloca dados da GGG num repositório público; usar a instalação do usuário ou baixar na primeira execução reduz o risco.
3. **Sem OAuth.** Não há import de personagem pela API oficial. O caminho por poe.ninja usa a API que o próprio poe.ninja fecha para terceiros. Reutilizar `client_id=pob` contraria "One product per registered application".
4. **Economia frágil.** O poe.ninja não dá SLA e pede proxy em backend próprio para apps desktop, o que conflita com um app sem servidor. O poe2scout não publica termos. A única fonte oficial sem login é o histórico por hora da Currency Exchange, que não cobre itens.
5. **Monetização.** A regra da GGG veta receita com a IP dela, e a licença da wiki é não comercial. Custo de IA pago pelo app precisaria de receita, o que explica o modelo de chave própria do PoE Bro.
6. **Licenças de código.** zgrummons e Hindukash são GPL-3.0 e o pob-server não tem licença: nada disso pode ser copiado para um app MIT.
7. **Acoplamento ao PoB2.** O branch `dev` muda todo dia e os wrappers dependem de internals ("a wildly newer/older PoB may drift", zgrummons). É preciso fixar versão e testar a cada release. Skills de gatilho não têm DPS confiável no headless.
8. **Formato `.build` experimental.** "Version: 1 (Experimental)", sem meta gems e sem trilha de leveling num arquivo só. Pode mudar sem aviso.
9. **Regras em movimento.** A GGG reescreveu o texto de macros e overlays na 3.30.0; convém reler a política a cada liga.

---

## O que o MVP fez com isso

Estado da branch `feat/copilot-mvp` em 2026-12-14 (código em `main/src/copilot/`, documentação em `docs/copiloto/`).

| Risco | No MVP |
|---|---|
| 1. Diferenciação | Interface e respostas em pt-BR (en por configuração), conselho com número do motor e fonte, e o CLI `claude` do próprio jogador como provedor (sem chave de API). Não resolve a concorrência; é o que dá para medir agora. |
| 2. Dados de jogo dentro do PoB2 | O copiloto não embute nem baixa o PoB2: usa a instalação do jogador (pasta configurada no app, `LODESTAR_POB_PATH` ou descoberta automática; `main/src/copilot/engine/engine.cjs`). O conhecimento lê os arquivos de dados dessa instalação em tempo de execução e guarda só um índice local em `<userData>/copilot/knowledge/`. |
| 3. Sem OAuth | A build entra por código do PoB2, link público, arquivo ou build salva; o item, pelo texto que o jogador copia com a tecla. Nada usa `client_id` de outro produto nem a API interna de builds do poe.ninja. |
| 4. Economia frágil | O mercado usa a API de economia documentada do poe.ninja direto da máquina do jogador, como a aba Economia herdada do Guia já faz; a recomendação do poe.ninja de passar por um backend próprio não é seguida (D4: sem backend). Atenuantes: só busca quando uma ferramenta pede, cache de 20 min, no mínimo 5 min entre buscas da mesma categoria, até 4 buscas por chamada, User-Agent do app (`main/src/copilot/market/market.cjs`). A bolsa oficial da GGG (D12) entra como segunda fonte em `other_sources`. Item raro fica sem preço, com o motivo. |
| 5. Monetização | O app não paga a IA: o jogador escolhe o provedor (CLI `claude` dele, chave Anthropic dele ou servidor compatível com OpenAI, inclusive local) e o copiloto começa desligado. |
| 6. Licenças de código | Nenhum código desses repositórios entrou. O motor do copiloto roda sobre o worker do PoB2 que o app já tinha (`main/src/pob/`). Dependências novas e licenças em `NOTICE.md`. |
| 7. Acoplamento ao PoB2 | Testado com o PoB2 0.25.0 (paridade e tempos em `docs/copiloto/poc-relatorio.md`); `npm run test:copilot-engine` e `test:copilot-e2e` rodam com a pasta do PoB2 em `LODESTAR_POB_PATH`. |
| 8. Formato `.build` | Não usado: `export_build` gera código e XML do PoB2, e nada é gravado na pasta `BuildPlanner`. |
| 9. Regras em movimento | O copiloto não age no jogo: não manda tecla, não lê tela nem log por conta própria, e o item só chega pela tecla do jogador (regras em `apis-oficiais-poe2.md` §7 e D2). |
