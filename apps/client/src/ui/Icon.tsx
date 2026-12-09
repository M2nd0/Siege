/** Flat engraved glyph icons (docs/UI_STYLE.md §5). Closed 24×24 paths, roughened by #sg-rough. */
const G = {
  coin: '<circle cx="12" cy="12" r="9.5"/><circle cx="12" cy="12" r="5.5"/>',
  tower: '<path d="M6 21V9h2V6h2v3h4V6h2v3h2v12z"/><path d="M10.5 21v-4a1.5 1.5 0 013 0v4z"/>',
  ballista:
    '<path d="M4 4Q16 12 4 20L6.5 20Q19 12 6.5 4Z"/><path d="M5 11.2H17V9L22 12L17 15V12.8H5Z"/>',
  crystal: '<path d="M12 2L19 10L12 22L5 10Z"/><path d="M5 10H19L12 22Z"/>',
  spikes: '<path d="M3 20L6 8L9 20Z"/><path d="M9 20L12 4L15 20Z"/><path d="M15 20L18 8L21 20Z"/>',
  oil: '<path d="M12 2C13 7 19 9 19 15A7 7 0 015 15C5 11 8 10 8 7C10 8 11 6 12 2Z"/>',
  rune: '<path d="M12 2L14 10L22 12L14 14L12 22L10 14L2 12L10 10Z"/>',
  trapdoor: '<path d="M3 5H21V19H3Z"/><path d="M12 5V19"/><path d="M3 12H21"/>',
  wood: '<path d="M4 6H20V20H4Z"/><path d="M9 6V20"/><path d="M15 6V20"/>',
  stone: '<path d="M3 7H21V19H3Z"/><path d="M3 13H21"/><path d="M9 7V13"/><path d="M15 13V19"/>',
  gate: '<path d="M5 21V11A7 7 0 0119 11V21Z"/><path d="M12 4V21"/><path d="M5 14H19"/>',
  guard:
    '<path d="M12 2L20 5V12C20 17 16 20 12 22C8 20 4 17 4 12V5Z"/><path d="M12 6V18"/><path d="M8 11H16"/>',
  bow: '<path d="M6 3Q21 12 6 21Q12 12 6 3Z"/><path d="M3 12H21"/>',
  priest: '<path d="M10 2H14V9H21V13H14V22H10V13H3V9H10Z"/>',
  sword:
    '<path d="M12 2L14.5 4V14H9.5V4Z"/><path d="M7 14H17V16.5H7Z"/><path d="M10.8 16.5H13.2V22H10.8Z"/>',
  ladder:
    '<path d="M7 2H9.2V22H7Z"/><path d="M14.8 2H17V22H14.8Z"/><path d="M9 6H15V8H9Z"/><path d="M9 11H15V13H9Z"/><path d="M9 16H15V18H9Z"/>',
  ram: '<path d="M2 9H16V14H2Z"/><path d="M16 7L22 11.5L16 16Z"/><circle cx="5.5" cy="18" r="2.5"/><circle cx="13" cy="18" r="2.5"/>',
  catapult:
    '<path d="M5 18L13 5L15.5 6.5L8 18Z"/><circle cx="17" cy="5" r="3"/><path d="M3 18H21V21H3Z"/>',
  sietower: '<path d="M6 3H18V21H6Z"/><path d="M6 9H18"/><path d="M6 15H18"/><path d="M11 15V21"/>',
  tunnel: '<path d="M3 20V14A9 7 0 0121 14V20Z"/><path d="M8 20V15A4 3.2 0 0116 15V20Z"/>',
  flag: '<path d="M5 2H7V22H5Z"/><path d="M7 3H20L16.5 8L20 13H7Z"/>',
  glass: '<path d="M6 2H18V6L13 12L18 18V22H6V18L11 12L6 6Z"/>',
  heart:
    '<path d="M12 21C4 15 2 11 2 7.5A4.5 4.5 0 0112 6A4.5 4.5 0 0122 7.5C22 11 20 15 12 21Z"/>',
  send: '<path d="M3 10H15V5L22 12L15 19V14H3Z"/>',
  lock: '<path d="M6 10V7a6 6 0 0112 0v3h2v12H4V10zM8.5 10h7V7a3.5 3.5 0 00-7 0z"/>',
  tent: '<path d="M12 3L22 20H2Z"/><path d="M12 11L15.5 20H8.5Z"/>',
  stall: '<path d="M2 8L5 3H19L22 8Z"/><path d="M4 10H20V20H4Z"/>',
  hall: '<path d="M2 11L12 3L22 11H19V21H5V11Z"/><path d="M10 21V15H14V21Z"/>',
  x: '<path d="M5 7L7 5L12 10L17 5L19 7L14 12L19 17L17 19L12 14L7 19L5 17L10 12Z"/>',
} as const;

export type IconName = keyof typeof G;

/** Icon for a structure / unit / guard id; undefined when none is drawn. */
const BY_TYPE: Record<string, IconName> = {
  arrowTower: 'tower',
  ballista: 'ballista',
  magicTower: 'crystal',
  listeningPost: 'flag',
  spikes: 'spikes',
  burningOil: 'oil',
  iceRune: 'rune',
  trapdoor: 'trapdoor',
  woodWall: 'wood',
  stoneWall: 'stone',
  gate: 'gate',
  reinforcementGate: 'gate',
  swordsman: 'sword',
  shieldbearer: 'guard',
  archer: 'bow',
  ladderBearer: 'ladder',
  ram: 'ram',
  catapult: 'catapult',
  siegeTower: 'sietower',
  sapper: 'tunnel',
  footman: 'guard',
  crossbowman: 'bow',
  priest: 'priest',
  supplyCamp: 'tent',
  lumberCamp: 'wood',
  treasury: 'coin',
  market: 'stall',
  warCamp: 'flag',
  armory: 'guard',
  archeryRange: 'bow',
  siegeWorkshop: 'ram',
  greatWorkshop: 'sietower',
  sappersLodge: 'tunnel',
  shrine: 'crystal',
  guardhouse: 'tower',
  barracks: 'sword',
  chapel: 'priest',
  forge: 'oil',
  mageTower: 'crystal',
  listeningStation: 'flag',
  watchTower: 'tower',
  championTent: 'sword',
  heroHall: 'sword',
  fireRain: 'oil',
  freezeWall: 'rune',
  summonTroll: 'crystal',
};
export const iconOf = (type: string): IconName | undefined => BY_TYPE[type];

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      className="ui-icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: G[name] }}
    />
  );
}
