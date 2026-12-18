# Revisão de UX da interface nova (`ui/`)

Revisão de 2026-12-17, feita com a skill `revenue-centric-design` (playbook de Richard, @richardrx: conversão,
ativação, retenção e disciplina de funcionalidades). Branch `gucarvalho19/lodestar-ui-rcd`, a partir de
`gucarvalho19/lodestar-ui`.

## 1. Como a skill foi usada aqui

O Lodestar é gratuito e de código aberto, e não terá venda, plano pago nem monetização (regras da GGG, `CLAUDE.md`).
Da skill valeu o que serve a um produto gratuito: primeira impressão, ativação, onboarding, estados vazios, atrito,
hierarquia de atenção, textos, confiança na origem dos números, retenção e disciplina de funcionalidades.

**Não se aplica** e ficou de fora de propósito: preço, tabela de planos, isca (decoy), ancoragem de preço, trial com
cartão, upsell, urgência e escassez, prova social (depoimentos, contadores de usuários, logos), tela de cancelamento,
e-mail de progresso e teste A/B com telemetria. O app não tem telemetria (`CLAUDE.md`, regra 3); onde a skill pede
"session replay" ou métrica de ativação, a recomendação vira teste de uso com jogadores, observado ao vivo.

**Régua da revisão.** O momento "aha" é: o jogador importa uma build, pede ao agente para testar ideias e vê o quadro
de experimento com candidatos medidos pelo PoB2, a fronteira dano × defesa e a opção de guardar o melhor numa branch.
Cada tela foi medida por quanto aproxima ou afasta o jogador disso.

Princípios da skill mais usados (nome do mecanismo entre parênteses):

- Nunca entregar um painel vazio; o estado vazio aponta a próxima ação (*empty state* direcional).
- Entregar o resultado prometido antes de ensinar a mecânica; onboarding ativo, não passivo (*time-to-value*).
- A hierarquia de atenção decide o que o jogador usa; o que gera valor deve ser o mais saliente (*Von Restorff*,
  *attention hierarchy*).
- O padrão é a decisão que você tomou pelo jogador (*default effect*).
- A promessa cria dívida de expectativa quando o produto não a cumpre (*expectation debt*: "churn começa na landing").
- O fim de um fluxo pesa tanto quanto o pico (*peak-end*).
- Cada botão a mais cobra aluguel cognitivo (*Hick*, *Swiss Knife Index*).
- Linguagem simples gera confiança (*curse of knowledge*, *easy-speech bias*).

## 2. Método e o que foi observado

- **Observado no app rodando:** Vite na porta 4315 com a ponte simulada (`?mock`, selo "Dados simulados"), Chrome
  headless a 1440 × 900, temas claro e escuro, pt-BR e en, e o primeiro uso com `?firstrun`. Capturas antes e depois
  de cada tela foram feitas fora do repositório (pasta de trabalho local), com 24 telas antes e 35 depois.
- **Inferido do código:** o primeiro uso real (sem builds e sem PoB2). O `?firstrun` simula um provedor e um PoB2
  ausentes, mas ainda mostra as três builds simuladas, e a ponte simulada esconde o aviso de PoB2 ausente
  (`EngineNotices` em `ui/src/features/build/shared.tsx` testa `!s.mock`). O que se diz abaixo sobre a Visão geral
  vazia e o aviso de PoB2 vem da leitura de `BuildHome.tsx` e de `shared.tsx`.
- **Não testado:** o Electron com o backend real e o PoB2 de verdade.
- Os números da tela continuam todos vindos do backend: nenhuma das mudanças calcula, soma ou estima nada.

## 3. Tela por tela

Prioridade: **alta** = afasta o jogador do "aha" ou promete o que não entrega; **média** = atrito ou hierarquia que
atrasa; **baixa** = acabamento.

### Casca (barra, trilho, painel do agente)

| Achado | Prioridade | Origem | O que foi feito |
|---|---|---|---|
| "Explicar este resultado", "Pedir rodada de refino" e "Perguntar ao agente" com o painel do agente recolhido mandavam a pergunta sem mostrar a resposta: o jogador via só um aviso. | alta | observado | **Aplicado.** A casca abre o painel quando uma tela pede algo ao agente (`AppShell.tsx`). Conferido com o painel fechado: a pergunta aparece e o painel abre. |
| Trilho diz "Versões"; o título da página e o tooltip dizem "Revisões". | baixa | observado | Recomendado: um só nome (sugestão: "Versões" no trilho e no título, "revisão" para cada ponto do histórico). Não mudei porque `cp.revisions` vem dos dicionários antigos e aparece em outras telas. |

