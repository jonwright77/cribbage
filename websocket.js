'use strict';
// Just enough of RFC 6455 for small text messages, so the game needs no npm install.
const crypto = require('crypto');
const { EventEmitter } = require('events');

const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_MESSAGE = 4096;
const OP = { CONT: 0, TEXT: 1, CLOSE: 8, PING: 9, PONG: 10 };

class Connection extends EventEmitter {
  constructor(socket) {
    super();
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.parts = [];
    this.closed = false;
    this.alive = true;
    socket.setNoDelay(true);
    socket.setTimeout(0);
    socket.on('data', d => this.receive(d));
    socket.on('error', () => this.finish());
    socket.on('close', () => this.finish());
    socket.on('end', () => this.finish());
  }

  receive(data) {
    this.alive = true;
    this.buffer = Buffer.concat([this.buffer, data]);
    while (!this.closed && this.readFrame());
  }

  readFrame() {
    const b = this.buffer;
    if (b.length < 2) return false;
    const fin = b[0] & 0x80, op = b[0] & 0x0f;
    let len = b[1] & 0x7f, pos = 2;
    if (!(b[1] & 0x80) || len === 127) { this.finish(); return false; } // unmasked or huge
    if (len === 126) {
      if (b.length < 4) return false;
      len = b.readUInt16BE(2);
      pos = 4;
    }
    if (len > MAX_MESSAGE) { this.finish(); return false; }
    if (b.length < pos + 4 + len) return false;
    const mask = b.subarray(pos, pos + 4);
    const payload = Buffer.from(b.subarray(pos + 4, pos + 4 + len));
    for (let i = 0; i < len; i++) payload[i] ^= mask[i & 3];
    this.buffer = b.subarray(pos + 4 + len);

    if (op === OP.CLOSE) { this.write(OP.CLOSE, payload.subarray(0, 2)); this.finish(); }
    else if (op === OP.PING) this.write(OP.PONG, payload);
    else if (op === OP.TEXT || op === OP.CONT) {
      this.parts.push(payload);
      if (this.parts.reduce((n, p) => n + p.length, 0) > MAX_MESSAGE) { this.finish(); return false; }
      if (fin) {
        const text = Buffer.concat(this.parts).toString('utf8');
        this.parts = [];
        this.emit('message', text);
      }
    }
    return true;
  }

  write(op, payload) {
    if (this.closed || !this.socket.writable) return;
    const n = payload.length;
    let head;
    if (n < 126) head = Buffer.from([0x80 | op, n]);
    else if (n < 65536) { head = Buffer.alloc(4); head[0] = 0x80 | op; head[1] = 126; head.writeUInt16BE(n, 2); }
    else throw new Error('message too large');
    this.socket.write(Buffer.concat([head, payload]));
  }

  send(text) { this.write(OP.TEXT, Buffer.from(text)); }
  ping() { this.write(OP.PING, Buffer.alloc(0)); }
  get backlog() { return this.socket.writableLength; }

  finish() {
    if (this.closed) return;
    this.closed = true;
    this.socket.end();
    this.socket.destroySoon();
    this.emit('close');
  }
}

function accept(req, socket) {
  const key = req.headers['sec-websocket-key'];
  if (!key || String(req.headers.upgrade).toLowerCase() !== 'websocket') {
    socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
    return null;
  }
  const hash = crypto.createHash('sha1').update(key + GUID).digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n' +
    `Connection: Upgrade\r\nSec-WebSocket-Accept: ${hash}\r\n\r\n`);
  return new Connection(socket);
}

module.exports = { accept };
