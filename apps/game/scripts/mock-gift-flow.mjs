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

function waitForSocket(event, test = () => true, description = event, deadline = timeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, listener);
      reject(new Error(`Socket.IO không nhận được ${event} (${description}) trong ${deadline}ms`));
    }, deadline);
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

function updateFixture(sql) {
  compose('exec', '-T', 'db', 'psql', '-U', 'kingdom', '-d', database, '-v', 'ON_ERROR_STOP=1', '-c', sql);
}

function setCheckpoint(tick) {
  assert.ok(Number.isSafeInteger(tick));
  updateFixture(`UPDATE matches SET tick_no = ${tick}, paused = true WHERE status = 'active'`);
}

async function runReinforcements(binary, dbPort) {
  const address = await startServer(binary, dbPort, '127.0.0.1:0');
  baseUrl = `http://${address}`;
  const snapshot = () => request('/api/matches/current');
  const setPaused = action => request(`/api/admin/${action}`, { admin: true, method: 'POST', status: 204 });
  const accepted = (id, actor, text, reason = 'vote_recorded') =>
    expectEvent(comment(id, actor, text), 'accepted', reason);
  const ignored = (id, actor, text, reason) =>
    expectEvent(comment(id, actor, text), 'ignored', reason);

  await accepted('select-r1', 'r1', '#red', 'team_selected');
  await ignored('before-vote', 'r1', 'cau', 'vote_closed');
  await stopServer();
  setCheckpoint(100);
  await startServer(binary, dbPort, address);
  const initial = await snapshot();
  assert.equal(initial.match_state.tick, 100);
  assert.ok(initial.rules.phase_5a, 'Luật đang chạy cần hỗ trợ Phase 5A');
  assert.equal(initial.match_state.reinforcements.vote.close_tick, 250);
  await ignored('no-team-vote', 'unknown', 'cau', 'team_required');
  await ignored('paused-vote', 'r1', 'cau', 'vote_paused');
  await accepted('select-r2', 'r2', 'đỏ', 'team_selected');
  await accepted('select-r3', 'r3', '#do', 'team_selected');
  await accepted('select-b1', 'b1', 'xanh', 'team_selected');

  socket = io(baseUrl, {
    transports: ['websocket'], autoConnect: false, timeout,
    reconnectionDelay: 100, reconnectionDelayMax: 300, randomizationFactor: 0,
  });
  const initialPacket = waitForSocket('match.snapshot.v1');
  socket.connect();
  assert.deepEqual(await initialPacket, await snapshot());

  async function restartAt(tick) {
    await Promise.all([waitForSocket('disconnect'), stopServer()]);
    if (tick !== undefined) setCheckpoint(tick);
    const reconnected = waitForSocket('match.snapshot.v1');
    await startServer(binary, dbPort, address);
    return reconnected;
  }

  await setPaused('resume');
  await accepted('red-top-1', 'r1', ' CẦU ');
  await accepted('red-top-2', 'r2', 'cau');
  await accepted('red-middle', 'r3', 'giua');
  await accepted('red-change', 'r2', 'sông');
  await ignored('red-repeat', 'r2', 'song', 'vote_unchanged');
  await ignored('red-change', 'r2', 'sông', 'duplicate_event');
  const updatedPacket = waitForSocket('match.snapshot.v1', packet => packet.match_state.reinforcements.revision === 5);
  await accepted('blue-bottom', 'b1', 'sông');
  const updated = await updatedPacket;
  await setPaused('pause');
  assert.deepEqual(updated.match_state.reinforcements.vote.red, [1, 1, 1]);
  assert.deepEqual(updated.match_state.reinforcements.vote.blue, [0, 0, 1]);
  assert.ok(!JSON.stringify(updated).includes('ballots'), 'Snapshot không được công khai phiếu danh tính');

  const { events } = await request('/api/admin/history', { admin: true });
  const lastVote = events.find(event => event.reason === 'vote_recorded');
  const restored = await restartAt(100);
  assert.equal(restored.paused, true);
  assert.equal(restored.match_state.tick, lastVote.tick);
  assert.deepEqual(restored.match_state.reinforcements, updated.match_state.reinforcements,
    'Khôi phục đến tick lệnh đã commit và giữ đủ phiếu');
  await ignored('red-change', 'r2', 'sông', 'duplicate_event');
  console.log('OK: phiếu hai phe, đổi lựa chọn, pause, chống trùng và phục hồi PostgreSQL khi checkpoint ở sau lệnh đã commit');

  // Two staggered mock waves ensure a red unit stays in range for the full hold interval.
  await restartAt(215);
  await expectEvent(gift('flag-wave-first', 'r1', 1), 'accepted', 'gift_applied');
  await restartAt(230);
  await expectEvent(gift('flag-wave-second', 'r1', 1), 'accepted', 'gift_applied');
  const beforeClose = await restartAt(249);
  assert.equal(beforeClose.match_state.tick, 249);
  const closed = waitForSocket('match.snapshot.v1', packet => !!packet.match_state.reinforcements.last_vote, 'chốt phiếu');
  await setPaused('resume');
  const result = await closed;
  assert.deepEqual(result.match_state.reinforcements.last_vote, {
    index: 0, tick: 250, red: { lane: 'top', spawned: 2 }, blue: { lane: 'bottom', spawned: 2 },
  });
  const beforeIds = new Set(beforeClose.match_state.units.map(unit => unit.id));
  assert.deepEqual(result.match_state.units.filter(unit => !beforeIds.has(unit.id)).map(unit => [unit.team, unit.lane, unit.kind]), [
    ['red', 'top', 'soldier'], ['red', 'top', 'soldier'],
    ['blue', 'bottom', 'soldier'], ['blue', 'bottom', 'soldier'],
  ]);
  await ignored('late-vote', 'r1', 'cau', 'vote_closed');
  console.log('OK: hòa phiếu phân giải đúng, hai phe nhận đúng quân ở tick 250');

  const contested = await restartAt(300);
  assert.deepEqual(contested.match_state.reinforcements.flag, { status: 'contested' });
  assert.deepEqual(contested.match_state.reinforcements.last_vote, result.match_state.reinforcements.last_vote);
  await expectEvent(gift('clear-middle', 'r1', 7, 'demo_strike'), 'accepted', 'gift_applied');
  const postStrike = await snapshot();
  const maxUnitId = Math.max(...postStrike.match_state.units.map(unit => unit.id));
  const holding = waitForSocket('match.snapshot.v1', packet => packet.match_state.reinforcements.flag.status === 'holding', 'bắt đầu giữ cờ');
  await setPaused('resume');
  assert.equal((await holding).match_state.reinforcements.flag.team, 'red');
  const captured = await waitForSocket('match.snapshot.v1', packet => packet.match_state.reinforcements.flag.status === 'captured', 'chiếm cờ');
  const flag = captured.match_state.reinforcements.flag;
  assert.deepEqual(flag, { status: 'captured', team: 'red', tick: 330, spawned: 3 });
  assert.equal(captured.match_state.units.filter(unit => unit.id > maxUnitId &&
    unit.team === 'red' && unit.lane === 'middle' && unit.kind === 'archer').length, 1);
  await setPaused('pause');
  const afterCapture = await restartAt();
  assert.deepEqual(afterCapture.match_state.reinforcements.flag, flag);
  assert.deepEqual(afterCapture.match_state.reinforcements.last_vote, result.match_state.reinforcements.last_vote);
  assert.equal(afterCapture.match_state.units.filter(unit => unit.id > maxUnitId &&
    unit.team === 'red' && unit.lane === 'middle' && unit.kind === 'archer').length, 1);
  console.log('OK: chia quân đúng tuyến, cờ tranh chấp rồi được chiếm, khôi phục không sinh thêm viện binh');
}

