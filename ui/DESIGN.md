# Lodestar UI: direção de design

Contrato visual e de UX da interface nova (`ui/`). Quem constrói uma tela segue este arquivo; mudar um token aqui
exige mudar `src/index.css` no mesmo commit, e vice-versa. Decisão: `docs/decisoes.md` D31.

## 1. Ideia

**Um instrumento de laboratório, não um site de fã de jogo.** O jogador traz uma build, o agente propõe hipóteses, o
Path of Building 2 mede e a tela mostra o resultado com a fonte. A interface é neutra e precisa como um osciloscópio:
o que tem cor é dado, o resto é grafite e papel.

Referências que guiaram (Mobbin): Braintrust (experimentos em tabela densa com painel lateral), Retool e Figma
(agente ancorado ao lado do canvas), Plane e Mistral (compositor com seletor de modelo e sugestões), Klaviyo e
Profound (variantes com vencedor), PlanetScale e Devin (branches e diff).

## 2. Princípios

1. **O número é o herói.** Números grandes, alinhados (`tabular-nums`), com fonte e data embaixo. A tela formata;
   nunca calcula (regra do produto, `docs/copiloto/build-lab.md`).
2. **Cor só com significado.** Ciano = foco, seleção e ação principal. Verde/vermelho = melhor/pior *segundo o motor*.
   Âmbar = aviso do motor. Nada de cor decorativa.
3. **"Não verificado" não é "não funciona".** O que o PoB2 não modela aparece em cinza com borda tracejada e a palavra
   "não verificado", nunca em vermelho.
4. **Três zonas fixas.** Trilho (navegação) · canvas (artefatos) · agente (conversa). O agente não cobre o canvas: os
   dois ficam lado a lado e o jogador ajusta a divisória.
5. **Teclado primeiro.** Tudo que se faz com o mouse tem caminho pela paleta (Ctrl+K). Ctrl+J mostra/esconde o agente.
   No chat, Enter envia e Ctrl+Enter (ou Shift+Enter) quebra a linha, por preferência do dono; as caixas de colar texto
   com várias linhas (importar build, simular item) continuam enviando com Ctrl+Enter.
6. **Densidade de ferramenta.** Corpo 14 px, tabelas 13 px, sem cartões gigantes nem espaço vazio decorativo.
7. **Claro e escuro de verdade.** Os dois temas são desenhados, não um invertido do outro. Toda tela é conferida nos
   dois antes do merge.

## 3. Layout

| Zona | Medida | Notas |
|---|---|---|
| Barra superior | 52 px (`--topbar-h`) | Arrasta a janela (`.app-drag`). Igual ao `TOPBAR_PX` de `main/src/windowing/main-window.cjs`; `.pr-titlebar` deixa espaço para os botões da janela. |
| Trilho | 72 px | Ícone + uma palavra (`ui.rail.*`); nome completo no tooltip. Indicador ciano à esquerda no item ativo. Áreas em grupos separados por uma linha fina (`RAIL_GROUPS`); as que mostram uma build ficam esmaecidas, e continuam links, enquanto a lista de builds está vazia (D40). |
| Canvas | resto, mínimo 480 px | `Page` (`src/components/page.tsx`): cabeçalho com título, uma linha de contexto e ações; conteúdo rolável com `px-6 py-5`. Fundo `--canvas`. |
| Agente | 380 px padrão, 320 px mínimo, até 50 % | Redimensionável, recolhível (Ctrl+J, botão na barra). Estado salvo em `localStorage`. |

Grade interna: múltiplos de 4 px; espaçamento entre seções 24 px (`gap-6`), dentro de seção 12 px (`gap-3`), entre
itens de lista 6 px. Larguras de texto corrido limitadas (`max-w-prose`/`max-w-3xl`).

## 4. Cor (OKLCH, em `src/index.css`)

Neutros com leve tom frio (matiz 250-256), um acento ciano (matiz 212-218).

| Token | Claro | Escuro | Uso |
|---|---|---|---|
| `--background` | 0.975 0.003 250 | 0.165 0.006 256 | Barra, trilho, painel do agente |
| `--canvas` | 0.99 0.002 250 | 0.185 0.007 256 | Área central |
| `--card` | branco | 0.215 0.008 256 | Cartões, tabelas, listas |
| `--foreground` | 0.205 0.012 256 | 0.94 0.004 250 | Texto |
| `--muted-foreground` | 0.49 | 0.70 | Rótulos, texto secundário |
| `--subtle-foreground` | 0.62 | 0.56 | Metadados (fonte, data, contagens) |
| `--border` / `--border-strong` | 0.905 / 0.84 | 8 % / 15 % branco | Divisórias / hover |
| `--primary` (sinal) | 0.55 0.115 218 | 0.80 0.115 212 | Ação principal, foco, seleção, item ativo |
| `--signal-soft` | sinal a 10 % | sinal a 12 % | Fundo de selecionado |
| `--gain` / `--gain-soft` | 0.55 0.14 152 | 0.78 0.15 152 | Delta melhor (segundo o motor) |
| `--loss` / `--loss-soft` | 0.56 0.19 27 | 0.72 0.16 25 | Delta pior, resistência abaixo do teto avisada pelo motor |
| `--warn` / `--warn-soft` | 0.60 0.13 70 | 0.82 0.13 80 | Aviso do motor, "dados simulados" |
| `--chart-1…5` | ciano, laranja, verde, grafite, magenta | idem, mais claros | Séries de gráfico, nessa ordem |

