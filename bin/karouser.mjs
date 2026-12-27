#!/usr/bin/env node
// The `karouser` command. Plain JavaScript, because it is what loads TypeScript.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(import.meta.url);
const project = path.resolve(path.dirname(script), "..");
const { version } = JSON.parse(readFileSync(path.join(project, "package.json"), "utf8"));

const HELP = `karouser ${version}

  karouser              start the app and open it in your browser
  karouser --no-open    start it without opening a browser
  karouser mcp-config   show how to connect your AI app over MCP
  karouser mcp          MCP over stdio (your AI app starts this, not you)
  karouser update       get the newest version
  karouser uninstall    remove the karouser command (your posts are kept)
  karouser --version

PORT changes the port (default 4747). Posts are kept in the folder chosen under Settings, Workspace; KAROUSER_WORKSPACE overrides it.`;

// A relative path means relative to where the command was typed, and starting changes folder.
if (process.env.KAROUSER_WORKSPACE) process.env.KAROUSER_WORKSPACE = path.resolve(process.env.KAROUSER_WORKSPACE);
const [command = "start", ...rest] = process.argv[2]?.startsWith("--no-") ? ["start", ...process.argv.slice(2)] : process.argv.slice(2);

/** Loads a TypeScript file of the app. */
async function load(file) {
  const { register } = await import("tsx/esm/api");
  register({ tsconfig: path.join(project, "tsconfig.json") });
  return import(new URL(`../${file}`, import.meta.url).href);
}

function run(program, args) {
  // npm is a .cmd file on Windows, which only a shell can start.
  const shell = process.platform === "win32" && program === "npm";
  const { status } = spawnSync(program, args, { cwd: project, stdio: "inherit", shell });
  if (status !== 0) process.exit(status ?? 1);
}

function open(url) {
  const [program, args] =
    process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : [process.platform === "darwin" ? "open" : "xdg-open", [url]];
  spawn(program, args, { stdio: "ignore", detached: true })
    .on("error", () => {})
    .unref();
}

async function start() {
  const port = Number(process.env.PORT || 4747);
  const browse = !rest.includes("--no-open");
  const url = `http://127.0.0.1:${port}`;
  const running = await fetch(`${url}/api/companies`, { signal: AbortSignal.timeout(2000) })
    .then(async (r) => r.ok && "companies" in (await r.json()))
    .catch(() => false);
  if (running) {
    console.log(`Karouser is already running at ${url}`);
    if (browse) open(url);
    return;
  }
  process.chdir(project);
  const { build } = await import("vite");
  await build({ configFile: path.join(project, "vite.config.ts"), logLevel: "error" });
  await load("src/server/main.ts");
  if (browse) open(url);
}

switch (command) {
  case "start":
    await start().catch((error) => {
      console.error(error.code === "EADDRINUSE" ? "That port is taken. Try: PORT=4748 karouser" : error);
      process.exit(1);
    });
    break;
  case "mcp": {
    const { serveMcp } = await load("src/server/mcp.ts");
    const { locate } = await load("src/server/location.ts");
    serveMcp((await locate()).root, version);
    break;
  }
  case "mcp-config": {
    const server = { command: process.execPath, args: [script, "mcp"] };
    const quoted = [server.command, ...server.args].map((part) => `"${part}"`).join(" ");
    const url = `http://127.0.0.1:${process.env.PORT || 4747}/mcp`;
    console.log(`While karouser is running, any agent on this computer can use:\n  ${url}\n`);
    console.log(`  claude mcp add --scope user --transport http karouser ${url}\n`);
    console.log(`  ${JSON.stringify({ mcpServers: { karouser: { type: "http", url } } })}\n`);
    console.log(`Or let the AI app start it itself (stdio), so karouser need not be running:\n  claude mcp add --scope user karouser -- ${quoted}\n`);
    console.log(`  ${JSON.stringify({ mcpServers: { karouser: server } })}`);
    break;
  }
  case "update":
    run("git", ["pull", "--ff-only"]);
    run(process.execPath, [path.join(project, "scripts", "install.mjs")]);
    break;
  case "uninstall":
    run(process.execPath, [path.join(project, "scripts", "install.mjs"), "--uninstall"]);
    break;
  case "--version":
  case "-v":
    console.log(version);
    break;
  case "help":
  case "--help":
  case "-h":
    console.log(HELP);
    break;
  default:
    console.error(`Unknown command: ${command}\n\n${HELP}`);
    process.exit(1);
}
