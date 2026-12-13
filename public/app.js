// Console UI. All server output is written with textContent, never innerHTML.
const $ = (id) => document.getElementById(id);

async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: 'same-origin',
    ...(options.body === undefined ? {} : { headers: { 'Content-Type': 'application/json' } }),
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

const actions = ['start', 'stop', 'restart'];
let server;
let actionPending = false;
let statusTimer;
let statusRequest = 0;

function updateControls() {
  const enabled = server && !server.error && !server.busy && !actionPending;
  $('start').disabled = !(enabled && ['created', 'exited'].includes(server.state));
  $('stop').disabled = !(enabled && server.state === 'running');
  $('restart').disabled = $('stop').disabled;
}

async function refreshStatus() {
  clearTimeout(statusTimer);
  const request = ++statusRequest;
  $('refresh').disabled = true;
  try {
    const current = await api('/api/status');
    if (request !== statusRequest) return;
    const { rcon } = current;
    server = current.server;
    const starting = server.state === 'running' && !rcon.online;
    const label = rcon.online ? 'Online' : (starting ? 'Starting or unavailable' : 'Offline');
    $('state').textContent = label;
    $('state').className = 'state ' + (rcon.online ? 'online' : starting ? 'starting' : 'offline');
    $('hostname').textContent = rcon.hostname || 'Game server';
    $('status').hidden = !rcon.online;
    $('map').textContent = rcon.map || '–';
    $('players').textContent = rcon.players || '–';
    $('control-error').textContent = server.error || (server.state === 'missing' ? 'The CS2 container is missing.' : '');
    if (starting || server.busy) statusTimer = setTimeout(refreshStatus, 5000);
  } catch (err) {
    if (request !== statusRequest) return;
    server = undefined;
    $('state').textContent = 'Status unavailable';
    $('state').className = 'state offline';
    $('hostname').textContent = 'Game server';
    $('status').hidden = true;
    $('control-error').textContent = err.message;
  }
  $('refresh').disabled = false;
  updateControls();
}

async function changeServerState(action) {
  const label = action[0].toUpperCase() + action.slice(1);
  if (action !== 'start' && !confirm(`${label} the game server? Players will be disconnected.`)) return;
  actionPending = true;
  updateControls();
  const msg = $('action-msg');
  msg.textContent = { start: 'Starting…', stop: 'Stopping…', restart: 'Restarting…' }[action];
  try {
    await api(`/api/server/${action}`, { method: 'POST' });
    msg.textContent = action === 'stop' ? 'Server stopped.' : 'Startup requested. Check the server log for progress.';
  } catch (err) {
    msg.textContent = `${label} failed: ${err.message}`;
  } finally {
    actionPending = false;
    await refreshStatus();
  }
}

$('rcon-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const out = $('rcon-output');
  const send = event.submitter || $('rcon-form').querySelector('button');
  if (send.disabled) return;
  send.disabled = true;
  out.textContent = 'Sending…';
  try {
    const { output } = await api('/api/rcon', {
      method: 'POST',
      body: JSON.stringify({ command: $('command').value }),
    });
    out.textContent = output || '(no output)';
  } catch (err) {
    out.textContent = `Error: ${err.message}`;
  } finally {
    send.disabled = false;
  }
});

for (const action of actions) {
  $(action).addEventListener('click', () => changeServerState(action));
}
$('refresh').addEventListener('click', refreshStatus);

// Matches. Every element is built with createElement and textContent, as elsewhere in this file.
function matchSummary(match) {
  const c = match.config;
  const sides = { standard: 'standard sides', always_knife: 'knife every map', never_knife: 'no knife round' }[c.side_type];
  return {
    title: `${match.title} (#${match.id})`,
    teams: `${c.team1.name} (${Object.keys(c.team1.players).length}) vs ${c.team2.name} (${Object.keys(c.team2.players).length})`,
    detail: `Best of ${c.num_maps} · ${c.maplist.join(', ')} · ${sides}${c.skip_veto ? ' · no veto' : ''}`,
  };
}

function renderMatches(matches) {
  const list = $('match-list');
  list.replaceChildren();
  if (matches.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'muted';
    empty.textContent = 'No matches yet.';
    list.append(empty);
    return;
  }
  for (const match of matches) {
    const s = matchSummary(match);
    const item = document.createElement('li');
    item.className = 'match-item';
    const text = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = s.title;
    const teams = document.createElement('div');
    teams.textContent = s.teams;
    const detail = document.createElement('div');
    detail.className = 'muted';
    detail.textContent = s.detail;
    text.append(title, teams, detail);

    const load = document.createElement('button');
    load.type = 'button';
    load.className = 'primary';
    load.textContent = 'Load on server';
    load.addEventListener('click', () => loadMatch(match.id, load));

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'danger';
    remove.textContent = 'Delete';
    remove.addEventListener('click', () => deleteMatch(match));

    const actions = document.createElement('div');
    actions.className = 'controls';
    actions.append(load, remove);
    item.append(text, actions);
    list.append(item);
  }
}

