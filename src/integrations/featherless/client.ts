import path from 'node:path';
import { z } from 'zod';
import { CheckerAnswerError } from '@/checker/fuzzy';
import { BudgetReached, createBudget, type Budget } from './budget';

const API = 'https://api.featherless.ai';

/**
 * Tested 24 Dec 2026: calls tools and returns schema-shaped JSON in about 2 seconds, for $0.40 / $3 per million tokens.
 * Qwen3-32B is cheaper, but ignored the search tool and invented products.
 */
export const FEATHERLESS_MODEL = process.env.FEATHERLESS_MODEL ?? 'Qwen/Qwen3.8-27B';
export const DEFAULT_LIMIT_USD = 4;
export const CALL_DEADLINE_MS = 50_000;
const ATTEMPTS = 3;

export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content?: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };
export type Reply = { message: Extract<Message, { role: 'assistant' }>; finishReason: string };
export type ChatRequest = { model: string; messages: Message[]; max_tokens: number; tools?: unknown[]; response_format?: unknown };
export type Chat = (req: ChatRequest, opts?: { timeoutMs?: number }) => Promise<Reply>;

const Completion = z.object({
  choices: z.array(z.object({
    finish_reason: z.string().nullish(),
    message: z.object({
      content: z.string().nullish(),
      tool_calls: z.array(z.object({ id: z.string(), function: z.object({ name: z.string(), arguments: z.string() }) })).nullish(),
    }),
  })).min(1),
  usage: z.object({ cost: z.number().nonnegative().optional() }).nullish(),
});

const httpError = (what: string, status: number) => Object.assign(new Error(`${what} failed (HTTP ${status})`), { status });
/** Limits must never be ignored because of a typo: anything but a plain amount stops the app from spending. */
export function usdFromEnv(name: string, raw: string | undefined): number | undefined {
  if (raw === undefined || raw === '') return undefined;
  if (!/^\d+(\.\d+)?$/.test(raw)) throw new BudgetReached(`${name} must be a dollar amount such as 4 or 20.90.`);
  return Number(raw);
}

/** Every request goes through the budget: nothing here can spend without reserving first. */
export function createChat(opts: { apiKey: string; budget: Budget; fetch?: typeof fetch; wait?: (ms: number) => Promise<void> }): Chat {
  const send = opts.fetch ?? fetch;
  const wait = opts.wait ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  return async (req, { timeoutMs = CALL_DEADLINE_MS } = {}) => {
    const signal = AbortSignal.timeout(timeoutMs);
    for (let attempt = 1; ; attempt++) {
      const settle = await opts.budget.reserve();
      let cost: number | undefined;
      try {
        const res = await send(`${API}/v1/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${opts.apiKey}`, 'Content-Type': 'application/json' },
          // Without thinking: answers in seconds, at a fraction of the output cost.
          body: JSON.stringify({ temperature: 0, chat_template_kwargs: { enable_thinking: false }, ...req }),
          signal,
        });
        if (!res.ok) {
          cost = 0; // Featherless charges only for successful requests
          if ((res.status === 429 || res.status === 503) && attempt < ATTEMPTS) {
            await wait(1000 * 2 ** attempt * (0.5 + Math.random() / 2));
            continue;
          }
          throw httpError('Featherless', res.status);
        }
        const body = Completion.parse(await res.json());
        cost = body.usage?.cost;
        const { message, finish_reason } = body.choices[0];
        return {
          finishReason: finish_reason ?? 'unknown',
          message: {
            role: 'assistant', content: message.content ?? '',
            ...(message.tool_calls?.length && { tool_calls: message.tool_calls.map((c) => ({ ...c, type: 'function' as const })) }),
          },
        };
      } finally {
        settle(cost); // unknown (cut off, unreadable): counted at the full reserve
      }
    }
  };
}

let chat: Chat | undefined;

/** Uses FEATHERLESS_API_KEY, AI_SPEND_LIMIT_USD (default 4) and FEATHERLESS_MIN_BALANCE_USD. */
export function featherless(): Chat {
  if (chat) return chat;
  const apiKey = process.env.FEATHERLESS_API_KEY;
  if (!apiKey) {
    console.error('FEATHERLESS_API_KEY is not set');
    throw new BudgetReached('FEATHERLESS_API_KEY is not set');
  }
  const budget = createBudget({
    file: path.join(process.cwd(), 'data', 'ai-spend.json'),
    limitUsd: usdFromEnv('AI_SPEND_LIMIT_USD', process.env.AI_SPEND_LIMIT_USD) ?? DEFAULT_LIMIT_USD,
    minBalanceUsd: usdFromEnv('FEATHERLESS_MIN_BALANCE_USD', process.env.FEATHERLESS_MIN_BALANCE_USD),
    async readBalance() {
      const res = await fetch(`${API}/credits/balance`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(10_000) });
      if (!res.ok) throw httpError('Balance check', res.status);
      return z.object({ available_usd: z.coerce.number() }).parse(await res.json()).available_usd;
    },
  });
  return (chat = createChat({ apiKey, budget }));
}

/** The model answered, but not with something we can use. Callers turn this into "ask" or "rephrase". */
export class UnreadableAnswer extends CheckerAnswerError {}

export function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const json: Record<string, unknown> = z.toJSONSchema(schema);
  delete json.$schema;
  return json;
}

/** One call whose reply must match `schema`. */
export async function generateJson<S extends z.ZodType>(c: Chat, call: { model: string; system: string; prompt: string; schema: S }): Promise<z.output<S>> {
  const { message, finishReason } = await c({
    model: call.model, max_tokens: 3000,
    messages: [{ role: 'system', content: call.system }, { role: 'user', content: call.prompt }],
    response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: jsonSchema(call.schema) } },
  });
  let json: unknown;
  try {
    json = JSON.parse(message.content ?? '');
  } catch { /* handled as unreadable below */ }
  const parsed = call.schema.safeParse(json);
  if (!parsed.success) throw new UnreadableAnswer(`no readable answer (finish reason: ${finishReason})`);
  return parsed.data;
}
