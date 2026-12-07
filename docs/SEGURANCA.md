# Segurança

O Lodestar funciona como um programa/navegador aberto ao lado do jogo.

## O que o app nunca faz

- Ler ou alterar a memória do jogo.
- Injetar DLL ou código no jogo.
- Capturar a tela ou ler o que aparece nela (OCR).
- Fazer mais de uma ação por tecla, ou qualquer ação sem você apertar uma tecla ou clicar.
- Aceitar comando de outro programa para mandar tecla, clique ou foco ao jogo. O modo de gravação (só em desenvolvimento, `docs/decisoes.md` D9) só mostra e esconde janelas do app, e trava o envio ao jogo enquanto um comando roda.

## O que o app lê

- O log do jogo (`Client.txt`), para a campanha avançar sozinha.
- O item que você copia com o PoE2 em foco.
- Qual janela está na frente, para os atalhos só funcionarem com o PoE2 em foco.

## Atualizações

O app procura a última release de `gucarvalho19/lodestar` no GitHub e só aceita o arquivo dela com o nome
`Lodestar-<versão>-instalador.exe` (versão instalada) ou `Lodestar-<versão>-portatil.exe` (portátil). Baixa só da página de
Releases deste repositório e confere o tamanho e o SHA-256 informados pelo GitHub antes de instalar; sem o SHA-256, não
instala. Enquanto não houver release, a verificação responde que você está na versão mais recente. O Windows pode mostrar o aviso do
SmartScreen porque o executável ainda não é assinado.
