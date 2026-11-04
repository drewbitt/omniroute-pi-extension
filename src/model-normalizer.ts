import type { Model } from "@earendil-works/pi-ai";
import type { OmniRouteModel } from "./gateway-catalog.ts";

const DEFAULT_CONTEXT_WINDOW = 128_000;
const DEFAULT_MAX_TOKENS = 16_384;
// The gateway sometimes advertises an impossible output budget (a stale sync
// can set max_output_tokens above the context window, upstream #6524). Pi
// forwards this value as the model's output cap, which 400s upstream. 384K is
// the largest output any routed provider accepts; larger values are clamped.

const MAX_OUTPUT_TOKENS_CEILING = 393_216;
const NON_CHAT_TYPES = new Set([
  "embedding",
  "image",
  "video",
  "audio",
  "rerank",
  "moderation",
  "music",
]);
const EFFORTS = new Set([
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
  "ultra",
]);

type Effort =
  | "none"
  | "minimal"
  | "low"
  | "medium"
  | "high"
  | "xhigh"
  | "max"
  | "ultra";

/**
 * Build-time gateway options. Everything defaults off, so callers that omit
 * them (and every test) keep the conservative behavior.
 */
export type NormalizeOptions = {
  /**
   * Opt in to OpenAI strict-schema sampling for rows that advertise
   * `capabilities.structured_output`. Unset keeps pi's default (no `strict`
   * field), because pi requires an endpoint to opt in and one gateway model
   * id can route to many upstreams.
   */
  strictTools?: boolean;
};

export function normalizeModels(
  providerId: string,
  baseUrl: string,
  rows: readonly OmniRouteModel[],
  options: NormalizeOptions = {},
): readonly Model<"openai-completions">[] {
  const models: OmniRouteModel[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!isConversational(row) || seen.has(row.id)) continue;
    seen.add(row.id);
    models.push(row);
  }
  return models
    .map((model) => toModel(providerId, baseUrl, model, options))
    .sort((left, right) => left.id.localeCompare(right.id));
}

function buildDisplayName(model: OmniRouteModel): string {
  const id = model.id;
  const idPrefix = id.split("/")[0] ?? "";
  const idRest = id.startsWith(`${idPrefix}/`)
    ? id.slice(idPrefix.length + 1)
    : id;
  const vendor = model.owned_by?.trim() || idPrefix;

  let base = model.name?.trim() ?? "";
  if (!base || base === id || base === idRest) base = "";

  if (base) {
    // Drop a redundant "<prefix>/" that repeats the catalog prefix or the
    // owned_by vendor, e.g. "crof/DeepSeek V4 Pro" -> "DeepSeek V4 Pro".
    for (const prefix of [idPrefix, vendor]) {
      if (prefix && base.startsWith(`${prefix}/`)) {
        base = base.slice(prefix.length + 1);
        break;
      }
    }
    // Drop a "Vendor: " prefix, e.g. "DeepSeek: DeepSeek V4 Pro 0813".
    base = base.replace(/^[A-Za-z0-9_.@-]+:\s*/, "");
    // Drop leading lowercase namespace path segments, e.g.
    // "anthropic/claude-4-sonnet" -> "claude-4-sonnet".
    for (let i = 0; i < 2; i++) {
      const match = base.match(/^([a-z0-9_.@-]+)\/(.+)$/);
      if (!match) break;
      base = match[2];
    }
  }

  if (!base.trim()) base = idRest;
  return vendor ? `${vendor} · ${base}` : base;
}

