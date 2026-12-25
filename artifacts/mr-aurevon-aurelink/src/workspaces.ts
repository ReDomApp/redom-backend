import { promises as fs } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { config } from "./config.js";

const root = path.resolve(config.AA_WORKSPACE_ROOT);
const repoPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const ignoredNames = new Set([".git", "node_modules", "dist", "build", ".next", ".expo", "coverage", ".turbo"]);
const secretName = (value: string): boolean => {
  const name = path.basename(value).toLowerCase();
  return name === ".env" || (name.startsWith(".env.") && name !== ".env.example") || name.endsWith(".pem") ||
    name.endsWith(".key") || name.endsWith(".p12") || name.endsWith(".pfx") ||
    name.includes("credential") || name.includes("service-account") ||
    name.includes("private-key") || name.includes("secrets.") ||
    [".npmrc", ".pypirc", ".netrc", ".git-credentials", "id_rsa", "id_ed25519", "id_ecdsa", "credentials.json"].includes(name);
};

function git(args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const auth = Buffer.from("x-access-token:" + config.GITHUB_TOKEN).toString("base64");
    const safeEnv: NodeJS.ProcessEnv = {};
    for (const key of ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "SYSTEMROOT", "WINDIR"]) {
      if (process.env[key]) safeEnv[key] = process.env[key];
    }
    const child = spawn("git", args, {
      cwd,
      env: { ...safeEnv, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "http.extraheader", GIT_CONFIG_VALUE_0: "AUTHORIZATION: basic " + auth, GIT_TERMINAL_PROMPT: "0" },
      stdio: ["ignore", "pipe", "pipe"]
    });
    let stdout = "", stderr = "";
    child.stdout.on("data", d => stdout += d.toString());
    child.stderr.on("data", d => stderr += d.toString());
    child.on("error", reject);
    child.on("close", code => code === 0 ? resolve(stdout.trim()) : reject(new Error("git failed (" + code + "): " + stderr.slice(-2500))));
  });
}

export function assertAllowedRepository(repository: string): void {
  if (!repoPattern.test(repository) || !config.allowedRepositories.has(repository)) throw new Error("Repository is not allowlisted: " + repository);
}

export async function ensureWorkspace(repository: string, branch: string): Promise<string> {
  assertAllowedRepository(repository);
  if (!branch.startsWith("aa/") || !/^[A-Za-z0-9._/-]{1,100}$/.test(branch) || branch.includes("..")) {
    throw new Error("AA may create workspaces only on safe aa/* task branches.");
  }
  await fs.mkdir(root, { recursive: true });
  const workspace = path.resolve(root, repository.replace("/", "__"), branch.replaceAll("/", "__"));
  if (!workspace.startsWith(root + path.sep)) throw new Error("Workspace path escaped configured root.");
  try {
    await fs.access(path.join(workspace, ".git"));
    const current = await git(["branch", "--show-current"], workspace);
    if (current !== branch) throw new Error("Workspace exists on a different branch; refusing to reuse it.");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    await fs.mkdir(path.dirname(workspace), { recursive: true });
    await git(["clone", "--filter=blob:none", "https://github.com/" + repository + ".git", workspace]);
    await git(["checkout", "-b", branch], workspace);
  }
  return workspace;
}

export function safePath(workspace: string, relative: string): string {
  if (!relative || path.isAbsolute(relative) || relative.includes("\\") || relative.includes("\0")) {
    throw new Error("A safe relative file path is required.");
  }
  const segments = relative.split("/").filter(Boolean);
  if (segments.some(segment => ignoredNames.has(segment) || secretName(segment))) {
    throw new Error("Protected repository paths cannot be accessed by AA file tools.");
  }
  const target = path.resolve(workspace, relative);
  if (!target.startsWith(workspace + path.sep)) throw new Error("Path traversal blocked.");
  return target;
}

async function rejectSymlinkPath(workspace: string, target: string): Promise<void> {
  const relative = path.relative(workspace, target);
  let current = workspace;
  for (const segment of relative.split(path.sep).filter(Boolean)) {
    current = path.join(current, segment);
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink()) throw new Error("Symbolic-link paths are blocked.");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
  }
}

export async function listFiles(workspace: string, relative = "."): Promise<string[]> {
  const target = relative === "." ? workspace : safePath(workspace, relative);
  await rejectSymlinkPath(workspace, target);
  const entries = await fs.readdir(target, { withFileTypes: true });
  return entries.filter(e => !ignoredNames.has(e.name) && !secretName(e.name))
    .map(e => (e.isDirectory() ? "dir " : "file ") + path.posix.join(relative, e.name)).slice(0, 250);
}

