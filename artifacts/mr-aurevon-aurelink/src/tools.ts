import { spawn } from "node:child_process";
import { config } from "./config.js";
import {
  ensureWorkspace, listFiles, readFile, writeFile, deleteFile, gitStatus, gitDiff,
  commitAndPush, inspectProject, searchCode, createPullRequest
} from "./workspaces.js";

type Args = Record<string, unknown>;
type Context = {
  repository: string;
  branch: string;
  workspace?: string;
  consultAdmins?: (details: { topic: string; question: string; context: string; options: string[]; risk: string }) => Promise<string>;
};

export const agentTools = [
  { type: "function" as const, name: "open_project", description: "Clone or open an allowlisted repository on a dedicated aa/* task branch. Call before all other project tools.", strict: true, parameters: { type: "object", properties: { repository: { type: "string" }, branch: { type: "string" } }, required: ["repository", "branch"], additionalProperties: false } },
  { type: "function" as const, name: "inspect_project", description: "Understand the repository: root layout, package manager markers, workspace config and package scripts. Use immediately after opening a project.", strict: true, parameters: { type: "object", properties: {}, required: [], additionalProperties: false } },
  { type: "function" as const, name: "list_files", description: "List project files and directories. Excludes dependencies, build output, Git internals and credential files.", strict: true, parameters: { type: "object", properties: { directory: { type: "string" } }, required: ["directory"], additionalProperties: false } },
  { type: "function" as const, name: "search_code", description: "Search source files for an exact text phrase and return matching file paths and line numbers.", strict: true, parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"], additionalProperties: false } },
  { type: "function" as const, name: "read_file", description: "Read one text file from the workspace. Secret and credential files are blocked.", strict: true, parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false } },
  { type: "function" as const, name: "write_file", description: "Create or replace a text file in the workspace. Writes are confined to the task workspace.", strict: true, parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"], additionalProperties: false } },
  { type: "function" as const, name: "delete_file", description: "Delete one regular non-secret file in the workspace only when clearly required by the user task.", strict: true, parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false } },
  { type: "function" as const, name: "run_check", description: "Run predefined pnpm project checks: install, typecheck, test or build. No arbitrary shell command is exposed.", strict: true, parameters: { type: "object", properties: { check: { type: "string", enum: ["install", "typecheck", "test", "build"] } }, required: ["check"], additionalProperties: false } },
  { type: "function" as const, name: "git_status", description: "Show current Git status and modified files.", strict: true, parameters: { type: "object", properties: {}, required: [], additionalProperties: false } },
  { type: "function" as const, name: "git_diff", description: "Show a summary of staged and unstaged code changes before committing.", strict: true, parameters: { type: "object", properties: {}, required: [], additionalProperties: false } },
  { type: "function" as const, name: "git_history", description: "Inspect recent commit history for the repository or a specific relative file path to understand prior implementation decisions and regressions.", strict: true, parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false } },
  { type: "function" as const, name: "commit_and_push", description: "Commit changes and push this aa/* task branch. Secret-looking files are rejected.", strict: true, parameters: { type: "object", properties: { message: { type: "string" } }, required: ["message"], additionalProperties: false } },
  { type: "function" as const, name: "create_pull_request", description: "Create or find a GitHub pull request from the already-pushed AA task branch to main. Use only after checks and commit_and_push.", strict: true, parameters: { type: "object", properties: { title: { type: "string" }, body: { type: "string" } }, required: ["title", "body"], additionalProperties: false } },
  { type: "function" as const, name: "consult_main_admins", description: "Start an engineering discussion with the configured main administrators when architecture, product intent, risk, permissions, or an irreversible decision is unclear. This posts a structured proposal to the private admin channel; do not claim approval until an administrator responds.", strict: true, parameters: { type: "object", properties: { topic: { type: "string" }, question: { type: "string" }, context: { type: "string" }, options: { type: "array", items: { type: "string" } }, risk: { type: "string", enum: ["low", "medium", "high", "critical"] } }, required: ["topic", "question", "context", "options", "risk"], additionalProperties: false } }
];

function run(command: string, args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    // Never expose Discord, OpenAI or GitHub credentials to repository lifecycle/build scripts.
    const safeEnv: NodeJS.ProcessEnv = {};
    for (const key of ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "LANG", "LC_ALL", "SYSTEMROOT", "WINDIR", "COREPACK_HOME", "PNPM_HOME", "npm_config_cache"]) {
      if (process.env[key]) safeEnv[key] = process.env[key];
    }
    safeEnv.CI = "1";
    const child = spawn(command, args, { cwd, env: safeEnv, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", d => output += d.toString());
    child.stderr.on("data", d => output += d.toString());
    const timer = setTimeout(() => child.kill("SIGTERM"), config.MAX_COMMAND_SECONDS);
    child.on("error", e => { clearTimeout(timer); reject(e); });
    child.on("close", code => {
      clearTimeout(timer);
      const tail = output.slice(-12000);
      code === 0 ? resolve(tail || "Command completed successfully.") : reject(new Error("Command exited " + code + ":\n" + tail));
    });
  });
}

