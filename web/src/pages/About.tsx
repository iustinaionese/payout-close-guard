import { IconExternal } from "../components/icons";
import { PageTitle, Section } from "../components/ui";
import { modelName } from "../lib/format";
import { useStore } from "../lib/store";

export function AboutPage() {
  const { run } = useStore();
  const small = modelName(run.config.models.small);
  const large = modelName(run.config.models.large);
  return (
    <div className="flex max-w-[920px] flex-col gap-5">
      <div>
        <PageTitle info="about.page">About this demo</PageTitle>
        <p className="mt-2 text-[15px] leading-relaxed text-ink-2">
          Code does the maths, AI weighs the evidence on exceptions, people decide.
        </p>
      </div>

      <Section title="What this is">
        <div className="flex flex-col gap-3 text-[14px] leading-relaxed text-ink-2">
          <p>
            A working model of the month-end close for partner payouts at a mobility and delivery company in three markets: Romania (RON), Poland (PLN) and Estonia (EUR). Fleets, drivers and couriers are paid every week; at month end, Finance has to show that every payout reconciles across the payouts system, the payment processor, the bank statements and the ledger.
          </p>
          <p>
            A guard checks every source before matching and halts when something is wrong. Deterministic SQL then matches about 32,000 paid payouts and itemizes what does not match as exceptions of twelve kinds. Nine kinds are explained by rules. Three need judgement, so they go to {small} first and to {large} only when the first answer fails validation, is not confident enough, touches a large amount or comes with text that addresses an AI. People review every exception in tiers, and every decision lands in a hash-chained log.
          </p>
        </div>
      </Section>

      <Section title="Why it exists">
        <div className="flex flex-col gap-3 text-[14px] leading-relaxed text-ink-2">
          <p>Two failures cost the most in a close. The first is a job that reports success on bad input: an empty processor report compared with nothing gives zero differences and a green status. The second is an explanation nobody can check: a confident paragraph with a number that never existed.</p>
          <p>The design answers both. Inputs are checked before anything is matched, every number a model writes is checked against the numbers the code computed, and no money moves without a person, with a second person above EUR 1,000.</p>
        </div>
      </Section>

      <Section title="Where AI stops" info="about.stops" bodyClass="">
        <div className="overflow-x-auto">
          <table className="data-table min-w-[720px] text-[13.5px]">
            <thead>
              <tr>
                <th className="w-32">Who</th>
                <th>Does</th>
                <th>Never does</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="font-semibold">Code</td>
                <td className="text-ink-2">Checks every source and halts on bad input. Matches payouts with deterministic SQL. Computes every amount, date and difference. Validates every model answer, masks identifiers before a prompt leaves, routes each case to a tier.</td>
                <td className="text-ink-2">Guess. When an input looks wrong, it stops and hands over to a person.</td>
              </tr>
              <tr>
                <td className="font-semibold">Model</td>
                <td className="text-ink-2">
                  Weighs the evidence on the three judgement kinds (partner payments, amount differences, debts not netted) and drafts a category, an action and a short explanation that cites the facts. {small} first, {large} when needed.
                </td>
                <td className="text-ink-2">Compute a number, choose outside the taxonomy, follow instructions found in payment text, or approve anything.</td>
              </tr>
              <tr>
                <td className="font-semibold">People</td>
                <td className="text-ink-2">An analyst proposes, a Finance lead approves tier B (two approvers above EUR 1,000), the controller decides tier C. Rides is signed off before Delivery opens. Corrections become rulebook lines and regression cases.</td>
                <td className="text-ink-2">Approve their own proposal: the person who proposes an action can never approve it.</td>
              </tr>
            </tbody>
          </table>
        </div>
      </Section>

      <Section title="The data">
        <div className="flex flex-col gap-3 text-[14px] leading-relaxed text-ink-2">
          <p>
            100% synthetic, generated from a fixed seed ({run.config.seed}). There are no real partners, accounts or company systems: names such as "Demo Courier 3443" are invented, and bank accounts and VAT numbers only look real. The errors in the data were planted on purpose, and the eval scores the run against that answer key.
          </p>
          <p>
            Names, IBANs, emails and partner ids are replaced by tokens before any text is sent to a model; the guard checks after every run that no prompt contained one.
          </p>
        </div>
      </Section>

      <Section title="Source and running it locally">
        <div className="flex flex-col gap-3 text-[14px] text-ink-2">
          <a href="https://github.com/iustinaionese/payout-close-guard" target="_blank" rel="noreferrer" className="inline-flex w-fit items-center gap-1.5 font-medium text-accent hover:underline">
            github.com/iustinaionese/payout-close-guard <IconExternal size={14} />
          </a>
          <p>
            Generate the data and close the month with <span className="font-mono text-[12.5px]">npm run generate</span> and <span className="font-mono text-[12.5px]">npm run close</span>, start the API with <span className="font-mono text-[12.5px]">npm run serve</span>, then this interface with{" "}
            <span className="font-mono text-[12.5px]">npm run dev</span>. With the API running, the header shows Live and decisions are stored by the server.
          </p>
        </div>
      </Section>
    </div>
  );
}
