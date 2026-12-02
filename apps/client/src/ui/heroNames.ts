import { WHEEL_OPTIONS, type HeroClass, type Side, type WheelOption } from '@siege/shared';

export interface SlotInfo {
  key: string;
  name: string;
}

/** Ability bar of the hero HUD: Q, E, R per class and side (TECH_PLAN §7.2). */
export function abilitySlots(c: HeroClass, side: Side): SlotInfo[] {
  switch (c) {
    case 'knight':
      return [
        { key: 'Q', name: 'Shield Bash' },
        { key: 'E', name: 'War Cry' },
        { key: 'R', name: 'Charge' },
      ];
    case 'archer':
      return [
        { key: 'Q', name: 'Volley' },
        { key: 'E', name: 'Fire Arrow' },
        { key: 'R', name: 'Arrow Rain' },
      ];
    case 'mage':
      return [
        { key: 'Q', name: 'Fireball' },
        { key: 'E', name: 'Ice Blast' },
        { key: 'R', name: 'Meteor' },
      ];
    case 'thief':
      return side === 'ATT'
        ? [
            { key: 'Q', name: 'Disarm Traps' },
            { key: 'E', name: 'Sabotage Defense' },
            { key: 'R', name: 'Plant Charge / Smoke' },
          ]
        : [
            { key: 'Q', name: 'Lay Trap' },
            { key: 'E', name: 'Sabotage Siege' },
            { key: 'R', name: 'Smoke Bomb' },
          ];
  }
}

export const WHEEL_LABELS: Record<WheelOption, string> = {
  attackMainGate: 'Attack main gate',
  retreat: 'Retreat to deploy zone',
  attackNearestTower: 'Attack nearest tower',
  holdPosition: 'Hold position',
  sendTemplate1: 'Send template 1',
  sendTemplate2: 'Send template 2',
  sendTemplate3: 'Send template 3',
  castAbility1: 'Cast ability 1',
  castAbility2: 'Cast ability 2',
  guardsToCore: 'Guards to core',
  guardsToMainGate: 'Guards to main gate',
  guardsHold: 'Guards hold position',
  guardsAttackNearest: 'Guards attack nearest enemy',
  buyFootmen: 'Buy 3 footmen at core',
  buyCrossbowmen: 'Buy 2 crossbowmen at core',
  repairWeakestWall: 'Repair weakest wall',
  repairCore: 'Repair core',
  callReinforcements: 'Call reinforcements',
};

export type WheelKind = 'command' | 'purchase';

/** Options of the command (G) and purchase (B) wheel of a side (TECH_PLAN §11.6). */
export function wheelOptions(side: Side, kind: WheelKind): WheelOption[] {
  const all = WHEEL_OPTIONS[side] as readonly WheelOption[];
  // Wave templates are bot-only (DECISIONS "No human waves"): not on the human wheel.
  return kind === 'command'
    ? all.slice(0, 4)
    : all.slice(4).filter((o) => !o.startsWith('sendTemplate'));
}

/** Option under the pointer offset (dx, dy px from the centre); the first sits at the top. */
export function wheelPick(n: number, dx: number, dy: number, deadzone: number): number | null {
  if (n === 0 || Math.hypot(dx, dy) < deadzone) return null;
  const a = (Math.atan2(dx, -dy) + Math.PI * 2) % (Math.PI * 2);
  return Math.round(a / ((Math.PI * 2) / n)) % n;
}
