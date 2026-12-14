# Copiloto: como testar (passo a passo para o dono)

Estado em 2026-12-14, branch `feat/copilot-mvp`, versão 0.8.6. O que está aqui foi feito no app empacotado
(`npm run dist`, executável portátil) nesta máquina; a seção "O que foi conferido" separa o observado do que ficou de
fora.

## Antes de começar

- **Windows 11 x64.**
- **Path of Building 2 (PoB2)**, instalado ou portátil. Testado com o 0.25.0 portátil
  (`F:\IA\Trabalhos\pob2-portable\v0.25.0`). O copiloto usa o PoB2 para todos os números; sem ele a aba Copiloto pede
  a pasta e não faz nada.
- **Um provedor de IA**, para o chat (o resto da aba funciona sem):
  - **Claude Code (CLI)**: o `claude` instalado e logado na sua conta (`claude --version` no PowerShell). Não precisa de
    chave: usa a sua sessão. É o caminho testado.
  - **Anthropic**: uma chave da API (guardada cifrada pelo Windows, nunca em texto puro).
  - **OpenAI compatível**: URL `…/v1`, modelo e chave.
- **Voz (opcional)**: placa NVIDIA para a transcrição rápida (sem ela, CPU com um modelo menor) e o `uv` para instalar
  o runtime uma vez (passo 7).

Perguntas, itens e dados da build vão ao provedor escolhido. Nada vai a serviço de IA enquanto o copiloto estiver
desligado (o padrão).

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
   0.25.0".
3. **Provedor de IA**: escolha **Claude Code · CLI**. Logo abaixo deve aparecer "claude-code · Disponível". Se
   aparecer um código no lugar (ex.: CLI não encontrada), confira o `claude` no PATH.
4. **Modelo**: `haiku` (mais barato e rápido) ou `sonnet`.
5. Marque **Ativar copiloto e permitir envio ao provedor**.
6. **Salvar e testar provedor**. Esperado: "Provedor respondeu".

Para desligar: desmarque **Ativar copiloto** e salve. A build e as simulações continuam funcionando; só o chat para.

## 3. Importar uma build

1. Aba **Copiloto** › **Build** › **Importar build**.
2. Escolha um arquivo `.xml` do PoB2 no botão de arquivo (ou cole um código ou link do PoB2 na caixa de texto) e
   clique em **Importar build**.
3. Build de teste: `scripts\fixtures\copilot\builds\ranger-deadeye.xml`. Leva de 5 a 7 s na primeira vez (o PoB2 sobe).
   Esperado:

   | Métrica | Valor |
   |---|---|
   | DPS | 2.529.885 |
   | EHP | 48.037 |
   | Vida | 1.677 |
   | Escudo | 1.918 |
   | Resistências | 75 / 75 / 75 / caos 35 |

   Avisos de espírito −91 e de mana. Também aparecem as habilidades e suportes e o equipamento.

## 4. Conversar

O chat fica à direita da aba Copiloto.

1. Escreva "o que devo melhorar primeiro nesta build?" e clique em **Enviar**.
2. Esperado: aparecem as ferramentas chamadas ("Diagnóstico", "Calcular métricas", com **Ver detalhes**) e a
   resposta, formatada (listas, negrito, tabelas), cita os números do PoB2. Neste exemplo: espírito −91, mana 242/s contra 48/s, caos 35% (faltam 40),
   vida 1.677 + ES 1.918.
3. Ações que gravam (salvar ou restaurar revisão, equipar item, mudar plano, gravar `.build` no jogo) param e pedem
   **confirmação** antes.
4. As conversas ficam em **Histórico de conversas**. **+ Nova** começa outra. Acima da caixa de texto aparecem
   perguntas prontas conforme a tela (ex.: "Vale trocar?" depois de simular um item).

## 5. Simular um item

1. Aba **Simular item**: cole o texto do item, como o jogo copia com Ctrl+C (cliente em inglês), ou use **Usar último
   item** (o último item que o app leu no jogo).
