/** Tutorial panel and completion screen (TECH_PLAN §12.4). */
import { TUTORIAL } from '@siege/shared';
import { useGame } from './context';
import { Btn } from './Btn';
import { TUTORIAL_STEPS } from '../tutorial/director';

export function TutorialPanel() {
  const g = useGame();
  const t = g.tutorial;
  if (!t || t.finished) return null;
  const s = t.visible;
  if (!s) return null;
  return (
    <div className="tut-panel" data-testid="tutorial-panel" data-step={s.id}>
      <div className="ui-muted">
        Tutorial · step {t.index + 1} / {TUTORIAL_STEPS.length}
      </div>
      <div className="ui-result">{s.title}</div>
      <div data-testid="tutorial-text">{s.text}</div>
      <div className="ui-row">
        {t.waiting && (
          <Btn className="primary" data-testid="tutorial-continue" onClick={() => t.dismiss()}>
            Continue
          </Btn>
        )}
        <Btn data-testid="tutorial-skip" onClick={() => (window.location.href = '/')}>
          Leave tutorial
        </Btn>
      </div>
    </div>
  );
}

export function TutorialComplete() {
  const g = useGame();
  if (!g.tutorial?.finished) return null;
  const r = g.tutorialReward;
  return (
    <div className="ui-modal wide" data-testid="tutorial-complete">
      <div className="ui-result good">Tutorial complete</div>
      <div data-testid="tutorial-xp" className="ui-muted">
        {r === null
          ? 'Saving…'
          : r.xp > 0
            ? `+${r.xp} XP`
            : r.guest
              ? `Log in next time to earn ${TUTORIAL.xp} XP for the tutorial.`
              : 'XP for the tutorial was already granted.'}
      </div>
      <Btn
        className="primary"
        data-testid="tutorial-done"
        onClick={() => (window.location.href = '/')}
      >
        Main menu
      </Btn>
    </div>
  );
}
