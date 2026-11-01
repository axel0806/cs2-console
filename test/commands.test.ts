import test from 'node:test';
import assert from 'node:assert/strict';
import { validateCommand } from '../src/commands';

test('accepts normal commands and trims whitespace', () => {
  assert.equal(validateCommand('  changelevel de_mirage  '), 'changelevel de_mirage');
  assert.equal(validateCommand('matchzy_loadmatch_url http://x'), 'matchzy_loadmatch_url http://x');
});

test('blocks credential and shutdown commands, case-insensitively', () => {
  for (const cmd of ['rcon_password abc', 'RCON_PASSWORD abc', 'sv_setsteamaccount X', 'quit', 'Exit', 'sv_password hi']) {
    assert.throws(() => validateCommand(cmd), /blocked/, cmd);
  }
});

test('blocks command chaining that would bypass the blocklist', () => {
  assert.throws(() => validateCommand('say hi; quit'), /separators/);
  assert.throws(() => validateCommand('say hi\nquit'), /separators/);
});

test('rejects empty, too long and non-string input', () => {
  assert.throws(() => validateCommand('   '), /empty/);
  assert.throws(() => validateCommand('a'.repeat(201)), /longer/);
  assert.throws(() => validateCommand(42), /string/);
});
