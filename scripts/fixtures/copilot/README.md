# Fixtures do copiloto

Usadas por `scripts/test-copilot-core.mjs` (só leitura de texto) e `scripts/test-copilot-engine.mjs` (PoB2 real), e
pelos exemplos de `docs/copiloto/ferramentas.md`.

## Builds (`builds/`)

XML do Path of Building 2, baixado pelo importador do app (`main/src/pob/pob-import.cjs`) em 2026-12-14. Builds públicas
de pobb.in, escolhidas para cobrir classes e estilos diferentes. Alterações feitas à mão: atributo `lastCharacterHash`
removido de `<Import>` em todas; notas (`<Notes>`) da `witch-minions.xml` esvaziadas (traziam um link de perfil do autor).
Nada mais foi tocado: os `<PlayerStat>` continuam os que o PoB do autor gravou (servem para comparar versões; ver
`docs/copiloto/poc-relatorio.md`).

| Arquivo | Origem | Classe / ascendência | Nível | Estilo | Árvore |
|---|---|---|---|---|---|
| `sorceress-stormweaver.xml` | cópia de `scripts/fixtures/follow/pob-zahduk.xml` (build do Zahduk, já no repositório herdado) | Sorceress / Stormweaver | 100 | feitiço, totem (Spell Totem + Arc), Mind Over Matter | 0_5 |
| `ranger-deadeye.xml` | https://pobb.in/cpygShRvRPjb | Ranger / Deadeye | 97 | ataque com projétil, crítico, híbrido vida/ES (Lightning Spear) | 0_5 |
| `mercenary-witchhunter.xml` | https://pobb.in/_vUvXKi3NlMr | Mercenary / Witchhunter | 97 | besta, gelo (Permafrost Bolts), métrica FullDPS | 0_5 |
| `witch-minions.xml` | https://pobb.in/XBg9FI-w7UHi | Witch (sem ascendência) | 60 | lacaios (Skeletal Sniper), métrica Minion.CombinedDPS | 0_3 |
| `warrior-titan.xml` | https://pobb.in/KB6Ar5SqP56D | Warrior / Titan | 90 | corpo a corpo, ataque rápido (Tempest Flurry), Resolute Technique | 0_3 |

## Itens (`items/`)

Texto no formato do Ctrl+C do jogo (cliente em inglês), escrito para os testes: bases conferidas em `Data/Bases` do PoB2
0.25.0; nomes de raros e valores dos mods inventados (plausíveis, não copiados de nenhum item real nem de outro
programa).

| Arquivo | Base | Para que serve |
|---|---|---|
| `anel-vida-resist.txt` | Sapphire Ring | anel com vida e resistências; dois slots compatíveis (Ring 1/Ring 2) |
| `amuleto-feitico.txt` | Lapis Amulet | +3 em feitiços: troca de dano por defesa num conjurador |
| `capacete-es.txt` | Ancestral Tiara | escudo de energia; perda de resistência (RES_DEFICIT_WORSENED) |
| `botas-velocidade.txt` | Quickslip Shoes | velocidade de movimento; na Deadeye derruba o requisito de Int (ATTRIBUTE_REQUIREMENT_UNMET) |
| `armadura-forca.txt` | Glorious Plate | requisito de 121 Str (o +38 Str do próprio item cobre o requisito na Stormweaver) |
| `besta-fisica.txt` | Gemini Crossbow | arma de duas mãos para a Witchhunter |
| `luvas-es.txt` | Vaal Gloves | luvas de ES para conjurador |
