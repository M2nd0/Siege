import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type HTMLAttributes,
  type ReactNode,
} from 'react';

interface TipState {
  lines: readonly string[];
  title: string;
  x: number;
  y: number;
}

const DELAY_MS = 300;

/**
 * Hover tooltip for the command panel tiles (UI_STYLE §5): appears after 300 ms above the
 * control and never covers it. `bind(title, lines)` returns the props to spread on the tile;
 * `node` renders the tooltip once per panel.
 */
export function useTip(): {
  bind: (title: string, lines: readonly string[]) => HTMLAttributes<HTMLElement>;
  node: ReactNode;
} {
  const [tip, setTip] = useState<TipState | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    setTip(null);
  }, []);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const bind = useCallback(
    (title: string, lines: readonly string[]): HTMLAttributes<HTMLElement> => ({
      onMouseEnter: (e) => {
        const r = e.currentTarget.getBoundingClientRect();
        window.clearTimeout(timer.current);
        timer.current = window.setTimeout(
          () => setTip({ title, lines, x: r.left + r.width / 2, y: r.top }),
          DELAY_MS,
        );
      },
      onMouseLeave: hide,
      onMouseDown: hide,
    }),
    [hide],
  );
  const node = tip && (
    <div
      className="hud-tooltip hud-tip"
      data-testid="hud-tip"
      style={{ left: tip.x, bottom: window.innerHeight - tip.y + 8 }}
    >
      <div className="hud-tip-title">{tip.title}</div>
      {tip.lines.map((l, i) => (
        <div key={i}>{l}</div>
      ))}
    </div>
  );
  return { bind, node };
}
