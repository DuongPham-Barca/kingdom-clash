import Phaser from 'phaser';
import type { BattleCue } from './battle-cue';
import type { BattleFocus } from './battle-focus';
import type { FlankDirection, FlankSwitchSnapshot } from './flank-switch';
import type { SeriesSnapshot } from './series-recap';
import type { StoneBridgeRules, StoneBridgeSnapshot, StoneGate } from './stone-bridge';
import { cartResultTicks, type CartRules, type CartSnapshot } from './supply-cart';
import cannonUrl from './assets/rampart-cannon.webp?url';
import soldierSwingUrl from './assets/soldier-swing.webp?url';
import troopsUrl from './assets/troops.webp?url';

export type Team = 'red' | 'blue';
export type Lane = 'top' | 'middle' | 'bottom';
export type GiantKind = 'giant_guard' | 'giant_warlord';
type Kind = 'soldier' | 'archer' | 'tank' | 'hero' | GiantKind;
type SkillArea = { origin_x: number; min_x: number; max_x: number };
type Windup = { starts_tick: number; impact_tick: number; area: SkillArea };
type GiantImpact = {
  unit_id: number; sequence: number; tick: number; kind: GiantKind;
  lane: Lane; team: Team; area: SkillArea; hit_count: number;
};
type Unit = {
  id: number; team: Team; lane: Lane; kind: Kind; hp: number; x: number;
  cooldown: number; ability_cooldown: number;
  giant?: { max_hp: number; expires_tick: number; windup: Windup | null };
};
type Deployment = { lane: Lane; spawned: number };
type Flag =
  | { status: 'waiting' | 'empty' | 'contested' }
  | { status: 'holding'; team: Team; ticks: number }
  | { status: 'captured'; team: Team; tick: number; spawned: number };
export type Reinforcements = {
  revision: number;
  vote: { index: number; close_tick: number; red: number[]; blue: number[] } | null;
  last_vote: { index: number; tick: number; red: Deployment | null; blue: Deployment | null } | null;
  flag: Flag;
};
export type Snapshot = {
  version: number;
  paused: boolean;
  battle_cue?: BattleCue;
  series?: SeriesSnapshot;
  rules: { version: number; max_ticks: number; base_hp: number; phase_5a?: { flag_hold_ticks: number }; phase_5d?: CartRules; phase_5e?: StoneBridgeRules };
  match_state: {
    tick: number; round: number; red_base_hp: number; blue_base_hp: number;
    units: Unit[]; outcome: Team | 'draw' | null; reinforcements?: Reinforcements; giant_impacts?: GiantImpact[];
    supply_cart?: CartSnapshot;
    stone_bridge?: StoneBridgeSnapshot;
    flank_switch?: FlankSwitchSnapshot;
  };
};

const laneY: Record<Lane, number> = { top: 325, middle: 501, bottom: 658 };
const accent: Record<Team, number> = { red: 0xff714b, blue: 0x65daff };
const frames: Record<Kind, number> = { soldier: 0, archer: 1, tank: 2, hero: 3, giant_guard: 2, giant_warlord: 3 };
const sizes: Record<Kind, number> = { soldier: 42, archer: 47, tank: 62, hero: 86, giant_guard: 104, giant_warlord: 112 };
const strides: Record<Kind, number> = { soldier: 1.9, archer: 1.5, tank: 0.9, hero: 1.25, giant_guard: 1.25, giant_warlord: 1.5 };
const lunges: Record<Kind, number> = { soldier: 3, archer: -2.5, tank: 3.5, hero: 8, giant_guard: 6, giant_warlord: 9 };
const gateCrack = [[0, -11], [-4, -7], [2, -4], [-3, 1], [4, 6], [1, 11]] as const;
const attackDuration = 340;
const giantImpactDuration = 480;
const hitDuration = 175;
const entryDuration = 280;
const unitX = (x: number) => 43 + x * 0.454;
const footY = (unit: Unit) => laneY[unit.lane] + (unit.id % 3 - 1) * 8;
const direction = (team: Team) => team === 'red' ? 1 : -1;
const damping = (elapsed: number, speed: number) => 1 - Math.exp(-Math.min(elapsed, 60) / speed);

type Point = { x: number; y: number };
type Mover = {
  unit: Unit; sprite: Phaser.GameObjects.Image; peakHp: number; x: number; feet: number;
  stride: number; phase: number; attack: number; hit: number; entry: number; pose: number;
};
type Cannon = { anchor: Point; sprite: Phaser.GameObjects.Image; recoil: number };
type Pulse = { x: number; y: number; color: number; elapsed: number; big: boolean };
type Shot = { from: Point; to: Point; color: number; elapsed: number; shell: boolean };
type Fallen = { sprite: Phaser.GameObjects.Image; x: number; y: number; elapsed: number; direction: number };

