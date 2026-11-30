// Environment for the CLIs and the local API.
//
// Values in this project's .env win over variables inherited from the shell, so a
// stale key set elsewhere on the machine cannot shadow the one put here. (It
// happened: an old OPENROUTER_API_KEY in the Windows environment was rejected
// while the key in .env was valid, and Node's own loader keeps the inherited one.)

import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const inherited: Record<string, string | undefined> = { ...process.env };
let fromFile: Record<string, string> = {};

export function loadEnv(path = ".env"): void {
  if (!existsSync(path)) return;
  fromFile = parseEnv(readFileSync(path, "utf8")) as Record<string, string>;
  for (const [name, value] of Object.entries(fromFile)) process.env[name] = value;
}

export type AiProvider = "openrouter" | "anthropic";

export interface AiCredential {
  provider: AiProvider;
  apiKey: string;
  /** Where the key came from, for messages. Never the key itself. */
  variable: string;
  origin: ".env" | "environment";
}

const KEY_VARIABLES = ["OPENROUTER_API_KEY", "ANTHROPIC_API_KEY"] as const;

/** The key to call the model with. A key in .env beats an inherited one; the key's own format picks the provider. */
export function aiCredential(): AiCredential | null {
  for (const origin of [".env", "environment"] as const) {
    for (const variable of KEY_VARIABLES) {
      const value = (origin === ".env" ? fromFile[variable] : inherited[variable])?.trim();
      if (value) return { provider: value.startsWith("sk-or-") ? "openrouter" : "anthropic", apiKey: value, variable, origin };
    }
  }
  return null;
}

/** One line for logs: which provider and where its key came from. */
export function describeCredential(c: AiCredential | null): string {
  if (!c) return "no model key found (OPENROUTER_API_KEY or ANTHROPIC_API_KEY); only recorded answers can be used";
  const via = c.provider === "openrouter" ? "OpenRouter" : "the Anthropic API";
  const misnamed = c.provider === "openrouter" && c.variable !== "OPENROUTER_API_KEY" ? ` (an OpenRouter key in ${c.variable}: it works, but rename the line to OPENROUTER_API_KEY)` : "";
  return `models via ${via}, key from ${c.variable} in ${c.origin === ".env" ? ".env" : "the shell environment"}${misnamed}`;
}
