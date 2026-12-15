# Crafting com custo de mercado: avaliação

Data: 2026-12-14. Diagnóstico, sem mudança de código. **Depois dele:** o dono escolheu a opção A para os pesos e a
etapa 1 foi implementada na branch (`docs/decisoes.md` D19; seção "Depois da avaliação" no fim). Pergunta: dá para o Copiloto responder "vale mais craftar ou
comprar este item?" com números de fonte, partindo do simulador de craft herdado do Guia do Exilado?

Convenção: **observado** (arquivo, saída de script ou URL), **inferido**, **desconhecido**.

## Conclusões

1. **Não há fonte oficial de pesos de modificador para o PoE2 1.0.** Os dados do cliente só dizem se um mod pode sair
   numa base. Toda chance calculada por qualquer ferramenta usa estimativas da comunidade. Chance e custo esperado
   serão sempre estimativa com faixa.
2. **O simulador herdado é um bom núcleo de regras, mas não calcula custo esperado.** Ele aplica uma moeda por vez,
   mostra a chance do próximo passo e soma o que já foi gasto. Não tem alvo, repetição, Monte Carlo nem comparação com
   compra.
3. **Preço de item raro não tem fonte agregada.** A comparação com "comprar" depende de o jogador trazer o preço.
4. **Primeira etapa recomendada:** chance e custo de um passo e de "repetir até acertar", no motor do Copiloto, com o
   pool lido do PoB2 do jogador e o resultado em faixa (peso estimado contra peso uniforme).
5. **Pendência anterior a qualquer código:** decidir o que fazer com os pesos vindos do poe2db (ver "Pesos").

## O que já temos

**Observado:**

- Motor em `renderer/src/web/craft/craft-engine.ts` (523 linhas, funções puras, gerador aleatório por parâmetro).
  Cobre Transmutation, Augmentation, Regal, Alchemy, Exalted, Chaos, Annulment, Divine, Fracturing (com as versões
  Greater e Perfect), essências, alloys, desecrate com revelação, flux, augments em soquete e 16 omens.
- Fora do motor: Vaal Orb e corrupção, qualidade e catalisadores, Orb of Chance, adicionar soquete.
- A tela mostra a chance de cada mod no próximo passo (`poolGroups`) e o gasto acumulado com cotação do poe.ninja
  (`craft-spending.component.ts`).
- Dados em `renderer/public/data/craft/` (60 classes, 6,1 MB), gerados por `dataParser/import-poe2db-craft.mjs` a
  partir das páginas de classe do poe2db; `index.json` diz `generated: 2026-12-10`.
- Testes `npm run test:craft` e `scripts/test-craft-classes.mjs` passam (2026-12-14). Eles conferem o motor contra os
  próprios dados: invariantes das regras e frequência de sorteio contra o peso. Não comparam com o jogo nem com outra
  fonte.
- O cabeçalho do motor diz "patch 0.5.x"; três regras estão marcadas como da 1.0 (fratura, flux, omens retirados).
- O Guia 0.9.2 muda 6 linhas no craft (link de imagem e formatação de preço pequeno). Motor e dados ficam iguais.

**Problemas achados na verificação (observado):**

- **Valores desatualizados.** Em anéis, 32 dos 203 tiers têm números diferentes dos do PoB2 0.26.0 (conteúdo 1.0).
  Exemplo: vida máxima de nível 33 é `+(60-69)` nos dados herdados e `+(60-79)` no PoB2.
