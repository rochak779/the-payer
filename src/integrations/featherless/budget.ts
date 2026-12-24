import fs from 'node:fs';
import path from 'node:path';

/** What one call is assumed to cost until its real cost is known: more than any call here should. */
const RESERVE_USD = 0.02;
const BALANCE_FRESH_MS = 60_000;
/** If Featherless can't report the balance, the last figure is trusted this long. Then calls stop. */
const BALANCE_STALE_MS = 10 * 60_000;

/** Status 402, so a hosted run switches to the offline agent (see `overQuota`). */
export class BudgetReached extends Error {
  readonly status = 402;
}

export type Budget = {
  /** Call before spending. Throws BudgetReached if it could pass a limit; otherwise returns what records the real cost. */
  reserve(): Promise<(costUsd: number | undefined) => void>;
};

type Options = {
  file: string;
  /** The most this app may spend, counted from each response. The count is lost if the file is (e.g. on a redeploy). */
  limitUsd: number;
  /** Stop once the account's balance is down to this. It survives a redeploy, but trails real spend by a few minutes. */
  minBalanceUsd?: number;
  readBalance: () => Promise<number>;
  now?: () => number;
};

export function createBudget({ file, limitUsd, minBalanceUsd, readBalance, now = Date.now }: Options): Budget {
  let inFlight = 0;
  let balance: { usd: number; at: number } | undefined;

  const spent = (): number => {
    if (!fs.existsSync(file)) return 0;
    try {
      const { spentUsd } = JSON.parse(fs.readFileSync(file, 'utf8')) as { spentUsd?: unknown };
      if (typeof spentUsd === 'number') return spentUsd;
    } catch { /* unreadable: refused below */ }
    throw new BudgetReached('The AI spend record is unreadable.'); // never guess zero
  };
  const record = (usd: number) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ spentUsd: spent() + usd }));
    fs.renameSync(tmp, file);
  };

  async function checkBalance(floor: number) {
    if (!balance || now() - balance.at > BALANCE_FRESH_MS) {
      try {
        balance = { usd: await readBalance(), at: now() };
      } catch (err) {
        console.error(`Featherless balance check failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (!balance || now() - balance.at > BALANCE_STALE_MS) throw new BudgetReached("The AI account's balance can't be read.");
    if (balance.usd - (inFlight + 1) * RESERVE_USD < floor) throw new BudgetReached('The AI account is down to its minimum balance.');
  }

  return {
    async reserve() {
      if (minBalanceUsd !== undefined) await checkBalance(minBalanceUsd);
      // No await between this check and the count, so calls made together can't all slip under the limit.
      if (spent() + (inFlight + 1) * RESERVE_USD > limitUsd) throw new BudgetReached('The AI spending limit is reached.');
      inFlight += 1;
      let settled = false;
      return (costUsd) => {
        if (settled) return;
        settled = true;
        inFlight -= 1;
        record(costUsd ?? RESERVE_USD);
      };
    },
  };
}
