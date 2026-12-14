# Voz do copiloto

O jogador segura (ou toca) um atalho, fala, o texto vai para o agente, e a resposta pode ser lida em voz alta.
A voz é opcional: **desligada por padrão**, e o app funciona inteiro sem ela.

Código: `main/src/copilot/voice/` (processo principal, sidecar Python em `sidecar/`) e
`renderer/src/web/copilot/voice/` (captura, fala, componentes). Testes: `npm run test:copilot-voice` (unitários),
`npm run test:copilot-voice-capture` (captura real no Chromium do Electron) e `npm run copilot:voice-demo`
(transcrição real com tempo medido).

## Como funciona

```
atalho (globalShortcut + GetAsyncKeyState, só leitura)          renderer (janela com o botão de voz)
  push-to-talk.cjs ──'ptt start/stop'──► voice-ipc.cjs ──►  CopilotVoiceService
                                                              getUserMedia + MediaRecorder (só enquanto grava)
                                                              decodifica a 16 kHz mono → WAV PCM 16 bits (memória)
  voice.cjs ◄──────── copilot-voice:transcribe (WAV) ────────┘
    ├─ local: sidecar Python (faster-whisper) por stdin/stdout, JSON por linha
    └─ openai: POST {baseUrl}/audio/transcriptions
  ──► { text, language, durationMs, provider, elapsedMs, device, noSpeech } ──► (transcript) do botão ──► agente

resposta do agente ──► [speak] do botão ──► speechText() (resumo se longa)
    ├─ system: speechSynthesis (vozes do Windows, no renderer, offline)
    └─ openai / elevenlabs: copilot-voice:synthesize ──► MP3 ──► Web Audio
```

- `createVoice({ dataDir, getConfig, setConfig, getSecret, setSecret, log })` devolve `transcribe(audio, { language })`,
  `synthesize(text)`, `status({ probe })`, `warmup()`, `getConfig()`/`setConfig(patch)`, `keys()`/`setKey()`,
  `onEvent()`, `ptt()`, `recordingEnded()`, `isEnabled()`, `currentConfig()`, `dispose()`.
- Sem `getConfig`, as configurações ficam em `<dataDir>/copilot/voice.json` (gravação atômica: temporário + rename).
- Erros: `CopilotError` com `code` (`DISABLED`, `UNAVAILABLE`, `INVALID_INPUT`, `AUTH`, `RATE_LIMITED`, `TIMEOUT`,
  `ABORTED`, `PROVIDER_ERROR`) e `details.reason` (`RUNTIME_MISSING`, `MODEL_MISSING`, `NO_GPU`, `KEY_MISSING`,
  `VOICE_MISSING`, `TOO_LONG`, `SIDECAR_EXIT`, `NETWORK`…), que a interface traduz. O IPC devolve envelopes
  `{ ok: true, data } | { ok: false, code, error, details }`, como o `toolbox.call`.

## O que roda local e o que sai da máquina

| Parte | Provedor | Onde roda | O que sai da máquina |
|---|---|---|---|
| Captura | sempre | renderer (Chromium) | nada; o áudio fica em memória e não é gravado em disco |
| Transcrição | **local** (padrão) | sidecar Python nesta máquina (GPU NVIDIA ou CPU) | nada |
| Transcrição | compatível com OpenAI | serviço configurado (OpenAI, Groq…) | o WAV de cada fala, o idioma e o vocabulário de dica, com a chave do usuário |
| Fala | **sistema** (padrão) | `speechSynthesis` do Chromium com as vozes do Windows | nada |
| Fala | compatível com OpenAI | serviço configurado | o texto lido (já cortado no resumo), com a chave do usuário |
| Fala | ElevenLabs | `api.elevenlabs.io` | o texto lido, com a chave do usuário |

- Nada vai para a nuvem sem o jogador escolher o provedor e salvar uma chave. Não há troca automática do local para
  a nuvem quando o local falha: o erro aparece com a instrução de conserto.
