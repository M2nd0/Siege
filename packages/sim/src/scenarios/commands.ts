import type { UnitEntity } from '../world/entities';
import type { World } from '../world/world';
import { orderGroupMove, type GroupMoveOptions } from '../units/groupOrder';

export type GroupMoveOpts = GroupMoveOptions;

/** Scenario move command: the same group order the command layer issues for a `move`. */
export function moveGroup(
  world: World,
  units: readonly UnitEntity[],
  x: number,
  z: number,
  opts: GroupMoveOpts = {},
): void {
  orderGroupMove(world, units, x, z, opts);
}
