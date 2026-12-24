import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { overQuota } from '@/domain/serviceError';
import { BudgetReached, createBudget } from './budget';

const tempFile = () => path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'payer-budget-')), 'spend.json');
const rich = async () => 100;

describe('createBudget', () => {
  it('adds up real costs and stops before the limit, even after a restart', async () => {
    const file = tempFile();
    const make = () => createBudget({ file, limitUsd: 0.1, readBalance: rich });
    (await make().reserve())(0.05);
    (await make().reserve())(0.04);
    await expect(make().reserve()).rejects.toBeInstanceOf(BudgetReached); // $0.09 spent: another call might pass $0.10
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).spentUsd).toBeCloseTo(0.09);
  });

  it('counts calls still in flight, so many at once cannot pass the limit together', async () => {
    const budget = createBudget({ file: tempFile(), limitUsd: 0.1, readBalance: rich });
    const results = await Promise.allSettled(Array.from({ length: 50 }, () => budget.reserve()));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(5);
  });

  it('charges the full reserve when the cost is unknown, and settles only once', async () => {
    const file = tempFile();
    const settle = await createBudget({ file, limitUsd: 1, readBalance: rich }).reserve();
    settle(undefined);
    settle(0.5);
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).spentUsd).toBe(0.02);
  });

  it('stops at the minimum balance even when its own count is empty, as after a redeploy', async () => {
    const at = (usd: number) => createBudget({ file: tempFile(), limitUsd: 4, minBalanceUsd: 20.9, readBalance: async () => usd });
    await expect(at(20.9).reserve()).rejects.toBeInstanceOf(BudgetReached);
    await expect(at(24.9).reserve()).resolves.toBeTypeOf('function');
  });

  it('reads the balance once a minute, rides out a short outage, then stops', async () => {
    let now = 0;
    const readBalance = vi.fn().mockResolvedValueOnce(24.9).mockRejectedValue(new Error('down'));
    const budget = createBudget({ file: tempFile(), limitUsd: 4, minBalanceUsd: 20.9, readBalance, now: () => now });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await budget.reserve();
    now = 30_000;
    await budget.reserve();
    expect(readBalance).toHaveBeenCalledTimes(1);
    now = 5 * 60_000;
    await expect(budget.reserve()).resolves.toBeTypeOf('function');
    now = 11 * 60_000;
    await expect(budget.reserve()).rejects.toBeInstanceOf(BudgetReached);
  });

  it('never treats a damaged record as nothing spent', async () => {
    const file = tempFile();
    for (const text of ['{}', 'not json']) {
      fs.writeFileSync(file, text);
      await expect(createBudget({ file, limitUsd: 4, readBalance: rich }).reserve()).rejects.toBeInstanceOf(BudgetReached);
    }
  });

  it('reads as over quota, so hosted runs go offline', () => {
    expect(overQuota(new BudgetReached('x'))).toBe(true);
  });
});
