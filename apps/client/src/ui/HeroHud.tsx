import type { CSSProperties } from 'react';
import { GLOBAL, UI } from '@siege/shared';
import { useGame } from './context';
import { abilitySlots, WHEEL_LABELS } from './heroNames';
import { fmtTime } from './names';
import { Announcements } from './TopBar';

/** Wheel overlay: options on a circle, the first at the top, the highlighted one lit. */
function Wheel() {
  const g = useGame();
  const w = g.hero?.wheel;
  if (!w) return null;
  const n = w.options.length;
  return (
    <div className="hero-wheel" data-testid="wheel">
      <div className="hero-wheel-title">{w.kind === 'command' ? 'Command' : 'Purchase'}</div>
      {w.options.map((o, i) => {
        const a = (i / n) * Math.PI * 2;
        return (
          <div
            key={o}
            data-testid={`wheel-${o}`}
            className={i === w.picked ? 'hero-wheel-opt on' : 'hero-wheel-opt'}
            style={{ left: `${50 + Math.sin(a) * 40}%`, top: `${50 - Math.cos(a) * 40}%` }}
          >
            {WHEEL_LABELS[o]}
          </div>
        );
      })}
      <div
        className="hero-wheel-dot"
        style={{ left: `calc(50% + ${w.dx * 0.6}px)`, top: `calc(50% + ${w.dy * 0.6}px)` }}
      />
    </div>
  );
}

/** Hero-mode HUD (TECH_PLAN §11.5): no minimap. */
export function HeroHud() {
  const g = useGame();
  const h = g.state.hud;
  const hero = g.hero;
  const ho = h?.ownHero;
  if (!h || !ho || !hero) return null;
  const own = g.state.ownHero();
  const hp = own ? Math.max(0, Math.min(1, own.hp / own.maxHp)) : 0;
  const slots = abilitySlots(ho.heroClass, h.side);
  const cds = own?.hero?.abilityCooldowns ?? [];
  const corePct = Math.max(0, Math.min(1, h.coreHp / h.coreMaxHp));
  const feed = g.state.killFeed;
  const toasts = g.commander?.toasts ?? [];
  return (
    <div className="hero-hud" data-testid="hero-hud">
      <div className="hero-top">
        <span className="hud-gold" data-testid="hero-gold">
          {h.gold} g
        </span>
        <span className="hud-core" title="Heart of the Castle">
          Core
          <span className="hud-corebar" data-testid="hero-core-bar">
            <span className="hud-corefill" style={{ width: `${corePct * 100}%` }} />
            <span
              className="hud-coremark"
              style={{ left: `${GLOBAL.overtimeCoreThreshold * 100}%` }}
            />
          </span>
        </span>
        <span data-testid="hero-timer">
          {h.phase} {fmtTime(h.phaseTimeLeft)}
        </span>
      </div>
      <Announcements />
      <div className="hero-killfeed" data-testid="killfeed">
        {feed.map((a) => (
          <div key={a.id} className={`hero-kf ${a.tone}`}>
            {a.text}
          </div>
        ))}
      </div>
      <div className="hero-crosshair" data-testid="crosshair" />
      {ho.exitIn > 0 && (
        <div className="hero-exitbar" data-testid="exit-bar">
          Returning to command… {ho.exitIn.toFixed(1)} s (F cancels)
          <span
            className="hero-exitfill"
            style={{ width: `${(1 - ho.exitIn / GLOBAL.heroExitDelay) * 100}%` }}
          />
        </div>
      )}
      <div className="hero-bottom">
        <div className="hero-hp" data-testid="hero-hp">
          <span className="hero-hpfill" style={{ width: `${hp * 100}%` }} />
          <span className="hero-hptext">
            {own ? Math.ceil(own.hp) : 0} / {own ? Math.ceil(own.maxHp) : 0}
          </span>
        </div>
        <div className="hero-abilities">
          {slots.map((s, i) => {
            const cd = cds[i] ?? 0;
            return (
              <div
                key={s.key}
                className={cd > 0.05 ? 'hero-ab cd' : 'hero-ab'}
                data-testid={`ab-${s.key}`}
                title={s.name}
              >
                <b>{s.key}</b>
                <span>{s.name}</span>
                {cd > 0.05 && <i>{cd.toFixed(1)}</i>}
              </div>
            );
          })}
        </div>
      </div>
      <div className="hero-dmgs">
        {hero.damageNumbers.map((d) => {
          const p = g.project(d.x, d.y, d.z);
          if (!p) return null;
          return (
            <span
              key={d.id}
              className={d.taken ? 'hero-dmg taken' : 'hero-dmg'}
              style={{ left: p.x, top: p.y }}
            >
              {d.text}
            </span>
          );
        })}
      </div>
      <div className="hud-toasts" data-testid="hero-toasts">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="hud-toast"
            style={{ '--life': UI.toastSeconds } as CSSProperties}
          >
            {t.text}
          </div>
        ))}
      </div>
      <Wheel />
    </div>
  );
}
