import Phaser from 'phaser';
import { io } from 'socket.io-client';
import { BattleScene, type GiantKind, type Lane, type Snapshot, type Team } from './battle-scene';
import giftCatalog from '../../../config/mock-tiktok-gifts.json';
import { showBattleCue } from './battle-cue';
import { getBattleFocus } from './battle-focus';
import { showFlankSwitch } from './flank-switch';
import { showSeries } from './series-recap';
import { showSupplyCart } from './supply-cart';
import { showStoneBridge } from './stone-bridge';
import './style.css';

const serverUrl = import.meta.env.VITE_SERVER_URL || 'http://localhost:3000';
const $ = (id: string) => document.getElementById(id)!;
const teamNames: Record<Team, string> = { red: 'Hỏa Quốc', blue: 'Thủy Quốc' };
const teamButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-team]'));
const giftButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-gift]'));
const quantityButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-count]'));
const lanes = ['top', 'middle', 'bottom'] as const;
const laneNames: Record<Lane, string> = { top: 'Cầu Đá', middle: 'Trung Lộ', bottom: 'Bến Sông' };
const mockActor = $('mock-actor') as HTMLSelectElement;
const mockTeams = new Map<string, Team>();
const gifts = {
  demo_soldier: { label: 'Bộ binh tiếp viện', icon: '⚔', lane: 'middle', action: 'spawn' },
  demo_archer: { label: 'Cung thủ tiếp viện', icon: '🏹', lane: 'top', action: 'spawn' },
  demo_tank: { label: 'Thiết giáp tiếp viện', icon: '🛡', lane: 'bottom', action: 'spawn' },
  demo_hero: { label: 'Tướng xuất trận', icon: '♛', lane: 'middle', action: 'spawn' },
  giant_guard: { label: 'Thiết Giáp Khổng Lồ', icon: '🛡', lane: 'bottom', action: 'spawn' },
  giant_warlord: { label: 'Tướng Khổng Lồ', icon: '♛', lane: 'middle', action: 'spawn' },
  demo_heal: { label: 'Hồi máu căn cứ', icon: '✚', lane: 'middle', action: 'heal' },
  demo_strike: { label: 'Tập kích trung lộ', icon: '✶', lane: 'middle', action: 'strike' },
} satisfies Record<string, { label: string; icon: string; lane: Lane; action: 'spawn' | 'heal' | 'strike' }>;

type GiftNotice = { version: number; round: number; team: Team; gift_id: string; count: number; giant_kind?: GiantKind };
const giantSkills = { giant_guard: 'Húc Phá Tuyến', giant_warlord: 'Địa Chấn' };
type EventResponse = { version: number; status: 'accepted' | 'ignored'; reason: string };

document.body.classList.toggle('obs', new URLSearchParams(location.search).has('obs'));

const battle = new BattleScene();
new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: 540,
  height: 960,
  transparent: true,
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [battle],
  render: { antialias: true },
});

let latestRound = 0;
let latestSeries: number | undefined;
let latestTick = 0;
let latestRevision = 0;
let previousLiveSnapshot: Snapshot | undefined;
let receivedSocketSnapshot = false;
let impactRound = 0;
let team: Team | null = null;
let paused = false;
let giftCount = 1;
let giantGiftsActive = false;
const viewerId = crypto.randomUUID();
const socket = io(serverUrl, { transports: ['websocket'], reconnection: true });

function connectionStatus() {
  const state = $('connection');
  state.dataset.status = socket.connected ? (paused ? 'paused' : 'online') : 'waiting';
  state.textContent = socket.connected ? (paused ? 'Tạm dừng' : 'Máy chủ online') : 'Đang kết nối lại';
}

function resetImpact(round: number) {
  if (round <= impactRound) return;
  impactRound = round;
  $('impact-list').replaceChildren();
  $('impact-empty').hidden = false;
}

function showGift(notice: GiftNotice) {
  if (notice.version !== 1 || notice.round < latestRound || notice.round < impactRound) return;
  if (notice.team !== 'red' && notice.team !== 'blue') return;
  const entry = giftCatalog.find(item => item.effect === notice.gift_id || item.ids.includes(notice.gift_id));
  if (!entry) return;
  const effect = notice.giant_kind ?? entry.effect;
  if (!Object.hasOwn(gifts, effect)) return;
  const gift = gifts[effect as keyof typeof gifts];
  resetImpact(notice.round);
  if (notice.round === latestRound) battle.react(notice.team, gift.lane, gift.action);

  const item = document.createElement('li');
  item.className = notice.team;
  item.classList.toggle('featured', !!notice.giant_kind || entry.effect === 'demo_hero' || notice.count >= 5);
  const icon = document.createElement('span');
  icon.className = 'impact-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = gift.icon;
  const label = document.createElement('strong');
  label.textContent = notice.giant_kind
    ? `${entry.name} · ${gift.label} · ${laneNames[gift.lane]}`
    : `${entry.name} · ${gift.label}`;
  const side = document.createElement('span');
  side.className = 'impact-side';
  side.textContent = `${teamNames[notice.team]}${notice.count > 1 ? ` ×${notice.count}` : ''}`;
  item.append(icon, label, side);
  const list = $('impact-list');
  list.prepend(item);
  while (list.children.length > 3) list.lastElementChild?.remove();
  $('impact-empty').hidden = true;
}

