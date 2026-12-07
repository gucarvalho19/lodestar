/**
 * Fills renderer/public/data/names-pt.json with "items": Portuguese names of the quest reward items
 * (renderer/public/data/quests.json), using the title of the poe2db /pt/<item> page.
 * Usage: node dataParser/import-reward-names.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { USER_AGENT } from './user-agent.mjs';

const UA = { 'User-Agent': USER_AGENT };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** "Uncut Skill Gem Level 5" → "Uncut Skill Gem"; "Verisium x30" → "Verisium"; "100 Gold" → "Gold" */
export function rewardItemName(part) {
  return part
    .replace(/\(Level \d+\)|Level \d+|\(Tier \d+\)|x\d+/gi, '')
    .replace(/^\d+\s+/, '')
    .replace(/\[.*?\]/g, '')
    .trim();
}

const quests = JSON.parse(fs.readFileSync(path.resolve('renderer/public/data/quests.json'), 'utf8')).quests;
const names = new Set();
for (const q of quests) for (const part of (q.reward || '').split(',')) {
  const n = rewardItemName(part);
  if (n && !/passive/i.test(n)) names.add(n);
}

const file = path.resolve('renderer/public/data/names-pt.json');
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
data.items = data.items || {};
for (const n of names) {
  if (data.items[n]) continue;
  const res = await fetch('https://poe2db.tw/pt/' + encodeURIComponent(n.replace(/ /g, '_')).replace(/%27/g, "'"), { headers: UA });
  await sleep(500);
  if (!res.ok) continue;
  const m = /<title>([^<]+?) - PoE2DB/.exec(await res.text());
  if (m) data.items[n] = m[1].replace(/&#0?39;/g, "'").replace(/&amp;/g, '&').trim();
}
// Terms that are not items with their own page
data.items['Gold'] = data.items['Gold'] || 'Ouro';
data.items['Passive Skill Points'] = 'pontos de habilidade passiva';
data.items['Passive Respec Points'] = 'pontos de redistribuição';
fs.writeFileSync(file, JSON.stringify(data, null, 1));
console.log(Object.entries(data.items).map(([a, b]) => a + ' → ' + b).join('\n'));
