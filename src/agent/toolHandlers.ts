import { z } from 'zod';
import { formatMoney } from '@/domain/money';
import { MAX_SEARCHES, PurchaseInput, SearchInput, toPurchaseRequest } from '@/integrations/claude/shopper';
import type { SearchResult, ShopperEvent, ShopperTools } from './types';

type Handler = (args: unknown) => Promise<unknown>;

/**
 * The agent's two tools, for models whose tool loop is written out here (Gemini, Featherless).
 * An error goes back to the model as an error, as Claude's own runner does.
 */
export function toolHandlers(tools: ShopperTools, emit: (event: ShopperEvent) => void, today: string) {
  const seen: SearchResult[] = [];
  let searches = 0;
  const handlers = new Map<string, Handler>([
    ['search_web', async (args) => {
      const { query } = SearchInput.parse(args);
      searches += 1;
      if (searches > MAX_SEARCHES) throw new Error('No searches left. Request the closest option you have seen, or say nothing fits and stop.');
      emit({ kind: 'search', text: query });
      const results = await tools.searchWeb(query);
      seen.push(...results);
      for (const r of results) emit({ kind: 'found', text: `${r.title} (${r.url})` });
      return results;
    }],
    ['request_purchase', async (args) => {
      const req = toPurchaseRequest(PurchaseInput.parse(args), today, seen);
      emit({ kind: 'request', text: `Asking to buy ${req.item} at ${req.merchant} for ${formatMoney(req.total)}` });
      const decision = await tools.requestPurchase(req);
      return { outcome: decision.outcome, reason: decision.summary };
    }],
  ]);

  return async (name: string | undefined, args: unknown): Promise<Record<string, unknown>> => {
    const handler = name === undefined ? undefined : handlers.get(name);
    if (!handler) return { error: `Tool '${name}' not found` };
    try {
      return { output: await handler(args) };
    } catch (err) {
      return { error: err instanceof z.ZodError ? z.prettifyError(err) : err instanceof Error ? err.message : String(err) };
    }
  };
}
