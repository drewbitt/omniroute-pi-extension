import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  calculateCost,
  clampThinkingLevel,
  getSupportedThinkingLevels,
  type Usage,
} from "@earendil-works/pi-ai";
import type { OmniRouteModel } from "../src/gateway-catalog.ts";
import { normalizeModels } from "../src/model-normalizer.ts";

function row(id: string, parent?: string): OmniRouteModel {
  return {
    id,
    name: id,
    object: "model",
    created: 0,
    owned_by: "omniroute",
    parent,
  } as OmniRouteModel;
}

describe("exact provider mirrors", () => {
  it("drops a row whose basename matches a surviving parent under another namespace", () => {
    const out = normalizeModels("omniroute", "http://x/v1", [
      row("cmd/claude-opus-4-6"),
      row("command-code/claude-opus-4-6", "cmd/claude-opus-4-6"),
    ]);
    assert.deepEqual(
      out.map((model) => model.id),
      ["cmd/claude-opus-4-6"],
    );
  });

  it("keeps the mirror when the parent row is absent", () => {
    const out = normalizeModels("omniroute", "http://x/v1", [
      row("combo/claude-opus-4-6", "cmd/claude-opus-4-6"),
    ]);
    assert.deepEqual(
      out.map((model) => model.id),
      ["combo/claude-opus-4-6"],
    );
  });

  it("keeps rows in the same namespace as their parent", () => {
    const out = normalizeModels("omniroute", "http://x/v1", [
      row("cmd/claude-family"),
      row("cmd/claude-opus-4-6", "cmd/claude-family"),
    ]);
    assert.equal(out.length, 2);
  });

  it("keeps rows whose parent has a different basename", () => {
    const out = normalizeModels("omniroute", "http://x/v1", [
      row("cmd/claude-opus-4-6"),
      row("alias/opus", "cmd/claude-opus-4-6"),
    ]);
    assert.equal(out.length, 2);
  });
});

describe("gateway effort tiers", () => {
  it("maps Pi max to ultra while preserving distinct max and none routes", () => {
    const out = normalizeModels("omniroute", "http://x/v1", [
      {
        ...row("vendor/model"),
        capabilities: { effort_tiers: ["none", "max", { effort: "ultra" }] },
      },
      row("vendor/model-ultra"),
      row("vendor/model-max"),
      row("vendor/model-none"),
      row("orphan-ultra"),
    ]);
    assert.deepEqual(
      out.map((model) => model.id),
      ["orphan-ultra", "vendor/model", "vendor/model-max", "vendor/model-none"],
    );
    assert.equal(
      out.find((model) => model.id === "vendor/model")?.thinkingLevelMap?.max,
      "ultra",
    );
  });

  it("does not invent adjustable levels for explicit empty or unknown tier lists", () => {
    for (const effort_tiers of [[], ["future-tier"]]) {
      const [model] = normalizeModels("omniroute", "http://x/v1", [
        {
          ...row("vendor/model"),
          capabilities: { reasoning: true, effort_tiers },
        },
      ]);
      assert(model);
      assert.equal(model.reasoning, true);
      assert(
        Object.values(model.thinkingLevelMap ?? {}).every(
          (value) => value === null,
        ),
      );
      assert.equal(Object.keys(model.thinkingLevelMap ?? {}).length, 7);
      assert.deepEqual(getSupportedThinkingLevels(model), []);
      assert.equal(clampThinkingLevel(model, "max"), "off");
    }
  });

  it("keeps adjustable controls when a suffix has no advertised base alias", () => {
    const capabilities = { reasoning: true, effort_tiers: ["low", "ultra"] };
    const out = normalizeModels("omniroute", "http://x/v1", [
      { ...row("vendor/model"), capabilities },
      { ...row("vendor/model-max"), capabilities },
      { ...row("orphan-none"), capabilities },
    ]);
    for (const id of ["vendor/model-max", "orphan-none"]) {
      assert.equal(
        out.find((model) => model.id === id)?.thinkingLevelMap?.max,
        "ultra",
      );
    }
  });
});