- Áudio silencioso (pico < 0,02 e RMS < 0,003) é respondido como "sem fala" sem chamar provedor nenhum: o Whisper
  "ouve" palavras no silêncio e a nuvem cobraria a chamada.
- Chaves: só por `getSecret`/`setSecret` do app (que devem usar `safeStorage`/DPAPI). Ao renderer só voltam
  booleanos (`keys()`); erros dos provedores passam por uma limpeza que troca trechos com cara de chave por `[key]`.
  Nenhum log da voz inclui chave, áudio ou texto transcrito.
- Sem telemetria. O User-Agent das chamadas de nuvem é genérico (`Lodestar-copilot-voice`).

## Transcrição local: escolha e justificativa

**Escolhido: sidecar Python com faster-whisper (CTranslate2), modelo `large-v3-turbo` na GPU, `small` na CPU.**

Observado nesta máquina (RTX 5060 8 GB, Windows 11):
- É a mesma pilha que o Ditto (`E:\PROJETOS\superwhisper-mvp`, do mesmo dono) usa há meses para ditado em
  português, com os parâmetros que lá foram medidos: `int8_float16` na GPU (~1,2 GB de VRAM com o turbo, segundo o
  `AGENTS.md` do Ditto; não remedido aqui), Silero VAD (`vad_filter`), e na CPU o VAD em pedaços de até 30 s sem
  timestamps (evita as janelas extras alucinadas do `small`). O código do sidecar reimplementa essas decisões; o
  Ditto não é chamado nem precisa estar aberto.
- Os modelos já estavam no cache do Hugging Face (`HF_HUB_CACHE=F:\IA\Modelos\huggingface-hub`): turbo (1,6 GB) e
  `small` (464 MB). Nada foi baixado.
- Runtime instalado com `uv` em 48 s, reaproveitando o cache `E:\Caches\uv` (2,2 GB em
  `F:\IA\Trabalhos\lodestar-voz-runtime\.venv`, quase tudo cuBLAS/cuDNN da NVIDIA).

Alternativas descartadas:
- **whisper.cpp por addon Node**: exigiria compilar (CMake/MSVC) ou um binário de terceiro, e modelos GGML separados
  (aqui só havia o `ggml-small.bin`; o turbo teria de ser baixado de novo).
- **transformers.js / ONNX no Node**: roda na CPU no processo principal; o turbo leva segundos por frase e pesaria
  no app enquanto o jogo roda.
- **Web Speech `SpeechRecognition` do Chromium**: manda o áudio para servidores do Google e não funciona no Electron
  sem chave própria. Não é local.

Inferido: em máquinas sem GPU NVIDIA o caminho continua funcionando (CPU + `small`, medido abaixo forçando
`device: cpu`); placas AMD/Intel caem na CPU (o CTranslate2 só acelera CUDA).

### Instalação (explicável ao usuário final)

