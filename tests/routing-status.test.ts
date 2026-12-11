import assert from "node:assert/strict";
import { test } from "node:test";
import { formatServedRouteStatus, responseHeader } from "../index.ts";

test("responseHeader reads normalized headers case-insensitively", () => {
  assert.equal(
    responseHeader(
      { "X-OmniRoute-Model": "meta/muse:free" },
      "x-omniroute-model",
    ),
    "meta/muse:free",
  );
  assert.equal(
    responseHeader(
      { "x-omniroute-model": ["", "leaf/model"] },
      "x-omniroute-model",
    ),
    "leaf/model",
  );
  assert.equal(responseHeader(undefined, "x-omniroute-model"), undefined);
});

test("formatServedRouteStatus shows the actual leaf after combo routing", () => {
  const status = formatServedRouteStatus(1741, "aux-cheap", {
    "x-omniroute-model": "meta/muse-ember-1.1:free",
    "x-omniroute-provider": "openrouter",
  });
  assert.equal(
    status,
    "OmniRoute: 1,741 · aux-cheap → meta/muse-ember-1.1:free (openrouter)",
  );
});

test("formatServedRouteStatus ignores direct responses and missing routing headers", () => {
  assert.equal(
    formatServedRouteStatus(10, "cmd/deepseek", {
      "x-omniroute-model": "cmd/deepseek",
    }),
    undefined,
  );
  assert.equal(formatServedRouteStatus(10, "aux-cheap", {}), undefined);
  assert.equal(
    formatServedRouteStatus(10, undefined, { "x-omniroute-model": "leaf" }),
    undefined,
  );
});
