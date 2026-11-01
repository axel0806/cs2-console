import path from 'node:path';
import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import rateLimit from '@fastify/rate-limit';
import { config } from './config';
import { audit } from './audit';
import { loginUrl, verifyReturn } from './steam';
import { SESSION_COOKIE, SESSION_TTL_MS, createSessionToken, readCookie, verifySessionToken } from './session';
import { rconExec, parseStatus } from './rcon';
import { validateCommand } from './commands';
import { readLogChunk } from './consolelog';
import { MatchForm, MatchStore, SideType, StoredMatch, tokenMatches } from './matches';

declare module 'fastify' {
  interface FastifyRequest {
    steamid?: string;
  }
}

const callbackUrl = `${config.publicUrl}/auth/steam/callback`;
const rconOpts = {
  host: config.rconHost,
  port: config.rconPort,
  password: config.rconPassword,
  timeoutMs: 5000,
};

/** SteamID64 of the signed-in user, or null. The allowlist is checked on every request. */
function currentUser(cookieHeader: string | undefined): string | null {
  const token = readCookie(cookieHeader, SESSION_COOKIE);
  const steamid = token ? verifySessionToken(token, config.sessionSecret) : null;
  return steamid && config.allowedSteamIds.has(steamid) ? steamid : null;
}

const cookieAttrs = () =>
  `Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_TTL_MS / 1000}${config.cookieSecure ? '; Secure' : ''}`;

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Errors from rconExec that mean the server closed the connection while exiting, not that restart failed.
const EXPECTED_ON_EXIT = ['RCON connection closed', 'RCON request timed out', 'ECONNRESET'];

