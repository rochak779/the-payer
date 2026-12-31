import { describe, expect, it } from 'vitest';
import type { Rule } from '@/domain/types';
import { patternParser } from '@/rules/patternParser';
import { saveRules } from './actions';

/** A list of junk that notes whether anything read an entry. */
function junk(length: number) {
  const seen = { entries: 0 };
  const list = new Proxy(Array(length).fill(0), {
    get(target, key, receiver) {
      if (key === '0') seen.entries += 1;
      return Reflect.get(target, key, receiver);
    },
  });
  return { list, seen };
}

// Length is checked first, so a list that is too long is refused without being read.
describe('saveRules', () => {
  it('refuses more than 100 rules without reading them', async () => {
    const { list, seen } = junk(101);
    await expect(saveRules(list as Rule[])).rejects.toThrow();
    expect(seen.entries).toBe(0);
  });

  it('refuses more than 100 shops in a rule without reading them', async () => {
    const { list, seen } = junk(101);
    const [rule] = await patternParser.parse('Never book with Ryanair.');
    await expect(saveRules([{ ...rule, merchants: list } as Rule])).rejects.toThrow();
    expect(seen.entries).toBe(0);
  });

  it('refuses a category list longer than the categories that exist', async () => {
    const { list, seen } = junk(13);
    const [rule] = await patternParser.parse('No gift cards.');
    await expect(saveRules([{ ...rule, categories: list } as Rule])).rejects.toThrow();
    expect(seen.entries).toBe(0);
  });
});
