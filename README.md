# mcp-diet

Zero-dependency **MCP tool-schema context bloat auditor, Peak/Avg spike detector, and `mcp.json` token-budget trimmer**.

Built from real developer pain validated on Reddit (`r/mcp`, `r/AI_Agents`) & Hacker News: MCP servers with 20–97 tools routinely burn **10,000–25,000+ tokens** before turn 1, and raw tool count is a poor proxy for spiky monster schemas.

## Install & CLI Usage

```bash
npm install -g mcp-diet
mcp-diet audit tools.json --window 200000
mcp-diet trim tools.json --budget 4000 --keep ping,get_status
```

## Live API

- `GET /health`
- `POST /api/audit` — returns `total_tokens`, `avg_tokens_per_tool`, `peak_to_avg_ratio`, `bloat_pattern`, `monster_tools`, and `report_sha256`.
- `POST /api/trim` — returns `active_tools`, `deferred_tools`, `saved_tokens`, `saved_pct`, `recommended_mcp_config`, and `report_sha256`.
