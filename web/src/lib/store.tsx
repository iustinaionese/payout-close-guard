// App state: the runs, the review events, who is acting, and the actions that
// append events. The review rules come from src/shared/events.ts, unchanged.

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ACTORS, actorById, appendEvent, checkEvent, reduce, type Actor, type ExceptionRecord, type ReviewEvent, type ReviewEventDraft, type ReviewState, type RunBundle, type Scorecard } from "./domain";
import { nextRuleId, normalizeRule, RULE_TOO_SHORT } from "./corrections";
import { clearEvents, readActor, readEvents, writeActor, writeEvents } from "./storage";
import { detectSource, fetchEvents, loadRuns, loadScorecard, postCorrection, postEvent, type CorrectionResponse, type SourceKind } from "./source";

export type ScorecardState = { status: "idle" } | { status: "loading" } | { status: "ready"; data: Scorecard } | { status: "missing" };

export interface CorrectionInput {
  exceptionId: string;
  category: string;
  action: string;
  rule: string;
}

export type CorrectionOutcome = { ok: false; error: string } | { ok: true; live: CorrectionResponse | null };

interface Store {
  source: SourceKind;
  run: RunBundle;
  halted: RunBundle | null;
  drift: RunBundle | null;
  byId: Map<string, ExceptionRecord>;
  events: ReviewEvent[];
  review: ReviewState;
  actor: Actor;
  setActor: (id: string) => void;
  /** Appends one event; resolves to the rule that blocked it, or null. */
  submit: (d: ReviewEventDraft) => Promise<string | null>;
  correct: (c: CorrectionInput) => Promise<CorrectionOutcome>;
  liveCorrections: Record<string, CorrectionResponse>;
  reset: () => void;
  /** False when the browser refused to keep the events (they last until a reload). */
  persisted: boolean;
  scorecard: ScorecardState;
  requestScorecard: () => void;
}

const StoreContext = createContext<Store | null>(null);

export function useStore(): Store {
  const s = useContext(StoreContext);
  if (!s) throw new Error("useStore outside StoreProvider");
  return s;
}

interface Loaded {
  source: SourceKind;
  run: RunBundle;
  halted: RunBundle | null;
  drift: RunBundle | null;
  events: ReviewEvent[];
}

export function StoreProvider({ children, fallback }: { children: ReactNode; fallback: (state: { error: string | null }) => ReactNode }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    (async () => {
      const source = await detectSource();
      const runs = await loadRuns(source);
      const events = source === "live" ? await fetchEvents() : readEvents(runs.run.run_id);
      if (alive) setLoaded({ source, ...runs, events });
    })().catch((err: unknown) => {
      if (alive) setError(err instanceof Error ? err.message : String(err));
    });
    return () => {
      alive = false;
    };
  }, []);

  if (!loaded) return <>{fallback({ error })}</>;
  return <LoadedStore initial={loaded}>{children}</LoadedStore>;
}

