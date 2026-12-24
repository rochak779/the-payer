import { toolHandlers } from '@/agent/toolHandlers';
import type { Shopper } from '@/agent/types';
import { MAX_STEPS, PurchaseInput, STOP_NOTE, SearchInput, TOOL_DESCRIPTIONS, systemPrompt } from '@/integrations/claude/shopper';
import { FEATHERLESS_MODEL, featherless, jsonSchema, type Chat, type Message } from './client';

const TOOLS = [
  { type: 'function', function: { name: 'search_web', description: TOOL_DESCRIPTIONS.search_web, parameters: jsonSchema(SearchInput) } },
  { type: 'function', function: { name: 'request_purchase', description: TOOL_DESCRIPTIONS.request_purchase, parameters: jsonSchema(PurchaseInput) } },
];

const parseArgs = (raw: string): unknown => {
  try {
    return JSON.parse(raw);
  } catch {
    return undefined; // fails the tool's own schema, so the model hears what was wrong
  }
};

/** The Claude agent on an open model: same instructions, same two tools, same step limit. */
export function createFeatherlessShopper(opts: { model?: string; chat?: Chat; clock?: () => Date } = {}): Shopper {
  const model = opts.model ?? FEATHERLESS_MODEL;
  return {
    name: `featherless:${model}`,
    async run(task, tools, emit) {
      const chat = opts.chat ?? featherless();
      const today = (opts.clock?.() ?? new Date()).toISOString().slice(0, 10);
      const answer = toolHandlers(tools, emit, today);
      const messages: Message[] = [{ role: 'system', content: systemPrompt(today) }, { role: 'user', content: task }];

      emit({ kind: 'status', text: 'Looking for options…' });
      for (let i = 0; i < MAX_STEPS; i++) {
        const { message, finishReason } = await chat({ model, messages, tools: TOOLS, max_tokens: 2000 });
        if (finishReason === 'length') return emit({ kind: 'status', text: STOP_NOTE.tooLong });
        if (!message.tool_calls) {
          const text = message.content?.trim();
          return emit({ kind: 'status', text: text || STOP_NOTE.unreadable });
        }
        messages.push(message);
        for (const call of message.tool_calls) {
          const result = await answer(call.function.name, parseArgs(call.function.arguments));
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify(result) });
        }
      }
      emit({ kind: 'status', text: STOP_NOTE.cap });
    },
  };
}
