import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { buildMatchConfig, MatchForm, MatchStore, parsePlayers, tokenMatches } from '../src/matches';

const A = '76561198000000001';
const B = '76561198000000002';
const C = '76561198000000003';

function form(overrides: Partial<MatchForm> = {}): MatchForm {
  return {
    title: 'Friday scrim',
    team1Name: 'Alpha',
    team1Players: `${A} Ann`,
    team2Name: 'Bravo',
    team2Players: `${B}`,
    maplist: 'de_mirage, de_inferno de_nuke',
    numMaps: 3,
    sideType: 'standard',
    playersPerTeam: 5,
    clinchSeries: true,
    skipVeto: false,
    ...overrides,
  };
}

test('builds a MatchZy config with the fields MatchZy requires', () => {
  const cfg = buildMatchConfig(form(), 7);
  assert.equal(cfg.matchid, 7);
  assert.deepEqual(cfg.team1, { name: 'Alpha', players: { [A]: 'Ann' } });
  assert.deepEqual(cfg.team2, { name: 'Bravo', players: { [B]: B } });
  assert.deepEqual(cfg.maplist, ['de_mirage', 'de_inferno', 'de_nuke']);
  assert.equal(cfg.num_maps, 3);
  assert.equal(cfg.side_type, 'standard');
  assert.equal(cfg.clinch_series, true);
  assert.equal(cfg.players_per_team, 5);
});

test('parsePlayers takes one SteamID per line with an optional name', () => {
  assert.deepEqual(parsePlayers(`${A}\n${B} Bob Smith\n\n`), { [A]: A, [B]: 'Bob Smith' });
});

test('rejects anything that is not a SteamID64', () => {
  assert.throws(() => parsePlayers('12345'), /not a SteamID64/);
  assert.throws(() => parsePlayers(`76561198000000001;DROP`), /not a SteamID64/);
});

test('rejects the same player on both teams and listed twice', () => {
  assert.throws(() => buildMatchConfig(form({ team2Players: A }), 1), /both teams/);
  assert.throws(() => parsePlayers(`${A}\n${A} again`), /listed twice/);
});

test('rejects a team of more than 10 players', () => {
  const many = Array.from({ length: 11 }, (_, i) => `7656119800000${String(1000 + i)}`).join('\n');
  assert.throws(() => parsePlayers(many), /at most 10/);
});

test('rejects map names that could smuggle commands or quotes', () => {
  assert.throws(() => buildMatchConfig(form({ maplist: 'de_mirage";quit' }), 1), /not a map name/);
  assert.throws(() => buildMatchConfig(form({ maplist: 'x_mirage' }), 1), /not a map name/);
  assert.throws(() => buildMatchConfig(form({ maplist: '' }), 1), /List 1 to 7 maps/);
});

test('rejects series lengths and side types outside the allowed values', () => {
  assert.throws(() => buildMatchConfig(form({ numMaps: 2 }), 1), /1, 3 or 5/);
  assert.throws(() => buildMatchConfig(form({ numMaps: 5, maplist: 'de_mirage de_nuke' }), 1), /more than the maps/);
  assert.throws(() => buildMatchConfig(form({ sideType: 'anything' as never }), 1), /Invalid side type/);
  assert.throws(() => buildMatchConfig(form({ playersPerTeam: 0 }), 1), /1 to 10/);
});

test('rejects team names with quotes or semicolons', () => {
  assert.throws(() => buildMatchConfig(form({ team1Name: 'A"B' }), 1), /Team names/);
  assert.throws(() => buildMatchConfig(form({ team2Name: 'x;quit' }), 1), /Team names/);
});

test('token check accepts only the exact bearer token', () => {
  assert.equal(tokenMatches('Bearer abc123', 'abc123'), true);
  assert.equal(tokenMatches('Bearer abc124', 'abc123'), false);
  assert.equal(tokenMatches('Bearer abc', 'abc123'), false);
  assert.equal(tokenMatches('abc123', 'abc123'), false);
  assert.equal(tokenMatches(undefined, 'abc123'), false);
});

test('store creates, lists and removes matches with tokens kept on disk', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'matches-'));
  try {
    const store = new MatchStore(path.join(dir, 'matches.json'));
    assert.deepEqual(await store.list(), []);

    const first = await store.create(form());
    const second = await store.create(form({ title: 'Second' }));
    assert.equal(first.id, 1);
    assert.equal(second.id, 2);
    assert.ok(first.token.length >= 32, 'token is long enough to guess-proof');
    assert.notEqual(first.token, second.token);

    assert.equal((await store.get(1))?.title, 'Friday scrim');
    assert.equal((await store.list()).length, 2);

    assert.equal(await store.remove(1), true);
    assert.equal(await store.remove(1), false);
    assert.equal((await store.get(1)) === undefined, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