Requisitos: Windows x64, [uv](https://docs.astral.sh/uv/) (ele baixa o Python certo sozinho) e, para a GPU, placa
NVIDIA com driver recente. O app **não instala nem baixa nada sozinho**; a tela de configurações mostra os comandos
quando algo falta, e `status()` devolve os mesmos comandos em `problems[].install` / `problems[].download`.

1. Runtime (uma vez; ~2,2 GB com GPU, ~300 MB sem):
   ```powershell
   $env:UV_PROJECT_ENVIRONMENT = "$env:APPDATA\lodestar\copilot\voice-runtime\.venv"
   uv sync --project "<pasta do app>\main\src\copilot\voice\sidecar" --extra gpu   # sem NVIDIA: tire --extra gpu
   ```
   No app empacotado a pasta é `resources\app.asar.unpacked\main\src\copilot\voice\sidecar` (precisa do
   `asarUnpack`, ver Integração).
2. Modelo (uma vez, 1,6 GB; o `small` tem 464 MB): vai para o cache do Hugging Face (`HF_HUB_CACHE`, `HF_HOME\hub` ou
   `%USERPROFILE%\.cache\huggingface\hub`), onde o app procura:
   ```powershell
   uvx --from huggingface_hub hf download mobiuslabsgmbh/faster-whisper-large-v3-turbo
   uvx --from huggingface_hub hf download Systran/faster-whisper-small
   ```
   Também vale uma pasta com `model.bin` em `stt.local.model` (caminho absoluto) ou em
   `<userData>\copilot\models\<nome>`.

Onde o app procura o Python, nesta ordem: `stt.local.python` nas configurações (escolhido pelo botão "Escolher
Python…", com o diálogo de arquivo do processo principal; o app confere que é um Python 3 antes de aceitar, e a janela
não consegue gravar esse caminho por conta própria), variável `LODESTAR_VOICE_PYTHON`,
`<userData>\copilot\voice-runtime\.venv\Scripts\python.exe`, `sidecar\.venv\Scripts\python.exe`. Nesta máquina de
desenvolvimento: `LODESTAR_VOICE_PYTHON=F:\IA\Trabalhos\lodestar-voz-runtime\.venv\Scripts\python.exe`.

Falhas e mensagens (todas com `code`/`reason` e texto em pt-BR/en na interface):

| Situação | Erro | O que a interface mostra |
|---|---|---|
| sem Python/uv/runtime | `UNAVAILABLE`/`RUNTIME_MISSING` | "O Whisper local não está instalado" + comandos de instalação |
| sem modelo | `UNAVAILABLE`/`MODEL_MISSING` | "O modelo do Whisper não foi encontrado" + comando de download |
| `device: cuda` forçado sem GPU | `UNAVAILABLE`/`NO_GPU` | "Nenhuma GPU NVIDIA disponível" |
| GPU falha com `device: auto` | (sem erro) | cai para a CPU com o `cpuModel`; `status().stt.local.loaded.device` = `cpu` |
| sidecar caiu | `PROVIDER_ERROR`/`SIDECAR_EXIT` | erro genérico; a próxima fala reinicia o sidecar |
| sidecar travou | `TIMEOUT` | o sidecar é encerrado e reiniciado na próxima fala |

O sidecar sobe na primeira fala (ou em "Carregar agora" nas configurações), fica vivo entre falas e é encerrado
depois de `stt.local.idleUnloadMin` minutos parado (padrão 10), devolvendo VRAM ao jogo; também é encerrado ao
trocar para a nuvem, ao desligar a voz e no `dispose()`. É um processo `python.exe -I -u server.py` sem janela, que
só lê stdin e escreve stdout; não abre porta de rede e não grava arquivo.

## Latência medida

Observado em 2026-12-14, RTX 5060 8 GB, Windows 11, runtime Python 3.12.14, faster-whisper 1.2.1, CTranslate2 4.9.3,
três frases em pt-BR geradas pela voz "Microsoft Maria Desktop" (System.Speech, 16 kHz) com 7,0–7,6 s cada
(`npm run copilot:voice-demo`). "Ponta a ponta" = de `voice.transcribe()` até o texto, incluindo IPC com o sidecar.

| Caso | Tempo |
|---|---|
| Carga do turbo na GPU, primeira vez na máquina (arquivos fora do cache do Windows) | 23,2 s |
| Carga do turbo na GPU, arquivos no cache do Windows | 3,9 s |
| Transcrição na GPU, frase de 7 s (9 medições) | 249–418 ms (a 1ª depois da carga é a mais lenta) |
| Carga do `small` na CPU (`device: cpu`) | 4,8 s |
| Transcrição na CPU com `small`, frase de 7 s (6 medições) | 1,9–2,3 s |
| Captura real no Chromium do Electron (microfone falso tocando a fala) → transcrição na GPU | 334–441 ms |

Texto: frases 2 e 3 saíram idênticas ao esperado na GPU e na CPU ("Exalted Orb" certo, com o vocabulário de dica).
A frase 1 aparece com 15,8% de "erro por palavra" só porque o Whisper escreve "30%" onde o roteiro diz "trinta por
cento"; o resto é idêntico. Na CPU o `small` trocou "?" por "." em duas frases.

Não medido: latência com microfone físico e fala humana; VRAM ocupada pelo sidecar (o Ditto mediu ~1,2 GB para o
turbo em `int8_float16`); uso com o jogo aberto disputando a GPU.

## Push-to-talk

`voice/push-to-talk.cjs`: `createPushToTalk()` (máquina de estados pura, testada) e `registerPushToTalk()` (registro).

- **Segurar para falar é viável com segurança.** O atalho é um `globalShortcut` do Electron (RegisterHotKey), como os
  outros do app; a soltura é lida com `GetAsyncKeyState` (só leitura), o mesmo mecanismo que o overlay de preços do
  baú usa (`shortcuts/one-press.cjs`, `whileHeld`). Nada é enviado ao jogo, nenhuma entrada é injetada, nenhum outro
  atalho ou tecla é bloqueado. Como todo atalho global, a combinação escolhida fica reservada enquanto o app roda:
  escolha uma que o jogo não use (padrão `F9`).
- Modos: `auto` (padrão: toque curto < 300 ms liga e o próximo toque desliga; segurar grava até soltar), `hold`
  (sempre segurar) e `toggle` (sempre tocar para começar e para parar). Tecla cuja soltura não dá para ler (alguns
  sinais de pontuação) funciona como `toggle`. As repetições automáticas do Windows são ignoradas.
- Apertar o atalho enquanto o copiloto fala interrompe a fala e começa a gravar.
- O evento vai só para a **última janela** que montou um botão de voz (nunca duas janelas gravando juntas), e a
  janela só grava com um botão montado: **o botão é o indicador visível de gravação** (fica vermelho, com anel de
  nível e o texto "Gravando"). Sem botão na tela, o atalho não abre o microfone.
- Limite de `mic.maxSeconds` (padrão 60 s) por fala; ao estourar, a gravação para e é transcrita.
- Quando os atalhos são registrados de novo (p. ex. o jogo perdeu o foco), uma gravação em andamento termina como
  uma parada normal e o que já foi dito é transcrito.

## Fala das respostas

- Padrão: vozes do Windows via `speechSynthesis`. Observado no Chromium do Electron 45 nesta máquina: "Microsoft
  Daniel" e "Microsoft Maria" (pt-BR, `localService: true`), ou seja, offline. A voz configurada é usada; sem
  escolha, a primeira do idioma.
- Opcionais: endpoint compatível com `POST /audio/speech` da OpenAI (modelo e voz configuráveis) e ElevenLabs
  (`voice_id` e modelo configuráveis). O áudio volta como MP3 e é tocado por Web Audio (sem URL de mídia).
- Só lê automaticamente com "Ler respostas automaticamente" ligado (padrão: desligado); o host pode pedir a leitura
  explícita (`say()` do botão ou `[speakAlways]`).
- **Respostas longas: só o resumo** (`speech-text.ts`): texto até `tts.maxChars` (padrão 400) é lido inteiro, sem
  markdown; acima disso, uma linha ou seção "Resumo:" / "TL;DR" / "Summary:" / "Em resumo"; sem ela, o primeiro
  parágrafo; se ainda for longo, as frases inteiras que couberem (uma frase gigante é cortada numa palavra com "…").
  Blocos de código, tabelas e URLs nunca são lidos; itens de lista viram frases. Sugestão para o agente: começar
  respostas longas com "Resumo: …".

## Componentes de interface

- `<copilot-voice-button>`: estado (parado, gravando, transcrevendo, falando, erro, desligado), `(transcript)` com o
  texto, `(transcribed)` com o resultado completo, `[speak]` com o texto a falar, `[speakAlways]`, `[showLabel]`;
  métodos `say(text)` e `stopSpeaking()`.
- `<copilot-voice-settings>`: ligar a voz; provedor e idioma da transcrição, situação do Whisper local (com os
  comandos de instalação quando falta algo, "Verificar" e "Carregar agora"), URL/modelo/chave da nuvem; provedor da
  fala, leitura automática, velocidade, tamanho máximo, voz do sistema ou dados da OpenAI/ElevenLabs, "Testar voz";
  tecla e modo do atalho; microfone e "Testar microfone" (nível ao vivo por 4 s e a transcrição com o tempo).
- Textos pt-BR/en em `voice-i18n.ts` (fora dos dicionários compartilhados; podem ser movidos para `i18n/` com as
  mesmas chaves). O `check:i18n` confere esse dicionário local como confere os compartilhados.

## Integração no app (feita pelo integrador)

1. `main/src/main.cjs`: a voz vem pronta do host do copiloto (`createCopilotHost(...).voice`, em
   `main/src/copilot/app-host.cjs`), com a configuração na seção `voice` de `<userData>/copilot/copilot-settings.json` e
   as chaves no cofre do host (`safeStorage`). Não crie outra instância com `createVoice`. Depois do host:
   ```js
   const { registerVoiceIpc } = require('./copilot/voice/index.cjs');
   shared.copilotVoice = copilotHost.voice;
   registerVoiceIpc(ipcMain, copilotHost.voice, { isTrusted: (wc) => wc === shared.mainWin?.webContents });
   copilotHost.voice.ready.then(() => registerHotkeys());            // o atalho depende da config já lida
   copilotHost.voice.onEvent((e) => { if (e.type === 'config') registerHotkeys(); }); // tecla/modo/ligar mudaram
   ```
   O `copilotHost.shutdown()` do `before-quit` já encerra a voz. Detalhes em `integracao-ui.md` §1 e §6.
2. `main/src/shortcuts/hotkeys.cjs`, dentro de `registerHotkeys()` depois dos outros `bindFn` (chamar sempre, mesmo
   com a voz desligada, para desfazer o registro anterior):
   ```js
   // --- slot: copilot voice ---
   if (shared.copilotVoice) registerPushToTalk({ bind: tryRegister, voice: shared.copilotVoice, isKeyDown, vkOf });
   ```
   com `const { registerPushToTalk } = require('../copilot/voice/push-to-talk.cjs');` no topo.
3. `preload.cjs` (`copilotVoice` dentro do `exposeInMainWorld('exilado', …)`) e `ipc/types.ts` (membro opcional
   `copilotVoice?` no `ExiladoBridge`, tipado com `CopilotVoiceBridge` de `voice-bridge.ts`): os trechos estão no
   relatório da frente; com eles `npm run check:ipc` passa sem aviso e o `ng build` compila (verificado aplicando e
   revertendo).
4. `package.json` › `build` (feito na integração): `asarUnpack` + `"main/src/copilot/voice/sidecar/**"` (o Python
   precisa ler o `server.py` do disco) e, em `files`, `"!main/src/copilot/voice/sidecar/.venv/**"`.
5. Permissão de microfone: hoje a sessão padrão não tem `setPermissionRequestHandler`, e o Electron concede tudo.
   Se um handler for criado, liberar `media` só com `mediaTypes: ['audio']` para as janelas do app.

## Limites conhecidos

- O runtime local é instalado pelo usuário com `uv` (não vem no instalador: ~2,2 GB com CUDA).
- Pacotes NVIDIA (`nvidia-cublas-cu12`, `nvidia-cudnn-cu12`, `nvidia-cuda-nvrtc-cu12`) têm licença proprietária da
  NVIDIA; não são redistribuídos pelo app, só instalados pelo `uv` na máquina do usuário com o extra `gpu`.
- Sem transcrição durante a fala (o texto só sai depois de soltar o atalho) e sem palavra de ativação, por desenho.
- O teste de captura usa o microfone falso do Chromium; o caminho com microfone físico não foi exercitado nesta
  frente (fica para quem sobe o app).
- O corte de resumo procura marcadores em pt e en; outros idiomas caem no primeiro parágrafo.
- Várias janelas com botão de voz: o atalho vai para a última que montou um botão.
