// Minimal Source RCON client (the protocol CS2 uses on the game port).
// Each command opens a fresh connection, authenticates, runs it, and closes.
import net from 'node:net';

const TYPE_RESPONSE = 0;
const TYPE_EXEC = 2;
const TYPE_AUTH = 3;
const TYPE_AUTH_RESPONSE = 2;
const MAX_PACKET = 65_536;

const AUTH_ID = 1;
const CMD_ID = 2;
const END_ID = 3; // Sent after the command; its reply marks the end of a multi-packet response.

export interface Packet {
  id: number;
  type: number;
  body: string;
}

export function encodePacket(id: number, type: number, body: string): Buffer {
  const payload = Buffer.from(body, 'utf8');
  const size = payload.length + 10; // id (4) + type (4) + body + two null bytes
  const buf = Buffer.alloc(size + 4);
  buf.writeInt32LE(size, 0);
  buf.writeInt32LE(id, 4);
  buf.writeInt32LE(type, 8);
  payload.copy(buf, 12);
  return buf;
}

/** Accumulates socket data and yields complete packets. */
export class PacketReader {
  private buf: Buffer = Buffer.alloc(0);

  push(chunk: Buffer): Packet[] {
    this.buf = Buffer.concat([this.buf, chunk]);
    const out: Packet[] = [];
    while (this.buf.length >= 4) {
      const size = this.buf.readInt32LE(0);
      if (size < 10 || size > MAX_PACKET) throw new Error('Invalid RCON packet size');
      if (this.buf.length < size + 4) break;
      out.push({
        id: this.buf.readInt32LE(4),
        type: this.buf.readInt32LE(8),
        body: this.buf.toString('utf8', 12, size + 2),
      });
      this.buf = this.buf.subarray(size + 4);
    }
    return out;
  }
}

export interface RconOptions {
  host: string;
  port: number;
  password: string;
  timeoutMs?: number;
}

export function rconExec(command: string, opts: RconOptions): Promise<string> {
  const timeoutMs = opts.timeoutMs ?? 5000;

  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: opts.host, port: opts.port });
    const reader = new PacketReader();
    let output = '';
    let authed = false;
    let done = false;

    const finish = (err: Error | null, value = '') => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      if (err) reject(err);
      else resolve(value.trim());
    };

    const timer = setTimeout(() => finish(new Error('RCON request timed out')), timeoutMs);

    socket.on('connect', () => socket.write(encodePacket(AUTH_ID, TYPE_AUTH, opts.password)));

    socket.on('data', (chunk) => {
      try {
        for (const packet of reader.push(chunk)) {
          if (!authed) {
            if (packet.type !== TYPE_AUTH_RESPONSE) continue;
            if (packet.id === -1) return finish(new Error('RCON authentication failed'));
            authed = true;
            socket.write(encodePacket(CMD_ID, TYPE_EXEC, command));
            socket.write(encodePacket(END_ID, TYPE_RESPONSE, ''));
            continue;
          }
          if (packet.id === END_ID) return finish(null, output);
          if (packet.id === CMD_ID) output += packet.body;
        }
      } catch (err) {
        finish(err as Error);
      }
    });

    socket.on('error', (err) => finish(err));
    socket.on('close', () => finish(new Error('RCON connection closed')));
  });
}

/** Pulls map and player info out of the `status` command output. */
export function parseStatus(text: string): { map?: string; players?: string; hostname?: string } {
  const pick = (re: RegExp) => re.exec(text)?.[1]?.trim();
  return {
    hostname: pick(/^hostname:\s*(.*)$/m),
    map: pick(/^map\s*:\s*(\S+)/m),
    players: pick(/^players\s*:\s*(.*)$/m),
  };
}
