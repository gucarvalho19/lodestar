// Usage: npm run test:timer
import assert from 'node:assert/strict';
import { restartDecision, seedSeconds, LEVEL2_LATE_S } from '../renderer/src/web/leveling/timer-reset.ts';

const MIN = 60_000;
const T0 = 1_000_000_000_000;
const base = { owner: 'Zed', character: 'Zed', level: 2, inFirstAct: true, startedAtMs: T0, nowMs: T0 + 2 * MIN, totalSeconds: 100, currentAct: 1, firstAreaAt: T0 };
const d = (over) => restartDecision({ ...base, ...over });

assert.equal(d({}), 'keep', 'dono chega ao nível 2 no começo da run');
assert.equal(d({ totalSeconds: LEVEL2_LATE_S - 1, nowMs: T0 + 9 * MIN }), 'keep', 'jogador lento (até 10 min) não perde a run');
assert.equal(d({ totalSeconds: LEVEL2_LATE_S, nowMs: T0 + 11 * MIN }), 'restart', 'mesmo nome, nível 2 depois de 10 min de jogo');
assert.equal(d({ firstAreaAt: T0 + 5 * MIN, nowMs: T0 + 6 * MIN, totalSeconds: 300 }), 'restart', 'mesmo nome voltou à primeira área vindo de fora');
assert.equal(d({ currentAct: 2 }), 'restart', 'mesmo nome no Ato 1 com a run já no Ato 2');
assert.equal(d({ nowMs: T0 + 30 * MIN, totalSeconds: 1500 }), 'restart', 'run antiga (não é mais nova)');
assert.equal(d({ inFirstAct: false, currentAct: 2 }), 'keep', 'fora do Ato 1 nunca reinicia');
assert.equal(d({ level: 5 }), 'keep', 'dono subindo de nível');
assert.equal(d({ character: 'Amigo', level: 2, inFirstAct: false }), 'keep', 'membro do grupo em outro ato');
assert.equal(d({ character: 'Novo' }), 'adopt', 'nome novo numa run recém-iniciada só troca o dono');
assert.equal(d({ character: 'Novo', firstAreaAt: T0 + 5 * MIN, nowMs: T0 + 6 * MIN }), 'restart', 'nome novo que entrou de novo na primeira área');
assert.equal(d({ character: 'Novo', nowMs: T0 + 30 * MIN, totalSeconds: 1500 }), 'restart', 'nome novo com a run antiga');
assert.equal(d({ owner: undefined, character: 'Zed', level: 7 }), 'adopt', 'run sem dono pega o personagem');
assert.equal(d({ character: 'Outro', level: 9 }), 'keep', 'outro personagem de nível alto');

assert.equal(seedSeconds(T0 - MIN, T0, T0 + 5 * MIN), 0, 'entrada antiga na primeira área não vira semente');
assert.equal(seedSeconds(0, T0, T0 + 5 * MIN), 0, 'sem entrada conhecida');
assert.equal(seedSeconds(T0 + MIN, T0, T0 + 3 * MIN), 120, 'conta desde a entrada do personagem novo');
assert.equal(seedSeconds(T0 + MIN, T0, T0 + 60 * MIN), 600, 'no máximo 10 min');

console.log('reinício do cronômetro: 18 testes OK');
