import { BUILDINGS, BUILDING_TYPES, ECONOMY, type BuildingType, type Side } from '@siege/shared';
import { useState } from 'react';
import { buildingLockReason } from '../game/tech';
import { Btn } from './Btn';
import { useGame } from './context';
import { iconOf } from './Icon';
import { buildingTooltip, nameOf } from './names';
import { useTip } from './Tip';

/** Economy and production buildings a side can place (start buildings are never placed). */
export const buildingsOf = (side: Side): BuildingType[] =>
  BUILDING_TYPES.filter((t) => BUILDINGS[t].side === side && !BUILDINGS[t].start);

/** Buildings per page: the panel is only as tall as the minimap, so the list has two pages. */
export const BUILD_PAGE_SIZE = 6;

/** Build tab (v1.1 §8): economy and production buildings with cost, limit and lock state. */
export function BuildTab({ side }: { side: Side }) {
  const g = useGame();
  const tip = useTip();
  const c = g.commander;
  const h = g.state.hud;
  const [page, setPage] = useState(0);
  if (!c || !h) return null;
  const all = buildingsOf(side);
  const pages = Math.max(1, Math.ceil(all.length / BUILD_PAGE_SIZE));
  const cur = Math.min(page, pages - 1);
  const playing = h.phase === 'PREP' || h.phase === 'BATTLE' || h.phase === 'OVERTIME';
  const counts = new Map<string, number>();
  for (const e of g.state.latest.values()) {
    if (e.kind === 'Structure' && e.side === side)
      counts.set(e.type, (counts.get(e.type) ?? 0) + 1);
  }
  return (
    <div className="ui-section hud-tabbody" data-testid="tabbody-Build">
      <div className="ui-label hud-pagebar">
        <span>{cur === 0 ? 'Economy and production' : 'More buildings'}</span>
        <span className="hud-pager">
          <Btn
            data-testid="build-page-prev"
            disabled={cur === 0}
            onClick={() => setPage(cur - 1)}
            aria-label="Previous page"
          >
            ‹
          </Btn>
          <span data-testid="build-page">
            {cur + 1}/{pages}
          </span>
          <Btn
            data-testid="build-page-next"
            disabled={cur >= pages - 1}
            onClick={() => setPage(cur + 1)}
            aria-label="Next page"
          >
            ›
          </Btn>
        </span>
      </div>
      <div className="hud-grid">
        {all.slice(cur * BUILD_PAGE_SIZE, (cur + 1) * BUILD_PAGE_SIZE).map((t) => {
          const d = BUILDINGS[t];
          const lock = buildingLockReason(t, h.tech, nameOf);
          const n = counts.get(t) ?? 0;
          const full = d.limit > 0 && n >= d.limit;
          const income =
            d.role === 'economy'
              ? ` · +${(d.income * ECONOMY.econDiminish ** n).toFixed(1)}/s`
              : '';
          return (
            <Btn
              key={t}
              icon={lock ? 'lock' : iconOf(t)}
              data-testid={`build-${t}`}
              active={c.mode.k === 'build' && c.mode.type === t && c.mode.moveId === null}
              disabled={!playing || h.phase === 'OVERTIME' || !!lock || full}
              {...tip.bind(
                nameOf(t),
                lock
                  ? [lock]
                  : [
                      ...buildingTooltip(t),
                      ...(full ? ['Limit reached.'] : []),
                      ...(income ? [income.slice(3)] : []),
                    ],
              )}
              className={`${lock ? 'locked ' : ''}${h.gold < d.cost ? 'poor' : ''}`}
              onClick={() => c.startBuild(t)}
            >
              {nameOf(t)}
              <small>
                {d.cost} g{d.limit > 0 ? ` · ${n}/${d.limit}` : ''}
              </small>
            </Btn>
          );
        })}
      </div>
      {tip.node}
    </div>
  );
}