### Paleta de comandos (Ctrl+K)

| Achado | Prioridade | Origem | O que foi feito |
|---|---|---|---|
| A paleta é o caminho principal (`DESIGN.md` §2.5), mas não falava com o agente: digitar um pedido terminava em "Nada encontrado." | média | observado | **Aplicado.** Com três ou mais letras, aparece "Perguntar ao agente: “…”"; Enter manda o texto ao agente com a build selecionada. O placeholder diz que dá para escrever ao agente. Se o agente estiver ocupado ou desligado, o texto vai para a área de transferência com um aviso. |

### Início (Visão geral)

| Achado | Prioridade | Origem | O que foi feito |
|---|---|---|---|
| Com build selecionada, a tela mostra os números mas nenhum caminho para o laboratório; o "aha" só aparece se o jogador descobrir a área Lab ou escrever no chat. | alta | observado | Em parte. A primeira sugestão do agente nesta tela agora é o experimento (ver Agente). **Recomendado** (arquivo reservado, `BuildHome.tsx`): um botão "Pedir experimento" ao lado de "Ver tudo da build" e, no resumo, a linha do último experimento da build ("Mais dano sem perder defesa · 3 finalistas"), que leva ao quadro. |
| Lista vazia ("Traga sua primeira build"): o texto parava em "o agente trabalha em cima deles", sem dizer o que vem depois. | média | inferido | **Aplicado** (só texto, `build.welcome.body`): diz que depois vem o experimento, medido pelo PoB2, com a melhor ideia guardada numa branch. |
| Sem PoB2, a importação falha, mas o aviso era informativo ("Configure a pasta do PoB2 para começar.") com um botão secundário. | média | inferido | **Aplicado** (`EngineNotices`): o texto diz que sem PoB2 nada é calculado nem importado, e o botão "Apontar o PoB2" virou o principal. **Recomendado** (arquivo reservado): no estado vazio, mostrar os passos na ordem (PoB2, importar, pedir experimento) em vez de só o painel de importação. |
| Cartão de build mostra revisões e branches, não experimentos. | baixa | observado | Recomendado (arquivo reservado): contar experimentos no cartão. É um motivo para voltar (*sunk cost*, histórico acumulado). |

### Build (Números, Skills, Itens, Árvore, Simulação, Diagnóstico)

| Achado | Prioridade | Origem | O que foi feito |
|---|---|---|---|
| A área mostra tudo da build e nenhuma saída para o experimento: o jogador vê a resistência a raios em vermelho e não tem um passo seguinte na tela. | média | observado | **Aplicado.** "Pedir experimento" no cabeçalho (`BuildActions.tsx`), que entrega ao agente o pedido padrão com a build aberta. |
| Abas com dados densos e bem rotulados; valores ausentes como "—"; destaque da pior resistência pelo motor. | — | observado | Nada a mudar. |
| Diagnóstico: cada problema podia ter "Testar uma correção", que vira pedido de experimento. | baixa | inferido | Recomendado. |

### Laboratório

| Achado | Prioridade | Origem | O que foi feito |
|---|---|---|---|
| Build sem experimentos: a lista repetia a mesma frase duas vezes e a área principal dizia "Nada em foco. Abra um experimento da lista", sem nada para abrir. É a tela do "aha" vazia e sem direção. | alta | observado | **Aplicado.** "Seu primeiro experimento": o que o quadro vai mostrar (candidatos medidos, fronteira, guardar numa branch) e três pedidos que vão direto ao agente, o primeiro em destaque. A lista vazia diz só onde os experimentos vão aparecer. |
| Quadro concluído: os finalistas e o "guardar numa branch" ficavam depois da base, do gráfico e da tabela de dez linhas; com o agente aberto, o detalhe cai para baixo da tabela e só aparece depois de escolher um candidato. | alta | observado | **Aplicado.** "Finalistas" logo depois do cabeçalho: os três primeiros que o backend escolheu, com a variação de dano e de defesa que ele mediu, a branch se já foi guardado, e a frase "Escolha um finalista para ver o que muda e guardá-lo numa branch". Um clique abre o detalhe com o botão de guardar. Sem finalistas, a frase do backend sobre o motivo. |
| Coluna "Jev (opinião)" aparece com "—" em todas as linhas quando o Jev está desligado. | baixa | observado | Recomendado: esconder a coluna quando nenhum candidato tiver avaliação. |
| Guardar um candidato termina num aviso no canto (*peak-end*: o fim do fluxo mais importante é um toast). | baixa | observado | Recomendado: no detalhe, depois de guardar, oferecer "Comparar com a atual" e "Abrir a branch" ali mesmo. Sem animação de comemoração (`DESIGN.md` §7). |

