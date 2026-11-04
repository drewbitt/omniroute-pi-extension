import assert from "node:assert/strict";
import http from "node:http";
import { after, before, it } from "node:test";
import {
  normalizeContext,
  type Tool,
  validateToolCall,
} from "@earendil-works/pi-ai";
import { createOmniRouteProvider } from "../index.ts";
import { normalizeModels } from "../src/model-normalizer.ts";

let server: http.Server;
let baseUrl: string;
const requests: Array<Record<string, unknown>> = [];
const headers: http.IncomingHttpHeaders[] = [];
const largeValue = "line\\path 😀\n".repeat(4000);
const tools: Tool[] = [
  {
    name: "lookup",
    description: "Look up a value",
    constrainedSampling: { type: "json_schema", strict: "prefer" },
    parameters: {
      type: "object",
      properties: { value: { type: "number" } },
      required: ["value"],
      additionalProperties: false,
    },
  },
];

before(async () => {
  server = http.createServer(async (request, reply) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const payload = JSON.parse(body);
    requests.push(payload);
    headers.push(request.headers);
    reply.writeHead(200, { "content-type": "text/event-stream" });
    const emit = (
      delta: unknown,
      finish_reason: string | null = null,
      usage?: unknown,
    ) => {
      reply.write(
        `data: ${JSON.stringify({ id: "compat", choices: [{ index: 0, delta, finish_reason }], ...(usage ? { usage } : {}) })}\n\n`,
      );
    };
    if (payload.model === "mixed") {
      emit({ reasoning_content: "Thinking.", content: "Answer." });
      emit({}, "stop");
    } else if (payload.model === "malformed") {
      emit({
        tool_calls: [
          {
            index: 0,
            id: "bad",
            type: "function",
            function: { name: "lookup", arguments: '{"value":42,"broken":' },
          },
        ],
      });
      emit({}, "tool_calls");
    } else if (payload.model === "large") {
      const args = JSON.stringify({ value: largeValue });
      const otherArgs = JSON.stringify({ value: "42" });
      emit({
        tool_calls: [
          {
            index: 0,
            id: "large",
            type: "function",
            function: { name: "lookup", arguments: "" },
          },
          {
            index: 1,
            id: "small",
            type: "function",
            function: { name: "lookup", arguments: otherArgs.slice(0, 6) },
          },
        ],
      });
      for (let index = 0; index < args.length; index += 137) {
        emit({
          tool_calls: [
            {
              index: 0,
              function: { arguments: args.slice(index, index + 137) },
            },
          ],
        });
      }
      emit({
        tool_calls: [{ index: 1, function: { arguments: otherArgs.slice(6) } }],
      });
      emit({}, "tool_calls");
    } else {
      emit({ content: "ok" }, "stop", {
        prompt_tokens: 100,
        completion_tokens: 10,
        prompt_tokens_details: { cached_tokens: 20 },
      });
    }
    reply.end("data: [DONE]\n\n");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address === "object");
  baseUrl = `http://127.0.0.1:${address.port}/v1`;
});

after(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
});

function model(id: string, strictTools = false) {
  const [result] = normalizeModels(
    "omniroute",
    baseUrl,
    [
      {
        id,
        capabilities: {
          reasoning: true,
          effort_tiers: ["high", "max", "ultra"],
          structured_output: true,
        },
        pricing: { input: 1, output: 2, cached: 0.1 },
      },
    ],
    { strictTools },
  );
  assert(result);
  return result;
}

const context = () =>
  normalizeContext({
    messages: [{ role: "user", content: "hello", timestamp: 1 }],
    tools,
  });

it("preserves reasoning before answer text when both arrive in one chunk", async () => {
  const result = await createOmniRouteProvider()
    .stream(model("mixed"), context(), { apiKey: "fixture", maxRetries: 0 })
    .result();
  assert.equal(result.stopReason, "stop");
  assert.deepEqual(
    result.content.map((block) => block.type),
    ["thinking", "text"],
  );
  assert.equal(
    result.content[0]?.type === "thinking" && result.content[0].thinking,
    "Thinking.",
  );
  assert.equal(
    result.content[1]?.type === "text" && result.content[1].text,
    "Answer.",
  );
});