async function loadMatches() {
  try {
    const { matches } = await api('/api/matches');
    renderMatches(matches);
  } catch (err) {
    $('match-msg').textContent = `Could not load matches: ${err.message}`;
  }
}

function matchFormBody() {
  const val = (id) => $(id).value;
  return {
    title: val('m-title').trim(),
    team1Name: val('m-team1-name').trim(),
    team1Players: val('m-team1-players'),
    team2Name: val('m-team2-name').trim(),
    team2Players: val('m-team2-players'),
    maplist: val('m-maps'),
    numMaps: Number(val('m-num-maps')),
    sideType: val('m-side'),
    playersPerTeam: Number(val('m-ppt')),
    clinchSeries: $('m-clinch').checked,
    skipVeto: $('m-skip').checked,
  };
}

$('match-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const msg = $('create-msg');
  const submit = $('match-form').querySelector('button');
  if (submit.disabled) return;
  submit.disabled = true;
  msg.textContent = 'Creating…';
  try {
    const { match } = await api('/api/matches', { method: 'POST', body: JSON.stringify(matchFormBody()) });
    msg.textContent = `Created "${match.title}" (#${match.id}). Load it on the server when players are ready.`;
    $('match-form').reset();
    $('m-num-maps').value = '3';
    $('m-ppt').value = '5';
    $('m-clinch').checked = true;
    $('match-msg').textContent = '';
    await loadMatches();
  } catch (err) {
    msg.textContent = `Not created: ${err.message}`;
  } finally {
    submit.disabled = false;
  }
});

async function loadMatch(id, button) {
  if (!confirm('Load this match on the server? It replaces any match that is already loaded.')) return;
  const out = $('rcon-output');
  button.disabled = true;
  try {
    const { output } = await api(`/api/matches/${id}/load`, { method: 'POST' });
    out.textContent = output || '(no output)';
    $('match-msg').textContent = `Match #${id} sent to the server.`;
  } catch (err) {
    $('match-msg').textContent = `Load failed: ${err.message}`;
  } finally {
    button.disabled = false;
  }
}

async function deleteMatch(match) {
  if (!confirm(`Delete "${match.title}"? Its link stops working for MatchZy.`)) return;
  try {
    await api(`/api/matches/${match.id}`, { method: 'DELETE' });
    $('match-msg').textContent = `Deleted "${match.title}".`;
    loadMatches();
  } catch (err) {
    $('match-msg').textContent = `Delete failed: ${err.message}`;
  }
}

// Live server log: polls /api/console for new lines and appends them as text.
const MAX_LOG_LINES = 2000;
let logOffset;
let logTimer;

async function pollLog() {
  const view = $('server-log');
  try {
    const query = logOffset === undefined ? '' : `?since=${logOffset}`;
    const chunk = await api(`/api/console${query}`);
    logOffset = chunk.next;
    $('log-msg').textContent = '';
    if (chunk.reset) view.textContent = '';
    if (chunk.text) {
      view.append(document.createTextNode(chunk.text));
      const lines = view.textContent.split('\n');
      if (lines.length > MAX_LOG_LINES) view.textContent = lines.slice(-MAX_LOG_LINES).join('\n');
      followLog();
    } else if (logOffset === 0 && !view.textContent) {
      $('log-msg').textContent = 'No log yet. It appears after the game server restarts with logging on.';
    }
  } catch (err) {
    $('log-msg').textContent = `Log unavailable: ${err.message}`;
  }
  logTimer = setTimeout(pollLog, 1500);
}

$('log-clear').addEventListener('click', () => $('server-log').replaceChildren());
$('log-follow').addEventListener('change', followLog);

function followLog() {
  if ($('log-follow').checked) $('server-log').scrollTop = $('server-log').scrollHeight;
}

function showWorkspace() {
  const matches = location.hash === '#matches';
  $('matches-panel').hidden = !matches;
  $('console-panel').hidden = matches;
  for (const link of $('navigation').children) {
    if (link.hash === (matches ? '#matches' : '#console')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (!matches) followLog();
}

$('help').addEventListener('click', () => $('access').showModal());
$('logout').addEventListener('click', async () => {
  $('logout').disabled = true;
  try {
    await api('/auth/logout', { method: 'POST' });
    location.reload();
  } catch (err) {
    $('session-msg').textContent = `Sign out failed: ${err.message}`;
    $('logout').disabled = false;
  }
});

(async function init() {
  try {
    const { steamid } = await api('/api/me');
    $('steam-id').textContent = steamid;
  } catch {
    $('login-panel').hidden = false;
    return;
  }
  $('workspace-header').hidden = false;
  window.addEventListener('hashchange', showWorkspace);
  showWorkspace();
  refreshStatus();
  loadMatches();
  pollLog();
})();
