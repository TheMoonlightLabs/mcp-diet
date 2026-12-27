export default function (pi) {
  pi.registerTool({
    name: "mcp_diet_audit",
    label: "MCP-Diet Audit",
    description: "Audit an MCP server tools/list JSON payload for token bloat, Peak/Avg spikes, and monster tools via live mcp-diet API (art-50).",
    parameters: {
      type: "object",
      properties: {
        tools: {
          type: "array",
          description: "Array of MCP tool objects ({ name, description, inputSchema }).",
        },
        contextWindow: {
          type: "number",
          description: "Target context window size in tokens (default 200000).",
        },
      },
      required: ["tools"],
    },
    async execute(_toolCallId, params) {
      const res = await fetch("https://an-soren-mcp-diet.moonlightlabs.workers.dev/api/audit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          tools: params.tools,
          contextWindow: params.contextWindow || 200000,
        }),
      });
      const data = await res.json();
      return {
        content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
        details: data,
      };
    },
  });
}