export async function executeTool(name: string, args: Args, context: Context): Promise<{ output: string; context: Context }> {
  try {
    switch (name) {
      case "consult_main_admins": {
        if (!context.consultAdmins) throw new Error("Main-admin discussion is not configured. Set AA_ADMIN_CHANNEL_ID and AA_MAIN_ADMIN_USER_IDS.");
        const options = Array.isArray(args.options) ? args.options.map(String).slice(0, 5) : [];
        const result = await context.consultAdmins({
          topic: String(args.topic).slice(0, 180),
          question: String(args.question).slice(0, 1000),
          context: String(args.context).slice(0, 3000),
          options,
          risk: String(args.risk)
        });
        return { output: result, context };
      }
      case "open_project": {
        const repository = String(args.repository), branch = String(args.branch);
        const workspace = await ensureWorkspace(repository, branch);
        return { output: "Workspace ready: " + repository + " @ " + branch, context: { repository, branch, workspace } };
      }
      case "inspect_project":
        if (!context.workspace) throw new Error("Open a project first.");
        return { output: await inspectProject(context.workspace), context };
      case "list_files":
        if (!context.workspace) throw new Error("Open a project first.");
        return { output: (await listFiles(context.workspace, String(args.directory))).join("\n") || "(empty directory)", context };
      case "search_code":
        if (!context.workspace) throw new Error("Open a project first.");
        return { output: await searchCode(context.workspace, String(args.query)), context };
      case "read_file":
        if (!context.workspace) throw new Error("Open a project first.");
        return { output: await readFile(context.workspace, String(args.path)), context };
      case "write_file":
        if (!context.workspace) throw new Error("Open a project first.");
        return { output: await writeFile(context.workspace, String(args.path), String(args.content)), context };
      case "delete_file":
        if (!context.workspace) throw new Error("Open a project first.");
        return { output: await deleteFile(context.workspace, String(args.path)), context };
      case "run_check": {
        if (!context.workspace) throw new Error("Open a project first.");
        const checks: Record<string, [string, string[]]> = {
          install: ["corepack", ["pnpm", "install", "--no-frozen-lockfile", "--ignore-scripts"]],
          typecheck: ["corepack", ["pnpm", "run", "typecheck"]],
          test: ["corepack", ["pnpm", "run", "--if-present", "test"]],
          build: ["corepack", ["pnpm", "run", "build"]]
        };
        const selected = checks[String(args.check)];
        if (!selected) throw new Error("Unsupported check.");
        return { output: await run(selected[0], selected[1], context.workspace), context };
      }
      case "git_status":
        if (!context.workspace) throw new Error("Open a project first.");
        return { output: await gitStatus(context.workspace), context };
      case "git_diff":
        if (!context.workspace) throw new Error("Open a project first.");
        return { output: await gitDiff(context.workspace), context };
      case "git_history": {
        if (!context.workspace) throw new Error("Open a project first.");
        const relative = String(args.path || "").trim();
        const historyArgs = ["log", "-12", "--date=short", "--pretty=format:%h %ad %an %s"];
        if (relative && relative !== ".") historyArgs.push("--", relative);
        return { output: await new Promise<string>((resolve, reject) => {
          const child = spawn("git", historyArgs, { cwd: context.workspace, stdio: ["ignore", "pipe", "pipe"] });
          let output = "";
          child.stdout.on("data", chunk => output += chunk.toString());
          child.stderr.on("data", chunk => output += chunk.toString());
          child.on("error", reject);
          child.on("close", code => code === 0 ? resolve(output || "No history found.") : reject(new Error(output.slice(-3000))));
        }), context };
      }
      case "commit_and_push":
        if (!context.workspace) throw new Error("Open a project first.");
        return { output: "Pushed commit " + await commitAndPush(context.workspace, context.branch, String(args.message)) + " to " + context.branch + ".", context };
      case "create_pull_request":
        if (!context.workspace) throw new Error("Open a project first.");
        return { output: "Pull request: " + await createPullRequest(context.repository, context.branch, String(args.title), String(args.body)), context };
      default: throw new Error("Unknown tool: " + name);
    }
  } catch (error) {
    return { output: "ERROR: " + (error instanceof Error ? error.message : String(error)), context };
  }
}