async function runGiants(binary, dbPort) {
  const address = await startServer(binary, dbPort, '127.0.0.1:0');
  baseUrl = `http://${address}`;
  const snapshot = () => request('/api/matches/current');
  const setPaused = action => request(`/api/admin/${action}`, { admin: true, method: 'POST', status: 204 });

  await setPaused('pause');
  await expectEvent(gift('no-team', 'red', 1, '11046'), 'ignored', 'team_required');
  await expectEvent(comment('red-team', 'red', 'đỏ'), 'accepted', 'team_selected');
  await expectEvent(comment('blue-team', 'blue', 'xanh'), 'accepted', 'team_selected');
  await expectEvent(gift('paused-giant', 'red', 1, '11046'), 'ignored', 'giant_paused');
  await expectEvent(gift('invalid-quantity', 'red', 2, '11046'), 'ignored', 'invalid_gift_count');

  socket = io(baseUrl, {
    transports: ['websocket'], autoConnect: false, timeout,
    reconnectionDelay: 100, reconnectionDelayMax: 300, randomizationFactor: 0,
  });
  const notices = [];
  socket.on('match.gift.v1', notice => {
    if (notice.giant_kind) notices.push(notice);
  });
  const initialPacket = waitForSocket('match.snapshot.v1');
  socket.connect();
  const initial = await initialPacket;
  assert.equal(initial.rules.version, 3);
  assert.equal(initial.rules.phase_5b.lifetime_ticks, 400);

  for (let i = 0; i < 8; i++) {
    await expectEvent(gift(`fill-phe-xanh-${i}`, 'blue', 20), 'accepted', 'gift_applied');
  }
  await setPaused('resume');
  await expectEvent(gift('full-army', 'blue', 1, '6369'), 'ignored', 'unit_cap_reached');
  await expectEvent(gift('clear-test-fixture', 'red', 7, 'demo_strike'), 'accepted', 'gift_applied');

  const galaxy = gift('galaxy-red', 'red', 1, '11046');
  const secondGalaxy = gift('galaxy-red-race', 'red', 1, '11046');
  const attempts = await Promise.all([galaxy, secondGalaxy].map(body =>
    request('/api/dev/events', { method: 'POST', body })));
  assert.deepEqual(attempts.map(attempt => attempt.reason).sort(), ['giant_team_cap', 'gift_applied']);
  const acceptedGalaxy = attempts[0].status === 'accepted' ? galaxy : secondGalaxy;
  await expectEvent(gift('other-giant-red', 'red', 1, '6369'), 'ignored', 'giant_team_cap');

  const lionNotice = waitForSocket('match.gift.v1', notice => notice.gift_id === '6369', 'triệu hồi Lion');
  await expectEvent(gift('lion-blue', 'blue', 1, '6369'), 'accepted', 'gift_applied');
  await lionNotice;
  const summon = (await snapshot()).match_state.units.filter(unit => unit.giant);
  assert.deepEqual(summon.map(unit => [unit.team, unit.kind, unit.lane, unit.hp]), [
    ['red', 'giant_guard', 'bottom', 560], ['blue', 'giant_warlord', 'middle', 720],
  ]);
  assert.deepEqual(notices.map(notice => [notice.team, notice.gift_id, notice.giant_kind]), [
    ['red', '11046', 'giant_guard'], ['blue', '6369', 'giant_warlord'],
  ]);
  console.log('OK: Galaxy và Lion triệu hồi đúng, khóa cùng phe, đầy quân, pause và giới hạn ×1');

  async function restartAt(tick) {
    await Promise.all([waitForSocket('disconnect'), stopServer()]);
    setCheckpoint(tick);
    const reconnect = waitForSocket('match.snapshot.v1');
    await startServer(binary, dbPort, address);
    return reconnect;
  }
  const prepared = await restartAt(90);
  assert.equal(prepared.match_state.tick, 90);
  const starts = waitForSocket('match.snapshot.v1', packet => packet.match_state.units.some(unit =>
    unit.giant?.windup?.impact_tick > packet.match_state.tick + 2), 'bắt đầu lấy đà', 15_000);
  await setPaused('resume');
  await starts;
  await setPaused('pause');
  const paused = await snapshot();
  const winding = paused.match_state.units.find(unit => unit.giant?.windup);
  assert.ok(winding, 'Pause cần rơi vào lúc lấy đà');
  const restored = await restartAt(paused.match_state.tick);
  assert.deepEqual(restored, paused, 'Phát lại phải giữ cùng vị trí, HP, vùng lấy đà và tick ra đòn');
  await expectEvent(acceptedGalaxy, 'ignored', 'duplicate_event');

  const attack = kind => waitForSocket('match.snapshot.v1', packet =>
    packet.match_state.giant_impacts?.some(impact => impact.kind === kind && impact.sequence === 1),
    `sự kiện đòn riêng ${kind}`, 15_000);
  const attacks = Promise.all([attack('giant_guard'), attack('giant_warlord')]);
  await setPaused('resume');
  const [galaxyImpact, lionImpact] = await attacks;
  const firstGuard = galaxyImpact.match_state.giant_impacts.find(impact => impact.kind === 'giant_guard');
  const firstLion = lionImpact.match_state.giant_impacts.find(impact => impact.kind === 'giant_warlord');
  assert.ok(firstGuard.hit_count > 0 && firstGuard.hit_count <= 2);
  assert.ok(firstLion.hit_count > 0 && firstLion.hit_count <= 4);
  assert.equal(firstGuard.area.max_x - firstGuard.area.origin_x, 105);
  assert.equal(firstLion.area.max_x - firstLion.area.min_x, 160);
  assert.equal(notices.length, 2, 'Replay và sự kiện trùng không phát lại thông báo triệu hồi');
  console.log('OK: restart giữa đòn giữ nguyên snapshot, đúng hai vùng và lần đánh đầu tiên qua Socket.IO');

  socket.disconnect();
  for (const version of [1, 2]) {
    await stopServer();
    const legacyRules = { ...initial.rules, version };
    delete legacyRules.phase_5b;
    if (version === 1) delete legacyRules.phase_5a;
    const rulesJson = JSON.stringify(legacyRules).replaceAll("'", "''");
    updateFixture(`UPDATE matches SET status = 'finished', ended_at = now() WHERE status = 'active';
      INSERT INTO matches (round_no, status, rules_json, paused)
      SELECT MAX(round_no) + 1, 'active', '${rulesJson}'::jsonb, true FROM matches`);
    await startServer(binary, dbPort, address);
    const viewer = `v${version}-red`;
    await expectEvent(comment(`${viewer}-team`, viewer, 'đỏ'), 'accepted', 'team_selected');
    await expectEvent(gift(`${viewer}-galaxy`, viewer, 2, '11046'), 'accepted', 'gift_applied');
    await expectEvent(gift(`${viewer}-lion`, viewer, 1, '6369'), 'accepted', 'gift_applied');
    const legacy = await snapshot();
    assert.equal(legacy.rules.version, version);
    assert.deepEqual(legacy.match_state.units.map(unit => unit.kind), ['tank', 'tank', 'hero']);
    await stopServer();
    await startServer(binary, dbPort, address);
    assert.deepEqual(await snapshot(), legacy);
  }
  console.log('OK: PostgreSQL phát lại quà Galaxy và Lion của vòng v1/v2 bằng các loại quân thường');
}

try {
  const dbPort = /^127\.0\.0\.1:(\d+)$/.exec(compose('port', 'db', '5432').trim())?.[1];
  assert.ok(dbPort, 'Cần dịch vụ db local. Chạy docker compose up -d --wait db.');
  const binary = buildServer();
  compose('exec', '-T', 'db', 'createdb', '-U', 'kingdom', database);
  databaseCreated = true;
  if (process.argv.includes('--giants')) await runGiants(binary, dbPort);
  else if (process.argv.includes('--reinforcements')) await runReinforcements(binary, dbPort);
  else await runScenario(binary, dbPort);
} finally {
  socket?.disconnect();
  await stopServer();
  if (databaseCreated) compose('exec', '-T', 'db', 'dropdb', '-U', 'kingdom', database);
}

if (process.argv.includes('--giants')) {
  console.log('PASS: Phase 5B — quà lớn triệu hồi lính khổng lồ và tung đòn riêng');
} else if (process.argv.includes('--reinforcements')) {
  console.log('PASS: Phase 5A — bỏ phiếu điều quân và tranh cờ Trung Lộ');
} else {
  console.log('PASS: Phase 4A — bình luận chọn phe và gửi quà gọi lính');
}
