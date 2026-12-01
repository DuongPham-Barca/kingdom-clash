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
  assert.ok(initial.rules.phase_5b, 'Luật đang chạy cần hỗ trợ Phase 5B');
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
    delete legacyRules.phase_5d;
    delete legacyRules.phase_5e;
    delete legacyRules.phase_5f;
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

async function runSeries(binary, dbPort) {
  const address = await startServer(binary, dbPort, '127.0.0.1:0');
  baseUrl = `http://${address}`;
  const current = () => request('/api/matches/current');
  const control = (action, status = 204) =>
    request(`/api/admin/${action}`, { admin: true, method: 'POST', status });
  const choose = (event, viewer, team) =>
    expectEvent(comment(event, viewer, team), 'accepted', 'team_selected');
  const send = (event, viewer, count = 1, id = '5655') =>
    expectEvent(gift(event, viewer, count, id), 'accepted', 'gift_applied');
  const fixtureRules = () => updateFixture(
    `UPDATE matches SET rules_json = rules_json || '{"max_ticks":320, "wave_every_ticks":0}'::jsonb,
      paused = true WHERE status = 'active'`,
  );

  socket = io(baseUrl, {
    transports: ['websocket'], autoConnect: false, timeout,
    reconnectionDelay: 100, reconnectionDelayMax: 300, randomizationFactor: 0,
  });
  const ready = waitForSocket('match.snapshot.v1');
  socket.connect();
  assert.ok((await ready).series, 'Luật đang chạy cần hỗ trợ loạt thắng 2/3');

  async function restart(prepare, filter = () => true) {
    await Promise.all([waitForSocket('disconnect'), stopServer()]);
    if (prepare) prepare();
    const packet = waitForSocket('match.snapshot.v1', filter, 'khôi phục snapshot loạt');
    await startServer(binary, dbPort, address);
    return packet;
  }

  const jump = (tick, prepare) => restart(() => {
    setCheckpoint(tick);
    if (prepare) prepare();
  });
  async function finish(expected, at = 319) {
    const ready = await jump(at);
    const result = waitForSocket('match.snapshot.v1', pkt => !!pkt.series.recap, 'chốt điểm trận');
    await control('resume');
    const snapshot = await result;
    assert.equal(snapshot.match_state.round, ready.match_state.round);
    assert.equal(snapshot.series.recap.outcome, expected);
    return snapshot;
  }

  function next(after) {
    return restart(() => updateFixture(
      `UPDATE matches SET paused = false, next_round_at_ms = 0, recap_remaining_ms = NULL
        WHERE round_no = ${after.match_state.round} AND recap_json IS NOT NULL`,
    ), snapshot => snapshot.match_state.round > after.match_state.round);
  }

  const opening = await restart(fixtureRules);
  assert.deepEqual([opening.series.slot, opening.series.attempt, opening.series.red_wins, opening.series.blue_wins], [1, 1, 0, 0]);
  await choose('join-red-secret', 'alpha-internal', 'đỏ');
  await choose('join-red-second', 'beta-internal', 'đỏ');
  await choose('join-blue', 'gamma-internal', 'xanh');
  await send('blue-archers', 'gamma-internal', 10, '5487');
  for (let i = 0; i < 4; i++) await send('red-support-' + i, 'alpha-internal', 1, 'demo_tank');
  await send('heal-at-full', 'beta-internal', 1, '5658');
  await expectEvent(gift('red-support-0', 'alpha-internal', 1, 'demo_tank'), 'ignored', 'duplicate_event');

  const atVote = await jump(100);
  assert.equal(atVote.match_state.tick, 100);
  await control('resume');
  await expectEvent(comment('vote-first', 'alpha-internal', 'cầu'), 'accepted', 'vote_recorded');
  await expectEvent(comment('vote-switch', 'alpha-internal', 'sông'), 'accepted', 'vote_recorded');
  await expectEvent(comment('vote-second', 'beta-internal', 'sông'), 'accepted', 'vote_recorded');
  await control('pause');
  await send('red-attack', 'alpha-internal', 20);

  const beforeFinish = await jump(319, () => updateFixture(
    "CREATE FUNCTION fail_test_recap() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN " +
    "IF NEW.recap_json IS NOT NULL AND OLD.recap_json IS NULL THEN RAISE EXCEPTION 'intentional recap rollback'; END IF; RETURN NEW; END; $$; " +
    "CREATE TRIGGER fail_test_recap BEFORE UPDATE ON matches FOR EACH ROW EXECUTE FUNCTION fail_test_recap()",
  ));
  const rejected = waitForSocket('match.snapshot.v1', pkt => pkt.paused && pkt.match_state.outcome === 'red', 'dừng khi rollback');
  await control('resume');
  assert.equal((await rejected).series.recap, null);
  const rolledBack = await current();
  assert.deepEqual([rolledBack.series.red_wins, rolledBack.series.blue_wins], [0, 0]);
  await control('resume', 503);
  updateFixture('DROP TRIGGER fail_test_recap ON matches; DROP FUNCTION fail_test_recap()');
  const committed = waitForSocket('match.snapshot.v1', pkt => !!pkt.series.recap, 'khôi phục giao dịch chốt');
  await control('resume');
  const first = await committed;
  assert.equal(first.match_state.round, beforeFinish.match_state.round);
  assert.equal(first.series.recap.outcome, 'red');
  assert.ok(first.series.recap.highlight.deficit >= 200);
  assert.ok(first.series.recap.highlight.behind.tick < first.series.recap.highlight.ahead.tick);
  assert.equal(first.series.recap.awards.tactician.name, 'Người xem 01');
  assert.equal(first.series.recap.awards.tactician.points, 1);
  assert.equal(first.series.recap.awards.supporter.name, 'Người xem 01');
  assert.equal(first.series.recap.awards.supporter.points, 3);
  assert.ok(!JSON.stringify(first).includes('alpha-internal'));

  await control('pause');
  const pausedRecap = await current();
  const resumedRecap = await restart();
  assert.deepEqual(resumedRecap, pausedRecap);
  await expectEvent(gift('late-recap', 'alpha-internal', 1), 'ignored', 'match_finished');
  console.log('OK: pha lật kèo, danh hiệu tính đúng và rollback/restart không cộng lại kết quả');

  const second = await next(first);
  assert.equal(second.series.id, opening.series.id);
  assert.deepEqual([second.series.slot, second.series.attempt], [2, 1]);
  await expectEvent(comment('switch-team-in-series', 'alpha-internal', 'xanh'), 'ignored', 'team_locked');
  await expectEvent(comment('already-after-change', 'alpha-internal', 'đỏ'), 'ignored', 'already_on_team');
  await jump(315);
  await send('support-draw', 'gamma-internal');
  const draw = await finish('draw');
  assert.deepEqual([draw.series.red_wins, draw.series.blue_wins, draw.series.draws[1]], [1, 0, 1]);
  assert.equal(draw.series.recap.awards.supporter.name, 'Người xem 03');
  const drawAgain = await next(draw);
  assert.deepEqual([drawAgain.series.slot, drawAgain.series.attempt], [2, 2]);
  const secondDraw = await finish('draw');
  assert.equal(secondDraw.series.draws[1], 2);
  const secondReplay = await next(secondDraw);
  assert.deepEqual([secondReplay.series.slot, secondReplay.series.attempt], [2, 3]);
  await send('blue-retry-win', 'gamma-internal');
  const blue = await finish('blue');
  assert.deepEqual([blue.series.red_wins, blue.series.blue_wins, blue.series.winner], [1, 1, null]);

  const third = await next(blue);
  assert.equal(third.series.slot, 3);
  await send('red-final-win', 'alpha-internal');
  const close = await finish('red');
  assert.deepEqual([close.series.red_wins, close.series.blue_wins, close.series.winner], [2, 1, 'red']);
  assert.equal(close.series.games.length, 3);
  assert.deepEqual(close.series.highlight, first.series.recap.highlight);
  assert.equal(close.series.awards.supporter.points, 4);
  console.log('OK: hòa hai lần, đánh lại đúng lượt, giữ phe và chốt 2–1');

  const newSeries = await next(close);
  assert.notEqual(newSeries.series.id, opening.series.id);
  assert.deepEqual([newSeries.series.slot, newSeries.series.red_wins, newSeries.series.blue_wins], [1, 0, 0]);
  await restart(fixtureRules);
  await choose('choose-other-side-new-series', 'alpha-internal', 'xanh');
  await send('sweep-first', 'alpha-internal');
  const firstSweep = await finish('blue');
  const secondSweep = await next(firstSweep);
  assert.equal(secondSweep.series.slot, 2);
  await send('sweep-second', 'alpha-internal');
  const swept = await finish('blue');
  assert.deepEqual([swept.series.red_wins, swept.series.blue_wins, swept.series.winner], [0, 2, 'blue']);
  assert.equal(swept.series.games.length, 2);
  assert.ok(swept.series.recap.remaining_seconds >= 11);
  const successor = await waitForSocket('match.snapshot.v1',
    packet => packet.match_state.round > swept.match_state.round, 'tự mở loạt sau đồng hồ tổng kết', 15_000);
  assert.equal(successor.match_state.round, swept.match_state.round + 1);
  assert.notEqual(successor.series.id, swept.series.id);
  assert.equal(successor.series.slot, 1);
  console.log('OK: chốt 2–0, mở đúng một loạt mới 0–0');
}

