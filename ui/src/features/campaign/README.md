# features/campaign

Acompanhamento da campanha (`docs/decisoes.md` D32; como testar: `docs/campanha.md`).

- **Aba** `#/campanha` (`CampaignPage.tsx`): passo atual, setas, cronômetro por ato e total, e as abas Rota
  (`RouteList.tsx`), Bônus (`BonusList.tsx`) e Configurações (`CampaignSettings.tsx`). Partes comuns em `parts.tsx`.
- **HUD** `#/hud` (`HudPage.tsx`): a janela do HUD carrega o mesmo `ui/dist` nesse hash; `src/main.tsx` desenha só a
  página, sem shell, roteador nem provedores. Ela não guarda estado: recebe um `HudSnapshot` da janela principal e
  devolve comandos (`next`, `prev`, `pause`, `hide`).
- **Estado:** um `Tracker` por janela principal (`tracker.ts`), ligado à ponte em `runtime.ts` e iniciado pelo
  `<CampaignRuntime />` do shell (`hooks.ts`), então a rota segue o jogo em qualquer tela. `useCampaign()` lê o estado;
  `useCampaignSettings()` muda configurações pelo main.
- **Lógica pura** (`model.ts`, `route.ts`, `timer.ts`, `tracker.ts`): sem React, sem `@/`, imports com `.ts`, para os
  testes do Node (`npm run test:campaign-route`, `test:campaign-timer`).
- **Ponte simulada** (`mock.ts`): rota real de `content/campaign`, log inventado; registrada em `src/lib/bridge-mock.ts`.
- **Textos** em `text.ts` (prefixo `campaign.`). Nomes de áreas, chefes e itens ficam em inglês, como o jogo escreve
  (`ui/DESIGN.md` §9).

O que o processo main faz (log, janela do jogo, janela do HUD) está em `main/src/campaign/`; o contrato da ponte, em
`ipc/campaign.ts`. Nada daqui chega ao agente nem às ferramentas do copiloto.
