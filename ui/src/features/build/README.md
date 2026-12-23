# features/build: a build e suas abas
Telas (rotas em `routes.tsx`; a Visão geral carrega com o app, as outras na primeira visita):
- `#/copilot` (`BuildHome.tsx`): lista de builds, menu de cada build (`BuildMenu` em `BuildActions.tsx`: tornar ativa `load_build`,
  renomear `rename_build`, excluir `delete_build`, e o papel da build, `set_build_role`, D40), resumo da selecionada,
  importação por papel (`ImportPanel.tsx`, `?import=reference|character|1`; código, XML, arquivo ou link; com um
  personagem já marcado, o código pode virar versão nova dele: `import_build` com `update`), o próximo passo dos
  primeiros passos (`features/onboarding/NextStep.tsx`), o relatório da última importação do planejador
  (`PlannerReport.tsx` com `import-report.ts`: abre uma vez e vira uma linha) e a comparação do personagem com a
  referência (`ReferenceCompare.tsx`: `list_build_stages` com o nível do personagem e `compare_builds`; dentro dela, "O que
  trocar primeiro", `ReferenceChanges.tsx` com `rank_reference_changes`, D43, simulado em `reference-changes-mock.ts`)
  e build do zero (`NewBuildPanel.tsx`, `?new=1`, D35: `list_build_classes` e `create_build`; a build nasce vazia e o agente monta).
- `#/copilot/build` (`BuildPage.tsx`, aba em `?tab=`): números (`calc_stats`, `get_defenses`), skills e itens
  (`BuildLoadout.tsx`: `list_skills`, `list_items`), árvore (`get_build_summary` com notáveis), simulação
  (`SimulationTab.tsx`: `get_simulation_config`, `set_simulation_config`, `get_engine_status`) e diagnóstico
  (`diagnose_build`, `validate_build`).
- `#/copilot/item` (`ItemPage.tsx`): `simulate_item`, antes e depois por espaço, e "Perguntar ao agente".
- `#/copilot/progression` (`ProgressionPage.tsx`): `create_progression_plan`, `get_progression_plan`,
  `update_progression_plan`; exportação para o planejador do jogo (`export_build_planner` + `bridge.files.saveExport`,
  como a tela antiga: a ponte IPC recusa `save_build_planner_file`).
- `#/copilot/market` (`MarketPage.tsx`): `list_leagues`, `get_market_prices`, `get_price_history`, `convert_currency`.

Apoio: `engine-text.ts` (avisos e palavras do motor em texto, porte de `renderer/src/web/copilot/adapter.ts`),
`shared.tsx` (fonte e data, erro com código traduzido, avisos do PoB2, estado sem build), `hooks.ts`, `commands.ts`
(paleta), `types.ts` (formato das respostas usadas aqui), `text.ts` (chaves `build.*`, pt-BR e en).
`mock.ts` responde as ferramentas acima na ponte simulada (`npm run ui:dev`); os dados são inventados.

"Perguntar ao agente" (`agent-ask.ts`): a tela dispara `window` `CustomEvent('lodestar:agent-ask', { detail: { text,
context, handled: false } })`. Quem abre o agente marca `detail.handled = true`; se ninguém marcar, a tela copia a
pergunta para a área de transferência e avisa.

Nada é calculado na tela: números, variações, tendências e prazos vêm do backend; o que ele marca como heurística
aparece com a etiqueta "Heurística".
