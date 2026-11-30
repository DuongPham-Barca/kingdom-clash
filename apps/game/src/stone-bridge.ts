import type { Snapshot, Team } from './battle-scene';

export type StoneBridgeRules = { hold_ticks: number; bonus_percent: number };
export type StoneGate = {
  owner: Team;
  attackers: number;
  defenders: number;
  pressure_ticks: number;
  status: 'waiting' | 'ready' | 'pressured' | 'warning' | 'breached' | 'spent' | 'closed';
  breached_tick?: number;
  bonus_ends_tick?: number;
};
export type StoneBridgeSnapshot = { opens_tick: number; gates: StoneGate[] };

const teamNames: Record<Team, string> = { red: 'Hỏa Quốc', blue: 'Thủy Quốc' };
function bindGate(owner: Team) {
  const panel = document.getElementById(`gate-${owner}`)!;
  return {
    panel,
    title: panel.querySelector('.gate-title')!,
    detail: panel.querySelector('.gate-detail')!,
    progress: panel.querySelector('progress')!,
  };
}
const hud = { red: bindGate('red'), blue: bindGate('blue') };

export function showStoneBridge({ match_state: state, rules, paused }: Snapshot) {
  const bridge = state.stone_bridge;
  const config = rules.phase_5e;
  for (const owner of ['red', 'blue'] as const) {
    const { panel, title, detail, progress } = hud[owner];
    const gate = bridge?.gates.find(candidate => candidate.owner === owner);
    if (!config || !gate || state.outcome || gate.status === 'waiting' || gate.status === 'closed') {
      panel.hidden = true;
      continue;
    }

    panel.hidden = false;
    panel.dataset.status = gate.status;
    const pressing = gate.status === 'pressured' || gate.status === 'warning';
    const breached = gate.status === 'breached' || gate.status === 'spent';
    const attacker = teamNames[owner === 'red' ? 'blue' : 'red'];
    const label = gate.status === 'warning' ? 'Cổng sắp vỡ'
      : breached ? 'Cổng đã vỡ'
      : pressing ? 'Cổng đang bị ép' : 'Cổng phòng thủ';
    const heading = `${teamNames[owner]} · ${label}`;
    if (title.textContent !== heading) title.textContent = heading;

    let caption = `${gate.attackers} công · ${gate.defenders} thủ`;
    if (gate.status === 'breached' && gate.bonus_ends_tick !== undefined) {
      const seconds = Math.max(1, Math.ceil((gate.bonus_ends_tick - state.tick) / 10));
      caption = `${attacker} +${config.bonus_percent}% sát thương căn cứ · ${seconds}s`;
    } else if (gate.status === 'spent') {
      caption = 'Đã hết thưởng sát thương';
    }
    if (paused && (pressing || gate.status === 'breached')) caption += ' · Tạm dừng';
    if (detail.textContent !== caption) detail.textContent = caption;
    progress.hidden = !pressing;
    if (pressing) {
      progress.max = config.hold_ticks;
      progress.value = gate.pressure_ticks;
    }
  }
}
