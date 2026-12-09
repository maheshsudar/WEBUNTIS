#!/usr/bin/env node
// One-step setup for the WebUntis MCP server - macOS and Windows (Linux too).
//   node setup.js
// It asks for the WebUntis login (or the QR link), checks it really logs in,
// and adds the server to Claude Desktop and/or Claude Code. Nothing else to edit.
//
// Non-interactive (for scripts):
//   node setup.js --school <name|number> --user <user> --key <key> [--server host] [--qr <untis://...>]
//                 [--name webuntis] [--target desktop|code|both|print] [--desktop-config <path>] [--yes]

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SERVER_JS = path.join(ROOT, "src", "server.js");
const isWin = process.platform === "win32";
const isMac = process.platform === "darwin";

// ---------- small ui helpers ----------

const args = parseArgs(process.argv.slice(2));
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: process.stdin.isTTY });
let muted = false;
rl._writeToOutput = function (s) {
  if (!muted) rl.output.write(s);
  else if (s.includes("\n")) rl.output.write("\n");
  else rl.output.write("*".repeat([...s].length));
};
// Line queue: works when typed by hand AND when answers are piped in (piped lines arrive all at once).
const pending = [];
const waiting = [];
let inputClosed = false;
rl.on("line", (l) => (waiting.length ? waiting.shift()(l) : pending.push(l)));
rl.on("close", () => {
  inputClosed = true;
  while (waiting.length) waiting.shift()("");
});
function nextLine() {
  if (pending.length) return Promise.resolve(pending.shift());
  if (inputClosed) return Promise.resolve("");
  return new Promise((res) => waiting.push(res));
}
async function ask(q, def = "") {
  const text = def ? `${q} [${def}]: ` : `${q}: `;
  if (inputClosed) process.stdout.write(text);
  else {
    rl.setPrompt(text);
    rl.prompt();
  }
  if (!process.stdin.isTTY) rl.output.write("\n");
  const a = (await nextLine()).trim();
  return a || def;
}
async function askSecret(q) {
  process.stdout.write(`${q}: `);
  muted = true; // typed characters are shown as *
  if (!inputClosed) {
    rl.setPrompt("");
    rl.prompt();
  }
  const a = await nextLine();
  muted = false;
  if (!process.stdin.isTTY) rl.output.write("\n");
  return a.trim();
}

/** Node path for the Claude config. On macOS avoid Homebrew's versioned Cellar path (gone after `brew upgrade`). */
function nodeCommand() {
  const p = process.execPath;
  if (isMac && p.includes("/Cellar/")) {
    for (const c of ["/opt/homebrew/bin/node", "/usr/local/bin/node"]) if (fs.existsSync(c)) return c;
  }
  return p;
}
function parseArgs(list) {
  const out = {};
  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    if (!a.startsWith("--")) continue;
    const k = a.slice(2);
    const v = list[i + 1] && !list[i + 1].startsWith("--") ? list[++i] : true;
    out[k] = v;
  }
  return out;
}
const ok = (s) => console.log(`  OK  ${s}`);
const warn = (s) => console.log(`  !!  ${s}`);
function die(s) {
  console.log(`\n  FAILED: ${s}\n`);
  rl.close();
  process.exit(1);
}

// ---------- step 0: node + dependencies ----------

console.log("\nWebUntis MCP setup\n==================\n");
const major = Number(process.versions.node.split(".")[0]);
if (major < 18) die(`Node.js ${process.versions.node} is too old. Install Node.js 18 or newer from https://nodejs.org and run this again.`);
ok(`Node.js ${process.versions.node} (${process.execPath})`);

if (!fs.existsSync(path.join(ROOT, "node_modules", "@modelcontextprotocol", "sdk"))) {
  console.log("  ..  installing dependencies (npm install) ...");
  const r = spawnSync(isWin ? "npm.cmd" : "npm", ["install", "--omit=dev", "--no-fund", "--no-audit"], {
    cwd: ROOT,
    stdio: "inherit",
    shell: isWin,
  });
  if (r.status !== 0) die("npm install failed - see the messages above (proxy / no internet?).");
}
ok("dependencies installed");

