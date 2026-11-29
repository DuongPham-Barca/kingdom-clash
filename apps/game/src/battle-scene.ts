import Phaser from 'phaser';
import cannonUrl from './assets/rampart-cannon.webp?url';
import troopsUrl from './assets/troops.webp?url';

export type Team = 'red' | 'blue';
export type Lane = 'top' | 'middle' | 'bottom';
type Kind = 'soldier' | 'archer' | 'tank' | 'hero';
type Unit = { id: number; team: Team; lane: Lane; kind: Kind; hp: number; x: number };
export type Snapshot = {
  version: number;
  paused: boolean;
  rules: { max_ticks: number; base_hp: number };
  match_state: {
    tick: number; round: number; red_base_hp: number; blue_base_hp: number;
    units: Unit[]; outcome: Team | 'draw' | null;
  };
};

const laneY: Record<Lane, number> = { top: 325, middle: 501, bottom: 658 };
const accent: Record<Team, number> = { red: 0xff714b, blue: 0x65daff };
const frames: Record<Kind, number> = { soldier: 0, archer: 1, tank: 2, hero: 3 };
const sizes: Record<Kind, number> = { soldier: 42, archer: 47, tank: 62, hero: 86 };
const unitX = (x: number) => 43 + x * 0.454;
const footY = (unit: Unit) => laneY[unit.lane] + (unit.id % 3 - 1) * 8;

type Mover = { unit: Unit; sprite: Phaser.GameObjects.Image; peakHp: number };
type Pulse = { x: number; y: number; color: number; elapsed: number; big: boolean };

export class BattleScene extends Phaser.Scene {
  private movers = new Map<number, Mover>();
  private pulses: Pulse[] = [];
  private shadows!: Phaser.GameObjects.Graphics;
  private effects!: Phaser.GameObjects.Graphics;
  private pending?: Snapshot;
  private round = 0;
  private readonly reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

  constructor() { super('battle'); }

  preload() {
    this.load.spritesheet('troops', troopsUrl, { frameWidth: 128, frameHeight: 128 });
    this.load.image('rampart-cannon', cannonUrl);
  }

  create() {
    this.addRampartCannons();
    this.shadows = this.add.graphics().setDepth(1);
    this.effects = this.add.graphics().setDepth(900);
    if (this.pending) this.setSnapshot(this.pending);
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
    }
  }

  setSnapshot(snapshot: Snapshot) {
    if (!this.effects) {
      this.pending = snapshot;
      return;
    }
    const { round, units } = snapshot.match_state;
    const sameRound = this.round === round;
    if (!sameRound) {
      for (const { sprite } of this.movers.values()) sprite.destroy();
      this.movers.clear();
      this.pulses = [];
      this.round = round;
    }

    const active = new Set<number>();
    for (const unit of units) {
      active.add(unit.id);
      const mover = this.movers.get(unit.id);
      if (mover) {
        if (unit.hp < mover.unit.hp) this.pulse(mover.sprite.x, mover.sprite.y - 16, accent[unit.team]);
        mover.peakHp = Math.max(mover.peakHp, unit.hp);
        mover.unit = unit;
        continue;
      }

      const frame = frames[unit.kind] + (unit.team === 'blue' ? 4 : 0);
      const size = sizes[unit.kind];
      const sprite = this.add.image(unitX(unit.x), footY(unit), 'troops', frame)
        .setOrigin(0.5, 1).setDisplaySize(size, size).setFlipX(unit.team === 'blue')
        .setDepth(footY(unit) + (unit.kind === 'hero' ? 12 : 0));
      this.movers.set(unit.id, { unit, sprite, peakHp: unit.hp });
      if (sameRound && unit.kind !== 'soldier') this.pulse(sprite.x, sprite.y, accent[unit.team], true);
    }

    for (const [id, { sprite }] of this.movers) {
      if (active.has(id)) continue;
      sprite.destroy();
      this.movers.delete(id);
    }
  }

  react(team: Team, lane: Lane, action: 'spawn' | 'heal' | 'strike') {
    if (!this.effects) return;
    const x = action === 'strike' ? 270 : team === 'red' ? 61 : 479;
    this.pulse(x, laneY[lane], action === 'heal' ? 0x85ef9b : accent[team], true);
  }

  private pulse(x: number, y: number, color: number, big = false) {
    if (this.reducedMotion || this.pulses.length >= 56) return;
    this.pulses.push({ x, y, color, elapsed: 0, big });
  }

  update(time: number, delta: number) {
    if (!this.effects) return;
    this.shadows.clear();
    this.effects.clear();
    for (const { sprite, unit, peakHp } of this.movers.values()) {
      const target = unitX(unit.x);
      const feet = footY(unit);
      const moving = Math.abs(sprite.x - target) > 0.6;
      sprite.x += (target - sprite.x) * (this.reducedMotion ? 1 : Math.min(1, delta / 115));
      sprite.y = feet + (moving && !this.reducedMotion ? Math.sin(time / 80 + unit.id) * 1.5 : 0);
      const size = sizes[unit.kind];

      if (unit.kind === 'hero') {
        this.shadows.fillStyle(accent[unit.team], 0.14);
        this.shadows.fillEllipse(sprite.x, feet - 2, size * 0.92, 20);
        this.shadows.lineStyle(2, 0xffdb82, 0.8);
        this.shadows.strokeEllipse(sprite.x, feet - 2, size * 0.91, 17);
      }
      this.shadows.fillStyle(0x090d15, 0.58);
      this.shadows.fillEllipse(sprite.x, feet, size * 0.69, 8);
      this.shadows.lineStyle(unit.kind === 'hero' ? 2 : 1, accent[unit.team], 0.74);
      this.shadows.strokeEllipse(sprite.x, feet, size * 0.69, 9);

      if (unit.kind === 'hero' || unit.hp < peakHp) {
        const bar = size * 0.5;
        this.effects.fillStyle(0x080b13, 0.9);
        this.effects.fillRoundedRect(sprite.x - bar / 2 - 1, feet + 5, bar + 2, 4, 2);
        this.effects.fillStyle(accent[unit.team], 1);
        this.effects.fillRect(sprite.x - bar / 2, feet + 6, bar * unit.hp / peakHp, 2);
      }
    }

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
  }
}
