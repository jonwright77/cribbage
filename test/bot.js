'use strict';
// Dev helper: an automated opponent for poking the UI by hand.
// usage: node bot.js <ws-url> <name> [thinkMs] [mode]

const url = process.argv[2] || 'ws://127.0.0.1:8095';
const name = process.argv[3] || 'Bot';
const think = Number(process.argv[4] || 700);
const mode = process.argv[5] || 'play';   // play | idle

const ws = new WebSocket(url);
let state = null;
let timer = null;

ws.onopen = () => ws.send(JSON.stringify({ t: 'login', name }));
ws.onmessage = e => {
  const m = JSON.parse(e.data);
  if (m.t === 'welcome') console.log('seat', m.seat);
  if (m.t === 'state') { state = m; console.log('state', m.phase, 'turn', m.turn, 'you', m.you, 'canPlay', (m.canPlay||[]).join(',')); step(); }
  if (m.t === 'error') console.log('ERR:', m.message);
};

function step() {
  if (!state) return;
  clearTimeout(timer);
  timer = setTimeout(act, think);
}

function act() {
  const s = state;
  if (s.phase === 'discard' && !s.discarded[s.you]) {
    ws.send(JSON.stringify({ t: 'discard', cards: s.hand.slice(0, 2) }));
  } else if (s.phase === 'pegging' && s.turn === s.you && s.canPlay.length) {
    ws.send(JSON.stringify({ t: 'play', card: s.canPlay[0] }));
  } else if (s.phase === 'show') {
    console.log('show — bot score', s.scores[s.you], 'vs', s.scores[s.you ^ 1]);
    ws.send(JSON.stringify({ t: 'advance' }));
  } else if (s.phase === 'over') {
    console.log('GAME OVER — winner seat', s.winner, 'scores', s.scores.join('-'));
    process.exit(0);
  }
}
