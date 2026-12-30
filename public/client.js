'use strict';
/* CRIBBAGE — client */

(() => {
  // ------------------------------------------------------------------ cards

  const RANK_CHARS = ['A', '2', '3', '4', '5', '6', '7', '8', '9', 'T', 'J', 'Q', 'K'];
  const RANK_TXT = { A: 'A', 2: '2', 3: '3', 4: '4', 5: '5', 6: '6', 7: '7', 8: '8', 9: '9', T: '10', J: 'J', Q: 'Q', K: 'K' };
  const SUIT_GLYPH = { S: '♠', H: '♥', D: '♦', C: '♣' };

  // pip layouts, percentages inside the pip area
  const PIPS = {
    1: [[50, 50]],
    2: [[50, 14], [50, 86]],
    3: [[50, 14], [50, 50], [50, 86]],
    4: [[33, 14], [67, 14], [33, 86], [67, 86]],
    5: [[33, 14], [67, 14], [50, 50], [33, 86], [67, 86]],
    6: [[33, 14], [67, 14], [33, 50], [67, 50], [33, 86], [67, 86]],
    7: [[33, 14], [67, 14], [50, 32], [33, 50], [67, 50], [33, 86], [67, 86]],
    8: [[33, 14], [67, 14], [50, 32], [33, 50], [67, 50], [50, 68], [33, 86], [67, 86]],
    9: [[33, 14], [67, 14], [33, 38], [67, 38], [50, 50], [33, 62], [67, 62], [33, 86], [67, 86]],
    10: [[33, 14], [67, 14], [50, 27], [33, 38], [67, 38], [33, 62], [67, 62], [50, 73], [33, 86], [67, 86]],
  };

  const isRed = id => id[1] === 'H' || id[1] === 'D';

  function cardHTML(id) {
    const r = RANK_TXT[id[0]], su = SUIT_GLYPH[id[1]];
    const idx = RANK_CHARS.indexOf(id[0]) + 1;
    const centre = idx <= 10
      ? `<span class="pips">${PIPS[idx].map(([x, y]) => `<i style="left:${x}%;top:${y}%">${su}</i>`).join('')}</span>`
      : `<span class="court"><b>${r}</b><i>${su}</i></span>`;
    return `<div class="card${isRed(id) ? ' red' : ''}${id[0] === 'T' ? ' ten' : ''}" data-card="${id}">`
      + `<span class="corner tl"><b>${r}</b><i>${su}</i></span>`
      + centre
      + `<span class="corner br"><b>${r}</b><i>${su}</i></span></div>`;
  }
  function cardNode(id) {
    const d = document.createElement('div');
    d.innerHTML = cardHTML(id);
    return d.firstElementChild;
  }
  function backNode() {
    const d = document.createElement('div');
    d.className = 'card back';
    return d;
  }
  // "7S 8H" -> "7♠ 8♥"
  const fmtDetail = t => t.replace(/([2-9TJQKA])([SHDC])(?![A-Za-z])/g, (m, r, su) => RANK_TXT[r] + SUIT_GLYPH[su]);

  const $ = id => document.getElementById(id);

  // ------------------------------------------------------------------ state

  let S = null;                 // latest server state view
  let mySeat = -1;
  let loggedIn = false;
  let myName = localStorage.getItem('cribbage.name') || '';

  const selected = new Set();
  let lastLogSeq = 0;
  let overlayKey = '';
  let ws = null;
  let retry = 500;
  let muted = localStorage.getItem('cribbage.mute') === '1';

  const prev = { scores: [0, 0], phase: null, turn: null };
  const keys = { hand: '', opp: -1, crib: -1, starter: '', trick: '', count: null };
  const pegs = { 0: { front: 0, back: 0 }, 1: { front: 0, back: 0 } };
  const pegEls = { 0: {}, 1: {} };

  const nameOf = i => (S && S.players[i]) ? S.players[i].name : '—';

  // ------------------------------------------------------------------ sound

  let actx = null;
  function audio() {
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { actx = new AC(); } catch { return null; }
    }
    if (actx.state === 'suspended') actx.resume().catch(() => {});
    return actx;
  }
  function tone(ctx, freq, dur, gain = .05, delay = 0, type = 'sine') {
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + .008);
    g.gain.exponentialRampToValueAtTime(.0001, t + dur);
    o.connect(g).connect(ctx.destination);
    o.start(t); o.stop(t + dur + .03);
  }
  function noiseBurst(ctx, dur, gain, freq, delay = 0) {
    const t = ctx.currentTime + delay;
    const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = ctx.createBufferSource(); src.buffer = buf;
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = 1.1;
    const g = ctx.createGain(); g.gain.value = gain;
    src.connect(f).connect(g).connect(ctx.destination);
    src.start(t);
  }
  function sfx(kind) {
    if (muted) return;
    const ctx = audio(); if (!ctx) return;
    switch (kind) {
      case 'card': noiseBurst(ctx, .05, .05, 1500); break;
      case 'point': tone(ctx, 880, .07, .045); tone(ctx, 1320, .09, .04, .06); break;
      case 'turn': tone(ctx, 520, .09, .03, 0, 'triangle'); break;
      case 'deal':
        noiseBurst(ctx, .04, .03, 2200, 0);
        noiseBurst(ctx, .04, .03, 2200, .07);
        noiseBurst(ctx, .04, .03, 2200, .14);
        break;
      case 'win': [523, 659, 784, 1047, 1319].forEach((f, i) => tone(ctx, f, .16, .05, i * .09)); break;
      case 'error': tone(ctx, 200, .16, .045, 0, 'sawtooth'); break;
    }
  }

  // ------------------------------------------------------------------ board

  const LANE_ROWS = [[64, 100, 136, 172], [216, 252, 288, 324]];
  const X0 = 96, DX = 26.8, START_X = 44;

  function holeXY(lane, i) {
    const y = LANE_ROWS[lane];
    if (i <= 0) return { x: START_X, y: y[0] };
    if (i <= 30) return { x: X0 + (i - 1) * DX, y: y[0] };
    if (i <= 60) return { x: X0 + (60 - i) * DX, y: y[1] };
    if (i <= 90) return { x: X0 + (i - 61) * DX, y: y[2] };
    if (i <= 120) return { x: X0 + (120 - i) * DX, y: y[3] };
    return { x: START_X, y: y[3] };
  }

  function buildBoard() {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = $('board');
    const mk = (tag, attrs = {}) => {
      const n = document.createElementNS(NS, tag);
      for (const k in attrs) n.setAttribute(k, attrs[k]);
      return n;
    };

    const defs = mk('defs');
    defs.innerHTML =
      '<linearGradient id="wood" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0" stop-color="#5c3c1e"/><stop offset=".55" stop-color="#3e2611"/><stop offset="1" stop-color="#2a1809"/>' +
      '</linearGradient>';
    svg.appendChild(defs);

    svg.appendChild(mk('rect', { x: 6, y: 6, width: 928, height: 344, rx: 26, fill: 'url(#wood)', stroke: '#7a5426', 'stroke-width': 2 }));
    svg.appendChild(mk('rect', { x: 15, y: 15, width: 910, height: 326, rx: 19, fill: 'none', stroke: 'rgba(255,255,255,.07)', 'stroke-width': 1.5 }));

    for (let lane = 0; lane < 2; lane++) {
      for (let i = 0; i <= 121; i++) {
        const { x, y } = holeXY(lane, i);
        const milestone = i === 0 || i === 121 || i === 30 || i === 60 || i === 90 || i === 120;
        svg.appendChild(mk('circle', { cx: x, cy: y, r: milestone ? 3.5 : 3.1, class: 'hole l' + lane + (milestone ? ' milestone' : '') }));
      }
      // street numbers
      const num = (txt, i, anchor, dx = 0, dy = -10) => {
        const { x, y } = holeXY(lane, i);
        const t = mk('text', { x: x + dx, y: y + dy, 'text-anchor': anchor, class: 'num' });
        t.textContent = txt;
        svg.appendChild(t);
      };
      num('30', 30, 'end', 14, 4);
      num('60', 60, 'start', -14, 4);
      num('90', 90, 'end', 14, 4);
      num('120', 120, 'start', -14, 4);
      num('121', 121, 'middle', 0, -13);
    }

    // pegs: back first so the front peg sits on top
    for (let s = 0; s < 2; s++) {
      for (const which of ['back', 'front']) {
        const g = mk('g', { class: 'peg' });
        g.appendChild(mk('circle', { r: 7.6, cx: 1.4, cy: 1.9, class: 'shadow' }));
        g.appendChild(mk('circle', { r: 6.7, fill: s === 0 ? '#e8a63c' : '#d8453c' }));
        g.appendChild(mk('circle', { r: 2.3, cx: -2, cy: -2, fill: 'rgba(255,255,255,.5)', stroke: 'none' }));
        g.dataset.s = s; g.dataset.w = which;
        svg.appendChild(g);
        pegEls[s][which] = g;
      }
    }
    // start position
    for (const s of [0, 1]) for (const w of ['back', 'front']) setPeg(s, w, 0, true);
  }

  function setPeg(s, which, idx, instant) {
    const { x, y } = holeXY(s, idx <= 0 ? 0 : idx >= 121 ? 121 : idx);
    const g = pegEls[s][which];
    if (instant) g.style.transition = 'none';
    g.style.transform = `translate(${x}px, ${y}px)`;
    if (instant) requestAnimationFrame(() => { g.style.transition = ''; });
  }

  function syncPegs(scores, instant) {
    let jump = instant;
    for (const s of [0, 1]) {
      const p = pegs[s];
      if (scores[s] < p.front) { p.front = scores[s]; p.back = scores[s]; jump = true; }
      if (scores[s] > p.front) { p.back = p.front; p.front = scores[s]; }
    }
    for (const s of [0, 1]) {
      setPeg(s, 'front', pegs[s].front, jump);
      setPeg(s, 'back', pegs[s].back, jump);
    }
  }

  // ------------------------------------------------------------------ toasts

  function toast(text, cls = '', ms = 2600) {
    const box = $('toasts');
    const t = document.createElement('div');
    t.className = 'toast ' + cls;
    t.textContent = text;
    box.appendChild(t);
    while (box.children.length > 4) box.firstElementChild.remove();
    setTimeout(() => {
      t.classList.add('fade');
      setTimeout(() => t.remove(), 500);
    }, ms);
  }

  function logToast(l) {
    const who = (l.seat === null || l.seat === undefined) ? null
      : (l.seat === mySeat ? 'You' : nameOf(l.seat));
    const pts = l.pts ? `  +${l.pts}` : '';
    toast((who ? who + ' — ' : '') + l.text + pts, l.pts ? 'good' : '');
  }

  // ------------------------------------------------------------------ socket

  function send(msg) {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  }

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss://' : 'ws://';
    ws = new WebSocket(proto + location.host);
    ws.onopen = () => {
      retry = 500;
      if (myName) send({ t: 'login', name: myName });
    };
    ws.onmessage = e => {
      let m; try { m = JSON.parse(e.data); } catch { return; }
      handle(m);
    };
    ws.onclose = () => {
      if (loggedIn || S) toast('Connection lost — reconnecting…', 'err');
      setTimeout(connect, retry);
      retry = Math.min(retry * 2, 5000);
    };
    ws.onerror = () => {};
  }

  function handle(m) {
    if (m.t === 'welcome') {
      loggedIn = true;
      mySeat = m.seat;
      if (m.name) { myName = m.name; localStorage.setItem('cribbage.name', myName); }
      $('loginScreen').hidden = true;
      return;
    }
    if (m.t === 'state') { applyState(m); return; }
    if (m.t === 'error') {
      sfx('error');
      if (!loggedIn) {
        $('loginScreen').hidden = false;
        $('loginErr').textContent = m.message;
      } else {
        toast(m.message, 'err');
      }
    }
  }

  function applyState(m) {
    const first = S === null;
    S = m;
    mySeat = m.you;
    window.__S = m;   // handy for poking at the state in the console

    // toasts from new log entries
    if (first) lastLogSeq = m.logSeq;
    for (const l of m.log) {
      if (l.id > lastLogSeq) { logToast(l); lastLogSeq = l.id; }
    }

    // sounds
    if (!first) {
      if (m.scores[0] > prev.scores[0] || m.scores[1] > prev.scores[1]) sfx('point');
      if (m.phase === 'discard' && prev.phase !== 'discard') sfx('deal');
      if (m.phase === 'pegging' && prev.phase === 'pegging' && m.seq.length === prev.seqLen + 1) sfx('card');
      if (m.phase === 'pegging' && m.turn === mySeat && prev.turn !== mySeat) sfx('turn');
      if (m.phase === 'over' && prev.phase !== 'over') sfx('win');
    }

    if (m.phase === 'discard' && prev.phase !== 'discard') selected.clear();
    prev.seqLen = m.seq ? m.seq.length : 0;

    render();
    prev.phase = m.phase;
    prev.turn = m.turn;
    prev.scores = m.scores.slice();
  }

  // ------------------------------------------------------------------ render

  function render() {
    if (!S) return;
    const s = S;

    // header
    for (const i of [0, 1]) {
      const box = $('pl' + i);
      const p = s.players[i];
      box.classList.toggle('you', i === mySeat);
      box.classList.toggle('away', !!(p && p.connected === false));
      box.querySelector('.nm').textContent = p ? p.name : (i === 0 ? 'seat 1' : 'seat 2');
      box.querySelector('.dealTag').hidden = !(p && s.dealer === i);
      const sc = box.querySelector('.sc');
      sc.textContent = s.scores[i];
      if (s.scores[i] > prev.scores[i]) {
        sc.classList.remove('bump'); void sc.offsetWidth; sc.classList.add('bump');
      }
    }

    syncPegs(s.scores, prev.phase === null);

    // crib label
    $('cribOwner').textContent = s.dealer !== null && s.dealer !== undefined ? ' · ' + nameOf(s.dealer) : '';

    // opponent hand (backs)
    if (s.oppCount !== keys.opp) {
      keys.opp = s.oppCount;
      const box = $('oppHand');
      box.innerHTML = '';
      for (let i = 0; i < s.oppCount; i++) box.appendChild(backNode());
    }

    // crib (backs until the show reveals it in the modal)
    const cribN = s.cribCount;
    if (cribN !== keys.crib) {
      keys.crib = cribN;
      const box = $('cribCards');
      box.innerHTML = '';
      for (let i = 0; i < cribN; i++) box.appendChild(backNode());
    }

    // starter
    const starterKey = s.starter || '';
    if (starterKey !== keys.starter) {
      keys.starter = starterKey;
      const box = $('starterCard');
      box.innerHTML = '';
      if (s.starter) box.appendChild(cardNode(s.starter));
      else box.appendChild(backNode());
    }

    // the play: current series
    const trickKey = s.seq ? s.seq.map(e => e.card + e.by).join() : '';
    if (trickKey !== keys.trick) {
      keys.trick = trickKey;
      const box = $('trick');
      box.innerHTML = '';
      for (const e of s.seq || []) {
        const c = cardNode(e.card);
        c.classList.add('by' + e.by);
        box.appendChild(c);
      }
    }

    // count chip
    const chip = $('countChip');
    chip.hidden = s.phase !== 'pegging';
    if (s.phase === 'pegging') {
      if (keys.count !== s.count) {
        keys.count = s.count;
        $('countNum').textContent = s.count;
        chip.classList.remove('bump'); void chip.offsetWidth; chip.classList.add('bump');
      }
    } else {
      keys.count = null;
    }

    renderHand();
    renderHint();
    renderButtons();
    renderOverlay();
  }

  function renderHand() {
    const s = S;
    const me = mySeat;
    const hand = s.hand || [];
    const mode = s.phase === 'discard' && !s.discarded[me] ? 'discard'
      : s.phase === 'pegging' && s.turn === me ? 'play' : 'idle';
    const selKey = mode === 'discard' ? [...selected].sort().join() : '';
    const key = hand.join() + '|' + mode + '|' + selKey + '|' + (s.canPlay || []).join();
    if (key === keys.hand) return;
    keys.hand = key;

    const box = $('myHand');
    box.innerHTML = '';
    try {
      for (const id of hand) {
        const c = cardNode(id);
        if (mode === 'discard') {
          c.classList.add('selectable');
          if (selected.has(id)) c.classList.add('sel');
        } else if (mode === 'play') {
          if ((s.canPlay || []).includes(id)) c.classList.add('playable');
          else c.classList.add('dim');
        }
        box.appendChild(c);
      }
    } catch (err) {
      window.__rerr = String(err && err.stack || err);
    }
  }

  function renderHint() {
    const s = S;
    const hint = $('turnHint');
    let h = '';
    if (mySeat < 0) {
      h = '';
    } else if (s.phase === 'discard') {
      if (s.discarded[mySeat]) h = `Waiting for <b>${nameOf(mySeat ^ 1)}</b> to pick two…`;
      else h = `Choose <b>two</b> cards for the crib`;
    } else if (s.phase === 'pegging') {
      if (s.turn === mySeat) h = 'Your play — lay a card';
      else h = `<b>${nameOf(s.turn)}</b> is playing…`;
    } else if (s.phase === 'waiting') {
      h = '';
    }
    if (mySeat >= 0 && s.players[mySeat ^ 1] && s.players[mySeat ^ 1].connected === false) {
      h = `<b>${nameOf(mySeat ^ 1)}</b> lost connection — waiting for them…`;
    }
    hint.innerHTML = h;
  }

  function renderButtons() {
    const s = S;
    const discardBtn = $('discardBtn');
    const mine = mySeat >= 0;
    discardBtn.hidden = !(mine && s.phase === 'discard' && !s.discarded[mySeat] && selected.size === 2);
    $('leaveBtn').hidden = !mine;
    $('nextBtn').hidden = true;
    $('rematchBtn').hidden = true;
    $('freeSeatBtn').hidden = !(mine && s.players[mySeat ^ 1] && s.players[mySeat ^ 1].connected === false);
  }

  function renderOverlay() {
    const s = S;
    const ov = $('overlay');

    if (!loggedIn) { ov.hidden = true; overlayKey = ''; return; }

    let key = '', html = '';

    if (mySeat < 0 && s.phase === 'waiting') {
      const free = !s.players[0] || !s.players[1];
      key = 'watch-waiting:' + (free ? 'free' : 'full') + ':' + (s.players[0] ? s.players[0].name : '') + ':' + (s.players[1] ? s.players[1].name : '');
      html = free
        ? `<div class="panel">
            <h2>Watching</h2>
            <p class="sub">There is a free seat at the table.</p>
            <button class="primary" data-action="sit">Take a seat</button>
          </div>`
        : `<div class="panel">
            <h2>Table full</h2>
            <p class="sub">You are watching. You will be seated as soon as a place frees up.</p>
            <button class="ghost" data-action="sit">Take a seat now</button>
          </div>`;
    } else if (mySeat < 0) {
      key = 'watch-game';
      html = `<div class="panel">
        <h2>Watching</h2>
        <p class="sub">${nameOf(0)} vs ${nameOf(1)} — a game is under way. You will sit down when it ends.</p>
        <button class="ghost" data-action="sit">Take a seat</button>
      </div>`;
    } else if (s.phase === 'waiting') {
      key = 'waiting:' + (s.players[mySeat] ? s.players[mySeat].name : '');
      html = `<div class="panel">
        <h2>Seat taken</h2>
        <p class="sub">Waiting for a second player to sit down…</p>
        <div class="shareRow">
          <code>${location.origin}/</code>
          <button class="ghost" data-action="copy">Copy link</button>
        </div>
        <p class="sub small">Send the link to your opponent — they just open it and type a name.</p>
        <button class="ghost small" data-action="leave">Leave the table</button>
      </div>`;
    } else if (s.phase === 'show' && s.show) {
      key = 'show:' + s.logSeq;
      html = showModalHTML(s);
    } else if (s.phase === 'over') {
      key = 'over:' + s.logSeq;
      html = winModalHTML(s);
    }

    if (key === overlayKey) return;
    overlayKey = key;
    if (!html) { ov.hidden = true; ov.innerHTML = ''; return; }
    ov.innerHTML = html;
    ov.hidden = false;
  }

  function showEntryHTML(e, s) {
    const me = mySeat;
    const label = e.type === 'crib'
      ? `The crib <small style="opacity:.6">— ${nameOf(e.seat)}'s</small>`
      : (e.seat === me ? 'Your hand' : `${nameOf(e.seat)}'s hand`);
    const cards = [...e.cards, s.starter].map(cardHTML).join('');
    let body;
    if (!e.items.length) {
      body = '<p class="none">Nothing — no combinations score.</p>';
    } else {
      const rows = e.items.map(it =>
        `<li><span>${it.label}</span><span class="pt">${it.points}</span></li>` +
        (it.detail ? `<li class="det">${fmtDetail(it.detail.join('  ·  '))}</li>` : '')
      ).join('');
      body = `<ul>${rows}</ul>`;
    }
    const cls = 'showEntry' + (e.seat === me && e.type === 'hand' ? ' mine' : '') + (e.skipped ? ' skipped' : '');
    const pts = e.skipped ? '<span class="pts">not counted</span>' : `<span class="pts">${e.total}</span>`;
    return `<section class="${cls}">
      <div class="seHead"><span class="who">${label}</span>${pts}</div>
      <div class="cards">${cards}</div>
      ${body}
    </section>`;
  }

  function showModalHTML(s) {
    const entries = s.show.map(e => showEntryHTML(e, s)).join('');
    return `<div class="panel wide">
      <div class="showHead">
        <h2>The show</h2>
        <span class="sub" style="margin:0">non-dealer counts first</span>
      </div>
      ${entries}
      <div class="showBtns"><button class="primary" data-action="advance">Next hand</button></div>
    </div>`;
  }

  function winModalHTML(s) {
    const me = mySeat;
    const w = s.winner;
    const won = w === me;
    const title = won ? 'You win!' : `${nameOf(w)} wins`;
    const loserScore = s.scores[w ^ 1];
    const skunk = loserScore < 91 ? `<div class="winSub">A skunk — ${nameOf(w ^ 1)} did not reach 91.</div>` : '';
    const entries = s.show ? s.show.map(e => showEntryHTML(e, s)).join('') : '';
    return `<div class="panel wide">
      <div class="winTitle">${title}</div>
      <div class="winScore"><span class="${w === 0 ? 'w' : ''}">${s.scores[0]}</span> — <span class="${w === 1 ? 'w' : ''}">${s.scores[1]}</span></div>
      ${skunk}
      ${entries}
      <div class="showBtns"><button class="primary" data-action="advance">Rematch</button></div>
    </div>`;
  }

  // ------------------------------------------------------------------ actions

  function onCardClick(id) {
    const s = S;
    if (!s || mySeat < 0) return;
    if (s.phase === 'discard' && !s.discarded[mySeat]) {
      if (selected.has(id)) selected.delete(id);
      else if (selected.size < 2) selected.add(id);
      renderHand();
      renderButtons();
      return;
    }
    if (s.phase === 'pegging' && s.turn === mySeat && (s.canPlay || []).includes(id)) {
      send({ t: 'play', card: id });
    }
  }

  function handleAction(action) {
    switch (action) {
      case 'advance': send({ t: 'advance' }); break;
      case 'leave': send({ t: 'leave' }); break;
      case 'freeSeat': send({ t: 'freeSeat' }); break;
      case 'sit': send({ t: 'login', name: myName }); break;
      case 'copy':
        navigator.clipboard?.writeText(location.origin + '/')
          .then(() => toast('Link copied'))
          .catch(() => toast('Copy failed — copy it from the address bar', 'err'));
        break;
      case 'closeHelp': $('helpOverlay').hidden = true; break;
    }
  }

  document.addEventListener('click', ev => {
    audio();   // unlock sound on first gesture
    const actEl = ev.target.closest('[data-action]');
    if (actEl) { handleAction(actEl.dataset.action); return; }
    const cardEl = ev.target.closest('#myHand .card');
    if (cardEl) { onCardClick(cardEl.dataset.card); return; }
  });

  document.addEventListener('keydown', ev => {
    if (ev.key === 'Enter' && !$('loginScreen').hidden) { submitLogin(); }
    if (ev.key === 'Escape') $('helpOverlay').hidden = true;
  });

  $('discardBtn').addEventListener('click', () => {
    if (selected.size !== 2) return;
    send({ t: 'discard', cards: [...selected] });
    selected.clear();
    renderHand();
    renderButtons();
  });

  function submitLogin() {
    const raw = $('nameInput').value.trim();
    if (!raw) { $('loginErr').textContent = 'Enter a name first.'; return; }
    myName = raw;
    $('loginErr').textContent = '';
    send({ t: 'login', name: raw });
  }
  $('sitBtn').addEventListener('click', submitLogin);

  $('muteBtn').addEventListener('click', () => {
    muted = !muted;
    localStorage.setItem('cribbage.mute', muted ? '1' : '0');
    $('muteBtn').textContent = muted ? '🔇' : '🔊';
  });
  $('helpBtn').addEventListener('click', () => { $('helpOverlay').hidden = false; });

  // ------------------------------------------------------------------ boot

  $('muteBtn').textContent = muted ? '🔇' : '🔊';
  $('nameInput').value = myName;
  buildBoard();
  connect();
})();