function toModel(
  providerId: string,
  baseUrl: string,
  model: OmniRouteModel,
  options: NormalizeOptions,
): Model<"openai-completions"> {
  const efforts = parseEfforts(model.capabilities?.effort_tiers);
  const reasoning =
    model.capabilities?.reasoning === true ||
    model.capabilities?.thinking === true ||
    efforts.some((effort) => effort !== "none");
  const map = reasoning ? thinkingLevelMap(efforts) : undefined;
  const contextWindow =
    positive(model.context_length) ??
    positive(model.max_input_tokens) ??
    DEFAULT_CONTEXT_WINDOW;
  const maxTokens =
    positive(model.max_output_tokens) ??
    positive(model.max_tokens) ??
    DEFAULT_MAX_TOKENS;
  const vision =
    modalitiesInclude(model.input_modalities, "image") ||
    model.capabilities?.vision === true ||
    model.capabilities?.attachment === true;
  const displayName = buildDisplayName(model);

  return {
    id: model.id,
    name: displayName,
    api: "openai-completions",
    provider: providerId,
    baseUrl,
    reasoning,
    ...(map ? { thinkingLevelMap: map } : {}),
    input: vision ? ["text", "image"] : ["text"],
    cost: modelCost(model.pricing),
    contextWindow,
    maxTokens: Math.min(maxTokens, contextWindow, MAX_OUTPUT_TOKENS_CEILING),
    compat: compatFor(model, options),
  };
}

function compatFor(
  model: OmniRouteModel,
  options: NormalizeOptions,
): Model<"openai-completions">["compat"] {
  const structuredOutput = model.capabilities?.structured_output === true;
  return {
    sendSessionAffinityHeaders: true,
    sessionAffinityFormat: "openrouter",
    ...(options.strictTools && structuredOutput
      ? { supportsStrictMode: true }
      : {}),
  };
}

function parseEfforts(value: unknown): Effort[] {
  if (!Array.isArray(value)) return [];
  const efforts: Effort[] = [];
  for (const item of value) {
    let raw: string | undefined;
    if (typeof item === "string") raw = item;
    else if (isRecord(item) && typeof item.effort === "string")
      raw = item.effort;
    const effort = raw?.trim().toLowerCase();
    if (effort && EFFORTS.has(effort) && !efforts.includes(effort as Effort))
      efforts.push(effort as Effort);
  }
  return efforts;
}

function thinkingLevelMap(efforts: readonly Effort[]) {
  const available = new Set(efforts);
  return {
    off: available.has("none") ? "none" : null,
    minimal: available.has("minimal") ? "minimal" : null,
    low: available.has("low") ? "low" : null,
    medium: available.has("medium") ? "medium" : null,
    high: available.has("high") ? "high" : null,
    xhigh: available.has("xhigh") ? "xhigh" : null,
    max: available.has("ultra") ? "ultra" : available.has("max") ? "max" : null,
  } as const;
}

function modelCost(
  pricing: OmniRouteModel["pricing"],
): Model<"openai-completions">["cost"] {
  const cost = {
    input: price(pricing?.input),
    output: price(pricing?.output),
    cacheRead: price(pricing?.cached),
    cacheWrite: price(pricing?.cache_creation),
  };
  const tier = pricing?.long_context;
  if (
    !isRecord(tier) ||
    typeof tier.threshold !== "number" ||
    !Number.isSafeInteger(tier.threshold) ||
    tier.threshold <= 0
  )
    return cost;
  const rates = { ...cost };
  const fields = {
    input: "input",
    output: "output",
    cached: "cacheRead",
    cache_creation: "cacheWrite",
  } as const;
  let hasRates = false;
  for (const [source, target] of Object.entries(fields)) {
    const value = tier[source];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0)
      return cost;
    rates[target] = value;
    hasRates = true;
  }
  if (!hasRates) return cost;
  return {
    ...cost,
    tiers: [
      {
        // Pi uses >; integer token counts let >= N be represented as > N - 1.
        inputTokensAbove: tier.threshold - (tier.inclusive === true ? 1 : 0),
        ...rates,
      },
    ],
  };
}

function isConversational(model: OmniRouteModel): boolean {
  const type = model.type?.trim().toLowerCase();
  if (type && NON_CHAT_TYPES.has(type)) return false;
  return (
    !model.output_modalities?.length ||
    modalitiesInclude(model.output_modalities, "text")
  );
}

/** Case-insensitive modality check: gateways have shipped "IMAGE"/"Text". */
function modalitiesInclude(
  values: readonly string[] | undefined,
  target: string,
): boolean {
  return (values ?? []).some((value) => value?.trim().toLowerCase() === target);
}

function price(value: number | undefined): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : 0;
}

function positive(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
