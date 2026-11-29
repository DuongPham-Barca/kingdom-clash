import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { execFileSync, spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { delimiter, join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { io } from 'socket.io-client';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const database = `kc_mock_flow_${randomBytes(8).toString('hex')}`;
const adminToken = randomBytes(32).toString('hex');
const timeout = 5000;
let server;
let baseUrl;
let socket;
let databaseCreated = false;

function compose(...args) {
  return execFileSync('docker', ['compose', ...args], { cwd: root, encoding: 'utf8', timeout: 15_000 });
}

function buildServer() {
  const cargoHome = process.env.CARGO_HOME || join(homedir(), '.cargo');
  const cargoBin = join(cargoHome, 'bin');
  const path = [process.env.PATH, cargoBin].filter(Boolean).join(delimiter);
  let output;
  try {
    output = execFileSync('cargo', ['build', '-p', 'kingdom-server', '--message-format=json'], {
      cwd: root,
      env: { ...process.env, PATH: path },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    });
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    throw new Error(`Không tìm thấy Cargo trong PATH hoặc ${cargoBin}. Hãy cài Rust trong WSL hoặc kiểm tra CARGO_HOME.`);
  }
  const artifacts = output.trim().split('\n').map(line => JSON.parse(line));
  const binary = artifacts.find(item => item.target?.name === 'kingdom-server' && item.executable)?.executable;
  assert.ok(binary, 'Cargo không trả đường dẫn binary kingdom-server');
  return binary;
}

async function startServer(binary, dbPort, bind) {
  server = spawn(binary, [], {
    cwd: root,
    env: {
      ...process.env,
      KC_BIND: bind,
      KC_DEV_MODE: 'true',
      KC_DEV_MATCH_TICKS: '1800',
      KC_DATABASE_URL: `postgres://kingdom:kingdom_dev@127.0.0.1:${dbPort}/${database}`,
      KC_ADMIN_TOKEN: adminToken,
      KC_CORS_ORIGIN: 'http://localhost:5173',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: server.stdout });
  const deadline = setTimeout(() => lines.close(), 15_000);
  let spawnError;
  server.once('error', error => {
    spawnError = error;
    lines.close();
  });
  try {
    for await (const line of lines) {
      const address = /^kingdom-server listening on http:\/\/(127\.0\.0\.1:\d+) /.exec(line)?.[1];
      if (address) return address;
    }
    throw spawnError ?? new Error('Rust test không mở cổng. Xem log server ở trên.');
  } finally {
    clearTimeout(deadline);
    lines.close();
  }
}

async function stopServer() {
  if (!server?.pid || server.exitCode !== null || server.signalCode !== null) return;
  const stopped = once(server, 'exit');
  server.kill();
  const forceStop = setTimeout(() => server.kill('SIGKILL'), 3000);
  try {
    await stopped;
  } finally {
    clearTimeout(forceStop);
  }
}

async function request(path, { admin = false, method = 'GET', body, status = 200 } = {}) {
  const headers = {};
  if (admin) headers.authorization = `Bearer ${adminToken}`;
  if (body) headers['content-type'] = 'application/json';
  const response = await fetch(`${baseUrl}${path}`, {
    method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(timeout),
  });
  assert.equal(response.status, status, `${method} ${path} trả HTTP ${response.status}`);
  if (response.headers.get('content-type')?.includes('application/json')) return response.json();
  await response.text();
}

function comment(eventId, viewer, text) {
  return { version: 1, event_id: eventId, user_id: viewer, kind: 'comment', comment: text };
}

function gift(eventId, viewer, count, giftId = '5655') {
  return { version: 1, event_id: eventId, user_id: viewer, kind: 'gift', gift_id: giftId, count };
}

async function expectEvent(body, status, reason) {
  const result = await request('/api/dev/events', { method: 'POST', body });
  assert.deepEqual(result, { version: 1, status, reason }, `Sự kiện ${body.event_id}`);
}

function waitForSocket(event, test = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error(`Socket.IO không nhận được ${event} mong đợi trong ${timeout}ms`));
    }, timeout);
    function listener(value) {
      if (!test(value)) return;
      clearTimeout(timer);
      socket.off(event, listener);
      resolve(value);
    }
    socket.on(event, listener);
  });
}

function expectNewSoldiers(before, after, team, count) {
  assert.equal(after.length, before.length + count, 'Tổng số quân thay đổi sai');
  const priorIds = new Set(before.map(unit => unit.id));
  const newUnits = after.filter(unit => !priorIds.has(unit.id));
  assert.equal(newUnits.length, count, 'Số lính mới không đúng số quà');
  assert.equal(new Set(newUnits.map(unit => unit.id)).size, count, 'ID lính mới bị trùng');
  for (const { team: unitTeam, lane, kind } of newUnits) {
    assert.deepEqual({ team: unitTeam, lane, kind }, { team, lane: 'middle', kind: 'soldier' });
  }
}

