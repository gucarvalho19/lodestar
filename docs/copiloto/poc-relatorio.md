# Relatório do PoC: PoB2 headless como motor do copiloto

> Nota (2026-12-14): este relatório é o registro do PoC com o **PoB2 0.25.0** e fica como está. Com o PoB2 0.26.0 os
> números das mesmas builds são outros (dados do jogo 1.0); a comparação está em `ferramentas.md` › "PoB2 0.25.0 →
> 0.26.0".

Data: 2026-12-14. Branch `gucarvalho19/copilot-core`. Pergunta do PoC: dá para usar o PoB2 headless herdado do Guia
(`main/src/pob/`) como motor de números do copiloto, com paridade com o próprio PoB2 e tempo de resposta aceitável?

Resposta curta: sim. No contexto `BUILD`, os números do copiloto são iguais aos que o PoB2 grava para o mesmo arquivo na
mesma versão (100% dos stats comparados, 5 builds). Uma simulação de item leva 0,2 s a 1 s; o custo é memória (~1 GB por
processo do PoB2 em uso contínuo).

## Ambiente

- Windows 11, Node 24.11.1 (o padrão da máquina; scripts e testes não precisam do Node 24.15 que o Angular exige).
- Path of Building Community PoE2 **0.25.0**, versão portátil (`manifest.xml`: `Version number="0.25.0"`; `changelog.txt`:
  `VERSION[0.25.0][2026/12/11]`, primeira com a árvore 1.0). LuaJIT carregado pelo koffi no processo herdado
  `pob-host-process.cjs`.
- Fixtures: 5 builds públicas (Sorceress/Stormweaver, Ranger/Deadeye, Mercenary/Witchhunter, Witch com lacaios,
  Warrior/Titan) e 7 itens em texto do jogo; origem em `scripts/fixtures/copilot/README.md`.

## Portão do PoC

`LODESTAR_POB_PATH=<pasta do PoB2> npm run test:copilot-engine`, saída real (2026-12-14):

```
ok  import_build: 5 fixture builds load in PoB2 (classes and styles) (9409 ms)
ok  calc_stats: real numbers per build (MAP context) (23 ms)
ok  simulate_item: real ring swap on the Deadeye, saved build unchanged (5362 ms)
ok  simulate_item: errors are clear (non-English text, not an item) (11 ms)
ok  BUILD context reproduces the stats PoB2 itself writes for the file (same version) (7187 ms)
ok  simulate_passives / simulate_gem_swap: deltas without changing the build (2568 ms)
ok  equip_item: new revision matches the simulation; restore and export round trip (939 ms)
ok  the numbers repeat in a second engine process (10254 ms)
ok  MCP stdio server: lists the tools and runs calc_stats (6533 ms)
tempos (ms): import p50 1258 max 5028 | calc_stats p50 4 | simulate_item p50 1053 max 1687
9 testes OK
```