export class BattleScene extends Phaser.Scene {
  private movers = new Map<number, Mover>();
  private cannons = new Map<Team, Cannon>();
  private pulses: Pulse[] = [];
  private shots: Shot[] = [];
  private fallen: Fallen[] = [];
  private shadows!: Phaser.GameObjects.Graphics;
  private effects!: Phaser.GameObjects.Graphics;
  private pending?: Snapshot;
  private focus?: BattleFocus;
  private battleCue?: { cue: BattleCue; expiresAt: number };
  private gateHoldTicks = 0;
  private giantFlashes = new Map<number, { impact: GiantImpact; elapsed: number }>();
  private giantSequences = new Map<number, number>();
  private elapsedSinceSnapshot = 0;
  private cartView?: { cart: CartSnapshot; rules: CartRules; x: number };
  private gates: StoneGate[] = [];
  private flankRoutes: { team: Team; target: FlankDirection }[] = [];
  private round = 0;
  private tick = 0;
  private running = false;
  private readonly motionPreference = matchMedia('(prefers-reduced-motion: reduce)');

  constructor() { super('battle'); }

  preload() {
    this.load.spritesheet('troops', troopsUrl, { frameWidth: 128, frameHeight: 128 });
    this.load.spritesheet('soldier-swing', soldierSwingUrl, { frameWidth: 128, frameHeight: 128 });
    this.load.image('rampart-cannon', cannonUrl);
  }

  create() {
    this.addRampartCannons();
    this.shadows = this.add.graphics().setDepth(1);
    this.effects = this.add.graphics().setDepth(900);
    if (this.pending) {
      this.setSnapshot(this.pending, false, this.focus);
      this.pending = undefined;
    }
  }

  private addRampartCannons() {
    // Anchors match the roof decks of the two gates in the battlefield plate.
    const decks = [
      { x: 31, y: 255, team: 'red', tint: 0xffc9a8 },
      { x: 509, y: 254, team: 'blue', tint: 0xc6e8ff },
    ] as const;
    const shadows = this.add.graphics();
    for (const { x, y, team, tint } of decks) {
      shadows.fillStyle(0x070c15, 0.55);
      shadows.fillEllipse(x, y - 1, 43, 7);
      const cannon = this.add.image(x, y, 'rampart-cannon')
        .setOrigin(0.5, 1).setFlipX(team === 'blue').setTint(tint).setDepth(2);
      cannon.setScale(57 / cannon.width);
      this.cannons.set(team, { anchor: { x, y }, sprite: cannon, recoil: 0 });
    }
  }

