import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { uuidv7 } from '../common/uuidv7';

describe('@monaco/contracts/ids', () => {
  it('points to a module with no imports, so mobile never bundles Zod 4', () => {
    const pkg = JSON.parse(readFileSync(join(__dirname, '../../package.json'), 'utf8')) as {
      exports: Record<string, { default: string }>;
    };
    expect(pkg.exports['./ids']?.default).toBe('./dist/common/uuidv7.js');
    const source = readFileSync(join(__dirname, '../common/uuidv7.ts'), 'utf8');
    expect(source).not.toMatch(/\bimport\b|\brequire\(/);
  });

  it('generates lowercase UUIDv7 that sort by time', () => {
    const ids = [1_700_000_000_000, 1_700_000_000_001, 1_800_000_000_000].map((t) => uuidv7(t));
    expect(ids.every((id) => /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id))).toBe(true);
    expect([...ids].sort()).toEqual(ids);
  });
});
