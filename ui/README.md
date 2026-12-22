# Lodestar UI (React)

Interface do Build Lab: React 19 + Vite + TypeScript estrito + Tailwind v4 + shadcn/ui. É a única interface do app
desde a D32 (`docs/decisoes.md`); o `renderer/` em Angular saiu do repositório (D31 conta a origem). Regras visuais e de
UX: **[DESIGN.md](DESIGN.md)**.

## Rodar

Node 24 sozinho no PATH (ver `CLAUDE.md` da raiz). Da raiz do repositório:

| Comando | O que faz |
|---|---|
| `npm run ui:install` | Reinstala só as dependências de `ui/` (`npm ci --prefix ui`); o `npm ci` da raiz já faz isso no `postinstall` |
| `npm run ui:dev` | Vite em http://localhost:4310. Sem Electron, a ponte é simulada (dados inventados, selo "Dados simulados") |
| `npm run dev` | Os dois juntos: Vite e o Electron carregando a UI dele |
| `node scripts/dev-electron.mjs` | Só o Electron, com o Vite já no ar (`ELECTRON_DEV_URL=http://localhost:4310`); argumentos extras vão para o Electron, ex. `--remote-debugging-port=9344` |
| `npm run build` (ou `ui:build`) | Checagem de tipos e build em `ui/dist`, que é o que o app empacotado carrega |
| `npm run check:i18n` | Mesmas chaves e parâmetros em pt-BR e en, e toda chave usada no código com texto |
| `npm run ui:lint` | oxlint, falha com qualquer aviso |

Para testar sem mexer nos seus dados: `GDE_USER_DATA=<pasta>` e `LODESTAR_POB_PATH=<PoB2>` antes de `npm run dev`;
`LODESTAR_COPILOT_MOCK=1` usa o backend simulado do processo main. No navegador, `?mock` força a ponte simulada.

O app empacotado carrega `ui/dist/index.html` do disco (`RENDERER_DIR` em `main/src/app/constants.cjs`; o
`electron-builder` leva `ui/dist/**`), por isso o Vite gera caminhos relativos (`base: './'`).

## Estrutura

```
src/
  app/          casca: rotas (hash), tema, paleta de comandos, áreas, trilho, barra, layout de três zonas
  components/   ui/ (shadcn, gerado pelo CLI), icons.tsx (todos os ícones, Hugeicons gratuito) e os compartilhados
                do Lodestar (Page, Metric, ErrorState…)
  features/     uma pasta por área e por worker: agent, build, campaign, lab, onboarding, settings (README em cada uma)
  i18n/         pt-BR e en; legacy/ são os dicionários que vieram do renderer Angular (mesmas chaves)
  lib/          bridge.ts (window.exilado tipado por ../ipc), bridge-mock.ts, query.ts, tool-types.ts, format.ts
```

Os tipos da ponte vêm de `../ipc/` (alias `@ipc/*`); não os copie. Cada pasta de `features/` tem seu `routes.tsx` (o
`src/app/router.tsx` só os junta): troque ali o `AreaPlaceholder` pela página; `package.json` de `ui/` já tem as dependências previstas.

Ícones só pelo `@/components/icons` (D38): o módulo importa do Hugeicons gratuito um ícone por vez e aplica o padrão
(traço 2, `currentColor`, `aria-hidden` sem rótulo). Ícone que falta entra no módulo, com o nome que a tela usa; o que
o `npx shadcn add` gerar também passa a importar dele (regras em [DESIGN.md](DESIGN.md) §8).
