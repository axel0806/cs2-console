import test from 'node:test';
import assert from 'node:assert/strict';
import { loginUrl, verifyReturn, OP_ENDPOINT } from '../src/steam';

const CALLBACK = 'https://console.example.test/auth/steam/callback';
const SID = '76561198000000000';

function assertion(overrides: Record<string, string> = {}): URLSearchParams {
  return new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'id_res',
    'openid.op_endpoint': OP_ENDPOINT,
    'openid.claimed_id': `https://steamcommunity.com/openid/id/${SID}`,
    'openid.identity': `https://steamcommunity.com/openid/id/${SID}`,
    'openid.return_to': CALLBACK,
    'openid.signed': 'signed,op_endpoint,claimed_id,identity,return_to',
    'openid.sig': 'abc',
    ...overrides,
  });
}

const steamSays = (body: string) => (async () => new Response(body)) as typeof fetch;

test('login URL points at Steam with the callback and realm', () => {
  const url = new URL(loginUrl(CALLBACK, 'https://console.example.test'));
  assert.equal(url.origin + url.pathname, OP_ENDPOINT);
  assert.equal(url.searchParams.get('openid.return_to'), CALLBACK);
  assert.equal(url.searchParams.get('openid.realm'), 'https://console.example.test');
});

test('valid assertion returns the SteamID64 after Steam confirms it', async () => {
  let sentBody = '';
  const post = (async (_url: string, init: RequestInit) => {
    sentBody = String(init.body);
    return new Response('ns:http://specs.openid.net/auth/2.0\nis_valid:true\n');
  }) as typeof fetch;
  assert.equal(await verifyReturn(assertion(), CALLBACK, post), SID);
  assert.match(sentBody, /openid\.mode=check_authentication/);
});

test('assertion Steam does not confirm is rejected', async () => {
  assert.equal(await verifyReturn(assertion(), CALLBACK, steamSays('is_valid:false\n')), null);
});

test('wrong return_to, endpoint, or identity is rejected before calling Steam', async () => {
  const mustNotCall = (async () => { throw new Error('should not be called'); }) as typeof fetch;
  assert.equal(await verifyReturn(assertion({ 'openid.return_to': 'https://evil.test/cb' }), CALLBACK, mustNotCall), null);
  assert.equal(await verifyReturn(assertion({ 'openid.op_endpoint': 'https://evil.test/login' }), CALLBACK, mustNotCall), null);
  assert.equal(await verifyReturn(assertion({ 'openid.identity': 'https://steamcommunity.com/openid/id/76561190000000001' }), CALLBACK, mustNotCall), null);
});

test('claimed_id that is not a SteamID64 is rejected', async () => {
  const mustNotCall = (async () => { throw new Error('should not be called'); }) as typeof fetch;
  const bad = 'https://steamcommunity.com/openid/id/notanid';
  assert.equal(await verifyReturn(assertion({ 'openid.claimed_id': bad, 'openid.identity': bad }), CALLBACK, mustNotCall), null);
});

test('unsigned return_to is rejected', async () => {
  const mustNotCall = (async () => { throw new Error('should not be called'); }) as typeof fetch;
  assert.equal(await verifyReturn(assertion({ 'openid.signed': 'signed,op_endpoint,claimed_id,identity' }), CALLBACK, mustNotCall), null);
});
