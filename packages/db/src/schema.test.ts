import { describe, expect, it } from 'vitest';
import { appMeta } from './schema/index.js';

describe('infra schema', () => {
  it('defines app_meta with key/value/updated_at columns', () => {
    const cols = Object.keys(appMeta);
    expect(cols).toContain('key');
    expect(cols).toContain('value');
    expect(cols).toContain('updatedAt');
  });
});
