'use strict';

// ---------------------------------------------------------------------------
// Cards
// ---------------------------------------------------------------------------
//
// A card is a two-character string: rank + suit, e.g. "AS" (ace of spades),
// "TD" (ten of diamonds). Ranks are A 2 3 4 5 6 7 8 9 T J Q K (ace low);
// suits are S H D C. Everything below works from these ids.

const RANK_CHARS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K'];
const SUIT_CHARS = ['S', 'H', 'D', 'C'];

function makeDeck() {
  const deck = [];
  for (const r of RANK_CHARS) for (const s of SUIT_CHARS) deck.push(r + s);
  return deck;
}
const rankOf = card => RANK_CHARS.indexOf(card[0]) + 1;   // A=1 ... K=13
const suitOf = card => card[1];
const valueOf = card => Math.min(rankOf(card), 10);        // ace 1, faces 10
const isRed = card => card[1] === 'H' || card[1] === 'D';

function shuffle(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

// ---------------------------------------------------------------------------
// The show: scoring a hand (or the crib) with its starter
// ---------------------------------------------------------------------------

function scoreHand(cards, starter, isCrib = false) {
  if (!cards.length) return { items: [], total: 0 };   // defensive: a hand is 4 cards
  const all = cards.concat(starter);
  const items = [];
  let total = 0;
  const add = (kind, label, points, detail) => {
    items.push({ kind, label, points, detail: detail || null });
    total += points;
  };

  // Fifteens: every distinct combination of two or more cards totalling 15.
  const fifteens = [];
  for (let mask = 1; mask < (1 << all.length); mask++) {
    let sum = 0, n = 0;
    for (let i = 0; i < all.length; i++) if (mask & (1 << i)) { sum += valueOf(all[i]); n++; }
    if (n >= 2 && sum === 15) fifteens.push(all.filter((_, i) => mask & (1 << i)).join(' '));
  }
  if (fifteens.length) {
    add('fifteens', fifteens.length === 1 ? 'Fifteen' : `Fifteens ×${fifteens.length}`,
      fifteens.length * 2, fifteens);
  }

  // Pairs: each pair of equal rank scores 2 (three of a kind = 3 pairs = 6,
  // four of a kind = 6 pairs = 12).
  const counts = new Map();
  for (const c of all) counts.set(rankOf(c), (counts.get(rankOf(c)) || 0) + 1);
  for (const [rank, n] of counts) {
    if (n < 2) continue;
    const label = n === 2 ? 'Pair' : n === 3 ? 'Pair royal' : 'Double pair royal';
    add('pairs', label, n * (n - 1), [`${RANK_CHARS[rank - 1]}×${n}`]);
  }

  // Runs: the longest sequence of three or more consecutive ranks, multiplied
  // by the number of ways it can be made (a duplicate card makes a second run).
  const distinct = [...counts.keys()].sort((a, b) => a - b);
  let bestStart = 0, bestLen = 0;
  for (let i = 0; i < distinct.length;) {
    let j = i;
    while (j + 1 < distinct.length && distinct[j + 1] === distinct[j] + 1) j++;
    if (j - i + 1 > bestLen) { bestLen = j - i + 1; bestStart = i; }
    i = j + 1;
  }
  if (bestLen >= 3) {
    let mult = 1;
    for (let k = bestStart; k < bestStart + bestLen; k++) mult *= counts.get(distinct[k]);
    const seq = distinct.slice(bestStart, bestStart + bestLen).map(r => RANK_CHARS[r - 1]).join('-');
    add('runs', `Run of ${bestLen}` + (mult > 1 ? ` ×${mult}` : ''), bestLen * mult,
      [seq + (mult > 1 ? ` ×${mult}` : '')]);
  }

  // Flush. In the hand four cards of the starter's suit score 4 (or 5 if they
  // are all the same suit); in the crib only five matching cards count.
  if (isCrib) {
    if (all.every(c => suitOf(c) === suitOf(all[0]))) add('flush', 'Flush (five cards)', 5);
  } else {
    const sameFour = cards.every(c => suitOf(c) === suitOf(cards[0]));
    if (sameFour) {
      const five = suitOf(starter) === suitOf(cards[0]);
      add('flush', five ? 'Flush (five cards)' : 'Flush (four cards)', five ? 5 : 4);
    }
  }

  // One for his nob: the jack of the starter's suit, in hand or crib.
  if (cards.some(c => rankOf(c) === 11 && suitOf(c) === suitOf(starter))) {
    add('nobs', 'One for his nob', 1);
  }

  return { items, total };
}

// ---------------------------------------------------------------------------
// The play: what a card just laid scores
// ---------------------------------------------------------------------------

function scorePlay(seqCards, count) {
  const items = [];
  let pts = 0;
  const add = (label, p) => { items.push({ label, points: p }); pts += p; };

  if (count === 15) add('Fifteen', 2);
  if (count === 31) add('Thirty-one', 2);

  // Pairs — trailing cards of the same rank.
  const n = seqCards.length;
  const last = rankOf(seqCards[n - 1]);
  let same = 1;
  while (same < n && rankOf(seqCards[n - 1 - same]) === last) same++;
  if (same === 2) add('Pair', 2);
  else if (same === 3) add('Pair royal', 6);
  else if (same === 4) add('Double pair royal', 12);

  // Runs — the longest tail (3+ cards) with distinct consecutive ranks.
  // A run can never exceed 7 cards inside a total of 31.
  for (let len = Math.min(n, 7); len >= 3; len--) {
    const tail = seqCards.slice(n - len).map(rankOf);
    if (new Set(tail).size === len && Math.max(...tail) - Math.min(...tail) === len - 1) {
      add(`Run of ${len}`, len);
      break;
    }
  }

  return { pts, items };
}

// ---------------------------------------------------------------------------
// The game
// ---------------------------------------------------------------------------

const WIN_SCORE = 121;

class Game {
  constructor(opts = {}) {
    this.rng = opts.rng || Math.random;
    this.players = [null, null];   // { name, connected }
    this.scores = [0, 0];
    this.dealer = null;
    this.phase = 'waiting';        // waiting | discard | pegging | show
    this.winner = null;
    this.hand = [[], []];
    this.crib = [];
    this.starter = null;
    this.discarded = [false, false];
    this.count = 0;                // running total in the play
    this.showHands = [[], []];     // each player's four cards, kept for the show
    this.seq = [];                 // cards since the last reset: { card, by }
    this.turn = null;
    this.played = [];              // every card played this hand
    this.show = null;              // [{ type, seat, cards, items, total, counted, skipped }]
    this.log = [];
    this.logSeq = 0;
    this.deck = [];
  }

  // ---- seating -------------------------------------------------------------

  // Sit a player down. Returns the seat (0/1), or -1 if the table is full.
  // A known name re-takes its seat so a dropped connection can rejoin.
  seat(name) {
    for (let s = 0; s < 2; s++) {
      const p = this.players[s];
      if (p && p.name.toLowerCase() === name.toLowerCase()) {
        p.connected = true;
        p.since = null;
        this._note(null, `${p.name} is back.`);
        this._maybeStart();
        return s;
      }
    }
    const free = [0, 1].find(s => !this.players[s]);
    if (free === undefined) return -1;
    this.players[free] = { name, connected: true, since: null };
    this._note(null, `${name} takes seat ${free + 1}.`);
    this._maybeStart();
    return free;
  }

  disconnect(seat) {
    const p = this.players[seat];
    if (!p) return;
    p.connected = false;
    p.since = Date.now();
    this._note(null, `${p.name} lost connection.`);
  }

  // Free a seat for good (a player left, or the other gave up waiting).
  leave(seat) {
    const p = this.players[seat];
    if (!p) return;
    this.players[seat] = null;
    this._note(null, `${p.name} leaves the table.`);
    this._resetToWaiting();
  }

  // Drop seat reservations whose player never came back.
  expireDisconnected(now, afterMs) {
    let changed = false;
    for (const s of [0, 1]) {
      const p = this.players[s];
      if (p && !p.connected && p.since && now - p.since > afterMs) {
        this.players[s] = null;
        changed = true;
      }
    }
    if (changed) this._resetToWaiting();
    return changed;
  }

  _maybeStart() {
    if (this.phase !== 'waiting') return;
    const both = this.players[0] && this.players[1] &&
      this.players[0].connected && this.players[1].connected;
    if (!both) return;
    this.scores = [0, 0];
    this.winner = null;
    this.dealer = this.rng() < 0.5 ? 0 : 1;
    this._startHand();
  }

  _resetToWaiting() {
    this.phase = 'waiting';
    this.scores = [0, 0];
    this.winner = null;
    this.dealer = null;
    this.hand = [[], []];
    this.crib = [];
    this.starter = null;
    this.discarded = [false, false];
    this.count = 0;
    this.showHands = [[], []];
    this.seq = [];
    this.turn = null;
    this.played = [];
    this.show = null;
  }

  // ---- the hand ------------------------------------------------------------

  _startHand() {
    this.deck = shuffle(makeDeck(), this.rng);
    this.hand = [[], []];
    this.crib = [];
    this.starter = null;
    this.discarded = [false, false];
    this.count = 0;
    this.seq = [];
    this.turn = null;
    this.played = [];
    this.show = null;
    for (let i = 0; i < 6; i++) {
      this.hand[0].push(this.deck.pop());
      this.hand[1].push(this.deck.pop());
    }
    this.phase = 'discard';
    this._note(null, `${this._name(this.dealer)} deals — six cards each.`);
  }

  // Each player lays two cards face down for the dealer's crib.
  discard(seat, cards) {
    if (this.phase !== 'discard') throw new Error('It is not the discard.');
    if (this.discarded[seat]) throw new Error('You have already discarded.');
    if (!Array.isArray(cards) || cards.length !== 2 || cards[0] === cards[1]) {
      throw new Error('Choose exactly two cards.');
    }
    for (const c of cards) {
      if (!this.hand[seat].includes(c)) throw new Error('That card is not in your hand.');
    }
    for (const c of cards) {
      this.hand[seat].splice(this.hand[seat].indexOf(c), 1);
      this.crib.push(c);
    }
    this.discarded[seat] = true;
    this._note(null, `${this._name(seat)} puts two in the crib.`);
    if (this.discarded[0] && this.discarded[1]) this._cut();
  }

  _cut() {
    this.starter = this.deck.pop();
    this.phase = 'pegging';
    this.turn = this.dealer ^ 1;         // the non-dealer leads
    this.count = 0;
    this.showHands = [this.hand[0].slice(), this.hand[1].slice()];
    this._note(null, 'Starter turned.');
    if (rankOf(this.starter) === 11) {
      this._score(this.dealer, 2, 'Two for his heels', 2);
    }
  }

  _canPlay(seat) {
    return this.hand[seat].some(c => this.count + valueOf(c) <= 31);
  }

  play(seat, card) {
    if (this.phase !== 'pegging') throw new Error('It is not the play.');
    if (this.turn !== seat) throw new Error('It is not your turn.');
    const i = this.hand[seat].indexOf(card);
    if (i < 0) throw new Error('That card is not in your hand.');
    if (this.count + valueOf(card) > 31) throw new Error('That would take the count past 31.');

    this.hand[seat].splice(i, 1);
    const entry = { card, by: seat };
    this.seq.push(entry);
    this.played.push(entry);
    this.count += valueOf(card);

    const res = scorePlay(this.seq.map(e => e.card), this.count);
    if (res.pts) {
      this._score(seat, res.pts, res.items.map(x => x.label).join(' + '), res.pts, res.items);
    }
    if (this.winner !== null) return;    // the game stops the moment 121 is reached
    this._afterPlay(seat);
  }

  _afterPlay(seat) {
    const opp = seat ^ 1;
    const empty = this.hand[0].length === 0 && this.hand[1].length === 0;

    if (this.count === 31) {
      this.count = 0;
      this.seq = [];
      if (empty) return this._toShow();
      this.turn = this._canPlay(opp) ? opp : seat;   // opp leads, unless they are out of cards
      return;
    }
    if (empty) {
      this._score(seat, 1, 'Last card', 1);
      if (this.winner !== null) return;
      return this._toShow();
    }
    if (this._canPlay(opp)) { this.turn = opp; return; }

    // The opponent cannot play: they say go.
    if (this._canPlay(seat)) {
      this._note(null, `${this._name(opp)} says go.`);
      this.turn = seat;
      return;
    }
    // Neither can play: one for the go, and the player who said go leads.
    this._score(seat, 1, 'One for the go', 1);
    if (this.winner !== null) return;
    this.count = 0;
    this.seq = [];
    this.turn = this._canPlay(opp) ? opp : seat;
  }

  // ---- the show -----------------------------------------------------------

  _toShow() {
    const nd = this.dealer ^ 1;          // the non-dealer counts first
    const entries = [];
    const mk = (type, seat, cards, isCrib) => {
      const { items, total } = scoreHand(cards, this.starter, isCrib);
      return { type, seat, cards: cards.slice(), items, total, counted: false, skipped: false };
    };
    entries.push(mk('hand', nd, this.showHands[nd], false));
    entries.push(mk('hand', this.dealer, this.showHands[this.dealer], false));
    entries.push(mk('crib', this.dealer, this.crib, true));

    for (const e of entries) {
      if (this.winner !== null) { e.skipped = true; continue; }
      e.counted = true;
      const what = e.type === 'crib' ? 'the crib' : `${this._name(e.seat)}'s hand`;
      if (e.total === 0) this._note(e.seat, `${what} scores nothing`, 0);
      else this._score(e.seat, e.total, `${what} — ${e.items.map(i => i.label).join(', ')}`, e.total, e.items);
    }

    this.show = entries;
    this.phase = this.winner === null ? 'show' : 'over';
    this.turn = null;
  }

  // Next hand (or a rematch once the game is won).
  advance() {
    if (this.phase !== 'show' && this.phase !== 'over') throw new Error('Nothing to advance.');
    if (this.phase === 'over') {
      this.scores = [0, 0];
      this.winner = null;
    }
    this.dealer = this.dealer ^ 1;
    this._startHand();
  }

  // ---- scoring & logging ----------------------------------------------------

  _score(seat, pts, text, shown, items) {
    this.scores[seat] += pts;
    this._note(seat, text, shown === undefined ? pts : shown, items);
    if (this.scores[seat] >= WIN_SCORE && this.winner === null) {
      this.winner = seat;
      this.phase = 'over';
    }
  }

  _note(seat, text, pts = 0, items = null) {
    this.log.push({ id: ++this.logSeq, seat, text, pts, items });
    if (this.log.length > 60) this.log.splice(0, this.log.length - 60);
  }

  _name(seat) {
    return this.players[seat] ? this.players[seat].name : '—';
  }

  // ---- what a client sees ----------------------------------------------------

  // `seat` is the viewer's seat, or -1 for a spectator.
  view(seat) {
    const mine = seat >= 0 ? seat : -1;
    return {
      phase: this.phase,
      you: mine,
      players: this.players.map(p => p ? { name: p.name, connected: p.connected } : null),
      scores: this.scores.slice(),
      dealer: this.dealer,
      starter: this.starter,
      cribCount: this.crib.length,
      discarded: this.discarded.slice(),
      winner: this.winner,
      hand: mine >= 0 ? this.hand[mine].slice() : [],
      handCount: this.hand[0].length,
      oppCount: mine >= 0 ? this.hand[mine ^ 1].length : 0,
      count: this.phase === 'pegging' ? this.count : null,
      turn: this.turn,
      seq: this.seq,
      canPlay: mine >= 0 && this.phase === 'pegging' && this.turn === mine
        ? this.hand[mine].filter(c => this.count + valueOf(c) <= 31)
        : [],
      /** in the show phase the hands are laid face up */
      show: this.show,
      log: this.log.slice(-12),
      logSeq: this.logSeq,
    };
  }
}

module.exports = {
  Game, WIN_SCORE,
  makeDeck, shuffle, rankOf, suitOf, valueOf, isRed, scoreHand, scorePlay,
  RANK_CHARS, SUIT_CHARS,
};