async function main() {
  const app = Fastify({ logger: true, trustProxy: true, bodyLimit: 4096 });

  await app.register(rateLimit, { max: 120, timeWindow: '1 minute' });
  await app.register(fastifyStatic, { root: path.join(__dirname, '..', '..', 'public') });

  // Every /api route requires a valid session for an allowlisted SteamID.
  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/api/')) return;
    const steamid = currentUser(req.headers.cookie);
    if (!steamid) return reply.code(401).send({ error: 'Not signed in' });
    if (req.method !== 'GET') {
      // Cross-site form posts send an Origin header that doesn't match ours.
      if (req.headers.origin && req.headers.origin !== config.publicUrl) {
        return reply.code(403).send({ error: 'Bad origin' });
      }
    }
    req.steamid = steamid;
  });

  app.get('/auth/steam/login', async (_req, reply) => {
    return reply.redirect(loginUrl(callbackUrl, config.publicUrl));
  });

  app.get('/auth/steam/callback', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const params = new URL(req.url, config.publicUrl).searchParams;
    const steamid = await verifyReturn(params, callbackUrl);
    if (!steamid) {
      await audit(config.auditLogPath, { action: 'login_failed', ip: req.ip });
      return reply.code(400).type('text/plain').send('Steam login could not be verified.');
    }
    if (!config.allowedSteamIds.has(steamid)) {
      await audit(config.auditLogPath, { action: 'login_denied', steamid, ip: req.ip });
      return reply.code(403).type('text/plain').send('This Steam account does not have console access.');
    }
    const token = createSessionToken(steamid, config.sessionSecret);
    await audit(config.auditLogPath, { action: 'login', steamid, ip: req.ip });
    return reply
      .header('Set-Cookie', `${SESSION_COOKIE}=${token}; ${cookieAttrs()}`)
      .redirect('/');
  });

  app.post('/auth/logout', async (req, reply) => {
    const steamid = currentUser(req.headers.cookie);
    if (steamid) await audit(config.auditLogPath, { action: 'logout', steamid, ip: req.ip });
    return reply.header('Set-Cookie', `${SESSION_COOKIE}=; ${cookieAttrs()}; Max-Age=0`).send({ ok: true });
  });

  app.get('/api/me', async (req) => ({ steamid: req.steamid }));

  app.get('/api/status', async () => {
    const rcon = await rconExec('status', rconOpts)
      .then((text) => ({ online: true, ...parseStatus(text) }))
      .catch((err) => ({ online: false, error: errorMessage(err) }));
    return { rcon };
  });

  app.post<{ Body: { command?: unknown } }>('/api/rcon', async (req, reply) => {
    let command: string;
    try {
      command = validateCommand(req.body?.command);
    } catch (err) {
      return reply.code(400).send({ error: errorMessage(err) });
    }
    await audit(config.auditLogPath, { action: 'rcon', steamid: req.steamid, ip: req.ip, detail: command });
    try {
      return { output: await rconExec(command, rconOpts) };
    } catch (err) {
      return reply.code(502).send({ error: errorMessage(err) });
    }
  });

  // Live server output: everything the game server prints, not just replies to our own commands.
  app.get<{ Querystring: { since?: string } }>('/api/console', async (req, reply) => {
    const since = req.query.since !== undefined && /^\d{1,15}$/.test(req.query.since) ? Number(req.query.since) : undefined;
    try {
      return await readLogChunk(config.consoleLogPath, since, [config.rconPassword]);
    } catch (err) {
      return reply.code(502).send({ error: errorMessage(err) });
    }
  });

  // Restart = RCON `quit`. The server exits, and the compose restart policy starts it again.
  // The server drops the RCON connection as it exits, so a closed or reset socket counts as success.
  app.post('/api/server/restart', async (req, reply) => {
    await audit(config.auditLogPath, { action: 'server_restart', steamid: req.steamid, ip: req.ip });
    try {
      await rconExec('quit', rconOpts);
      return { ok: true };
    } catch (err) {
      const msg = errorMessage(err);
      if (EXPECTED_ON_EXIT.some((m) => msg.includes(m))) return { ok: true };
      return reply.code(502).send({ error: msg });
    }
  });

  // Matches. The list hides tokens. Loading sends MatchZy the URL and the token as a header.
  const matches = new MatchStore(config.matchesPath);
  const publicView = ({ token: _token, ...rest }: StoredMatch) => rest;

  app.get('/api/matches', async () => ({ matches: (await matches.list()).map(publicView) }));

  app.post<{ Body: Record<string, unknown> }>('/api/matches', async (req, reply) => {
    try {
      const match = await matches.create(toMatchForm(req.body ?? {}));
      await audit(config.auditLogPath, { action: 'match_create', steamid: req.steamid, ip: req.ip, detail: `match ${match.id}` });
      return { match: publicView(match) };
    } catch (err) {
      return reply.code(400).send({ error: errorMessage(err) });
    }
  });

  app.post<{ Params: { id: string } }>('/api/matches/:id/load', async (req, reply) => {
    const id = Number(req.params.id);
    const match = await matches.get(id);
    if (!match) return reply.code(404).send({ error: 'Match not found' });
    await audit(config.auditLogPath, { action: 'match_load', steamid: req.steamid, ip: req.ip, detail: `match ${id}` });
    // The token is sent as a header value, so it never appears in the audit log.
    const url = `${config.publicUrl}/match/${id}.json`;
    const command = `matchzy_loadmatch_url "${url}" "Authorization" "Bearer ${match.token}"`;
    try {
      return { output: await rconExec(command, rconOpts) };
    } catch (err) {
      return reply.code(502).send({ error: errorMessage(err) });
    }
  });

  app.delete<{ Params: { id: string } }>('/api/matches/:id', async (req, reply) => {
    const id = Number(req.params.id);
    await audit(config.auditLogPath, { action: 'match_delete', steamid: req.steamid, ip: req.ip, detail: `match ${id}` });
    if (!(await matches.remove(id))) return reply.code(404).send({ error: 'Match not found' });
    return { ok: true };
  });

  // Served to MatchZy only. A wrong or missing token gets the same 404 as an unknown match.
  app.get<{ Params: { file: string } }>('/match/:file', async (req, reply) => {
    const found = /^(\d{1,9})\.json$/.exec(req.params.file);
    const match = found ? await matches.get(Number(found[1])) : undefined;
    if (!match || !tokenMatches(req.headers.authorization, match.token)) {
      return reply.code(404).send({ error: 'Not found' });
    }
    return reply.type('application/json').header('Cache-Control', 'no-store').send(match.config);
  });

  await app.listen({ port: config.port, host: '0.0.0.0' });
}

/** Reads the match form from a JSON body. Field checks happen in buildMatchConfig. */
function toMatchForm(body: Record<string, unknown>): MatchForm {
  const text = (key: string) => (typeof body[key] === 'string' ? (body[key] as string) : '');
  return {
    title: text('title'),
    team1Name: text('team1Name'),
    team1Players: text('team1Players'),
    team2Name: text('team2Name'),
    team2Players: text('team2Players'),
    maplist: text('maplist'),
    numMaps: Number(body.numMaps),
    sideType: text('sideType') as SideType,
    playersPerTeam: Number(body.playersPerTeam),
    clinchSeries: body.clinchSeries === true,
    skipVeto: body.skipVeto === true,
  };
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