### Versões (Revisões)

| Achado | Prioridade | Origem | O que foi feito |
|---|---|---|---|
| "Nova branch" aparecia duas vezes: no cabeçalho e ao lado da lista de branches. | média | observado | **Aplicado.** Fica o da lista, perto do que cria; a paleta mantém o comando. |
| Histórico, branches e comparação bem resolvidos; cada revisão mostra de onde veio (experimento, mudança, importação). É a principal razão para voltar (*vault effect*). | — | observado | Nada a mudar. |

### Item (Simular item)

| Achado | Prioridade | Origem | O que foi feito |
|---|---|---|---|
| Estado vazio direcional ("Cole um item para comparar"), atalho Ctrl+Enter, aviso de que nada é salvo. | — | observado | Nada a mudar. |
| Depois do resultado, "Perguntar ao agente" existe; um "Testar este item num experimento junto de outras ideias" levaria ao quadro. | baixa | inferido | Recomendado. |

### Plano (Progressão)

| Achado | Prioridade | Origem | O que foi feito |
|---|---|---|---|
| "Criar plano" e "Exportar arquivo .build" eram dois botões cheios na mesma tela. | média | observado | **Aplicado.** Exportar virou ação secundária (contorno). |

### Mercado

| Achado | Prioridade | Origem | O que foi feito |
|---|---|---|---|
| A fonte dizia "atualiza about hourly": texto livre em inglês que vem do provedor (`main/src/copilot/market/providers/ninja.cjs`). | média | observado | **Aplicado** na tela: o valor conhecido é dito no idioma do jogador; outro valor aparece como veio. **Recomendado** (arquivo reservado, `main/**`): o backend mandar um código (`hourly`) em vez de frase. |
| "Converter" ocupava a largura toda e era o elemento mais forte de uma área secundária. | média | observado | **Aplicado.** Botão do tamanho do texto. |

### Notas

| Achado | Prioridade | Origem | O que foi feito |
|---|---|---|---|
| Notas do jogador e da build, com autor (você ou agente), limite e aviso do que sai do computador. É a personalização acumulada que faz o agente melhorar com o uso (*switching cost* de dados). | — | observado | Nada a mudar. |
| Fora da área Notas, o jogador não vê que o agente usa as notas (só a linha "2 notas suas e 2 notas da build foram com a mensagem" no chat). | baixa | observado | Recomendado: citar as notas no texto do agente pronto quando houver alguma. |

### Agente

| Achado | Prioridade | Origem | O que foi feito |
|---|---|---|---|
| No laboratório de uma build sem experimentos, as sugestões eram "Refine o melhor candidato do último experimento" e "Explique os finalistas do último experimento". | alta | observado | **Aplicado.** Sem experimentos, as sugestões são o experimento padrão, três trocas de suporte e "O que dá para fazer no Build Lab?". |
| Na Visão geral e na Build, nenhuma sugestão levava ao quadro de experimento de forma explícita; as três tinham o mesmo peso. | alta | observado | **Aplicado.** A primeira sugestão com build é o experimento, com ícone e uma linha do que ela abre ("Abre um quadro com cada ideia medida pelo PoB2"). É o padrão que leva ao "aha" (*default effect*, *Von Restorff*). |
| O texto de boas-vindas ("Peça uma análise, uma troca ou um experimento…") não dizia o que o experimento entrega. | média | observado | **Aplicado.** "O agente propõe as ideias, o PoB2 mede cada uma e você escolhe qual guardar numa branch." |
| Agente desligado: "Escolha um em Configurações para conversar" não dizia que os experimentos dependem dele. | média | observado | **Aplicado.** O texto diz que é o agente que propõe e roda os experimentos e que as telas de build, item, plano e mercado funcionam sem ele. Desligado ou ocupado, o agente não "aceita" o pedido de uma tela, e a tela copia o texto em vez de perdê-lo. |