function markTeam(selected: Team | null) {
  team = selected;
  $('controls').dataset.selectedTeam = selected ?? '';
  for (const button of teamButtons) button.setAttribute('aria-pressed', String(button.dataset.team === team));
}

function showLaneCounts(units: Snapshot['match_state']['units']) {
  const counts = { top: { red: 0, blue: 0 }, middle: { red: 0, blue: 0 }, bottom: { red: 0, blue: 0 } };
  for (const unit of units) counts[unit.lane][unit.team]++;
  for (const lane of lanes) {
    const { red, blue } = counts[lane];
    const count = $(`lane-${lane}-count`);
    const label = `Đỏ ${red} · Xanh ${blue}`;
    if (count.textContent !== label) count.textContent = label;
    count.dataset.lead = red === blue ? 'even' : red > blue ? 'red' : 'blue';
  }
}

function showReinforcements(snapshot: Snapshot, previous?: Snapshot) {
  const { reinforcements, tick, outcome } = snapshot.match_state;
  $('reinforcement-hud').hidden = !reinforcements || !!outcome;
  const vote = reinforcements?.vote;
  const oldVote = previous?.match_state.reinforcements?.vote;
  for (const [index, lane] of lanes.entries()) {
    const label = $(`lane-${lane}-vote`);
    label.hidden = !vote;
    if (!vote) continue;
    const changed = oldVote?.index === vote.index &&
      (vote.red[index] !== oldVote.red[index] || vote.blue[index] !== oldVote.blue[index]);
    label.textContent = `Phiếu Đ ${vote.red[index]} · X ${vote.blue[index]}`;
    if (changed && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      label.getAnimations().forEach(animation => animation.cancel());
      label.animate([{ color: '#111820', background: '#ffe3a2' }, {}], { duration: 420 });
    }
  }

  const flag = reinforcements?.flag;
  const visibleFlag = !!flag && flag.status !== 'waiting' && !outcome;
  $('flag-hud').hidden = $('flag-marker').hidden = !visibleFlag;
  if (!reinforcements || outcome) return;

  const seconds = vote ? Math.ceil((vote.close_tick - tick) / 10) : 0;
  const siegeActive = snapshot.match_state.stone_bridge?.gates.some(gate =>
    gate.status === 'pressured' || gate.status === 'warning');
  const votePrompt = siegeActive ? 'Gõ cầu tiếp viện · giữa · sông' : 'Gõ cầu · giữa · sông';
  $('vote-status').textContent = vote
    ? `${snapshot.match_state.flank_switch?.status === 'open' ? 'Điều quân · ' : ''}${votePrompt}  |  ${snapshot.paused ? 'Tạm dừng' : `Chốt sau ${seconds}s`}`
    : 'Chờ lượt điều quân';
  const result = reinforcements.last_vote;
  const showResult = !!result && tick - result.tick < 60;
  $('deployment-result').hidden = !showResult;
  if (showResult) {
    for (const side of ['red', 'blue'] as const) {
      const deployment = result[side];
      const teamLabel = side === 'red' ? 'Đỏ' : 'Xanh';
      const status = deployment ? `${laneNames[deployment.lane]} · ${deployment.spawned ? `+${deployment.spawned} quân` : 'đội hình đầy'}` : '0 phiếu';
      $(`${side}-deployment`).textContent = `${teamLabel} ${status}`;
      if (deployment?.spawned && previous && previous.match_state.tick < result.tick) {
        battle.react(side, deployment.lane, 'spawn');
      }
    }
  }

  if (!visibleFlag || !flag) return;
  const flagProgress = $('flag-progress') as HTMLProgressElement;
  flagProgress.hidden = flag.status !== 'holding';
  const flagTeam = 'team' in flag ? flag.team : '';
  $('flag-marker').dataset.team = $('flag-hud').dataset.team = flagTeam;
  if (flag.status === 'holding') {
    flagProgress.max = snapshot.rules.phase_5a?.flag_hold_ticks ?? 30;
    flagProgress.value = flag.ticks;
    $('flag-status').textContent = `${flag.team === 'red' ? 'Đỏ' : 'Xanh'} đang chiếm cờ`;
  } else if (flag.status === 'captured') {
    const label = flag.team === 'red' ? 'Đỏ' : 'Xanh';
    const bonus = flag.spawned ? ` · +${flag.spawned} quân` : ' · đội hình đầy';
    $('flag-status').textContent = `${label} chiếm cờ${bonus}`;
    if (flag.spawned && previous && previous.match_state.tick < flag.tick) {
      battle.react(flag.team, 'middle', 'spawn');
    }
  } else {
    $('flag-status').textContent = flag.status === 'contested' ? 'Cờ đang tranh chấp' : 'Cờ Trung Lộ';
  }
}

