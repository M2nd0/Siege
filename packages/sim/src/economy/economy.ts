import {
  BUILDINGS,
  ECONOMY,
  isBuildingType,
  otherSide,
  type EconomyBuildingType,
  type Side,
} from '@siege/shared';
import type { StructureEntity } from '../world/entities';
import type { World } from '../world/world';
import { TICK_DT } from '../time';

/** Per-side gold (TECH_PLAN §5.8). */
export interface EconomyState {
  gold: number;
  incomeAcc: number;
  /** Gold spent this round (net of PREP refunds). */
  spent: number;
  /** Gold earned this round (income + bounties). */
  earned: number;
}

const EPS = 1e-9;

export function newEconomy(side: Side): EconomyState {
  return { gold: ECONOMY.startBudget[side], incomeAcc: 0, spent: 0, earned: 0 };
}

/** Resets both economies to the start budget (every round, nothing carries over). */
export function resetEconomies(world: World): void {
  world.economy.ATT = newEconomy('ATT');
  world.economy.DEF = newEconomy('DEF');
}

/** A v1.1 building that is alive and finished (not a construction site). */
export const isFinishedBuilding = (s: StructureEntity): boolean =>
  s.alive && !s.rubble && s.construction === null && isBuildingType(s.type);

/**
 * Gold per second of a side (v1.1 §3.2): passive income plus finished economy buildings; the
 * k-th building of a type (in placement order) yields `income × econDiminish^(k−1)`.
 */
export function incomeOf(world: World, side: Side): number {
  const count: Partial<Record<EconomyBuildingType, number>> = {};
  let income: number = ECONOMY.passiveIncome[side];
  // Map iteration follows insertion = id order, so "k-th" is the placement order.
  for (const e of world.entities.values()) {
    if (e.kind !== 'Structure' || e.side !== side || !isFinishedBuilding(e)) continue;
    const d = BUILDINGS[e.type as EconomyBuildingType];
    if (d.role !== 'economy') continue;
    const t = e.type as EconomyBuildingType;
    const k = count[t] ?? 0;
    count[t] = k + 1;
    income += d.income * ECONOMY.econDiminish ** k;
  }
  return income;
}

/** Income: `incomeAcc += incomeOf × TICK_DT`, whole gold moves into `gold`. */
export function updateEconomy(world: World): void {
  for (const side of ['ATT', 'DEF'] as const) {
    const e = world.economy[side];
    e.incomeAcc += incomeOf(world, side) * TICK_DT;
    const whole = Math.floor(e.incomeAcc + EPS);
    if (whole > 0) {
      e.incomeAcc = Math.max(0, e.incomeAcc - whole);
      e.gold += whole;
      e.earned += whole;
    }
  }
}

export const canAfford = (world: World, side: Side, amount: number): boolean =>
  world.economy[side].gold >= amount;

/** Spends gold if affordable. */
export function spend(world: World, side: Side, amount: number): boolean {
  const e = world.economy[side];
  if (amount < 0 || e.gold < amount) return false;
  e.gold -= amount;
  e.spent += amount;
  return true;
}

/** Refund of a PREP sale: returns gold and reduces the spent amount. */
export function refund(world: World, side: Side, amount: number): void {
  const e = world.economy[side];
  e.gold += amount;
  e.spent = Math.max(0, e.spent - amount);
}

/** Bounty or other income; emits a `gold` event. */
export function earn(world: World, side: Side, amount: number, reason: string): void {
  if (amount <= 0) return;
  const e = world.economy[side];
  e.gold += amount;
  e.earned += amount;
  world.events.push({ t: 'bounty', side, amount, reason });
}

/** `spentThisRound / (startBudget + earnedThisRound)` (TECH_PLAN §5.8). */
export function spentFraction(world: World, side: Side): number {
  const e = world.economy[side];
  const total = ECONOMY.startBudget[side] + e.earned;
  return total > 0 ? Math.min(1, e.spent / total) : 0;
}

export const SPENT_QUARTER_LABELS = ['0–25 %', '25–50 %', '50–75 %', '75–100 %'] as const;

/** Quarter index 0..3 of a side's spent fraction (what the opponent sees). */
export function spentQuarter(world: World, side: Side): 0 | 1 | 2 | 3 {
  return Math.min(3, Math.floor(spentFraction(world, side) * 4)) as 0 | 1 | 2 | 3;
}

/** What `viewer` sees of the opponent's gold: "Enemy has spent: …". */
export function enemySpentLabel(world: World, viewer: Side): string {
  return SPENT_QUARTER_LABELS[spentQuarter(world, otherSide(viewer))];
}
