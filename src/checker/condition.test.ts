import { describe, expect, it } from 'vitest';
import type { JudgementRule, PurchaseRequest } from '@/domain/types';
import { makeRequest } from '@/test/factories';
import { checkCondition } from './condition';

const rule = (text: string): JudgementRule => ({ id: 'cond', source: text, onBreach: 'block', kind: 'judgement', text });
const newOnly = rule('Only new items: nothing used or refurbished.');
const item = (condition: PurchaseRequest['condition']) => makeRequest({ item: 'Phone', category: 'electronics', condition });
const outcomes = (condition: PurchaseRequest['condition'], rules: JudgementRule[], task?: string) => checkCondition(item(condition), rules, task).map((r) => r.outcome);

describe('a rule that wants new items', () => {
  it("applies the rule's own outcome to a used or refurbished listing", () => {
    expect(outcomes('refurbished', [newOnly])).toEqual(['block']);
    expect(outcomes('used', [{ ...newOnly, onBreach: 'ask' }])).toEqual(['ask']);
  });

  it("asks when the listing doesn't state a condition, and accepts one listed as new", () => {
    expect(outcomes('unknown', [newOnly])).toEqual(['ask']);
    expect(outcomes('new', [newOnly])).toEqual([]);
  });

  it('is recognised in other common wordings', () => {
    for (const text of ['Only buy new things.', 'Brand new only.', 'No refurbished electronics', 'Never buy me anything second-hand.', "Don't buy pre-owned items"]) {
      expect(outcomes('used', [rule(text)]), text).toEqual(['block']);
    }
  });

  it('leaves every other rule to the AI', () => {
    for (const text of ['Only used books, never new ones.', 'Never pay more than $50 for used items.', 'Ask me about gifts.', 'Try new restaurants.']) {
      expect(outcomes('used', [rule(text)]), text).toEqual([]);
    }
  });

  it('says nothing when the purchase has no condition from a shop offer', () => {
    expect(outcomes(undefined, [newOnly])).toEqual([]);
  });
});

describe('a request for a used or refurbished item', () => {
  // Live run, 24 Dec 2026: all three of these were approved and paid as "within all your rules".
  const tasks = ['Buy a refurbished iPhone under $80', 'Buy a used Nintendo DS game, pre-owned is fine, under $40', 'Buy a refurbished Kindle under $80'];

  it('asks when the listing is new or does not say', () => {
    for (const task of tasks) {
      expect(outcomes('new', [newOnly], task), task).toEqual(['ask']);
      expect(outcomes('unknown', [], task), task).toEqual(['ask']);
    }
  });

  it('is satisfied by a used or refurbished listing, unless a rule forbids it', () => {
    expect(outcomes('refurbished', [], tasks[0])).toEqual([]);
    expect(outcomes('refurbished', [newOnly], tasks[0])).toEqual(['block']);
  });

  it('is not read into ordinary requests', () => {
    for (const task of ['Buy a plain white ceramic coffee mug, under $15', 'Buy headphones, nothing refurbished', 'Buy a brush used for watercolours']) {
      expect(outcomes('new', [newOnly], task), task).toEqual([]);
    }
  });
});