### Ajustes e primeiro uso

| Achado | Prioridade | Origem | O que foi feito |
|---|---|---|---|
| O passo da IA dizia "Opcional. Sem provedor, o laboratório funciona pelas telas", mas sem agente não há experimento: promessa maior que a entrega (*expectation debt*). | alta | observado | **Aplicado.** "É o agente que propõe e roda os experimentos. Dá para seguir sem IA: as telas de build, item, plano e mercado funcionam e nada é enviado." |
| O último passo terminava em "Ir para a visão geral" e "Abrir notas", e dizia para importar "pela área Build", onde a importação não fica. O fim do onboarding não levava à primeira ação de valor. | alta | observado | **Aplicado.** O botão principal é "Importar a primeira build" (abre a importação na Visão geral). Sem PoB2, o principal é "Apontar o PoB2 primeiro", que volta ao passo 1. Três linhas mostram o caminho até o experimento (ou, sem IA, o que funciona sem ela). Saiu "Abrir notas". |
| O primeiro uso só aparece em Configurações; o app abre na Visão geral. | média | inferido | Recomendado (rotas e `BuildHome.tsx`, reservados): na primeira abertura sem PoB2 e sem provedor, abrir direto os "Primeiros passos". O aviso "Apontar o PoB2" na Visão geral cobre parte disso. |
| Configurações completas: blocos com o que sai do computador, busca com Ctrl+F. | — | observado | Nada a mudar. |

### Ajuda

| Achado | Prioridade | Origem | O que foi feito |
|---|---|---|---|
| "Como começar" terminava em "Pergunte no chat ou use as abas…", sem citar o experimento. | média | observado | **Aplicado.** O quarto passo é pedir um experimento; as abas vêm depois, na mesma frase. |
| Aviso da GGG em inglês visível no rodapé; seção "Independente do jogo" clara. | — | observado | Nada a mudar. |

## 4. Mudanças pedidas em arquivos reservados ao coordenador

Não editei estes arquivos; ficam como pedido:

1. `ui/src/features/build/BuildHome.tsx`: botão "Pedir experimento" junto do resumo da build selecionada (pode usar
   `ExperimentButton` de `BuildActions.tsx`); linha do último experimento da build com link para o quadro; no estado
   vazio, os passos na ordem (PoB2, importar, pedir experimento); contagem de experimentos no cartão de build.
2. Primeira abertura: levar a `#/configuracoes` (primeiros passos) quando não houver PoB2 nem provedor. Pode morar em
   `BuildHome.tsx` ou nas rotas; o critério já existe em `isFirstRun` (`ui/src/features/settings/lib.ts`).
3. `ui/src/features/build/mock.ts`: no `?firstrun`, devolver a lista de builds vazia, para o primeiro uso simulado
   mostrar o estado vazio de verdade. Hoje ele mostra as três builds de exemplo.
4. `main/src/copilot/market/providers/ninja.cjs`: mandar o intervalo de atualização como código (`hourly`) além da
   frase, para a tela traduzir sem reconhecer texto.

## 5. Commits

Um por tela, em `gucarvalho19/lodestar-ui-rcd`:

- casca: abrir o agente quando uma tela pede algo a ele;
- paleta: perguntar ao agente o que foi digitado (e a correção para o grupo aparecer sem resultado);
- agente: experimento como primeira sugestão;
- primeiro uso: terminar na primeira build, com o caminho até o experimento;
- laboratório: primeiro experimento e finalistas no topo (e o ícone de risco sem `role=img`);
- início e build: do número ao experimento;
- versões: um só "Nova branch";
- plano: exportar .build como ação secundária;
- mercado: intervalo do poe.ninja em português e conversor menor;
- ajuda: o quarto passo é pedir um experimento.

Conferido: `npm run ui:build` e `npm run ui:lint` passam; chaves novas nos dois idiomas; temas claro e escuro nas telas
mudadas; elementos novos são botões nativos com o anel de foco do projeto; nenhuma animação nova.
