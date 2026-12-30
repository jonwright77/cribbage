'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('../server');

const hasWebSocket = typeof WebSocket !== 'undefined';

async function until(fn, what = 'condition') {
  for (let i = 0; i < 400; i++) {
    if (fn()) return;
    await new Promise(r => setTimeout(r, 10));
  }
  assert.fail(`timed out waiting for ${what}`);
}

test('two players login, discard, play out a hand and see the show', { skip: !hasWebSocket && 'needs Node 22+ for WebSocket' }, async () => {
  const server = createServer();
  await new Promise(r => server.listen(0, r));
  const port = server.address().port;
  const url = `ws://127.0.0.1:${port}`;

  const join = async name => {
    const ws = new WebSocket(url);
    const c = { ws, name, seat: null, state: null, error: null };
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.t === 'welcome') c.seat = m.seat;
      if (m.t === 'state') c.state = m;
      if (m.t === 'error') c.error = m.message;
    };
    await new Promise(r => { ws.onopen = r; });
    ws.send(JSON.stringify({ t: 'login', name }));
    await until(() => c.seat !== null, `welcome for ${name}`);
    return c;
  };

  const ann = await join('ann');
  const bob = await join('bob');
  const cat = await join('cat');          // spectator — the table is full
  try {
    assert.equal(ann.seat, 0);
    assert.equal(bob.seat, 1);
    assert.equal(cat.seat, -1, 'a third player watches');
    assert.equal(ann.state.phase, 'discard');
    assert.equal(ann.state.hand.length, 6);
    assert.equal(bob.state.hand.length, 6);

    // ann discards
    ann.ws.send(JSON.stringify({ t: 'discard', cards: ann.state.hand.slice(0, 2) }));
    await until(() => ann.state.discarded[0] === true, 'ann discarded');
    assert.equal(ann.state.phase, 'discard');

    // an out-of-turn play is refused with an error message
    ann.ws.send(JSON.stringify({ t: 'play', card: ann.state.hand[0] }));
    await until(() => ann.error, 'error for out-of-phase play');
    assert.match(ann.error, /not the play|phase/i);

    // bob discards → pegging begins
    bob.ws.send(JSON.stringify({ t: 'discard', cards: bob.state.hand.slice(0, 2) }));
    await until(() => ann.state.phase === 'pegging', 'pegging');
    assert.ok(ann.state.starter);
    assert.equal(ann.state.hand.length, 4);
    assert.equal(ann.state.cribCount, 4);

    // play the whole hand: whoever is on turn plays their first legal card
    const bySeat = [ann, bob];
    for (let guard = 0; guard < 60 && ann.state.phase === 'pegging'; guard++) {
      const s = ann.state.turn;
      const me = bySeat[s];
      const st = me.state;
      if (st.phase !== 'pegging' || st.you !== s || !st.canPlay.length) {
        await new Promise(r => setTimeout(r, 10));
        continue;
      }
      me.ws.send(JSON.stringify({ t: 'play', card: st.canPlay[0] }));
      await until(() => ann.state.phase !== 'pegging' || ann.state.turn !== s, 'play accepted');
    }

    await until(() => ann.state.phase === 'show', 'show phase');
    assert.equal(ann.state.show.length, 3, 'two hands and the crib');
    assert.ok(ann.state.show.every(e => e.counted || e.skipped));
    assert.ok(ann.state.scores[0] + ann.state.scores[1] > 0, 'somebody scored');

    // both see both hands in the show
    assert.ok(bob.state.show.every(e => e.cards.length === 4));

    // advance to the next hand
    ann.ws.send(JSON.stringify({ t: 'advance' }));
    await until(() => ann.state.phase === 'discard' && ann.state.hand.length === 6, 'next hand');
    assert.equal(ann.state.cribCount, 0);

    // bob drops out; his seat is held, and he can rejoin it by name
    bob.ws.close();
    await until(() => ann.state.players[1] && ann.state.players[1].connected === false, 'bob disconnected');
    const bob2 = await join('bob');
    assert.equal(bob2.seat, 1, 'bob takes his old seat back');
    assert.equal(bob2.state.players[1].connected, true);
    assert.equal(bob2.state.phase, 'discard', 'the game carries on');
    bob2.ws.close();

    // ann leaves → the table is free again, and the waiting spectator sits down
    ann.ws.send(JSON.stringify({ t: 'leave' }));
    await until(() => cat.seat === 0, 'spectator promoted');
    assert.equal(cat.state.phase, 'waiting');
    cat.ws.close();
    ann.ws.close();
  } finally {
    for (const c of [ann, bob, cat]) c.ws.close();
    server.closeAllConnections?.();
    server.close();
  }
});

test('duplicate names are refused', { skip: !hasWebSocket && 'needs Node 22+ for WebSocket' }, async () => {
  const server = createServer();
  await new Promise(r => server.listen(0, r));
  const url = `ws://127.0.0.1:${server.address().port}`;
  try {
    const open = async raw => {
      const ws = new WebSocket(url);
      const c = { ws, msg: null };
      ws.onmessage = e => {
        const m = JSON.parse(e.data);
        if (m.t === 'welcome' || m.t === 'error') c.msg = m;
      };
      await new Promise(r => { ws.onopen = r; });
      ws.send(JSON.stringify({ t: 'login', name: raw }));
      await until(() => c.msg, 'a reply');
      return c;
    };
    const first = await open('ann');
    try {
      assert.equal(first.msg.t, 'welcome');
      const second = await open('ANN');
      try {
        assert.equal(second.msg.t, 'error');
        assert.match(second.msg.message, /already at the table/i);
      } finally { second.ws.close(); }
    } finally {
      first.ws.close();
      server.closeAllConnections?.();
      server.close();
    }
  } catch (err) {
    server.close();
    throw err;
  }
});

test('http: pages are served and unknown paths are 404', { skip: !hasWebSocket && 'needs Node 22+ for WebSocket' }, async () => {
  const server = createServer();
  await new Promise(r => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const html = await fetch(base + '/');
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type'), /text\/html/);
    assert.equal((await fetch(base + '/../server.js')).status, 404);
    assert.equal((await fetch(base + '/nope.js')).status, 404);
    assert.ok((await fetch(base + '/client.js')).status === 200);
  } finally {
    server.close();
  }
});