  setSnapshot(snapshot: Snapshot, animateSnapshot = false, focus?: BattleFocus) {
    this.focus = focus;
    if (!this.effects) {
      this.pending = snapshot;
      return;
    }
    const { round, tick, units, outcome, giant_impacts, flank_switch } = snapshot.match_state;
    const sameRound = this.round === round;
    const elapsedTicks = sameRound ? tick - this.tick : 0;
    const continuous = sameRound && elapsedTicks >= 0 && elapsedTicks <= 6;
    const animate = continuous && !this.motionPreference.matches;
    this.running = !snapshot.paused && outcome === null;
    const cue = snapshot.battle_cue;
    this.battleCue = cue && !outcome ? { cue, expiresAt: performance.now() + cue.remaining_ms } : undefined;
    this.observeCart(snapshot, this.running && continuous && animateSnapshot);
    this.observeStoneBridge(snapshot, this.running && animate && animateSnapshot);
    this.flankRoutes = !outcome && flank_switch?.status === 'announced'
      ? (['red', 'blue'] as const).flatMap(team => {
        const target = flank_switch[team].target;
        return target ? [{ team, target }] : [];
      }) : [];
    if (!sameRound) {
      for (const { sprite } of this.movers.values()) sprite.destroy();
      this.movers.clear();
      this.giantSequences.clear();
      this.round = round;
    }
    if (!continuous || !animateSnapshot || outcome) this.giantFlashes.clear();
    if (!continuous) this.clearEffects();
    if (!sameRound || tick !== this.tick || !animateSnapshot) this.elapsedSinceSnapshot = 0;
    this.tick = tick;
    for (const impact of giant_impacts ?? []) {
      if (impact.sequence <= (this.giantSequences.get(impact.unit_id) ?? 0)) continue;
      this.giantSequences.set(impact.unit_id, impact.sequence);
      if (animate && animateSnapshot && !outcome) {
        this.giantFlashes.set(impact.unit_id, { impact, elapsed: 0 });
      }
    }

    const active = new Set<number>();
    for (const unit of units) {
      active.add(unit.id);
      const mover = this.movers.get(unit.id);
      if (mover) {
        const changedLane = mover.unit.lane !== unit.lane;
        if (!animate || !animateSnapshot || !this.running) mover.feet = footY(unit);
        if (!continuous || Math.abs(unitX(unit.x) - mover.x) > 62) {
          mover.x = unitX(unit.x);
          mover.attack = mover.hit = mover.entry = mover.stride = 0;
          mover.sprite.clearTint();
        } else if (changedLane) {
          mover.attack = mover.hit = 0;
        } else if (animate) {
          this.observeCombat(mover, unit, elapsedTicks, units);
        }
        mover.peakHp = Math.max(mover.peakHp, unit.hp);
        mover.unit = unit;
        continue;
      }

      const frame = frames[unit.kind] + (unit.team === 'blue' ? 4 : 0);
      const size = sizes[unit.kind];
      const soldier = unit.kind === 'soldier';
      const sprite = this.add.image(unitX(unit.x), footY(unit), soldier ? 'soldier-swing' : 'troops', frame)
        .setOrigin(0.5, soldier ? 0.94 : 1).setDisplaySize(size, size).setFlipX(unit.team === 'blue')
        .setDepth(footY(unit) + (unit.giant ? 32 : unit.kind === 'hero' ? 12 : 0));
      this.movers.set(unit.id, {
        unit, sprite, peakHp: unit.giant?.max_hp ?? unit.hp, x: unitX(unit.x), feet: footY(unit), stride: 0, phase: unit.id * 1.71,
        attack: 0, hit: 0, entry: animate ? entryDuration : 0, pose: 0,
      });
    }

    for (const [id, { sprite, unit }] of this.movers) {
      if (active.has(id)) continue;
      if (animate && this.fallen.length < 48) {
        this.fallen.push({ sprite, x: sprite.x, y: sprite.y, elapsed: 0, direction: direction(unit.team) });
      } else {
        sprite.destroy();
      }
      this.movers.delete(id);
    }
  }

  private observeCart(snapshot: Snapshot, interpolate: boolean) {
    const rules = snapshot.rules.phase_5d;
    const { supply_cart: cart, tick, outcome } = snapshot.match_state;
    const shown = cart?.status === 'active' || (cart?.status === 'delivered' && tick - cart.tick < cartResultTicks);
    if (!rules || !cart || !shown || outcome) {
      this.cartView = undefined;
      return;
    }
    const x = interpolate && this.cartView ? this.cartView.x : unitX(cart.x);
    this.cartView = { cart, rules, x };
  }

  private observeStoneBridge(snapshot: Snapshot, animate: boolean) {
    const { stone_bridge: bridge, outcome } = snapshot.match_state;
    const previous = this.gates;
    this.gates = outcome ? [] : bridge?.gates.filter(gate => gate.status !== 'waiting') ?? [];
    this.gateHoldTicks = snapshot.rules.phase_5e?.hold_ticks ?? 0;
    const focus = this.focus;
    if (!animate || focus?.kind !== 'gate-bonus') return;
    for (const gate of this.gates) {
      const oldGate = previous.find(old => old.owner === gate.owner);
      if (gate.owner === focus.owner && oldGate && oldGate.breached_tick === undefined && gate.breached_tick !== undefined) {
        this.pulse(unitX(gate.owner === 'red' ? 25 : 975), laneY.top - 14, 0xffd99c, true);
      }
    }
  }

  private drawFlankRoutes() {
    for (const { team, target } of this.flankRoutes) {
      const x = unitX(team === 'red' ? 413 : 587);
      const sign = target === 'top' ? -1 : 1;
      const from = laneY.middle + sign * 18;
      const to = laneY[target] - sign * 27;
      const featured = this.focus?.kind === 'flank';
      if (featured) {
        this.effects.lineStyle(16, accent[team], .24);
        this.effects.lineBetween(x, from, x, to - sign * 7);
      }
      this.effects.lineStyle(9, 0x090f1b, 0.88);
      this.effects.lineBetween(x, from, x, to - sign * 7);
      this.effects.fillStyle(0x090f1b, 0.95);
      this.effects.fillTriangle(x, to + sign * 3, x - 15, to - sign * 15, x + 15, to - sign * 15);
      this.effects.lineStyle(4, accent[team], featured ? .95 : .63);
      this.effects.lineBetween(x, from, x, to - sign * 8);
      this.effects.fillStyle(accent[team], featured ? 1 : .68);
      this.effects.fillTriangle(x, to, x - 10, to - sign * 12, x + 10, to - sign * 12);
    }
  }

