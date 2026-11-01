// Reads the game server's console log (written by -condebug) in chunks for the live log panel.
import { open } from 'node:fs/promises';

const FIRST_LOAD_BYTES = 64 * 1024;
const MAX_CHUNK_BYTES = 256 * 1024;

export interface LogChunk {
  /** New log text, secrets removed. Always ends on a line boundary. */
  text: string;
  /** Pass this back as `since` on the next call. */
  next: number;
  /** True when the log was restarted or this is a first load, so the client should replace what it shows. */
  reset: boolean;
}

/** Removes credentials the server prints, such as its launch command and password changes. */
export function redact(text: string, secrets: string[]): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length >= 4) out = out.split(secret).join('[redacted]');
  }
  return out.replace(/(\b(?:rcon_password|sv_password|sv_setsteamaccount)\b["\s=]+)("[^"\r\n]*"|\S+)/gi, '$1[redacted]');
}

/**
 * Returns the log text after byte offset `since` (or the tail of the file when `since` is undefined or past the end).
 * Only whole lines are returned, so a line being written is picked up whole by the next call.
 */
export async function readLogChunk(filePath: string, since: number | undefined, secrets: string[]): Promise<LogChunk> {
  let file;
  try {
    file = await open(filePath, 'r');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { text: '', next: 0, reset: since !== undefined && since !== 0 };
    throw err;
  }
  try {
    const { size } = await file.stat();
    const reset = since === undefined || since > size;
    let start = reset ? Math.max(0, size - FIRST_LOAD_BYTES) : since;
    const length = Math.min(size - start, MAX_CHUNK_BYTES);
    if (length <= 0) return { text: '', next: start, reset };

    const buf = Buffer.alloc(length);
    const { bytesRead } = await file.read(buf, 0, length, start);
    let data = buf.subarray(0, bytesRead);

    if (reset && start > 0) {
      // Started mid-file: skip the partial first line.
      const nl = data.indexOf(0x0a);
      if (nl === -1) return { text: '', next: start + bytesRead, reset };
      start += nl + 1;
      data = data.subarray(nl + 1);
    }
    const lastNl = data.lastIndexOf(0x0a);
    if (lastNl === -1) return { text: '', next: start, reset };
    const whole = data.subarray(0, lastNl + 1);
    return { text: redact(whole.toString('utf8'), secrets), next: start + whole.length, reset };
  } finally {
    await file.close();
  }
}