function LoadedStore({ initial, children }: { initial: Loaded; children: ReactNode }) {
  const { source, halted, drift } = initial;
  // Live corrections can replace an exception with its re-assessed version, as the server does.
  const [run, setRun] = useState<RunBundle>(initial.run);
  const runRef = useRef(run);
  const [events, setEvents] = useState<ReviewEvent[]>(initial.events);
  const [actorId, setActorId] = useState<string>(() => {
    const saved = readActor();
    return saved && actorById(saved) ? saved : "ana";
  });
  const [persisted, setPersisted] = useState(true);
  const [scorecard, setScorecard] = useState<ScorecardState>({ status: "idle" });
  const [liveCorrections, setLiveCorrections] = useState<Record<string, CorrectionResponse>>({});

  // Events are appended one at a time, in click order, from the latest list.
  const eventsRef = useRef(events);
  const queue = useRef<Promise<unknown>>(Promise.resolve());

  const byId = useMemo(() => new Map(run.exceptions.map((e) => [e.id, e])), [run]);
  const review = useMemo(() => reduce(run, events), [run, events]);
  const actor = actorById(actorId) ?? (ACTORS[0] as Actor);

  const commit = useCallback(
    (next: ReviewEvent[]) => {
      eventsRef.current = next;
      setEvents(next);
      if (source === "recorded") setPersisted(writeEvents(runRef.current.run_id, next));
    },
    [source],
  );

  const replaceException = useCallback((e: ExceptionRecord) => {
    const next = { ...runRef.current, exceptions: runRef.current.exceptions.map((x) => (x.id === e.id ? e : x)) };
    runRef.current = next;
    setRun(next);
  }, []);

  const enqueue = useCallback(<T,>(job: () => Promise<T>): Promise<T> => {
    const p = queue.current.then(job);
    queue.current = p.catch(() => null);
    return p;
  }, []);

  const appendNow = useCallback(
    async (d: ReviewEventDraft): Promise<string | null> => {
      const current = runRef.current;
      if (source === "recorded") {
        const res = await appendEvent(current, eventsRef.current, d);
        if (res.error) return res.error;
        commit(res.events);
        return null;
      }
      // Live: the same rules run here first, so a blocked action answers instantly.
      const err = checkEvent(current, reduce(current, eventsRef.current), d);
      if (err) return err;
      const res = await postEvent(d);
      if (!res.ok) return res.error;
      commit(res.data.events);
      return null;
    },
    [source, commit],
  );

  const submit = useCallback((d: ReviewEventDraft) => enqueue(() => appendNow(d)), [enqueue, appendNow]);

  const correct = useCallback(
    (c: CorrectionInput) =>
      enqueue(async (): Promise<CorrectionOutcome> => {
        const rule = normalizeRule(c.rule);
        if (rule.length < 20) return { ok: false, error: RULE_TOO_SHORT };
        const current = runRef.current;
        const check: ReviewEventDraft = { actor: actorId, type: "corrected", exception_id: c.exceptionId, payload: { category: c.category, action: c.action, rule } };
        const blocked = checkEvent(current, reduce(current, eventsRef.current), check);
        if (blocked) return { ok: false, error: blocked };
        if (source === "recorded") {
          // Stored the way the server stores it: the rule prefixed with the id it gets in the rulebook.
          const err = await appendNow({ ...check, payload: { ...check.payload, rule: `${nextRuleId(eventsRef.current)}: ${rule}` } });
          return err ? { ok: false, error: err } : { ok: true, live: null };
        }
        const before = eventsRef.current.filter((e) => e.type === "corrected" && e.exception_id === c.exceptionId).length;
        const res = await postCorrection({ exception_id: c.exceptionId, category: c.category, action: c.action, rule, actor: actorId });
        if (!res.ok) return { ok: false, error: res.error };
        setLiveCorrections((m) => ({ ...m, [c.exceptionId]: res.data }));
        if (res.data.rerun) replaceException(res.data.rerun);
        // The correction is also an event in the review log. Record it unless the server already did.
        const withId: ReviewEventDraft = { ...check, payload: { ...check.payload, rule: `${res.data.rule_id}: ${rule}` } };
        try {
          const latest = await fetchEvents();
          commit(latest);
          const after = latest.filter((e) => e.type === "corrected" && e.exception_id === c.exceptionId).length;
          if (after <= before) await appendNow(withId);
        } catch {
          await appendNow(withId);
        }
        return { ok: true, live: res.data };
      }),
    [enqueue, appendNow, commit, replaceException, source, actorId],
  );

  const setActor = useCallback((id: string) => {
    if (!actorById(id)) return;
    setActorId(id);
    writeActor(id);
  }, []);

  const reset = useCallback(() => {
    if (source !== "recorded") return;
    clearEvents(runRef.current.run_id);
    eventsRef.current = [];
    setEvents([]);
    setPersisted(true);
  }, [source]);

  const scorecardAsked = useRef(false);
  const requestScorecard = useCallback(() => {
    if (scorecardAsked.current) return;
    scorecardAsked.current = true;
    setScorecard({ status: "loading" });
    loadScorecard(source)
      .then((data) => setScorecard(data ? { status: "ready", data } : { status: "missing" }))
      .catch(() => setScorecard({ status: "missing" }));
  }, [source]);

  const value = useMemo<Store>(
    () => ({ source, run, halted, drift, byId, events, review, actor, setActor, submit, correct, liveCorrections, reset, persisted, scorecard, requestScorecard }),
    [source, run, halted, drift, byId, events, review, actor, setActor, submit, correct, liveCorrections, reset, persisted, scorecard, requestScorecard],
  );
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}
