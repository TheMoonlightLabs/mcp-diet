/**
 * mcp-diet core analyzer
 * Zero-dependency MCP tool-schema token-budget & Peak/Avg bloat auditor.
 */

export function estimateTokens(value) {
  if (value === null || value === undefined) return 0;
  const str = typeof value === "string" ? value : JSON.stringify(value);
  if (!str.length) return 0;
  // Calibrated for JSON/English tool schemas (~3.8 chars per token + 4-token structural framing)
  return Math.ceil(str.length / 3.8);
}

export function normalizeToolsInput(input) {
  if (Array.isArray(input)) return input;
  if (input && Array.isArray(input.tools)) return input.tools;
  if (input && input.result && Array.isArray(input.result.tools)) return input.result.tools;
  throw new Error("Invalid MCP tools input: expected an array of tools or { tools: [...] }");
}

export function analyzeTools(input, options = {}) {
  const tools = normalizeToolsInput(input);
  if (tools.length > 2000) {
    throw new Error("Too many tools: maximum 2000 tools per request");
  }
  const cw = options.contextWindow === undefined ? 200000 : Number(options.contextWindow);
  if (!Number.isFinite(cw) || cw <= 0) {
    throw new Error("Invalid contextWindow: must be a positive number");
  }
  const contextWindow = cw;
  const mt = options.monsterThreshold === undefined ? 1000 : Number(options.monsterThreshold);
  if (!Number.isFinite(mt) || mt <= 0) {
    throw new Error("Invalid monsterThreshold: must be a positive number");
  }
  const monsterThreshold = mt;

  const perTool = tools.map((tool) => {
    const name = String(tool?.name || "unnamed_tool");
    const description = String(tool?.description || "");
    const schema = tool?.inputSchema ?? tool?.parameters ?? {};

    const nameTokens = estimateTokens(name) + 4;
    const descTokens = estimateTokens(description);
    const schemaTokens = estimateTokens(schema);
    const totalTokens = nameTokens + descTokens + schemaTokens;

    return {
      name,
      total_tokens: totalTokens,
      breakdown: {
        name_tokens: nameTokens,
        description_tokens: descTokens,
        schema_tokens: schemaTokens,
      },
      has_bloated_description: descTokens > 150,
    };
  });

  perTool.sort((a, b) => b.total_tokens - a.total_tokens);

  const totalTokens = perTool.reduce((sum, t) => sum + t.total_tokens, 0);
  const toolCount = perTool.length;
  const avgTokens = toolCount > 0 ? Math.round((totalTokens / toolCount) * 10) / 10 : 0;
  const maxTokens = toolCount > 0 ? perTool[0].total_tokens : 0;
  const peakToAvgRatio = avgTokens > 0 ? Math.round((maxTokens / avgTokens) * 100) / 100 : 0;

  const monsterTools = perTool.filter(
    (t) => t.total_tokens >= monsterThreshold || (avgTokens > 0 && t.total_tokens >= avgTokens * 2.5 && t.total_tokens >= 400)
  );

  let bloatPattern = "lean";
  if (totalTokens > 10000 && peakToAvgRatio < 1.8) {
    bloatPattern = "uniformly_heavy";
  } else if (peakToAvgRatio >= 2.2 && monsterTools.length > 0) {
    bloatPattern = "spiky_outliers";
  } else if (totalTokens > 6000) {
    bloatPattern = "moderate_bloat";
  }

  const contextPct = Math.round((totalTokens / contextWindow) * 10000) / 100;

  return {
    tool_count: toolCount,
    total_tokens: totalTokens,
    avg_tokens_per_tool: avgTokens,
    max_tool_tokens: maxTokens,
    peak_to_avg_ratio: peakToAvgRatio,
    bloat_pattern: bloatPattern,
    context_window: contextWindow,
    context_window_pct: contextPct,
    monster_tools: monsterTools.map((t) => ({
      name: t.name,
      total_tokens: t.total_tokens,
      schema_tokens: t.breakdown.schema_tokens,
      description_tokens: t.breakdown.description_tokens,
    })),
    tools: perTool,
  };
}

export function trimToolsToBudget(input, options = {}) {
  const b = options.budget === undefined ? 4000 : Number(options.budget);
  if (!Number.isFinite(b) || b < 0) {
    throw new Error("Invalid budget: must be a non-negative number");
  }
  const budget = b;
  const keepNames = new Set(Array.isArray(options.keep) ? options.keep : []);
  const analysis = analyzeTools(input, options);

  // Sort ascending by token cost, but prioritize explicitly kept tools first
  const sorted = [...analysis.tools].sort((a, b) => {
    const aKeep = keepNames.has(a.name) ? 0 : 1;
    const bKeep = keepNames.has(b.name) ? 0 : 1;
    if (aKeep !== bKeep) return aKeep - bKeep;
    return a.total_tokens - b.total_tokens;
  });

  const active = [];
  const deferred = [];
  let usedTokens = 0;

  for (const tool of sorted) {
    if (keepNames.has(tool.name) || usedTokens + tool.total_tokens <= budget) {
      active.push(tool.name);
      usedTokens += tool.total_tokens;
    } else {
      deferred.push(tool.name);
    }
  }

  const savedTokens = Math.max(0, analysis.total_tokens - usedTokens);
  const savedPct = analysis.total_tokens > 0
    ? Math.round((savedTokens / analysis.total_tokens) * 1000) / 10
    : 0;

  return {
    budget_tokens: budget,
    original_tokens: analysis.total_tokens,
    trimmed_tokens: usedTokens,
    saved_tokens: savedTokens,
    saved_pct: savedPct,
    active_tools: active,
    deferred_tools: deferred,
    recommended_mcp_config: {
      alwaysLoad: false,
      allowedTools: active,
      deferredTools: deferred,
    },
  };
}

export async function sha256Hex(payload) {
  const text = typeof payload === "string" ? payload : JSON.stringify(payload);
  const bytes = new TextEncoder().encode(text);
  const hashBuffer = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(hashBuffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}