  private drawBattleCue(time: number, reduced: boolean) {
    const active = this.battleCue;
    if (!active || active.expiresAt <= performance.now()) return;
    const { lane, team, kind } = active.cue;
    const board = this.shadows;
    const y = laneY[lane] + 18;
    const color = accent[team];
    const facing = direction(team);
    const center = unitX(kind === 'mark_lane' ? 500 : team === 'red' ? 345 : 655);
    const alpha = reduced ? .8 : .72 + Math.sin(time / 230) * .12;
    board.fillStyle(color, .22);
    board.fillEllipse(center, y, kind === 'mark_lane' ? 210 : 142, 36);
    board.lineStyle(2.5, color, alpha);

    if (kind === 'mark_lane') {
      for (const side of [-1, 1]) {
        const edge = center + side * 100;
        board.lineBetween(edge, y - 14, edge, y + 14);
        board.lineBetween(edge, y - 14, edge - side * 16, y - 14);
        board.lineBetween(edge, y + 14, edge - side * 16, y + 14);
      }
      return;
    }

    if (kind === 'charge') {
      const slide = reduced ? 0 : (time % 2200) / 110;
      for (let index = -1; index <= 1; index++) {
        const x = center + facing * (index * 29 + slide);
        board.lineBetween(x - facing * 13, y - 10, x, y);
        board.lineBetween(x, y, x - facing * 13, y + 10);
      }
      return;
    }

    board.fillStyle(color, alpha);
    for (let index = 0; index < 7; index++) {
      const x = center + (index - 3) * 18;
      const rise = reduced ? 8 : (time / 47 + index * 3) % 19;
      board.fillCircle(x, y + 8 - rise, index % 2 ? 2.4 : 3.2);
    }
  }

  private drawGateCrack(x: number, y: number, progress: number, featured: boolean) {
    this.effects.lineStyle(featured ? 2.5 : 1.6, featured ? 0xffdd96 : 0xffbc71, .64 + .36 * progress);
    const segments = progress * (gateCrack.length - 1);
    for (let i = 0; i < Math.ceil(segments); i++) {
      const [fromX, fromY] = gateCrack[i];
      const [toX, toY] = gateCrack[i + 1];
      const cut = Math.min(1, segments - i);
      this.effects.lineBetween(x + fromX, y + fromY, x + fromX + (toX - fromX) * cut, y + fromY + (toY - fromY) * cut);
    }
    if (progress >= .6) this.effects.lineBetween(x - 3, y + 1, x - 10, y + 5);
  }

  private drawStoneBridge() {
    for (const gate of this.gates) {
      const x = unitX(gate.owner === 'red' ? 25 : 975);
      const y = laneY.top + 18;
      const featured = !!(this.focus && 'owner' in this.focus && this.focus.owner === gate.owner);
      const broken = gate.breached_tick !== undefined;
      const progress = !broken && this.gateHoldTicks ? Math.min(1, gate.pressure_ticks / this.gateHoldTicks) : 0;
      const color = featured ? 0xffc47a : accent[gate.owner];

      if (featured) {
        this.effects.fillStyle(color, .16 + progress * .1);
        this.effects.fillEllipse(x, y + 6, 64, 29);
      }
      this.effects.fillStyle(0x101624, .92);
      this.effects.fillRoundedRect(x - 18, y - 13, 36, 26, 4);
      this.effects.lineStyle(featured ? 2 : 1, color, featured ? 1 : .58);

      if (broken) {
        this.effects.fillStyle(0x566173, .95);
        for (const sign of [-1, 1]) {
          const edge = x + sign * 15;
          const points = [
            { x: edge, y: y - 9 }, { x: x + sign * 6, y: y - 8 }, { x: x + sign * 3, y: y - 2 },
            { x: x + sign * 9, y: y + 1 }, { x: x + sign * 4, y: y + 8 }, { x: edge, y: y + 10 },
          ];
          this.effects.fillPoints(points, true);
          this.effects.strokePoints(points, true);
        }
      } else {
        this.effects.strokeRoundedRect(x - 16, y - 12, 32, 24, 4);
        this.effects.lineBetween(x - 8, y - 8, x - 8, y + 9);
        this.effects.lineBetween(x + 8, y - 8, x + 8, y + 9);
        if (progress > 0) this.drawGateCrack(x, y, progress, featured);
      }
    }
  }

