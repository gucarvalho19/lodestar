// Divine rate shown in the price window header (price-check/header/div-rate.ts).
// Usage: npm run test:div-rate
import assert from 'node:assert/strict';

const { pickDivRate, divRateLines } = await import('../renderer/src/web/price-check/header/div-rate.ts');

let checked = 0;
const t = (name, fn) => {
  fn();
  checked++;
};

t('exalted when the low-price currency is exalted', () => {
  assert.deepEqual(pickDivRate({ exalted: 144.3, chaos: 20 }, 'exalted'), { value: 144.3, currency: 'exalted' });
});
t('chaos when chosen and worth at least 5 per divine', () => {
  assert.deepEqual(pickDivRate({ exalted: 144, chaos: 5 }, 'chaos'), { value: 5, currency: 'chaos' });
  assert.deepEqual(pickDivRate({ exalted: 144, chaos: 21.6 }, 'chaos'), { value: 21.6, currency: 'chaos' });
});
t('falls back to exalted when chaos is below 5', () => {
  assert.deepEqual(pickDivRate({ exalted: 144, chaos: 4.9 }, 'chaos'), { value: 144, currency: 'exalted' });
  assert.deepEqual(pickDivRate({ exalted: 144 }, 'chaos'), { value: 144, currency: 'exalted' });
});
t('nothing without usable rates', () => {
  assert.equal(pickDivRate(null, 'exalted'), null);
  assert.equal(pickDivRate({}, 'exalted'), null);
  assert.equal(pickDivRate({ exalted: 8, chaos: 3 }, 'exalted'), null);
  assert.equal(pickDivRate({ chaos: 30 }, 'exalted'), null);
  assert.equal(pickDivRate({ exalted: Number.NaN, chaos: 30 }, 'exalted'), null);
});
t('nine lines from 0.1 to 0.9 divine on the rounded rate', () => {
  const lines = divRateLines(144.4);
  assert.equal(lines.length, 9);
  assert.deepEqual(lines[0], { div: 0.1, amount: 14 });
  assert.deepEqual(lines[4], { div: 0.5, amount: 72 });
  assert.deepEqual(lines[8], { div: 0.9, amount: 130 });
  assert.deepEqual(divRateLines(143.6).map((l) => l.amount), [14, 29, 43, 58, 72, 86, 101, 115, 130]);
});

console.log(`div-rate: ${checked} checks ok`);
