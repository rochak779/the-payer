import Link from 'next/link';
import { Panel } from '@/components/ui';
import type { Rule } from '@/domain/types';

const SHOWN = 4;

/** The rules already in force, in the person's own words: without them, an approve, ask or block makes no sense. */
export function ActiveRules({ rules }: { rules: Rule[] }) {
  const sources = [...new Set(rules.map((r) => r.source))];
  const more = sources.length - SHOWN;
  return (
    <Panel className="mb-4 px-4 py-3">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="font-display text-[0.9375rem] font-extrabold tracking-[-0.02em] text-ink">
          {sources.length > 0 ? 'Rules it must follow' : 'No rules yet'}
        </h3>
        <Link href="/rules" className="shrink-0 py-1 text-[0.8125rem] font-[650] text-ink underline decoration-yellow decoration-[3px] underline-offset-4 hover:decoration-ink">
          {sources.length > 0 ? 'Change' : 'Add rules'}
        </Link>
      </div>
      {sources.length > 0 ? (
        <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[0.8125rem] leading-snug text-muted marker:text-ink">
          {sources.slice(0, SHOWN).map((s) => <li key={s} className="break-words">{s}</li>)}
          {more > 0 && <li>and {more} more</li>}
        </ul>
      ) : (
        <p className="mt-1 text-[0.8125rem] leading-snug text-muted">The agent can buy without limits until you add some.</p>
      )}
    </Panel>
  );
}
