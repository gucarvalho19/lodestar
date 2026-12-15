# Copiloto: como testar (passo a passo para o dono)

Estado em 2026-12-14, branch `feat/copilot-mvp`, versão 0.8.6. O que está aqui foi feito no app empacotado
(`npm run dist`, executável portátil) nesta máquina; a seção "O que foi conferido" separa o observado do que ficou de
fora.

## Antes de começar

- **Windows 11 x64.**
- **Path of Building 2 (PoB2)**, instalado ou portátil. Testado com o 0.26.0 portátil (a pasta
  `F:\IA\Trabalhos\pob2-portable\v0.25.0`, atualizada pelo próprio PoB2: o nome ficou, o conteúdo é 0.26.0) e, antes,
  com o 0.25.0. O copiloto usa o PoB2 para todos os números; sem ele a aba Copiloto pede a pasta e não faz nada.
  Os números deste roteiro são os do **0.26.0**; o que muda de uma versão para a outra está em "PoB2 0.25.0 e 0.26.0",
  no fim.
- **Um provedor de IA**, para o chat (o resto da aba funciona sem):
  - **Claude Code (CLI)**: o `claude` instalado e logado na sua conta (`claude --version` no PowerShell). Não precisa de
    chave: usa a sua sessão. É o caminho testado.
  - **Anthropic**: uma chave da API (guardada cifrada pelo Windows, nunca em texto puro).
  - **OpenAI compatível**: URL `…/v1`, modelo e chave.
- **Voz (opcional)**: placa NVIDIA para a transcrição rápida (sem ela, CPU com um modelo menor) e o `uv` para instalar
  o runtime uma vez (passo 7).

Perguntas, itens, dados da build e as notas do jogador (seção 4.1) vão ao provedor escolhido, junto com cada
mensagem. Nada vai a serviço de IA enquanto o copiloto estiver desligado (o padrão).

## 1. Abrir o app

Gerar o executável (Node 24.21.0 sozinho no PATH, ver `CLAUDE.md` › Ambiente):

```powershell
npm ci; npm run dist
```

