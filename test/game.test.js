'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Game, valueOf } = require('../game');

// Small deterministic RNG so the shuffles are repeatable.
function lcg(seed) {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

function pickTwo(cards, rng) {
  const a = Math.floor(rng() * cards.length);
  const b = (a + 1 + Math.floor(rng() * (cards.length - 1))) % cards.length;
  return [cards[a], cards[b]];
}

// A Game with two seated players and a hand dealt.
function dealt(seed) {
  const g = new Game({ rng: lcg(seed) });
  g.seat('ann');
  g.seat('bob');
  return g;
}

// A pegging position built by hand.
function pegging({ hands, turn, count = 0, dealer = 0, scores = [0, 0], starter = '5D' }) {
  const g = new Game();
  g.players = [{ name: 'ann', connected: true }, { name: 'bob', connected: true }];
  g.phase = 'pegging';
  g.dealer = dealer;
  g.turn = turn;
  g.count = count;
  g.seq = [];
  g.hand = hands.map(h => h.slice());
  g.showHands = hands.map(h => h.slice());
  g.scores = scores.slice();
  g.starter = starter;
  return g;
}

// ---------------------------------------------------------------------------

test('one player waits; the second player starts the game', () => {
  const g = new Game({ rng: lcg(1) });
  assert.equal(g.seat('ann'), 0);
  assert.equal(g.phase, 'waiting');
  assert.equal(g.seat('bob'), 1);
  assert.equal(g.phase, 'discard');
  assert.deepEqual(g.hand.map(h => h.length), [6, 6]);
  assert.equal(new Set([...g.hand[0], ...g.hand[1]]).size, 12, 'no card dealt twice');
  assert.ok(g.dealer === 0 || g.dealer === 1);
  // the table is full; someone else watches
  assert.equal(g.seat('cat'), -1);
});

test('a dropped player can rejoin the same seat', () => {
  const g = dealt(2);
  g.disconnect(1);
  assert.equal(g.players[1].connected, false);
  assert.equal(g.seat('bob'), 1);          // same name, same seat
  assert.equal(g.players[1].connected, true);
});

test('discard two each, cut the starter, the non-dealer leads', () => {
  const g = dealt(3);
  g.discard(0, g.hand[0].slice(0, 2));
  assert.equal(g.phase, 'discard');
  g.discard(1, g.hand[1].slice(0, 2));
  assert.equal(g.phase, 'pegging');
  assert.equal(g.crib.length, 4);
  assert.deepEqual(g.hand.map(h => h.length), [4, 4]);
  assert.ok(g.starter);
  assert.equal(g.turn, g.dealer ^ 1);
  assert.deepEqual(g.showHands.map(h => h.length), [4, 4]);
  // bad discards are refused
  assert.throws(() => g.discard(0, g.hand[0].slice(0, 2)), /discard|phase/i);
});

test('two for his heels when the starter is a jack', () => {
  const g = dealt(4);
  const dealer = g.dealer;
  const jack = g.deck.find(c => c[0] === 'J');
  g.deck.splice(g.deck.indexOf(jack), 1);
  g.deck.push(jack);                        // becomes the top of the deck
  g.discard(0, g.hand[0].slice(0, 2));
  g.discard(1, g.hand[1].slice(0, 2));
  assert.equal(g.starter, jack);
  assert.equal(g.scores[dealer], 2);
});

test('play must follow the turn, use cards in hand, and stay at or under 31', () => {
  const g = dealt(5);
  g.discard(0, g.hand[0].slice(0, 2));
  g.discard(1, g.hand[1].slice(0, 2));
  const lead = g.turn, other = g.turn ^ 1;
  assert.throws(() => g.play(other, g.hand[other][0]), /not your turn/i);
  const notMine = ['AS', '2S', '3S', '4S', '6S', '7S', '8S', '9S', 'TS', 'JS', 'QS', 'KS', 'AH', '2H', '3H', '4H', '5H', '6H', '7H', '8H', '9H', 'TH', 'JH', 'QH', 'KH']
    .find(c => !g.hand[lead].includes(c) && !g.hand[lead ^ 1].includes(c) && c !== g.starter && !g.crib.includes(c));
  assert.throws(() => g.play(lead, notMine), /not in your hand/i);

  const p = pegging({ hands: [['KS', '2S'], ['QH', '3H']], turn: 0, count: 25 });
  assert.throws(() => p.play(0, 'KS'), /past 31/i);
  p.play(0, '2S');                          // 25 + 2 = 27, legal
  assert.equal(p.count, 27);
});

test('go: a player who cannot play yields; the last card takes one for the go', () => {
  const g = pegging({ hands: [['KS', 'QH'], ['KD', 'QC']], turn: 1, dealer: 0 });
  g.play(1, 'KD');   // 10
  assert.equal(g.turn, 0);
  g.play(0, 'KS');   // 20
  g.play(1, 'QC');   // 30 — seat 0 cannot play (30 + 10), so says go; seat 1 has no cards left either
  assert.equal(g.count, 0, 'the count resets');
  assert.equal(g.turn, 0, 'the player who said go leads');
  assert.equal(g.scores[1], 1, 'seat 1 takes one for the go');
  g.play(0, 'QH');   // the last card
  assert.equal(g.phase, 'show');
  const last = g.log.find(l => l.text === 'Last card');
  assert.ok(last && last.seat === 0, 'seat 0 takes one for last card');
  assert.equal(g.show.length, 3, 'two hands and the crib');
});

test('thirty-one scores two, and the other player leads the next series', () => {
  const g = pegging({ hands: [['KS', 'QS'], ['TS', 'AS']], turn: 1, dealer: 0 });
  g.play(1, 'TS');   // 10
  g.play(0, 'KS');   // 20
  g.play(1, 'AS');   // 21
  g.play(0, 'QS');   // 31 — two points, and that is the last card
  const scored = g.log.find(l => l.text.includes('Thirty-one'));
  assert.ok(scored && scored.seat === 0 && scored.pts === 2, 'two for thirty-one');
  assert.equal(g.phase, 'show');
  assert.equal(g.show.length, 3);
});

test('the count never passes 31 and resets to zero after a go', () => {
  const g = pegging({ hands: [['KS', '9S'], ['QH', '8H']], turn: 0, dealer: 0 });
  g.play(0, 'KS');   // 10
  g.play(1, 'QH');   // 20
  // seat 0: 9S -> 29. seat 1: 8H -> 37, cannot play -> go; seat 0: KS left? no, hand is 9S only now → empty
  g.play(0, '9S');   // 29
  assert.equal(g.count, 0, 'neither can play, so the count resets');
  assert.equal(g.turn, 1, 'seat 1 said go, so seat 1 leads');
  assert.equal(g.scores[0], 1, 'seat 0 pegs one for the go');
  g.play(1, '8H');   // 10 — last card
  assert.equal(g.phase, 'show');
  const last = g.log.find(l => l.text === 'Last card');
  assert.ok(last && last.seat === 1, 'seat 1 takes one for last card');
});

test('the game stops the moment 121 is reached in the play', () => {
  const g = pegging({
    hands: [['TS', '5S'], ['KS', '2H']],
    turn: 0, dealer: 1, count: 5, scores: [120, 50], starter: '3C',
  });
  g.seq = [{ card: '5H', by: 1 }];
  g.play(0, 'TS');        // 5 + 10 = 15 → fifteen for two → 122
  assert.equal(g.winner, 0);
  assert.equal(g.phase, 'over');
  assert.equal(g.scores[0], 122);
  assert.equal(g.show, null, 'no show was played out');
});

test('a hand finished at the show stops at 121 and skips the rest', () => {
  const g = new Game({ rng: lcg(6) });
  g.players = [{ name: 'ann', connected: true }, { name: 'bob', connected: true }];
  g.dealer = 1;                      // seat 0 is the non-dealer and counts first
  g.starter = '5S';
  g.showHands = [['5C', '5D', '5H', 'JS'], ['2S', '3H', '4D', '6C']];
  g.crib = ['7S', '8H', '9D', 'TC'];
  g.hand = [[], []];
  g.phase = 'pegging';
  g.scores = [100, 50];
  g._toShow();
  assert.equal(g.scores[0], 129);    // 100 + the 29 hand
  assert.equal(g.winner, 0);
  assert.equal(g.phase, 'over');
  assert.equal(g.show[0].counted, true);
  assert.equal(g.show[1].skipped, true, 'seat 1 hand not counted');
  assert.equal(g.show[2].skipped, true, 'crib not counted');
  assert.equal(g.scores[1], 50);
});

test('advance deals the next hand with the other player dealing', () => {
  const g = dealt(7);
  const firstDealer = g.dealer;
  g.discard(0, g.hand[0].slice(0, 2));
  g.discard(1, g.hand[1].slice(0, 2));
  while (g.phase === 'pegging') {
    const s = g.turn;
    g.play(s, g.hand[s].find(c => valueOf(c) + g.count <= 31));
  }
  assert.ok(g.phase === 'show' || g.phase === 'over');
  if (g.phase === 'show') {
    g.advance();
    assert.equal(g.phase, 'discard');
    assert.equal(g.dealer, firstDealer ^ 1, 'the deal alternates');
    assert.deepEqual(g.hand.map(h => h.length), [6, 6]);
  }
});

test('a rematch after a win wipes the scores', () => {
  const g = pegging({
    hands: [['TS', '5S'], ['KS', '2H']],
    turn: 0, dealer: 1, count: 5, scores: [120, 50], starter: '3C',
  });
  g.seq = [{ card: '5H', by: 1 }];
  g.play(0, 'TS');
  assert.equal(g.phase, 'over');
  g.advance();
  assert.equal(g.winner, null);
  assert.deepEqual(g.scores, [0, 0]);
  assert.equal(g.phase, 'discard');
});

test('300 randomly played games all finish cleanly', () => {
  for (let seed = 1; seed <= 300; seed++) {
    const rng = lcg(seed * 7919);
    const g = new Game({ rng });
    g.seat('ann');
    g.seat('bob');
    let hands = 0;
    let last = [0, 0];

    while (g.winner === null && hands < 400) {
      for (const s of [0, 1]) {
        if (!g.discarded[s]) g.discard(s, pickTwo(g.hand[s].slice(), rng));
      }
      while (g.phase === 'pegging') {
        const s = g.turn;
        const playable = g.hand[s].filter(c => valueOf(c) + g.count <= 31);
        assert.ok(playable.length > 0, `seed ${seed}: nobody can play on their own turn`);
        g.play(s, playable[Math.floor(rng() * playable.length)]);
      }
      assert.ok(g.phase === 'show' || g.phase === 'over');
      assert.ok(!Number.isNaN(g.scores[0]) && !Number.isNaN(g.scores[1]));
      assert.ok(g.scores[0] >= last[0] && g.scores[1] >= last[1], 'scores never go down');
      last = g.scores.slice();
      hands++;
      if (g.winner === null) g.advance();
    }

    assert.notEqual(g.winner, null, `seed ${seed}: the game did not finish in 400 hands`);
    assert.ok(g.scores[g.winner] >= 121);
    assert.ok(g.scores[g.winner ^ 1] < 121);
  }
});