  private drawSupplyCart(delta: number) {
    const view = this.cartView;
    if (!view) return;
    const { cart, rules } = view;
    const target = unitX(cart.x);
    view.x += (target - view.x) * (this.motionPreference.matches ? 1 : damping(delta, 88));
    const x = view.x;
    const y = laneY.bottom + 36;
    const left = unitX(rules.red_goal_x);
    const right = unitX(rules.blue_goal_x);
    const control = cart.status === 'active' ? cart.control : cart.status === 'delivered' ? cart.team : 'idle';
    const color = control === 'red' || control === 'blue' ? accent[control] : 0xe6bb75;

    this.effects.lineStyle(4, 0x101423, 0.78);
    this.effects.lineBetween(left, y + 9, right, y + 9);
    this.effects.lineStyle(1, 0xe4c494, 0.66);
    this.effects.lineBetween(left, y + 9, right, y + 9);
    for (const [goal, side] of [[left, 'red'], [right, 'blue']] as const) {
      this.effects.fillStyle(0x101423, 0.91);
      this.effects.fillCircle(goal, y + 9, 5);
      this.effects.lineStyle(1.5, accent[side], 0.94);
      this.effects.strokeCircle(goal, y + 9, 5);
    }

    this.effects.fillStyle(0x070a12, 0.8);
    this.effects.fillEllipse(x, y + 9, 36, 8);
    // Gold-edged freight crates and axle keep the silhouette readable at phone size.
    this.effects.fillStyle(0x332217, 1);
    this.effects.fillRoundedRect(x - 16, y - 9, 32, 14, 2);
    this.effects.fillStyle(0xac7041, 1);
    this.effects.fillRoundedRect(x - 12, y - 15, 23, 10, 2);
    this.effects.fillStyle(0xebc17c, 1);
    this.effects.fillRect(x - 9, y - 14, 2, 10);
    this.effects.fillRect(x + 6, y - 14, 2, 10);
    this.effects.fillRect(x - 15, y - 5, 30, 2);
    this.effects.fillStyle(0x292425, 1);
    this.effects.fillCircle(x - 10, y + 5, 5);
    this.effects.fillCircle(x + 10, y + 5, 5);
    this.effects.lineStyle(1.2, 0xd8b382, 1);
    this.effects.strokeCircle(x - 10, y + 5, 5);
    this.effects.strokeCircle(x + 10, y + 5, 5);
    this.effects.fillStyle(color, 1);
    if (cart.status === 'delivered') {
      this.effects.fillCircle(x, y - 21, 3);
    } else if (control === 'red' || control === 'blue') {
      const sign = control === 'red' ? -1 : 1;
      this.effects.fillTriangle(x + sign * 23, y - 4, x + sign * 17, y - 8, x + sign * 17, y);
    }
  }

  private clearEffects() {
    for (const { sprite } of this.fallen) sprite.destroy();
    this.fallen = [];
    this.pulses = [];
    this.shots = [];
    this.giantFlashes.clear();
    for (const cannon of this.cannons.values()) cannon.recoil = 0;
  }

  private observeCombat(mover: Mover, unit: Unit, ticks: number, units: Unit[]) {
    if (unit.hp < mover.unit.hp) {
      mover.hit = hitDuration;
      this.pulse(mover.sprite.x, mover.sprite.y - sizes[unit.kind] * 0.32, 0xffc596);
    }
    if (ticks === 0 || unit.cooldown <= Math.max(0, mover.unit.cooldown - ticks)) return;

    mover.attack = attackDuration;
    if (unit.kind === 'hero' && unit.ability_cooldown > Math.max(0, mover.unit.ability_cooldown - ticks)) {
      this.pulse(mover.sprite.x + direction(unit.team) * 12, footY(unit), 0xffd384, true);
    }
    if (unit.kind !== 'archer' || this.shots.length >= 32) return;

    // The snapshot does not expose an attack target. Use a nearby rival on the same lane for the tracer.
    let rival: Unit | undefined;
    for (const other of units) {
      if (other.team === unit.team || other.lane !== unit.lane || Math.abs(other.x - unit.x) > 120) continue;
      if (!rival || Math.abs(other.x - unit.x) < Math.abs(rival.x - unit.x)) rival = other;
    }
    const nearBase = unit.team === 'red' ? unit.x >= 960 : unit.x <= 40;
    if (!rival && !nearBase) return;
    const from = { x: mover.sprite.x + direction(unit.team) * 8, y: mover.sprite.y - 20 };
    const to = rival ? { x: unitX(rival.x), y: footY(rival) - 15 } :
      { x: unitX(unit.team === 'red' ? 1000 : 0), y: footY(unit) - 17 };
    this.shots.push({ from, to, color: accent[unit.team], elapsed: 0, shell: false });
  }

