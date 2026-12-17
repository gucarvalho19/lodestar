# Lodestar UI (React)

Interface nova do Build Lab: React 19 + Vite + TypeScript estrito + Tailwind v4 + shadcn/ui. Substitui aos poucos o
`renderer/` em Angular, que continua intacto até o dono aprovar a troca (`docs/decisoes.md` D30). Regras visuais e de
UX: **[DESIGN.md](DESIGN.md)**.

## Rodar

Node >= 24.15 sozinho no PATH (ver `CLAUDE.md` da raiz). Da raiz do repositório:

| Comando | O que faz |
|---|---|
| `npm run ui:install` | Instala as dependências de `ui/` (`npm ci --prefix ui`) |
| `npm run ui:dev` | Vite em http://localhost:4310. Sem Electron, a ponte é simulada (dados inventados, selo "Dados simulados") |
| `npm run ui:electron` | Abre o Electron carregando a UI do Vite (`ELECTRON_DEV_URL=http://localhost:4310`); argumentos extras vão para o Electron, ex. `-- --remote-debugging-port=9344` |
| `npm run ui:app` | Os dois juntos (Vite + Electron) |
| `npm run ui:build` | Checagem de tipos e build em `ui/dist` |
| `npm run ui:lint` | oxlint, falha com qualquer aviso |

Para testar sem mexer nos seus dados: `GDE_USER_DATA=<pasta>` e `LODESTAR_POB_PATH=<PoB2>` antes de `ui:electron`;
`LODESTAR_COPILOT_MOCK=1` usa o backend simulado do processo main. No navegador, `?mock` força a ponte simulada.

O app empacotado ainda carrega o Angular (`dist/lodestar/browser`, `main/src/app/constants.cjs`); apontar o
`npm run dist` para `ui/dist` é a próxima fase.

## Estrutura

```
src/
  app/          casca: rotas (hash), tema, paleta de comandos, áreas, trilho, barra, layout de três zonas
  components/   ui/ (shadcn, gerado pelo CLI) e os compartilhados do Lodestar (Page, Metric, ErrorState…)
  features/     uma pasta por área e por worker: agent, build, lab, settings (README em cada uma)
  i18n/         pt-BR e en; legacy/ é cópia dos dicionários do renderer Angular (mesmas chaves)
  lib/          bridge.ts (window.exilado tipado por ../ipc), bridge-mock.ts, query.ts, tool-types.ts, format.ts
```

Os tipos da ponte vêm de `../ipc/` (alias `@ipc/*`); não os copie. Cada pasta de `features/` tem seu `routes.tsx` (o
`src/app/router.tsx` só os junta): troque ali o `AreaPlaceholder` pela página; `package.json` de `ui/` já tem as dependências previstas.
