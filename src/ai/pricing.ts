import { MODELS, PRICES_USD_PER_MTOK, type ModelId } from "../config.js";

export interface Usage {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens: number;
  cache_creation_input_tokens: number;
}

/** Prices by the model that served the call; a dated or unknown id falls back to the requested model. */
export function costUsd(model: string, u: Usage, requested: ModelId = MODELS.large): number {
  const known = (Object.keys(PRICES_USD_PER_MTOK) as ModelId[]).find((id) => model === id || model.startsWith(`${id}-`));
  const p = PRICES_USD_PER_MTOK[known ?? requested];
  return (u.input_tokens * p.input + u.output_tokens * p.output + u.cache_read_input_tokens * p.cacheRead + u.cache_creation_input_tokens * p.cacheWrite) / 1_000_000;
}
