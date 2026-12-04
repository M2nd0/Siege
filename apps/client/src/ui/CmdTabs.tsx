/** Category tabs of the bottom command panel (TECH_PLAN §11.4, UI_STYLE §5). */
import type { AttUnitType, BuiltStructureType } from '@siege/shared';
import { Btn } from './Btn';

export const ATT_TABS = [
  'War Camp',
  'Armory',
  'Archery',
  'Siege',
  'Sappers',
  'Abilities',
  'Build',
] as const;
export type AttTab = (typeof ATT_TABS)[number];
export const DEF_TABS = ['Towers', 'Traps', 'Walls & Gates', 'Guards', 'Build'] as const;
export type DefTab = (typeof DEF_TABS)[number];

/** Attacker unit categories: one per producing building (the troll is a boss, not buyable). */
export const ATT_UNIT_TAB: Record<Exclude<AttUnitType, 'troll'>, AttTab> = {
  swordsman: 'War Camp',
  shieldbearer: 'Armory',
  ladderBearer: 'Armory',
  archer: 'Archery',
  sniper: 'Archery',
  ram: 'Siege',
  catapult: 'Siege',
  siegeTower: 'Siege',
  sapper: 'Sappers',
};

export const DEF_BUILD_TAB: Record<BuiltStructureType, DefTab> = {
  arrowTower: 'Towers',
  ballista: 'Towers',
  magicTower: 'Towers',
  listeningPost: 'Towers',
  spikes: 'Traps',
  burningOil: 'Traps',
  iceRune: 'Traps',
  trapdoor: 'Traps',
  woodWall: 'Walls & Gates',
  stoneWall: 'Walls & Gates',
  gate: 'Walls & Gates',
  reinforcementGate: 'Walls & Gates',
};

const slug = (t: string): string => t.toLowerCase().replace(/[^a-z]+/g, '-');

export function CmdTabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: readonly T[];
  value: T;
  onChange: (t: T) => void;
}) {
  return (
    <div className="hud-tabs" role="tablist">
      {tabs.map((t) => (
        <Btn
          key={t}
          role="tab"
          aria-selected={t === value}
          data-testid={`tab-${slug(t)}`}
          className="hud-tab"
          active={t === value}
          onClick={() => onChange(t)}
        >
          {t}
        </Btn>
      ))}
    </div>
  );
}
