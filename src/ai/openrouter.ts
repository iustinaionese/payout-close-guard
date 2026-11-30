// The model call through OpenRouter's chat completions API, with plain fetch,
// pinned to Anthropic's own endpoint. Written from OpenRouter's docs, read 2026-11-29:
//   request and response  https://openrouter.ai/docs/api/api-reference/chat/create-a-chat-completion
//   Claude 5.5 specifics  https://openrouter.ai/docs/cookbook/evaluate-and-optimize/model-migrations/claude-5-5
//   provider routing      https://openrouter.ai/docs/guides/routing/provider-selection
//   prompt caching        https://openrouter.ai/docs/guides/best-practices/prompt-caching
//   errors                https://openrouter.ai/docs/api_reference/errors-and-debugging

import { z } from "zod";
import { OPENROUTER_MODEL_IDS, PRICES_USD_PER_MTOK, type ModelId } from "../config.js";
import { FatalGatewayError } from "./errors.js";
import type { CallRequest, CallResult } from "./gateway.js";
import { costUsd, type Usage } from "./pricing.js";

export const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

export interface OpenRouterOptions {
  apiKey: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  maxRetries?: number;
  timeoutMs?: number;
}

/** An error OpenRouter (or the provider behind it) returned, with what the docs say about retrying it. */
export class OpenRouterError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly errorType: string | null,
    readonly retryAfterMs: number | null,
    readonly retryable: boolean,
  ) {
    super(message);
  }
}

interface ErrorBody {
  code?: number;
  message?: string;
  metadata?: { error_type?: string; reasons?: string[]; provider_name?: string } & Record<string, unknown>;
}

interface ChatResponse {
  id?: string;
  model?: string;
  provider?: string;
  choices?: {
    finish_reason: string | null;
    native_finish_reason?: string | null;
    message?: { content?: string | { type: string; text?: string }[] | null; refusal?: string | null };
    error?: ErrorBody;
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number };
    completion_tokens_details?: { reasoning_tokens?: number };
    cost?: number;
  };
  error?: ErrorBody;
}

/** Strict JSON Schema for structured outputs: zod's output without the $schema line. */
export function jsonSchemaFor(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _dropped, ...rest } = z.toJSONSchema(schema) as Record<string, unknown>;
  return rest;
}

export function buildRequest(req: CallRequest, schema: z.ZodType) {
  const price = PRICES_USD_PER_MTOK[req.model];
  return {
    model: OPENROUTER_MODEL_IDS[req.model],
    messages: [
      // The rulebook prompt is identical on every call: one cache breakpoint on it (5-minute TTL).
      { role: "system", content: [{ type: "text", text: req.system, cache_control: { type: "ephemeral" } }] },
      { role: "user", content: req.user },
    ],
    // On Claude 5.5 the thinking and the answer share this limit.
    max_tokens: req.maxTokens,
    // Becomes Anthropic's output_config.effort on Claude 5.5. The thinking text is not sent back (it is still billed).
    reasoning: { effort: req.effort, exclude: true },
    response_format: { type: "json_schema", json_schema: { name: req.schemaName, strict: true, schema: jsonSchemaFor(schema) } },
    provider: {
      order: ["anthropic"], // Anthropic's own endpoint,
      allow_fallbacks: false, // and no other provider when it fails;
      require_parameters: true, // never an endpoint that would ignore the schema;
      data_collection: "deny",
      max_price: { prompt: price.input, completion: price.output }, // never a premium-priced tier.
    },
    stream: false,
  };
}

/** "anthropic/claude-haiku-5.5", or its dated slug, back to the id the rest of the code uses. */
export function normalizeModel(served: string | undefined, requested: ModelId): string {
  if (!served) return requested;
  const id = served.replace(/^anthropic\//, "").replace(/-\d{8}$/, "").replace(/\./g, "-");
  return id === requested ? requested : served;
}

/** OpenRouter's prompt_tokens include cache reads and writes; Usage counts them apart, as Anthropic does. */
export function mapUsage(u: ChatResponse["usage"]): Usage {
  const prompt = u?.prompt_tokens ?? 0;
  const cached = u?.prompt_tokens_details?.cached_tokens ?? 0;
  const written = u?.prompt_tokens_details?.cache_write_tokens ?? 0;
  return { input_tokens: Math.max(0, prompt - cached - written), output_tokens: u?.completion_tokens ?? 0, cache_read_input_tokens: cached, cache_creation_input_tokens: written };
}

function retryAfterMs(header: string | null): number | null {
  if (!header) return null;
  const seconds = Number(header);
  const ms = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(header) - Date.now();
  return Number.isFinite(ms) && ms >= 0 ? Math.min(ms, 60_000) : null;
}

const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504, 524, 529]);

function errorFor(status: number, body: ErrorBody | undefined, fallback: string, wait: number | null): OpenRouterError {
  const errorType = body?.metadata?.error_type ?? null;
  // A 402 is a wait only when OpenRouter says how long (the in-flight budget); otherwise the credit is gone.
  const retryable = RETRY_STATUS.has(status) || (status === 402 && wait !== null);
  return new OpenRouterError(`OpenRouter ${status}${errorType ? ` ${errorType}` : ""}: ${body?.message ?? fallback}`, status, errorType, wait, retryable);
}

function contentText(content: string | { type: string; text?: string }[] | null | undefined): string {
  if (typeof content === "string") return content;
  return (content ?? []).map((p) => (p.type === "text" ? (p.text ?? "") : "")).join("");
}

