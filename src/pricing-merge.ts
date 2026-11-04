import type { OmniRouteModel } from "./gateway-catalog.ts";

type PricingEntry = NonNullable<OmniRouteModel["pricing"]>;
export type PricingTable = Record<string, Record<string, PricingEntry>>;

function hasRates(entry: PricingEntry | undefined): boolean {
  return (
    !!entry &&
    [entry.input, entry.output, entry.cached, entry.cache_creation].some(
      (value) =>
        typeof value === "number" && Number.isFinite(value) && value >= 0,
    )
  );
}

export function needsPricingTable(rows: readonly OmniRouteModel[]): boolean {
  return rows.some((row) => !hasRates(row.pricing));
}

export function parsePricingTable(payload: unknown): PricingTable {
  if (!isRecord(payload)) return {};
  const table: PricingTable = {};
  for (const [provider, models] of Object.entries(payload)) {
    if (!isRecord(models)) continue;
    const parsed: Record<string, PricingEntry> = {};
    for (const [model, raw] of Object.entries(models)) {
      if (!isRecord(raw)) continue;
      const entry: PricingEntry = {};
      for (const field of [
        "input",
        "output",
        "cached",
        "cache_creation",
      ] as const) {
        const value = raw[field];
        if (typeof value === "number" && Number.isFinite(value) && value >= 0)
          entry[field] = value;
      }
      if (raw.long_context !== undefined) entry.long_context = raw.long_context;
      if (hasRates(entry)) parsed[model.toLowerCase()] = entry;
    }
    if (Object.keys(parsed).length) table[provider.toLowerCase()] = parsed;
  }
  return table;
}

export function resolvePricing(
  row: OmniRouteModel,
  table: PricingTable,
): OmniRouteModel["pricing"] {
  if (hasRates(row.pricing)) return row.pricing;
  const provider = row.owned_by?.trim().toLowerCase();
  if (!provider || !Object.hasOwn(table, provider)) return row.pricing;
  const models = table[provider];
  // Keep the full provider-local ID, including any nested model namespace.
  const model = (
    row.root?.trim() || row.id.slice(row.id.indexOf("/") + 1)
  ).toLowerCase();
  return Object.hasOwn(models, model) ? models[model] : row.pricing;
}

export function applyPricingTable(
  rows: readonly OmniRouteModel[],
  table: PricingTable,
): OmniRouteModel[] {
  return rows.map((row) => {
    const pricing = resolvePricing(row, table);
    return pricing === row.pricing ? row : { ...row, pricing };
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
