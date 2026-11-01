// Append-only audit trail: one JSON object per line.
import { appendFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

export interface AuditEntry {
  action: string;
  steamid?: string;
  ip?: string;
  detail?: string;
}

export async function audit(logPath: string, entry: AuditEntry): Promise<void> {
  const line = JSON.stringify({ ts: new Date().toISOString(), ...entry }) + '\n';
  try {
    await mkdir(path.dirname(logPath), { recursive: true });
    await appendFile(logPath, line, { mode: 0o600 });
  } catch (err) {
    // Auditing should never take the console down, but the failure must be visible.
    console.error('audit write failed:', (err as Error).message);
  }
}