async function runSupplyCart(binary, dbPort) {
  const address = await startServer(binary, dbPort, '127.0.0.1:0');
  baseUrl = `http://${address}`;
  const current = () => request('/api/matches/current');
  const control = action => request(`/api/admin/${action}`, { admin: true, method: 'POST', status: 204 });
  const cartOf = snapshot => snapshot.match_state.supply_cart;

  socket = io(baseUrl, {
    transports: ['websocket'], autoConnect: false, timeout,
    reconnectionDelay: 100, reconnectionDelayMax: 300, randomizationFactor: 0,
  });
  const firstPacket = waitForSocket('match.snapshot.v1');
  socket.connect();
  const initial = await firstPacket;
  assert.ok(initial.rules.phase_5d, 'Luật hiện tại cần hỗ trợ xe tiếp tế');

  async function restart(prepare) {
    await Promise.all([waitForSocket('disconnect'), stopServer()]);
    if (prepare) prepare();
    const recorded = waitForSocket('match.snapshot.v1', () => true, 'khôi phục trạng thái xe');
    await startServer(binary, dbPort, address);
    return recorded;
  }
  const jump = tick => restart(() => setCheckpoint(tick));
  // A short goal and slower cart let time-staggered mock troops enter the area in separate stages.
  await restart(() => updateFixture(`UPDATE matches SET paused = true,
    rules_json = jsonb_set(rules_json || '{"wave_every_ticks": 0}'::jsonb, '{phase_5d}',
      (rules_json->'phase_5d') || '{"red_goal_x":470,"blue_goal_x":530,"speed":1}'::jsonb)
    WHERE status = 'active'`));
  await expectEvent(comment('cart-team-red', 'cart-red', 'đỏ'), 'accepted', 'team_selected');
  await expectEvent(comment('cart-team-blue', 'cart-blue', 'xanh'), 'accepted', 'team_selected');

  await jump(400);
  await expectEvent(gift('cart-red-escort', 'cart-red', 1, 'demo_tank'), 'accepted', 'gift_applied');
  await control('resume');
  await expectEvent(comment('cart-reinforcement-vote', 'cart-red', 'sông'), 'accepted', 'vote_recorded');
  await control('pause');
  await jump(435);
  await expectEvent(gift('cart-blue-leader', 'cart-blue', 1, 'demo_tank'), 'accepted', 'gift_applied');
  await jump(445);
  await expectEvent(gift('cart-blue-wave', 'cart-blue', 3, 'demo_tank'), 'accepted', 'gift_applied');

  const scheduled = await jump(599);
  assert.deepEqual([cartOf(scheduled).status, cartOf(scheduled).x], ['waiting', 500]);
  assert.deepEqual(scheduled.match_state.reinforcements.last_vote.red, { lane: 'bottom', spawned: 2 });
  const headingLeft = waitForSocket('match.snapshot.v1', pkt => cartOf(pkt)?.control === 'red', 'Hỏa Quốc kéo xe');
  const tied = waitForSocket('match.snapshot.v1', pkt => cartOf(pkt)?.control === 'contested', 'hai phe tranh xe');
  await control('resume');
  assert.ok(cartOf(await headingLeft).x < 500);
  const contested = await tied;
  assert.ok(cartOf(contested).x < 500 && cartOf(contested).x > 470);
  assert.equal(cartOf(contested).red_units, cartOf(contested).blue_units);

  await control('pause');
  const paused = await current();
  assert.equal(paused.paused, true);
  assert.equal(cartOf(paused).control, 'contested');
  const resumedState = await jump(paused.match_state.tick);
  assert.deepEqual(resumedState, paused);

  const goingRight = waitForSocket('match.snapshot.v1', pkt => cartOf(pkt)?.control === 'blue', 'Thủy Quốc giành lại xe', 10_000);
  const delivered = waitForSocket('match.snapshot.v1', pkt => cartOf(pkt)?.status === 'delivered', 'giao hàng Bến Sông', 15_000);
  await control('resume');
  const turned = await goingRight;
  assert.ok(cartOf(turned).blue_units > cartOf(turned).red_units);
  assert.ok(cartOf(turned).x < 530);
  const result = await delivered;
  assert.deepEqual([cartOf(result).team, cartOf(result).spawned, cartOf(result).x], ['blue', 3, 530]);
  const priorIds = new Set(turned.match_state.units.map(unit => unit.id));
  assert.deepEqual(result.match_state.units.filter(unit => !priorIds.has(unit.id)).map(unit =>
    [unit.team, unit.lane, unit.kind]), [['blue', 'bottom', 'tank'], ['blue', 'bottom', 'soldier'], ['blue', 'bottom', 'soldier']]);
  assert.deepEqual([result.series.red_wins, result.series.blue_wins], [0, 0]);

  await control('pause');
  const persisted = await current();
  const recovered = await jump(persisted.match_state.tick);
  assert.deepEqual(recovered, persisted);
  assert.equal(cartOf(recovered).tick, cartOf(result).tick);
  console.log('OK: phiếu sông gọi hai quân, xe đi trái, đứng khi hòa quân rồi đổi sang phải');
  console.log('OK: giao hàng cho Thủy Quốc một lần, sinh đúng 1 thiết giáp và 2 bộ binh, restart giữ nguyên kết quả');
}

