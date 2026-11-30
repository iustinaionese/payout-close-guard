// One door to the model. Every call is recorded (request hash -> response), so
// the eval, CI and the public demo replay real answers without an API key, and a
// replayed run is byte-for-byte the run that was reviewed.
//
// Live calls go through OpenRouter (pinned to Anthropic's own endpoint) or straight
// to the Anthropic API, whichever key is configured; the recordings do not depend on it.

import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import { MODELS, type ModelId } from "../config.js";
import { aiCredential, type AiCredential } from "../lib/env.js";
import { sha256, stableStringify } from "../lib/hash.js";
import { FatalGatewayError, MissingRecordingError } from "./errors.js";
import { callOpenRouter } from "./openrouter.js";
import { costUsd, type Usage } from "./pricing.js";

export { FatalGatewayError, MissingRecordingError } from "./errors.js";
export { costUsd, type Usage } from "./pricing.js";

export type AiMode = "live" | "replay" | "auto";
export type Effort = "low" | "medium" | "high";

export interface CallRequest {
  model: ModelId;
  effort: Effort;
  system: string;
  user: string;
  maxTokens: number;
  schemaName: "assessment" | "judge";
}

export interface CallResult<T> {
  parsed: T | null;
  parseError: string | null;
  text: string;
  stopReason: string;
  refusal: { category: string | null; explanation: string | null } | null;
  usage: Usage;
  latencyMs: number;
  servedModel: string;
  replayed: boolean;
  costUsd: number;
  /** "openrouter/Anthropic" or "anthropic": who served the answer. */
  route?: string;
  /** The provider's id for the call, for audit. */
  generationId?: string;
}

export interface Gateway {
  call<T>(req: CallRequest, schema: z.ZodType<T>): Promise<CallResult<T>>;
}

export class RecordingGateway implements Gateway {
  private credential: AiCredential | null | undefined;
  private anthropicClient: Anthropic | null = null;

  constructor(
    private readonly mode: AiMode,
    private readonly cacheDir: string,
  ) {
    mkdirSync(cacheDir, { recursive: true });
  }

  key(req: CallRequest): string {
    return sha256(stableStringify({ v: 1, ...req }));
  }

  async call<T>(req: CallRequest, schema: z.ZodType<T>): Promise<CallResult<T>> {
    const key = this.key(req);
    const path = join(this.cacheDir, `${key}.json`);
    if (this.mode !== "live" && existsSync(path)) {
      const saved = JSON.parse(readFileSync(path, "utf8")) as Omit<CallResult<T>, "replayed">;
      const reparsed = saved.parsed === null ? null : schema.safeParse(saved.parsed);
      return { ...saved, parsed: reparsed && reparsed.success ? reparsed.data : null, replayed: true };
    }
    if (this.mode === "replay") throw new MissingRecordingError(`no recorded ${req.schemaName} answer from ${req.model} for this exact prompt (${key.slice(0, 12)}); run with --mode live`);

    const result = await this.live(req, schema);
    const { replayed: _r, ...toSave } = result;
    writeFileSync(path, JSON.stringify({ request: { model: req.model, effort: req.effort, schemaName: req.schemaName, user_sha: sha256(req.user).slice(0, 16), system_sha: sha256(req.system).slice(0, 16) }, ...toSave }, null, 1));
    return result;
  }

  private live<T>(req: CallRequest, schema: z.ZodType<T>): Promise<CallResult<T>> {
    if (this.credential === undefined) this.credential = aiCredential();
    const c = this.credential;
    if (!c) throw new FatalGatewayError("No model key: put OPENROUTER_API_KEY (or ANTHROPIC_API_KEY) in .env, or run with --mode replay");
    return c.provider === "openrouter" ? this.viaOpenRouter(req, schema, c.apiKey) : this.viaAnthropic(req, schema, c.apiKey);
  }

  private async viaOpenRouter<T>(req: CallRequest, schema: z.ZodType<T>, apiKey: string): Promise<CallResult<T>> {
    return { ...(await callOpenRouter(req, schema, { apiKey })), replayed: false };
  }

  private async viaAnthropic<T>(req: CallRequest, schema: z.ZodType<T>, apiKey: string): Promise<CallResult<T>> {
    this.anthropicClient ??= new Anthropic({ apiKey, maxRetries: 4 });
    const client = this.anthropicClient;
    const started = Date.now();
    const system = [{ type: "text" as const, text: req.system, cache_control: { type: "ephemeral" as const } }];
    const messages = [{ role: "user" as const, content: req.user }];
    let response: {
      id?: string;
      content: { type: string; text?: string }[];
      stop_reason: string | null;
      stop_details?: { category?: string | null; explanation?: string | null } | null;
      usage: { input_tokens: number; output_tokens: number; cache_read_input_tokens?: number | null; cache_creation_input_tokens?: number | null };
      model: string;
      parsed_output?: T | null;
    };
    try {
      if (req.model === MODELS.small) {
        // Claude Haiku 5.5 has no server-side refusal fallback; a decline is handled below.
        response = (await client.messages.parse({
          model: req.model,
          max_tokens: req.maxTokens,
          system,
          messages,
          output_config: { effort: req.effort, format: zodOutputFormat(schema) },
        })) as unknown as typeof response;
      } else {
        // Opus 5.5 and Sonnet 5.5: opt into the server-side fallback, so a safety
        // decline is retried on the model Anthropic recommends for that category.
        response = (await client.beta.messages.parse({
          model: req.model,
          max_tokens: req.maxTokens,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          system,
          messages,
          output_config: { effort: req.effort, format: betaZodOutputFormat(schema) },
        })) as unknown as typeof response;
      }
    } catch (err) {
      if (err instanceof Anthropic.APIError) {
        // Retries are done by the SDK; what is left is either fatal or an outage.
        if (err.status !== undefined && [400, 401, 402, 403, 404, 413, 422].includes(err.status)) throw new FatalGatewayError(`Anthropic API ${err.status}: ${err.message}`);
        throw err;
      }
      // The answer arrived but did not match the schema.
      return {
        parsed: null,
        parseError: err instanceof Error ? err.message : String(err),
        text: "",
        stopReason: "parse_error",
        refusal: null,
        usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
        latencyMs: Date.now() - started,
        servedModel: req.model,
        replayed: false,
        costUsd: 0,
        route: "anthropic",
      };
    }
    const usage: Usage = {
      input_tokens: response.usage.input_tokens,
      output_tokens: response.usage.output_tokens,
      cache_read_input_tokens: response.usage.cache_read_input_tokens ?? 0,
      cache_creation_input_tokens: response.usage.cache_creation_input_tokens ?? 0,
    };
    const refused = response.stop_reason === "refusal";
    return {
      parsed: refused ? null : (response.parsed_output ?? null),
      parseError: null,
      text: response.content.filter((b) => b.type === "text").map((b) => b.text ?? "").join(""),
      stopReason: response.stop_reason ?? "unknown",
      refusal: refused ? { category: response.stop_details?.category ?? null, explanation: response.stop_details?.explanation ?? null } : null,
      usage,
      latencyMs: Date.now() - started,
      servedModel: response.model,
      replayed: false,
      costUsd: costUsd(response.model, usage, req.model),
      route: "anthropic",
      ...(response.id ? { generationId: response.id } : {}),
    };
  }
}
