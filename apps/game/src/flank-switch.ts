import type { Snapshot, Team } from './battle-scene';

export type FlankDirection = 'top' | 'bottom';
type FlankResult = { tick: number } & (
  | { outcome: 'no_votes' | 'tied' | 'insufficient' }
  | { outcome: 'transferred'; unit_ids: number[] }
);
type FlankSide = {
  top: number; bottom: number;
  target: FlankDirection | null;
  result: FlankResult | null;
};
export type FlankSwitchSnapshot = {
  opens_tick: number; closes_tick: number; moves_tick: number; revision: number;
  status: 'waiting' | 'open' | 'announced' | 'resolved' | 'cancelled';
  red: FlankSide; blue: FlankSide;
};

const hud = document.getElementById('flank-hud')!;
const heading = document.getElementById('flank-status')!;
const controls = document.getElementById('flank-controls')!;
const outputs = {
  red: document.getElementById('flank-red')!,
  blue: document.getElementById('flank-blue')!,
};
const hints = {
  top: document.getElementById('lane-top-flank')!,
  bottom: document.getElementById('lane-bottom-flank')!,
};
const teamNames: Record<Team, string> = { red: 'Hỏa Quốc', blue: 'Thủy Quốc' };
const destinations: Record<FlankDirection, string> = { top: 'Cầu Đá', bottom: 'Bến Sông' };
const resultTicks = 60;

function formatSide(side: FlankSide, flank: FlankSwitchSnapshot, tick: number): string | undefined {
  if (flank.status === 'open') return `Cầu ${side.top} · Sông ${side.bottom}`;
  if (flank.status === 'announced' && side.target) return `→ ${destinations[side.target]}`;
  const result = side.result;
  if (!result || tick - result.tick >= resultTicks) return undefined;
  switch (result.outcome) {
    case 'no_votes': return 'Không có phiếu';
    case 'tied': return 'Hòa phiếu · giữ đội hình';
    case 'insufficient': return 'Thiếu quân ở Trung Lộ';
    case 'transferred': return `${result.unit_ids.length} quân sang ${destinations[side.target!]}`;
  }
}

export function showFlankSwitch({ match_state: state, paused }: Snapshot) {
  const flank = state.flank_switch;
  controls.hidden = !flank;
  const open = flank?.status === 'open' && !state.outcome;
  hints.top.hidden = hints.bottom.hidden = !open;
  if (!flank || state.outcome || flank.status === 'waiting' || flank.status === 'cancelled') {
    hud.hidden = true;
    return;
  }

  const captions = {
    red: formatSide(flank.red, flank, state.tick),
    blue: formatSide(flank.blue, flank, state.tick),
  };
  hud.hidden = !captions.red && !captions.blue;
  if (hud.hidden) return;
  hud.dataset.status = flank.status;

  const seconds = (tick: number) => Math.ceil((tick - state.tick) / 10);
  const countdown = flank.status === 'open'
    ? `Chốt sau ${seconds(flank.closes_tick)}s` : `Chuyển sau ${seconds(flank.moves_tick)}s`;
  const title = flank.status === 'resolved' ? 'Kết quả đổi cánh'
    : `Đổi cánh · ${countdown}${paused ? ' · Tạm dừng' : ''}`;
  if (heading.textContent !== title) heading.textContent = title;
  for (const team of ['red', 'blue'] as const) {
    const element = outputs[team];
    const caption = captions[team];
    element.hidden = !caption;
    const text = caption ? `${teamNames[team]} · ${caption}` : '';
    if (element.textContent !== text) element.textContent = text;
  }
}