it("rejects malformed final tool JSON instead of executing its partial arguments", async () => {
  const result = await createOmniRouteProvider()
    .streamSimple(model("malformed"), context(), {
      apiKey: "fixture",
      maxRetries: 0,
    })
    .result();
  const call = result.content.find((block) => block.type === "toolCall");
  assert(call?.type === "toolCall");
  assert(call.argumentsError);
  assert.throws(() => validateToolCall(tools, call));
});

it("reassembles large interleaved tool arguments and validates plain JSON Schema with coercion", async () => {
  const result = await createOmniRouteProvider()
    .streamSimple(model("large"), context(), {
      apiKey: "fixture",
      maxRetries: 0,
    })
    .result();
  const calls = result.content.filter((block) => block.type === "toolCall");
  assert.equal(result.stopReason, "toolUse");
  assert.equal(calls.length, 2);
  assert.equal(calls[0]?.arguments.value, largeValue);
  assert.equal(calls[0]?.argumentsError, undefined);
  assert.equal(calls[1]?.argumentsError, undefined);
  assert.deepEqual(validateToolCall(tools, calls[1]!), { value: 42 });
});

it("sends mapped ultra effort, strict schemas, affinity and usage through both stream APIs", async () => {
  const provider = createOmniRouteProvider();
  for (const simple of [false, true]) {
    const before = requests.length;
    const target = model("ultra", true);
    const options = {
      apiKey: "fixture",
      sessionId: "stable-session",
      maxRetries: 0,
    };
    const result = await (simple
      ? provider.streamSimple(target, context(), {
          ...options,
          reasoning: "max",
        })
      : provider.stream(target, context(), {
          ...options,
          reasoningEffort: "max",
        })
    ).result();
    assert.equal(requests[before]?.reasoning_effort, "ultra");
    assert.equal(headers[before]?.["x-session-id"], "stable-session");
    const sentTools = requests[before]?.tools as Array<{
      function: { strict?: boolean };
    }>;
    assert.equal(sentTools[0]?.function.strict, true);
    assert.equal(result.usage.input, 80);
    assert.equal(result.usage.cacheRead, 20);
    assert.equal(result.usage.output, 10);
    assert.equal(result.usage.cost.totalFromProvider, false);
  }
});

it("respects endpoint and per-tool strict-sampling opt-outs", async () => {
  const provider = createOmniRouteProvider();
  for (const enabled of [false, true]) {
    const before = requests.length;
    const input = normalizeContext({
      messages: [{ role: "user", content: "hello", timestamp: 1 }],
      tools: tools.map((tool) => ({ ...tool, constrainedSampling: false })),
    });
    const result = await provider
      .streamSimple(model("strict-opt-out", enabled), input, {
        apiKey: "fixture",
        maxRetries: 0,
      })
      .result();
    assert.equal(result.stopReason, "stop");
    const sent = requests[before]?.tools as Array<{
      function: { strict?: boolean };
    }>;
    assert.equal(sent[0]?.function.strict, enabled ? false : undefined);
  }
});

it("leaves retained aliases at their fixed effort despite inherited base capabilities", async () => {
  const base = {
    id: "synced/reasoner",
    capabilities: {
      reasoning: true,
      effort_tiers: ["none", "low", "high", "max", "ultra"],
    },
  };
  const catalog = normalizeModels("omniroute", baseUrl, [
    base,
    { ...base, id: `${base.id}-none` },
    { ...base, id: `${base.id}-max` },
  ]);
  const provider = createOmniRouteProvider();
  for (const id of [`${base.id}-none`, `${base.id}-max`]) {
    const target = catalog.find((entry) => entry.id === id);
    assert(target);
    for (const reasoning of [undefined, "max"] as const) {
      const before = requests.length;
      const result = await provider
        .streamSimple(target, context(), {
          apiKey: "fixture",
          maxRetries: 0,
          reasoning,
        })
        .result();
      assert.equal(result.stopReason, "stop");
      assert.equal(requests[before]?.model, id);
      assert.equal(requests[before]?.reasoning_effort, undefined);
    }
    const before = requests.length;
    await provider
      .stream(target, context(), { apiKey: "fixture", maxRetries: 0 })
      .result();
    assert.equal(requests[before]?.reasoning_effort, undefined);
    const direct = requests.length;
    await provider
      .stream(target, context(), {
        apiKey: "fixture",
        maxRetries: 0,
        reasoningEffort: "max",
      })
      .result();
    assert.equal(requests[direct]?.reasoning_effort, undefined);
  }
});
