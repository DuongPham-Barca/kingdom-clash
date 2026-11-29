import Phaser from 'phaser';
import { io } from 'socket.io-client';
import './style.css';

type Team = 'red' | 'blue';
type Lane = 'top' | 'middle' | 'bottom';
type Kind = 'soldier' | 'archer' | 'tank' | 'hero';
type Unit = { id: number; team: Team; lane: Lane; kind: Kind; hp: number; x: number };
type MatchState = { tick: number; round: number; red_base_hp: number; blue_base_hp: number; units: Unit[]; outcome: 'red' | 'blue' | 'draw' | null };
type Snapshot = { version: number; paused: boolean; rules: { max_ticks: number; base_hp: number }; match_state: MatchState };
type EventResponse = { version: number; status: 'accepted' | 'ignored'; reason: string };

const serverUrl = import.meta.env.VITE_SERVER_URL || 'http://localhost:3000';
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const laneY: Record<Lane, number> = { top: 340, middle: 500, bottom: 660 };
const color: Record<Team, number> = { red: 0xff6174, blue: 0x55d9f4 };

if (new URLSearchParams(location.search).has('obs')) document.body.classList.add('obs');

class BattleScene extends Phaser.Scene {
  private movers = new Map<number, { x: number; targetX: number; unit: Unit }>();
  private unitsGraphics!: Phaser.GameObjects.Graphics;

  constructor() { super('battle'); }

  create() {
    const bg = this.add.graphics();
    bg.fillGradientStyle(0x102b36, 0x102b36, 0x091d2b, 0x091d2b);
    bg.fillRect(0, 0, 540, 960);
    bg.fillStyle(0x193840, 1);
    bg.fillTriangle(0, 245, 115, 185, 220, 245);
    bg.fillTriangle(180, 245, 337, 163, 540, 245);
    bg.fillStyle(0x10252f, 1);
    bg.fillTriangle(0, 279, 181, 213, 325, 279);
    bg.fillTriangle(270, 279, 455, 209, 540, 279);
    bg.fillStyle(0x173b43, 1);
    bg.fillRect(0, 285, 540, 490);
    for (const y of Object.values(laneY)) {
      bg.fillStyle(0x23464a, 1);
      bg.fillRoundedRect(38, y - 34, 464, 68, 32);
      bg.lineStyle(2, 0xb2a575, 0.32);
      bg.strokeRoundedRect(38, y - 34, 464, 68, 32);
      bg.lineStyle(1, 0xe3d6a0, 0.15);
      for (let x = 85; x < 480; x += 36) bg.lineBetween(x, y, x + 16, y);
      this.drawBase(bg, 39, y, 0xd84b5e);
      this.drawBase(bg, 501, y, 0x3ab7d8);
    }
    bg.fillStyle(0x0c2330, 1);
    bg.fillRect(0, 790, 540, 170);
    bg.lineStyle(2, 0xb89a67, 0.35);
    bg.lineBetween(0, 789, 540, 789);
    this.unitsGraphics = this.add.graphics();
  }

  private drawBase(g: Phaser.GameObjects.Graphics, x: number, y: number, c: number) {
    g.fillStyle(0x071923, 0.9);
    g.fillRoundedRect(x - 23, y - 29, 46, 58, 6);
    g.fillStyle(c, 1);
    g.fillTriangle(x - 18, y - 23, x, y - 44, x + 18, y - 23);
    g.fillRect(x - 15, y - 22, 30, 40);
    g.fillStyle(0xf8e6ad, 0.85);
    g.fillRect(x - 4, y - 14, 8, 13);
  }

  setSnapshot(snapshot: Snapshot) {
    const active = new Set<number>();
    for (const unit of snapshot.match_state.units) {
      active.add(unit.id);
      const x = 75 + unit.x * 0.39;
      const mover = this.movers.get(unit.id);
      if (mover) {
        mover.targetX = x;
        mover.unit = unit;
      } else {
        this.movers.set(unit.id, { x, targetX: x, unit });
      }
    }
    for (const id of this.movers.keys()) if (!active.has(id)) this.movers.delete(id);
  }

  update(_time: number, delta: number) {
    const g = this.unitsGraphics;
    g.clear();
    for (const mover of this.movers.values()) {
      mover.x = Phaser.Math.Linear(mover.x, mover.targetX, Math.min(1, delta / 130));
      const { unit } = mover;
      const x = mover.x;
      const y = laneY[unit.lane] + (unit.id % 3 - 1) * 10;
      const radius = unit.kind === 'hero' ? 16 : unit.kind === 'tank' ? 12 : unit.kind === 'archer' ? 8 : 9;
      g.fillStyle(0x071923, 0.8);
      g.fillCircle(x + 2, y + 4, radius + 3);
      g.fillStyle(color[unit.team], 1);
      g.fillCircle(x, y, radius);
      g.lineStyle(2, 0xf8e6ad, unit.kind === 'hero' ? 1 : 0.38);
      g.strokeCircle(x, y, radius);
      if (unit.kind === 'hero') {
        g.fillStyle(0xf8e6ad, 1);
        g.fillTriangle(x - 7, y - 15, x, y - 25, x + 7, y - 15);
      } else if (unit.kind === 'archer') {
        g.lineStyle(2, 0xf8e6ad, 1);
        g.lineBetween(x + (unit.team === 'red' ? 4 : -4), y - 5, x + (unit.team === 'red' ? 9 : -9), y + 5);
      }
    }
  }
}

