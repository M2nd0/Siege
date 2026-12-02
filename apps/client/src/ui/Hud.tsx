import { normRect } from '../game/selection';
import { AttPanel } from './AttPanel';
import { useGame } from './context';
import { DefPanel } from './DefPanel';
import { Minimap } from './Minimap';
import { HeroHud } from './HeroHud';
import {
  EscMenu,
  MatchEndOverlay,
  NetOverlay,
  PrepOverlay,
  RoundEndOverlay,
  Scoreboard,
} from './Overlays';
import { SelectionPanel } from './SelectionPanel';
import { TutorialComplete, TutorialPanel } from './TutorialUi';
import { Announcements, TopBar } from './TopBar';

/** Selection box being dragged. */
function SelectBox() {
  const g = useGame();
  const b = g.commander?.box;
  if (!b) return null;
  const r = normRect(b);
  return (
    <div
      className="hud-selbox"
      data-testid="selbox"
      style={{ left: r.x0, top: r.y0, width: r.x1 - r.x0, height: r.y1 - r.y0 }}
    />
  );
}

/** Commander-mode HUD (TECH_PLAN §11.4). */
export function Hud() {
  const g = useGame();
  const h = g.state.hud;
  const playing =
    h &&
    (h.phase === 'PREP' ||
      h.phase === 'COUNTDOWN' ||
      h.phase === 'BATTLE' ||
      h.phase === 'OVERTIME');
  const inHero = !!g.hero?.cameraActive && !g.state.matchEnd;
  if (inHero) {
    return (
      <div className="hud">
        <HeroHud />
        <RoundEndOverlay />
        <MatchEndOverlay />
        <TutorialPanel />
        <TutorialComplete />
        <Scoreboard />
        <EscMenu />
        <NetOverlay />
      </div>
    );
  }
  return (
    <div className="hud">
      <TopBar />
      <Announcements />
      <SelectBox />
      {h && <Minimap />}
      {playing && !g.state.matchEnd && (h.side === 'DEF' ? <DefPanel /> : <AttPanel />)}
      {playing && <SelectionPanel />}
      <PrepOverlay />
      <RoundEndOverlay />
      <MatchEndOverlay />
      <TutorialPanel />
      <TutorialComplete />
      <Scoreboard />
      <EscMenu />
      <NetOverlay />
    </div>
  );
}
