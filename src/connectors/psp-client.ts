// Reads the month's payouts from the processor API: cursor paging, retries with
// backoff on 429/5xx, schema validation of every record, de-duplication by id,
// and a checkpoint so an interrupted pull resumes instead of starting over.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { z } from "zod";

export const PspApiRecordSchema = z.object({
  id: z.string(),
  reference: z.string(),
  payee_ref: z.string(),
  market: z.enum(["RO", "PL", "EE"]),
  type: z.enum(["regular", "instant"]),
  amount: z.object({ value: z.number().int(), currency: z.enum(["RON", "PLN", "EUR"]) }),
  status: z.enum(["settled", "returned", "pending"]),
  return_reason: z.string().nullable(),
  status_detail: z.string(),
  executed_at: z.string().nullable(),
  settled_at: z.string().nullable(),
  returned_at: z.string().nullable(),
  funding_batch: z.string().nullable(),
});
export type PspApiRecord = z.infer<typeof PspApiRecordSchema>;

const PageSchema = z.object({
  data: z.array(z.unknown()),
  has_more: z.boolean(),
  next_cursor: z.string().nullable(),
});

export interface PspFetchOptions {
  baseUrl: string;
  token: string;
  from: string;
  to: string;
  pageSize?: number;
  maxAttempts?: number;
  baseDelayMs?: number;
  checkpointPath?: string;
}

export interface PspFetchResult {
  records: PspApiRecord[];
  pages: number;
  retries: number;
  invalid: { index: number; error: string }[];
}

class RetryableError extends Error {
  constructor(
    message: string,
    readonly retryAfterMs: number | null,
  ) {
    super(message);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function fetchPspReport(opts: PspFetchOptions): Promise<PspFetchResult> {
  const pageSize = opts.pageSize ?? 1_000;
  const maxAttempts = opts.maxAttempts ?? 6;
  const baseDelay = opts.baseDelayMs ?? 50;
  const byId = new Map<string, PspApiRecord>();
  const invalid: PspFetchResult["invalid"] = [];
  let cursor = "0";
  let pages = 0;
  let retries = 0;

  if (opts.checkpointPath && existsSync(opts.checkpointPath)) {
    const cp = JSON.parse(readFileSync(opts.checkpointPath, "utf8")) as { cursor: string; records: PspApiRecord[] };
    cursor = cp.cursor;
    for (const r of cp.records) byId.set(r.id, r);
  }

  for (;;) {
    const url = new URL("/v1/payouts", opts.baseUrl);
    url.searchParams.set("executed_from", opts.from);
    url.searchParams.set("executed_to", opts.to);
    url.searchParams.set("limit", String(pageSize));
    url.searchParams.set("cursor", cursor);

    let page: z.infer<typeof PageSchema> | null = null;
    for (let attempt = 1; attempt <= maxAttempts && !page; attempt++) {
      try {
        const res = await fetch(url, { headers: { authorization: `Bearer ${opts.token}`, accept: "application/json" } });
        if (res.status === 429 || res.status >= 500) {
          const ra = res.headers.get("retry-after");
          throw new RetryableError(`HTTP ${res.status}`, ra !== null ? Number(ra) * 1_000 : null);
        }
        if (!res.ok) throw new Error(`processor API answered HTTP ${res.status}; not retrying`);
        page = PageSchema.parse(await res.json());
      } catch (err) {
        const retryable = err instanceof RetryableError || (err instanceof TypeError && /fetch/i.test(err.message));
        if (!retryable || attempt === maxAttempts) throw err;
        retries++;
        const backoff = err instanceof RetryableError && err.retryAfterMs !== null ? err.retryAfterMs : baseDelay * 2 ** (attempt - 1);
        await sleep(backoff + Math.floor(Math.random() * baseDelay));
      }
    }
    if (!page) throw new Error("processor API: no page after retries");
    pages++;
    page.data.forEach((raw, i) => {
      const parsed = PspApiRecordSchema.safeParse(raw);
      if (parsed.success) byId.set(parsed.data.id, parsed.data);
      else invalid.push({ index: Number(cursor) + i, error: parsed.error.issues[0]?.message ?? "invalid" });
    });
    if (!page.next_cursor) break;
    cursor = page.next_cursor;
    if (opts.checkpointPath) writeFileSync(opts.checkpointPath, JSON.stringify({ cursor, records: [...byId.values()] }));
  }
  return { records: [...byId.values()], pages, retries, invalid };
}
