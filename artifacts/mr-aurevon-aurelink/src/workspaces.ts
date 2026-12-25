import { promises as fs } from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { config } from "./config.js";

const root = path.resolve(config.AA_WORKSPACE_ROOT);
const repoPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;

function git(args: string[], cwd?: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const auth = Buffer.from("x-access-token:" + config.GITHUB_TOKEN).toString("base64");
    const child = spawn("git", args, {
      cwd,
      env: { ...process.env, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "http.extraheader", GIT_CONFIG_VALUE_0: "AUTHORIZATION: basic " + auth, GIT_TERMINAL_PROMPT: "0" },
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
  if (!/^[A-Za-z0-9._/-]{1,100}$/.test(branch) || branch.startsWith("-") || branch.includes("..")) throw new Error("Invalid branch name.");
  await fs.mkdir(root, { recursive: true });
  const workspace = path.resolve(root, repository.replace("/", "__"), branch.replaceAll("/", "__"));
  if (!workspace.startsWith(root + path.sep)) throw new Error("Workspace path escaped configured root.");
  try { await fs.access(path.join(workspace, ".git")); }
  catch {
    await fs.mkdir(path.dirname(workspace), { recursive: true });
    await git(["clone", "--filter=blob:none", "https://github.com/" + repository + ".git", workspace]);
    await git(["checkout", "-b", branch], workspace);
  }
  return workspace;
}

export function safePath(workspace: string, relative: string): string {
  if (!relative || path.isAbsolute(relative) || relative.includes("\\") || relative.includes("\0")) throw new Error("A safe relative file path is required.");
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
  return entries.filter(e => ![".git", "node_modules", ".env", "dist"].includes(e.name))
    .map(e => (e.isDirectory() ? "dir " : "file ") + path.posix.join(relative, e.name)).slice(0, 250);
}
export async function readFile(workspace: string, relative: string): Promise<string> {
  if (path.basename(relative) === ".env" || relative.includes("/.env")) throw new Error("Secret environment files cannot be read.");
  const target = safePath(workspace, relative);
  await rejectSymlinkPath(workspace, target);
  const stat = await fs.stat(target);
  if (!stat.isFile() || stat.size > 200000) throw new Error("Only regular files up to 200 KB can be read.");
  return fs.readFile(target, "utf8");
}
export async function writeFile(workspace: string, relative: string, content: string): Promise<string> {
  if (content.length > 200000) throw new Error("File exceeds the 200 KB write limit.");
  if (path.basename(relative) === ".env" || relative.includes("/.env") || relative.endsWith(".pem") || relative.endsWith(".key")) throw new Error("Writing secret/key files is blocked.");
  const target = safePath(workspace, relative);
  await rejectSymlinkPath(workspace, target);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await rejectSymlinkPath(workspace, target);
  await fs.writeFile(target, content, { encoding: "utf8", mode: 0o600 });
  return "Wrote " + relative + " (" + Buffer.byteLength(content) + " bytes)";
}
export async function deleteFile(workspace: string, relative: string): Promise<string> {
  const target = safePath(workspace, relative);
  await rejectSymlinkPath(workspace, target);
  const stat = await fs.lstat(target);
  if (!stat.isFile() || stat.isSymbolicLink()) throw new Error("Only regular files can be deleted.");
  await fs.unlink(target);
  return "Deleted " + relative;
}
export async function gitStatus(workspace: string): Promise<string> {
  return git(["status", "--short", "--branch"], workspace);
}
export async function commitAndPush(workspace: string, branch: string, message: string): Promise<string> {
  if (!message.trim() || message.length > 160) throw new Error("Commit message must be 1–160 characters.");
  await git(["add", "-A"], workspace);
  if (!(await git(["status", "--porcelain"], workspace))) return "No changes to commit.";
  await git(["-c", "user.name=Mr. Aurevon Aurelink", "-c", "user.email=aa-bot@users.noreply.github.com", "commit", "-m", message], workspace);
  await git(["push", "-u", "origin", branch], workspace);
  return await git(["rev-parse", "--short", "HEAD"], workspace);
}
