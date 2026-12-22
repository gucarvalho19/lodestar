# features/onboarding: primeiros passos
Entra aqui: a página `#/primeiros-passos` (D40) e o cartão "Próximo passo" da Visão geral. Cinco passos: Path of Building 2, IA (opcional), build de referência, meu personagem e primeira comparação.
Textos: `text.ts` desta pasta (chaves `onboarding.*`, pt-BR e en); rotas: `routes.tsx` desta pasta.
Ponte: `copilot.status` (PoB2 e IA) e a ferramenta `list_builds` (papéis). As telas de cada passo são das outras pastas: `PobBlock` e `AiStep` (`features/settings`), `ImportPanel` e `ReferenceCompare` (`features/build`).

| Arquivo | O quê |
|---|---|
| `state.ts` | Os passos, o que conta como feito (fatos do backend) e as escolhas do jogador em `localStorage` (`lodestar:onboarding`: visto, passos adiados, "agora não") |
| `hooks.ts` | `useOnboardingFacts` (lê os fatos) e `useOnboardingCommands` (comando da paleta) |
| `OnboardingPage.tsx` | A página: lista de passos à esquerda e o passo aberto; `?p=<passo>` abre em um passo |
| `NextStep.tsx` | O cartão da Visão geral: o passo que falta, o botão que o faz e, para uma build sem papel, "é a referência" / "é o meu personagem" |

Regras:
- O app abre a página sozinho só quando ela nunca foi aberta e não há build nenhuma (`shouldAutoOpen`). Quem já tem builds vê o cartão na Visão geral.
- É uma página do canvas, não um modal (`ui/DESIGN.md`). Cada passo diz por que existe e pode ficar para depois.
- Os fatos nunca são guardados aqui: PoB2, IA e papéis vêm sempre do backend. Nada sai do computador.

Para ver no navegador: `npm run ui:dev` e `http://localhost:<porta>/?firstrun#/copilot` (dados simulados, sem build nenhuma). A lógica de `state.ts` tem casos em `npm run test:copilot-ui`.