  react(team: Team, lane: Lane, action: 'spawn' | 'heal' | 'strike') {
    if (!this.effects || this.motionPreference.matches) return;
    if (action === 'strike') {
      const cannon = this.cannons.get(team);
      if (!cannon || this.shots.length >= 32) {
        this.pulse(270, laneY[lane], accent[team], true);
        return;
      }
      cannon.recoil = 400;
      const from = { x: cannon.anchor.x + direction(team) * 24, y: cannon.anchor.y - 37 };
      this.pulse(from.x, from.y, 0xffd78a);
      this.shots.push({ from, to: { x: 270, y: laneY[lane] - 3 }, color: accent[team], elapsed: 0, shell: true });
      return;
    }
    this.pulse(team === 'red' ? 61 : 479, laneY[lane], action === 'heal' ? 0x85ef9b : accent[team], true);
  }

  private pulse(x: number, y: number, color: number, big = false) {
    if (this.motionPreference.matches || this.pulses.length >= 56) return;
    this.pulses.push({ x, y, color, elapsed: 0, big });
  }

  update(time: number, delta: number) {
    if (!this.effects) return;
    const reduced = this.motionPreference.matches;
    if (reduced && (this.fallen.length || this.pulses.length || this.shots.length || this.giantFlashes.size)) this.clearEffects();
    if (this.running) this.elapsedSinceSnapshot = Math.min(195, this.elapsedSinceSnapshot + delta);
    this.shadows.clear();
    this.effects.clear();
    this.drawBattleCue(time, reduced);
    for (const [team, cannon] of this.cannons) {
      const { anchor, sprite } = cannon;
      cannon.recoil = Math.max(0, cannon.recoil - delta);
      const kick = reduced ? 0 : Math.pow(cannon.recoil / 400, 2);
      sprite.setPosition(anchor.x - direction(team) * kick * 6, anchor.y - kick * 2);
      sprite.setAngle(-direction(team) * kick * 7);
    }

    for (const mover of this.movers.values()) {
      const { sprite, unit, peakHp } = mover;
      const target = unitX(unit.x);
      const nextFeet = footY(unit);
      const verticalGap = nextFeet - mover.feet;
      const vertical = verticalGap * (reduced || Math.abs(verticalGap) < 0.25 ? 1 : damping(delta, 76));
      mover.feet += vertical;
      const feet = mover.feet;
      if (this.focus?.kind === 'flank' && !reduced && this.running && Math.abs(verticalGap) > 5) {
        const wake = Math.min(28, Math.abs(verticalGap) * .45);
        this.shadows.lineStyle(5, accent[unit.team], .42);
        this.shadows.lineBetween(mover.x, feet, mover.x, feet - Math.sign(verticalGap) * wake);
      }
      const movement = (target - mover.x) * (reduced ? 1 : damping(delta, 92));
      mover.x += movement;
      const moving = this.running && (Math.abs(target - mover.x) > 0.38 || Math.abs(nextFeet - feet) > 0.38);
      mover.stride += ((moving ? 1 : 0) - mover.stride) * damping(delta, 80);
      mover.phase += Math.hypot(movement, vertical) * 0.47;
      mover.attack = reduced ? 0 : Math.max(0, mover.attack - delta);
      mover.hit = reduced ? 0 : Math.max(0, mover.hit - delta);
      mover.entry = reduced ? 0 : Math.max(0, mover.entry - delta);

      const size = sizes[unit.kind];
      const soldier = unit.kind === 'soldier';
      const spriteSize = soldier ? size * 1.19 : size;
      const attack = Math.sin(Math.PI * mover.attack / attackDuration);
      const hit = mover.hit / hitDuration;
      const join = mover.entry / entryDuration;
      const step = reduced ? 0 : Math.sin(mover.phase) * mover.stride;
      const idle = reduced || !this.running ? 0 : Math.sin(time / 400 + unit.id) * (1 - mover.stride);
      const facing = direction(unit.team);
      const windup = unit.giant?.windup;
      const charge = windup ? Phaser.Math.Clamp(
        (this.tick - windup.starts_tick + this.elapsedSinceSnapshot / 100) /
        (windup.impact_tick - windup.starts_tick), 0, 1,
      ) : 0;
      const flash = this.giantFlashes.get(unit.id);
      const impact = flash ? Math.sin(Math.PI * flash.elapsed / giantImpactDuration) : 0;
      const guard = unit.kind === 'giant_guard';
      const windupPose = reduced ? 0 : charge;
      const specialX = guard ? -8 * windupPose + 23 * impact : 2 * impact;
      const specialY = guard ? 1.5 * windupPose : -9 * windupPose + 4 * impact;
      const heightScale = 1 + idle * 0.019 - join * 0.15 + attack * 0.025 + (guard ? -0.06 : 0.07) * windupPose;
      sprite.setPosition(mover.x + facing * (attack * lunges[unit.kind] - 3.5 * hit + specialX),
        feet - Math.abs(step) * strides[unit.kind] + specialY);
      const depth = feet + (unit.giant ? 32 : unit.kind === 'hero' ? 12 : 0);
      if (sprite.depth !== depth) sprite.setDepth(depth);
      sprite.setAngle(facing * (step * 2.2 + attack * (soldier ? 2.5 : 8) - hit * 6
        + (guard ? -12 : -10) * windupPose + (guard ? 13 : 25) * impact));
      sprite.setScale(spriteSize / sprite.width * (1 - join * 0.10), spriteSize / sprite.height * heightScale);
      sprite.setAlpha(1 - join * 0.58);
      if (hit > 0.48) sprite.setTint(0xffc497);
      else if (sprite.isTinted) sprite.clearTint();
      if (soldier) this.drawSwordSwing(mover, facing);

      if (windup) this.drawGiantWarning(unit, windup.area, charge);
      if (unit.giant || unit.kind === 'hero') {
        this.shadows.fillStyle(accent[unit.team], 0.14);
        this.shadows.fillEllipse(sprite.x, feet - 2, size * 0.92, 20);
        this.shadows.lineStyle(unit.giant ? 3 : 2, unit.giant && guard ? accent[unit.team] : 0xffdb82, 0.87);
        this.shadows.strokeEllipse(sprite.x, feet - 2, size * 0.91, 17);
      }
      this.shadows.fillStyle(0x090d15, 0.58);
      this.shadows.fillEllipse(sprite.x, feet, size * 0.69, 8);
      this.shadows.lineStyle(unit.kind === 'hero' ? 2 : 1, accent[unit.team], 0.74);
      this.shadows.strokeEllipse(sprite.x, feet, size * 0.69, 9);

      if (unit.giant || unit.kind === 'hero' || unit.hp < peakHp) {
        const bar = size * 0.5;
        this.effects.fillStyle(0x080b13, 0.9);
        this.effects.fillRoundedRect(sprite.x - bar / 2 - 1, feet + 5, bar + 2, 4, 2);
        this.effects.fillStyle(accent[unit.team], 1);
        this.effects.fillRect(sprite.x - bar / 2, feet + 6, bar * unit.hp / peakHp, 2);
      }
    }

    this.fallen = this.fallen.filter(fallen => {
      fallen.elapsed += delta;
      const progress = fallen.elapsed / 260;
      if (progress >= 1) {
        fallen.sprite.destroy();
        return false;
      }
      fallen.sprite.setPosition(fallen.x - fallen.direction * progress * 7, fallen.y + progress * 2);
      fallen.sprite.setAngle(-fallen.direction * progress * 17).setAlpha(Math.pow(1 - progress, 1.5));
      return true;
    });

    this.drawShots(delta);
    this.drawGiantImpacts(delta);

    this.pulses = this.pulses.filter(pulse => {
      pulse.elapsed += delta;
      const progress = pulse.elapsed / (pulse.big ? 620 : 190);
      if (progress >= 1) return false;
      const radius = pulse.big ? 8 + progress * 35 : 4 + progress * 11;
      this.effects.lineStyle(pulse.big ? 3 : 1.5, pulse.color, (1 - progress) * 0.8);
      this.effects.strokeEllipse(pulse.x, pulse.y, radius * 2, radius * (pulse.big ? 0.8 : 1.25));
      if (pulse.big) {
        for (let index = 0; index < 6; index++) {
          const angle = index * Math.PI / 3;
          this.effects.fillStyle(pulse.color, (1 - progress) * 0.95);
          this.effects.fillCircle(pulse.x + Math.cos(angle) * radius, pulse.y + Math.sin(angle) * radius * 0.48 - progress * 18, 2);
        }
      }
      return true;
    });
    this.drawFlankRoutes();
    this.drawStoneBridge();
    this.drawSupplyCart(delta);
  }

