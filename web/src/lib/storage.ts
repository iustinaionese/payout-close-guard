// Browser storage can be blocked (private windows, strict settings). Every access
// is wrapped, and the page works without it: decisions then last until a reload.

import type { ReviewEvent } from "./domain";

export const eventsKey = (runId: string) => `pcg-events-${runId}`;
const ACTOR_KEY = "pcg-actor";

export function readEvents(runId: string): ReviewEvent[] {
  try {
    const raw = window.localStorage.getItem(eventsKey(runId));
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as ReviewEvent[]) : [];
  } catch {
    return [];
  }
}

/** Returns false when the browser refused to store the events. */
export function writeEvents(runId: string, events: ReviewEvent[]): boolean {
  try {
    window.localStorage.setItem(eventsKey(runId), JSON.stringify(events));
    return true;
  } catch {
    return false;
  }
}

export function clearEvents(runId: string): void {
  try {
    window.localStorage.removeItem(eventsKey(runId));
  } catch {
    // Nothing stored, nothing to clear.
  }
}

export function readActor(): string | null {
  try {
    return window.localStorage.getItem(ACTOR_KEY);
  } catch {
    return null;
  }
}

export function writeActor(id: string): void {
  try {
    window.localStorage.setItem(ACTOR_KEY, id);
  } catch {
    // The choice then lasts for this visit only.
  }
}