- **Observado:** as 5 builds importam e calculam; a troca de anel na Deadeye dá vida 1677 → 1770 (Ring 1) e 1677 → 1864
  (Ring 2; o Kalandra's Touch no Ring 1 reflete o anel do Ring 2, por isso o dobro), com perda de resistência a frio
  sinalizada; a build salva não muda (mesma revisão, mesmo sha256).
- **Observado:** `calc_stats` e `simulate_item` devolvem exatamente os mesmos números num segundo processo do PoB2
  (comparação profunda dos objetos).
- **Observado:** o efeito de um item simulado (`simulate_item`) é igual ao da revisão gravada com o item (`equip_item`):
  EHP 34.524 → 30.997,65 nos dois caminhos (botas na Titan).

## Paridade

Duas comparações, com propósitos diferentes.

### 1. Copiloto x o próprio PoB2, mesma versão (é esta que valida o motor)

O PoB2 grava na build, ao salvar, os números da barra lateral (`<PlayerStat>`/`<MinionStat>`, escritos por
`buildMode:Save` em `Modules/Build.lua`). A operação `pristine_stats` (em `copilot_bridge.lua`) carrega o XML direto pelo
PoB, sem o contexto do `bridge.lua` e sem overrides do copiloto, como o PoB2 faz ao abrir o arquivo, e lê esses números.
Comparados com o snapshot do copiloto no contexto `BUILD`:

| Build | Stats comparados | Iguais (tolerância 1e-9 relativa) |
|---|---|---|
| sorceress-stormweaver | 51 | 51 |
| ranger-deadeye | 52 | 52 |
| mercenary-witchhunter | 51 | 51 |
| witch-minions (inclui `Minion.*`) | 59 | 59 |
| warrior-titan | 52 | 52 |

- **Observado:** 100% iguais. O teste `test:copilot-engine` repete essa conferência a cada execução.
- **Ressalva (inferido):** as duas leituras rodam o mesmo código de cálculo do PoB2 no mesmo processo; o que a comparação
  prova é que o caminho do copiloto (contexto, overrides, recálculo, coleta das métricas) não distorce os números. Não
  comparei com a janela do PoB2 aberta (a GUI não foi automatizada). Como o PoB2 grava esses mesmos valores a partir do
  mesmo `mainOutput`, a diferença para a GUI deve ser nula, mas isso não foi visto na tela.
- **Achado no caminho:** a primeira versão do contexto `BUILD` deixava a chave ausente como `nil`; o PoB2 usa o padrão da
  opção (o `enemyIsBoss` padrão é "Pinnacle"). Com `nil` a Titan dava 131.840 de DPS; com o padrão, 74.220, igual ao PoB2.
  Corrigido em `apply_config` (lê `Modules.ConfigOptions`, o mesmo do `ConfigTab`).

### 2. Copiloto x os números gravados pelo autor da build (versão antiga do PoB2)

Os `<PlayerStat>` que vieram nas fixtures foram gravados pelo PoB2 do autor, antes da 0.25.0.

| Build | Comparados | ≤ 0,1% | Maiores diferenças |
|---|---|---|---|
| sorceress-stormweaver | 51 | 39 | CombinedDPS 33.576 → 47.438 (ignição passou a contar: IgniteDPS 0 → 13.862), custo de mana −6,8% |
| ranger-deadeye | 52 | 43 | CombinedDPS +20%, SpiritUnreserved −184 → −91 |
| mercenary-witchhunter | 51 | 44 | todo o dano −20,9% (FullDPS 75.585 → 59.784) |
| witch-minions | 48 | 37 | evasão 248 → 8, EHP +43%, ES 877 → 918 |
| warrior-titan | 51 | 35 | CombinedDPS 59.034 → 74.220 (+25,7%) |

- **Observado:** vida, resistências, atributos e a maioria das defesas batem; dano e alguns valores de defesa mudam.
- **Inferido:** a diferença vem da versão do PoB2 (dados do jogo 1.0 na 0.25.0, árvore e gemas novas), não do copiloto,
  já que a comparação 1 bate 100% na mesma versão.

### Contextos MAP e BOSS

Por padrão o copiloto usa o preset `MAP` do `bridge.lua` (inimigo comum de mapa), não a configuração da build; os números
diferem do que o PoB2 mostra de propósito (ex.: Titan 87.104 em MAP, 75.439 em BOSS, 74.220 em BUILD). Todo resultado diz o
contexto e o inimigo usados (`assumptions`).

## Tempos

Medidos com `createCopilot` no Node, PoB2 0.25.0, 20 repetições por operação (10 para passivas e gemas), mesma máquina.
p50/p95 em milissegundos, incluindo a fila e o IPC com o processo do PoB.

| Operação | p50 | p95 | Observação |
|---|---|---|---|
| Boot do PoB2 + primeira importação (processo novo) | 4.893 | — | uma vez por sessão; 5–6,5 s nas outras execuções |
| Importar (motor já de pé) | 502–1.090 | — | por build |
| `calc_stats` com snapshot em cache | 4 | 5 | |
| Snapshot novo, mesma build carregada | 8 | 10 | |
| Snapshot trocando de build a cada chamada (recarrega o XML) | 574 | 1.007 | |
| `simulate_item` anel, 2 slots (Deadeye, 2,5 mi DPS) | 756 | 1.020 | |
| `simulate_item` botas, 1 slot (Titan) | 197 | 267 | |
| `simulate_item` amuleto (Stormweaver) | 266 | 653 | |
| `simulate_passives` (inclui recarregar a build depois) | 401 | 948 | |
| `simulate_gem_swap` (inclui recarregar a build depois) | 407 | 923 | |

- **Observado:** o processo do PoB2 morre sozinho depois de 5 min sem uso (comportamento herdado do `PobWorker`) e o
  próximo pedido paga o boot de novo (~5 s).

## Memória

| Medida | Valor |
|---|---|
| Processo do PoB2 depois de importar 5 builds | 582 MB privados (612 MB working set) |
| Mesmo processo depois de 60 trocas de build / 40 simulações | estabiliza em 995–1.057 MB privados |
| Heap Lua antes / depois de uma coleta completa | 389 MB → 190 MB (coleta levou 335 ms; a memória do processo não caiu) |
| Processo Node do copiloto (sem o PoB) | 62 MB |

- **Observado:** sem crescimento linear em 60 ciclos; o processo estabiliza em ~1 GB.
- **Inferido:** o excesso sobre o heap vivo (~190 MB) é folga do coletor do LuaJIT e páginas que o alocador não devolve.
  Dá para reduzir com `collectgarbage("setpause", ...)` ou uma coleta depois de operações que recarregam a build, ao custo
  de CPU; não foi feito.
- **Risco:** no app, com o upgrader herdado e o copiloto, são dois processos do PoB2 (até ~2 GB). Ver "Integração" em
  `ferramentas.md`.

## Mecânicas e métricas não cobertas

- **Personagem ao vivo:** nada vem do jogo nem da API da GGG (cadastro OAuth fechado, D5/D6); tudo sai da build importada.
  `get_character_state` lista isso como desconhecido.
- **Itens em outra língua:** o parser do PoB2 só lê o cliente em inglês.
- **Sets:** as ferramentas usam o item set, tree set e loadout ativos; não há ferramenta para trocar.
- **Passivas:** sem escolha de atributo em nós de atributo, sem pontos de weapon set, sem joias de socket.
- **`equip_item`:** só slots de equipamento (não grava joia na árvore).
- **Configuração:** só o inimigo (chefe, nível, resistências) tem campos próprios; o resto vai por `pob_config` com o nome
  cru da variável do PoB. Condições comuns ("inimigo em choque" etc.) não têm lista curada.
- **Métricas:** os deltas cobrem uma lista fixa de campos (dano, defesa, recursos, atributos, golpe máximo); o snapshot tem
  ~80 métricas do `bridge.lua`, e o resto da saída do PoB não é exposto.
- **`optimize_supports`:** não feito (precisa do catálogo de gemas da frente de conhecimento; ver `ferramentas.md`).

## Licença do PoB2 na versão usada

`LICENSE.md` da 0.25.0: "Path of Building Community", MIT, "Copyright (c) 2016 David Gowor". O Lodestar não copia código do
PoB2: carrega a instalação do usuário em tempo de execução (como o Guia já fazia). O `NOTICE.md` já cita o Path of Building
Community (PoE2).

## Desconhecido

- Paridade vista na GUI do PoB2 (não automatizei a janela).
- Comportamento com versões do PoB2 diferentes da 0.25.0 (só esta foi testada).
- Tempo e memória em máquinas mais fracas.
- Custo de dividir um único processo do PoB2 entre o upgrader e o copiloto.