async function runStoneBridge(binary, dbPort) {
  const address = await startServer(binary, dbPort, '127.0.0.1:0');
  baseUrl = `http://${address}`;
  const current = () => request('/api/matches/current');
  const control = action => request(`/api/admin/${action}`, { admin: true, method: 'POST', status: 204 });
  const gateOf = ({ match_state }) => match_state.stone_bridge.gates.find(gate => gate.owner === 'red');
  const red = 'bridge-red';
  const blue = 'bridge-blue';

  socket = io(baseUrl, {
    transports: ['websocket'], autoConnect: false, timeout,
    reconnectionDelay: 100, reconnectionDelayMax: 300, randomizationFactor: 0,
  });
  const first = waitForSocket('match.snapshot.v1');
  socket.connect();
  assert.ok((await first).rules.phase_5e, 'Luật hiện tại cần hỗ trợ cổng Cầu Đá');

  async function restart(prepare) {
    await Promise.all([waitForSocket('disconnect'), stopServer()]);
    if (prepare) prepare();
    const restored = waitForSocket('match.snapshot.v1', () => true, 'khôi phục cổng Cầu Đá');
    await startServer(binary, dbPort, address);
    return restored;
  }
  const jump = tick => restart(() => setCheckpoint(tick));
  await restart(() => updateFixture(`UPDATE matches SET paused = true,
    rules_json = jsonb_set(rules_json || '{"wave_every_ticks":0,"base_hp":2000}'::jsonb,
      '{phase_5d}', (rules_json->'phase_5d') || '{"spawn_tick":1600,"expires_tick":1750}'::jsonb)
    WHERE status = 'active'`));
  await expectEvent(comment('bridge-red-team', red, 'đỏ'), 'accepted', 'team_selected');
  await expectEvent(comment('bridge-blue-team', blue, 'xanh'), 'accepted', 'team_selected');
  await jump(814);
  await expectEvent(gift('bridge-bottom-tank', blue, 1, 'demo_tank'), 'accepted', 'gift_applied');
  await jump(923);
  await expectEvent(gift('bridge-middle-soldier', red, 1), 'accepted', 'gift_applied');
  await jump(990);
  await expectEvent(gift('bridge-first-wave', blue, 3, '5487'), 'accepted', 'gift_applied');
  assert.equal((await current()).match_state.units.filter(unit =>
    unit.team === 'blue' && unit.lane === 'top' && unit.kind === 'archer').length, 3);
  await jump(1000);
  await control('resume');
  await expectEvent(comment('bridge-blue-vote', blue, 'cầu'), 'accepted', 'vote_recorded');
  await control('pause');
  await jump(1015);
  await expectEvent(gift('bridge-second-wave', blue, 4, '5487'), 'accepted', 'gift_applied');
  const beforeOpening = await jump(1199);
  assert.equal(beforeOpening.match_state.stone_bridge.opens_tick, 1200);
  assert.equal(gateOf(beforeOpening).status, 'waiting');
  assert.deepEqual(beforeOpening.match_state.reinforcements.last_vote.blue, { lane: 'top', spawned: 2 });

  const pressing = waitForSocket('match.snapshot.v1', packet => gateOf(packet).status === 'pressured', 'Thủy Quốc ép cổng');
  await control('resume');
  const initialPressure = await pressing;
  assert.equal(initialPressure.match_state.red_base_hp - initialPressure.match_state.blue_base_hp, 120);
  assert.equal(gateOf(initialPressure).attackers, 3);
  await control('pause');
  const pausedPressure = await current();
  assert.ok(gateOf(pausedPressure).pressure_ticks > 0);
  assert.deepEqual(await restart(), pausedPressure, 'Pause và restart phải giữ nguyên tiến độ ép');

  await jump(1210);
  await expectEvent(gift('bridge-defenders', red, 3, '5487'), 'accepted', 'gift_applied');
  const tied = waitForSocket('match.snapshot.v1', packet => {
    const gate = gateOf(packet);
    return gate.status === 'ready' && gate.attackers === 3 && gate.defenders === 3;
  }, 'ba quân thủ chặn đợt ép đầu');
  const warning = waitForSocket('match.snapshot.v1', packet => gateOf(packet).status === 'warning',
    'cảnh báo cổng sắp vỡ', 15_000);
  const breach = waitForSocket('match.snapshot.v1', packet => gateOf(packet).status === 'breached',
    'phá cổng Hỏa Quốc', 15_000);
  await control('resume');
  assert.equal(gateOf(await tied).pressure_ticks, 0);
  const warned = gateOf(await warning);
  assert.ok(warned.pressure_ticks >= 30 && warned.pressure_ticks < 40);
  const broken = gateOf(await breach);
  assert.equal(broken.pressure_ticks, 40);
  assert.equal(broken.bonus_ends_tick, broken.breached_tick + 100);
  assert.ok(broken.breached_tick >= 1250);
  console.log(`OK: phiếu cầu gọi 2 quân, Finger Heart gọi cung thủ, thủ cân bằng đưa tiến độ về 0, cổng vỡ tick ${broken.breached_tick}`);

  await control('pause');
  const pausedBonus = await current();
  assert.deepEqual(await restart(), pausedBonus, 'Pause và restart phải giữ nguyên HP và cửa sổ thưởng');
  const nearExpiry = await jump(broken.bonus_ends_tick - 20);
  assert.equal(gateOf(nearExpiry).status, 'breached');

  // Snapshots arrive every two ticks. At this stage the attackers are at the base
  // and their cooldown reset identifies one completed strike in the interval.
  const samples = [nearExpiry];
  const collect = packet => {
    if (!packet.paused) samples.push(packet);
  };
  socket.on('match.snapshot.v1', collect);
  const expired = waitForSocket('match.snapshot.v1', packet =>
    packet.match_state.tick >= broken.bonus_ends_tick + 24, 'đòn đánh sau khi hết thưởng');
  await control('resume');
  const afterExpiry = await expired;
  socket.off('match.snapshot.v1', collect);
  assert.equal(gateOf(afterExpiry).status, 'spent');
  assert.equal(gateOf(afterExpiry).breached_tick, broken.breached_tick);

  const strikeDamage = { archer: 9, soldier: 12, tank: 10 };
  const verified = { active: new Set(), spent: new Set() };
  for (let i = 1; i < samples.length; i++) {
    const previous = samples[i - 1].match_state;
    const next = samples[i].match_state;
    const elapsed = next.tick - previous.tick;
    const inWindow = next.tick <= broken.bonus_ends_tick;
    if (elapsed < 1 || elapsed > 2 || (!inWindow && previous.tick < broken.bonus_ends_tick)) continue;
    if (previous.units.some(unit => unit.team === 'red' && unit.lane !== 'middle')) continue;
    const beforeById = new Map(previous.units.map(unit => [unit.id, unit]));
    const hits = next.units.filter(unit => {
      const prior = beforeById.get(unit.id);
      return unit.team === 'blue' && unit.x <= 40 && prior?.x <= 40 &&
        unit.cooldown > Math.max(0, prior.cooldown - elapsed);
    });
    const damage = hits.reduce((sum, unit) => {
      const base = strikeDamage[unit.kind];
      verified[inWindow ? 'active' : 'spent'].add(unit.lane);
      return sum + (inWindow && unit.lane === 'top' ? base + Math.floor(base / 4) : base);
    }, 0);
    assert.equal(previous.red_base_hp - next.red_base_hp, damage, `Sát thương tick ${previous.tick}–${next.tick}`);
  }
  for (const observed of Object.values(verified)) {
    assert.ok(observed.has('top') && observed.has('bottom'), 'Cần thấy đòn đánh ở cả Cầu Đá và Bến Sông');
  }
  console.log('OK: sát thương từng đòn Cầu Đá +25% trong 100 tick, Bến Sông giữ mức gốc, hết thưởng trở về mức gốc');
  console.log('OK: PostgreSQL và Socket.IO khôi phục đúng tiến độ, HP, tick phá cổng và thời gian thưởng sau restart');
}

