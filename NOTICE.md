# Créditos e licenças

O Lodestar é um fork do [Guia do Exilado](https://github.com/zahduk/guia-do-exilado) (MIT), de Zahduk, a partir da
v0.8.0. O código, os guias e a identidade visual herdados vêm de lá; a licença dele está logo abaixo.

- [Guia do Exilado](https://github.com/zahduk/guia-do-exilado) (base do fork)
- [Exile-UI](https://github.com/Lailloken/Exile-UI)
- [Exiled Exchange 2](https://github.com/kvan7/Exiled-Exchange-2)
- [poe.re](https://github.com/veiset/poe.re)
- [ExileLens](https://github.com/arewoz/ExileLens)
- [Path of Building Community (PoE2)](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2)
- [RePoE (fork)](https://github.com/repoe-fork/RePoE): catálogo de dados do jogo que o agente consulta
  (`main/src/copilot/knowledge/repoe.cjs`). Nada dele vem no app: as tabelas são baixadas para o cache do jogador. Os
  dados são da GGG (ver abaixo).
- Dependências do copiloto (`main/src/copilot/`): ver "Copiloto: dependências" no fim deste arquivo.

## Guia do Exilado (MIT)

```
MIT License

Copyright (c) 2026 Guia do Exilado contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Exile-UI (MIT)

```
MIT License

Copyright (c) 2022 Lailloken

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Exiled Exchange 2 (MIT)

```
MIT License

Copyright (c) 2020 Alexander Drozdov

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## ExileLens (MIT)

```
MIT License

Copyright (c) 2026 ExileLens contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Path of Building Community (MIT)

```
MIT License

Copyright (c) 2016 David Gowor

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## RePoE (MIT)

Usamos os exports do PoE2 em `https://repoe-fork.github.io/poe2/` (palavras-chave, mods, mods por base, bases, runas,
buffs e gemas), não o código, e não os redistribuímos: o app baixa cada tabela para o computador do jogador quando o
agente precisa. A licença diz que o conteúdo gerado pertence à Grinding Gear Games.

```
MIT License

Copyright (c) 2016 brather1ng

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

------------------------------------------------------------------------------

Contents of generated files (all files in the `data` directory) are owned
by Grinding Gear Games and shall not be used or published without being in
accordance with their terms of use.
```

## Copiloto: dependências

O copiloto (`main/src/copilot/`, D11 em `docs/decisoes.md`) acrescentou estas dependências de produção, instaladas pelo
npm e empacotadas com o app. Cada pacote leva o próprio texto de licença na sua pasta em `node_modules`.

| Pacote | Versão | Licença | Para quê |
|---|---|---|---|
| [@modelcontextprotocol/sdk](https://github.com/modelcontextprotocol/typescript-sdk) | 1.32.2 | MIT | Servidor MCP das ferramentas (stdio para agentes externos; ponte HTTP local do provedor `claude-code`) |
| [@anthropic-ai/sdk](https://github.com/anthropics/anthropic-sdk-typescript) | 1.20.0 | Apache-2.0 | Provedor `anthropic` (API da Anthropic com a chave do jogador) |

Transitivas novas em produção: do `@anthropic-ai/sdk`, `@opentelemetry/api` (Apache-2.0), `json-schema-to-ts`,
`@babel/runtime`, `ts-algebra`, `standardwebhooks` e `@stablelib/base64` (MIT) e `fast-sha256` (Unlicense); do
`@modelcontextprotocol/sdk`, `express`, `hono`, `@hono/node-server`, `ajv`, `ajv-formats`, `cors`, `cross-spawn`,
`eventsource`, `jose`, `pkce-challenge`, `zod` (MIT, antes só em desenvolvimento), `zod-to-json-schema` e as
dependências deles (MIT, ISC, BSD-2-Clause e BSD-3-Clause). Lista completa e versões em `package-lock.json`; nenhuma tem
licença copyleft.

A voz local (`main/src/copilot/voice/sidecar/`) roda num ambiente Python que o próprio jogador instala com o `uv`; nada
dele vai no instalador. Usa [faster-whisper](https://github.com/SYSTRAN/faster-whisper) (MIT),
[CTranslate2](https://github.com/OpenNMT/CTranslate2) (MIT) e NumPy (BSD-3-Clause), mais os modelos Whisper convertidos,
baixados do Hugging Face pelo jogador. O extra `gpu` instala pacotes da NVIDIA (`nvidia-cublas-cu12`,
`nvidia-cudnn-cu12`, `nvidia-cuda-nvrtc-cu12`) sob licença proprietária da NVIDIA, que o app não redistribui.

O motor do copiloto usa o Path of Building Community (PoE2) do jogador (licença acima): a pasta que ele instalou ou, se
ele escolher, uma cópia que o app baixa do repositório oficial para a pasta de dados dele (`docs/decisoes.md` D36; os
arquivos vêm com o `LICENSE.md` do PoB2 e não são alterados). O app não embute o PoB2 no instalador nem no repositório.
Duas regras do PoB2 (MIT) foram reimplementadas em JavaScript, sem copiar código: a de
compatibilidade de suportes (`Modules/CalcTools.lua`) e a que monta o texto de um stat a partir das tabelas de
`Data/StatDescriptions` (`Modules/StatDescriber.lua`), em `main/src/copilot/knowledge/`. Uma terceira, a que estima o
ato e os pontos de passiva de missão de um nível (`EstimatePlayerProgress` em `Modules/Build.lua`, sobre a tabela
`build.acts`), foi reimplementada do mesmo modo em `main/src/pob/lua/copilot_bridge.lua` (`progress_at`) e
`main/src/copilot/planner/milestones.cjs`.
Para abrir builds salvas antes do PoB2 0.27.0, `main/src/copilot/engine/quest-rewards.cjs` guarda uma tabela de
compatibilidade com nove pares (o nome da entrada da aba Config do PoB2 0.26.0 e a linha de modificador que ela
aplicava), tirados do comportamento do PoB2 (MIT, `Data/QuestRewards.lua` e `Modules/ConfigOptions.lua` da 0.26.0); os
valores são dados do jogo, da Grinding Gear Games (`docs/decisoes.md` D36). Para a progressão por nível no PoB2
0.27.0 ou mais novo, cujos nós de quest não dizem o ato, o mesmo arquivo guarda `LEGACY_AREA_LEVELS`: a entrada da Config
da 0.26.0, o nível da área da quest e as opções de escolha, tirados do `Data/QuestRewards.lua` da 0.26.0 (MIT).

## poe2db.tw (dados de craft)

Os dados da aba Craft e das ferramentas de craft do Copiloto (`renderer/public/data/craft/`: bases, modificadores por
classe de item, tiers, essências, ossos e os nomes em português) foram coletados do [poe2db.tw](https://poe2db.tw) pelo
projeto de origem (Guia do Exilado) e vieram com o fork; `dataParser/import-poe2db-craft.mjs` é o importador. O
poe2db não publica licença nem termos de uso para esses dados, e o conteúdo de jogo neles pertence à Grinding Gear
Games. Os pesos dos modificadores não são dados oficiais: o jogo não publica pesos, e os números do poe2db são uma
estimativa da comunidade. Por isso toda chance e todo custo de craft mostrados pelo app são estimativas, e o Copiloto
diz a fonte e a data dos dados em cada resposta (`docs/decisoes.md` D19).

## Campanha (`content/campaign/`, `main/src/campaign/`, `ui/src/features/campaign/`)

O acompanhamento da campanha (`docs/decisoes.md` D33) foi portado do Guia do Exilado (MIT, aviso acima), onde existia
até a redução da D27: leitura do `Client.txt`, caminhos de instalação do jogo, detecção da janela, janela do HUD,
motor da rota e cronômetro foram reescritos a partir dessa fonte. Os dados vêm de lá também:

- `guide.json`, `guide.en.json`, `bonuses.json` e `bonuses.en.json`: rota e bônus escritos à mão pelo Guia do
  Exilado (MIT), conferidos pelo projeto de origem com as áreas e missões do poe2db.
- `areas.json`: lista de áreas derivada do Exile-UI (MIT, aviso acima), cujos dados vêm do Path of Building e do
  poedb.
- `quests.json` e as recompensas de missão em `guide.json`: coletados do [poe2db.tw](https://poe2db.tw) pelo projeto de
  origem (`dataParser/import-poe2db-quests.mjs` e `dataParser/apply-quest-rewards.mjs`). O poe2db não publica
  licença nem termos de uso para esses dados, e o conteúdo de jogo neles (nomes de áreas, missões e itens) pertence à
  Grinding Gear Games.

## Copiloto: Path of Exile 2 Wiki

Para perguntas de mecânica, o copiloto consulta a [Path of Exile 2 Wiki](https://www.poe2wiki.net) pela API pública
do site, só quando o jogador pergunta. O conteúdo da wiki é da comunidade, sob
[CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/). O app não embute nem redistribui esse texto:
ele é baixado a pedido, fica só no cache da máquina do jogador e é mostrado com a página de origem e a data da
última revisão. Este repositório não contém texto da wiki. Detalhes em `docs/copiloto/dados.md`.

## Copiloto: PoE2DB e Firecrawl

Com a opção ligada pelo jogador (desligada por padrão) e com a chave do próprio jogador, o copiloto lê páginas do
[PoE2DB](https://poe2db.tw) por meio do [Firecrawl](https://www.firecrawl.dev), só quando o jogador pergunta. O
PoE2DB é um site de terceiros ("Copyright © PoE2DB"); segundo a página de avisos do site, o conteúdo do jogo pertence
à Grinding Gear Games e o conteúdo de wiki está sob
[CC BY-NC-SA 3.0](https://creativecommons.org/licenses/by-nc-sa/3.0/). O app não embute nem redistribui esse texto:
ele é baixado a pedido, fica só no cache da máquina do jogador e é mostrado com a página de origem e a data da
leitura. Este repositório não contém texto do PoE2DB nem chave do Firecrawl, e não usa o SDK do Firecrawl (só a API
HTTP). O Lodestar não tem ligação com o PoE2DB nem com o Firecrawl. Detalhes em `docs/copiloto/dados.md`.

---

Path of Exile é marca registrada da Grinding Gear Games. Este projeto não é afiliado, endossado nem patrocinado pela Grinding Gear Games.
This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

## Interface nova (`ui/`): dependências

A interface em React (`ui/`, D31 em `docs/decisoes.md`) usa estes pacotes, instalados pelo npm em `ui/node_modules` e
embutidos no build (`ui/dist`). Cada pacote leva o próprio texto de licença na sua pasta. Os componentes em
`ui/src/components/ui/` foram gerados pelo CLI do [shadcn/ui](https://github.com/shadcn-ui/ui) (MIT) e ficam no projeto.

| Pacote | Versão | Licença | Para quê |
|---|---|---|---|
| [React](https://github.com/facebook/react) (`react`, `react-dom`) | 19.3.1 | MIT | Interface |
| [Radix UI](https://github.com/radix-ui/primitives) (`radix-ui`) | 1.9.0 | MIT | Primitivos acessíveis dos componentes shadcn |
| [cmdk](https://github.com/pacocoursey/cmdk) | 1.1.1 | MIT | Paleta de comandos |
| [Sonner](https://github.com/emilkowalski/sonner) | 2.0.8 | MIT | Avisos |
| [Vaul](https://github.com/emilkowalski/vaul) | 1.1.2 | MIT | Gavetas |
| [NumberFlow](https://github.com/barvian/number-flow) (`@number-flow/react`) | 0.6.2 | MIT | Números animados |
| [react-resizable-panels](https://github.com/bvaughn/react-resizable-panels) | 4.27.5 | MIT | Painéis redimensionáveis |
| [Recharts](https://github.com/recharts/recharts) | 3.8.0 | MIT | Gráficos |
| [Motion](https://github.com/motiondivision/motion) | 15.0.3 | MIT | Animações pontuais |
| [Hugeicons](https://github.com/hugeicons/hugeicons) (`@hugeicons/react`) | 1.1.11 | MIT (Copyright (c) 2025 Hugeicons) | Componente que desenha os ícones |
| [Hugeicons](https://github.com/hugeicons/hugeicons) (`@hugeicons/core-free-icons`) | 4.5.1 | MIT (Copyright (c) 2025 Hugeicons) | Ícones, só o conjunto gratuito (D38); o Hugeicons Pro (`@hugeicons-pro/*`) não é usado |
| [TanStack Query](https://github.com/TanStack/query) | 5.108.8 | MIT | Cache das chamadas à ponte |
| [React Router](https://github.com/remix-run/react-router) | 8.5.5 | MIT | Rotas |
| [class-variance-authority](https://github.com/joe-bell/cva) | 0.7.1 | Apache-2.0 | Variantes dos componentes |
| [cn](https://github.com/shadcn-ui/cn) | 0.5.2 | MIT | Junção de classes Tailwind |
| [tw-animate-css](https://github.com/Wombosvideo/tw-animate-css) | 1.5.0 | MIT | Animações de entrada/saída dos componentes |
| [Geist e Geist Mono](https://github.com/vercel/geist-font) (`@fontsource-variable/geist`, `@fontsource-variable/geist-mono`) | 5.3.1 | SIL OFL 1.1 | Fontes, empacotadas no app (nenhuma fonte vem da internet) |

Ferramentas de build (não vão no app): Vite, TypeScript, Tailwind CSS (MIT), oxlint (MIT), shadcn CLI (MIT).
