import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, appendFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { readLogChunk, redact } from '../src/consolelog';

test('redact hides configured secrets and credential cvars', () => {
  const out = redact('launch +rcon_password hunter22 +sv_setsteamaccount ABCDEF "x hunter22 y"', ['hunter22']);
  assert.ok(!out.includes('hunter22'));
  assert.ok(!out.includes('ABCDEF'));
});

test('readLogChunk returns only whole lines and continues from the offset', async () => {
  const file = path.join(await mkdtemp(path.join(tmpdir(), 'log-')), 'console.log');
  await writeFile(file, 'one\ntwo\npart');
  const first = await readLogChunk(file, undefined, []);
  assert.equal(first.text, 'one\ntwo\n');
  assert.equal(first.reset, true);

  await appendFile(file, 'ial\nthree\n');
  const second = await readLogChunk(file, first.next, []);
  assert.equal(second.text, 'partial\nthree\n');
  assert.equal(second.reset, false);

  const third = await readLogChunk(file, second.next, []);
  assert.equal(third.text, '');
});

test('readLogChunk resets when the file shrank, and tolerates a missing file', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'log-'));
  const file = path.join(dir, 'console.log');
  await writeFile(file, 'a\nb\n');
  const chunk = await readLogChunk(file, 999, []);
  assert.equal(chunk.reset, true);
  assert.equal(chunk.text, 'a\nb\n');
  const missing = await readLogChunk(path.join(dir, 'nope.log'), undefined, []);
  assert.equal(missing.text, '');
});