function showSnapshot(snapshot: Snapshot, fromSocket = false) {
  if (snapshot.version !== 1 || (!fromSocket && receivedSocketSnapshot)) return;
  const match = snapshot.match_state;
  const revision = (match.reinforcements?.revision ?? 0) + (match.flank_switch?.revision ?? 0);
  const firstSocketSnapshot = fromSocket && !receivedSocketSnapshot;
  if (!firstSocketSnapshot && (
    match.round < latestRound ||
    (match.round === latestRound && (match.tick < latestTick || (match.tick === latestTick && revision < latestRevision)))
  )) return;
  if (fromSocket) receivedSocketSnapshot = true;
  if (latestRound > 0 && match.round !== latestRound) {
    if (!snapshot.series || snapshot.series.id !== latestSeries) {
      mockTeams.clear();
      markTeam(null);
      $('message').textContent = snapshot.series
        ? 'Loạt mới. Chọn phe để tiếp tục.'
        : 'Vòng mới. Chọn phe để tiếp tục.';
    } else {
      $('message').textContent = team ? 'Trận mới. Bạn tiếp tục cùng phe.' : 'Trận mới. Chọn phe để tham gia.';
    }
  }
  latestSeries = snapshot.series?.id;

  latestRound = match.round;
  latestTick = match.tick;
  latestRevision = revision;
  paused = snapshot.paused;
  resetImpact(match.round);
  $('red-hp').textContent = String(match.red_base_hp);
  $('blue-hp').textContent = String(match.blue_base_hp);
  $('round').textContent = snapshot.series
    ? String(snapshot.series.slot) + '/3'
    : String(match.round).padStart(2, '0');
  showSeries(snapshot.series, snapshot.paused);
  showSupplyCart(snapshot);
  const focus = getBattleFocus(snapshot);
  const stage = $('stage');
  stage.dataset.battleFocus = focus?.kind ?? '';
  stage.dataset.focusGate = focus && 'owner' in focus ? focus.owner : '';
  showBattleCue(snapshot);
  showStoneBridge(snapshot);
  showFlankSwitch(snapshot);
  const seconds = Math.max(0, Math.ceil((snapshot.rules.max_ticks - match.tick) / 10));
  $('timer').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  $('timer').classList.toggle('closing', seconds <= 20);
  showLaneCounts(match.units);
  for (const [side, hp] of [['red', match.red_base_hp], ['blue', match.blue_base_hp]] as const) {
    const ratio = Math.max(0, Math.min(1, hp / snapshot.rules.base_hp));
    $(`${side}-bar`).style.transform = `scaleX(${ratio})`;
  }

  const result = $('result');
  result.hidden = !!snapshot.series || match.outcome === null;
  result.dataset.outcome = match.outcome ?? '';
  if (match.outcome) {
    result.textContent = match.outcome === 'draw' ? 'Hòa trận' : `${teamNames[match.outcome]} chiến thắng`;
  }
  const hasGiantGifts = snapshot.rules.version >= 3;
  if (giantGiftsActive !== hasGiantGifts) {
    giantGiftsActive = hasGiantGifts;
    $('stage').toggleAttribute('data-giant-lanes', hasGiantGifts);
    updateGiftHints();
  }
  battle.setSnapshot(snapshot, fromSocket && !firstSocketSnapshot, focus);
  const previous = fromSocket && !firstSocketSnapshot && previousLiveSnapshot?.match_state.round === match.round
    ? previousLiveSnapshot : undefined;
  showReinforcements(snapshot, previous);
  if (fromSocket) previousLiveSnapshot = snapshot;
  connectionStatus();
}

socket.on('connect', connectionStatus);
socket.on('disconnect', () => {
  receivedSocketSnapshot = false;
  previousLiveSnapshot = undefined;
  connectionStatus();
});
socket.on('match.snapshot.v1', snapshot => showSnapshot(snapshot, true));
socket.on('match.gift.v1', showGift);
fetch(`${serverUrl}/api/matches/current`).then(response => response.json()).then(snapshot => showSnapshot(snapshot))
  .catch(() => { $('message').textContent = 'Chưa kết nối được máy chủ game.'; });

const teamLockedMessage = () => latestSeries ? 'Phe đã khóa đến hết loạt.' : 'Phe đã khóa đến hết trận.';

