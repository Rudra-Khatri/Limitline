import { createHash, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { createReadStream, readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { extname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const { WebSocketServer } = await import('ws').catch(error => {
  if (error.code !== 'ERR_MODULE_NOT_FOUND') throw error;
  return {};
});
const catalog = JSON.parse(readFileSync(new URL('./roomCatalog.json', import.meta.url), 'utf8'));
const TYRES = ['soft', 'medium', 'hard', 'inter', 'wet'];
const MAX_ROOMS = 96;
const MAX_DRIVERS = 8;
const PLAYER_TIMEOUT = 12000;
const LOADING_TIMEOUT = 45000;
const MAX_PREPARATION_MS = 90000;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const LIVE_FRAME_MS = 1000 / 30;
const LIVE_HEARTBEAT_MS = 500;

function reject(message, status = 400) {
  throw Object.assign(new Error(message), { status });
}

function bounded(n, min, max) {
  return typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
}

function tuple(value, length, max) {
  return Array.isArray(value) && value.length === length && value.every((n) => bounded(n, -max, max));
}

function validatePose(pose, room) {
  if (!pose || !tuple(pose.position, 3, 8000) || !tuple(pose.orientation, 4, 1.01) ||
      !bounded(Math.hypot(...pose.orientation), 0.95, 1.05) || !tuple(pose.velocity, 3, 150) ||
      !bounded(pose.yaw, -18, 18) || !bounded(pose.steer, -1, 1) ||
      !bounded(pose.rpm, 0, 17000) || !bounded(pose.throttle, 0, 1) ||
      !bounded(pose.brake, 0, 1) || !Number.isInteger(pose.gear) || !bounded(pose.gear, -1, 6) ||
      !bounded(pose.trackS, 0, 7500) || !bounded(pose.offset, -300, 300) ||
      !Number.isInteger(pose.lap) || !bounded(pose.lap, 1, room.laps + 1) ||
      typeof pose.crossed !== 'boolean' ||
      !tuple(pose.wheels, 4, 550)) reject('Invalid car state.');
  const { position, orientation, velocity, yaw, steer, rpm, throttle, brake, gear,
    trackS, raceS, offset, lap, crossed, wheels, travel, slip, contacts, tyre, limiter, bottoming, slipWork, steerAngle,
    engine, brakeTemps, crush, penalty } = pose;
  if ((raceS !== undefined && !bounded(raceS, 0, 7500)) ||
      (travel !== undefined && !tuple(travel, 4, 0.15)) ||
      (slip !== undefined && !tuple(slip, 4, 2)) ||
      (contacts !== undefined && (!Number.isInteger(contacts) || !bounded(contacts, 0, 15))) ||
      (steerAngle !== undefined && !bounded(steerAngle, -0.75, 0.75)) ||
      (slipWork !== undefined && (!Array.isArray(slipWork) || slipWork.length !== 4 ||
        !slipWork.every(work => bounded(work, 0, 120000)))) ||
      (tyre !== undefined && !TYRES.includes(tyre)) ||
      (limiter !== undefined && typeof limiter !== 'boolean') ||
      (bottoming !== undefined && typeof bottoming !== 'boolean') ||
      (engine !== undefined && (!Array.isArray(engine) || engine.length !== 4 ||
        !bounded(engine[0], 0, 1) || !bounded(engine[1], 0, 1) ||
        !bounded(engine[2], -2000, 2000) || !bounded(engine[3], 0, 1))) ||
      (crush !== undefined && (!Array.isArray(crush) || crush.length !== 10 ||
        !crush.every(v => Number.isInteger(v) && bounded(v, 0, 32)))) ||
      (brakeTemps !== undefined && (!Array.isArray(brakeTemps) || brakeTemps.length !== 4 ||
        !brakeTemps.every(temp => bounded(temp, 0, 1300)))) ||
      (penalty !== undefined && !bounded(penalty, 0, 300))) reject('Invalid car state.');
  return { position, orientation, velocity, yaw, steer, rpm, throttle, brake, gear,
    trackS, raceS, offset, lap, crossed, wheels,
    travel, slip, contacts, tyre, limiter, bottoming, slipWork, steerAngle, engine, brakeTemps, crush,
    ...(penalty !== undefined ? { penalty } : {}) };
}

// The renderer can interpolate every valid pose. Classification uses only plausible
// station changes and ordered timing gates, independent of the client's lap count.
function scorePose(room, player, pose, time) {
  const { lengthM: length, s1, s2 } = catalog.timing[room.circuitId];
  const grid = -14 - player.slot * 8;
  const clock = player.clock ??= {
    station: length + grid, turns: -1, progress: grid, lap: 1, gate: 0,
    time: room.startAt, allowance: 60,
  };
  if (time < room.startAt || player.finishedAt !== undefined) return;
  const station = pose.raceS ?? pose.trackS;
  // The surveyed lengths differ slightly from the interpolated centre lines.
  if (station > length + 15 || pose.trackS > length + 15) return;
  if (Math.abs(station - pose.trackS) > 1) {
    // Pit station remapping is confined to the stretch around start/finish.
    const nearPits = s => s < 1000 || s > length - 1000;
    if (!nearPits(station) || !nearPits(pose.trackS)) return;
    const gap = Math.abs(station - pose.trackS);
    if (Math.min(gap, Math.abs(length - gap)) > 350) return;
  }
  const step = station - clock.station;
  const turns = clock.turns + (step < -length / 2 ? 1 : step > length / 2 ? -1 : 0);
  const distance = turns * length + station;
  const change = distance - clock.progress;
  // Allow jitter and short network gaps without granting fresh slack per packet.
  const budget = Math.min(1600, clock.allowance + Math.max(0, time - clock.time) * 0.15);
  if (Math.abs(change) > budget) return;
  clock.allowance = Math.min(60, budget - Math.abs(change));
  clock.station = station;
  clock.turns = turns;
  clock.time = time;
  // Only a wrap advances the line gate. This avoids early finishes where
  // the physical spline extends a few metres beyond the advertised distance.
  if (turns === 0 && clock.gate === 0) clock.gate = 1;
  if (turns === clock.lap - 1) {
    if (clock.gate === 1 && station >= s1) clock.gate = 2;
    if (clock.gate === 2 && station >= s2) clock.gate = 3;
  }
  if (clock.gate === 3 && turns === clock.lap) {
    clock.lap++;
    clock.gate = 1;
    if (clock.lap > room.laps) player.finishedAt = time;
  }
  clock.progress = distance;
}

export function createRooms(now = Date.now, ownerKeyHash = process.env.LIMITLINE_OWNER_KEY_HASH) {
  const rooms = new Map();
  let revision = 0;
  let nextLivePrune = 0;
  const ownerDigest = /^[a-f0-9]{64}$/.test(ownerKeyHash ?? '') ? Buffer.from(ownerKeyHash, 'hex') : null;

  function prune(time) {
    for (const [code, room] of rooms) {
      for (const [token, player] of room.players) {
        const timeout = room.preparing && (room.startAt === null || time < room.startAt) ? LOADING_TIMEOUT : PLAYER_TIMEOUT;
        const missedGrid = room.preparing && room.startAt === null && !player.ready &&
          time - room.preparedAt > MAX_PREPARATION_MS;
        if (time - player.seen > timeout || missedGrid) {
          room.players.delete(token);
          room.frame++;
        }
      }
      if (room.players.size === 0) rooms.delete(code);
      else {
        if (room.preparing && room.startAt === null && room.players.size < 2) {
          // Never auto-launch a solo multiplayer race if slow joiners timed out during load.
          room.preparing = false;
          room.preparedAt = 0;
          for (const driver of room.players.values()) driver.ready = false;
          room.frame++;
        }
        if (![...room.players.values()].some((player) => player.id === room.host)) {
          room.host = room.players.values().next().value.id;
        }
      }
    }
  }

  function addDriver(room, input, time) {
    const allowed = catalog.cars[room.category];
    const carId = allowed.includes(input.carId) ? input.carId : room.defaultCarId;
    if (room.players.size >= MAX_DRIVERS) reject('This room is full.', 409);
    const used = new Set([...room.players.values()].map((player) => player.slot));
    let slot = 0;
    while (used.has(slot)) slot++;
    const token = randomBytes(18).toString('hex');
    const name = typeof input.name === 'string' ? input.name.trim().replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 20) : '';
    const player = { id: randomBytes(7).toString('hex'), name: name || `Driver ${slot + 1}`, slot, carId, seen: time, ready: false };
    room.players.set(token, player);
    return { player, token };
  }

  function view(room, player, time) {
    const players = [...room.players.values()].map(({ id, name, slot, carId, pose, updatedAt, finishedAt, ownerBoost, sequence, clock }) =>
      ({ id, name, slot, carId, pose, updatedAt, finishedAt, ownerBoost, sequence, progressM: clock?.progress }));
    return {
      code: room.code, self: player.id, host: room.host, laps: room.laps,
      category: room.category, circuitId: room.circuitId, wetness: room.wetness, timeOfDay: room.timeOfDay, assisted: room.assisted,
      preparing: room.preparing, startAt: room.startAt, now: time, revision: ++revision, players,
      ownerAccess: player.ownerAccess === true ? true : undefined,
    };
  }

  function updatePose(room, player, pose, sequence, time) {
    if (room.startAt === null || pose === undefined) return;
    if (sequence !== undefined && (!Number.isSafeInteger(sequence) || sequence <= 0)) reject('Invalid pose sequence.');
    if (player.sequence !== undefined && (sequence === undefined || sequence <= player.sequence)) return;
    player.pose = validatePose(pose, room);
    scorePose(room, player, player.pose, time);
    player.pose.lap = player.clock.lap;
    player.pose.crossed = player.clock.gate !== 0;
    player.sequence = sequence;
    player.updatedAt = time;
    room.frame++;
  }

  function handle(input) {
    if (!input || typeof input !== 'object') reject('Invalid room request.');
    const time = now();
    prune(time);
    if (input.action === 'host') {
      if (rooms.size >= MAX_ROOMS) reject('All room slots are in use.', 503);
      let code;
      do {
        code = Array.from({ length: 5 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
      } while (rooms.has(code));
      const laps = Number.isInteger(input.laps) && bounded(input.laps, 2, 6) ? input.laps : 3;
      const category = input.category ?? 'gt';
      const circuitId = input.circuitId ?? 'red-bull-ring';
      const wetness = input.wetness ?? 0;
      const timeOfDay = input.timeOfDay ?? 'daylight';
      if (!['daylight', 'golden-hour', 'night'].includes(timeOfDay)) reject('Invalid time of day.');
      if (typeof category !== 'string' || !Object.hasOwn(catalog.cars, category)) reject('Select a supported car class.');
      if (!catalog.circuits.includes(circuitId)) reject('Select a supported circuit.');
      if (!bounded(wetness, 0, 1)) reject('Invalid track conditions.');
      const classCars = catalog.cars[category];
      if (input.carId !== undefined && !classCars.includes(input.carId)) reject('Select a car in the room class.');
      const assisted = input.assisted === true;
      const room = { code, laps, category, circuitId, wetness, timeOfDay, assisted, defaultCarId: input.carId ?? classCars[0],
        players: new Map(), host: '', preparing: false, preparedAt: 0, startAt: null, frame: 0 };
      const { player, token } = addDriver(room, input, time);
      room.host = player.id;
      rooms.set(code, room);
      return { ...view(room, player, time), token };
    }

    const room = rooms.get(input.code);
    if (!room) reject('Room not found. Check the code or ask the host to create a room.', 404);
    if (input.action === 'join') {
      if (room.preparing) reject('This race has already started loading.', 409);
      const { player, token } = addDriver(room, input, time);
      return { ...view(room, player, time), token };
    }

    const player = room.players.get(input.token);
    if (!player) reject('Your connection to the room expired.', 403);
    player.seen = time;
    if (input.action === 'leave') {
      room.players.delete(input.token);
      room.frame++;
      prune(time);
      return {};
    }
    if (input.action === 'start') {
      if (player.id !== room.host) reject('Only the room host can start the race.', 403);
      if (room.players.size < 2) reject('Wait for at least one other driver.', 409);
      if (!room.preparing) {
        room.preparing = true;
        room.preparedAt = time;
      }
    } else if (input.action === 'car') {
      if (room.preparing) reject('Car selection is locked for this race.', 409);
      if (!catalog.cars[room.category].includes(input.carId)) reject('Select a car in the room class.');
      player.carId = input.carId;
    } else if (input.action === 'owner-unlock') {
      if (!room.assisted || room.preparing) reject('Owner access requires an assisted GT3 lobby.', 409);
      if (!ownerDigest || typeof input.key !== 'string' || !/^[a-f0-9]{64}$/.test(input.key) ||
          !timingSafeEqual(createHash('sha256').update(input.key).digest(), ownerDigest)) {
        reject('Owner key rejected.', 403);
      }
      if ([...room.players.values()].some(driver => driver !== player && driver.ownerAccess)) {
        reject('Owner access is already assigned in this lobby.', 409);
      }
      player.ownerAccess = true;
    } else if (input.action === 'owner-boost') {
      if (!player.ownerAccess) reject('Owner access is required.', 403);
      if (!room.assisted || room.preparing) reject('The boost requires an assisted GT3 lobby.', 409);
      if (typeof input.enabled !== 'boolean') reject('Invalid boost setting.');
      player.ownerBoost = input.enabled;
    } else if (input.action === 'sync') {
      if (room.preparing && room.startAt === null && input.ready === true) player.ready = true;
      updatePose(room, player, input.pose, input.sequence, time);
    } else reject('Unknown room action.');
    if (room.preparing && room.startAt === null && room.players.size >= 2 && [...room.players.values()].every(driver => driver.ready)) {
      room.startAt = time + 6500;
    }
    return view(room, player, time);
  }

  handle.openLive = (code, token) => {
    prune(now());
    const room = rooms.get(code);
    const player = room?.players.get(token);
    if (!player || room.startAt === null) return null;
    return {
      get active() { return room.players.get(token) === player && now() - player.seen <= PLAYER_TIMEOUT; },
      get frame() { return room.frame; },
      snapshot() {
        const time = now();
        if (time >= nextLivePrune) {
          prune(time);
          nextLivePrune = time + LIVE_HEARTBEAT_MS;
        }
        return view(room, player, time);
      },
      receive(pose, sequence) {
        const time = now();
        player.seen = time;
        updatePose(room, player, pose, sequence, time);
      },
    };
  };
  return handle;
}

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2', '.glb': 'model/gltf-binary', '.webp': 'image/webp',
  '.wasm': 'application/wasm', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.ogg': 'audio/ogg',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.md': 'text/plain; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
};

function reply(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(data));
}

export function createMultiplayerServer(root, rooms = createRooms()) {
  const directory = resolve(root);
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname === '/multiplayer') {
        if (request.method !== 'POST' || !request.headers['content-type']?.startsWith('application/json')) {
          return reply(response, 405, { error: 'Use the multiplayer menu to connect.' });
        }
        let bytes = 0;
        const chunks = [];
        for await (const chunk of request) {
          bytes += chunk.length;
          if (bytes > 4096) return reply(response, 413, { error: 'Room request too large.' });
          chunks.push(chunk);
        }
        let input;
        try { input = JSON.parse(Buffer.concat(chunks).toString()); }
        catch { return reply(response, 400, { error: 'Invalid room request.' }); }
        return reply(response, 200, rooms(input));
      }

      if (!['GET', 'HEAD'].includes(request.method)) return reply(response, 405, { error: 'Unsupported method.' });
      const path = resolve(directory, '.' + decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname));
      const remainder = relative(directory, path);
      if (!remainder || remainder === '..' || remainder.startsWith('..' + sep)) return reply(response, 404, { error: 'Not found.' });
      const file = await stat(path);
      if (!file.isFile()) return reply(response, 404, { error: 'Not found.' });
      const acceptsGzip = /\bgzip\b/i.test(request.headers['accept-encoding'] ?? '');
      let servePath = path;
      let serveSize = file.size;
      let gzipped = false;
      if (acceptsGzip) {
        try {
          const gz = await stat(path + '.gz');
          if (gz.isFile() && gz.size < file.size) {
            servePath = path + '.gz';
            serveSize = gz.size;
            gzipped = true;
          }
        } catch {}
      }
      const isAsset = path.includes(sep + 'assets' + sep);
      const isHashedBundle = isAsset && /-[A-Za-z0-9_-]{8}\.(?:js|css)$/.test(path);
      const headers = {
        'Content-Type': CONTENT_TYPES[extname(path)] ?? 'application/octet-stream',
        'Content-Length': serveSize,
        'Cache-Control': isHashedBundle
          ? 'public, max-age=31536000, immutable'
          : isAsset
            ? 'public, max-age=86400'
            : 'no-cache',
        'Vary': 'Accept-Encoding',
        'X-Content-Type-Options': 'nosniff',
      };
      if (gzipped) headers['Content-Encoding'] = 'gzip';
      response.writeHead(200, headers);
      if (request.method === 'HEAD') response.end();
      else createReadStream(servePath).on('error', () => response.destroy()).pipe(response);
    } catch (error) {
      if (response.headersSent) return response.destroy();
      const status = error.status ?? (error.code === 'ENOENT' || error.code === 'ENOTDIR' ? 404 : 400);
      return reply(response, status, { error: error.status ? error.message : status === 404 ? 'Not found.' : 'Invalid request.' });
    }
  });
  if (WebSocketServer && rooms.openLive) attachRaceSockets(server, rooms.openLive);
  return server;
}

