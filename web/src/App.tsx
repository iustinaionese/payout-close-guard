import { useEffect, useState } from "react";
import { Header } from "./components/Header";
import { IconAlert } from "./components/icons";
import { useRoute, type Route } from "./lib/router";
import { StoreProvider, useStore } from "./lib/store";
import { AboutPage } from "./pages/About";
import { AuditPage } from "./pages/Audit";
import { CasePage } from "./pages/Case";
import { GuardPage, type Scenario } from "./pages/Guard";
import { OverviewPage } from "./pages/Overview";
import { QueuePage, type QueueView } from "./pages/Queue";
import { ScorecardPage } from "./pages/Scorecard";
import { TieoutPage } from "./pages/Tieout";

const TITLES: Record<Route["page"], string> = {
  overview: "Overview",
  queue: "Queue",
  case: "Case",
  guard: "Guard",
  tieout: "Tie-out",
  scorecard: "Scorecard",
  audit: "Audit",
  about: "About",
  missing: "Not found",
};

function Loading({ error }: { error: string | null }) {
  return (
    <div className="grid min-h-screen place-items-center px-4">
      {error ? (
        <div className="card max-w-md p-5" role="alert">
          <div className="flex items-center gap-2 font-semibold text-red-fg">
            <IconAlert /> The run could not be loaded
          </div>
          <p className="mt-2 text-[13px] text-ink-2">{error}</p>
          <p className="mt-2 text-[13px] text-muted">The demo reads demo/run.json next to this page, or the local API when it is running.</p>
        </div>
      ) : (
        <div className="flex items-center gap-3 text-muted" role="status">
          <span className="size-2 animate-pulse rounded-full bg-accent" aria-hidden="true" />
          Loading the close…
        </div>
      )}
    </div>
  );
}

function Shell() {
  const route = useRoute();
  const { run } = useStore();
  const [queueView, setQueueView] = useState<QueueView>({ tab: "B", market: "all", line: "all", kind: "all" });
  const [scenario, setScenario] = useState<Scenario>("run");
  const key = route.page === "case" ? `case/${route.id}` : route.page;
  const title = route.page === "case" ? route.id : TITLES[route.page];

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [key]);
  useEffect(() => {
    document.title = `${title} · Payout Close Guard`;
  }, [title]);

  let page;
  switch (route.page) {
    case "overview":
      page = <OverviewPage />;
      break;
    case "queue":
      page = <QueuePage view={queueView} onView={setQueueView} />;
      break;
    case "case":
      page = <CasePage key={route.id} id={route.id} />;
      break;
    case "guard":
      page = <GuardPage scenario={scenario} onScenario={setScenario} />;
      break;
    case "tieout":
      page = <TieoutPage />;
      break;
    case "scorecard":
      page = <ScorecardPage />;
      break;
    case "audit":
      page = <AuditPage />;
      break;
    case "about":
      page = <AboutPage />;
      break;
    default:
      page = (
        <div className="card p-6">
          <h1 className="text-lg font-semibold">Nothing at this address</h1>
          <p className="mt-1 text-muted">
            <a className="text-accent underline" href="#/overview">
              Back to the overview
            </a>
          </p>
        </div>
      );
  }

  return (
    <div className="flex min-h-screen flex-col">
      <a href="#main" onClick={(e) => { e.preventDefault(); document.getElementById("main")?.focus(); }} className="sr-only focus:not-sr-only focus:absolute focus:left-3 focus:top-3 focus:z-50 focus:rounded focus:bg-surface focus:px-3 focus:py-2">
        Skip to content
      </a>
      <Header route={route} />
      <main id="main" tabIndex={-1} className="mx-auto w-full max-w-[1480px] flex-1 px-4 py-5 outline-none md:px-6 md:py-6">
        {page}
      </main>
      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-[1480px] flex-wrap items-center gap-x-4 gap-y-1 px-4 py-4 text-[12px] text-muted md:px-6">
          <span>Synthetic data: no real partners, accounts or company systems.</span>
          <span className="font-mono">{run.run_id}</span>
          <a className="underline hover:text-ink" href="https://github.com/iustinaionese/payout-close-guard" target="_blank" rel="noreferrer">
            Source code
          </a>
        </div>
      </footer>
    </div>
  );
}

export function App() {
  return (
    <StoreProvider fallback={({ error }) => <Loading error={error} />}>
      <Shell />
    </StoreProvider>
  );
}
