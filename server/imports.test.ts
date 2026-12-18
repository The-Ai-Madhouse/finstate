import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Serveren køres direkte af Node (--experimental-strip-types), og Node kræver filendelsen i relative imports.
describe('server-imports', () => {
  it('alle relative imports i server/ har filendelsen .ts', () => {
    const dir = join(process.cwd(), 'server');
    const bad: string[] = [];
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts'))) {
      for (const m of readFileSync(join(dir, f), 'utf8').matchAll(/from '(\.{1,2}\/[^']+)'/g)) if (!m[1].endsWith('.ts')) bad.push(`${f}: ${m[1]}`);
    }
    expect(bad).toEqual([]);
  });
});
