const DEFAULT_PORT = 4318;
const DASHBOARD_URL = 'http://localhost:4317/';
const LAUNCH_URI = 'spotify-karaoke://open';
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,256}$/;
const SPICY_PAGE_ROUTE = '/SpicyLyrics';
const SPICY_CONTROLS = '#SpicyLyricsPage:not(.CardMode) .ContentBox .ViewControls';
const MIC_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"><rect x="6" y="1.5" width="4" height="8" rx="2"/><path d="M4 7.5a4 4 0 0 0 8 0M8 11.5v3M6 14.5h4"/></svg>';

export function trackIdFromUri(uri) {
  if (typeof uri !== 'string') return '';
  return /^(?:spotify:track:|https:\/\/open\.spotify\.com\/track\/)([A-Za-z0-9]{22})(?:[?#].*)?$/.exec(uri)?.[1] ?? '';
}

function milliseconds(value) {
  const time = Math.round(Number(value));
  return Number.isSafeInteger(time) && time > 0 ? time : 0;
}

function playerValue(player, method, fallback) {
  try {
    return typeof player[method] === 'function' ? player[method]() ?? fallback : fallback;
  } catch {
    return fallback;
  }
}

export function trackSnapshot(player) {
  const state = player?.data;
  const track = state?.item ?? state?.track;
  const trackId = trackIdFromUri(track?.uri);
  if (!trackId) return null;

  const metadata = track.metadata ?? {};
  const artistNames = Array.isArray(track.artists)
    ? track.artists.map(artist => typeof artist === 'string' ? artist : artist?.name).filter(Boolean).join(', ')
    : '';
  const durationMs = milliseconds(playerValue(player, 'getDuration', state.duration ?? metadata.duration));
  const positionMs = milliseconds(playerValue(player, 'getProgress', state.position_as_of_timestamp));
  return {
    trackId,
    title: String(track.name || metadata.title || '').slice(0, 200),
    artist: String(artistNames || metadata.artist_name || '').slice(0, 200),
    durationMs,
    positionMs: durationMs ? Math.min(positionMs, durationMs) : positionMs,
    isPlaying: Boolean(playerValue(player, 'isPlaying', state.is_playing)),
  };
}

export function loopbackDashboard(value) {
  try {
    const url = new URL(value);
    if (['http:', 'https:'].includes(url.protocol) && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      && !url.username && !url.password) return url.href;
  } catch {
    // A missing or unrecognized dashboard URL uses the documented local default.
  }
  return DASHBOARD_URL;
}

export async function bridgeRequest(port, path, { token, payload } = {}, fetcher = fetch) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Enter a bridge port from 1 to 65535.');
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (payload !== undefined) headers['Content-Type'] = 'application/json';

  let response;
  try {
    response = await fetcher(`http://127.0.0.1:${port}/v1/${path}`, {
      method: payload === undefined ? 'GET' : 'POST',
      body: payload === undefined ? undefined : JSON.stringify(payload),
      headers,
      credentials: 'omit',
      redirect: 'error',
      referrerPolicy: 'no-referrer',
      targetAddressSpace: 'loopback',
      signal: AbortSignal.timeout(3500),
    });
  } catch {
    throw new Error('Could not reach the helper. Start the launcher and allow local network access if prompted. You can also copy the Spotify track link.');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const detail = response.status === 401 ? 'The helper rejected this bridge token.'
      : data?.error || `The helper returned HTTP ${response.status}.`;
    const error = new Error(detail);
    error.status = response.status;
    throw error;
  }
  return data;
}

function createPanel(spicetify) {
  const style = document.createElement('style');
  style.textContent = `
    #karaoke-helper-panel {
      position: fixed; top: calc(var(--gs-titlebar, 52px) + 8px); right: 16px; bottom: auto; left: auto; margin: 0;
      width: min(360px, calc(100vw - 32px)); max-height: calc(100vh - 84px);
      box-sizing: border-box; padding: 16px; border: 1px solid var(--spice-card, #454545);
      border-radius: 12px; background: var(--spice-player, #242424); color: var(--spice-text, white);
      box-shadow: 0 10px 32px #0005; font: inherit; z-index: 1000; overflow: auto; -webkit-app-region: no-drag;
    }
    #karaoke-helper-panel header, #karaoke-helper-panel .karaoke-actions {
      display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
    }
    #karaoke-helper-panel header { justify-content: space-between; }
    #karaoke-helper-panel h2 { margin: 0; font-size: 1.1rem; }
    #karaoke-helper-panel p { margin: 10px 0; overflow-wrap: anywhere; }
    #karaoke-helper-panel form, #karaoke-helper-panel label { display: grid; gap: 8px; }
    #karaoke-helper-panel label { margin-top: 6px; }
    #karaoke-helper-panel :is(button, a) {
      display: inline-flex; align-items: center; min-height: 36px; box-sizing: border-box;
      padding: 6px 10px; border: 1px solid currentColor; border-radius: 8px;
      color: inherit; background: none; font: inherit; text-decoration: none; cursor: pointer;
    }
    #karaoke-helper-panel input {
      padding: 8px; min-width: 0; color: inherit; background: var(--spice-main, #121212);
      border: 1px solid var(--spice-subtext, #aaa); border-radius: 6px; font: inherit;
    }
    #karaoke-helper-panel :focus-visible { outline: 2px solid currentColor; outline-offset: 2px; }
    #karaoke-helper-panel button:disabled { cursor: default; opacity: .5; }
    #karaoke-helper-panel .karaoke-secondary { color: var(--spice-subtext, #c0c0c0); }
    #karaoke-helper-panel [hidden] { display: none; }
  `;
  const panel = document.createElement('dialog');
  panel.id = 'karaoke-helper-panel';
  panel.setAttribute('aria-labelledby', 'karaoke-helper-title');
  panel.innerHTML = `
    <header>
      <h2 id="karaoke-helper-title">Karaoke</h2>
      <button type="button" data-action="close">Close</button>
    </header>
    <p>Open the helper to choose a backing track and connect phones.</p>
    <div class="karaoke-actions">
      <a href="${LAUNCH_URI}">Launch helper</a>
      <a data-role="dashboard" href="${DASHBOARD_URL}" target="_blank" rel="noopener noreferrer external">Open dashboard</a>
      <button type="button" data-action="copy">Copy Spotify track link</button>
    </div>
    <input data-role="copied-link" aria-label="Spotify track link" readonly hidden>
    <p data-role="status" aria-live="polite">Helper bridge disconnected</p>
    <form data-role="pair">
      <label>Bridge token
        <input type="password" name="token" autocomplete="off" spellcheck="false" required maxlength="256">
      </label>
      <details>
        <summary>Bridge settings</summary>
        <label>Local bridge port
          <input type="number" name="port" value="${DEFAULT_PORT}" min="1" max="65535" step="1" required>
        </label>
      </details>
      <div class="karaoke-actions"><button type="submit">Connect</button></div>
    </form>
    <section data-role="reference" aria-label="Spotify reference" hidden>
      <p class="karaoke-secondary" data-role="current"></p>
      <p data-role="selection"></p>
      <div class="karaoke-actions">
        <button type="button" data-action="set">Use as song reference</button>
        <button type="button" data-action="clear">Clear reference</button>
        <button type="button" data-action="disconnect">Disconnect</button>
      </div>
    </section>
    <p class="karaoke-secondary" data-role="feedback" aria-live="polite" hidden></p>
  `;
  document.head.append(style);
  document.body.append(panel);

  const role = name => panel.querySelector(`[data-role="${name}"]`);
  const action = name => panel.querySelector(`[data-action="${name}"]`);
  const pair = role('pair');
  const setButton = action('set');
  const clearButton = action('clear');
  const disconnectButton = action('disconnect');
  let token = '';
  let port = DEFAULT_PORT;
  let helper = null;
  let pending = false;
  let refreshing = false;
  let requestGeneration = 0;
  let pollTimer;
  let opener;

  function render() {
    const current = trackSnapshot(spicetify.Player);
    const selection = helper?.session;
    const singers = helper?.singers?.length ?? 0;
    const connected = Boolean(helper);
    const status = connected
      ? `Helper connected · ${singers} ${singers === 1 ? 'phone' : 'phones'} joined`
      : token ? 'Helper connection lost · retrying' : 'Helper bridge disconnected';
    if (role('status').textContent !== status) role('status').textContent = status;
    if (connected) role('dashboard').href = loopbackDashboard(helper.hostUrl);
    pair.hidden = Boolean(token);
    role('reference').hidden = !token;
    pair.querySelector('button').disabled = pending;
    action('copy').disabled = !current;
    setButton.disabled = pending || !connected || !current;
    clearButton.disabled = pending || !selection;
    disconnectButton.disabled = pending;
    role('current').textContent = current
      ? `Current Spotify track · ${songLabel(current)} · ${current.isPlaying ? 'Playing' : 'Paused'}`
      : 'Choose a Spotify track to use it as a reference.';
    role('selection').textContent = selection ? `Reference · ${songLabel(selection)}` : 'No song reference';
  }

  function songLabel(track) {
    return [track.title || track.trackId, track.artist].filter(Boolean).join(' · ');
  }

  function feedback(message) {
    role('feedback').hidden = !message;
    role('feedback').textContent = message;
  }

  action('copy').addEventListener('click', async () => {
    const track = trackSnapshot(spicetify.Player);
    if (!track) return;
    const url = `https://open.spotify.com/track/${track.trackId}`;
    const field = role('copied-link');
    try {
      await navigator.clipboard.writeText(url);
      field.hidden = true;
      feedback('Track link copied. Paste it by the backing track in the karaoke dashboard.');
    } catch {
      field.value = url;
      field.hidden = false;
      field.select();
      feedback('Copy the selected link and paste it in the karaoke dashboard.');
    }
  });

  function showError(error) {
    if (error.status === 401) token = '';
    if (error.status === 401 || !error.status) helper = null;
    feedback(error.status ? error.message : error.message + ' Spotify origin: ' + window.location.origin);
  }

  async function run(operation, message = '') {
    if (pending) return;
    const generation = ++requestGeneration;
    pending = true;
    render();
    try {
      const result = await operation();
      if (generation !== requestGeneration) return;
      helper = result;
      feedback(message);
    } catch (error) {
      showError(error);
    } finally {
      pending = false;
      render();
    }
  }

  pair.addEventListener('submit', event => {
    event.preventDefault();
    const tokenInput = pair.elements.namedItem('token');
    const candidate = tokenInput.value.trim();
    const candidatePort = Number(pair.elements.namedItem('port').value);
    if (!TOKEN_PATTERN.test(candidate)) {
      feedback('Paste the bridge token printed by the helper launcher.');
      return;
    }
    void run(async () => {
      const health = await bridgeRequest(candidatePort, 'health');
      if (health.version !== 1 || health.status !== 'ok') throw new Error('The port does not serve the karaoke helper bridge.');
      const result = await bridgeRequest(candidatePort, 'session', { token: candidate });
      token = candidate;
      port = candidatePort;
      tokenInput.value = '';
      return result;
    });
  });
  setButton.addEventListener('click', () => {
    const payload = trackSnapshot(spicetify.Player);
    if (payload && token) void run(() => bridgeRequest(port, 'session/start', { token, payload }), 'Reference sent. Choose the matching backing track in the dashboard.');
  });
  clearButton.addEventListener('click', () => {
    if (helper?.session && token) {
      void run(() => bridgeRequest(port, 'session/stop', { token, payload: { sessionId: helper.session.id } }), 'Song reference cleared.');
    }
  });
  disconnectButton.addEventListener('click', () => {
    requestGeneration++;
    helper = null;
    token = '';
    feedback('');
    render();
    pair.elements.namedItem('token').focus();
  });

  async function refresh() {
    if (!token || !panel.open || pending || refreshing) return;
    const generation = requestGeneration;
    refreshing = true;
    try {
      const result = await bridgeRequest(port, 'session', { token });
      if (generation !== requestGeneration) return;
      if (!helper) feedback('');
      helper = result;
      render();
    } catch (error) {
      if (generation !== requestGeneration) return;
      showError(error);
      render();
    } finally {
      refreshing = false;
    }
  }
  function openPanel(trigger) {
    if (panel.open) return;
    opener = trigger;
    render();
    panel.showModal();
    opener?.setAttribute('aria-expanded', 'true');
    action('close').focus();
    void refresh();
    pollTimer = setInterval(refresh, 5000);
  }

  const topButton = new spicetify.Topbar.Button('Karaoke', MIC_ICON, () => openPanel(topButton.element), false, true);
  topButton.element?.setAttribute('aria-haspopup', 'dialog');
  topButton.element?.setAttribute('aria-controls', panel.id);
  topButton.element?.setAttribute('aria-expanded', 'false');

  panel.addEventListener('close', () => {
    clearInterval(pollTimer);
    opener?.setAttribute('aria-expanded', 'false');
    (opener?.isConnected ? opener : topButton.element)?.focus();
    opener = null;
  });
  action('close').addEventListener('click', () => panel.close());
  panel.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      panel.close();
    }
  });
  const showPlayback = () => { if (panel.open) render(); };
  spicetify.Player.addEventListener?.('songchange', showPlayback);
  spicetify.Player.addEventListener?.('onplaypause', showPlayback);
  attachSpicyLyricsEntry(spicetify.Platform?.History, panel.id, openPanel);
}

