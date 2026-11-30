import { IconAlert, IconCheck } from "../components/icons";
import { PageTitle, Section } from "../components/ui";
import type { TieOut } from "../lib/domain";
import { int, money, MARKET_NAME } from "../lib/format";
import { useStore } from "../lib/store";

function Unexplained({ t, large = false }: { t: TieOut; large?: boolean }) {
  const ok = t.unexplained === 0;
  return (
    <div className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 ring-1 ring-inset ${ok ? "bg-green-bg text-green-fg ring-green-line" : "bg-red-bg text-red-fg ring-red-line"}`}>
      {ok ? <IconCheck size={large ? 18 : 15} strokeWidth={2.4} /> : <IconAlert size={large ? 18 : 15} />}
      <span className={`${large ? "text-[16px]" : "text-[13px]"} font-semibold`}>Unexplained: {money(t.unexplained, t.currency)}</span>
    </div>
  );
}

/** Horizontal waterfall: each exception kind moves the running total from 0 to the difference. */
function Waterfall({ t }: { t: TieOut }) {
  let running = 0;
  const steps = t.breakdown.map((b) => {
    const start = running;
    running += b.amount;
    return { ...b, start, end: running };
  });
  const values = [0, t.difference, ...steps.flatMap((s) => [s.start, s.end])];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const x = (v: number) => ((v - min) / span) * 100;
  const bar = (from: number, to: number) => ({ left: `${x(Math.min(from, to))}%`, width: `max(${(Math.abs(to - from) / span) * 100}%, 2px)` });
  const row = "grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-1.5 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)_10rem]";
  const track = "relative order-3 col-span-2 h-5 md:order-2 md:col-span-1";

  return (
    <div>
      <ul className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-2" aria-label="Legend">
        <li className="flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm bg-mark-pos" aria-hidden="true" /> Makes the ledger higher than the payouts system
        </li>
        <li className="flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm bg-mark-neg" aria-hidden="true" /> Makes it lower
        </li>
        <li className="flex items-center gap-1.5">
          <span className="h-2.5 w-4 rounded-sm bg-mark-total" aria-hidden="true" /> Difference
        </li>
      </ul>
      <div className="divide-y divide-line border-y border-line" role="table" aria-label={`Breakdown of the ${t.market} difference`}>
        <div role="row" className={`${row} text-[11.5px] font-semibold text-muted`}>
          <span role="columnheader" className="order-1">
            Exception kind
          </span>
          <span role="columnheader" className="order-2 text-right md:order-3">
            Signed amount
          </span>
          <span className="hidden md:order-2 md:block" aria-hidden="true" />
        </div>
        {steps.map((s) => (
          <div role="row" key={s.kind} className={row}>
            <span role="cell" className="order-1 min-w-0 text-[13px]">
              <span className="font-medium">{s.label}</span> <span className="num text-[12px] text-muted">· {s.count}</span>
            </span>
            <span className={track} aria-hidden="true">
              <span className="absolute inset-y-0 w-px bg-line-strong" style={{ left: `${x(0)}%` }} />
              <span title={`${s.label}: ${money(s.amount, t.currency, { sign: true })}`} className={`absolute top-1 h-3 rounded-[3px] ${s.amount >= 0 ? "bg-mark-pos" : "bg-mark-neg"}`} style={bar(s.start, s.end)} />
            </span>
            <span role="cell" className="num order-2 whitespace-nowrap text-right text-[13px] font-medium md:order-3">
              {money(s.amount, t.currency, { sign: true })}
            </span>
          </div>
        ))}
        <div role="row" className={`${row} font-semibold`}>
          <span role="cell" className="order-1 text-[13px]">
            Difference, ledger minus payouts system
          </span>
          <span className={track} aria-hidden="true">
            <span className="absolute inset-y-0 w-px bg-line-strong" style={{ left: `${x(0)}%` }} />
            <span title={`Difference: ${money(t.difference, t.currency, { sign: true })}`} className="absolute top-0.5 h-4 rounded-[3px] bg-mark-total" style={bar(0, t.difference)} />
          </span>
          <span role="cell" className="num order-2 whitespace-nowrap text-right text-[13px] md:order-3">
            {money(t.difference, t.currency, { sign: true })}
          </span>
        </div>
      </div>
    </div>
  );
}

function MarketTieout({ t }: { t: TieOut }) {
  const items = t.breakdown.reduce((s, b) => s + b.count, 0);
  return (
    <Section
      title={
        <span>
          {MARKET_NAME[t.market] ?? t.market} <span className="font-normal text-muted">· {t.currency} · account {t.account}</span>
        </span>
      }
      subtitle={t.label}
      info="tieout.market"
      right={<Unexplained t={t} />}
    >
      <div className="flex flex-col gap-4">
        <dl className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-lg bg-surface-2 px-3 py-2.5 ring-1 ring-inset ring-line">
            <dt className="text-[12px] text-muted">Ledger balance</dt>
            <dd className="num mt-0.5 text-[16px] font-semibold">{money(t.gl_balance, t.currency)}</dd>
          </div>
          <div className="rounded-lg bg-surface-2 px-3 py-2.5 ring-1 ring-inset ring-line">
            <dt className="text-[12px] text-muted">Payouts system balance</dt>
            <dd className="num mt-0.5 text-[16px] font-semibold">{money(t.subledger_balance, t.currency)}</dd>
          </div>
          <div className="rounded-lg bg-surface-2 px-3 py-2.5 ring-1 ring-inset ring-line">
            <dt className="text-[12px] text-muted">Difference</dt>
            <dd className="num mt-0.5 text-[16px] font-semibold">{money(t.difference, t.currency, { sign: true })}</dd>
          </div>
        </dl>
        <Waterfall t={t} />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="num text-[13px] text-ink-2">
            Explained by {int(items)} exceptions of {t.breakdown.length} kinds: <strong className="font-semibold text-ink">{money(t.explained, t.currency, { sign: true })}</strong>
          </p>
          <Unexplained t={t} large />
        </div>
      </div>
    </Section>
  );
}

export function TieoutPage() {
  const { run } = useStore();
  const payables = run.tieouts.filter((t) => t.account === "2100");
  const receipts = run.tieouts.filter((t) => t.account !== "2100");
  const allZero = run.tieouts.every((t) => t.unexplained === 0);
  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <PageTitle info="tieout.page">Tie-out</PageTitle>
          <p className="mt-1 max-w-3xl text-[13.5px] text-ink-2">
            Partner payables per market: the ledger against the payouts system. Every difference is itemized by exception kind, with signed amounts the code computed, and they must add up to the difference exactly.
          </p>
        </div>
        <div className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 ring-1 ring-inset ${allZero ? "bg-green-bg text-green-fg ring-green-line" : "bg-red-bg text-red-fg ring-red-line"}`}>
          {allZero ? <IconCheck size={20} strokeWidth={2.4} /> : <IconAlert size={20} />}
          <span className="text-[18px] font-semibold">{allZero ? "Unexplained: 0.00 everywhere" : "Unexplained differences remain"}</span>
        </div>
      </div>

      {payables.length === 0 ? <p className="text-muted">No tie-out in this run.</p> : null}
      {payables.map((t) => (
        <MarketTieout key={`${t.market}-${t.account}`} t={t} />
      ))}

      {receipts.length ? (
        <Section title="Account 2990 · unidentified receipts" info="tieout.suspense" subtitle="Partner payments that arrived without a clear match, held in 2990 until someone identifies them. The ledger must equal the items in this close." bodyClass="">
          <div className="overflow-x-auto">
            <table className="data-table min-w-[820px]">
              <thead>
                <tr>
                  <th>Market</th>
                  <th className="text-right">Ledger balance</th>
                  <th>Items in this close</th>
                  <th className="text-right">Items total</th>
                  <th className="text-right">Difference</th>
                  <th className="text-right">Unexplained</th>
                </tr>
              </thead>
              <tbody>
                {receipts.map((t) => (
                  <tr key={`${t.market}-${t.account}`}>
                    <td className="font-medium">
                      {t.market} · {t.currency}
                    </td>
                    <td className="num text-right">{money(t.gl_balance, t.currency)}</td>
                    <td>
                      <ul className="flex flex-col gap-0.5 text-[12.5px] text-ink-2">
                        {t.breakdown.map((b) => (
                          <li key={b.kind} className="num flex justify-between gap-4">
                            <span>
                              {b.label} · {b.count}
                            </span>
                            <span className="whitespace-nowrap">{money(b.amount, t.currency)}</span>
                          </li>
                        ))}
                      </ul>
                    </td>
                    <td className="num text-right">{money(t.subledger_balance, t.currency)}</td>
                    <td className="num text-right">{money(t.difference, t.currency)}</td>
                    <td className={`num text-right font-semibold ${t.unexplained === 0 ? "text-green-fg" : "text-red-fg"}`}>{money(t.unexplained, t.currency)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Section>
      ) : null}
    </div>
  );
}