describe("long-context catalog pricing", () => {
  const pricing = { input: 1, output: 2, cached: 0.1, cache_creation: 1.25 };

  function costAt(input: number, cacheRead: number, inclusive: boolean) {
    const [model] = normalizeModels("omniroute", "http://x/v1", [
      {
        ...row("vendor/model"),
        pricing: {
          ...pricing,
          long_context: { threshold: 100, inclusive, input: 3, output: 4 },
        },
      },
    ]);
    assert(model);
    const usage: Usage = {
      input,
      cacheRead,
      output: 10,
      cacheWrite: 0,
      totalTokens: input + cacheRead + 10,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
    };
    calculateCost(model, usage);
    return usage.cost;
  }

  it("uses cache-inclusive input and matches strict and inclusive threshold boundaries", () => {
    assert(Math.abs(costAt(90, 10, false).input - 90 / 1_000_000) < 1e-12);
    assert(Math.abs(costAt(90, 10, true).input - 270 / 1_000_000) < 1e-12);
    assert(Math.abs(costAt(91, 10, false).input - 273 / 1_000_000) < 1e-12);
    assert(Math.abs(costAt(90, 10, true).cacheRead - 1 / 1_000_000) < 1e-12);
    assert(Math.abs(costAt(90, 10, true).output - 40 / 1_000_000) < 1e-12);
  });

  it("ignores malformed tiers without dropping models or their flat prices", () => {
    for (const long_context of [
      null,
      [],
      {},
      { threshold: -1, input: 3 },
      { threshold: 100, input: "3" },
      { threshold: 100, input: Number.NaN },
      { threshold: 100 },
    ]) {
      const [model] = normalizeModels("omniroute", "http://x/v1", [
        { ...row("vendor/model"), pricing: { ...pricing, long_context } },
      ]);
      assert.deepEqual(model?.cost, {
        input: 1,
        output: 2,
        cacheRead: 0.1,
        cacheWrite: 1.25,
      });
    }
  });
});

describe("OpenAI-compatibility overrides", () => {
  const rows = (extra: Partial<OmniRouteModel>) =>
    normalizeModels("omniroute", "http://x/v1", [
      { ...row("zai/glm-5.3-flash"), ...extra },
    ]);

  it("always opts into the session-affinity header OmniRoute reads", () => {
    // pi-ai only emits `x-session-id` for the `openrouter` shape, and
    // OmniRoute reads exactly that header. Without it the gateway falls back
    // to hashing the first input message, which a compaction rewrites.
    assert.deepEqual(rows({})[0]?.compat, {
      sendSessionAffinityHeaders: true,
      sessionAffinityFormat: "openrouter",
    });
  });

  it("leaves strict sampling off unless the caller opts in", () => {
    const out = normalizeModels(
      "omniroute",
      "http://x/v1",
      [
        {
          ...row("zai/glm-5.3-flash"),
          capabilities: { structured_output: true },
        },
      ],
      {},
    );
    assert.equal(out[0]?.compat?.supportsStrictMode, undefined);
  });

  it("enables strict sampling only for rows that advertise it", () => {
    const [advertised] = normalizeModels(
      "omniroute",
      "http://x/v1",
      [
        {
          ...row("zai/glm-5.3-flash"),
          capabilities: { structured_output: true },
        },
      ],
      { strictTools: true },
    );
    assert.equal(advertised?.compat?.supportsStrictMode, true);

    const [silent] = normalizeModels(
      "omniroute",
      "http://x/v1",
      [
        {
          ...row("zai/glm-5.3-flash"),
          capabilities: { reasoning: true },
        },
      ],
      { strictTools: true },
    );
    assert.equal(silent?.compat?.supportsStrictMode, undefined);
  });
});
