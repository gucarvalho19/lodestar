// Usage: npm run test:progress-export
import assert from 'node:assert/strict';
import { campaignJson, campaignJsonName, campaignMarkdown } from '../renderer/src/web/leveling/progress-export.ts';

const t = (key, p) => (p ? `${key}(${Object.values(p).join('/')})` : key);
const act = (n, over = {}) => ({ act: n, label: `Ato ${n}`, done: 10, total: 10, secs: 600, rec: 0, time: '10:00', recTime: '—', diff: '—', ...over });
const base = {
  exportedAt: '2026-12-10T15:30:00.000Z',
  character: 'Zed',
  className: 'Bruxa',
  level: 42,
  area: 'Ogham Village',
  finished: false,
  totalSecs: 1500,
  totalTime: '25:00',
  deaths: 3,
  stepsDone: 15,
  stepsTotal: 20,
  acts: [act(1, { rec: 540, recTime: '09:00', diff: '+01:00' }), act(2, { done: 5, secs: 900, time: '15:00' })],
  bonuses: [
    { act: 1, title: '+10% resistência ao fogo', where: 'Clearfell', done: true },
    { act: 2, title: 'Espírito +30', where: '', done: false },
  ],
};

const md = campaignMarkdown(base, t);
assert.ok(md.startsWith('# timer.md.title\n'), 'título traduzido');
assert.ok(md.includes('| timer.md.character | Zed (Bruxa) |'), 'personagem com a classe');
assert.ok(md.includes('| timer.md.level | 42 |'), 'nível');
assert.ok(md.includes('| timer.md.deaths | 3 |'), 'mortes');
assert.ok(md.includes('| camp.col.progress | 15/20 (75%) |'), 'progresso geral');
assert.ok(md.includes('| timer.md.status | timer.md.ongoing |'), 'run em andamento');
assert.ok(md.includes('| Ato 1 | 10/10 (100%) | 10:00 | 09:00 | +01:00 |'), 'linha do ato com recorde');
assert.ok(md.includes('| Ato 2 | 5/10 (50%) | 15:00 | — | — |'), 'ato sem recorde');
assert.ok(md.includes('## timer.md.bonuses(1/2)'), 'contagem de bônus');
assert.ok(md.includes('- [x] +10% resistência ao fogo (Clearfell)'), 'bônus pego com o lugar');
assert.ok(md.includes('- [ ] Espírito +30\n'), 'bônus sem lugar');

const noLevel = campaignMarkdown({ ...base, level: null, className: '', character: '', bonuses: [], finished: true }, t);
assert.ok(!noLevel.includes('timer.md.level'), 'sem nível conhecido, a linha some');
assert.ok(noLevel.includes('| timer.md.character | — |'), 'personagem desconhecido');
assert.ok(noLevel.includes('timer.finished'), 'run concluída');
assert.ok(noLevel.includes('_timer.md.noBonuses_'), 'lista de bônus vazia');
assert.ok(campaignMarkdown({ ...base, character: 'A|B' }, t).includes('A\\|B (Bruxa)'), 'barra vertical escapada na tabela');

const json = JSON.parse(campaignJson(base));
assert.equal(json.version, 1);
assert.deepEqual(json.run, { finished: false, totalSeconds: 1500, deaths: 3, stepsDone: 15, stepsTotal: 20 });
assert.deepEqual(json.acts[0], { act: 1, done: 10, total: 10, seconds: 600, recordSeconds: 540 });
assert.equal(json.acts[1].recordSeconds, null, 'sem recorde vira null');
assert.equal(json.bonuses.length, 2);

assert.equal(campaignJsonName('Zed', base.exportedAt), 'campanha-Zed-2026-12-10.json');
assert.equal(campaignJsonName('Ação_01', base.exportedAt), 'campanha-Ação_01-2026-12-10.json');
assert.equal(campaignJsonName('../x:y', base.exportedAt), 'campanha-xy-2026-12-10.json', 'sem caracteres de caminho');
assert.equal(campaignJsonName('', base.exportedAt), 'campanha-run-2026-12-10.json');

console.log('progress-export: tudo certo');
