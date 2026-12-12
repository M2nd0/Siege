import { ANIM_LOD, GFX, GFX_PROBE } from '@siege/shared';
import { describe, expect, it } from 'vitest';
import { evaluateProbe, levelForFrameTime } from '../fx/gfx';
import { animLod, hpBarVisible } from '../render/entities/hpRules';
import { formatBenchLine, percentile } from '../render/benchStats';

const unit = { kind: 'Unit', type: 'swordsman', hp: 50, maxHp: 100, flags: 0 } as const;

describe('graphics presets', () => {
  it('Low is much lighter than Medium and High', () => {
    expect(GFX.low.renderScale).toBe(0.6);
    expect(GFX.low.shadows).toBe(false);
    expect(GFX.low.ragdollCap).toBe(8);
    expect(GFX.low.debrisCap).toBe(30);
    expect(GFX.low.hpBars).toBe('important');
    expect(GFX.low.particleCap).toBeLessThan(GFX.medium.particleCap);
    expect(GFX.low.particleDensity).toBeLessThan(1);
    expect(GFX.low.fogHz).toBeGreaterThan(0);
    expect(GFX.medium.fogHz).toBe(0);
    expect(GFX.low.debrisCap).toBeLessThan(GFX.medium.debrisCap);
  });
});

describe('graphics probe', () => {
  it('maps the median frame time to a preset', () => {
    expect(levelForFrameTime(8)).toBe('high');
    expect(levelForFrameTime(16.7)).toBe('high');
    expect(levelForFrameTime(GFX_PROBE.mediumAboveMs + 1)).toBe('medium');
    expect(levelForFrameTime(33)).toBe('low');
    expect(levelForFrameTime(100)).toBe('low');
  });
  it('drops warm-up frames and uses the median', () => {
    const warm = Array<number>(GFX_PROBE.warmupFrames).fill(500);
    const r = evaluateProbe([...warm, ...Array<number>(60).fill(16.7)]);
    expect(r?.level).toBe('high');
    expect(r?.medianMs).toBeCloseTo(16.7);
    expect(evaluateProbe([...warm, ...Array<number>(60).fill(40)])?.level).toBe('low');
  });
  it('a very slow machine with few frames still gets a result', () => {
    expect(evaluateProbe(Array<number>(8).fill(250))?.level).toBe('low');
    expect(evaluateProbe([16, 16])).toBeNull();
  });
});

describe('HP bar rules per preset', () => {
  it('Low shows bars for heroes and structures only', () => {
    expect(hpBarVisible(unit, true, 0, 'all')).toBe(true);
    expect(hpBarVisible(unit, true, 0, 'important')).toBe(false);
    expect(hpBarVisible({ ...unit, kind: 'Hero', type: 'knight' }, false, 99, 'important')).toBe(
      true,
    );
    expect(hpBarVisible({ ...unit, kind: 'Structure', type: 'core' }, false, 99, 'important')).toBe(
      true,
    );
    expect(
      hpBarVisible({ ...unit, kind: 'Structure', type: 'stoneWall' }, false, 99, 'important'),
    ).toBe(true);
  });
});

describe('animation LOD (TECH_PLAN §11.3)', () => {
  it('full near, throttled to 15 Hz in between, frozen far', () => {
    expect(animLod(10, 0)).toBe('full');
    expect(animLod(ANIM_LOD.fullWithinM + 1, 0.01)).toBe('skip');
    expect(animLod(ANIM_LOD.fullWithinM + 1, 1 / ANIM_LOD.throttledHz)).toBe('full');
    expect(animLod(ANIM_LOD.frozenBeyondM + 1, 5)).toBe('frozen');
  });
  it('the Low preset shrinks the distances', () => {
    const d = ANIM_LOD.fullWithinM * GFX.low.animDistScale + 1;
    expect(animLod(d, 0, 1)).toBe('full');
    expect(animLod(d, 0, GFX.low.animDistScale)).toBe('skip');
  });
});

describe('bench result line', () => {
  it('is one line with p95 first', () => {
    const line = formatBenchLine({
      level: 'low',
      p95Ms: 21.234,
      avgMs: 16.7,
      p50Ms: 16.6,
      maxMs: 40,
      frames: 600,
      draws: 300,
      triangles: 90000,
      width: 1152,
      height: 648,
      gpu: 'Intel "UHD" 620',
    });
    expect(line).not.toContain('\n');
    expect(line.startsWith('BENCH gfx=low p95=21.2ms')).toBe(true);
    expect(line).toContain('res=1152x648');
    expect(line).toContain('gpu="Intel \'UHD\' 620"');
  });
  it('percentile of an empty list is 0', () => {
    expect(percentile([], 0.95)).toBe(0);
    expect(percentile([1, 2, 3, 4], 0.95)).toBe(4);
  });
});