async function runFlankSwitch(binary, dbPort, defended = false) {
  const address = await startServer(binary, dbPort, '127.0.0.1:0');
  baseUrl = `http://${address}`;
  const current = () => request('/api/matches/current');
  const control = action => request(`/api/admin/${action}`, { admin: true, method: 'POST', status: 204 });
  const flankOf = ({ match_state }) => match_state.flank_switch;
  const gateOf = ({ match_state }) => match_state.stone_bridge.gates.find(gate => gate.owner === 'red');
  const vote = (id, viewer, text) => expectEvent(comment(id, viewer, text), 'accepted', 'flank_vote_recorded');
  const held = snapshot => flankOf(snapshot).status === 'announced';

  socket = io(baseUrl, {
    transports: ['websocket'], autoConnect: false, timeout,
    reconnectionDelay: 100, reconnectionDelayMax: 300, randomizationFactor: 0,
  });
  const first = waitForSocket('match.snapshot.v1');
  socket.connect();
  assert.equal((await first).rules.version, 7);

  async function restart(prepare) {
    await Promise.all([waitForSocket('disconnect'), stopServer()]);
    if (prepare) prepare();
    const restored = waitForSocket('match.snapshot.v1', () => true, 'khôi phục Đổi cánh');
    await startServer(binary, dbPort, address);
    return restored;
  }
  const jump = tick => restart(() => setCheckpoint(tick));

  await restart(() => updateFixture(`UPDATE matches SET paused = true,
    rules_json = rules_json || '{"wave_every_ticks":0,"base_hp":2000}'::jsonb WHERE status = 'active'`));
  for (const [viewer, team] of [['flank-red-1', 'đỏ'], ['flank-red-2', 'đỏ'], ['flank-blue-1', 'xanh']]) {
    await expectEvent(comment(viewer + '-team', viewer, team), 'accepted', 'team_selected');
  }
  const waiting = await jump(1099);
  assert.equal(flankOf(waiting).status, 'waiting');
  assert.deepEqual([flankOf(waiting).opens_tick, flankOf(waiting).closes_tick, flankOf(waiting).moves_tick], [1100, 1250, 1270]);
  const opened = await jump(1100);
  assert.equal(flankOf(opened).status, 'open');
  assert.ok(opened.match_state.reinforcements.vote);
  await expectEvent(comment('flank-no-team', 'flank-visitor', 'đổi cầu'), 'ignored', 'team_required');
  await expectEvent(comment('flank-paused', 'flank-red-1', 'đổi sông'), 'ignored', 'flank_vote_paused');

  await control('resume');
  await vote('flank-red-first', 'flank-red-1', 'đổi sông');
  await vote('flank-red-second', 'flank-red-2', 'đổi cầu');
  const redChange = comment('flank-red-change', 'flank-red-2', 'doi song');
  await expectEvent(redChange, 'accepted', 'flank_vote_recorded');
  await expectEvent(redChange, 'ignored', 'duplicate_event');
  await expectEvent(comment('flank-red-repeat', 'flank-red-2', 'đổi sông'), 'ignored', 'flank_vote_unchanged');
  await vote('flank-blue-vote', 'flank-blue-1', '  ĐỔI    CẦU ');
  await expectEvent(comment('flank-blue-reinforcement', 'flank-blue-1', 'cầu'), 'accepted', 'vote_recorded');
  await control('pause');
  const ballots = await current();
  const tally = flankOf(ballots);
  assert.deepEqual([tally.red.top, tally.red.bottom, tally.blue.top, tally.blue.bottom, tally.revision], [0, 2, 1, 0, 4]);
  assert.equal(ballots.match_state.reinforcements.vote.blue[0], 1);
  assert.equal(Object.hasOwn(tally, 'ballots'), false);
  assert.deepEqual(await restart(), ballots, 'Phát lại đúng hai hệ thống phiếu khi đang pause');
  console.log('OK: hai lượt phiếu độc lập, đổi hướng, chống trùng và khôi phục sau restart');

  const prepared = await jump(1176);
  assert.deepEqual(prepared.match_state.reinforcements.last_vote.blue, { lane: 'top', spawned: 2 });
  await expectEvent(gift('flank-red-rose', 'flank-red-1', 4), 'accepted', 'gift_applied');
  await expectEvent(gift('flank-blue-rose', 'flank-blue-1', 5), 'accepted', 'gift_applied');
  const middle = (snapshot, team) => snapshot.match_state.units.filter(unit => unit.team === team && unit.lane === 'middle');
  const troops = await current();
  assert.deepEqual(['red', 'blue'].map(team => middle(troops, team).length), [4, 5]);

  await jump(1249);
  const arrows = waitForSocket('match.snapshot.v1', held, 'mũi tên đã chốt hướng');
  await control('resume');
  const announced = await arrows;
  assert.deepEqual([flankOf(announced).red.target, flankOf(announced).blue.target], ['bottom', 'top']);
  assert.deepEqual(['red', 'blue'].map(team => middle(announced, team).length), [4, 5]);
  await expectEvent(comment('flank-after-close', 'flank-red-1', 'đổi cầu'), 'ignored', 'flank_vote_closed');
  await control('pause');
  const telegraph = await current();
  assert.ok(held(telegraph), 'Pause cần rơi trong 20 tick báo hướng');
  assert.deepEqual(await restart(), telegraph, 'Phát lại đúng hướng và thời gian báo trước');

  const before = await jump(1269);
  assert.ok(held(before));
  for (const [team, count] of [['red', 4], ['blue', 5]]) {
    assert.equal(middle(before, team).filter(unit => unit.x >= 350 && unit.x <= 650).length, count);
  }
  const moved = waitForSocket('match.snapshot.v1', packet => flankOf(packet).status === 'resolved', 'lính đổi tuyến');
  await control('resume');
  const after = await moved;
  const oldById = new Map(before.match_state.units.map(unit => [unit.id, unit]));
  assert.equal(after.match_state.units.length, before.match_state.units.length);
  for (const [team, target, remain] of [['red', 'bottom', 1], ['blue', 'top', 2]]) {
    const result = flankOf(after)[team].result;
    const ids = middle(before, team).slice(0, 3).map(unit => unit.id);
    assert.deepEqual(result, { outcome: 'transferred', tick: 1270, unit_ids: ids });
    const changed = after.match_state.units.filter(unit =>
      unit.team === team && oldById.get(unit.id)?.lane !== unit.lane);
    assert.deepEqual(changed.map(unit => [unit.id, unit.lane]), ids.map(id => [id, target]));
    assert.equal(middle(after, team).length, remain);
  }
  await control('pause');
  const completed = await current();
  assert.deepEqual(await restart(), completed, 'Phát lại đúng ID và vị trí, mỗi phe chuyển đúng một lần');
  console.log('OK: báo hướng hai giây, đúng ba ID Hỏa Quốc sang Bến Sông và ba ID Thủy Quốc lên Cầu Đá');

  const blueIds = flankOf(after).blue.result.unit_ids;
  await jump(1340);
  const pressure = waitForSocket('match.snapshot.v1', packet =>
    gateOf(packet).pressure_ticks >= (defended ? 12 : 1), 'quân đổi cánh ép cổng');
  await control('resume');
  const pressing = await pressure;
  assert.ok(pressing.match_state.units.some(unit => blueIds.includes(unit.id) && unit.x <= 120));

  if (defended) {
    await control('pause');
    await expectEvent(gift('flank-finger-heart-defense', 'flank-red-1', 6, '5487'), 'accepted', 'gift_applied');
    const held = waitForSocket('match.snapshot.v1', packet => {
      const gate = gateOf(packet);
      return gate.status === 'ready' && gate.attackers >= 3 && gate.defenders >= gate.attackers;
    }, 'quân thủ chặn đợt ép');
    await control('resume');
    const heldGate = await held;
    assert.equal(gateOf(heldGate).pressure_ticks, 0);
    assert.equal(gateOf(heldGate).bonus_ends_tick, undefined);
    await control('pause');
    const later = await jump(heldGate.match_state.tick + 45);
    assert.equal(gateOf(later).breached_tick, undefined);
    assert.equal(gateOf(later).bonus_ends_tick, undefined);
    console.log('PASS: Hỏa Quốc chặn đợt ép, thanh về 0 và cổng nguyên sau hơn bốn giây');
    return;
  }

  const breached = await waitForSocket('match.snapshot.v1',
    packet => gateOf(packet).status === 'breached', 'quân đổi cánh phá cổng', 15_000);
  assert.equal(gateOf(breached).bonus_ends_tick - gateOf(breached).breached_tick, 100);
  assert.equal(breached.match_state.supply_cart.status, 'expired');
  await control('pause');
  const expired = await jump(gateOf(breached).bonus_ends_tick + 1);
  assert.equal(gateOf(expired).status, 'spent');
  console.log(`OK: lính đổi cánh phá cổng tick ${gateOf(breached).breached_tick}, hết đủ 100 tick thưởng, xe không mở lại`);
}

