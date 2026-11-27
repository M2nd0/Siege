/**
 * Authoritative simulation (TECH_PLAN §5). Pure TypeScript: must not import three, react,
 * the DOM, or Cloudflare APIs.
 */
export { TICK_DT, secondsToTicks } from './time';
export * from './world/entities';
export * from './world/events';
export * from './world/world';
export { stepWorld } from './world/step';
export { stateHash } from './world/hash';
export { SpatialHash } from './world/spatial';
export * from './nav/grid';
export * from './nav/flowfield';
export { findPath } from './nav/astar';
export { MinHeap } from './nav/heap';
export * from './combat/status';
export * from './combat/damage';
export { applyImpulse } from './combat/knockback';
export * from './combat/targeting';
export { updateAttacks } from './combat/attack';
export { spawnProjectile, updateProjectiles } from './combat/projectiles';
export * from './structures/structures';
export * from './units/spawn';
export * from './units/orders';
export { updateMovement } from './units/movement';
