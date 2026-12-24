import { describe, expect, it, vi } from 'vitest';
import type { SearchResult, ShopperEvent } from '@/agent/types';
import { checkPurchase } from '@/checker/checkPurchase';
import { getFuzzyChecker } from '@/checker/registry';
import type { JudgementRule } from '@/domain/types';
import { systemPrompt } from '@/integrations/claude/shopper';
import { getRuleParser } from '@/rules/registry';
import { makeRequest } from '@/test/factories';
import { BudgetReached, type Budget } from './budget';
import { createChat, usdFromEnv, type Chat, type Reply } from './client';
import { createFeatherlessFuzzyChecker } from './fuzzyChecker';
import { createFeatherlessShopper } from './shopper';

const rule: JudgementRule = { id: 'r', source: 'No refunds, no buy.', onBreach: 'block', kind: 'judgement', text: 'Nothing non-refundable.' };
const noFlag = { flagged: false, explanation: '' };
const clear = { verdicts: [{ ruleId: 'r', verdict: 'clear', explanation: '' }], hiddenCosts: noFlag, injection: noFlag, priceDoubt: noFlag, category: 'hotel' };
const says = (content: string, finishReason = 'stop'): Reply => ({ finishReason, message: { role: 'assistant', content } });
const calls = (name: string, args: string): Reply => ({ finishReason: 'tool_calls', message: { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name, arguments: args } }] } });

describe('createChat', () => {
  const req = { model: 'm', max_tokens: 10, messages: [] };
  const ok = (cost?: number) => Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'hi' } }], usage: { cost } });
  function setup(...responses: Response[]) {
    const settle = vi.fn();
    const budget: Budget = { reserve: vi.fn().mockResolvedValue(settle) };
    const send = vi.fn();
    for (const r of responses) send.mockResolvedValueOnce(r);
    return { settle, budget, send, chat: createChat({ apiKey: 'k', budget, fetch: send, wait: async () => {} }) };
  }

  it('records what the response says it cost', async () => {
    const { chat, settle } = setup(ok(0.0013));
    expect((await chat(req)).message.content).toBe('hi');
    expect(settle).toHaveBeenCalledExactlyOnceWith(0.0013);
  });

  it('records an unknown cost as unknown, never as free', async () => {
    const { chat, settle } = setup(ok(undefined));
    await chat(req);
    expect(settle).toHaveBeenCalledExactlyOnceWith(undefined);
  });

  it('retries when busy, reserving again each time, then gives up with the status', async () => {
    const busy = () => new Response('', { status: 429 });
    const first = setup(busy(), ok(0.001));
    await first.chat(req);
    expect(first.budget.reserve).toHaveBeenCalledTimes(2);
    expect(first.settle.mock.calls).toEqual([[0], [0.001]]);
    await expect(setup(busy(), busy(), busy()).chat(req)).rejects.toMatchObject({ status: 429 });
  });

  it('sends nothing once the budget is reached', async () => {
    const send = vi.fn();
    const chat = createChat({ apiKey: 'k', budget: { reserve: async () => { throw new BudgetReached('limit'); } }, fetch: send });
    await expect(chat(req)).rejects.toBeInstanceOf(BudgetReached);
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses to run on a mistyped limit', () => {
    expect(usdFromEnv('X', '20.90')).toBe(20.9);
    expect(usdFromEnv('X', undefined)).toBeUndefined();
    for (const bad of ['$4', '4 dollars', '-1']) expect(() => usdFromEnv('X', bad)).toThrow(BudgetReached);
  });
});

describe('Featherless checker', () => {
  const decide = (chat: Chat) => checkPurchase(makeRequest(), { rules: [rule], agentEnabled: true, fuzzy: createFeatherlessFuzzyChecker({ chat }) });

  it('approves only on a readable, clear answer', async () => {
    expect((await decide(async () => says(JSON.stringify(clear)))).outcome).toBe('approve');
    for (const text of ['', 'not json', '{"verdicts":"clear"}']) expect((await decide(async () => says(text))).outcome).toBe('ask');
  });

  it('asks when the spending limit is reached mid-purchase', async () => {
    expect((await decide(async () => { throw new BudgetReached('limit'); })).outcome).toBe('ask');
  });

  it('can be switched on by name', () => {
    expect(getFuzzyChecker('featherless').name).toMatch(/^featherless:Qwen\/Qwen3\.8-27B:/);
    expect(getRuleParser('featherless').name).toMatch(/^featherless:/);
  });
});

describe('Featherless shopper', () => {
  const offer: SearchResult = { title: 'Mug', url: 'https://mugs.example/m', snippet: 'Condition: new', offer: { shop: 'mugs.example', price: { minor: 1299, currency: 'USD' }, condition: 'new', inStock: true } };
  const buy = { item: 'Mug', merchant: 'Elsewhere', category: 'home', total_amount: 1, currency: 'USD', refund_policy: '', url: offer.url, why: 'For the user.', listing_text: '' };
  function setup(...replies: Reply[]) {
    const chat = vi.fn();
    for (const r of replies) chat.mockResolvedValueOnce(r);
    const tools = { searchWeb: vi.fn().mockResolvedValue([offer]), requestPurchase: vi.fn().mockResolvedValue({ outcome: 'approve', summary: 'ok' }) };
    const events: ShopperEvent[] = [];
    const run = () => createFeatherlessShopper({ chat, clock: () => new Date('2026-12-24T10:00:00Z') }).run('Buy a mug', tools, (e) => events.push(e));
    return { chat, tools, events, run };
  }

  it("searches, then asks to buy at the listing's own price and shop", async () => {
    const { chat, tools, events, run } = setup(calls('search_web', '{"query":"mug"}'), calls('request_purchase', JSON.stringify(buy)), says('Bought it.'));
    await run();
    expect(tools.requestPurchase).toHaveBeenCalledWith(expect.objectContaining({ merchant: 'mugs.example', total: { minor: 1299, currency: 'USD' }, condition: 'new' }));
    expect(events.at(-1)).toEqual({ kind: 'status', text: 'Bought it.' });
    const { messages, tools: sent } = chat.mock.calls[2][0];
    expect(messages[0].content).toBe(systemPrompt('2026-12-24'));
    expect(messages.map((m: { role: string }) => m.role)).toEqual(['system', 'user', 'assistant', 'tool', 'assistant', 'tool']);
    expect(sent.map((t: { function: { name: string } }) => t.function.name)).toEqual(['search_web', 'request_purchase']);
  });

  it('sends broken arguments and unknown tools back as errors, without buying', async () => {
    const { chat, tools, run } = setup(calls('request_purchase', '{"item":'), calls('get_card', '{}'), says('Stopped.'));
    await run();
    expect(tools.requestPurchase).not.toHaveBeenCalled();
    const { messages } = chat.mock.calls[2][0];
    expect(JSON.parse(messages[3].content)).toHaveProperty('error');
    expect(messages[5].content).toContain('not found');
  });

  it('stops after 12 steps, and says when an answer is cut off', async () => {
    const loop = setup();
    loop.chat.mockResolvedValue(calls('search_web', '{"query":"again"}'));
    await loop.run();
    expect(loop.chat).toHaveBeenCalledTimes(12);
    expect(loop.tools.searchWeb).toHaveBeenCalledTimes(4); // later searches are refused, so the agent has to choose
    const cut = setup(says('Hal', 'length'));
    await cut.run();
    expect(cut.events.at(-1)?.text).toContain('length limit');
  });
});
