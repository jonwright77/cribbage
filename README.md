# Cribbage — a game for two

Two-player cribbage in the browser. One server holds the table: both players
open the same page in a browser, type a name, and the game starts as soon as
the second player sits down. The board, the cards and the scoring are all
drawn live; the rules are enforced by a tested engine.

Rules follow the standard two-player game (after Jaques of London's guide):
deal six, two to the crib, cut for the starter (two for his heels), the play
to 31, then the show — fifteens, pairs, runs, flushes and one for his nob.
First to 121 wins; the game stops the moment a player gets there.

## Run it

You need [Node.js](https://nodejs.org) 18 or newer. There is nothing to install.

    node server.js

It prints the addresses to open: `http://localhost:8080` on the same computer,
and a network address for the other player. Each player enters a name; the
game begins when two are seated. Anyone else watches until a seat frees up.

Set another port with `PORT` (`PORT=9000 node server.js`).

## Test

    node --test

Covers the scoring rules (including the 29 hand and the Jaques worked example
of 16), the play (pairs, runs, fifteens, go, thirty-one, last card, 121 ends
the game), 300 randomly played complete games, and the WebSocket seat flow.

## Layout

- `game.js` — the rules engine: deck, deal, discard, the play, the show,
  scoring. Pure and unit-tested; knows nothing about sockets.
- `server.js` — HTTP + WebSocket. Seats two players, keeps a seat for a
  dropped player for five minutes, lets a spectator take the next free chair.
- `websocket.js` — a small RFC 6455 implementation, so there are no dependencies.
- `public/` — `index.html`, `style.css`, `client.js`: the board (an SVG
  serpentine track with pegs), the cards, the show breakdown, sounds.
- `test/bot.js` — a dev helper: an automated opponent for poking the UI.

## Notes

- No accounts and no database — one table, two seats, in memory.
- A player who drops out keeps their seat (and their cards) for five minutes;
  rejoining with the same name resumes the game where it left off.
- If the opponent is gone for good, the other player can press **Free seat**
  (or wait for the five-minute sweep) and a new opponent can sit down.