Saem em `release\`: `Lodestar-0.8.6-portatil.exe` (abre direto, sem instalar) e `Lodestar-0.8.6-instalador.exe`.

Para testar sem mexer nas configurações de uso normal, abra com uma pasta de dados descartável:

```powershell
$env:GDE_USER_DATA = 'F:\Temp\lodestar-teste'   # qualquer pasta vazia
& '.\release\Lodestar-0.8.6-portatil.exe'
```

Sem `GDE_USER_DATA`, o app usa `%APPDATA%\lodestar` (o copiloto fica em `%APPDATA%\lodestar\copilot`).

## 2. Configurar o PoB2 e o provedor

1. Aba **Copiloto** (menu de cima). Sem configuração, ela mostra os **Primeiros passos** (escolher o PoB2, escolher e
   ativar o provedor, importar build), marcando cada um quando fica pronto. **Configurações** (canto direito) abre a
   tela do copiloto; também dá para ir pela engrenagem › **Copiloto**.
2. **Pasta do PoB2**: cole o caminho ou use **Procurar**. Depois clique em **Validar**. Esperado: "Pasta válida
   0.26.0" (o número é a versão que o `manifest.xml` da pasta declara).
3. **Provedor de IA**: escolha **Claude Code · CLI**. Logo abaixo deve aparecer "claude-code · Disponível". Se
   aparecer um código no lugar (ex.: CLI não encontrada), confira o `claude` no PATH.
4. **Modelo**: `haiku` (mais barato e rápido) ou `sonnet`.
5. Marque **Ativar copiloto e permitir envio ao provedor**.
6. **Salvar e testar provedor**. Esperado: "Provedor respondeu".
7. **A pasta também vale para o Upgrader** (D23). Num perfil em que o Upgrader ainda não tem pasta do PoB2 (um
   `GDE_USER_DATA` novo, sem ter aberto Upgrader › Minhas builds, que procura um PoB2 instalado sozinho), o
   salvamento mostra mais uma linha: "O Upgrader não tinha pasta do PoB2 e passou a usar esta também." Abra o
   Upgrader sem reiniciar: a pasta já está lá. Salvando de novo, a linha não volta. Se o Upgrader já tinha uma pasta,
   ela fica como estava e a linha não aparece, mesmo que a pasta do Copiloto seja outra.

Para desligar: desmarque **Ativar copiloto** e salve. A build e as simulações continuam funcionando; só o chat para.

## 3. Importar uma build

As builds do Copiloto são as do **Upgrader** (D13): uma lista só e uma build ativa só. O que for importado aqui aparece
em Upgrader › Minhas builds, e o que for importado lá aparece aqui. Excluir e renomear, só no Upgrader. A tela do
Copiloto ainda não diz isso (frente da interface); o comportamento já é esse.

1. Aba **Copiloto** › **Build** › **Importar build**.
2. Escolha um arquivo `.xml` do PoB2 no botão de arquivo (ou cole um código ou link do PoB2 na caixa de texto) e
   clique em **Importar build**.
3. Build de teste: `scripts\fixtures\copilot\builds\ranger-deadeye.xml`. A primeira vez espera o PoB2 subir: de 6 a 17 s pela CLI e 36 s num teste do app empacotado (veja "Tempo de subida do motor", abaixo).
   Esperado:

   | Métrica | Valor |
   |---|---|
   | DPS | 974.002 |
   | EHP | 47.701 |
   | Vida | 1.677 |
   | Escudo | 1.895 |
   | Resistências | 75 / 75 / 75 / caos 35 |

   Avisos de espírito −193 e de mana. (Com o PoB2 0.25.0: DPS 2.529.885, EHP 48.037, escudo 1.918, espírito −91.) Também aparecem as habilidades e suportes e o equipamento.
4. **Por código do PoB2**: o mesmo resultado sai colando na caixa o código que o PoB2 exporta (ou o que a ferramenta
   `export_build` gera da fixture: `node scripts/copilot.mjs --data-dir <pasta> call export_build --json
   '{"format":"code"}'` depois de importar o XML).
5. **Por link**: cole o link na mesma caixa.
   - **pobb.in, poe2db, pastebin, rentry**: o app baixa a build do site com o User-Agent dele. Exemplo público usado
     no teste: `https://pobb.in/Gb9irfbJJydT` (Deadeye nível 95, Ice Shot): vida 1.482, ES 2.186 e resistências
     75/75/75/24 iguais às do site; DPS 160.401 e EHP 25.992 diferem do que o site mostra porque o Lodestar calcula
     com o preset de mapa dele por cima da configuração da build.
   - **Personagem do poe.ninja** (`https://poe.ninja/poe2/builds/<liga>/character/<conta>/<personagem>` ou
     `.../poe2/profile/<conta>/<liga>/character/<personagem>`): o Copiloto usa o mesmo leitor da aba Minha build
     (`main/src/copilot/site-importer.cjs`), que abre a página do site numa janela escondida do app e pega o PoB do
     personagem. A janela só aparece se o site pedir a verificação do Cloudflare, como em Minha build. Conferido no
     app em dev em 2026-12-14 com um personagem público da lista de Deadeyes da liga Conquerors of Wraeclast: em uns
     10 s a tela mostrou "Build adicionada a Upgrader › Minhas builds", a build "Deadeye Lv 96 · Ice Shot" (Ranger,
     DPS 48.489, EHP 24.081, vida 1.419), e Upgrader › Minhas builds passou a listá-la como "Seguindo". O perfil guarda
     o link em `sourceRef`.
   - **Link de PoB do poe.ninja** (`https://poe.ninja/poe2/pob/<id>`): pedido direto primeiro; se o site barrar, a
     mesma janela busca. Só nos testes automáticos, não conferido no app.
   - **Mobalytics e guias do PoE Vault**: entram quando o guia traz um código do PoB (Mobalytics) ou um link do
     pobb.in (PoE Vault). Só nos testes automáticos, não conferido no app.
   - **Sem PoB** (planner e guias do Maxroll, planner do PoE Vault, guia do Mobalytics sem código): a tela responde
     "Esse link não traz um Path of Building para o Copiloto calcular. Abra-o na aba Minha build, ou cole o código do
     PoB2." Para o Maxroll e o planner do PoE Vault, nenhum pedido sai do app.
   - **Outros erros**: personagem que não existe ou é privado, "Build não encontrada…"; site barrou, rede caiu ou
     janela fechada, as mesmas mensagens de Minha build. O mesmo link de novo em menos de 30 s pede para esperar.
     Link de outro site é recusado sem pedido nenhum.
   - **O mesmo link de novo atualiza a build** (D14), em vez de criar outra. Cole de novo um link já importado
     (depois de 30 s, no caso dos sites): Minhas builds continua com uma build só, com o mesmo nome. Se a build do
     site mudou, a tela diz "Esse link já estava em Minhas builds: a build foi atualizada e a versão anterior ficou em
     Revisões", e **Revisões** ganha uma revisão corrente com motivo `upgrader`. Se está igual, a tela diz "…a build
     continua igual: nada mudou" e nenhuma revisão nasce. O link pode vir escrito de outro jeito (com `www.`, barra
     final, `?utm_...` ou pelo link da lista de builds do poe.ninja). Código colado ou arquivo sempre criam build
     nova, e um perfil que aponta para um arquivo seu (aberto pelo Upgrader) nunca é sobrescrito. Conferido no app em
     dev em 2026-12-14 com o personagem do poe.ninja: duas importações, 1 build e 1 revisão; com o arquivo salvo
     alterado à mão para simular versão antiga, a terceira manteve 1 build e criou a revisão nova.
   - Fora do app (CLI, MCP) esses links continuam recusados com `UNAVAILABLE`: lá não existe a janela do app.