Classes Tailwind correspondentes: `bg-canvas`, `text-subtle-foreground`, `border-border-strong`, `text-gain`,
`bg-gain-soft`, `text-loss`, `bg-loss-soft`, `text-warn`, `bg-warn-soft`, `bg-signal-soft`.

## 5. Tipografia

- **Geist** (variável) para tudo; **Geist Mono** para ids, revisões, branches, códigos de erro e de aviso. Empacotadas
  por `@fontsource-variable/*` (OFL-1.1, `NOTICE.md`). Nenhuma fonte de CDN.
- Escala: 11 px (metadado) · 12 px (rótulo) · 13 px (tabela, texto secundário) · 14 px (corpo) · 16 px (número
  pequeno) · 18 px (título de página) · 20 px (título de build, número médio) · 28 px (número principal).
- Pesos: 400 corpo, 500 rótulos fortes e números, 600 títulos. Sem itálico decorativo, sem caixa-alta corrida.
- Números: sempre `tabular-nums` (já é padrão em `table` e `.tabular`). Formatação por `Intl` no idioma do jogador
  (`src/lib/format.ts`). Valor ausente é "—", nunca 0.

## 6. Forma e profundidade

- Raio base `--radius: 0.5rem` (8 px): cartões e tabelas `rounded-xl` (11 px), controles `rounded-md`, selos
  `rounded-sm`.
- Bordas de 1 px fazem a separação; sombra só em camadas flutuantes (popover, diálogo, toast). Nada de gradiente de
  fundo, vidro ou brilho.

## 7. Movimento

- Curvas: `--ease-out-quint` (entradas), `--ease-in-out-quart` (trocas). Durações: 120 ms (hover), 180 ms
  (painéis, popovers), 240 ms (diálogos). Nada acima de 300 ms.
- Números mudam com **NumberFlow** (`src/components/metric.tsx`): o jogador vê o valor andar quando um experimento
  ou uma troca de build muda o resultado.
- Efeitos (Magic UI, Aceternity, React Bits, Animate UI) só quando explicam algo: progresso de experimento, caminho
  de um merge, candidato que virou finalista. Nunca em fundo, título ou carregamento.
- `prefers-reduced-motion` é respeitado: regra global em `index.css` e NumberFlow já desliga a animação.

## 8. Componentes e padrões

- Base: **shadcn/ui** (estilo `radix-nova`) em `src/components/ui/`. São arquivos do projeto gerados pelo CLI; ajuste
  por `className`, não reescreva. Componentes novos do shadcn: `npx shadcn@latest add <nome>` dentro de `ui/`; o
  `components.json` diz `"iconLibrary": "hugeicons"`, então o CLI escreve os ícones com `HugeiconsIcon` e importa do
  pacote: troque essas importações pelo módulo de ícones (abaixo) antes do commit.
- Compartilhados do Lodestar em `src/components/`: `Page`, `Section`, `ErrorState`, `Metric`, `AreaPlaceholder`.
- **Ícones** (D38): só do **Hugeicons gratuito** (`@hugeicons/core-free-icons`, MIT), e sempre por
  `src/components/icons.tsx`. Telas e componentes do shadcn importam de `@/components/icons`, nunca dos pacotes. O
  módulo importa um ícone por vez (o subcaminho do pacote, para o bundle levar só os usados) e aplica o padrão: caixa
  de 24 px (a classe `size-*` define o tamanho), `currentColor`, **traço 2** e `aria-hidden` quando o ícone não tem
  rótulo (`aria-*`, `role` ou `title`). O trilho e o `AreaPlaceholder` passam `strokeWidth={1.75}`. Ícone novo: ache o
  equivalente no conjunto gratuito, importe no módulo e exporte com o nome que a tela usa; nada do Hugeicons Pro.
- Leitura de dados: `useTool<T>(nome, args)` (`src/lib/query.ts`); ações: `useToolAction(nome, ferramentasARecarregar)`.
  Tipos dos resultados em `src/lib/tool-types.ts`. Exemplo completo: `src/features/build/BuildHome.tsx`.
- Build selecionada: `useSelectedBuild()` (`?build=` na rota, senão a ativa do backend).
- Paleta: cada área registra seus comandos com `useRegisterCommands('area.grupo', título, itensMemoizados)`.
- Estados: carregando = `Skeleton` com a forma do conteúdo; erro = `ErrorState` com o código do backend e "Tentar de
  novo"; vazio = caixa tracejada com uma frase do que fazer.