const reasons: Record<string, string> = {
  team_selected: 'Đã chọn phe. Bạn có thể điều quân hoặc gửi quà mẫu.',
  already_on_team: 'Bạn đã ở phe này.',
  team_required: 'Chọn Hỏa Quốc hoặc Thủy Quốc trước.',
  match_finished: 'Trận đã kết thúc. Vui lòng đợi vòng mới.',
  vote_recorded: 'Đã ghi phiếu điều quân.',
  vote_unchanged: 'Bạn đã bỏ phiếu cho tuyến này.',
  vote_closed: 'Lượt điều quân đang đóng.',
  vote_paused: 'Trận đang tạm dừng.',
  flank_vote_recorded: 'Đã ghi phiếu đổi cánh.',
  flank_vote_unchanged: 'Bạn đã chọn hướng này.',
  flank_vote_closed: 'Lượt đổi cánh đang đóng.',
  flank_vote_paused: 'Lượt đổi cánh đang tạm dừng.',
  invalid_gift_count: 'Quà này chỉ gửi được ×1 mỗi lần.',
  giant_paused: 'Trận đang tạm dừng. Hãy gửi lại khi tiếp tục.',
  giant_team_cap: 'Phe này đã có một lính khổng lồ trên sân.',
  unit_cap_reached: 'Đội hình phe này đã đầy.',
  gift_applied: 'Đã gửi quà mẫu. Xem tác động trên chiến trường.',
};

async function sendEvent(body: Record<string, unknown>): Promise<EventResponse | null> {
  const actor = mockActor.value;
  const round = latestRound;
  try {
    const response = await fetch(`${serverUrl}/api/dev/events`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ version: 1, event_id: crypto.randomUUID(), user_id: `${viewerId}-${actor}`, ...body }),
    });
    const result = await response.json() as EventResponse;
    if (actor === mockActor.value && round === latestRound) {
      $('message').textContent = result.reason === 'team_locked' ? teamLockedMessage() : reasons[result.reason] ?? (response.ok ? 'Sự kiện bị bỏ qua.' : `Gửi sự kiện thất bại (${response.status}).`);
    }
    return result;
  } catch {
    if (actor === mockActor.value && round === latestRound) {
      $('message').textContent = 'Không gửi được sự kiện. Kiểm tra máy chủ và chế độ mock.';
    }
    return null;
  }
}

for (const button of teamButtons) {
  button.addEventListener('click', async () => {
    const requested = button.dataset.team as Team;
    if (team && team !== requested) {
      $('message').textContent = teamLockedMessage();
      return;
    }
    const round = latestRound;
    const actor = mockActor.value;
    const result = await sendEvent({ kind: 'comment', comment: `#${requested}` });
    if (round === latestRound && (result?.reason === 'team_selected' || result?.reason === 'already_on_team')) {
      mockTeams.set(actor, requested);
      if (actor === mockActor.value) markTeam(requested);
    }
  });
}

mockActor.addEventListener('change', () => {
  markTeam(mockTeams.get(mockActor.value) ?? null);
  $('message').textContent = team ? `Đang thử vai ${teamNames[team]}.` : 'Chọn phe cho người xem này.';
});

for (const button of Array.from(document.querySelectorAll<HTMLButtonElement>('[data-vote]'))) {
  button.addEventListener('click', () => void sendEvent({ kind: 'comment', comment: button.dataset.vote }));
}

const giftButtonEntries = giftButtons.map(button => ({
  button,
  entry: giftCatalog.find(item => item.effect === button.dataset.gift),
  defaultHint: button.querySelector('small')!.textContent,
}));

function updateGiftHints() {
  for (const { button, entry, defaultHint } of giftButtonEntries) {
    if (!entry?.giant) continue;
    const kind = entry.giant as GiantKind;
    button.toggleAttribute('data-giant', giantGiftsActive);
    button.querySelector('small')!.textContent = giantGiftsActive
      ? `${giantSkills[kind]} · ${laneNames[gifts[kind].lane]} · ×1`
      : defaultHint;
  }
}

for (const { button, entry } of giftButtonEntries) {
  if (!entry) {
    button.disabled = true;
    continue;
  }
  button.querySelector('.gift-name')!.textContent = `${entry.name} · ${entry.coins.toLocaleString('vi-VN')} coin`;
  button.addEventListener('click', () => {
    const count = entry.effect === 'demo_hero' || (giantGiftsActive && entry.giant) ? 1 : giftCount;
    void sendEvent({ kind: 'gift', gift_id: entry.ids[0], count });
  });
}

for (const button of quantityButtons) {
  button.addEventListener('click', () => {
    giftCount = Number(button.dataset.count);
    for (const option of quantityButtons) option.setAttribute('aria-pressed', String(option === button));
  });
}