  private drawGiantWarning(unit: Unit, area: SkillArea, charge: number) {
    const left = unitX(Phaser.Math.Clamp(area.min_x, 0, 1000));
    const right = unitX(Phaser.Math.Clamp(area.max_x, 0, 1000));
    const center = (left + right) / 2;
    const y = laneY[unit.lane] + 12;
    const color = unit.kind === 'giant_guard' ? accent[unit.team] : 0xffcb74;
    this.effects.fillStyle(color, 0.36 + charge * 0.24);
    this.effects.lineStyle(2, 0xfff2c9, 0.9);
    if (unit.kind === 'giant_guard') {
      const sign = direction(unit.team);
      this.effects.fillRoundedRect(left, y - 6, right - left, 12, 4);
      for (let step = 1; step <= 3; step++) {
        const x = left + (right - left) * step / 4;
        this.effects.lineBetween(x - sign * 4, y - 5, x + sign * 3, y);
        this.effects.lineBetween(x + sign * 3, y, x - sign * 4, y + 5);
      }
    } else {
      this.effects.fillEllipse(center, y, right - left, 24);
      this.effects.strokeEllipse(center, y, right - left, 24);
      this.effects.strokeEllipse(center, y, Math.max(6, (right - left) * charge), 10 + charge * 7);
    }
  }

