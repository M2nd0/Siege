import { describe, expect, it } from 'vitest';
import { secondsToTicks, TICK_DT } from './index';

describe('sim sample', () => {
  it('runs at 20 Hz', () => {
    expect(TICK_DT).toBe(0.05);
    expect(secondsToTicks(1)).toBe(20);
    expect(secondsToTicks(180)).toBe(3600);
  });
});
