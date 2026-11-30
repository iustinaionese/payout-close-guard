import { describe, expect, it, vi } from "vitest";
import { FatalGatewayError } from "../src/ai/errors.js";
import type { CallRequest } from "../src/ai/gateway.js";
import { buildRequest, callOpenRouter, mapUsage, normalizeModel, OpenRouterError, OPENROUTER_URL } from "../src/ai/openrouter.js";
import { ModelAnswerSchema } from "../src/ai/verify.js";

const req: CallRequest = { model: "claude-haiku-5-5", effort: "low", system: "RULES", user: "CASE", maxTokens: 8000, schemaName: "assessment" };

const answer = {
  category: "unexplained_amount",
  action: "investigate",
  candidate_id: null,
  explanation: "The status says only Executed.",
  cited_facts: ["difference"],
  cited_evidence: [],
  confidence: 0.9,
  needs_human_reason: null,
};

function ok(body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json", ...headers } });
}
function status(code: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), { status: code, headers: { "content-type": "application/json", ...headers } });
}
function completion(over: Record<string, unknown> = {}, choice: Record<string, unknown> = {}) {
  return {
    id: "gen-1",
    model: "anthropic/claude-haiku-5.5-20261007",
    provider: "Anthropic",
    choices: [{ finish_reason: "stop", native_finish_reason: "end_turn", message: { role: "assistant", content: JSON.stringify(answer), refusal: null }, ...choice }],
    usage: { prompt_tokens: 2100, completion_tokens: 300, prompt_tokens_details: { cached_tokens: 1700, cache_write_tokens: 0 }, cost: 0.00031 },
    ...over,
  };
}
const noSleep = () => Promise.resolve();

describe("OpenRouter request", () => {
  it("pins Anthropic's endpoint, asks for the schema strictly and caches the rulebook prompt", () => {
    const b = buildRequest(req, ModelAnswerSchema);
    expect(b.model).toBe("anthropic/claude-haiku-5.5");
    expect(b.messages[0]).toEqual({ role: "system", content: [{ type: "text", text: "RULES", cache_control: { type: "ephemeral" } }] });
    expect(b.reasoning).toEqual({ effort: "low", exclude: true });
    expect(b.max_tokens).toBe(8000);
    expect(b.response_format.json_schema).toMatchObject({ name: "assessment", strict: true });
    expect(b.response_format.json_schema.schema).not.toHaveProperty("$schema");
    expect(b.response_format.json_schema.schema).toMatchObject({ type: "object", additionalProperties: false });
    expect(b.provider).toMatchObject({ order: ["anthropic"], allow_fallbacks: false, require_parameters: true, max_price: { prompt: 0.1, completion: 0.5 } });
    expect(b).not.toHaveProperty("models");
  });
});

