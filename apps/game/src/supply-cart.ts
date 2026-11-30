import type { Snapshot, Team } from './battle-scene';

export type CartControl = 'idle' | 'contested' | Team;
export type CartRules = {
  spawn_tick: number; expires_tick: number;
  spawn_x: number; red_goal_x: number; blue_goal_x: number; radius: number; speed: number;
};
export type CartSnapshot = { x: number; red_units: number; blue_units: number } & (
  | { status: 'waiting' | 'closed' }
  | { status: 'active'; control: CartControl }
  | { status: 'delivered'; team: Team; tick: number; spawned: number }
  | { status: 'expired'; tick: number }
);

const hud = document.getElementById('cart-hud')!;
const title = document.getElementById('cart-status')!;
const detail = document.getElementById('cart-detail')!;
const teamNames: Record<Team, string> = { red: 'Hỏa Quốc', blue: 'Thủy Quốc' };
const states: Record<CartControl, string> = {
  red: '← Hỏa Quốc kéo xe',
  blue: 'Thủy Quốc kéo xe →',
  contested: 'Đang tranh xe',
  idle: 'Chờ hộ tống',
};
export const cartResultTicks = 60;

export function showSupplyCart({ match_state: state, rules, paused }: Snapshot) {
  const cart = state.supply_cart;
  const config = rules.phase_5d;
  if (!cart || !config || state.outcome || cart.status === 'closed') {
    hud.hidden = true;
    return;
  }

  let text: string;
  let caption: string;
  let control: CartControl = 'idle';
  if (cart.status === 'active') {
    text = states[cart.control];
    const remaining = Math.ceil((config.expires_tick - state.tick) / 10);
    caption = 'Đỏ ' + cart.red_units + ' · Xanh ' + cart.blue_units +
      ' · ' + (paused ? 'Tạm dừng · ' : '') + remaining + 's';
    control = cart.control;
  } else if (cart.status === 'waiting' && config.spawn_tick - state.tick <= 50) {
    text = 'Xe tiếp tế sắp đến Bến Sông';
    caption = (paused ? 'Tạm dừng · ' : '') + 'Còn ' + Math.ceil((config.spawn_tick - state.tick) / 10) + 's';
  } else if (cart.status === 'delivered' && state.tick - cart.tick < cartResultTicks) {
    control = cart.team;
    text = teamNames[cart.team] + ' nhận tiếp tế';
    caption = cart.spawned ? '+' + cart.spawned + ' quân · Bến Sông' : 'Đội hình đầy';
  } else if (cart.status === 'expired' && state.tick - cart.tick < cartResultTicks) {
    text = 'Hết giờ tiếp tế';
    caption = 'Bến Sông';
  } else {
    hud.hidden = true;
    return;
  }
  hud.hidden = false;
  hud.dataset.control = control;
  if (title.textContent !== text) title.textContent = text;
  if (detail.textContent !== caption) detail.textContent = caption;
}