### Conferir a lista única (D13)

Com o app aberto numa pasta de dados descartável (`GDE_USER_DATA`):

1. Importe a Deadeye pelo Copiloto (passo 3). Abra **Upgrader** › **Minhas builds**: ela está na lista e é a build
   ativa. Em disco: `<pasta>\pob-builds\pob-<número>.xml` (o arquivo do Upgrader) e
   `<pasta>\copilot\builds\pob-<número>\r1.xml` (a cópia de trabalho do Copiloto).
2. Importe outra build pelo Upgrader (código ou arquivo) e escolha-a em Minhas builds. Volte ao Copiloto e reabra a aba:
   as duas aparecem e a ativa é a que você escolheu lá. Pelo chat, "liste minhas builds" mostra o mesmo.
3. No Copiloto, escolha a primeira de novo. No Upgrader, a build ativa mudou junto.
4. Equipe um item pelo chat (pede confirmação) ou salve uma revisão. O arquivo em `pob-builds\` não muda (mesma data
   e tamanho); a revisão nova está em `copilot\builds\<id>\r2.xml`.
5. Abra o arquivo da build no PoB2, mude algo e salve (ou importe de novo no Upgrader). No Copiloto, **Revisões**
   mostra uma revisão nova, com motivo `upgrader`, e os números passam a ser os do arquivo novo. As antigas continuam
   na lista.
6. Exclua a build em Upgrader › Minhas builds. No Copiloto ela some da lista; a pasta `copilot\builds\<id>\` continua
   no disco.
7. **Migração**: quem já tinha builds só no Copiloto (pasta `copilot\builds\` de uma versão anterior) deve vê-las em
   Upgrader › Minhas builds na primeira vez que abrir a aba Copiloto, com as revisões. `copilot\upgrader-migration.json`
   diz o que foi feito. As pastas antigas ficam onde estavam.

Sem o app: `npm run test:copilot-upgrader` cobre os mesmos casos (com `LODESTAR_POB_PATH`, também com o PoB2 real).
Os passos acima **não foram conferidos no app aberto** nesta rodada.

## 4. Conversar

O chat fica à direita da aba Copiloto.

1. Escreva "o que devo melhorar primeiro nesta build?" e clique em **Enviar**.
2. Esperado: aparecem as ferramentas chamadas ("Diagnóstico", "Calcular métricas", com **Ver detalhes**) e a
   resposta, formatada (listas, negrito, tabelas), cita os números do PoB2. Neste exemplo, com o PoB2 0.26.0: espírito −193, mana 221/s contra 48/s, caos 35%
   (faltam 40), vida 1.677 + ES 1.895.
3. Ações que gravam (salvar ou restaurar revisão, equipar item, mudar plano, gravar `.build` no jogo) param e pedem
   **confirmação** antes.
4. Links na resposta só abrem (no navegador do sistema) se forem `https:`; `http:` e outros aparecem como texto.
5. As conversas ficam em **Histórico de conversas**. **+ Nova** começa outra. Acima da caixa de texto aparecem
   perguntas prontas conforme a tela (ex.: "Vale trocar?" depois de simular um item).

### 4.1 Notas: o Copiloto lembra entre conversas (D15)

A tela das notas ainda não existe (o contrato está em `integracao-ui.md` §2.2). O que já dá para testar é o motor,
pelo chat do app ou pelo chat de terminal.

No app (com provedor configurado):

1. No chat, escreva: "Eu jogo SSF, então nunca me sugira comprar item. Lembre disso."
2. Esperado: aparece a ferramenta `add_note` (sem pedido de confirmação) e a resposta diz o que foi anotado.
3. Clique em **+ Nova** e pergunte algo como "minha resistência a caos está baixa, o que faço?".
4. Esperado: a resposta leva o SSF em conta (não sugere comprar), sem você repetir.
5. Para ver ou corrigir as notas enquanto não há tela: os arquivos `notes\player.json` e `notes\builds\<id>.json`
   dentro de `%APPDATA%\lodestar\copilot\` (ou da pasta de `GDE_USER_DATA`). São JSON legíveis; feche o app antes de
   editar à mão.

Pelo terminal, sem o app (use sempre uma pasta de dados descartável):

```sh
LODESTAR_POB_PATH=<PoB2> node scripts/copilot-chat.mjs --provider claude-code --model haiku --data-dir <pasta vazia> \
  --build scripts/fixtures/copilot/builds/ranger-deadeye.xml \
  --once "Eu jogo SSF, então nunca me sugira comprar item. Lembre disso para as próximas conversas."
