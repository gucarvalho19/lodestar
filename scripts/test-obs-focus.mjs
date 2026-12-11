// What OBS shows by what is in front: overlays only over the game, the main window only while active.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { obsFocusAllows } = require('../main/src/server/obs-focus.cjs');

const base = { detection: true, gameInFront: false, mainFocused: false, overlayFocused: false, dragging: false };
const cases = [
  // [name, main window?, state, expected]
  ['overlay com o jogo na frente', false, { gameInFront: true }, true],
  ['overlay com o navegador na frente', false, {}, false],
  ['overlay com o app na frente (jogo atrás)', false, { mainFocused: true }, false],
  ['overlay com o app na frente durante a troca de janela', false, { mainFocused: true, gameInFront: true }, false],
  ['overlay digitando no preço ou nas runas', false, { overlayFocused: true }, true],
  ['overlay enquanto arrasta o HUD', false, { dragging: true }, true],
  ['overlay sem detecção de foco (como antes)', false, { detection: false }, true],
  ['overlay sem detecção, app na frente', false, { detection: false, mainFocused: true }, true],
  ['janela principal ativa', true, { mainFocused: true }, true],
  ['janela principal atrás do navegador', true, {}, false],
  ['janela principal atrás do jogo', true, { gameInFront: true }, false],
  ['janela principal com overlay focado', true, { overlayFocused: true }, false],
  ['janela principal sem detecção (como antes)', true, { detection: false }, true],
  ['campos faltando contam como falso', false, { gameInFront: undefined }, false],
];

let fails = 0;
for (const [name, isMain, extra, want] of cases) {
  try {
    assert.equal(obsFocusAllows({ ...base, ...extra, isMain }), want);
  } catch {
    fails++;
    console.error('ERRO:', name, '→ esperado', want);
  }
}
console.log(fails ? `${fails} de ${cases.length} testes falharam.` : `OBS foco: ${cases.length} testes ok.`);
process.exit(fails ? 1 : 0);
