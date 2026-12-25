import { spawn } from "node:child_process";
import { config } from "./config.js";
import { ensureWorkspace, listFiles, readFile, writeFile, deleteFile, gitStatus, commitAndPush } from "./workspaces.js";

type Args = Record<string, unknown>;
type Context = { repository: string; branch: string; workspace?: string };

export const agentTools = [
  { type: "function" as const, name: "open_project", description: "Clone or open an allowlisted repository on a dedicated task branch. Call before file operations.", strict: true, parameters: { type: "object", properties: { repository: { type: "string" }, branch: { type: "string" } }, required: ["repository", "branch"], additionalProperties: false } },
  { type: "function" as const, name: "list_files", description: "List project files. Excludes dependencies, Git internals, build output and secret files.", strict: true, parameters: { type: "object", properties: { directory: { type: "string" } }, required: ["directory"], additionalProperties: false } },
  { type: "function" as const, name: "read_file", description: "Read one text file from the workspace. Secret files are blocked.", strict: true, parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false } },
  { type: "function" as const, name: "write_file", description: "Create or replace a text file in the workspace.", strict: true, parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"], additionalProperties: false } },
  { type: "function" as const, name: "delete_file", description: "Delete one regular file in the workspace. Only do this when clearly required by the user task.", strict: true, parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"], additionalProperties: false } },
  { type: "function" as const, name: "run_check", description: "Run a predefined project command: install, typecheck, test or build. No arbitrary shell is exposed.", strict: true, parameters: { type: "object", properties: { check: { type: "string", enum: ["install", "typecheck", "test", "build"] } }, required: ["check"], additionalProperties: false } },
  { type: "function" as const, name: "git_status", description: "Show current Git status and modified files.", strict: true, parameters: { type: "object", properties: {}, required: [], additionalProperties: false } },
  { type: "function" as const, name: "commit_and_push", description: "Commit changes and push this task branch. Never push to main or include secrets.", strict: true, parameters: { type: "object", properties: { message: { type: "string" } }, required: ["message"], additionalProperties: false } }
];

function run(command: string, args: string[], cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, env: { ...process.env, CI: "1" }, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", d => output += d.toString());
    child.stderr.on("data", d => output += d.toString());
    const timer = setTimeout(() => child.kill("SIGTERM"), config.MAX_COMMAND_SECONDS);
    child.on("error", e => { clearTimeout(timer); reject(e); });
    child.on("close", code => {
      clearTimeout(timer);
      const tail = output.slice(-10000);
      code === 0 ? resolve(tail || "Command completed successfully.") : reject(new Error("Command exited " + code + ":\n" + tail));
    });
  });
}

export async function executeTool(name: string, args: Args, context: Context): Promise<{ output: string; context: Context }> {
  try {
    switch (name) {
      case "open_project": {
        const repository = String(args.repository), branch = String(args.branch);
        const workspace = await ensureWorkspace(repository, branch);
        return { output: "Workspace ready: " + repository + " @ " + branch, context: { repository, branch, workspace } };
      }
      case "list_files":
        if (!context.workspace) throw new Error("Open a project first.");
        return { output: (await listFiles(context.workspace, String(args.directory))).join("\n") || "(empty directory)", context };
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
      case "commit_and_push":
        if (!context.workspace) throw new Error("Open a project first.");
        return { output: "Pushed commit " + await commitAndPush(context.workspace, context.branch, String(args.message)) + " to " + context.branch + ". Open a pull request for review.", context };
      default: throw new Error("Unknown tool: " + name);
    }
  } catch (error) {
    return { output: "ERROR: " + (error instanceof Error ? error.message : String(error)), context };
  }
}
