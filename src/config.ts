// Runtime configuration, read from environment variables set by docker-compose.yml.

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

const STEAMID64_RE = /^7656119\d{10}$/;

export function parseSteamIds(list: string): string[] {
  return list
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function allowedSteamIds(): Set<string> {
  const ids = [required('ADMIN_STEAMID64'), ...parseSteamIds(process.env.CONSOLE_ALLOWED_STEAMIDS ?? '')];
  for (const id of ids) {
    if (!STEAMID64_RE.test(id)) throw new Error(`Invalid SteamID64 in allowlist: ${id}`);
  }
  return new Set(ids);
}

const sessionSecret = required('SESSION_SECRET');
if (sessionSecret.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters');

export const config = {
  publicUrl: required('PUBLIC_URL').replace(/\/$/, ''),
  sessionSecret,
  allowedSteamIds: allowedSteamIds(),
  cookieSecure: process.env.COOKIE_SECURE !== '0',
  rconHost: process.env.RCON_HOST ?? 'cs2-server',
  rconPort: Number(process.env.RCON_PORT ?? 27015),
  rconPassword: required('RCON_PASSWORD'),
  serverControlSocket: process.env.SERVER_CONTROL_SOCKET ?? '/cs2-control/control.sock',
  auditLogPath: process.env.AUDIT_LOG ?? '/data/audit.log',
  matchesPath: process.env.MATCHES_FILE ?? '/data/matches.json',
  // The game server's console log, from the cs2-data volume mounted read-only.
  consoleLogPath: process.env.CONSOLE_LOG ?? '/cs2/game/csgo/addons/metamod/console.log',
  port: Number(process.env.PORT ?? 3000),
};
