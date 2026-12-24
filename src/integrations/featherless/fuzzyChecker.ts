import type { FuzzyChecker } from '@/checker/fuzzy';
import { CheckerOutput, PROMPT_VERSION, SYSTEM, renderPrompt } from '@/integrations/claude/fuzzyChecker';
import { FEATHERLESS_MODEL, featherless, generateJson, type Chat } from './client';

export function createFeatherlessFuzzyChecker(opts: { model?: string; chat?: Chat } = {}): FuzzyChecker {
  const model = opts.model ?? FEATHERLESS_MODEL;
  return {
    name: `featherless:${model}:${PROMPT_VERSION}`,
    // Any failure throws, the spending limit included, and checkPurchase turns it into "ask": never an approval.
    check: async (req, rules) =>
      generateJson(opts.chat ?? featherless(), { model, system: SYSTEM, prompt: renderPrompt(req, rules), schema: CheckerOutput }),
  };
}