export async function readFile(workspace: string, relative: string): Promise<string> {
  if (secretName(relative)) throw new Error("Secret and credential files cannot be read.");
  const target = safePath(workspace, relative);
  await rejectSymlinkPath(workspace, target);
  const stat = await fs.stat(target);
  if (!stat.isFile() || stat.size > 200000) throw new Error("Only regular files up to 200 KB can be read.");
  return fs.readFile(target, "utf8");
}

export async function writeFile(workspace: string, relative: string, content: string): Promise<string> {
  if (secretName(relative)) throw new Error("Writing secret and credential files is blocked.");
  if (content.length > 200000) throw new Error("File exceeds the 200 KB write limit.");
  const target = safePath(workspace, relative);
  await rejectSymlinkPath(workspace, target);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await rejectSymlinkPath(workspace, target);
  await fs.writeFile(target, content, { encoding: "utf8", mode: 0o600 });
  return "Wrote " + relative + " (" + Buffer.byteLength(content) + " bytes)";
}

export async function deleteFile(workspace: string, relative: string): Promise<string> {
  if (secretName(relative)) throw new Error("Secret and credential files cannot be deleted by AA.");
  const target = safePath(workspace, relative);
  await rejectSymlinkPath(workspace, target);
  const stat = await fs.lstat(target);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Only regular files can be deleted.");
  await fs.unlink(target);
  return "Deleted " + relative;
}

export async function inspectProject(workspace: string): Promise<string> {
  const rootEntries = await fs.readdir(workspace, { withFileTypes: true });
  const top = rootEntries.filter(e => !ignoredNames.has(e.name) && !secretName(e.name))
    .map(e => (e.isDirectory() ? "dir " : "file ") + e.name).slice(0, 180);
  const manifests: string[] = [];
  const guidance: string[] = [];
  let visited = 0;
  async function mapPackages(directory: string, depth: number): Promise<void> {
    if (depth > 4 || visited >= 1600 || manifests.length >= 60) return;
    const entries = await fs.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (visited >= 1600 || manifests.length >= 60) break;
      if (ignoredNames.has(entry.name) || secretName(entry.name) || entry.isSymbolicLink()) continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) { await mapPackages(full, depth + 1); continue; }
      visited++;
      const relative = path.relative(workspace, full);
      if (entry.name === "package.json") {
        try {
          const pkg = JSON.parse(await fs.readFile(full, "utf8")) as { name?: string; packageManager?: string; scripts?: Record<string, string>; workspaces?: unknown };
          manifests.push(relative + " :: " + JSON.stringify({ name: pkg.name, packageManager: pkg.packageManager, scripts: pkg.scripts ?? {}, workspaces: pkg.workspaces ?? null }));
        } catch { manifests.push(relative + " :: invalid JSON"); }
      }
      if ((entry.name === "AGENTS.md" || (depth === 0 && entry.name === "README.md")) && guidance.length < 8) {
        try { guidance.push("### " + relative + "\n" + (await fs.readFile(full, "utf8")).slice(0, 5000)); } catch { /* unreadable guide */ }
      }
    }
  }
  await mapPackages(workspace, 0);
  const markers = ["pnpm-workspace.yaml", "pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lockb", "pyproject.toml", "requirements.txt", "Cargo.toml", "go.mod", "README.md", "AGENTS.md"]
    .filter(name => rootEntries.some(entry => entry.name === name));
  return [
    "ROOT FILES:", ...top,
    "PACKAGE MANIFESTS AND SCRIPTS (bounded recursive scan):", ...manifests,
    "DETECTED ROOT MARKERS:", markers.join(", ") || "none",
    "ENGINEERING GUIDANCE:", ...guidance
  ].join("\n");
}

export async function searchCode(workspace: string, query: string): Promise<string> {
  const needle = query.trim().toLowerCase();
  if (!needle || needle.length > 160) throw new Error("Search text must be between 1 and 160 characters.");
  const matches: string[] = [];
  let visited = 0;
  async function walk(directory: string): Promise<void> {
    if (matches.length >= 80 || visited >= 1200) return;
    const entries = await fs.readdir(directory, { withFileTypes: true });
    for (const entry of entries) {
      if (matches.length >= 80 || visited >= 1200) break;
      if (ignoredNames.has(entry.name) || secretName(entry.name)) continue;
      const full = path.join(directory, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) { await walk(full); continue; }
      if (!entry.isFile()) continue;
      visited++;
      try {
        const stat = await fs.stat(full);
        if (stat.size > 150000 || /\.(png|jpe?g|gif|webp|pdf|zip|gz|mp4|mov|woff2?|ttf|ico)$/i.test(entry.name)) continue;
        const data = await fs.readFile(full, "utf8");
        if (data.includes("\0")) continue;
        const lines = data.split(/\r?\n/);
        for (let i = 0; i < lines.length && matches.length < 80; i++) {
          if ((lines[i] ?? "").toLowerCase().includes(needle)) {
            matches.push(path.relative(workspace, full) + ":" + (i + 1) + ": " + (lines[i] ?? "").trim().slice(0, 240));
          }
        }
      } catch { /* unreadable or non-text files are skipped */ }
    }
  }
  await walk(workspace);
  return matches.length ? matches.join("\n") : "No matches found in " + visited + " inspected files.";
}

