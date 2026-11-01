// MatchZy match setup: validate the form, store matches, and build the JSON that MatchZy loads.
// The console hosts each match at /match/<id>.json behind a per-match bearer token. MatchZy fetches it
// with `matchzy_loadmatch_url <url> "Authorization" "Bearer <token>"`, so the file is never public.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

const STEAMID64_RE = /^7656119\d{10}$/;
const MAP_RE = /^(de|cs)_[a-z0-9_]{1,30}$/;
const NAME_RE = /^[\p{L}\p{N} _.\-]{1,32}$/u;
const SIDE_TYPES = ['standard', 'always_knife', 'never_knife'] as const;
const NUM_MAPS = [1, 3, 5] as const;

export type SideType = (typeof SIDE_TYPES)[number];

export interface MatchForm {
  title: string;
  team1Name: string;
  team1Players: string;
  team2Name: string;
  team2Players: string;
  maplist: string;
  numMaps: number;
  sideType: SideType;
  playersPerTeam: number;
  clinchSeries: boolean;
  skipVeto: boolean;
}

export interface MatchConfig {
  matchid: number;
  team1: { name: string; players: Record<string, string> };
  team2: { name: string; players: Record<string, string> };
  num_maps: number;
  maplist: string[];
  skip_veto: boolean;
  side_type: SideType;
  clinch_series: boolean;
  players_per_team: number;
}

export interface StoredMatch {
  id: number;
  title: string;
  token: string;
  created: string;
  config: MatchConfig;
}

interface Store {
  next: number;
  matches: StoredMatch[];
}

/** Parses "steamid [name]" lines. Names default to the SteamID. Throws on anything that isn't a SteamID64. */
export function parsePlayers(text: string): Record<string, string> {
  const players: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const [steamid, ...rest] = line.split(/\s+/);
    if (!STEAMID64_RE.test(steamid)) throw new Error(`"${steamid}" is not a SteamID64 (17 digits starting with 7656119)`);
    const name = rest.join(' ') || steamid;
    if (!NAME_RE.test(name)) throw new Error(`Player name "${name}" can use letters, numbers, spaces, . _ - (max 32)`);
    if (players[steamid]) throw new Error(`${steamid} is listed twice`);
    players[steamid] = name;
  }
  if (Object.keys(players).length > 10) throw new Error('A team can have at most 10 players');
  return players;
}

/** Validates the form and returns a MatchConfig with the given id. Throws a user-facing message on bad input. */
export function buildMatchConfig(form: MatchForm, id: number): MatchConfig {
  const names = [form.team1Name, form.team2Name].map((n) => n.trim());
  for (const name of names) {
    if (!NAME_RE.test(name)) throw new Error('Team names can use letters, numbers, spaces, . _ - (max 32)');
  }
  const team1 = parsePlayers(form.team1Players);
  const team2 = parsePlayers(form.team2Players);
  const seen = new Set([...Object.keys(team1), ...Object.keys(team2)]);
  if (seen.size !== Object.keys(team1).length + Object.keys(team2).length) {
    throw new Error('A player cannot be on both teams');
  }

  const maplist = form.maplist
    .split(/[\s,]+/)
    .map((m) => m.trim().toLowerCase())
    .filter(Boolean);
  if (maplist.length === 0 || maplist.length > 7) throw new Error('List 1 to 7 maps');
  for (const map of maplist) {
    if (!MAP_RE.test(map)) throw new Error(`"${map}" is not a map name (for example de_mirage)`);
  }

  if (!(NUM_MAPS as readonly number[]).includes(form.numMaps)) throw new Error('Maps per series must be 1, 3 or 5');
  if (form.numMaps > maplist.length) throw new Error('Maps per series cannot be more than the maps listed');
  if (!(SIDE_TYPES as readonly string[]).includes(form.sideType)) throw new Error('Invalid side type');
  const playersPerTeam = Math.trunc(Number(form.playersPerTeam));
  if (!(playersPerTeam >= 1 && playersPerTeam <= 10)) throw new Error('Players per team must be 1 to 10');

  return {
    matchid: id,
    team1: { name: names[0], players: team1 },
    team2: { name: names[1], players: team2 },
    num_maps: form.numMaps,
    maplist,
    skip_veto: form.skipVeto,
    side_type: form.sideType,
    clinch_series: form.clinchSeries,
    players_per_team: playersPerTeam,
  };
}

/** Checks a request's bearer token against the match's token in constant time. */
export function tokenMatches(presented: string | undefined, expected: string): boolean {
  if (!presented || !presented.startsWith('Bearer ')) return false;
  const a = Buffer.from(presented.slice(7));
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export class MatchStore {
  constructor(private readonly file: string) {}

  private async read(): Promise<Store> {
    try {
      return JSON.parse(await readFile(this.file, 'utf8')) as Store;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return { next: 1, matches: [] };
      throw err;
    }
  }

  private async write(store: Store): Promise<void> {
    await mkdir(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    await writeFile(tmp, JSON.stringify(store, null, 2), { mode: 0o600 });
    await rename(tmp, this.file);
  }

  list(): Promise<StoredMatch[]> {
    return this.read().then((s) => s.matches);
  }

  async get(id: number): Promise<StoredMatch | undefined> {
    return (await this.read()).matches.find((m) => m.id === id);
  }

  async create(form: MatchForm): Promise<StoredMatch> {
    const store = await this.read();
    const config = buildMatchConfig(form, store.next);
    const title = form.title.trim();
    if (!NAME_RE.test(title)) throw new Error('Title can use letters, numbers, spaces, . _ - (max 32)');
    const match: StoredMatch = {
      id: store.next,
      title,
      token: randomBytes(24).toString('base64url'),
      created: new Date().toISOString(),
      config,
    };
    store.next += 1;
    store.matches.unshift(match);
    await this.write(store);
    return match;
  }

  async remove(id: number): Promise<boolean> {
    const store = await this.read();
    const before = store.matches.length;
    store.matches = store.matches.filter((m) => m.id !== id);
    if (store.matches.length === before) return false;
    await this.write(store);
    return true;
  }
}
