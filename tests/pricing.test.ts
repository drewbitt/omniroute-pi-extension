import assert from "node:assert/strict";
import http from "node:http";
import { afterEach, describe, it } from "node:test";
import type { ApiKeyCredential, Provider } from "@earendil-works/pi-ai";
import { createOmniRouteProvider } from "../index.ts";
import { BASE_URL_ENV, fetchPricingTable } from "../src/gateway-catalog.ts";
import {
  applyPricingTable,
  parsePricingTable,
  resolvePricing,
} from "../src/pricing-merge.ts";

const servers: http.Server[] = [];
afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve) => {
          server.close(() => resolve());
          server.closeAllConnections();
        }),
    ),
  );
});

async function fixture(response: {
  payload?: unknown;
  pricing?: unknown;
  pricingStatus?: number;
}) {
  let requests = 0;
  let pricingRequests = 0;
  const server = http.createServer((request, reply) => {
    requests += 1;
    const url = new URL(request.url ?? "/", "http://local");
    const isPricing = url.pathname.endsWith("/api/pricing");
    if (isPricing) {
      pricingRequests += 1;
      reply.writeHead(response.pricingStatus ?? 200, {
        "content-type": "application/json",
      });
      reply.end(
        response.pricing === undefined
          ? "{}"
          : typeof response.pricing === "string"
            ? response.pricing
            : JSON.stringify(response.pricing),
      );
      return;
    }
    reply.writeHead(200, { "content-type": "application/json" });
    reply.end(
      typeof response.payload === "string"
        ? response.payload
        : JSON.stringify(response.payload ?? { data: [] }),
    );
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address === "object");
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    get requests() {
      return requests;
    },
    get pricingRequests() {
      return pricingRequests;
    },
  };
}

function row(id: string, extra: Record<string, unknown> = {}) {
  return {
    id,
    name: id,
    input_modalities: ["text"],
    output_modalities: ["text"],
    context_length: 32_000,
    max_output_tokens: 4_000,
    ...extra,
  };
}

function credential(baseUrl: string, key = "secret"): ApiKeyCredential {
  return { type: "api_key", key, env: { [BASE_URL_ENV]: baseUrl } };
}

function refreshHarness(options: { credential?: ApiKeyCredential }) {
  const context = {
    credential: options.credential,
    stored: undefined,
    allowNetwork: true,
    signal: new AbortController().signal,
    async publish(publication: { persist?: unknown; update?: () => void }) {
      publication.update?.();
      return true;
    },
  } as unknown as Parameters<NonNullable<Provider["refreshModels"]>>[0];
  return { context };
}

