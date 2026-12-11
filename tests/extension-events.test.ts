import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import omniRouteExtension, { PROVIDER_ID } from "../index.ts";

type ProviderResponseEvent = {
  status?: number;
  headers?: Record<string, unknown>;
};

type ProviderResponseContext = {
  model?: { provider?: string; id?: string };
  modelRegistry: {
    getProvider(id: string): { getModels(): unknown[] } | undefined;
  };
  ui: {
    setStatus(id: string, text?: string): void;
  };
};

type Handler = (
  event: ProviderResponseEvent,
  ctx: ProviderResponseContext,
) => void | Promise<void>;

function host() {
  const handlers = new Map<string, Handler>();
  const pi = {
    registerProvider: () => {},
    on: (event: string, handler: Handler) => handlers.set(event, handler),
    registerCommand: () => {},
  };
  omniRouteExtension(pi as unknown as ExtensionAPI);
  return handlers;
}

function responseContext(
  model: { provider: string; id: string } | undefined,
  headers: Record<string, unknown>,
  status = 200,
) {
  const calls: Array<[string, string?]> = [];
  const ctx: ProviderResponseContext = {
    model,
    modelRegistry: {
      getProvider: (id: string) =>
        id === PROVIDER_ID ? { getModels: () => new Array(1741) } : undefined,
    },
    ui: {
      setStatus: (id: string, text?: string) => calls.push([id, text]),
    },
  };
  return { event: { status, headers }, ctx, calls };
}

test("after_provider_response handler is registered", () => {
  assert.equal(host().has("after_provider_response"), true);
});

test("updates the OmniRoute footer when combo routing reaches a different leaf", async () => {
  const handler = host().get("after_provider_response")!;
  const { event, ctx, calls } = responseContext(
    { provider: PROVIDER_ID, id: "aux-cheap" },
    {
      "x-omniroute-model": "meta/muse-ember-1.1:free",
      "x-omniroute-provider": "openrouter",
    },
  );

  await handler(event, ctx);

  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], PROVIDER_ID);
  assert.match(
    calls[0][1] ?? "",
    /aux-cheap → meta\/muse-ember-1\.1:free \(openrouter\)/,
  );
});

test("ignores other providers, failed attempts, direct responses, and missing headers", async () => {
  const handler = host().get("after_provider_response")!;

  const otherProvider = responseContext(
    { provider: "anthropic", id: "claude" },
    { "x-omniroute-model": "leaf" },
  );
  await handler(otherProvider.event, otherProvider.ctx);
  assert.equal(otherProvider.calls.length, 0);

  const failedAttempt = responseContext(
    { provider: PROVIDER_ID, id: "aux-cheap" },
    { "x-omniroute-model": "leaf" },
    503,
  );
  await handler(failedAttempt.event, failedAttempt.ctx);
  assert.equal(failedAttempt.calls.length, 0);

  const directResponse = responseContext(
    { provider: PROVIDER_ID, id: "cmd/deepseek" },
    { "x-omniroute-model": "cmd/deepseek" },
  );
  await handler(directResponse.event, directResponse.ctx);
  assert.equal(directResponse.calls.length, 0);

  const missingHeaders = responseContext(
    { provider: PROVIDER_ID, id: "aux-cheap" },
    {},
  );
  await handler(missingHeaders.event, missingHeaders.ctx);
  assert.equal(missingHeaders.calls.length, 0);
});