async function runOperatorSpawn(binary, dbPort) {
  const address = await startServer(binary, dbPort, '127.0.0.1:0');
  baseUrl = `http://${address}`;
  await stopServer();
  updateFixture(`UPDATE matches SET paused = true,
    rules_json = rules_json || '{"wave_every_ticks":0,"max_units_per_team":4}'::jsonb
    WHERE status = 'active'`);
  await startServer(binary, dbPort, address);
  const current = () => request('/api/matches/current');
  const { match_state: { round } } = await current();
  const send = (body, status = 200, admin = true) => request('/api/admin/spawn', {
    admin, method: 'POST', body, status,
  });
  const red = { request_id: 'operator-red', round, team: 'red', lane: 'top', kind: 'archer', count: 2 };
  const blue = { request_id: 'operator-blue', round, team: 'blue', lane: 'bottom', kind: 'tank', count: 3 };

  assert.deepEqual(await send(red, 401, false), { error: 'unauthorized' });
  assert.deepEqual(await send({ ...red, count: 21 }, 400), { error: 'invalid_spawn' });
  assert.deepEqual(await send({ ...red, kind: 'giant_guard' }, 400), { error: 'invalid_spawn' });
  assert.deepEqual(await send({ ...red, round: round + 1 }, 409), { error: 'round_changed' });

  const [first, retry] = await Promise.all([send(red), send(red)]);
  assert.deepEqual(first, retry);
  assert.equal(first.spawned, 2);
  assert.equal((await send(blue)).spawned, 3);
  assert.deepEqual(await send({ ...red, lane: 'middle' }, 409), { error: 'request_id_conflict' });

  const extraRed = { ...red, request_id: 'operator-fill', lane: 'middle', kind: 'soldier', count: 4 };
  assert.equal((await send(extraRed)).spawned, 2);
  assert.equal((await send({ ...extraRed, request_id: 'operator-full' })).spawned, 0);

  await expectEvent(comment('operator-fixture-team', 'viewer-operator-fixture', 'xanh'), 'accepted', 'team_selected');
  await expectEvent(gift('operator-fixture-gift', 'viewer-operator-fixture', 1), 'accepted', 'gift_applied');
  const before = await current();
  assert.equal(before.paused, true);
  assert.deepEqual(before.match_state.units.map(({ team, lane, kind, x }) => [team, lane, kind, x]), [
    ...Array(2).fill(['red', 'top', 'archer', 30]),
    ...Array(3).fill(['blue', 'bottom', 'tank', 970]),
    ...Array(2).fill(['red', 'middle', 'soldier', 30]),
    ['blue', 'middle', 'soldier', 970],
  ]);

  await stopServer();
  await startServer(binary, dbPort, address);
  assert.deepEqual(await send(red), first);
  assert.deepEqual(await current(), before, 'Lệnh Admin và quà cùng tick phải phát lại đúng thứ tự, không gọi trùng');
  const history = await request('/api/admin/history', { admin: true });
  assert.equal(history.events.length, 2);
  const spawns = history.operator_actions.filter(event => event.action === 'spawn');
  assert.deepEqual(spawns.map(event => event.details.spawned), [0, 2, 3, 2]);
  assert.deepEqual(spawns.at(-1).details, first);
  console.log('PASS: Admin gọi lính hai phe, giữ giới hạn, chống gửi trùng và khôi phục PostgreSQL');
}