const battle = new BattleScene();
new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: 540,
  height: 960,
  backgroundColor: '#102b36',
  scale: { mode: Phaser.Scale.FIT, autoCenter: Phaser.Scale.CENTER_BOTH },
  scene: [battle],
  render: { antialias: true },
});

let latestRound = 0;
let latestTick = 0;
let team: Team | null = null;
const viewerId = crypto.randomUUID();
function showSnapshot(snapshot: Snapshot) {
  if (snapshot.version !== 1) return;
  const m = snapshot.match_state;
  if (m.round < latestRound || (m.round === latestRound && m.tick < latestTick)) return;
  if (latestRound > 0 && m.round > latestRound) {
    team = null;
    document.querySelectorAll('[data-team]').forEach(button => button.classList.remove('active'));
    $('message').textContent = 'Vòng mới: chọn phe để gửi quà.';
  }
  latestRound = m.round;
  latestTick = m.tick;
  $('red-hp').textContent = String(m.red_base_hp);
  $('blue-hp').textContent = String(m.blue_base_hp);
  $('round').textContent = String(m.round).padStart(2, '0');
  const seconds = Math.max(0, Math.ceil((snapshot.rules.max_ticks - m.tick) / 10));
  $('timer').textContent = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
  $('red-bar').style.width = `${m.red_base_hp / snapshot.rules.base_hp * 50}%`;
  $('blue-bar').style.width = `${m.blue_base_hp / snapshot.rules.base_hp * 50}%`;
  const result = $('result');
  result.hidden = m.outcome === null;
  if (m.outcome) result.textContent = m.outcome === 'draw' ? 'HÒA TRẬN' : `${m.outcome === 'red' ? 'HỎA QUỐC' : 'THỦY QUỐC'} CHIẾN THẮNG`;
  battle.setSnapshot(snapshot);
  $('connection').textContent = snapshot.paused ? 'Đã tạm dừng' : socket.connected ? 'Đang trực tuyến' : 'Mất kết nối';
}

const socket = io(serverUrl, { transports: ['websocket'], reconnection: true });
socket.on('connect', () => { $('connection').textContent = 'Đang trực tuyến'; $('message').textContent = 'Đã kết nối server.'; });
socket.on('disconnect', () => { $('connection').textContent = 'Mất kết nối'; $('message').textContent = 'Đang thử kết nối lại...'; });
socket.on('match.snapshot.v1', showSnapshot);
fetch(`${serverUrl}/api/matches/current`).then(r => r.json()).then(showSnapshot).catch(() => { $('message').textContent = 'Chưa kết nối được server Rust.'; });

async function sendEvent(body: Record<string, unknown>): Promise<EventResponse | null> {
  try {
    const response = await fetch(`${serverUrl}/api/dev/events`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ version: 1, event_id: crypto.randomUUID(), user_id: viewerId, ...body }),
    });
    const result = await response.json() as EventResponse;
    $('message').textContent = response.ok ? `${result.status}: ${result.reason}` : `Lỗi ${response.status}: ${result.reason}`;
    return result;
  } catch { $('message').textContent = 'Không gửi được sự kiện. Kiểm tra server và KC_DEV_MODE.'; return null; }
}

document.querySelectorAll<HTMLButtonElement>('[data-team]').forEach(button => {
  button.addEventListener('click', async () => {
    const requested = button.dataset.team as Team;
    if (team && team !== requested) {
      $('message').textContent = 'Phe đã khóa trong vòng này. Chọn lại ở vòng sau.';
      return;
    }
    const requestedRound = latestRound;
    const result = await sendEvent({ kind: 'comment', comment: requested === 'red' ? '#red' : '#blue' });
    if (requestedRound === latestRound && (result?.reason === 'team_selected' || result?.reason === 'already_on_team')) {
      team = requested;
      document.querySelectorAll('[data-team]').forEach(b => b.classList.remove('active'));
      button.classList.add('active');
    }
  });
});
document.querySelectorAll<HTMLButtonElement>('[data-gift]').forEach(button => {
  button.addEventListener('click', () => { void sendEvent({ kind: 'gift', gift_id: button.dataset.gift, count: 1 }); });
});
