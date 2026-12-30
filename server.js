'use strict';

// CRIBBAGE — a two-player networked cribbage table.
// Zero dependencies: a plain HTTP server plus a small WebSocket implementation.

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { accept } = require('./websocket');
const { Game } = require('./game');

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/client.js': ['client.js', 'text/javascript; charset=utf-8'],
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};

const RECONNECT_WINDOW_MS = 5 * 60 * 1000;   // a dropped seat is held this long
const SWEEP_EVERY_MS = 30 * 1000;

function createServer() {
  const game = new Game();
  const clients = new Set();   // in join order

  const server = http.createServer((req, res) => {
    const urlPath = req.url.split('?')[0];
    if (urlPath === '/favicon.ico') { res.writeHead(204); return res.end(); }
    const file = FILES[urlPath];
    if (!file) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
    fs.readFile(path.join(__dirname, 'public', file[0]), (err, data) => {
      if (err) { res.writeHead(500); return res.end('Error'); }
      res.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  });

  server.on('upgrade', (req, socket) => {
    socket.on('error', () => {});
    const conn = accept(req, socket);
    if (!conn) return;
    const client = { conn, name: null, seat: -1 };
    clients.add(client);
    conn.on('message', text => onMessage(client, text));
    conn.on('close', () => {
      clients.delete(client);
      if (client.seat >= 0) {
        game.disconnect(client.seat);
        broadcast();
      }
    });
  });

  const send = (client, msg) => client.conn.send(JSON.stringify(msg));

  function broadcast() {
    for (const c of clients) {
      if (!c.name) continue;
      send(c, { t: 'state', ...game.view(c.seat) });
    }
  }

  // Seats free up: give the longest-waiting spectator a place at the table.
  // (A player who pressed Leave stays a spectator — `left` keeps them out.)
  function promoteSpectators() {
    for (const c of [...clients]) {
      if (c.name && !c.left && c.seat < 0 && game.phase === 'waiting' && (!game.players[0] || !game.players[1])) {
        const seat = game.seat(c.name);
        if (seat >= 0) {
          c.seat = seat;
          send(c, { t: 'welcome', seat });
        }
      }
    }
  }

  function onMessage(client, text) {
    let msg;
    try { msg = JSON.parse(text); } catch { return; }
    if (!msg || typeof msg !== 'object') return;

    if (msg.t === 'login') {
      if (!client.name) login(client, msg.name);
      else if (client.seat < 0) {
        // Someone who left (or watched) asks for a seat again.
        client.left = false;
        const seat = game.seat(client.name);
        if (seat >= 0) { client.seat = seat; send(client, { t: 'welcome', seat, name: client.name }); }
        promoteSpectators();
        broadcast();
      }
      return;
    }
    if (!client.name) return;

    try {
      if (msg.t === 'discard' && client.seat >= 0) {
        game.discard(client.seat, msg.cards);
      } else if (msg.t === 'play' && client.seat >= 0) {
        game.play(client.seat, msg.card);
      } else if (msg.t === 'advance' && client.seat >= 0) {
        game.advance();
      } else if (msg.t === 'leave' && client.seat >= 0) {
        const seat = client.seat;
        game.leave(seat);
        client.seat = -1;
        client.left = true;
      } else if (msg.t === 'freeSeat' && client.seat >= 0) {
        // The other player is gone for good: free their seat so a new player can sit.
        const other = client.seat ^ 1;
        if (game.players[other] && !game.players[other].connected) game.leave(other);
      } else {
        return;
      }
      promoteSpectators();
      broadcast();
    } catch (err) {
      send(client, { t: 'error', message: err.message });
    }
  }

  function login(client, raw) {
    const name = String(raw ?? '').replace(/[^\p{L}\p{N} ._'-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 12);
    if (!name) return send(client, { t: 'error', message: 'Enter a name first.' });
    if ([...clients].some(c => c !== client && c.name && c.name.toLowerCase() === name.toLowerCase())) {
      return send(client, { t: 'error', message: `${name} is already at the table — pick another name.` });
    }
    client.name = name;
    client.seat = game.seat(name);
    send(client, { t: 'welcome', seat: client.seat, name });
    promoteSpectators();
    broadcast();
  }

  // Heartbeat: drop players whose machine vanished without closing the socket.
  const heartbeat = setInterval(() => {
    for (const { conn } of [...clients]) {
      if (!conn.alive) conn.finish();
      else { conn.alive = false; conn.ping(); }
    }
  }, 4000);

  // Free seats whose owner never came back.
  const sweep = setInterval(() => {
    if (game.expireDisconnected(Date.now(), RECONNECT_WINDOW_MS)) {
      promoteSpectators();
      broadcast();
    }
  }, SWEEP_EVERY_MS);

  server.on('close', () => { clearInterval(heartbeat); clearInterval(sweep); });
  return server;
}

if (require.main === module) {
  const port = Number(process.env.PORT) || 8080;
  const server = createServer();
  server.on('error', err => {
    console.error(err.code === 'EADDRINUSE' ? `Port ${port} is already in use.` : err.message);
    process.exit(1);
  });
  server.listen(port, () => {
    const lan = Object.values(os.networkInterfaces()).flat()
      .filter(i => i.family === 'IPv4' && !i.internal).map(i => `http://${i.address}:${port}`);
    console.log('\n  CRIBBAGE — a table for two\n');
    console.log(`  On this computer:   http://localhost:${port}`);
    for (const url of lan) console.log(`  On your network:    ${url}`);
    console.log('\n  Press Ctrl+C to stop.\n');
  });
}

module.exports = { createServer };
