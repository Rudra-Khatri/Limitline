import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { get as httpGet } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { WebSocket } from 'ws';
import { createMultiplayerServer, createRooms } from '../scripts/multiplayer.mjs';

const samplePose = {
  position: [100, 120, -300], orientation: [0, 0, 0, 1], velocity: [0, 0, -35],
  yaw: 0, steer: 0.2, rpm: 7000, gear: 4, throttle: 1, brake: 0,
  trackS: 1450, offset: 0, lap: 1, crossed: false, wheels: [95, 95, 96, 96],
};

function call(server, body) {
  const input = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    method: 'POST', url: '/multiplayer', headers: { 'content-type': 'application/json' },
  });
  return new Promise((resolve, reject) => {
    let status = 0;
    const data = [];
    const response = new Writable({ write(chunk, encoding, callback) { data.push(chunk); callback(); } });
    response.writeHead = (code) => { status = code; };
    response.on('error', reject);
    response.on('finish', () => resolve({ status, body: JSON.parse(Buffer.concat(data).toString()) }));
    server.emit('request', input, response);
  });
}

describe('multiplayer rooms', () => {
  it('pushes authorized driver snapshots without polling and blocks cross-room subscriptions', async () => {
    const server = createMultiplayerServer('dist');
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const sockets = [];
    const open = async auth => {
      const ws = new WebSocket(`ws://127.0.0.1:${server.address().port}/multiplayer/live`);
      sockets.push(ws);
      const messages = [];
      ws.on('message', bytes => messages.push(JSON.parse(bytes.toString())));
      await new Promise((resolve, reject) => { ws.once('open', resolve); ws.once('error', reject); });
      ws.send(JSON.stringify(auth));
      return { ws, messages };
    };
    try {
      const { body: host } = await call(server, { action: 'host', category: 'gt' });
      const { body: guest } = await call(server, { action: 'join', code: host.code });
      const { body: unrelated } = await call(server, { action: 'host' });
      const owner = { code: host.code, token: host.token };
      await call(server, { ...owner, action: 'start' });
      await call(server, { ...owner, action: 'sync', ready: true });
      await call(server, { code: host.code, token: guest.token, action: 'sync', ready: true });
      const driver = await open({ ...owner, ping: 12 });
      const viewer = await open({ code: host.code, token: guest.token });
      const denied = await open({ code: host.code, token: unrelated.token });
      const closeCode = await new Promise(resolve => denied.ws.once('close', resolve));
      expect(closeCode).toBe(1008);
      expect(denied.messages).toEqual([]);
      expect(driver.messages[0]).toMatchObject({ echo: 12, state: { self: host.self } });
      expect(driver.messages[0].state.token).toBeUndefined();

      driver.ws.send(JSON.stringify({ pose: samplePose, sequence: 2 }));
      await vi.waitFor(() => expect(viewer.messages.at(-1).state.players[0]).toMatchObject({ sequence: 2, pose: samplePose }), { timeout: 450 });
      const revision = viewer.messages.at(-1).state.revision;
      await new Promise(resolve => setTimeout(resolve, 25));
      driver.ws.send(JSON.stringify({ pose: { ...samplePose, trackS: 3 }, sequence: 1 }));
      await vi.waitFor(() => {
        const echo = viewer.messages.at(-1).state;
        expect(echo.revision).toBeGreaterThan(revision);
        expect(echo.players[0]).toMatchObject({ sequence: 2, pose: samplePose });
      }, { timeout: 1000 });
    } finally {
      const closing = sockets.map(ws => new Promise(resolve => {
        if (ws.readyState === WebSocket.CLOSED) { resolve(); return; }
        ws.once('close', resolve);
        ws.terminate();
      }));
      await Promise.all(closing);
      await new Promise(resolve => server.close(resolve));
    }
  });

  it('binds GT3 boost to the authenticated owner and locks it before the race', async () => {
    const key = 'a'.repeat(64);
    const server = createMultiplayerServer('dist', createRooms(() => 1000, createHash('sha256').update(key).digest('hex')));
    const { body: standard } = await call(server, { action: 'host', category: 'gt' });
    expect(standard.assisted).toBe(false);
    expect((await call(server, { action: 'owner-unlock', code: standard.code, token: standard.token, key })).status).toBe(409);
    const { body: host } = await call(server, { action: 'host', category: 'gt', assisted: true });
    const { body: guest } = await call(server, { action: 'join', code: host.code, ownerBoost: true });
    expect(guest.assisted).toBe(true);
    const hostToken = { code: host.code, token: host.token };
    const guestToken = { code: guest.code, token: guest.token };
    expect(guest.players.some(driver => driver.ownerBoost)).toBe(false);
    expect((await call(server, { ...hostToken, action: 'owner-boost', enabled: true })).status).toBe(403);
    expect((await call(server, { ...guestToken, action: 'owner-unlock', key: 'b'.repeat(64) })).status).toBe(403);

    expect((await call(server, { ...guestToken, action: 'owner-unlock', key })).body.ownerAccess).toBe(true);
    const { body: enabled } = await call(server, { ...guestToken, action: 'owner-boost', enabled: true, driver: host.self });
    expect(enabled.players.find(driver => driver.id === guest.self).ownerBoost).toBe(true);
    expect(enabled.players.find(driver => driver.id === host.self).ownerBoost).toBeUndefined();
    const { body: hostView } = await call(server, { ...hostToken, action: 'sync' });
    expect(hostView.ownerAccess).toBeUndefined();
    expect(JSON.stringify(hostView)).not.toContain(key);
    expect((await call(server, { ...hostToken, action: 'owner-unlock', key })).status).toBe(409);
    expect((await call(server, { ...guestToken, action: 'owner-boost', enabled: false })).status).toBe(200);
    await call(server, { ...guestToken, action: 'owner-boost', enabled: true });
    await call(server, { ...hostToken, action: 'start' });
    expect((await call(server, { ...guestToken, action: 'owner-boost', enabled: false })).status).toBe(409);
  });

  it('runs a two-driver lobby, shares the lights deadline, and relays car state through the HTTP handler', async () => {
    let time = 1000;
    const server = createMultiplayerServer('dist', createRooms(() => time));
    const { body: host, status } = await call(server, { action: 'host', name: 'GT Driver', laps: 4 });
    expect(status).toBe(200);
    const owner = { code: host.code, token: host.token };
    expect((await call(server, { ...owner, action: 'start' })).status).toBe(409);

    const { body: guest } = await call(server, { action: 'join', name: 'Guest <2>', code: host.code });
    const peer = { code: guest.code, token: guest.token };
    expect(guest.players.map((player) => player.name)).toEqual(['GT Driver', 'Guest 2']);
    expect(guest.players.map((player) => player.slot)).toEqual([0, 1]);
    expect((await call(server, { ...peer, action: 'start' })).status).toBe(403);

    const { body: started } = await call(server, { ...owner, action: 'start' });
    expect(started.preparing).toBe(true);
    expect(started.startAt).toBeNull();
    expect(started.laps).toBe(4);
    expect((await call(server, { action: 'join', code: host.code })).status).toBe(409);
    expect((await call(server, { ...owner, action: 'sync', ready: true })).body.startAt).toBeNull();
    time = 16_000;
    const { body: ready } = await call(server, { ...peer, action: 'sync', ready: true });
    expect(ready.startAt).toBe(22_500);
    expect((await call(server, { ...owner, action: 'sync' })).body.startAt).toBe(ready.startAt);
    time = 23_000;
    const moving = { ...samplePose, engine: [0.8, 0.05, 520, 1], brakeTemps: [680, 640, 470, 465] };
    await call(server, { ...peer, action: 'sync', pose: moving });
    const { body: frame } = await call(server, { ...owner, action: 'sync' });
    expect(frame.startAt).toBe(ready.startAt);
    expect(frame.players.find((player) => player.id === guest.self)).toMatchObject({ pose: moving, updatedAt: time });
    expect((await call(server, { ...peer, action: 'sync', pose: { ...samplePose, crush: [99] } })).status).toBe(400);
    expect((await call(server, { ...peer, action: 'sync', pose: { ...samplePose, engine: [1, 2, 520, 1] } })).status).toBe(400);
    expect((await call(server, { ...peer, action: 'sync', pose: { ...samplePose, velocity: [900, 0, 0] } })).status).toBe(400);
    time += 500;
    await call(server, { ...peer, action: 'sync', pose: { ...samplePose, lap: 5 } });
    time += 200;
    const { body: classified } = await call(server, { ...peer, action: 'sync', pose: { ...samplePose, lap: 5 } });
    const unclassified = classified.players.find((player) => player.id === guest.self);
    expect(unclassified.finishedAt).toBeUndefined();
    expect(unclassified.pose.lap).toBe(1);
    await call(server, { ...owner, action: 'leave' });
    expect((await call(server, { ...peer, action: 'sync' })).body.host).toBe(guest.self);
    time += 13000;
    expect((await call(server, { ...peer, action: 'sync' })).status).toBe(404);
  });

  it('scores ordered sectors, a pit crossing and a single finish despite repeated lap claims', () => {
    let time = 0;
    const rooms = createRooms(() => time);
    const host = rooms({ action: 'host', laps: 2, circuitId: 'red-bull-ring' });
    const guest = rooms({ action: 'join', code: host.code });
    const sync = (player, fields = {}) => rooms({ code: host.code, token: player.token, action: 'sync', ...fields });
    rooms({ code: host.code, token: host.token, action: 'start' });
    sync(host, { ready: true });
    time = sync(guest, { ready: true }).startAt;
    function move(trackS, raceS = trackS, elapsed = 5000) {
      time += elapsed;
      sync(guest);
      return sync(host, { pose: { ...samplePose, trackS, raceS, lap: 3, crossed: true } })
        .players.find(player => player.id === host.self);
    }
    expect(move(5).pose.lap).toBe(1);
    move(4314);
    expect(move(6).pose.lap).toBe(1);
    for (const station of [600, 1200, 1800, 2400, 3000, 3600, 4200]) move(station);
    expect(move(4300, 5).pose.lap).toBe(2);
    expect(move(2000, 5).finishedAt).toBeUndefined();
    for (const station of [600, 1200, 1800, 2400, 3000, 3600, 4200]) move(station);
    const finish = move(10).finishedAt;
    expect(finish).toBe(time);
    expect(move(20, 20, 100).finishedAt).toBe(finish);
  });

  it('drops duplicate and reordered pose uploads before they affect either player', async () => {
    let time = 1000;
    const server = createMultiplayerServer('dist', createRooms(() => time));
    const { body: host } = await call(server, { action: 'host', category: 'gt' });
    const { body: guest } = await call(server, { action: 'join', code: host.code });
    const own = { token: host.token, code: host.code };
    const peer = { token: guest.token, code: host.code };
    await call(server, { ...own, action: 'start' });
    await call(server, { ...own, action: 'sync', ready: true });
    const { body: armed } = await call(server, { ...peer, action: 'sync', ready: true });
    time = armed.startAt + 10;
    const { body: first } = await call(server, { ...own, action: 'sync', sequence: 12, pose: samplePose });
    time += 95;
    for (const sequence of [11, 12]) {
      await call(server, { ...own, action: 'sync', sequence, pose: { ...samplePose, trackS: 2500, lap: 4 } });
    }
    const { body: state } = await call(server, { ...peer, action: 'sync' });
    expect(state.revision).toBeGreaterThan(first.revision);
    expect(state.players.find(driver => driver.id === host.self)).toMatchObject({ sequence: 12, updatedAt: time - 95, pose: { trackS: 1450, lap: 1 } });
    expect(state.players.find(driver => driver.id === host.self).finishedAt).toBeUndefined();
  });

  it('serves pre-compressed gzip assets and immutable cache headers when available', async () => {
    const root = mkdtempSync(join(tmpdir(), 'limitline-static-'));
    try {
      mkdirSync(join(root, 'assets'), { recursive: true });
      const raw = Buffer.from('console.log("hello limitline ");\n'.repeat(20));
      const gz = gzipSync(raw);
      writeFileSync(join(root, 'index.html'), '<html></html>');
      writeFileSync(join(root, 'assets', 'app-Ab12Cd34.js'), raw);
      writeFileSync(join(root, 'assets', 'app-Ab12Cd34.js.gz'), gz);

      const server = createMultiplayerServer(root);
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const fetchRaw = (url, headers = {}) => new Promise((resolve, reject) => {
        httpGet(url, { headers }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) }));
        }).on('error', reject);
      });
      try {
        const port = server.address().port;
        const assetRes = await fetchRaw(`http://127.0.0.1:${port}/assets/app-Ab12Cd34.js`, { 'Accept-Encoding': 'gzip' });
        expect(assetRes.status).toBe(200);
        expect(assetRes.headers['content-encoding']).toBe('gzip');
        expect(assetRes.headers['content-length']).toBe(String(gz.length));
        expect(assetRes.headers['cache-control']).toBe('public, max-age=31536000, immutable');
        expect(assetRes.body.equals(gz)).toBe(true);

        const htmlRes = await fetchRaw(`http://127.0.0.1:${port}/`);
        expect(htmlRes.headers['cache-control']).toBe('no-cache');
        expect(htmlRes.headers['content-encoding']).toBeUndefined();
      } finally {
        await new Promise((resolve) => server.close(resolve));
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('multiplayer race selection', () => {
  it.each(['red-bull-ring', 'albert-park', 'buddh'])(
    'shares %s and locks mixed GT3 choices on the grid', async circuitId => {
      const server = createMultiplayerServer('dist', createRooms(() => 1000));
      const { status, body: host } = await call(server, {
        action: 'host', category: 'gt', circuitId, carId: 'porsche-992-gt3-r', laps: 2, timeOfDay: 'night', wetness: 0.78,
      });
      expect(status).toBe(200);
      const { body: guest } = await call(server, { action: 'join', code: host.code, timeOfDay: 'daylight', carId: 'unknown-car' });
      expect(guest).toMatchObject({ category: 'gt', circuitId, laps: 2, timeOfDay: 'night', wetness: 0.78 });
      expect(guest.players.map(player => player.carId)).toEqual(['porsche-992-gt3-r', 'porsche-992-gt3-r']);
      const peer = { code: guest.code, token: guest.token };
      expect((await call(server, { ...peer, action: 'car', carId: 'unknown-car' })).status).toBe(400);
      expect((await call(server, { ...peer, action: 'car', carId: 'bmw-m4-gt3-evo' })).status).toBe(200);
      const owner = { code: host.code, token: host.token };
      const { body: start } = await call(server, { ...owner, action: 'start' });
      expect(start.players.map(player => player.carId)).toEqual(['porsche-992-gt3-r', 'bmw-m4-gt3-evo']);
      expect((await call(server, { ...peer, action: 'car', carId: 'gt-r' })).status).toBe(409);
      await call(server, { ...owner, action: 'sync', ready: true });
      await call(server, { ...peer, action: 'sync', ready: true });
      const pose = { ...samplePose, crush: [20, 0, 0, 0, 0, 0, 10, 0, 0, 0], rpm: 5200, tyre: 'wet', travel: [0.03, 0, 0.05, 0.04],
        contacts: 13, slip: [0.2, 0.3, 0.85, 0.8], slipWork: [30, 20, 6000, 5000], raceS: 1500, steerAngle: 0.04,
        limiter: true, bottoming: false };
      const { body: frame } = await call(server, { ...peer, action: 'sync', pose });
      expect(frame.players.find(player => player.id === guest.self).pose).toEqual(pose);
      expect((await call(server, { ...peer, action: 'sync', pose: { ...pose, gear: 8 } })).status).toBe(400);
      expect((await call(server, { ...peer, action: 'sync', pose: { ...pose, slipWork: [0, -1, 0, 0] } })).status).toBe(400);
    },
  );

  it('rejects unknown race rules when hosting', async () => {
    const server = createMultiplayerServer('dist', createRooms());
    for (const options of [
      { category: 'unknown' }, { category: 'formula' }, { category: ['gt'] }, { circuitId: 'old-layout' },
      { timeOfDay: 'invalid' }, { wetness: 2 },
    ]) expect((await call(server, { action: 'host', ...options })).status).toBe(400);
  });

  it('cancels loading instead of launching a solo race when slow joiners time out', async () => {
    let time = 1000;
    const server = createMultiplayerServer('dist', createRooms(() => time));
    const { body: host } = await call(server, { action: 'host', name: 'Host' });
    const { body: guest } = await call(server, { action: 'join', code: host.code, name: 'Guest' });
    const owner = { code: host.code, token: host.token };
    await call(server, { ...owner, action: 'start' });
    await call(server, { ...owner, action: 'sync', ready: true });
    expect(guest.self).toBeDefined();
    time += 23_000;
    await call(server, { ...owner, action: 'sync', ready: true });
    time += 23_000;
    const { body: synced } = await call(server, { ...owner, action: 'sync', ready: true });
    expect(synced.players).toHaveLength(1);
    expect(synced.preparing).toBe(false);
    expect(synced.startAt).toBeNull();
  });
});