2. Clique em **Simular item**. Aparece o veredito e uma tabela antes/depois/Δ por slot, com a variação absoluta e a
   percentual (botões **Anel 1** / **Anel 2** quando o item cabe em mais de um).
3. Item de teste: `scripts\fixtures\copilot\items\anel-vida-resist.txt`, com a Deadeye ativa:

   | Slot | DPS | EHP | Aviso |
   |---|---|---|---|
   | Anel 1 | 2.529.885 → 2.181.179 (−348.707, −13,8%) | 48.037 → 50.342 (+4,8%) | frio cai de 75% para 66% |
   | Anel 2 | 2.529.885 → 1.832.485 (−27,6%) | 48.037 → 50.718 | frio e raio abaixo do teto |

   A tela arredonda a porcentagem para uma casa (o motor dá −13,78% e −27,57%).
4. **Explique esta simulação** manda o resultado ao chat.

## 6. Outras abas

- **Revisões**: salvar uma revisão, comparar duas, exportar e restaurar (restaurar pede confirmação).
- **Progressão**: **Diagnóstico** (problemas por gravidade com o número do PoB2), **Criar plano** e **Último plano**
  (plano por nível), **Próximos 3 pontos** (passivas medidas no PoB2; a tela usa o objetivo dano, e na Deadeye o
  primeiro passo sugerido é Chaos Inoculation: DPS combinado +8,3% e EHP −32,9%), **Simular suportes** e **Exportar
  Planner (JSON)** (não grava nada na pasta do jogo).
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
4. Atalho de falar: **F9** por padrão (toque para ligar e desligar, ou segure). Também há o botão de microfone no chat.
   A resposta pode ser lida com as vozes do Windows (**Ler respostas automaticamente**).

## 8. No jogo (overlay)

Com o PoE2 em primeiro plano, copie um item (Ctrl+C sobre o item, ou a tecla de item do app). A janela de item do app
mostra, além da informação de sempre, a avaliação do copiloto no slot sugerido pelo motor e um botão para pedir a
explicação. O item fica disponível em **Usar último item**. Nada é enviado ao jogo.

## O que foi conferido no app empacotado (2026-12-14)

Observado com o `Lodestar-0.8.6-portatil.exe` final (com o polimento da UI), aberto com `GDE_USER_DATA` numa pasta
descartável e dirigido pela porta de depuração do Chromium (`--remote-debugging-port`, só para o teste). Um
executável anterior, sem o polimento, deu os mesmos números.

- A aba Copiloto abre nos Primeiros passos. Nas configurações, o claude-code aparece "Disponível", a pasta do PoB2
  valida ("Pasta válida 0.25.0") e o teste do provedor responde. O `status()` lista as 45 ferramentas. Aberto com
  `LODESTAR_COPILOT_MOCK=1`, o empacotado continua no host real (`mock: false`).
- Importar a Deadeye pelo botão de arquivo leva 5,0 s e mostra DPS 2.529.885 e EHP 48.037. O motor do PoB2
  (utilityProcess, koffi, `copilot_bridge.lua` desempacotado) funciona empacotado.
- Chat (claude-code, haiku): `diagnose_build` e `calc_stats` pela ponte MCP ("mcp connected", 45 ferramentas),
  turno de 7,7 s, resposta em Markdown com os números certos.
- Simular o anel: Anel 1 com DPS −348.707 (−13,8%) e EHP +4,8%, com o aviso do frio. O Anel 2 também é mostrado.
- Progressão › Próximos 3 pontos responde (`suggest_passives`, 9,3 s).
- Voz: o sidecar sobe de `app.asar.unpacked` com o runtime desta máquina, o modelo carrega na GPU em 3,5 s, e uma
  frase em pt-BR gerada pelas vozes do Windows é transcrita igual em 308 ms.
- Ao fechar (`Browser.close`), não sobra processo (app, PoB2, sidecar) e a pasta temporária do portátil some.

Não conferido: instalador (só o portátil), microfone físico e a tecla F9, overlay com o jogo aberto, importação por
código ou link, contas Anthropic e OpenAI, gravação do `.build` na pasta do jogo e o app em inglês.
