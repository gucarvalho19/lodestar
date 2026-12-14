// Usage: npm run test:character
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { acceptLevel } from '../renderer/src/web/background/character-pick.ts';

const { parseLine } = createRequire(import.meta.url)('../main/src/host-files/log-watcher.cjs');

// Replays log lines the way LogWatcherService does with no character set; returns the character shown after each level-up.
function replay(lines) {
  const s = { current: '', seeded: false, configured: false, afterLogin: false, timesSinceLogin: 0 };
  const since = new Map();
  const shown = [];
  for (const line of lines) {
    const ev = parseLine(line);
    if (!ev) continue;
    if (ev.type === 'login') {
      s.afterLogin = true;
      since.clear();
    }
    if (ev.type !== 'level') continue;
    if ([...since.keys()].some((name) => name !== ev.character)) since.clear();
    s.timesSinceLogin = (since.get(ev.character) ?? 0) + 1;
    if (s.afterLogin) since.set(ev.character, s.timesSinceLogin);
    if (acceptLevel(s, ev)) {
      s.current = ev.character;
      s.afterLogin = false;
      since.clear();
    }
    shown.push(s.current);
  }
  return shown;
}

const T = '2026/12/10 14:00:00 1000 abc [INFO Client 2772]';
const lvl = (name, cls, n) => `${T} : ${name} (${cls}) is now level ${n}`;
const area = (id, n) => `2026/12/10 14:00:00 1000 abc [DEBUG Client 2772] Generating level ${n} area "${id}" with seed 1`;
const LOGIN = `${T} Connected to sao.login.pathofexile2.com in 16ms.`;

// Same game session (no log reopening): Ranger 74 goes back to character selection and plays a Druid already at level 2.
const switchChar = [area('G2_1', 40), lvl('Arqueira', 'Ranger', 74), LOGIN, area('G1_2', 3), lvl('Druida', 'Druid', 3), lvl('Druida', 'Druid', 4)];
assert.deepEqual(replay(switchChar), ['Arqueira', 'Arqueira', 'Druida'], 'troca de personagem pela tela de seleção (na segunda subida)');

// Party members leveling in between: the player's own character stays.
const party = [lvl('Eu', 'Monk', 20), lvl('Amigo', 'Witch', 31), lvl('Eu', 'Monk', 21), lvl('Amigo', 'Witch', 32)];
assert.deepEqual(replay(party), ['Eu', 'Eu', 'Eu', 'Eu'], 'membro do grupo não toma o lugar');

// Back on the same character after the selection screen: a party member leveling first does not take over.
const sameAfterLogin = [lvl('Eu', 'Monk', 20), LOGIN, lvl('Amigo', 'Witch', 60), lvl('Eu', 'Monk', 21), lvl('Amigo', 'Witch', 61)];
assert.deepEqual(replay(sameAfterLogin), ['Eu', 'Eu', 'Eu', 'Eu'], 'mesmo personagem depois da seleção, amigo sobe antes');

// Switched character with a party member around: the one that keeps leveling wins, then stays.
const switchThenParty = [lvl('Eu', 'Monk', 20), LOGIN, lvl('Outro', 'Sorceress', 50), lvl('Outro', 'Sorceress', 51), lvl('Amigo', 'Witch', 60), lvl('Amigo', 'Witch', 61)];
assert.deepEqual(replay(switchThenParty), ['Eu', 'Eu', 'Outro', 'Outro', 'Outro'], 'troca na segunda subida seguida e depois ignora o amigo');

// A party member and the new character alternate: neither has two in a row yet, so nothing changes.
const alternating = [lvl('Eu', 'Monk', 20), LOGIN, lvl('Amigo', 'Witch', 60), lvl('Outro', 'Sorceress', 50), lvl('Amigo', 'Witch', 61), lvl('Outro', 'Sorceress', 51), lvl('Outro', 'Sorceress', 52)];
assert.deepEqual(replay(alternating), ['Eu', 'Eu', 'Eu', 'Eu', 'Eu', 'Outro'], 'só duas subidas seguidas do mesmo nome trocam');

// A brand new character still takes over without a login line.
assert.deepEqual(replay([lvl('Eu', 'Monk', 20), lvl('Novo', 'Warrior', 2)]), ['Eu', 'Novo'], 'personagem novo (nível 2) troca');

const base = { current: 'Eu', seeded: false, configured: false, afterLogin: false, timesSinceLogin: 1 };
assert.equal(acceptLevel(base, { character: 'Outro', level: 40 }), false, 'outro nome de nível alto sem login');
assert.equal(acceptLevel({ ...base, afterLogin: true }, { character: 'Outro', level: 40 }), false, 'outro nome depois da seleção, primeira subida');
assert.equal(acceptLevel({ ...base, afterLogin: true, timesSinceLogin: 2 }, { character: 'Outro', level: 41 }), true, 'outro nome depois da seleção, segunda subida');
assert.equal(acceptLevel({ ...base, timesSinceLogin: 5 }, { character: 'Outro', level: 41 }), false, 'sem passar pela seleção, nunca troca por nível alto');
assert.equal(acceptLevel({ ...base, seeded: true }, { character: 'Outro', level: 40 }), true, 'nível salvo nunca segura um real');
assert.equal(acceptLevel({ ...base, configured: true }, { character: 'Outro', level: 40 }), true, 'nome definido nas configurações');
assert.equal(acceptLevel(base, { character: 'Outro', level: 40, initial: true }), true, 'leitura do histórico ao abrir');
assert.equal(acceptLevel({ ...base, current: '' }, { character: 'Outro', level: 40 }), true, 'sem personagem ainda');

console.log('troca de personagem: 14 testes OK');
