import Phaser from 'phaser';
import { io } from 'socket.io-client';
import { BattleScene, type Lane, type Snapshot, type Team } from './battle-scene';
import giftCatalog from '../../../config/mock-tiktok-gifts.json';
import './style.css';

const serverUrl = import.meta.env.VITE_SERVER_URL || 'http://localhost:3000';
const $ = (id: string) => document.getElementById(id)!;
const teamNames: Record<Team, string> = { red: 'Hỏa Quốc', blue: 'Thủy Quốc' };
const teamButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-team]'));
const giftButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-gift]'));
const quantityButtons = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-count]'));
const lanes = ['top', 'middle', 'bottom'] as const;
const gifts = {
  demo_soldier: { label: 'Bộ binh tiếp viện', icon: '⚔', lane: 'middle', action: 'spawn' },
  demo_archer: { label: 'Cung thủ tiếp viện', icon: '🏹', lane: 'top', action: 'spawn' },
  demo_tank: { label: 'Thiết giáp tiếp viện', icon: '🛡', lane: 'bottom', action: 'spawn' },
  demo_hero: { label: 'Tướng xuất trận', icon: '♛', lane: 'middle', action: 'spawn' },
  demo_heal: { label: 'Hồi máu căn cứ', icon: '✚', lane: 'middle', action: 'heal' },
  demo_strike: { label: 'Tập kích trung lộ', icon: '✶', lane: 'middle', action: 'strike' },
} satisfies Record<string, { label: string; icon: string; lane: Lane; action: 'spawn' | 'heal' | 'strike' }>;

type GiftNotice = { version: number; round: number; team: Team; gift_id: string; count: number };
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
let latestTick = 0;
let impactRound = 0;
let team: Team | null = null;
let paused = false;
let giftCount = 1;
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
  if (!entry || !Object.hasOwn(gifts, entry.effect)) return;
  const gift = gifts[entry.effect as keyof typeof gifts];
  resetImpact(notice.round);
  if (notice.round === latestRound) battle.react(notice.team, gift.lane, gift.action);

  const item = document.createElement('li');
  item.className = notice.team;
  item.classList.toggle('featured', entry.effect === 'demo_hero' || notice.count >= 5);
  const icon = document.createElement('span');
  icon.className = 'impact-icon';
  icon.setAttribute('aria-hidden', 'true');
  icon.textContent = gift.icon;
  const label = document.createElement('strong');
  label.textContent = `${entry.name} · ${gift.label}`;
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

function showSnapshot(snapshot: Snapshot) {
  if (snapshot.version !== 1) return;
  const match = snapshot.match_state;
  if (match.round < latestRound || (match.round === latestRound && match.tick < latestTick)) return;
  if (latestRound > 0 && match.round > latestRound) {
    markTeam(null);
    $('message').textContent = 'Vòng mới. Chọn phe để tiếp tục.';
  }

  latestRound = match.round;
  latestTick = match.tick;
  paused = snapshot.paused;
  resetImpact(match.round);
  $('red-hp').textContent = String(match.red_base_hp);
  $('blue-hp').textContent = String(match.blue_base_hp);
  $('round').textContent = String(match.round).padStart(2, '0');
  const seconds = Math.max(0, Math.ceil((snapshot.rules.max_ticks - match.tick) / 10));
  $('timer').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  $('timer').classList.toggle('closing', seconds <= 20);
  showLaneCounts(match.units);
  for (const [side, hp] of [['red', match.red_base_hp], ['blue', match.blue_base_hp]] as const) {
    const ratio = Math.max(0, Math.min(1, hp / snapshot.rules.base_hp));
    $(`${side}-bar`).style.transform = `scaleX(${ratio})`;
  }

  const result = $('result');
  result.hidden = match.outcome === null;
  result.dataset.outcome = match.outcome ?? '';
  if (match.outcome) {
    result.textContent = match.outcome === 'draw' ? 'Hòa trận' : `${teamNames[match.outcome]} chiến thắng`;
  }
  battle.setSnapshot(snapshot);
  connectionStatus();
}

socket.on('connect', connectionStatus);
socket.on('disconnect', connectionStatus);
socket.on('match.snapshot.v1', showSnapshot);
socket.on('match.gift.v1', showGift);
fetch(`${serverUrl}/api/matches/current`).then(response => response.json()).then(showSnapshot)
  .catch(() => { $('message').textContent = 'Chưa kết nối được máy chủ game.'; });

const reasons: Record<string, string> = {
  team_selected: 'Đã chọn phe. Bạn có thể gửi quà mẫu.',
  already_on_team: 'Bạn đã ở phe này.',
  team_locked: 'Phe đã khóa đến hết trận.',
  team_required: 'Chọn Hỏa Quốc hoặc Thủy Quốc trước.',
  match_finished: 'Trận đã kết thúc. Vui lòng đợi vòng mới.',
  gift_applied: 'Đã gửi quà mẫu. Xem tác động trên chiến trường.',
};

async function sendEvent(body: Record<string, unknown>): Promise<EventResponse | null> {
  try {
    const response = await fetch(`${serverUrl}/api/dev/events`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ version: 1, event_id: crypto.randomUUID(), user_id: viewerId, ...body }),
    });
    const result = await response.json() as EventResponse;
    $('message').textContent = reasons[result.reason] ?? (response.ok ? 'Sự kiện bị bỏ qua.' : `Gửi sự kiện thất bại (${response.status}).`);
    return result;
  } catch {
    $('message').textContent = 'Không gửi được sự kiện. Kiểm tra máy chủ và chế độ mock.';
    return null;
  }
}

for (const button of teamButtons) {
  button.addEventListener('click', async () => {
    const requested = button.dataset.team as Team;
    if (team && team !== requested) {
      $('message').textContent = reasons.team_locked;
      return;
    }
    const round = latestRound;
    const result = await sendEvent({ kind: 'comment', comment: `#${requested}` });
    if (round === latestRound && (result?.reason === 'team_selected' || result?.reason === 'already_on_team')) markTeam(requested);
  });
}

for (const button of giftButtons) {
  const entry = giftCatalog.find(item => item.effect === button.dataset.gift);
  if (!entry) {
    button.disabled = true;
    continue;
  }
  button.querySelector('.gift-name')!.textContent = `${entry.name} · ${entry.coins.toLocaleString('vi-VN')} coin`;
  button.addEventListener('click', () => {
    const count = entry.effect === 'demo_hero' ? 1 : giftCount;
    void sendEvent({ kind: 'gift', gift_id: entry.ids[0], count });
  });
}

for (const button of quantityButtons) {
  button.addEventListener('click', () => {
    giftCount = Number(button.dataset.count);
    for (const option of quantityButtons) option.setAttribute('aria-pressed', String(option === button));
  });
}
