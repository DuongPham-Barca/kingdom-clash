import type { Lane, Snapshot, Team } from './battle-scene';

export type BattleCue = {
  id: number;
  team: Team;
  lane: Lane;
  kind: 'rally' | 'mark_lane' | 'charge';
  remaining_ms: number;
};

const teams = { red: 'Hỏa Quốc', blue: 'Thủy Quốc' };
const lanes = { top: 'Cầu Đá', middle: 'Trung Lộ', bottom: 'Bến Sông' };
const icons: Record<BattleCue['kind'], string> = { rally: '✦', mark_lane: '⚑', charge: '➤' };
const stage = document.getElementById('stage')!;
const panel = document.getElementById('battle-cue')!;
const icon = document.getElementById('battle-cue-icon')!;
const title = document.getElementById('battle-cue-title')!;
const detail = document.getElementById('battle-cue-detail')!;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
let activeId: number | undefined;
let expiry: ReturnType<typeof setTimeout> | undefined;

function clearCue() {
  activeId = undefined;
  panel.hidden = true;
  delete stage.dataset.markedLane;
  delete stage.dataset.markedTeam;
}

export function showBattleCue(snapshot: Snapshot) {
  clearTimeout(expiry);
  const cue = snapshot.battle_cue;
  if (!cue || cue.remaining_ms <= 0 || snapshot.match_state.outcome) {
    clearCue();
    return;
  }
  if (cue.id !== activeId) {
    activeId = cue.id;
    const team = teams[cue.team];
    const lane = lanes[cue.lane];
    title.textContent = cue.kind === 'rally' ? `Cổ vũ ${team}!`
      : cue.kind === 'charge' ? `${team} xung phong!` : `Chú ý ${lane}`;
    detail.textContent = cue.kind === 'mark_lane' ? team : lane;
    icon.textContent = icons[cue.kind];
    panel.dataset.team = cue.team;
    if (cue.kind === 'mark_lane') {
      stage.dataset.markedLane = cue.lane;
      stage.dataset.markedTeam = cue.team;
    } else {
      delete stage.dataset.markedLane;
      delete stage.dataset.markedTeam;
    }
    panel.hidden = false;
    panel.getAnimations().forEach(animation => animation.cancel());
    if (!reduced.matches) panel.animate([{ opacity: .2, scale: '.96' }, { opacity: 1, scale: '1' }], 200);
  }
  expiry = setTimeout(clearCue, cue.remaining_ms);
}