const wu = await import(pathToFileURL(path.join(ROOT, "src", "webuntis.js")).href);

// ---------- step 1: credentials ----------

console.log("\nStep 1 - your WebUntis login");
console.log("  Tip: in WebUntis (web) open your profile -> 'Freigaben' / 'Access via mobile app' -> 'Show'.");
console.log("  It shows the school, user and key (and a QR code). You can paste the QR link instead.\n");

let cfg = { server: args.server, school: args.school, user: args.user, key: args.key };
let qr = args.qr;
if (!qr && !cfg.school) qr = await ask("Paste the QR link (untis://setschool?...) or press Enter to type the details", "");
if (qr && qr !== true) {
  try {
    cfg = { ...cfg, ...wu.parseQrLink(qr) };
    ok("QR link read");
  } catch (e) {
    die(e.message);
  }
}
if (!cfg.school) cfg.school = await ask("School - login name or school number (e.g. my-school or 1234500)");
if (!cfg.user) cfg.user = await ask("User name (exactly as in WebUntis)");
if (!cfg.key) cfg.key = await askSecret("Key (16 letters/digits, input hidden)");
cfg.key = String(cfg.key || "").replace(/\s/g, "").toUpperCase();
if (!cfg.school || !cfg.user || !cfg.key) die("School, user and key are all needed.");

// find the school -> server + login name
if (!cfg.server) {
  try {
    const hit = await wu.resolveSchool(cfg.school);
    cfg.server = hit.server;
    cfg.school = hit.loginName;
    ok(`school: ${hit.name} (${hit.loginName}, no. ${hit.schoolNumber}) on ${hit.server}`);
  } catch (e) {
    // not an exact match: offer the list
    let hits = [];
    try {
      hits = await wu.searchSchools(cfg.school);
    } catch {}
    if (!hits.length || args.yes) die(e.message);
    console.log("\n  Several schools match:");
    hits.slice(0, 20).forEach((h, i) => console.log(`   ${String(i + 1).padStart(2)}) ${h.name} - ${h.address || ""} (${h.loginName})`));
    const n = Number(await ask("  Number of your school"));
    const hit = hits[n - 1];
    if (!hit) die("No school chosen.");
    cfg.server = hit.server;
    cfg.school = hit.loginName;
    ok(`school: ${hit.name} on ${hit.server}`);
  }
} else {
  cfg.server = wu.normaliseServer(cfg.server);
}

// ---------- step 2: test the login ----------

console.log("\nStep 2 - testing the login");
let who;
try {
  const c = new wu.WebUntisClient(cfg);
  const m = await c.userAndMaster();
  who = m.userData.displayName;
  ok(`logged in as ${who} (${m.userData.elemType})`);
} catch (e) {
  die(`${e.message}`);
}

// ---------- step 3: add to Claude ----------

const name = String(args.name && args.name !== true ? args.name : args.yes ? "webuntis" : await ask("\nName for this connection (use a different name per child/account)", "webuntis"))
  .trim()
  .replace(/[^A-Za-z0-9_-]/g, "-");
const env = {
  WEBUNTIS_SERVER: cfg.server,
  WEBUNTIS_SCHOOL: cfg.school,
  WEBUNTIS_USER: cfg.user,
  WEBUNTIS_KEY: cfg.key,
};
const entry = { command: nodeCommand(), args: [SERVER_JS], env };

let target = args.target;
if (!target || target === true) {
  console.log("\nStep 3 - where should it be added?");
  console.log("   1) Claude Desktop app");
  console.log("   2) Claude Code (terminal)");
  console.log("   3) both");
  console.log("   4) neither - just show me the settings");
  target = { 1: "desktop", 2: "code", 3: "both", 4: "print" }[await ask("Choose", "1")] || "print";
}

if (target === "desktop" || target === "both") addToDesktop();
if (target === "code" || target === "both") addToClaudeCode();
if (target === "print") printSettings();

console.log("\nDone. The key is stored in plain text in the Claude settings on this computer - treat that file like a password.\n");
rl.close();

// ---------- writers ----------

