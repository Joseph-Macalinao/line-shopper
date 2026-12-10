import assert from 'node:assert/strict';
import { toDecimal, impliedProb, bestLines, arbMargin } from './odds.js';

assert.equal(toDecimal(100), 2);
assert.equal(toDecimal(-200), 1.5);
assert.ok(Math.abs(impliedProb(-110) - 0.5238) < 1e-4);

const ev = { bookmakers: [
  { title: 'A', markets: [{ key: 'h2h', outcomes: [{ name: 'X', price: -120 }, { name: 'Y', price: 100 }] }] },
  { title: 'B', markets: [{ key: 'h2h', outcomes: [{ name: 'X', price: -105 }, { name: 'Y', price: -110 }] }] },
  { title: 'C', markets: [{ key: 'spreads', outcomes: [{ name: 'X', price: -110, point: -3.5 }] }] },
]};
const h2h = bestLines(ev, 'h2h');
assert.deepEqual(h2h.map(l => [l.name, l.price, l.book]), [['X', -105, 'B'], ['Y', 100, 'A']]);
assert.ok(arbMargin(h2h) < 0); // -105/+100 is not an arb
assert.ok(arbMargin([{ price: 110 }, { price: 105 }]) > 0); // +110/+105 is
assert.equal(bestLines(ev, 'spreads')[0].point, -3.5);
console.log('all tests passed');
