import type { JudgementRule, PurchaseRequest, Reason, Rule } from '@/domain/types';

const SECOND_HAND = String.raw`(?:used(?! (?:for|to|as|by|in|with)\b)|refurb\w*|second[- ]?hand|pre[- ]?owned)`;
const MENTIONS_SECOND_HAND = new RegExp(String.raw`\b${SECOND_HAND}\b`, 'i');
/** "nothing used", "never buy me anything second-hand", "don't buy pre-owned": a refusal at most three words before it. */
const REFUSES_SECOND_HAND = new RegExp(String.raw`\b(?:no|not|nothing|never|avoid|don['’]?t)(?: \w+){0,3} ${SECOND_HAND}\b`, 'i');
const WANTS_NEW = /\bonly (?:buy |get )?(?:brand[- ])?new\b|\b(?:brand[- ])?new (?:\w+ )?only\b/i;

const wantsNew = (r: Rule): r is JudgementRule => r.kind === 'judgement' && (WANTS_NEW.test(r.text) || REFUSES_SECOND_HAND.test(r.text));

/**
 * The shop's stated condition is a fact, so code checks it rather than leaving it to the AI: against a rule that
 * wants new items, and against what the person asked for. Wordings it doesn't recognise still go to the AI.
 */
export function checkCondition(req: PurchaseRequest, rules: Rule[], task = ''): Reason[] {
  const { condition } = req;
  if (condition === undefined) return []; // not from a shop's offer: there is no stated condition to compare
  const secondHand = condition === 'used' || condition === 'refurbished';
  const listed = condition === 'unknown' ? "the listing doesn't state its condition" : `the listing says it's ${condition}`;

  if (!secondHand && MENTIONS_SECOND_HAND.test(task) && !REFUSES_SECOND_HAND.test(task)) {
    return [{ ruleId: null, by: 'code', outcome: 'ask', message: `You asked for a used or refurbished item, but ${listed}.` }];
  }
  if (condition === 'new') return [];
  return rules.filter(wantsNew).map((r) => ({
    ruleId: r.id, by: 'code', outcome: secondHand ? r.onBreach : 'ask', message: `You want new items, but ${listed}.`,
  }));
}