function desktopConfigPaths() {
  if (args["desktop-config"]) return [path.resolve(String(args["desktop-config"]))];
  const home = os.homedir();
  const paths = [];
  if (isMac) paths.push(path.join(home, "Library", "Application Support", "Claude", "claude_desktop_config.json"));
  else if (isWin) {
    const appData = process.env.APPDATA || path.join(home, "AppData", "Roaming");
    paths.push(path.join(appData, "Claude", "claude_desktop_config.json"));
    // Microsoft Store / MSIX install keeps its own copy
    const pkgs = path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "Packages");
    try {
      for (const d of fs.readdirSync(pkgs)) {
        if (/^(AnthropicPBC\.)?Claude/i.test(d)) {
          const p = path.join(pkgs, d, "LocalCache", "Roaming", "Claude");
          if (fs.existsSync(p)) paths.push(path.join(p, "claude_desktop_config.json"));
        }
      }
    } catch {}
  } else paths.push(path.join(home, ".config", "Claude", "claude_desktop_config.json"));
  return paths;
}

function addToDesktop() {
  for (const file of desktopConfigPaths()) {
    let json = {};
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, "utf8");
      try {
        json = raw.trim() ? JSON.parse(raw) : {};
      } catch {
        warn(`${file} is not valid JSON - not changed. Fix it or add the settings by hand:`);
        printSettings();
        continue;
      }
      const backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, "-")}`;
      fs.copyFileSync(file, backup);
      ok(`backup: ${backup}`);
    } else {
      fs.mkdirSync(path.dirname(file), { recursive: true });
    }
    json.mcpServers = json.mcpServers || {};
    const existed = !!json.mcpServers[name];
    json.mcpServers[name] = entry;
    fs.writeFileSync(file, JSON.stringify(json, null, 2) + "\n", "utf8");
    ok(`${existed ? "updated" : "added"} "${name}" in ${file}`);
  }
  console.log("  ->  Quit Claude Desktop completely (also from the tray / menu bar) and start it again.");
}

function quoteForCmd(s) {
  if (/["%^&|<>]/.test(s)) throw new Error(`value contains a character the Windows shell cannot pass safely: ${s}`);
  return `"${s}"`;
}

function runClaude(argv) {
  if (isWin) {
    // `claude` is a .cmd shim on Windows -> needs the shell, so quote every argument
    const line = ["claude", ...argv.map(quoteForCmd)].join(" ");
    return spawnSync(line, { shell: true, encoding: "utf8" });
  }
  return spawnSync("claude", argv, { encoding: "utf8" });
}

function addToClaudeCode() {
  const probe = runClaude(["--version"]);
  if (probe.status !== 0) {
    warn("Claude Code (`claude`) was not found on this computer. Run this yourself once it is installed:");
    printClaudeCodeCommand();
    return;
  }
  runClaude(["mcp", "remove", name, "--scope", "user"]); // ignore 'not found'
  const envArgs = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  let r;
  try {
    r = runClaude(["mcp", "add", name, "--scope", "user", ...envArgs, "--", nodeCommand(), SERVER_JS]);
  } catch (e) {
    warn(e.message);
    printClaudeCodeCommand();
    return;
  }
  if (r.status !== 0) {
    warn(`claude mcp add failed: ${(r.stderr || r.stdout || "").trim()}`);
    printClaudeCodeCommand();
    return;
  }
  ok(`added "${name}" to Claude Code (all projects). Check with: claude mcp list`);
}

function printClaudeCodeCommand() {
  const q = (s) => (isWin ? `"${s}"` : `'${s}'`);
  const e = Object.entries(env).map(([k, v]) => `-e ${q(`${k}=${v}`)}`).join(" ");
  console.log(`\n  claude mcp add ${name} --scope user ${e} -- ${q(nodeCommand())} ${q(SERVER_JS)}\n`);
}

function printSettings() {
  console.log("\n  Claude Desktop - put this inside \"mcpServers\" of claude_desktop_config.json:\n");
  console.log(
    JSON.stringify({ [name]: entry }, null, 2)
      .split("\n")
      .map((l) => "  " + l)
      .join("\n")
  );
  console.log("\n  Claude Code - run:");
  printClaudeCodeCommand();
}
