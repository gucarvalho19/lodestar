# Segurança

O Lodestar funciona como um programa/navegador aberto ao lado do jogo.

## O que o app nunca faz

- Ler ou alterar a memória do jogo.
- Injetar DLL ou código no jogo.
- Capturar a tela ou ler o que aparece nela (OCR).
- Fazer mais de uma ação por tecla, ou qualquer ação sem você apertar uma tecla ou clicar.

## O que o app lê

- O log do jogo (`Client.txt`), para a campanha avançar sozinha.
- O item que você copia com o PoE2 em foco.
- Qual janela está na frente, para os atalhos só funcionarem com o PoE2 em foco.

## Atualizações

O app baixa só da página de Releases deste repositório e confere o arquivo antes de instalar. O Windows pode mostrar o aviso do
SmartScreen porque o executável ainda não é assinado.
