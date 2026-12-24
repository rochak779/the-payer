import { ParserOutput, SYSTEM, renderRulesPrompt, toRule } from '@/integrations/claude/ruleParser';
import type { RuleParser } from '@/rules/parser';
import { FEATHERLESS_MODEL, UnreadableAnswer, featherless, generateJson, type Chat } from './client';

export function createFeatherlessRuleParser(opts: { model?: string; chat?: Chat; today?: () => string } = {}): RuleParser {
  const model = opts.model ?? FEATHERLESS_MODEL;
  return {
    name: `featherless:${model}`,
    async parse(text) {
      const today = opts.today?.() ?? new Date().toISOString().slice(0, 10);
      try {
        const output = await generateJson(opts.chat ?? featherless(), { model, system: SYSTEM, prompt: renderRulesPrompt(text, today), schema: ParserOutput });
        return output.rules.map(toRule);
      } catch (err) {
        if (err instanceof UnreadableAnswer) throw new Error("Couldn't read those rules. Try rephrasing them.");
        throw err;
      }
    },
  };
}
