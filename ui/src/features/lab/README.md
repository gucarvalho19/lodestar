# features/lab: experimentos, comparação e versões
Entra aqui: as áreas Laboratório (`#/copilot/lab`) e Revisões (`#/copilot/revisions`): quadro de experimento com candidatos, fronteira de Pareto e finalistas, comparação/diff entre revisões, grafo de branches e merge. Os componentes de visualização também são usados pelo chat (`features/agent`) quando chega um `info.view`.
Textos: `text.ts` desta pasta (chaves `lab.*`); rotas: `routes.tsx` desta pasta.
Ponte: `copilot.call` com `run_experiment`, `get_experiment`, `cancel_experiment`, `promote_experiment_candidate`, `list_revisions`, `diff_build_revisions`, `merge_build_branch`, `restore_revision`, `compare_builds` (formas em `docs/copiloto/ferramentas-referencia.md`; textos já prontos sob a chave `lab.*`).