describe("pricing merge", () => {
  it("matches the catalog owner and full model ID without provider or basename guesses", () => {
    const table = parsePricingTable({
      openrouter: {
        "vendor/model": { input: 1, output: 2 },
        model: { input: 90 },
      },
      "opencode-go": { model: { input: 99, output: 99 } },
      deepseek: { model: { input: 7 } },
    });
    assert.deepEqual(
      resolvePricing({ id: "or/vendor/model", owned_by: "openrouter" }, table),
      { input: 1, output: 2 },
    );
    assert.deepEqual(
      resolvePricing(
        { id: "public-name", owned_by: "openrouter", root: "vendor/model" },
        table,
      ),
      { input: 1, output: 2 },
    );
    for (const row of [
      { id: "unknown/vendor/model", owned_by: "unknown" },
      { id: "opencode-zen/model", owned_by: "opencode-zen" },
      { id: "ds/model", owned_by: "ds" },
      { id: "openrouter/vendor/model" },
    ])
      assert.equal(resolvePricing(row, table), undefined);
    assert.deepEqual(
      resolvePricing(
        { id: "opencode-go/model", owned_by: "opencode-go" },
        table,
      ),
      { input: 99, output: 99 },
    );
  });

  it("preserves explicit prices for every provider, including zero", () => {
    for (const owned_by of [
      "opencode-go",
      "muse-code",
      "command-code",
      "openrouter",
    ]) {
      for (const input of [0, 3]) {
        const pricing = { input, output: 7 };
        const row = { id: `${owned_by}/model`, owned_by, pricing };
        assert.equal(applyPricingTable([row], {})[0], row);
        assert.equal(
          resolvePricing(row, { [owned_by]: { model: { input: 99 } } }),
          pricing,
        );
      }
    }
  });

  it("parses a nested /api/pricing payload", () => {
    const table = parsePricingTable({
      cc: {
        "claude-sonnet-4-6": {
          input: 3,
          output: 15,
          cached: 0.3,
          cache_creation: 3.75,
        },
      },
      deepseek: {
        "deepseek-v4-flash": { input: 0.14, output: 0.28 },
      },
      broken: "not-a-table",
    });
    assert.deepEqual(table, {
      cc: {
        "claude-sonnet-4-6": {
          input: 3,
          output: 15,
          cached: 0.3,
          cache_creation: 3.75,
        },
      },
      deepseek: {
        "deepseek-v4-flash": { input: 0.14, output: 0.28 },
      },
    });
  });

  it("drops invalid entries and non-numeric fields", () => {
    const table = parsePricingTable({
      openai: {
        "gpt-4o": { input: 2.5, output: "ten" },
        empty: {},
        negative: { input: -1, output: 1 },
      },
    });
    assert.deepEqual(table, {
      openai: {
        "gpt-4o": { input: 2.5 },
        negative: { output: 1 },
      },
    });
  });

  it("soft-fails pricing timeouts without discarding a successfully fetched catalog", async (t) => {
    const server = await fixture({ payload: { data: [row("vendor/model")] } });
    const originalFetch = globalThis.fetch;
    t.mock.method(
      globalThis,
      "fetch",
      async (...args: Parameters<typeof fetch>) => {
        if (String(args[0]).endsWith("/api/pricing")) {
          throw new DOMException("fixture timeout", "TimeoutError");
        }
        return originalFetch(...args);
      },
    );
    const provider = createOmniRouteProvider();
    await provider.refreshModels!(
      refreshHarness({ credential: credential(server.baseUrl) }).context,
    );
    assert.deepEqual(
      provider.getModels().map((model) => model.id),
      ["vendor/model"],
    );
  });

  it("soft-fails a pricing response-body timeout but preserves caller cancellation", async (t) => {
    const controller = new AbortController();
    t.mock.method(globalThis, "fetch", async () => {
      const response = new Response("{}");
      t.mock.method(response, "json", async () => {
        throw new DOMException("fixture timeout", "TimeoutError");
      });
      return response;
    });
    assert.equal(
      await fetchPricingTable(
        { baseUrl: "http://fixture/v1" },
        "fixture-key",
        controller.signal,
      ),
      null,
    );
    controller.abort();
    await assert.rejects(
      fetchPricingTable(
        { baseUrl: "http://fixture/v1" },
        "fixture-key",
        controller.signal,
      ),
      { name: "AbortError" },
    );
  });

  it("uses complete public catalog prices without contacting management endpoints", async () => {
    const server = await fixture({
      payload: {
        data: [
          row("vendor/model", {
            pricing: {
              input: 1,
              output: 2,
              long_context: { threshold: 100, input: 3 },
            },
          }),
          row("opencode-go/model", {
            owned_by: "opencode-go",
            pricing: { input: 99, output: 99 },
          }),
        ],
      },
    });
    const provider = createOmniRouteProvider();
    await provider.refreshModels!(
      refreshHarness({ credential: credential(server.baseUrl) }).context,
    );
    assert.equal(server.pricingRequests, 0);
    assert.equal(
      provider.getModels().find((model) => model.id === "vendor/model")?.cost
        .tiers?.[0]?.input,
      3,
    );
    assert.deepEqual(
      provider.getModels().find((model) => model.id === "opencode-go/model")
        ?.cost,
      { input: 99, output: 99, cacheRead: 0, cacheWrite: 0 },
    );
  });

  it("fetchPricingTable soft-fails on HTTP error", async () => {
    const server = await fixture({ pricingStatus: 401 });
    const result = await fetchPricingTable(
      { baseUrl: server.baseUrl },
      "secret",
      new AbortController().signal,
    );
    assert.equal(result, null);
  });

  it("fetchPricingTable soft-fails on invalid JSON", async () => {
    const server = await fixture({ pricing: "not json {" });
    const result = await fetchPricingTable(
      { baseUrl: server.baseUrl },
      "secret",
      new AbortController().signal,
    );
    assert.equal(result, null);
  });

  it("merges pricing into a full refresh via the provider", async () => {
    const server = await fixture({
      payload: {
        data: [
          row("cmd/claude-sonnet-4-6", { owned_by: "command-code" }),
          row("openrouter/deepseek/deepseek-v4-flash", {
            owned_by: "openrouter",
            pricing: { input: 0.06426, output: 0.12852, cached: 0.012852 },
          }),
          row("bare/model", { owned_by: "bare" }),
        ],
      },
      pricing: {
        "command-code": {
          "claude-sonnet-4-6": { input: 3, output: 15, cached: 0.3 },
        },
        openrouter: { "deepseek-v4-flash": { input: 0.5, output: 1 } },
        bare: {
          model: {
            input: 1,
            output: 2,
            long_context: { threshold: 100, inclusive: true, output: 4 },
          },
        },
      },
    });
    const provider = createOmniRouteProvider();
    await provider.refreshModels!(
      refreshHarness({ credential: credential(server.baseUrl) }).context,
    );

    const models = provider.getModels();
    const cc = models.find((m) => m.id === "cmd/claude-sonnet-4-6");
    assert.deepEqual(cc?.cost, {
      input: 3,
      output: 15,
      cacheRead: 0.3,
      cacheWrite: 0,
    });
    // explicit catalog pricing wins over /api/pricing
    const or = models.find(
      (m) => m.id === "openrouter/deepseek/deepseek-v4-flash",
    );
    assert.deepEqual(or?.cost, {
      input: 0.06426,
      output: 0.12852,
      cacheRead: 0.012852,
      cacheWrite: 0,
    });
    // Legacy management enrichment retains tier metadata through parse/merge.
    const bare = models.find((m) => m.id === "bare/model");
    assert.deepEqual(bare?.cost, {
      input: 1,
      output: 2,
      cacheRead: 0,
      cacheWrite: 0,
      tiers: [
        {
          inputTokensAbove: 99,
          input: 1,
          output: 4,
          cacheRead: 0,
          cacheWrite: 0,
        },
      ],
    });
  });

  it("refresh succeeds when /api/pricing is unavailable", async () => {
    const server = await fixture({
      payload: {
        data: [row("cmd/claude-sonnet-4-6", { owned_by: "command-code" })],
      },
      pricingStatus: 401,
    });
    const provider = createOmniRouteProvider();
    await provider.refreshModels!(
      refreshHarness({ credential: credential(server.baseUrl) }).context,
    );
    const models = provider.getModels();
    assert.equal(models.length, 1);
    assert.deepEqual(models[0]?.cost, {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    });
  });

  it("applyPricingTable leaves rows without matching namespace untouched", () => {
    const rows = [{ id: "a/model", owned_by: "nope", pricing: undefined }];
    const out = applyPricingTable(rows, {
      nope: { "other-model": { input: 1 } },
    });
    assert.equal(out[0], rows[0]); // same reference → no mutation
  });
});