export async function gitStatus(workspace: string): Promise<string> {
  return git(["status", "--short", "--branch"], workspace);
}

export async function gitDiff(workspace: string): Promise<string> {
  const unstaged = await git(["diff", "--no-ext-diff", "--unified=3"], workspace);
  const staged = await git(["diff", "--cached", "--no-ext-diff", "--unified=3"], workspace);
  const combined = [staged ? "STAGED PATCH:\n" + staged : "", unstaged ? "UNSTAGED PATCH:\n" + unstaged : ""]
    .filter(Boolean).join("\n");
  return combined ? combined.slice(-24000) : "No changes.";
}

export async function commitAndPush(workspace: string, branch: string, message: string): Promise<string> {
  if (!branch.startsWith("aa/")) throw new Error("Refusing to push anything outside an aa/* task branch.");
  if (!message.trim() || message.length > 160) throw new Error("Commit message must be 1–160 characters.");
  const changed = await git(["status", "--porcelain"], workspace);
  if (!changed) return "No changes to commit.";
  const unsafe = changed.split("\n").map(line => line.slice(3).replace(/^.* -> /, "")).filter(secretName);
  if (unsafe.length) throw new Error("Refusing to commit possible secrets: " + unsafe.join(", "));
  await git(["add", "-A"], workspace);
  const stagedDiff = await git(["diff", "--cached", "--no-ext-diff", "--unified=0"], workspace);
  const secretPatterns = [
    /gh[pousr]_[A-Za-z0-9]{20,}/,
    /github_pat_[A-Za-z0-9_]{20,}/,
    /sk-(?:proj-)?[A-Za-z0-9_-]{24,}/,
    /re_[A-Za-z0-9]{20,}/,
    /AKIA[0-9A-Z]{16}/,
    /xox[baprs]-[A-Za-z0-9-]{20,}/,
    /[A-Za-z0-9_-]{24}\\.[A-Za-z0-9_-]{6}\\.[A-Za-z0-9_-]{25,}/,
    /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
    /[A-Za-z0-9_-]{24}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{25,}/
  ];
  if (secretPatterns.some(pattern => pattern.test(stagedDiff))) {
    throw new Error("Commit blocked: staged changes contain a pattern resembling a credential or private key.");
  }
  await git(["-c", "user.name=Mr. Aurevon Aurelink", "-c", "user.email=aa-bot@users.noreply.github.com", "commit", "-m", message], workspace);
  await git(["push", "-u", "origin", branch], workspace);
  return await git(["rev-parse", "--short", "HEAD"], workspace);
}

export async function createPullRequest(repository: string, branch: string, title: string, body: string): Promise<string> {
  assertAllowedRepository(repository);
  if (!branch.startsWith("aa/")) throw new Error("Only AA task branches can open pull requests.");
  const headers = {
    Authorization: "Bearer " + config.GITHUB_TOKEN,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "Content-Type": "application/json"
  };
  const baseUrl = "https://api.github.com/repos/" + repository + "/pulls";
  const existing = await fetch(baseUrl + "?state=open&head=" + encodeURIComponent(repository.split("/")[0] + ":" + branch), { headers });
  if (!existing.ok) throw new Error("GitHub pull-request lookup failed (" + existing.status + ").");
  const open = await existing.json() as Array<{ html_url: string }>;
  if (open[0]?.html_url) return "Existing pull request: " + open[0].html_url;
  const response = await fetch(baseUrl, {
    method: "POST", headers,
    body: JSON.stringify({ title: title.slice(0, 240), head: branch, base: "main", body })
  });
  const data = await response.json() as { html_url?: string; message?: string };
  if (!response.ok || !data.html_url) throw new Error("GitHub could not create pull request (" + response.status + "): " + (data.message ?? "unknown error"));
  return data.html_url;
}