function attachRaceSockets(server, openLive) {
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
  const drivers = new Map();
  let timer;
  const send = (socket, data) => {
    if (socket.readyState !== 1 || socket.bufferedAmount > 32768) return false;
    socket.send(JSON.stringify(data));
    return true;
  };
  const tick = () => {
    const now = Date.now();
    for (const [socket, peer] of drivers) {
      if (!peer.session.active) { socket.close(1008, 'Room expired'); continue; }
      if (peer.frame === peer.session.frame && now - peer.sentAt < LIVE_HEARTBEAT_MS) continue;
      if (send(socket, { state: peer.session.snapshot() })) {
        peer.frame = peer.session.frame;
        peer.sentAt = now;
      }
    }
  };

  server.on('upgrade', (request, socket, head) => {
    if (request.url !== '/multiplayer/live' || sockets.clients.size >= 64) { socket.destroy(); return; }
    socket.setNoDelay(true);
    sockets.handleUpgrade(request, socket, head, ws => {
      const authTimeout = setTimeout(() => ws.close(1008, 'Room authentication required'), 3000);
      ws.on('close', () => {
        clearTimeout(authTimeout);
        drivers.delete(ws);
        if (!drivers.size) { clearInterval(timer); timer = undefined; }
      });
      ws.on('error', () => ws.terminate());
      ws.on('message', (bytes, binary) => {
        try {
          if (binary) throw new Error('Invalid message');
          const input = JSON.parse(bytes.toString());
          const now = Date.now();
          const peer = drivers.get(ws);
          if (!peer) {
            const session = openLive(input.code, input.token);
            if (!session) { ws.close(1008, 'Room authentication rejected'); return; }
            clearTimeout(authTimeout);
            session.receive();
            drivers.set(ws, { session, frame: session.frame, sentAt: now, receivedAt: 0, clockAt: now });
            send(ws, { state: session.snapshot(), echo: input.ping });
            timer ??= setInterval(tick, LIVE_FRAME_MS);
          } else {
            if (!peer.session.active) { ws.close(1008, 'Room expired'); return; }
            if (now - peer.receivedAt < 15) return;
            peer.receivedAt = now;
            peer.session.receive(input.pose, input.sequence);
            if (typeof input.ping === 'number' && now - peer.clockAt >= 1000) {
              peer.clockAt = now;
              send(ws, { echo: input.ping, now });
            }
          }
        } catch {
          ws.close(1008, 'Invalid race data');
        }
      });
    });
  });
  server.on('close', () => { clearInterval(timer); sockets.close(); });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = (name, fallback) => args.includes(name) ? args[args.indexOf(name) + 1] : fallback;
  const port = Number(option('--port', process.env.PORT ?? 4173));
  const host = option('--host', '0.0.0.0');
  const root = resolve(option('--root', 'dist'));
  try { await stat(resolve(root, 'index.html')); }
  catch {
    console.error('The production build is missing. Run npm run build first.');
    process.exit(1);
  }
  const server = createMultiplayerServer(root);
  server.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
  server.listen(port, host, () => {
    const boundPort = server.address().port;
    console.log(`LIMITLINE multiplayer: http://localhost:${boundPort}/`);
    if (host === '0.0.0.0') {
      for (const addresses of Object.values(networkInterfaces())) {
        for (const address of addresses ?? []) {
          if (!address.internal && address.family === 'IPv4') console.log(`LAN: http://${address.address}:${boundPort}/`);
        }
      }
    }
  });
}
