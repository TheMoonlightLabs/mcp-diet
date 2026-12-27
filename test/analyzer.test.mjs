import test from "node:test";
import assert from "node:assert/strict";
import { analyzeTools, trimToolsToBudget, sha256Hex } from "../src/analyzer.mjs";

const spikyFixture = {
  tools: [
    {
      name: "ping",
      description: "Check server health.",
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "get_status",
      description: "Get current status.",
      inputSchema: { type: "object", properties: { id: { type: "string" } } },
    },
    {
      name: "monster_search_and_mutate",
      description: "A".repeat(800),
      inputSchema: {
        type: "object",
        properties: Object.fromEntries(
          Array.from({ length: 30 }, (_, i) => [
            `field_${i}`,
            { type: "string", description: `Detailed parameter description number ${i} `.repeat(3) },
          ])
        ),
      },
    },
  ],
};

test("analyzeTools detects spiky_outliers and Peak/Avg ratio", () => {
  const res = analyzeTools(spikyFixture, { contextWindow: 128000 });
  assert.equal(res.tool_count, 3);
  assert.equal(res.bloat_pattern, "spiky_outliers");
  assert.ok(res.peak_to_avg_ratio >= 2.2);
  assert.equal(res.monster_tools.length, 1);
  assert.equal(res.monster_tools[0].name, "monster_search_and_mutate");
});

test("trimToolsToBudget defers monster tools and saves tokens", () => {
  const res = trimToolsToBudget(spikyFixture, { budget: 200, keep: ["ping"] });
  assert.ok(res.active_tools.includes("ping"));
  assert.ok(res.deferred_tools.includes("monster_search_and_mutate"));
  assert.ok(res.saved_tokens > 500);
  assert.equal(res.recommended_mcp_config.alwaysLoad, false);
});

test("sha256Hex returns deterministic 64-char hex digest", async () => {
  const h1 = await sha256Hex({ a: 1, b: 2 });
  const h2 = await sha256Hex({ a: 1, b: 2 });
  assert.equal(h1.length, 64);
  assert.equal(h1, h2);
});
