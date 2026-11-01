import test from 'node:test';
import assert from 'node:assert/strict';
import { createSessionToken, readCookie, verifySessionToken } from '../src/session';

const SECRET = 'x'.repeat(32);
const SID = '76561198000000000';

test('valid token round-trips to the SteamID', () => {
  const token = createSessionToken(SID, SECRET);
  assert.equal(verifySessionToken(token, SECRET), SID);
});

test('token signed with another secret is rejected', () => {
  const token = createSessionToken(SID, SECRET);
  assert.equal(verifySessionToken(token, 'y'.repeat(32)), null);
});

test('tampered payload is rejected', () => {
  const token = createSessionToken(SID, SECRET);
  const [, sig] = token.split('.');
  const forged = Buffer.from(JSON.stringify({ sid: '76561190000000001', exp: Date.now() + 1e6 })).toString('base64url');
  assert.equal(verifySessionToken(`${forged}.${sig}`, SECRET), null);
});

test('expired token is rejected', () => {
  const past = Date.now() - 9 * 60 * 60 * 1000;
  const token = createSessionToken(SID, SECRET, past);
  assert.equal(verifySessionToken(token, SECRET), null);
});

test('garbage input is rejected', () => {
  assert.equal(verifySessionToken('nope', SECRET), null);
  assert.equal(verifySessionToken('a.b', SECRET), null);
});

test('readCookie finds the named cookie', () => {
  assert.equal(readCookie('a=1; cs2sid=abc.def; b=2', 'cs2sid'), 'abc.def');
  assert.equal(readCookie('a=1', 'cs2sid'), null);
  assert.equal(readCookie(undefined, 'cs2sid'), null);
});
