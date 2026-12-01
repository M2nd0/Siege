import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
  });
}

describe('sim isolation (TECH_PLAN §13, P11-6)', () => {
  it('packages/sim never imports the cosmetics catalog', () => {
    const src = new URL('..', import.meta.url).pathname;
    for (const f of walk(src)) {
      if (f.includes('__tests__')) continue;
      const text = readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/@siege\/shared\/catalog|catalog['"]|shared\/src\/catalog/);
    }
  });
});
