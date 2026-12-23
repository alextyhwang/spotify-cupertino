import test from 'node:test';
import assert from 'node:assert/strict';
import { bridgeRequest, loopbackDashboard, trackIdFromUri, trackSnapshot } from '../extensions/spicetify-karaoke.mjs';

const trackId = '0000000000000000000001';

test('accepts Spotify tracks and excludes podcasts, local files and foreign URLs', () => {
  assert.equal(trackIdFromUri(`spotify:track:${trackId}`), trackId);
  assert.equal(trackIdFromUri(`https://open.spotify.com/track/${trackId}?si=foo`), trackId);
  assert.equal(trackIdFromUri(`spotify:episode:${trackId}`), '');
  assert.equal(trackIdFromUri('spotify:track:short'), '');
  assert.equal(trackIdFromUri('spotify:local:Artist:Album:Song:120'), '');
  assert.equal(trackIdFromUri(`https://example.com/?https://open.spotify.com/track/${trackId}`), '');
});

test('uses current Spicetify item metadata and live player state', () => {
  const player = {
    data: {
      item: { uri: `spotify:track:${trackId}`, metadata: { title: 'Song', artist_name: 'Artist' } },
      duration: 180001,
      position_as_of_timestamp: 4201,
      is_playing: true,
    },
    getProgress: () => 6250.2,
    isPlaying: () => false,
  };
  assert.deepEqual(trackSnapshot(player), {
    trackId, title: 'Song', artist: 'Artist', durationMs: 180001,
    positionMs: 6250, isPlaying: false,
  });
  assert.equal(trackSnapshot({ data: null }), null);
});

test('handles a legacy track shape and clamps progress', () => {
  assert.deepEqual(trackSnapshot({
    data: {
      track: { uri: `spotify:track:${trackId}`, name: 'Song', artists: [{ name: 'A' }, { name: 'B' }] },
      is_playing: true,
    },
    getProgress: () => 250,
    getDuration: () => 200,
  }), { trackId, title: 'Song', artist: 'A, B', durationMs: 200, positionMs: 200, isPlaying: true });
});

test('keeps the dashboard link on an HTTP(S) loopback origin', () => {
  assert.equal(loopbackDashboard('https://localhost:4317/'), 'https://localhost:4317/');
  assert.equal(loopbackDashboard('https://example.com/'), 'http://localhost:4317/');
  assert.equal(loopbackDashboard('javascript:alert(1)'), 'http://localhost:4317/');
  assert.equal(loopbackDashboard('https://user:pass@localhost:4317/'), 'http://localhost:4317/');
});

test('sends only an explicit bearer credential to the bridge without redirects', async () => {
  const token = 'fake-credential-only-for-this-test';
  const payload = { trackId: 'example' };
  const result = await bridgeRequest(4318, 'session/start', { token, payload }, async (url, options) => {
    assert.equal(url, 'http://127.0.0.1:4318/v1/session/start');
    assert.equal(options.method, 'POST');
    assert.equal(options.redirect, 'error');
    assert.equal(options.credentials, 'omit');
    assert.equal(options.targetAddressSpace, 'loopback');
    assert.equal(options.headers.Authorization, `Bearer ${token}`);
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.deepEqual(JSON.parse(options.body), payload);
    return Response.json({ session: { trackId: 'example' } });
  });
  assert.deepEqual(result, { session: { trackId: 'example' } });
});

test('surfaces an expired bridge token without logging it', async () => {
  await assert.rejects(
    bridgeRequest(4318, 'session', { token: 'test-token' }, async () => Response.json({}, { status: 401 })),
    { status: 401, message: 'The helper rejected this bridge token.' },
  );
});
