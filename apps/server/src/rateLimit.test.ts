import { describe, expect, it } from 'vitest';
import { RateLimiter } from './rateLimit';

describe('RateLimiter (TECH_PLAN §8.2)', () => {
  it('lets the limit through and drops the rest', () => {
    const r = new RateLimiter();
    const verdicts = Array.from({ length: 25 }, () => r.check('cmd', 1000));
    expect(verdicts.filter((v) => v === 'ok')).toHaveLength(20);
    expect(verdicts.filter((v) => v === 'drop')).toHaveLength(5);
    expect(r.check('cmd', 2100)).toBe('ok');
  });

  it('counts each type on its own', () => {
    const r = new RateLimiter();
    for (let i = 0; i < 5; i++) r.check('ping', 0);
    expect(r.check('ping', 10)).toBe('drop');
    expect(r.check('ack', 10)).toBe('ok');
  });

  it('kicks after 5 s above 3x the limit', () => {
    const r = new RateLimiter();
    let kicked = -1;
    for (let s = 0; s < 8 && kicked < 0; s++) {
      for (let i = 0; i < 80; i++) if (r.check('cmd', s * 1000 + i) === 'kick') kicked = s;
    }
    expect(kicked).toBe(4);
  });

  it('does not kick a short burst', () => {
    const r = new RateLimiter();
    for (let s = 0; s < 3; s++) for (let i = 0; i < 80; i++) r.check('cmd', s * 1000 + i);
    for (let s = 3; s < 10; s++) {
      for (let i = 0; i < 10; i++) expect(r.check('cmd', s * 1000 + i)).not.toBe('kick');
    }
  });
});
