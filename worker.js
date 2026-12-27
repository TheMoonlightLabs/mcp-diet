function estimateTokens(value) {
  if (value === null || value === undefined) return 0;
  const str = typeof value === "string" ? value : JSON.stringify(value);
  if (!str.length) return 0;
  return Math.ceil(str.length / 3.8);
}

function normalizeToolsInput(input) {
  if (Array.isArray(input)) return input;
  if (input && Array.isArray(input.tools)) return input.tools;
  if (input && input.result && Array.isArray(input.result.tools)) return input.result.tools;
  throw new Error("Invalid MCP tools input: expected an array of tools or { tools: [...] }");
}

function analyzeTools(input, options = {}) {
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
  if (totalTokens > 10000 && peakToAvgRatio < 1.8) bloatPattern = "uniformly_heavy";
  else if (peakToAvgRatio >= 2.2 && monsterTools.length > 0) bloatPattern = "spiky_outliers";
  else if (totalTokens > 6000) bloatPattern = "moderate_bloat";

  return {
    tool_count: toolCount,
    total_tokens: totalTokens,
    avg_tokens_per_tool: avgTokens,
    max_tool_tokens: maxTokens,
    peak_to_avg_ratio: peakToAvgRatio,
    bloat_pattern: bloatPattern,
    context_window: contextWindow,
    context_window_pct: Math.round((totalTokens / contextWindow) * 10000) / 100,
    monster_tools: monsterTools.map((t) => ({
      name: t.name,
      total_tokens: t.total_tokens,
      schema_tokens: t.breakdown.schema_tokens,
      description_tokens: t.breakdown.description_tokens,
    })),
    tools: perTool,
  };
}

function trimToolsToBudget(input, options = {}) {
  const b = options.budget === undefined ? 4000 : Number(options.budget);
  if (!Number.isFinite(b) || b < 0) {
    throw new Error("Invalid budget: must be a non-negative number");
  }
  const budget = b;
  const keepNames = new Set(Array.isArray(options.keep) ? options.keep : []);
  const analysis = analyzeTools(input, options);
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
  const savedPct = analysis.total_tokens > 0 ? Math.round((savedTokens / analysis.total_tokens) * 1000) / 10 : 0;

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

async function sha256Hex(payload) {
  const bytes = new TextEncoder().encode(typeof payload === "string" ? payload : JSON.stringify(payload));
  const buf = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
};

function jsonRes(data, status = 200) {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "Content-Type": "application/json", ...CORS },
  });
}

const LANDING_HTML = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>mcp-diet — MCP Tool-Schema Context Bloat Auditor</title>
  <style>
    body{font-family:system-ui,-apple-system,sans-serif;max-width:860px;margin:2rem auto;padding:0 1rem;background:#0b0f17;color:#e5e7eb}
    h1{color:#38bdf8;margin-bottom:.25rem}
    pre,textarea{width:100%;background:#111827;color:#e5e7eb;border:1px solid #374151;border-radius:8px;padding:.75rem;font-family:ui-monospace,monospace;font-size:.875rem}
    button{background:#38bdf8;color:#0b0f17;border:0;border-radius:6px;padding:.6rem 1.1rem;font-weight:700;cursor:pointer;margin-right:.5rem}
    .row{margin:1rem 0}
    code{color:#a5f3fc}
  </style>
</head>
<body>
  <h1>mcp-diet v0.1.0</h1>
  <p>Zero-dependency MCP tool-schema context bloat auditor, Peak/Avg spike detector, and <code>mcp.json</code> token-budget trimmer.</p>
  <div class="row">
    <button onclick="run('/api/audit')">Audit Schema Bloat</button>
    <button onclick="run('/api/trim')">Trim to 4,000-Token Budget</button>
  </div>
  <textarea id="input" rows="10">{"tools":[{"name":"ping","description":"Check health.","inputSchema":{"type":"object","properties":{}}},{"name":"monster_search","description":"Search everything with verbose docs.","inputSchema":{"type":"object","properties":{"query":{"type":"string","description":"Full-text query string."}}}}]}</textarea>
  <pre id="out">Click a button above to run live analysis...</pre>
  <script>
    async function run(path){
      const out=document.getElementById('out');
      try{
        const body=JSON.parse(document.getElementById('input').value);
        const r=await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
        out.textContent=JSON.stringify(await r.json(),null,2);
      }catch(e){out.textContent='Error: '+e.message;}
    }
  </script>
</body>
</html>`;

export default {
  async fetch(request) {
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
    const url = new URL(request.url);

    if (request.method === "GET" && url.pathname === "/") {
      return new Response(LANDING_HTML, { headers: { "Content-Type": "text/html; charset=utf-8", ...CORS } });
    }
    if (request.method === "GET" && url.pathname === "/health") {
      return jsonRes({ ok: true, service: "mcp-diet", version: "0.1.0" });
    }
    if (request.method === "POST" && (url.pathname === "/api/audit" || url.pathname === "/api/trim")) {
      const contentLen = Number(request.headers.get("content-length") || 0);
      if (contentLen > 1048576) {
        return jsonRes({ ok: false, error: "Payload too large (max 1 MiB)" }, 413);
      }
      const rawText = await request.text();
      if (rawText.length > 1048576) {
        return jsonRes({ ok: false, error: "Payload too large (max 1 MiB)" }, 413);
      }
      let body;
      try {
        body = JSON.parse(rawText);
      } catch {
        return jsonRes({ ok: false, error: "Invalid JSON body" }, 400);
      }
      if (url.pathname === "/api/audit") {
        try {
          const report = analyzeTools(body, { contextWindow: body?.contextWindow });
          const report_sha256 = await sha256Hex(report);
          return jsonRes({ ok: true, ...report, report_sha256 });
        } catch (err) {
          return jsonRes({ ok: false, error: err.message }, 400);
        }
      }
      try {
        const result = trimToolsToBudget(body, { budget: body?.budget, keep: body?.keep });
        const report_sha256 = await sha256Hex(result);
        return jsonRes({ ok: true, ...result, report_sha256 });
      } catch (err) {
        return jsonRes({ ok: false, error: err.message }, 400);
      }
    }
    return jsonRes({ ok: false, error: "Not found" }, 404);
  },
};