async function runOperatorCue(binary, dbPort) {
  const address = await startServer(binary, dbPort, '127.0.0.1:0');
  baseUrl = `http://${address}`;
  await request('/api/admin/pause', { admin: true, method: 'POST', status: 204 });
  const initial = await request('/api/matches/current');
  const round = initial.match_state.round;
  const rally = { round, team: 'red', lane: 'top', kind: 'rally' };
  const send = (body, status = 204, admin = true) =>
    request('/api/admin/cue', { admin, method: 'POST', body, status });
  await send(rally, 401, false);
  await send({ ...rally, kind: 'arbitrary' }, 400);
  await send({ ...rally, round: round + 1 }, 409);
  assert.equal((await request('/api/matches/current')).battle_cue, undefined);

  socket = io(baseUrl, { transports: ['websocket'], autoConnect: false, timeout, reconnection: false });
  const connected = waitForSocket('match.snapshot.v1');
  socket.connect();
  await connected;
  async function show(command) {
    const notice = waitForSocket('match.snapshot.v1', packet => packet.battle_cue?.kind === command.kind);
    await send(command);
    const frame = await notice;
    assert.deepEqual(frame.match_state, initial.match_state, 'Hiệu lệnh chỉ đổi hiển thị');
    assert.ok(frame.paused);
    const { team, lane, kind, remaining_ms } = frame.battle_cue;
    assert.deepEqual({ team, lane, kind }, { team: command.team, lane: command.lane, kind: command.kind });
    assert.ok(remaining_ms > 0 && remaining_ms <= 5000);
    return frame.battle_cue;
  }
  const first = await show(rally);
  const second = await show({ round, team: 'blue', lane: 'middle', kind: 'mark_lane' });
  const last = await show({ round, team: 'blue', lane: 'bottom', kind: 'charge' });
  assert.ok(first.id < second.id && second.id < last.id);

  socket.disconnect();
  const rejoined = waitForSocket('match.snapshot.v1');
  socket.connect();
  const resumed = (await rejoined).battle_cue;
  assert.equal(resumed.id, last.id);
  assert.ok(resumed.remaining_ms <= last.remaining_ms);

  const expired = await waitForSocket('match.snapshot.v1', packet => !packet.battle_cue, 'hiệu lệnh tự hết hạn', 7000);
  assert.deepEqual(expired.match_state, initial.match_state);
  const history = await request('/api/admin/history', { admin: true });
  assert.deepEqual(history.operator_actions.map(action => action.action), ['pause']);
  assert.deepEqual(history.events, []);
  console.log('PASS: ba hiệu lệnh đúng phe/tuyến trên Socket.IO, đổi hiệu lệnh, reconnect, tự ẩn và giữ nguyên trận');
}