  private drawGiantImpacts(delta: number) {
    for (const [id, flash] of this.giantFlashes) {
      const { impact, elapsed } = flash;
      const progress = elapsed / giantImpactDuration;
      const alpha = (1 - progress) * (impact.hit_count ? 1 : 0.55);
      const y = laneY[impact.lane] + 4;
      const { origin_x, min_x, max_x } = impact.area;
      const origin = unitX(origin_x);
      const clampX = (x: number) => unitX(Phaser.Math.Clamp(x, 0, 1000));
      if (impact.kind === 'giant_guard') {
        const facing = direction(impact.team);
        const end = clampX(facing > 0 ? max_x : min_x);
        const head = Phaser.Math.Linear(origin, end, Math.min(1, progress * 2.8));
        this.effects.lineStyle(5, accent[impact.team], alpha * 0.75);
        this.effects.lineBetween(origin, y, head, y);
        this.effects.lineStyle(2, 0xffeed0, alpha);
        this.effects.lineBetween(head - facing * 9, y - 9, head, y);
        this.effects.lineBetween(head, y, head - facing * 9, y + 9);
      } else {
        const radius = Math.max(5, (clampX(max_x) - clampX(min_x)) * Math.min(1, progress * 2 + 0.18));
        this.effects.lineStyle(3, 0xffcf79, alpha);
        this.effects.strokeEllipse(origin, y, radius, 12 + progress * 22);
        this.effects.lineStyle(1.5, accent[impact.team], alpha);
        this.effects.strokeEllipse(origin, y, radius * 0.75, 8 + progress * 13);
      }
      if (this.running) flash.elapsed += delta;
      if (flash.elapsed >= giantImpactDuration) this.giantFlashes.delete(id);
    }
  }

  private drawSwordSwing(mover: Mover, facing: number) {
    const progress = 1 - mover.attack / attackDuration;
    const pose = mover.attack === 0 ? 0 : progress < 0.30 ? 1 : progress < 0.62 ? 2 : 3;
    if (pose !== mover.pose) {
      mover.sprite.setFrame(pose + (mover.unit.team === 'blue' ? 4 : 0));
      mover.pose = pose;
    }
    if (progress < 0.29 || progress > 0.72) return;

    const swing = (progress - 0.29) / 0.43;
    const head = -1.3 + swing * 2.5;
    const tail = Math.max(-1.5, head - 0.72);
    const x = mover.sprite.x + facing * 7;
    const y = mover.sprite.y - 20;
    this.effects.lineStyle(2.1, 0xffe7b8, Math.sin(Math.PI * swing) * 0.78);
    this.effects.beginPath();
    this.effects.moveTo(x + facing * Math.cos(tail) * 19, y + Math.sin(tail) * 19);
    for (let segment = 1; segment <= 4; segment++) {
      const angle = Phaser.Math.Linear(tail, head, segment / 4);
      this.effects.lineTo(x + facing * Math.cos(angle) * 19, y + Math.sin(angle) * 19);
    }
    this.effects.strokePath();
  }

  private drawShots(delta: number) {
    this.shots = this.shots.filter(shot => {
      shot.elapsed += delta;
      const progress = shot.elapsed / (shot.shell ? 640 : 200);
      if (progress >= 1) {
        if (shot.shell) this.pulse(shot.to.x, shot.to.y, 0xffce78, true);
        return false;
      }

      const point = (t: number) => ({
        x: Phaser.Math.Linear(shot.from.x, shot.to.x, t),
        y: Phaser.Math.Linear(shot.from.y, shot.to.y, t) - Math.sin(Math.PI * t) * (shot.shell ? 68 : 9),
      });
      const head = point(progress);
      const tail = point(Math.max(0, progress - (shot.shell ? 0.14 : 0.31)));
      this.effects.lineStyle(shot.shell ? 5 : 2, shot.color, 0.56);
      this.effects.lineBetween(tail.x, tail.y, head.x, head.y);
      this.effects.fillStyle(0xfff1ca, 0.96);
      this.effects.fillCircle(head.x, head.y, shot.shell ? 4 : 1.8);
      if (shot.shell) {
        this.effects.lineStyle(1.5, 0xffd18a, 0.8);
        this.effects.strokeCircle(head.x, head.y, 6);
      }
      return true;
    });
  }
}
