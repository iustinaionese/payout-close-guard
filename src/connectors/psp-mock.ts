// A stand-in for the payment processor's payouts API. It pages results with a
// cursor and fails on purpose (429 and 503) so the client's retries are exercised.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Rng } from "../lib/rng.js";

export interface MockPspOptions {
  dataset: Record<string, unknown>[];
  token: string;
  /** Share of requests answered with 429 or 503. */
  faultRate?: number;
  seed?: number;
}

export interface MockPsp {
  url: string;
  stats: { requests: number; faults: number };
  close: () => Promise<void>;
}

export async function startMockPsp(opts: MockPspOptions): Promise<MockPsp> {
  const rng = new Rng(opts.seed ?? 7);
  const faultRate = opts.faultRate ?? 0.15;
  const stats = { requests: 0, faults: 0 };

  const server = createServer((req, res) => {
    stats.requests++;
    const url = new URL(req.url ?? "/", "http://localhost");
    const json = (code: number, body: unknown, headers: Record<string, string> = {}) => {
      res.writeHead(code, { "content-type": "application/json", ...headers });
      res.end(JSON.stringify(body));
    };
    if (url.pathname !== "/v1/payouts" || req.method !== "GET") return json(404, { error: "not_found" });
    if (req.headers.authorization !== `Bearer ${opts.token}`) return json(401, { error: "unauthorized" });
    if (rng.chance(faultRate)) {
      stats.faults++;
      return rng.chance(0.5) ? json(429, { error: "rate_limited" }, { "retry-after": "0" }) : json(503, { error: "unavailable" });
    }
    const from = url.searchParams.get("executed_from") ?? "0000-00-00";
    const to = url.searchParams.get("executed_to") ?? "9999-99-99";
    const limit = Math.min(Number(url.searchParams.get("limit") ?? 500), 1_000);
    const cursor = Number(url.searchParams.get("cursor") ?? 0);
    const inPeriod = opts.dataset.filter((r) => {
      const at = r.executed_at as string | null;
      return at === null ? r.status === "pending" : at >= from && at <= to;
    });
    const page = inPeriod.slice(cursor, cursor + limit);
    const next = cursor + limit < inPeriod.length ? String(cursor + limit) : null;
    json(200, { data: page, has_more: next !== null, next_cursor: next });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    stats,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