function attachSpicyLyricsEntry(history, panelId, openPanel) {
  if (!history?.listen) return;

  // Spicy Lyrics owns this controls element and rebuilds its direct children.
  // https://github.com/Spikerko/spicy-lyrics/blob/main/src/components/Pages/PageView.ts
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ViewControl';
  button.title = 'Karaoke';
  button.innerHTML = MIC_ICON;
  button.setAttribute('aria-label', 'Karaoke');
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', panelId);
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', () => openPanel(button));

  let controls;
  let retry;
  const observer = new MutationObserver(() => insert());
  function insert() {
    if (!controls?.isConnected || controls.contains(button)) return;
    const closeButton = controls.querySelector(':scope > button#Close');
    controls.insertBefore(button, closeButton);
  }

  function mount(attempt = 0) {
    if (history.location?.pathname !== SPICY_PAGE_ROUTE) return;
    controls = document.querySelector(SPICY_CONTROLS);
    if (!controls) {
      if (attempt < 15) retry = setTimeout(() => mount(attempt + 1), 150);
      return;
    }
    insert();
    observer.observe(controls, { childList: true });
  }

  function onRouteChange() {
    clearTimeout(retry);
    observer.disconnect();
    button.remove();
    mount();
  }
  history.listen(onRouteChange);
  onRouteChange();
}

function initialize(attempt = 0) {
  const spicetify = globalThis.Spicetify;
  if (document.body && spicetify?.Player && spicetify.Topbar?.Button) {
    if (!document.getElementById('karaoke-helper-panel')) createPanel(spicetify);
    return;
  }
  if (attempt < 150) setTimeout(() => initialize(attempt + 1), 200);
}

if (typeof document !== 'undefined') initialize();
