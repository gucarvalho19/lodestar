// Usage: node dataParser/apply-quest-rewards.mjs
import fs from 'node:fs';
import path from 'node:path';

const quests = JSON.parse(fs.readFileSync(path.resolve('renderer/public/data/quests.json'), 'utf8')).quests;
const file = path.resolve('renderer/public/data/guide.json');
const guide = JSON.parse(fs.readFileSync(file, 'utf8'));

const find = (act, name, includes) => {
  const q = quests.find((x) => x.act === act && x.name === name && (!includes || (x.reward || '').includes(includes)));
  if (!q || !q.reward) throw new Error('missão sem recompensa: ' + act + ' ' + name);
  return q;
};

const MAIN = {
  'a1-02': [{ act: 'Act 1', quest: 'Reaching Clearfell', from: 'Renly' }],
  'a1-08': [{ act: 'Act 1', quest: 'Secrets in the Dark', from: 'Renly' }],
  'a1-16': [{ act: 'Act 1', quest: 'Sorrow Among Stones' }],
  'a1-18': [{ act: 'Act 1', quest: 'The Trail of Corruption' }],
  'a1-19': [{ act: 'Act 1', quest: 'Ominous Altars' }],
  'a1-20': [{ act: 'Act 1', quest: 'The Lost Lute', from: 'Una' }],
  'a1-23': [{ act: 'Act 1', quest: 'The Mad Wolf of Ogham' }],
  'a2-02': [{ act: 'Act 2', quest: 'Earning Passage', from: 'Zarka' }],
  'a2-13': [{ act: 'Act 2', quest: 'The City of Seven Waters', from: 'Zarka' }],
  'a2-16': [{ act: 'Act 2', quest: 'A Theft of Ivory', from: 'Zarka' }],
  'a2-19': [
    { act: 'Act 2', quest: 'A Crown of Stone', from: 'Zarka' },
    { act: 'Act 2', quest: 'The Trail of Corruption', from: 'Zarka' },
  ],
  'a3-19': [{ act: 'Act 3', quest: 'Legacy of the Vaal' }],
  'a4-01': [{ act: 'Act 4', quest: 'The Search' }],
  'a4-14': [{ act: 'Act 4', quest: 'Shrike Island' }],
  'a4-22': [{ act: 'Act 4', quest: 'Dark Mists', includes: 'Tome' }],
};

const OPTIONAL = {
  'a1-05': { match: /Devourer/, act: 'Act 1', quest: 'Treacherous Ground', from: 'Renly' },
  'a3-03': { match: /Venom/, act: 'Act 3', quest: 'The Slithering Dead' },
  'a3-12': { match: /Ignagduk/, act: 'Act 3', quest: 'Tribal Vengeance' },
  'a3-17': { add: 'Tesouros de Utzaal (missão opcional)', act: 'Act 3', quest: 'Treasures of Utzaal' },
  'a4-09': { add: 'Missão de Whakapanu Island', act: 'Act 4', quest: 'Whakapanu Island' },
  'a4-12': { add: 'Missão da Abandoned Prison', act: 'Act 4', quest: 'Abandoned Prison' },
};

let n = 0;
for (const act of guide.acts) {
  for (const s of act.steps) {
    if (MAIN[s.id]) {
      const byHand = (s.rewards || []).filter((r) => !MAIN[s.id].some((m) => m.quest === r.quest));
      s.rewards = MAIN[s.id].map((m) => {
        const q = find(m.act, m.quest, m.includes);
        n++;
        return { quest: q.name, items: q.reward, ...(m.from ? { from: m.from } : {}) };
      });
      s.rewards.push(...byHand);
    }
    const o = OPTIONAL[s.id];
    if (o) {
      const q = find(o.act, o.quest);
      const reward = { quest: q.name, items: q.reward, ...(o.from ? { from: o.from } : {}) };
      s.optionals = (s.optionals || []).map((x) => (typeof x === 'string' ? { text: x } : x));
      // Idempotent: updates the existing optional instead of adding another.
      const hit = s.optionals.find((x) => (o.match ? o.match.test(x.text) : x.text === o.add));
      if (hit) hit.reward = reward;
      else if (o.add) s.optionals.push({ text: o.add, reward });
      else throw new Error('opcional não encontrada no passo ' + s.id);
      n++;
    }
  }
}
for (const act of guide.acts)
  for (const s of act.steps)
    if (s.optionals) s.optionals = s.optionals.map((x) => (typeof x === 'object' && Object.keys(x).join() === 'text' ? x.text : x));

fs.writeFileSync(file, JSON.stringify(guide, null, 2) + '\n', 'utf8');
console.log('recompensas aplicadas:', n);
