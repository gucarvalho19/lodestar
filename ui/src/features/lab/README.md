# features/lab: experimentos, comparação e versões
Entra aqui: as áreas Laboratório (`#/copilot/lab`) e Revisões (`#/copilot/revisions`): quadro de experimento com candidatos, fronteira de Pareto e finalistas, comparação/diff entre revisões, grafo de branches e merge. Os componentes de visualização também são usados pelo chat (`features/agent`) quando chega um `info.view`.
Textos: `text.ts` desta pasta (chaves `lab.*`); rotas: `routes.tsx` desta pasta.
Ponte: `copilot.call` com `run_experiment`, `get_experiment`, `cancel_experiment`, `promote_experiment_candidate`, `list_revisions`, `diff_build_revisions`, `merge_build_branch`, `restore_revision`, `compare_builds` (formas em `docs/copiloto/ferramentas-referencia.md`; textos já prontos sob a chave `lab.*`).

## Contrato com as outras áreas
- **`LabView`** (`LabView.tsx`): `view` (tipo `LabViewRef`: `{type:'experiment', experiment}`, `{type:'comparison', a, b}`,
  `{type:'version_graph'}`, `{type:'scenario_matrix', matrix}`, todos com `build` opcional), `revision` (muda quando a ferramenta roda de novo: a vista relê os dados), `compact` (forma da
  coluna do chat: resumo, finalistas e "Abrir no laboratório"), `onAsk(text)`, `onOpen(view)`, `onChanged()`; `className` opcional.
- **Foco pela URL** do Laboratório: `#/copilot/lab?view=experiment&experiment=<id>`, `?view=comparison&a=<rev>&b=<rev>`,
  `?view=version_graph`, `?view=scenario_matrix&matrix=<id>` (`labViewSearch(view)` em `hooks.ts` monta a busca). Sem foco, abre o experimento mais recente.
- **Pedir ao agente** sem `onAsk`: a tela dispara em `window` o evento cancelável `lodestar:agent-ask` com `detail.text`. O chat
  que o atender chama `preventDefault()`; se ninguém atender, o texto vai para a área de transferência com um aviso.
- Ações que mudam a build (trocar de branch, apagar, restaurar, merge, promover candidato) pedem confirmação na tela: o
  `copilot.call` direto não passa pelo `confirm()` das ferramentas.
- Desenvolvimento: `#/copilot/lab/compact` (só em `npm run ui:dev`) mostra a forma compacta de cada vista na largura do chat.
- Matriz de cenários (D35, `ScenarioMatrix.tsx`): lê `get_scenario_matrix` pelo id; quem cria a matriz é o agente (`run_scenario_matrix`). O selo "cenário hipotético" (`HypotheticalBadge` em `shared.tsx`) marca o que inclui modificadores que o jogador não tem, e `ModifierList` mostra como o PoB2 leu cada linha.
- `mock.ts` responde, com dados inventados, às ferramentas acima menos `run_experiment` e `run_scenario_matrix` (quem cria experimento e matriz é o agente).
