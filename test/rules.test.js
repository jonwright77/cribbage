'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  scoreHand, scorePlay, rankOf, suitOf, valueOf, isRed, makeDeck,
} = require('../game');

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------

test('card values: ace is 1, faces are 10, others face value', () => {
  assert.equal(valueOf('AS'), 1);
  assert.equal(valueOf('TD'), 10);
  assert.equal(valueOf('JH'), 10);
  assert.equal(valueOf('QC'), 10);
  assert.equal(valueOf('KS'), 10);
  assert.equal(valueOf('7H'), 7);
  assert.equal(rankOf('KS'), 13);
  assert.equal(suitOf('7H'), 'H');
  assert.equal(isRed('7H'), true);
  assert.equal(isRed('7S'), false);
});

test('a full deck is 52 distinct cards', () => {
  const deck = makeDeck();
  assert.equal(deck.length, 52);
  assert.equal(new Set(deck).size, 52);
});

// ---------------------------------------------------------------------------
// The show
// ---------------------------------------------------------------------------

test('the Jaques worked example: 7 8 8 9 with a 6 starter scores 16', () => {
  const { items, total } = scoreHand(['7S', '8H', '8D', '9C'], '6S');
  assert.equal(total, 16);
  assert.deepEqual(items.map(i => i.kind), ['fifteens', 'pairs', 'runs']);
  assert.equal(items[0].points, 6);   // three fifteens: 7+8, 7+8, 6+9
  assert.equal(items[1].points, 2);   // pair of 8s
  assert.equal(items[2].points, 8);   // two runs of four
});

test('the 29 hand: three 5s and a jack, with the fourth 5 as starter', () => {
  const { items, total } = scoreHand(['5C', '5D', '5H', 'JS'], '5S');
  assert.equal(total, 29);
  const byKind = Object.fromEntries(items.map(i => [i.kind, i.points]));
  assert.equal(byKind.fifteens, 16);  // eight fifteens
  assert.equal(byKind.pairs, 12);     // four 5s = six pairs
  assert.equal(byKind.nobs, 1);       // jack of the starter's suit
});

test('one for his nob is the jack matching the starter suit, in the hand only', () => {
  const withNob = scoreHand(['JS', '2H', '3D', '4C'], '5S');
  assert.ok(withNob.items.some(i => i.kind === 'nobs' && i.points === 1));
  // a jack turned as the starter does not score a nob for a hand without it
  const noNob = scoreHand(['2H', '3D', '4C', '5S'], 'JS');
  assert.ok(!noNob.items.some(i => i.kind === 'nobs'));
});

test('a flush in the hand is 4, or 5 with a matching starter', () => {
  const four = scoreHand(['2H', '3H', '4H', '6H'], '9S');
  assert.equal(four.items.find(i => i.kind === 'flush').points, 4);
  const five = scoreHand(['2H', '3H', '4H', '6H'], '9H');
  assert.equal(five.items.find(i => i.kind === 'flush').points, 5);
  // three hearts and a stranger is no flush at all
  const none = scoreHand(['2H', '3H', '4H', '6S'], '9H');
  assert.ok(!none.items.some(i => i.kind === 'flush'));
});

test('a flush in the crib counts only when all five cards match', () => {
  const none = scoreHand(['2H', '3H', '4H', '6H'], '9S', true);
  assert.ok(!none.items.some(i => i.kind === 'flush'));
  const five = scoreHand(['2H', '3H', '4H', '6H'], '9H', true);
  assert.equal(five.items.find(i => i.kind === 'flush').points, 5);
});

test('pairs: three of a kind is 6, four of a kind is 12', () => {
  const three = scoreHand(['8S', '8H', '8D', '2C'], 'KC');
  assert.equal(three.items.find(i => i.kind === 'pairs').points, 6);
  // four eights with a 7 starter: pairs 12 + runs (7-8 x4 = 4 runs of 2? no:
  // run needs 3) -> just check the pair score here
  const four = scoreHand(['8S', '8H', '8D', '8C'], '2S');
  assert.equal(four.items.find(i => i.kind === 'pairs').points, 12);
});

test('a king and a queen are not a pair', () => {
  const { items } = scoreHand(['KS', 'QH', '3D', '4C'], '2S');
  assert.ok(!items.some(i => i.kind === 'pairs'));
});

test('double run of three: 3 4 5 5 with a 6 starter', () => {
  const { items, total } = scoreHand(['3S', '4H', '5D', '5C'], '6S');
  // fifteens: 4-5-6 twice -> 4; pair of 5s -> 2; two runs of four (3-4-5-6) -> 8
  assert.equal(total, 14);
  assert.equal(items.find(i => i.kind === 'runs').points, 8);
});

test('runs do not wrap around: Q K A is not a run', () => {
  const { items } = scoreHand(['QS', 'KH', 'AD', '2C'], '9S');
  assert.ok(!items.some(i => i.kind === 'runs'));
});

// ---------------------------------------------------------------------------
// The play
// ---------------------------------------------------------------------------

test('fifteen and thirty-one score two', () => {
  assert.equal(scorePlay(['7S', '8H'], 15).pts, 2);
  assert.equal(scorePlay(['TS', 'JH', 'QD', 'AD'], 31).pts, 2);   // thirty-one
  assert.equal(scorePlay(['TS', 'TH', 'TD'], 30).pts, 6);          // pair royal, not 31
});

test('pairs in the play: pair 2, pair royal 6, double pair royal 12', () => {
  assert.deepEqual(scorePlay(['5S', '5H'], 10).items, [{ label: 'Pair', points: 2 }]);
  assert.equal(scorePlay(['5S', '5H', '5D'], 15).pts, 8);        // fifteen 2 + pair royal 6
  assert.equal(scorePlay(['3S', '3H', '3D', '3C'], 12).pts, 12);
});

test('runs in the play count the longest tail, cards in any order', () => {
  assert.equal(scorePlay(['4S', '6H', '5D'], 15).pts, 5);   // 15 (2) + run of three (3)
  assert.equal(scorePlay(['6S', '7H', '8D', '9C'], 30).pts, 4);
  assert.equal(scorePlay(['AS', '2H', '3D'], 6).pts, 3);
  assert.equal(scorePlay(['AS', '3H', '2D'], 6).pts, 3);
  // a duplicated rank breaks the run — only the pair scores
  const dup = scorePlay(['3S', '4H', '5D', '5C'], 17);
  assert.equal(dup.pts, 2);
  assert.deepEqual(dup.items.map(i => i.label), ['Pair']);
});

test('a pair and a run cannot score together in the same play', () => {
  const { items } = scorePlay(['6S', '7H', '7D'], 20);
  assert.deepEqual(items.map(i => i.label), ['Pair']);
});
