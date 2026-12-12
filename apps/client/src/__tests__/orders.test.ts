import { OrderCode, UnitState } from '@siege/shared';
import { describe, expect, it } from 'vitest';
import { cursorFor } from '../game/cursors';
import {
  isIdle,
  isProductionType,
  nextPreset,
  summarizeStates,
  unitStateText,
} from '../game/orders';

const u = (state: number, kind?: number, target = 0) => ({
  state,
  ord: kind ? { kind, id: 1, queued: 0, target } : undefined,
});

describe('order state text (K8)', () => {
  it('names every state', () => {
    expect(unitStateText(u(UnitState.IDLE))).toBe('Idle');
    expect(unitStateText(u(UnitState.MOVING, OrderCode.MOVE))).toBe('Moving');
    expect(unitStateText(u(UnitState.MOVING, OrderCode.FIGHT))).toBe('Fighting');
    expect(unitStateText(u(UnitState.FIGHTING, OrderCode.FIGHT))).toBe('Fighting');
    expect(unitStateText(u(UnitState.ATTACKING, OrderCode.ATTACK))).toBe('Attacking');
    expect(unitStateText(u(UnitState.WAITING_PATH, OrderCode.MOVE))).toBe('Waiting for path');
    expect(unitStateText(u(UnitState.BLOCKED))).toBe('Blocked');
    expect(unitStateText(u(UnitState.HOLD))).toBe('Holding');
    expect(unitStateText(u(UnitState.MOVING, OrderCode.PATROL))).toBe('Patrolling');
  });
  it('K8: Attacking <target name> when the target is known', () => {
    const name = (id: number) => (id === 9 ? 'Footman' : undefined);
    const a = u(UnitState.ATTACKING, OrderCode.ATTACK, 9);
    expect(unitStateText(a, name)).toBe('Attacking Footman');
    expect(unitStateText(u(UnitState.ATTACKING, OrderCode.ATTACK, 4), name)).toBe('Attacking');
    expect(summarizeStates([a, a, u(0)], name)).toBe('Attacking Footman ×2 · Idle ×1');
    // A Fight order that engages shows Fighting, not the target.
    expect(unitStateText(u(UnitState.ATTACKING, OrderCode.FIGHT, 9), name)).toBe('Fighting');
  });
  it('summarises a mixed group, most common first', () => {
    const list = [u(0), u(1, OrderCode.MOVE), u(1, OrderCode.MOVE), u(0)];
    expect(summarizeStates(list)).toBe('Idle ×2 · Moving ×2');
    expect(summarizeStates([u(1, OrderCode.MOVE)])).toBe('Moving');
  });
  it('idle = no order and no activity', () => {
    expect(isIdle(u(UnitState.IDLE))).toBe(true);
    expect(isIdle(u(UnitState.IDLE, OrderCode.MOVE))).toBe(false);
    expect(isIdle(u(UnitState.ATTACKING))).toBe(false);
    expect(isIdle(u(UnitState.HOLD))).toBe(false);
  });
});

describe('helpers', () => {
  it('rally works on production buildings only', () => {
    expect(isProductionType('warCamp')).toBe(true);
    expect(isProductionType('reinforcementGate')).toBe(true);
    expect(isProductionType('supplyCamp')).toBe(false);
    expect(isProductionType('woodWall')).toBe(false);
  });
  it('preset cycle (F5)', () => {
    expect(nextPreset('line')).toBe('column');
    expect(nextPreset('column')).toBe('box');
    expect(nextPreset('box')).toBe('line');
  });
  it('cursors fall back without a DOM (K7)', () => {
    expect(cursorFor('normal')).toBe('default');
    expect(cursorFor('invalid')).toContain('not-allowed');
    expect(cursorFor('attack')).toContain('crosshair');
  });
});