try {
  const dbPort = /^127\.0\.0\.1:(\d+)$/.exec(compose('port', 'db', '5432').trim())?.[1];
  assert.ok(dbPort, 'Cần dịch vụ db local. Chạy docker compose up -d --wait db.');
  const binary = buildServer();
  compose('exec', '-T', 'db', 'createdb', '-U', 'kingdom', database);
  databaseCreated = true;
  if (process.argv.includes('--admin-cue')) await runOperatorCue(binary, dbPort);
  else if (process.argv.includes('--admin-spawn')) await runOperatorSpawn(binary, dbPort);
  else if (process.argv.includes('--flank')) await runFlankSwitch(binary, dbPort, process.argv.includes('--defended'));
  else if (process.argv.includes('--gate')) await runStoneBridge(binary, dbPort);
  else if (process.argv.includes('--cart')) await runSupplyCart(binary, dbPort);
  else if (process.argv.includes('--series')) await runSeries(binary, dbPort);
  else if (process.argv.includes('--giants')) await runGiants(binary, dbPort);
  else if (process.argv.includes('--reinforcements')) await runReinforcements(binary, dbPort);
  else await runScenario(binary, dbPort);
} finally {
  socket?.disconnect();
  await stopServer();
  if (databaseCreated) compose('exec', '-T', 'db', 'dropdb', '-U', 'kingdom', database);
}

if (process.argv.includes('--admin-cue')) {
  console.log('PASS: hiệu lệnh hiển thị từ Admin');
} else if (process.argv.includes('--admin-spawn')) {
  console.log('PASS: lệnh gọi lính từ Admin');
} else if (process.argv.includes('--flank')) {
  console.log('PASS: Phase 5F — bỏ phiếu đổi cánh và chuyển lính');
} else if (process.argv.includes('--gate')) {
  console.log('PASS: Phase 5E — phá cổng Cầu Đá và thưởng sát thương');
} else if (process.argv.includes('--cart')) {
  console.log('PASS: Phase 5D — hộ tống xe tiếp tế ở Bến Sông');
} else if (process.argv.includes('--series')) {
  console.log('PASS: Phase 5C — thắng 2/3 và tổng kết loạt');
} else if (process.argv.includes('--giants')) {
  console.log('PASS: Phase 5B — quà lớn triệu hồi lính khổng lồ và tung đòn riêng');
} else if (process.argv.includes('--reinforcements')) {
  console.log('PASS: Phase 5A — bỏ phiếu điều quân và tranh cờ Trung Lộ');
} else {
  console.log('PASS: Phase 4A — bình luận chọn phe và gửi quà gọi lính');
}