- **Revelação do desecrate.** As três opções são sorteadas num pool que mistura mods normais (peso típico 1000) e mods
  de desecrate (todos com peso 1). Em anel de nível 82, 99,97% de 20.000 revelações simuladas não trouxeram nenhum mod
  de desecrate. Uma contagem da comunidade em 563 anéis relata sempre pelo menos um
  ([ExileDesk, 2026-10-22](https://exiledesk.com/en/blog/desecration-weights/), fonte secundária).

**Reaproveitar no Copiloto (inferido):** a lógica roda em Node (os testes fazem isso), mas o arquivo vive em
`renderer/src` e só entra no app como bundle do Angular. O núcleo precisa virar um módulo que o processo main carregue
(`main/src/copilot/craft/`).

**Desconhecido:** nenhuma regra foi conferida em jogo.

## O que falta

- **Alvo e repetição.** Um passo: `peso do alvo / soma dos pesos elegíveis`. Repetir até acertar com chance `p`:
  média `1/p`, mediana `ln 2 / p`, percentil 90 `ln 10 / p`.
- **Rotas com vários passos.** Monte Carlo com o próprio motor e semente fixa (reprodutível), seguindo uma política de
  parada. Poucas rotas nomeadas, e não um otimizador.
- **O que reportar junto:** chance dentro do orçamento, custo médio, mediano e percentil 90, materiais por tipo, o que
  ficou sem preço, erro de amostragem e a sensibilidade aos pesos. A média sozinha engana: "Chaos até sair vida" num
  anel cheio deu média 14,2, mediana 10 e percentil 90 de 32 tentativas.
- **Craftar ou comprar.** Custo da base mais custo esperado dos materiais, contra o preço pedido no trade; fracasso
  conta como valor zero, e isso é dito na resposta.

O que é determinístico: raridade resultante, número de mods, nível mínimo das moedas Greater e Perfect, mod garantido
da essência, lado forçado por omen. O que é sorte: qual mod entra (peso), qual sai (uniforme), valores, opções da
revelação. Sem fonte de probabilidade: Vaal Orb, Recombinator, Orb of Chance.

## Dados e licenças

### Pool de mods (o que pode sair em cada base)

| Fonte | Licença ou termos | Atual para a 1.0 | Avaliação |
|---|---|---|---|
| PoB2 do jogador (`Data/ModItem.lua`, `Data/Bases/*.lua`) | Código MIT; dados "(c) Grinding Gear Games"; lido da instalação, não redistribuído (`docs/copiloto/dados.md`, fonte 1) | Sim (0.26.0, árvore `1_0`) | **Recomendada.** Reproduz os 203 tiers de anel do poe2db |
| RePoE (`repoe-fork.github.io/poe2/mods.min.json`) | Código MIT; a licença diz que os dados gerados são da GGG | Sim (o índice dizia 1.0.0.4 em 2026-12-14) | Alternativa; o app já usa `base_items` (D12) |
| poe2db | Sem termos publicados (`copiloto-due-diligence.md`) | Parcial | É a fonte atual do simulador |
| Wiki (Cargo) | CC BY-NC-SA 3.0 | Desconhecido: a tabela de pesos não foi localizada | Não utilizável para embutir |

### Pesos

**Observado (2026-12-14):**

- PoB2 0.26.0, `Data/ModItem.lua`: 2.672 mods; todo `weightVal` é 0 (4.181 ocorrências) ou 1 (3.199).
- RePoE 1.0.0.4: 2.703 mods de item (prefixo ou sufixo); todo `spawn_weights` é 0 (4.213) ou 1 (3.201).
- Dados herdados (poe2db): pesos em valores redondos (1000 em 3.569 tiers, 500 em 995, 800 em 522...) e 1 em 2.142.
  Em 17 das 60 classes todos os pesos são 1, e o simulador sorteia uniforme sem avisar.

**Inferido:** o cliente do jogo não carrega os pesos; os números públicos são estimativas da comunidade em categorias.
Uma fonte secundária afirma o mesmo
([ConquestCapped, guia de pesos da 1.0](https://conquestcapped.com/guides/path-of-exile-2/mod-weights/), lido em
2026-12-14).

| Fonte de pesos | Situação |
|---|---|
| GGG | Não publica |
| PoB2, RePoE | Só elegibilidade (0 ou 1) |
| poe2db | Estimativa da comunidade; sem termos publicados; já versionada aqui, herdada do Guia |
| Craft of Exile | Estimativa própria; termos não lidos; sem autorização não se usa |
| PoE2 MultiTool | Fora de questão (D1) |

**Quanto isso pesa (observado):** vida máxima em anel de nível 82 com Orb of Transmutation sai em 5,11% com os pesos
herdados e em 3,94% com peso uniforme sobre a elegibilidade do PoB2 (19,6 contra 25,4 tentativas esperadas). A
distância de variação total entre as duas distribuições vai de 8% (garras) a 17% (arcos).

**Pendência de licença que já existe (observado):** o repositório versiona os dados raspados do poe2db, com os pesos e
os textos em português, e o `NOTICE.md` não cita o poe2db. A D1 pede a licença de cada fonte registrada ali.

**Opções para o dono decidir:**

- **A.** Manter a tabela herdada, rotulada como estimativa, com aviso no `NOTICE.md`.
- **B.** Só o pool do PoB2 com peso uniforme: limpo, mas com erro conhecido.
- **C. (recomendada)** Pool do PoB2 e as duas contas lado a lado, mostradas como faixa. A tabela de pesos vira um
  insumo separado, que pode ser trocado ou retirado.
- **D.** Pedir autorização ao poe2db ou ao Craft of Exile.

### Demais dados

| Dado | Fonte | Situação |
|---|---|---|
| Regras de moedas e omens | Nenhuma em formato de dado. O PoB2 só tem nomes e não lista omens; o RePoE lista os itens | Código escrito à mão (motor herdado, MIT), conferido contra o texto do jogo, a wiki sob demanda (D17) e as notas de patch |
| Essências | PoB2 `Data/Essence.lua`: 82 essências com o mod garantido por tipo de item | Fonte local e atual; o Copiloto ainda não indexa |
| Desecrate | PoB2 `Data/ModVeiled.lua`: 358 mods com tag de desecrate e de lorde | Lista de mods disponível; **pesos e regra das opções sem fonte** |
| Preço de moedas, essências, omens, ossos | poe.ninja e bolsa oficial, já no Copiloto (`get_market_prices`) | Resolvido; cobertura de todos os omens e ossos não contada |
| Preço de item raro | Só o trade | Ver abaixo |

**Sem fonte utilizável:** pesos oficiais; pesos de desecrate; probabilidades da Vaal Orb, do Recombinator e da Orb of
Chance; regras em formato de dado; preço agregado de raro.

## Preço do item pronto

**Observado:** o price check (`main/src/trade/trade.cjs`) faz uma busca no trade por ação do jogador, com os limites do
site e o login oficial (D6). O Copiloto não chama o trade: para raro responde `confidence: 'none'`
(`main/src/copilot/market/market.cjs`).

**Proposta:**

- o jogador informa o preço, ou faz o price check pela tecla e manda o resultado ao Copiloto;
- o Copiloto pode montar os filtros da busca para o jogador abrir no site oficial;
- o modelo **não** dispara busca no trade por ferramenta, e nada de busca em lote ou por timer.

**Margem de erro (inferido, não medido):** anúncio é preço pedido, não preço de venda; combinações específicas têm
poucos anúncios; mods extras mudam o valor. Dezenas por cento para raros comuns, só ordem de grandeza para nicho. A
resposta mostra número de anúncios, faixa e data.

## Como entraria no Copiloto

Motor em `main/src/copilot/craft/` (Node puro): pool do PoB2, regras portadas, tabela de pesos como insumo, cálculo
analítico, Monte Carlo com semente, custo pelo serviço de mercado. A aba Craft continua como sandbox.

| Ferramenta | Entrada | Saída |
|---|---|---|
| `get_craft_pool` | base ou classe, nível, item atual, ação com omens | mods elegíveis com `chance.estimated` e `chance.uniform`, origem e data dos pesos |
| `list_craft_materials` | tipo de material, item | o que faz, se o motor modela, preço com fonte e data |
| `estimate_craft_cost` | item inicial, alvo (famílias e tier mínimo), rota, orçamento, tentativas, semente | método, chance dentro do orçamento, tentativas e custo (média, mediana, p90), materiais, sem preço, erro de amostragem, sensibilidade, suposições |
| `compare_craft_or_buy` | resultado do custo, preço de compra informado pelo jogador | diferença, chance de o craft sair mais barato, veredito (`craft`, `buy`, `too_close`) |

Todas com `source`, `as_of`, versão do PoB2 e avisos: `WEIGHTS_ARE_ESTIMATES`, `NO_WEIGHT_DATA`,
`DESECRATE_WEIGHTS_UNKNOWN`, `RULE_UNVERIFIED_FOR_1_0`, `NOT_MODELED`, `UNPRICED`, `NEEDS_PLAYER_PRICE`.

Perguntas que passam a ter resposta:

1. "Qual a chance de sair vida T3 ou melhor com um Exalted neste anel?" Uma faixa (estimado e uniforme), o custo de
   uma tentativa e a fonte.
2. "Quanto custa em média chegar a um anel com vida e duas resistências?" Custo mediano e percentil 90 de uma rota
   nomeada, com os materiais e o aviso sobre os pesos.
3. "Vale craftar ou comprar?" Com o preço que o jogador trouxe: a diferença, a chance de o craft sair mais barato e o
   que deixa a conta incerta. Sem preço: o Copiloto pede o preço e sugere os filtros.

## Regras

- **Clean-room (D1):** regras do motor herdado (MIT) e do texto do jogo; nada de código, dado ou peso do MultiTool.
- **GGG (D2):** só simulação e conselho. Nenhuma tecla enviada, nenhuma leitura de tela, nada por timer; o item chega
  pela tecla que já existe; preços pelo serviço de mercado, que já respeita os limites.
- **Trade (D6):** busca só por ação do jogador.
- **Privacidade:** cálculo local, sem telemetria, sem servidor nosso, funciona sem login.
- **Não atende hoje:** o aviso da fonte poe2db no `NOTICE.md`.

## Plano

| Etapa | Entrega | Esforço | Risco principal |
|---|---|---|---|
| 0 | Decisão sobre os pesos e o `NOTICE.md` | Muito pequeno | — |
| **1 (recomendada)** | Núcleo em módulo comum, pool do PoB2, `get_craft_pool`, `list_craft_materials`, "repetir até acertar" analítico, faixa | Médio | Casar a tabela de pesos com os mods do PoB2 (ids diferentes; em anel 171 de 203 casam por texto) |
| 2 | `estimate_craft_cost` com rotas nomeadas e Monte Carlo; painel "alvo e custo" | Médio a grande | Política de parada; CPU no processo main |
| 3 | `compare_craft_or_buy` e o botão na janela de preço | Pequeno a médio | Margem de erro do preço pedido |
| 4 | Desecrate corrigido, omens que faltam, regras conferidas em jogo | Grande, contínuo | Sem pesos para desecrate |
| 5 | Vaal, qualidade e o resto, com suposições declaradas | Médio | Probabilidades sem fonte |

A etapa 1 vem primeiro porque usa só o que foi verificado, responde algo que o Copiloto hoje não responde, não depende
do trade e mostra a incerteza dos pesos desde o primeiro número.

**Não fazer:** copiar pesos ou tabelas de ferramentas fechadas; raspar sites em runtime; deixar o modelo buscar no
trade; otimizador de "melhor craft"; número com falsa precisão ou só a média; inventar probabilidade para Vaal,
Recombinator ou desecrate; servidor de compartilhamento de crafts; reescrever a aba Craft.

## Verificação

Scripts fora do repositório (leem o repo e o PoB2 sem alterar nada), 2026-12-14, PoB2 0.26.0.

| Caso: vida máxima em anel de nível 82, Orb of Transmutation | Resultado |
|---|---|
| Motor herdado, analítico | 5,108% |
| Motor herdado, 200.000 aplicações | 5,096% |
| PoB2, elegibilidade com peso uniforme | 3,94% (8 tiers de 203) |

O motor sorteia conforme os próprios dados. A diferença para o PoB2 não é erro de cálculo: o PoB2 não tem o peso.

## Não verificado

Regras e chances em jogo; o poe2db em si (a natureza dos pesos vem dos dados versionados e de fontes secundárias); os
termos do Craft of Exile; a tabela Cargo da wiki; o app aberto; a margem de erro do preço de raro; a cobertura de preço
de todos os omens e ossos; o núcleo portado no app empacotado.

## Depois da avaliação: etapa 1 implementada (2026-12-14, D19)

- **Pesos:** opção A. A tabela herdada fica, rotulada como estimativa da comunidade; o `NOTICE.md` cita o poe2db.
- **Feito:** grupo `craft` no Copiloto (`get_craft_pool`, `list_craft_materials`, `estimate_craft_step`), com a
  chance pelos pesos estimados e a mesma conta com pesos iguais, e custo pelo mercado. O main usa uma cópia gerada do
  motor da aba Craft (`npm run craft:core`). Diferença para o plano: o pool vem da tabela herdada, não do PoB2; o
  PoB2 serve para avisar quando o valor de um tier diverge.
- **Medido (observado, `npm run test:copilot-craft`):** vida máxima em anel de nível 82 com Orb of Transmutation dá
  5,108% pelos pesos estimados e 3,941% com pesos iguais; a conta analítica bate com 40.000 aplicações do motor em
  amuleto (Transmutation) e em anel cheio (Chaos Orb).

### Defeitos herdados que continuam pendentes

Os dois foram achados na avaliação ("O que já temos") e **não foram corrigidos** nesta etapa.

1. **Valores de tier desatualizados.** Parte dos tiers dos dados herdados tem números de antes da 1.0 (em anéis, 32 de
   203 diferem do PoB2 0.26.0; vida máxima: 4 dos 8 tiers). A chance não muda com isso, mas o valor mostrado sim. A aba
   Craft mostra o número velho. O Copiloto avisa quando o tier pedido diverge do PoB2 do jogador e cita os dois textos;
   a correção é reimportar os dados (`npm run craft:data`) ou passar a ler os valores do PoB2.
2. **Revelação do desecrate.** O sorteio das três opções mistura mods normais com mods de desecrate de peso 1, e na
   prática quase nunca oferece um mod de desecrate (99,97% das revelações simuladas em anel sem nenhum). Vale para a
   aba Craft. O Copiloto não calcula desecrate (`NOT_MODELED`) justamente por isso e por não haver peso publicado
   para esses mods.

### Ainda não verificado

Regras e chances em jogo; o grupo `craft` dentro do app empacotado (os dados são lidos de
`dist/lodestar/browser/data/craft`); a cobertura de preço de todos os presságios, essências e ossos no poe.ninja.
