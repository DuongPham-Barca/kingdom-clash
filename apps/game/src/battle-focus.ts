import type { Snapshot, Team } from './battle-scene';
import type { StoneGate } from './stone-bridge';

export type BattleFocus =
  | { kind: 'vote' | 'flank' }
  | { kind: 'gate-pressure' | 'gate-warning' | 'gate-bonus'; owner: Team };

function strongestGate(gates: StoneGate[], score: (gate: StoneGate) => number): StoneGate | undefined {
  return gates.reduce<StoneGate | undefined>((best, gate) =>
    !best || score(gate) > score(best) ? gate : best, undefined);
}

export function getBattleFocus({ match_state: state }: Snapshot): BattleFocus | undefined {
  if (state.outcome) return undefined;
  const gates = state.stone_bridge?.gates ?? [];
  const bonus = strongestGate(gates.filter(gate => gate.status === 'breached'),
    gate => gate.breached_tick ?? 0);
  if (bonus) return { kind: 'gate-bonus', owner: bonus.owner };

  const warning = strongestGate(gates.filter(gate => gate.status === 'warning'), gate => gate.pressure_ticks);
  if (warning) return { kind: 'gate-warning', owner: warning.owner };

  const flank = state.flank_switch;
  const transferring = flank?.status === 'resolved' && [flank.red, flank.blue].some(({ result }) =>
    result?.outcome === 'transferred' && state.tick - result.tick < 6);
  if (flank?.status === 'announced' || transferring) return { kind: 'flank' };

  const pressure = strongestGate(gates.filter(gate => gate.status === 'pressured'), gate => gate.pressure_ticks);
  if (pressure) return { kind: 'gate-pressure', owner: pressure.owner };

  if (flank?.status === 'open') return { kind: 'vote' };
  return undefined;
}