LODESTAR_POB_PATH=<PoB2> node scripts/copilot-chat.mjs --provider claude-code --model haiku --data-dir <a mesma pasta> \
  --once "Minha resistência a caos está baixa. Qual o melhor jeito de resolver?"
```

Observado em 2026-12-14 (CLI `claude` 2.1.346, modelo haiku): a primeira conversa chamou `add_note` duas vezes (uma
nota do jogador, uma da build) e a segunda, uma conversa nova, respondeu "Como fechar os 40 pontos, sem comprar nada
(SSF)".

Privacidade: as notas ficam em arquivos neste computador e funcionam com o copiloto desligado. Elas saem daqui só
dentro de uma mensagem que você manda, para o provedor de IA que você escolheu. Não escreva nelas o que não quer
enviar. O Copiloto foi instruído a não anotar dado pessoal que não seja sobre o jogo, nem números ou preços.

## 5. Simular um item

1. Aba **Simular item**: cole o texto do item, como o jogo copia com Ctrl+C (cliente em inglês), ou use **Usar último
   item** (o último item que o app leu no jogo).
2. Clique em **Simular item**. Aparece o veredito e uma tabela antes/depois/Δ por slot, com a variação absoluta e a
   percentual (botões **Anel 1** / **Anel 2** quando o item cabe em mais de um).
3. Item de teste: `scripts\fixtures\copilot\items\anel-vida-resist.txt`, com a Deadeye ativa:

   | Slot | DPS | EHP | Aviso |
   |---|---|---|---|
   | Anel 1 | 974.002 → 838.876 (−135.126, −13,9%) | 47.701 → 50.004 (+4,8%) | frio cai de 75% para 66% |
   | Anel 2 | 974.002 → 703.758 (−27,8%) | 47.701 → 50.395 | frio e raio abaixo do teto |

   A tela arredonda a porcentagem para uma casa (o motor dá −13,87% e −27,75%). Com o PoB2 0.25.0 os valores absolutos
   eram outros (DPS de 2.529.885) e as porcentagens quase iguais (−13,78% e −27,57%).
4. **Explique esta simulação** manda o resultado ao chat.

## 6. Outras abas

- **Revisões**: salvar uma revisão, comparar duas, exportar e restaurar (restaurar pede confirmação).
- **Progressão**: **Diagnóstico** (problemas por gravidade com o número do PoB2), **Criar plano** e **Último plano**
  (plano por nível), **Próximos 3 pontos**, **Simular suportes** e **Exportar Planner (JSON)** (não grava nada na pasta
  do jogo).
  - **Próximos 3 pontos** usa o **Objetivo** escolhido ao lado (Equilibrado por padrão, Dano ou Defesa). Cada linha
    mostra a passiva e, lado a lado, a variação de DPS, de EHP e do golpe máximo, medidas no PoB2. Keystones ficam de
    fora, e uma passiva que derruba DPS, EHP ou golpe máximo em mais de 5% nunca é sugerida: aparece à parte, em "Com
    contrapartida forte", com os números da queda.
  - Na Deadeye, com o PoB2 0.26.0: Equilibrado sugere Evasion and Energy Shield (EHP +3,6%) e Fire Penetration duas
    vezes (DPS +3,5% e +3,4%); Dano sugere Fire Penetration (+3,5%) e Exposed to the Inferno (+13,4%). Pelo chat ou
    pela CLI, com `include_keystones: true`, Chaos Inoculation aparece só em `strong_tradeoffs`. (Com o 0.25.0:
    Equilibrado sugeria Evasion and Energy Shield e Evasion; Dano, Elemental Attack Damage e Shock Effect.)
- **Mercado**: cotação de moedas (poe.ninja e bolsa oficial, com origem e horário) e ranking de itens colados por
  ganho e preço. Item raro não tem preço automático.

## 7. Voz (opcional)

1. Configurações › Copiloto › **Voz do copiloto** › **Ativar voz**.
2. **Transcrição local** (o áudio não sai do computador). Na primeira vez, a seção mostra "O Whisper local não está
   instalado" e os dois comandos para o PowerShell: um que aponta `UV_PROJECT_ENVIRONMENT` para a pasta de dados e um
   `uv sync --project "<pasta do app>\resources\app.asar.unpacked\main\src\copilot\voice\sidecar" --extra gpu`.
   - Rode os comandos com o app aberto. No portátil, a pasta do app é temporária e muda a cada abertura; o runtime
     instalado fica na pasta de dados e continua valendo.
   - O modelo (1,6 GB, uma vez) baixa com `uvx --from huggingface_hub hf download
     mobiuslabsgmbh/faster-whisper-large-v3-turbo` (detalhes em `voz.md`).
3. **Verificar** e depois **Carregar agora**. Esperado: "Carregado na GPU em ~3,7 s".
   - Se o Python do Whisper estiver em outro lugar, use **Escolher Python…**: o diálogo de arquivo é do próprio app, que
     só aceita um `python.exe` que responda como Python 3. **Busca automática** volta a procurar nos lugares padrão. A
     janela não consegue gravar esse caminho por conta própria.
4. Atalho de falar: **F9** por padrão (toque para ligar e desligar, ou segure). Também há o botão de microfone no chat.
   A resposta pode ser lida com as vozes do Windows (**Ler respostas automaticamente**).

## 8. No jogo (overlay)

Com o PoE2 em primeiro plano, copie um item (Ctrl+C sobre o item, ou a tecla de item do app). A janela de item do app
mostra, além da informação de sempre, a avaliação do copiloto no slot sugerido pelo motor e um botão para pedir a
explicação. O item fica disponível em **Usar último item**. Nada é enviado ao jogo.

## PoB2 0.25.0 e 0.26.0

O Copiloto foi feito com o PoB2 0.25.0 e conferido depois com o 0.26.0 (2026-12-14), pela CLI e pelos testes, sem abrir
o app. Detalhes e causas em `ferramentas.md` › "PoB2 0.25.0 → 0.26.0".

- **Os números mudam com os dados do jogo.** O 0.26.0 trouxe os dados da versão 1.0 (gemas, bases e modificadores
  novos). Com a mesma build, a Deadeye de teste foi de 2.529.885 para 974.002 de DPS: o suporte Rakiata's Flow, que
  contava +120% de dano, passou a contar 0% (os dados dele mudaram), e uma passiva notável (Acceleration) deixou de
  ser alocada ao carregar; a Stormweaver subiu de 64.845 para 115.937. Vida e resistências das cinco builds de teste ficaram iguais ou
  a poucos pontos.
- **Gema que o PoB2 não conhece mais.** Uma build salva com uma gema que a versão nova renomeou ou tirou (na Titan de
  teste, Lightning Penetration, que virou Elemental Penetration) continua carregando, mas a gema não conta para nada.
  O Copiloto agora avisa: toda resposta sobre a build traz o aviso `UNRECOGNIZED_GEMS`, o Diagnóstico lista o problema
  e `list_skills` marca a gema. Para ver pela CLI (conferido): `node scripts/copilot.mjs --data-dir <pasta vazia> import
  --file scripts/fixtures/copilot/builds/warrior-titan.xml` e depois `... validate`: a importação mostra a linha
  `! UNRECOGNIZED_GEMS: ...` e o `validate` a issue `UNRECOGNIZED_GEM`. No app, a mesma build em Progressão ›
  Diagnóstico deve listar o problema (não conferido no app aberto).
- **Exportar Planner.** Com o 0.26.0, a árvore mais nova (1_0) sai com os ids do jogo; o aviso `PASSIVE_IDS_ARE_NAMES`
  (do 0.25.0) não aparece mais. A exportação da Titan, que quebrava no 0.26.0 por causa da gema acima, funciona e
  avisa que a gema ficou de fora.
- **O app aceita qualquer versão do PoB2** que tenha os arquivos esperados e mostra a que achou. O backend já diz
  quando a versão é mais nova ou mais antiga do que as conferidas e quando ela mudou desde a última vez
  (`docs/decisoes.md` D16; contrato em `integracao-ui.md` §2.3); **a tela ainda não mostra esses avisos**. Para ver
  pela CLI (conferido com o 0.26.0): `node scripts/copilot.mjs --data-dir <pasta vazia> status` traz `pob.tested`
  (`yes` com o 0.25.0 e o 0.26.0), `pob.tested_latest` e `pob_change`.

Com o 0.26.0 também passou o `test:copilot-e2e` (chat pelo CLI `claude`, modelo haiku: a resposta cita "PoB2 (0.26.0,
calculado agora"). Não conferido com o 0.26.0: o app aberto (dev ou empacotado), a voz e os links de site.

## Tempo de subida do motor (medido em 2026-12-14)

A primeira chamada que precisa do motor (importar, abrir a aba com uma build) paga duas coisas: o PoB2 subir (ler os
módulos Lua e os dados do jogo) e a primeira carga de uma build. Depois disso, carregar outra build leva de 0,03 a
1,5 s e as consultas, milissegundos. O processo fecha sozinho após 5 minutos parado e paga de novo na volta.

**Observado** nesta máquina (16 núcleos; durante as medições a CPU esteve entre 45% e 100% com outras tarefas e a
memória comprometida em 57 de 63 GB, então os números variam bastante), build `sorceress-stormweaver.xml`:

| Onde | PoB2 | Subida + primeira carga |
|---|---|---|
| Processo do motor sozinho, Node 24.21 | 0.26.0 | 5,5 a 8,6 s (5 medidas) |
| Idem | 0.25.0, pasta recém-extraída | 11,2 s, depois 9,5 s e 6,7 s |
| Idem, Electron 45.5 como Node | 0.26.0 | 9,4 a 9,9 s (3 medidas) |
| Idem, Electron 45.5 em `utilityProcess` (como no app) | 0.26.0 | 7,7 a 11,7 s (3 medidas) |
| Dois motores subindo ao mesmo tempo | 0.26.0 | cerca de 9 s cada |
| `npm run copilot -- import` (CLI inteira) | 0.26.0 | 6,5 a 17 s (6 medidas) |
| App empacotado portátil, perfil novo (teste de 2026-12-14) | 0.26.0 | 36,2 s na importação; 19,1 s ao reabrir |

- O 0.26.0 não é mais lento que o 0.25.0.
- A linha `copiloto: motor do PoB2 subiu {boot_ms, load_ms, spawn_ms, total_ms}` no `debug.log` (e na CLI com
  `--verbose`) separa as partes. Na CLI: `boot_ms` de 5,1 a 7,0 s, `load_ms` (primeira carga) de 4,7 a 5,5 s,
  `spawn_ms` de 0,1 a 0,4 s.
- **Não reproduzido fora do app**: os 36 s e os 19 s. **Inferido** (não medido): a pasta do PoB2 tinha sido regravada
  15 minutos antes do teste (arquivos recém-gravados custaram de 40% a 70% a mais na primeira leitura aqui, e o
  antivírus em tempo real estava ligado), o executável portátil roda de uma pasta temporária, a máquina estava com
  outras tarefas, e ao reabrir o app o Upgrader também sobe o motor dele. No próximo teste no app, a linha acima diz
  qual parte demorou.

## O que foi conferido no app empacotado (2026-12-14)

Esta seção é o registro da rodada com o **PoB2 0.25.0**; os números dela são os daquela versão.

Observado com o `Lodestar-0.8.6-portatil.exe` final da rodada 5 (132.103.339 bytes, sha256
`d18b250f72088278ba41ec605d211b3b48716c4697f86ee752c7d749e5d9ccfa`), aberto com `GDE_USER_DATA` numa pasta
descartável e dirigido pela porta de depuração do Chromium (`--remote-debugging-port`, só para o teste).

- Configurações: claude-code "Disponível", "Pasta válida 0.25.0", "Provedor respondeu".
- Importar a Deadeye pelo **código do PoB2** (gerado por `export_build` a partir da fixture) mostra DPS 2.529.885 e EHP
  48.037, como pelo XML. `import_build` levou 4,5 s (o PoB2 subindo).
- Importar pelo **link** `https://pobb.in/Gb9irfbJJydT` funcionou em 1,2 s (números no passo 3).
- Chat (claude-code, haiku): `diagnose_build` e `calc_stats`, turno de 9,5 s, resposta com os números do PoB2.
- Simular o anel: Anel 1 com DPS −348.707 (−13,8%) e EHP +4,8%, com o aviso do frio.
- Progressão › Próximos 3 pontos: o seletor abre em Equilibrado; sem Chaos Inoculation em Equilibrado (6,4 s) nem em
  Dano (9,9 s).
- Ponte: `copilotVoice.setConfig` com um caminho de Python responde `FORBIDDEN` e não grava nada;
  `openExternal` com `http:` ou `file:` devolve `false`.
- Ao fechar (`Browser.close`), não sobra processo (app, PoB2). Desta vez a pasta temporária do portátil ficou com o
  `Lodestar.exe` extraído (239 MB) e foi apagada à mão; na rodada 4 ela tinha sumido sozinha.
- Da rodada 4 (executável anterior, mesmo motor): voz carregada na GPU em 3,5 s e frase em pt-BR transcrita em 308 ms;
  aberto com `LODESTAR_COPILOT_MOCK=1`, o empacotado fica no host real.

Não conferido: instalador (só o portátil), o diálogo **Escolher Python…** clicado à mão (a recusa do caminho vindo da
janela e a checagem do Python têm teste, e a recusa foi vista no empacotado), microfone físico e a tecla F9, overlay
com o jogo aberto, contas Anthropic e OpenAI, gravação do `.build` na pasta do jogo e o app em inglês.
