// Usage: npm run icons:bases (run again after npm run craft:data)
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const craftDir = path.join(root, 'renderer', 'public', 'data', 'craft');
const out = path.join(root, 'renderer', 'public', 'data', 'base-icons.json');

const names = {};
const walk = (node) => {
  if (Array.isArray(node)) return node.forEach(walk);
  if (!node || typeof node !== 'object') return;
  if (typeof node.name === 'string' && typeof node.img === 'string' && node.img.startsWith('icons/bases/')) {
    names[node.name.toLowerCase()] = node.img;
    return;
  }
  Object.values(node).forEach(walk);
};

for (const file of fs.readdirSync(craftDir).filter((f) => f.endsWith('.json'))) {
  walk(JSON.parse(fs.readFileSync(path.join(craftDir, file), 'utf8')));
}

const sorted = Object.fromEntries(
  Object.entries(names)
    .filter(([, img]) => fs.existsSync(path.join(root, 'renderer', 'public', img)))
    .sort(([a], [b]) => a.localeCompare(b)),
);
fs.writeFileSync(out, JSON.stringify({ generated: new Date().toISOString().slice(0, 10), names: sorted }) + '\n');
console.log(`base-icons.json: ${Object.keys(sorted).length} bases with a picture`);
