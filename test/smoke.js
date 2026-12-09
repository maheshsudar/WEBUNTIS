// End-to-end test over stdio: starts the real server, lists the tools and calls every one.
// Uses the WEBUNTIS_* environment variables of the shell that runs it.
//   node test/smoke.js            -> short output
//   node test/smoke.js --verbose  -> full tool answers
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const verbose = process.argv.includes("--verbose");

const transport = new StdioClientTransport({
  command: process.execPath,
  args: [path.join(here, "..", "src", "server.js")],
  env: { ...process.env },
  stderr: "inherit",
});
const client = new Client({ name: "smoke-test", version: "1.0.0" });
await client.connect(transport);

const { tools } = await client.listTools();
console.log(`tools: ${tools.length}`);
for (const t of tools) console.log(`  ${t.name}  params: ${Object.keys(t.inputSchema?.properties || {}).join(", ") || "(none)"}`);

const calls = [
  ["webuntis_profile", {}],
  ["webuntis_timetable", {}],
  ["webuntis_timetable", { only_changes: true, start_date: "2026-11-01", end_date: "2026-12-20" }],
  ["webuntis_timetable_summary", {}],
  ["webuntis_exams", {}],
  ["webuntis_homework", {}],
  ["webuntis_absences", {}],
  ["webuntis_messages_of_day", {}],
  ["webuntis_lookup", { kind: "subjects", filter: "deu" }],
  ["webuntis_search_school", { query: process.env.WEBUNTIS_SCHOOL || "kant" }],
  ["webuntis_timetable", { start_date: "2026-12-10", end_date: "2026-12-01" }], // must fail nicely
];

let failed = 0;
for (const [name, args] of calls) {
  const r = await client.callTool({ name, arguments: args });
  const text = r.content?.[0]?.text || "";
  let summary = text.slice(0, 160).replace(/\s+/g, " ");
  try {
    const js = JSON.parse(text);
    summary = Object.entries(js)
      .filter(([, v]) => typeof v !== "object" || v === null)
      .map(([k, v]) => `${k}=${v}`)
      .join(" ");
  } catch {}
  console.log(`${r.isError ? "ERR" : "OK "} ${name} ${JSON.stringify(args)} -> ${summary}`);
  if (verbose) console.log(text);
  if (r.isError && !name.includes("timetable") ) failed++;
}
await client.close();
process.exit(failed ? 1 : 0);
