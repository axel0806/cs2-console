import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { encodePacket, PacketReader, parseStatus, rconExec } from '../src/rcon';

// Fake CS2 RCON endpoint: password "pw", splits command output over two packets.
function fakeServer(): Promise<{ port: number; close: () => void }> {
  return new Promise((resolve) => {
    const server = net.createServer((sock) => {
      const reader = new PacketReader();
      sock.on('data', (chunk) => {
        for (const p of reader.push(chunk)) {
          if (p.type === 3) {
            sock.write(encodePacket(p.id, 0, '')); // empty leading response, as real servers send
            sock.write(encodePacket(p.id === 1 && p.body === 'pw' ? 1 : -1, 2, ''));
          } else if (p.type === 2 && p.body === 'status') {
            sock.write(encodePacket(p.id, 0, 'hostname: Test\nmap     : de_dust2\n'));
            sock.write(encodePacket(p.id, 0, 'players : 3 humans, 0 bots (12/0 max)\n'));
          } else if (p.type === 0 && p.body === '') {
            sock.write(encodePacket(p.id, 0, '')); // end-of-response marker
          } else if (p.type === 2) {
            sock.write(encodePacket(p.id, 0, `ran: ${p.body}`));
            sock.write(encodePacket(p.id, 0, ''));
          }
        }
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as net.AddressInfo;
      resolve({ port: addr.port, close: () => server.close() });
    });
  });
}

test('encodes and decodes packets, including split chunks', () => {
  const bytes = Buffer.concat([encodePacket(7, 2, 'hello'), encodePacket(8, 0, '')]);
  const reader = new PacketReader();
  const out = [...reader.push(bytes.subarray(0, 5)), ...reader.push(bytes.subarray(5))];
  assert.deepEqual(out, [
    { id: 7, type: 2, body: 'hello' },
    { id: 8, type: 0, body: '' },
  ]);
});

test('rconExec authenticates and returns multi-packet output', async () => {
  const srv = await fakeServer();
  try {
    const out = await rconExec('status', { host: '127.0.0.1', port: srv.port, password: 'pw', timeoutMs: 2000 });
    assert.match(out, /map\s+: de_dust2/);
    assert.match(out, /players : 3 humans/);
  } finally {
    srv.close();
  }
});

test('rconExec rejects a wrong password', async () => {
  const srv = await fakeServer();
  try {
    await assert.rejects(
      rconExec('status', { host: '127.0.0.1', port: srv.port, password: 'wrong', timeoutMs: 2000 }),
      /authentication failed/,
    );
  } finally {
    srv.close();
  }
});

// The server hangs up when it receives `quit`, as CS2 does while exiting. The restart route relies on this error text.
test('rconExec rejects with "connection closed" when the server exits mid-command', async () => {
  const server = net.createServer((sock) => {
    const reader = new PacketReader();
    sock.on('data', (chunk) => {
      for (const p of reader.push(chunk)) {
        if (p.type === 3) sock.write(encodePacket(p.id, 2, ''));
        else if (p.type === 2 && p.body === 'quit') sock.destroy();
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as net.AddressInfo).port;
  try {
    await assert.rejects(
      rconExec('quit', { host: '127.0.0.1', port, password: 'pw', timeoutMs: 2000 }),
      /RCON connection closed/,
    );
  } finally {
    server.close();
  }
});

test('parseStatus extracts hostname, map and players', () => {
  const parsed = parseStatus('hostname: My Server\nmap     : de_mirage\nplayers : 2 humans (12 max)\n');
  assert.deepEqual(parsed, { hostname: 'My Server', map: 'de_mirage', players: '2 humans (12 max)' });
});
