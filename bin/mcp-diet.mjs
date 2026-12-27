#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { analyzeTools, trimToolsToBudget, sha256Hex } from "../src/analyzer.mjs";

function printHelp() {
  console.log(`mcp-diet v0.1.0 — MCP Tool-Schema Context Bloat Auditor

Usage:
  mcp-diet audit <tools.json> [--window 200000] [--json]
  mcp-diet trim  <tools.json> [--budget 4000] [--keep tool1,tool2] [--json]
  mcp-diet --help
`);
}

function parseFlags(args) {
  const flags = { json: false, window: 200000, budget: 4000, keep: [] };
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--json") flags.json = true;
    else if (arg === "--window" && args[i + 1]) flags.window = Number(args[++i]);
    else if (arg === "--budget" && args[i + 1]) flags.budget = Number(args[++i]);
    else if (arg === "--keep" && args[i + 1]) flags.keep = args[++i].split(",").map((s) => s.trim()).filter(Boolean);
    else if (arg === "--help" || arg === "-h") flags.help = true;
    else positional.push(arg);
  }
  return { flags, positional };
}

async function main() {
  const { flags, positional } = parseFlags(process.argv.slice(2));
  if (flags.help || positional.length < 2) {
    printHelp();
    process.exit(flags.help ? 0 : 1);
  }

  const [cmd, filePath] = positional;
  const raw = fs.readFileSync(path.resolve(filePath), "utf8");
  const parsed = JSON.parse(raw);

  if (cmd === "audit") {
    const report = analyzeTools(parsed, { contextWindow: flags.window });
    const report_sha256 = await sha256Hex(report);
    const out = { ...report, report_sha256 };
    if (flags.json) {
      console.log(JSON.stringify(out, null, 2));
    } else {
      console.log(`mcp-diet audit (${filePath})`);
      console.log(`  Tools: ${out.tool_count} | Total: ${out.total_tokens} tok (${out.context_window_pct}% of ${out.context_window})`);
      console.log(`  Avg/tool: ${out.avg_tokens_per_tool} tok | Max: ${out.max_tool_tokens} tok | Peak/Avg: ${out.peak_to_avg_ratio}x`);
      console.log(`  Pattern: ${out.bloat_pattern} | Monster tools: ${out.monster_tools.length}`);
      if (out.monster_tools.length > 0) {
        console.log("  Top offenders:");
        for (const m of out.monster_tools.slice(0, 5)) {
          console.log(`    - ${m.name}: ${m.total_tokens} tok (schema=${m.schema_tokens}, desc=${m.description_tokens})`);
        }
      }
      console.log(`  Proof SHA-256: ${out.report_sha256}`);
    }
  } else if (cmd === "trim") {
    const result = trimToolsToBudget(parsed, { budget: flags.budget, keep: flags.keep });
    const report_sha256 = await sha256Hex(result);
    const out = { ...result, report_sha256 };
    if (flags.json) {
      console.log(JSON.stringify(out, null, 2));
    } else {
      console.log(`mcp-diet trim (budget=${out.budget_tokens} tok)`);
      console.log(`  ${out.original_tokens} -> ${out.trimmed_tokens} tok (saved ${out.saved_tokens} tok / -${out.saved_pct}%)`);
      console.log(`  Active (${out.active_tools.length}): ${out.active_tools.join(", ")}`);
      console.log(`  Deferred (${out.deferred_tools.length}): ${out.deferred_tools.join(", ")}`);
      console.log(`  Proof SHA-256: ${out.report_sha256}`);
    }
  } else {
    console.error(`Unknown command: ${cmd}`);
    printHelp();
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
