// Installs Karouser from this folder and puts the `karouser` command on the PATH.
// Run it through install.sh or install.ps1. Safe to run again.
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const project = fileURLToPath(new URL("..", import.meta.url));
const script = path.join(project, "bin", "karouser.mjs");
const home = homedir();
const windows = process.platform === "win32";
const binDir = windows ? path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "karouser", "bin") : path.join(home, ".local", "bin");
const shim = path.join(binDir, windows ? "karouser.cmd" : "karouser");

const MARK = "# added by karouser";
const posixLine = `export PATH="$HOME/.local/bin:$PATH" ${MARK}`;
const fishFile = path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "fish", "conf.d", "karouser.fish");

/** The startup files of the shells this user has. */
function shellFiles() {
  const login = path.basename(process.env.SHELL || "");
  const zsh = path.join(process.env.ZDOTDIR || home, ".zshrc");
  const bash = path.join(home, ".bashrc");
  // A macOS terminal opens a login shell, which does not read .bashrc.
  const bashLogin = path.join(home, ".bash_profile");
  const files = [];
  if (login === "zsh" || existsSync(zsh)) files.push(zsh);
  if (login === "bash" || existsSync(bash)) files.push(bash);
  if (process.platform === "darwin" && (login === "bash" || existsSync(bashLogin))) files.push(bashLogin);
  if (!files.length && login !== "fish") files.push(path.join(home, ".profile"));
  return { files, fish: login === "fish" || existsSync(path.dirname(path.dirname(fishFile))) };
}

function windowsPath(change) {
  // The user's own PATH, not the merged one of this process.
  const script = `$dir = $env:KAROUSER_BIN
$parts = @([Environment]::GetEnvironmentVariable('Path', 'User') -split ';' | Where-Object { $_ -and $_ -ne $dir })
${change === "add" ? "$parts += $dir" : ""}
[Environment]::SetEnvironmentVariable('Path', ($parts -join ';'), 'User')`;
  execFileSync("powershell", ["-NoProfile", "-Command", script], { env: { ...process.env, KAROUSER_BIN: binDir }, stdio: "inherit" });
}

function addCommand() {
  mkdirSync(binDir, { recursive: true });
  if (windows) {
    writeFileSync(shim, `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`);
    windowsPath("add");
    return;
  }
  const quote = (text) => `'${text.replaceAll("'", "'\\''")}'`;
  writeFileSync(shim, `#!/bin/sh\nexec ${quote(process.execPath)} ${quote(script)} "$@"\n`);
  chmodSync(shim, 0o755);
  const { files, fish } = shellFiles();
  for (const file of files) {
    const text = existsSync(file) ? readFileSync(file, "utf8") : "";
    if (!text.includes(MARK)) writeFileSync(file, `${text}${text && !text.endsWith("\n") ? "\n" : ""}${posixLine}\n`);
  }
  if (fish) {
    mkdirSync(path.dirname(fishFile), { recursive: true });
    writeFileSync(fishFile, `${MARK}\nfish_add_path -g "$HOME/.local/bin"\n`);
  }
}

function removeCommand() {
  rmSync(shim, { force: true });
  if (windows) {
    windowsPath("remove");
  } else {
    for (const file of shellFiles().files) {
      if (!existsSync(file)) continue;
      const text = readFileSync(file, "utf8");
      if (text.includes(MARK)) writeFileSync(file, text.split("\n").filter((line) => !line.includes(MARK)).join("\n"));
    }
    rmSync(fishFile, { force: true });
  }
  console.log(`Removed the karouser command. The app and your posts are still in ${project}`);
}

function step(label, program, args) {
  console.log(`\n> ${label}`);
  // npm and npx are .cmd files on Windows, which only a shell can start.
  const { status } = spawnSync(program, args, { cwd: project, stdio: "inherit", shell: windows });
  if (status !== 0) {
    console.error(`\nFailed: ${label}. Fix the problem above and run the installer again.`);
    process.exit(status ?? 1);
  }
}

if (process.argv.includes("--uninstall")) {
  removeCommand();
} else {
  if (Number(process.versions.node.split(".")[0]) < 24) {
    console.error(`Karouser needs Node 24 or newer, this is ${process.version}. Get it from https://nodejs.org`);
    process.exit(1);
  }
  step("Installing packages", "npm", ["ci", "--no-audit", "--no-fund"]);
  step("Downloading the Chromium that exports slides", "npx", ["playwright", "install", "chromium"]);
  step("Building the app", "npm", ["run", "build"]);
  addCommand();
  console.log(`\nDone. Open a new terminal and type:  karouser
To use it from your AI app over MCP, run:  karouser mcp-config`);
}