async function runScenario(binary, dbPort) {
  const address = await startServer(binary, dbPort, '127.0.0.1:0');
  baseUrl = `http://${address}`;
  await request('/api/admin/pause', { admin: true, method: 'POST', status: 204 });
  const initial = await request('/api/matches/current');
  assert.equal(initial.paused, true);
  const baseline = initial.match_state.units;

  socket = io(baseUrl, {
    transports: ['websocket'], autoConnect: false, timeout,
    reconnectionDelay: 100, reconnectionDelayMax: 300, randomizationFactor: 0,
  });
  const initialPacket = waitForSocket('match.snapshot.v1');
  socket.connect();
  assert.deepEqual(await initialPacket, initial, 'Snapshot ban đầu qua Socket.IO khác HTTP');
  const giftNotices = [];
  socket.on('match.gift.v1', notice => giftNotices.push(notice));

  const redGift = gift('red-gift', 'viewer-red', 2);
  const blueGift = gift('blue-gift', 'viewer-blue', 1);
  await expectEvent(gift('no-team', 'viewer-red', 1), 'ignored', 'team_required');
  await expectEvent(comment('red-team', 'viewer-red', '#red'), 'accepted', 'team_selected');
  await expectEvent(comment('blue-team', 'viewer-blue', '#blue'), 'accepted', 'team_selected');
  await expectEvent(gift('unknown-gift', 'viewer-red', 1, 'gift-not-configured'), 'ignored', 'unknown_gift');
  const afterComments = await request('/api/matches/current');
  assert.deepEqual(afterComments, initial, 'Chọn phe hoặc quà bị bỏ qua làm thay đổi trận');
  console.log('OK: bình luận chọn hai phe, từ chối quà thiếu phe và quà chưa cấu hình');

  const [redNotice] = await Promise.all([
    waitForSocket('match.gift.v1', notice => notice.team === 'red'),
    expectEvent(redGift, 'accepted', 'gift_applied'),
  ]);
  assert.deepEqual(redNotice, {
    version: 1, round: initial.match_state.round, team: 'red', gift_id: '5655', count: 2,
  }, 'Thông báo quà gửi đến màn phát phải có đúng phe và số lượng, không kèm mã người xem');
  const afterRed = await request('/api/matches/current');
  expectNewSoldiers(baseline, afterRed.match_state.units, 'red', 2);
  await expectEvent(blueGift, 'accepted', 'gift_applied');
  const finalPacket = await waitForSocket('match.snapshot.v1', packet => {
    return packet?.match_state?.units?.length > afterRed.match_state.units.length;
  });
  expectNewSoldiers(afterRed.match_state.units, finalPacket.match_state.units, 'blue', 1);
  assert.deepEqual(finalPacket, await request('/api/matches/current'));
  console.log('OK: quà mẫu tạo 2 lính đỏ và 1 lính xanh ở trung lộ, snapshot tới client');

  await expectEvent(redGift, 'ignored', 'duplicate_event');
  assert.deepEqual(await request('/api/matches/current'), finalPacket, 'Quà trùng đã thay đổi trận');

  await Promise.all([waitForSocket('disconnect'), stopServer()]);
  await startServer(binary, dbPort, address);
  assert.deepEqual(await waitForSocket('match.snapshot.v1'), finalPacket, 'Client không nhận lại cùng trạng thái sau restart');
  await expectEvent(redGift, 'ignored', 'duplicate_event');
  assert.deepEqual(await request('/api/matches/current'), finalPacket, 'Quà trùng đã tác động lại sau restart');
  await expectEvent(gift('red-after-restart', 'viewer-red', 1), 'accepted', 'gift_applied');
  const next = await request('/api/matches/current');
  expectNewSoldiers(finalPacket.match_state.units, next.match_state.units, 'red', 1);
  console.log('OK: chống trùng trước và sau restart, tự nối lại Socket.IO và khôi phục phe');

  await waitForSocket('match.snapshot.v1');
  assert.deepEqual(giftNotices.map(({ team, count }) => [team, count]), [['red', 2], ['blue', 1], ['red', 1]],
    'Chỉ quà được chấp nhận mới có thông báo trên màn phát');
  console.log('OK: quà hợp lệ phát thông báo, quà trùng và quà bị bỏ qua không phát');

  const { events } = await request('/api/admin/history', { admin: true });
  assert.deepEqual(events.toReversed().map(({ actor_key, kind, status, reason, round }) => {
    assert.equal(round, initial.match_state.round);
    return [actor_key, kind, status, reason];
  }), [
    ['viewer-red', 'gift', 'ignored', 'team_required'],
    ['viewer-red', 'comment', 'accepted', 'team_selected'],
    ['viewer-blue', 'comment', 'accepted', 'team_selected'],
    ['viewer-red', 'gift', 'ignored', 'unknown_gift'],
    ['viewer-red', 'gift', 'accepted', 'gift_applied'],
    ['viewer-blue', 'gift', 'accepted', 'gift_applied'],
    ['viewer-red', 'gift', 'accepted', 'gift_applied'],
  ], 'Lịch sử operator thiếu sự kiện hoặc lưu bản sao quà');
  console.log('OK: lịch sử operator ghi đúng 7 sự kiện, không có mục trùng');
}

try {
  const dbPort = /^127\.0\.0\.1:(\d+)$/.exec(compose('port', 'db', '5432').trim())?.[1];
  assert.ok(dbPort, 'Cần dịch vụ db local. Chạy docker compose up -d --wait db.');
  const binary = buildServer();
  compose('exec', '-T', 'db', 'createdb', '-U', 'kingdom', database);
  databaseCreated = true;
  await runScenario(binary, dbPort);
} finally {
  socket?.disconnect();
  await stopServer();
  if (databaseCreated) compose('exec', '-T', 'db', 'dropdb', '-U', 'kingdom', database);
}

console.log('PASS: Phase 4A — bình luận chọn phe và gửi quà gọi lính');