describe("OpenRouter response", () => {
  it("parses the answer, counts cached tokens apart and keeps OpenRouter's cost", async () => {
    const f = vi.fn(async () => ok(completion()));
    const r = await callOpenRouter(req, ModelAnswerSchema, { apiKey: "k", fetch: f as unknown as typeof fetch, sleep: noSleep });
    expect(f).toHaveBeenCalledWith(OPENROUTER_URL, expect.objectContaining({ method: "POST" }));
    const headers = (f.mock.calls[0] as unknown as [string, RequestInit])[1].headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer k");
    expect(headers).not.toHaveProperty("HTTP-Referer");
    expect(r.parsed).toEqual(answer);
    expect(r.usage).toEqual({ input_tokens: 400, output_tokens: 300, cache_read_input_tokens: 1700, cache_creation_input_tokens: 0 });
    expect(r.costUsd).toBe(0.00031);
    expect(r.servedModel).toBe("claude-haiku-5-5");
    expect(r.route).toBe("openrouter/Anthropic");
    expect(r.stopReason).toBe("end_turn");
  });

  it("treats content_filter with a refusal as the model saying no", async () => {
    const f = vi.fn(async () => ok(completion({}, { finish_reason: "content_filter", native_finish_reason: "refusal", message: { content: null, refusal: "I can't help with that." } })));
    const r = await callOpenRouter(req, ModelAnswerSchema, { apiKey: "k", fetch: f as unknown as typeof fetch, sleep: noSleep });
    expect(r.parsed).toBeNull();
    expect(r.refusal).toEqual({ category: "refusal", explanation: "I can't help with that." });
    expect(r.stopReason).toBe("refusal");
  });

  it("reports an answer cut off at max_tokens instead of parsing half a JSON", async () => {
    const f = vi.fn(async () => ok(completion({}, { finish_reason: "length", message: { content: '{"category": "unexpl' } })));
    const r = await callOpenRouter(req, ModelAnswerSchema, { apiKey: "k", fetch: f as unknown as typeof fetch, sleep: noSleep });
    expect(r.parsed).toBeNull();
    expect(r.parseError).toContain("cut off at max_tokens");
  });

  it("rejects an answer outside the schema", async () => {
    const f = vi.fn(async () => ok(completion({}, { message: { content: JSON.stringify({ ...answer, category: "made_up" }) } })));
    const r = await callOpenRouter(req, ModelAnswerSchema, { apiKey: "k", fetch: f as unknown as typeof fetch, sleep: noSleep });
    expect(r.parsed).toBeNull();
    expect(r.parseError).toContain("does not match the schema");
  });

  it("waits as long as Retry-After says on a 429, then succeeds", async () => {
    const f = vi.fn().mockResolvedValueOnce(status(429, { error: { code: 429, message: "Rate limited", metadata: { error_type: "rate_limit_exceeded" } } }, { "retry-after": "2" })).mockResolvedValueOnce(ok(completion()));
    const sleep = vi.fn(noSleep);
    const r = await callOpenRouter(req, ModelAnswerSchema, { apiKey: "k", fetch: f as unknown as typeof fetch, sleep });
    expect(sleep).toHaveBeenCalledWith(2000);
    expect(r.parsed).toEqual(answer);
  });

  it("retries a 200 whose body holds only an error", async () => {
    const f = vi.fn().mockResolvedValueOnce(ok({ error: { code: 502, message: "Provider returned error", metadata: { error_type: "provider_unavailable" } } })).mockResolvedValueOnce(ok(completion()));
    const r = await callOpenRouter(req, ModelAnswerSchema, { apiKey: "k", fetch: f as unknown as typeof fetch, sleep: noSleep });
    expect(f).toHaveBeenCalledTimes(2);
    expect(r.parsed).toEqual(answer);
  });

  it("gives up after the retries on a provider failing mid-generation, without calling it fatal", async () => {
    const f = vi.fn(async () => ok(completion({}, { finish_reason: "error", error: { code: 502, message: "Provider disconnected mid-stream", metadata: { error_type: "provider_unavailable" } } })));
    await expect(callOpenRouter(req, ModelAnswerSchema, { apiKey: "k", fetch: f as unknown as typeof fetch, sleep: noSleep, maxRetries: 2 })).rejects.toBeInstanceOf(OpenRouterError);
    expect(f).toHaveBeenCalledTimes(3);
  });

  it("stops at once on a rejected key or no credit", async () => {
    for (const [code, type] of [
      [401, "authentication"],
      [402, "payment_required"],
      [404, "not_found"],
    ] as const) {
      const f = vi.fn(async () => status(code, { error: { code, message: "no", metadata: { error_type: type } } }));
      await expect(callOpenRouter(req, ModelAnswerSchema, { apiKey: "k", fetch: f as unknown as typeof fetch, sleep: noSleep })).rejects.toBeInstanceOf(FatalGatewayError);
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it("reads a refusal sent as a 403 error as an answer of no", async () => {
    const f = vi.fn(async () => status(403, { error: { code: 403, message: "The model refused to respond", metadata: { error_type: "refusal", provider_name: "Anthropic" } } }));
    const r = await callOpenRouter(req, ModelAnswerSchema, { apiKey: "k", fetch: f as unknown as typeof fetch, sleep: noSleep });
    expect(r.parsed).toBeNull();
    expect(r.refusal?.category).toBe("refusal");
  });
});

describe("helpers", () => {
  it("maps model ids and usage", () => {
    expect(normalizeModel("anthropic/claude-opus-5.5", "claude-opus-5-5")).toBe("claude-opus-5-5");
    expect(normalizeModel("anthropic/claude-sonnet-5", "claude-opus-5-5")).toBe("anthropic/claude-sonnet-5");
    expect(mapUsage({ prompt_tokens: 100, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 0, cache_write_tokens: 90 } })).toEqual({ input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 0, cache_creation_input_tokens: 90 });
  });
});