- Avisos: `toast` do Sonner, canto inferior esquerdo (o direito é do agente). Só para consequência de ação do jogador.
- Gavetas (Vaul, `drawer`) para detalhe de um item sem sair do canvas; `dialog` só para confirmar algo irreversível.
- Toda resposta de ferramenta mostra **fonte e data** (`source`, `as_of`) em texto de metadado.
- **Cenário hipotético** (D35): resultado que inclui modificadores que o jogador não tem leva o selo âmbar "cenário
  hipotético" (`HypotheticalBadge` em `features/lab/shared.tsx`), sempre visível ao lado do número, nunca só em dica.
  Linha hipotética que o PoB2 não leu segue o princípio 3: cinza tracejado, "não verificado" e o motivo.

## 9. Tom dos textos

- pt-BR primeiro, en com as mesmas chaves (`src/i18n/`). Frases curtas, no presente, falando com o jogador ("Escolha
  uma build na lista."). Sem exclamação, sem jargão de marketing, sem "Ops!".
- Erro diz o que aconteceu e o que fazer. Número diz de onde veio ("Fonte: PoB2 0.26.0 · 17/12 18:10").
- Nome do jogo, de itens e de gemas como vêm do PoB2, sem tradução inventada.
- Aviso obrigatório da GGG em inglês, visível em Ajuda e sobre (`GGG_DISCLAIMER` em `features/settings/HelpPage.tsx`).

## 10. O que NÃO fazer

- Dourado, marrom, pergaminho, serifa medieval, ornamento, textura: é a cara do fork original e do "site de fã".
- Roxo/índigo como acento; gradientes de IA; brilho e glassmorphism.
- Ícone, arte, fonte ou cor tirados do jogo, da GGG ou de outras ferramentas. Ícones só do Hugeicons gratuito, pelo
  módulo `src/components/icons.tsx` (§8); nada de ícone desenhado à mão, de outra biblioteca nem do Hugeicons Pro.
- Calcular, somar ou estimar número na tela. Pintar de vermelho o que o PoB2 não modela.
- Carregar qualquer coisa de fora em tempo de execução (CDN, fonte, imagem remota, telemetria). A CSP do build bloqueia.
- Modal para o que cabe no canvas; tooltip como único lugar de uma informação necessária.
- Animação em loop, carregamento com spinner de tela inteira, efeito de entrada em lista.

## 11. Bibliotecas

| Entrou | Por quê |
|---|---|
| shadcn/ui (Radix, estilo nova) | Sistema de componentes copiado para o projeto, acessível, fácil de ajustar por token |
| Radix (`radix-ui`) | Primitivos do shadcn escolhido: maduros, e é o que Magic UI, Aceternity e Animate UI assumem |
| cmdk | Paleta de comandos (via `command` do shadcn) |
| Sonner | Avisos (via `sonner` do shadcn, ligado ao tema próprio, sem `next-themes`) |
| Vaul | Gavetas (via `drawer` do shadcn) |
| NumberFlow (`@number-flow/react`) | Números que animam ao mudar, com respeito a movimento reduzido |
| react-resizable-panels | Divisória canvas/agente (via `resizable` do shadcn) |
| Recharts | Gráficos (via `chart` do shadcn): fronteira de Pareto e comparações do laboratório |
| motion | Animações pontuais e base dos efeitos de Magic UI/Aceternity/Animate UI, se um worker precisar |
| Hugeicons gratuito (`@hugeicons/react` + `@hugeicons/core-free-icons`, MIT) | Ícones, por ordem do dono (D38), pelo módulo `src/components/icons.tsx`: traço 2 por padrão, 1.75 no trilho |
| TanStack Query | Cache e recarga das chamadas à ponte; padrão único para as três áreas |
| React Router (hash) | Rotas `#/copilot`, `#/configuracoes`, `#/ajuda` que o processo main já abre |
| Geist / Geist Mono (Fontsource) | Fontes locais, OFL |

| Ficou de fora | Motivo |
|---|---|
| Base UI | O shadcn usa um primitivo ou outro; dois sistemas de foco e portal na mesma tela brigam. Radix ficou pela compatibilidade com os registros de efeitos. Reavaliar se o shadcn largar o Radix. |
| Magic UI, Aceternity, React Bits, Animate UI, Skiper UI, RareUI, BoardUI, affectUI, Beautiful UI | Nada instalado agora: são componentes copiados sob demanda. Quem usar um copia só aquele componente para `src/components/effects/`, confere a licença (Magic UI e Animate UI: MIT; Aceternity e Skiper: termos próprios, ler antes) e registra em `NOTICE.md`. |
| Bencho, fluidfunctionalism.com | Referências de estudo, não bibliotecas para instalar. |
| skill pick-ui-library | Não estava disponível nesta sessão; a escolha seguiu a lista do dono e o critério acima. |
| next-themes | Feito para Next.js e injeta script inline (a CSP bloqueia); tema próprio em `src/app/theme.tsx`. |
| lucide-react | Foi a biblioteca de ícones até a D38; saiu quando o dono escolheu o Hugeicons. |
| Hugeicons Pro (`@hugeicons-pro/*`) | Pago, com licença própria e token de registro; o app usa só o conjunto gratuito (D38). |
