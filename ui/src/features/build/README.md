# features/build: a build e suas abas
Entra aqui: Visão geral (`BuildHome.tsx`, a tela de prova e o padrão a copiar), Build (`#/copilot/build`: skills, itens, árvore, configuração, importar/exportar), Simular item, Progressão e Mercado.
Textos: `text.ts` desta pasta (chaves `build.*`); rotas: `routes.tsx` desta pasta.
Ponte: `copilot.call` com `list_builds`, `load_build`, `get_build_summary`, `calc_stats`, `get_defenses`, `import_build`, `export_build`, `simulate_item`, `create_progression_plan`, `get_market_prices` (tipos em `src/lib/tool-types.ts`; acrescente lá o que usar).
