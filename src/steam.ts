// Steam sign-in via OpenID 2.0. Steam does not offer OAuth.
// We redirect the browser to Steam, then verify the signed assertion it sends back
// with a check_authentication request before trusting the SteamID64 it contains.

export const OP_ENDPOINT = 'https://steamcommunity.com/openid/login';
const CLAIMED_ID_RE = /^https:\/\/steamcommunity\.com\/openid\/id\/(7656119\d{10})$/;
const REQUIRED_SIGNED = ['return_to', 'claimed_id', 'identity'];

export function loginUrl(callbackUrl: string, realm: string): string {
  const params = new URLSearchParams({
    'openid.ns': 'http://specs.openid.net/auth/2.0',
    'openid.mode': 'checkid_setup',
    'openid.return_to': callbackUrl,
    'openid.realm': realm,
    'openid.identity': 'http://specs.openid.net/auth/2.0/identifier_select',
    'openid.claimed_id': 'http://specs.openid.net/auth/2.0/identifier_select',
  });
  return `${OP_ENDPOINT}?${params.toString()}`;
}

/**
 * Verifies a Steam OpenID response. Returns the SteamID64 on success, or null.
 * `post` is injectable so tests don't call Steam.
 */
export async function verifyReturn(
  params: URLSearchParams,
  callbackUrl: string,
  post: typeof fetch = fetch,
): Promise<string | null> {
  if (params.get('openid.mode') !== 'id_res') return null;
  if (params.get('openid.op_endpoint') !== OP_ENDPOINT) return null;
  if (params.get('openid.return_to') !== callbackUrl) return null;

  const signed = (params.get('openid.signed') ?? '').split(',');
  if (!REQUIRED_SIGNED.every((field) => signed.includes(field))) return null;

  const claimed = params.get('openid.claimed_id') ?? '';
  if (claimed !== params.get('openid.identity')) return null;
  const match = CLAIMED_ID_RE.exec(claimed);
  if (!match) return null;

  const check = new URLSearchParams(params);
  check.set('openid.mode', 'check_authentication');
  const res = await post(OP_ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: check.toString(),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  return /is_valid:true/.test(text) ? match[1] : null;
}