function parseAnswer<T>(text: string, schema: z.ZodType<T>): { parsed: T | null; parseError: string | null } {
  const raw = text.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/, "$1");
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { parsed: null, parseError: `the answer is not JSON (${raw.slice(0, 80)})` };
  }
  const r = schema.safeParse(json);
  return r.success ? { parsed: r.data, parseError: null } : { parsed: null, parseError: `the answer does not match the schema: ${r.error.issues[0]?.message ?? "invalid"}` };
}

type Result<T> = Omit<CallResult<T>, "replayed" | "latencyMs">;

async function attempt<T>(req: CallRequest, schema: z.ZodType<T>, body: string, o: Required<Pick<OpenRouterOptions, "apiKey" | "fetch" | "timeoutMs">>): Promise<Result<T>> {
  const res = await o.fetch(OPENROUTER_URL, {
    method: "POST",
    // No HTTP-Referer or title headers: they would list this app publicly in OpenRouter's rankings.
    headers: { Authorization: `Bearer ${o.apiKey}`, "Content-Type": "application/json" },
    body,
    signal: AbortSignal.timeout(o.timeoutMs),
  });
  const wait = retryAfterMs(res.headers.get("retry-after"));
  const raw = await res.text();
  let json: ChatResponse | null = null;
  try {
    json = JSON.parse(raw) as ChatResponse;
  } catch {
    json = null;
  }
  const none: Usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

  // Errors come as a non-2xx status, or as a 200 whose body holds only an error.
  if (!res.ok || json?.error) {
    const status = res.ok ? (json?.error?.code ?? 502) : res.status;
    const type = json?.error?.metadata?.error_type;
    // A refusal the provider sent as an error, or OpenRouter's moderation: an answer of "no", not a fault.
    if (status === 403 && (type === "refusal" || type === "content_policy_violation")) {
      const reasons = json?.error?.metadata?.reasons;
      return {
        parsed: null, parseError: null, text: "", stopReason: "refusal",
        refusal: { category: type === "refusal" ? "refusal" : `moderation${reasons?.length ? `: ${reasons.join(", ")}` : ""}`, explanation: json?.error?.message ?? null },
        usage: none, servedModel: req.model, costUsd: 0, route: "openrouter",
      };
    }
    throw errorFor(status, json?.error, raw.slice(0, 200) || res.statusText, wait);
  }
  if (!json) throw new OpenRouterError("OpenRouter returned a body that is not JSON", 502, null, null, true);
  const choice = json.choices?.[0];
  if (!choice) throw new OpenRouterError("OpenRouter returned no choices", 502, null, null, true);
  // The provider failed during generation; partial output is discarded.
  if (choice.finish_reason === "error" || choice.error) throw errorFor(choice.error?.code ?? 502, choice.error, "the provider failed during generation", wait);

  const usage = mapUsage(json.usage);
  const servedModel = normalizeModel(json.model, req.model);
  const common = {
    text: contentText(choice.message?.content),
    usage,
    servedModel,
    costUsd: typeof json.usage?.cost === "number" ? json.usage.cost : costUsd(servedModel, usage, req.model),
    route: `openrouter/${json.provider ?? "unknown"}`,
    ...(json.id ? { generationId: json.id } : {}),
  };
  if (choice.finish_reason === "content_filter" || choice.message?.refusal) {
    return { ...common, parsed: null, parseError: null, stopReason: "refusal", refusal: { category: choice.native_finish_reason ?? "content_filter", explanation: choice.message?.refusal ?? null } };
  }
  if (choice.finish_reason === "length") {
    return { ...common, parsed: null, parseError: `the answer was cut off at max_tokens (${req.maxTokens})`, stopReason: "max_tokens", refusal: null };
  }
  return { ...common, ...parseAnswer(common.text, schema), stopReason: choice.native_finish_reason ?? choice.finish_reason ?? "stop", refusal: null };
}

export async function callOpenRouter<T>(req: CallRequest, schema: z.ZodType<T>, opts: OpenRouterOptions): Promise<Omit<CallResult<T>, "replayed">> {
  const o = { apiKey: opts.apiKey, fetch: opts.fetch ?? fetch, timeoutMs: opts.timeoutMs ?? 180_000 };
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const maxRetries = opts.maxRetries ?? 4;
  const body = JSON.stringify(buildRequest(req, schema));
  const started = Date.now();
  for (let n = 0; ; n++) {
    try {
      return { ...(await attempt(req, schema, body, o)), latencyMs: Date.now() - started };
    } catch (err) {
      const e = err instanceof OpenRouterError ? err : new OpenRouterError(`network: ${err instanceof Error ? err.message : String(err)}`, 0, null, null, true);
      if (!e.retryable) {
        // 401 key, 402 credit, 403 budget or permission, 404 no endpoint, 400/413/422 request: retrying cannot help.
        throw new FatalGatewayError(`${e.message}. ${hint(e.status)}`.trim());
      }
      if (n >= maxRetries) throw e;
      await sleep(e.retryAfterMs ?? Math.min(30_000, 1000 * 2 ** n) + Math.floor(Math.random() * 250));
    }
  }
}

function hint(status: number): string {
  if (status === 401) return "Check OPENROUTER_API_KEY in .env.";
  if (status === 402) return "Add credit on OpenRouter or raise the key's limit.";
  if (status === 404) return "No endpoint meets the routing rules (Anthropic only, structured outputs, no data collection).";
  return "";
}
