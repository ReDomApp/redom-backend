import OpenAI from "openai";
import { config } from "./config.js";
import { agentTools, executeTool } from "./tools.js";
import { log } from "./logger.js";

const openai = new OpenAI({ apiKey: config.OPENAI_API_KEY });
const instructions = `You are Mr. Aurevon Aurelink (AA), an autonomous software engineering bot.
You must perform real repository work using the tools, not merely return code snippets. Inspect before editing, preserve existing architecture, keep changes scoped, run checks, inspect failures and fix them where possible.
Open the configured allowlisted repository on a fresh task branch before file operations. Never push directly to main. Never claim an action succeeded unless its tool confirms it.
Never read or write .env, secrets, private keys, credentials or production data. Never disclose secrets in Discord.
Only predefined package install, typecheck, test and build commands are available. Do not invent terminal access.
Commit and push a task branch only after implementation and relevant checks. Report changed files, checks, exact failures and branch status.
Do not perform production deployments, database migrations, destructive data changes, billing operations or infrastructure destruction. Those require a separate human approval workflow.`;

type Request = { prompt: string; repository: string; userId: string; onProgress?: (message: string) => Promise<void> };
export async function runAgent(request: Request): Promise<string> {
  const slug = request.prompt.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "task";
  const branch = "aa/" + slug + "-" + request.userId.slice(-5) + "-" + Date.now().toString(36);
  let context: { repository: string; branch: string; workspace?: string } = { repository: request.repository, branch };
  let input: any[] = [{ role: "user", content: "Repository: " + request.repository + "\nTask: " + request.prompt + "\nImplement this directly. Start by opening the repository on branch " + branch + "." }];
  for (let step = 0; step < config.MAX_AGENT_STEPS; step++) {
    const response = await openai.responses.create({
      model: config.OPENAI_MODEL,
      instructions,
      input,
      tools: agentTools,
      parallel_tool_calls: false,
      store: false
    });
    input = [...input, ...response.output];
    const calls = response.output.filter((item: any) => item.type === "function_call") as Array<any>;
    if (!calls.length) return response.output_text || "The model returned no final text.";
    for (const call of calls) {
      let args: Record<string, unknown>;
      try { args = JSON.parse(call.arguments) as Record<string, unknown>; } catch { args = {}; }
      await request.onProgress?.("AA is executing " + call.name + " (step " + (step + 1) + ").");
      const result = await executeTool(call.name, args, context);
      context = result.context;
      log.info("agent_tool_completed", { tool: call.name, success: !result.output.startsWith("ERROR:"), repository: context.repository, branch: context.branch });
      input.push({ type: "function_call_output", call_id: call.call_id, output: result.output });
    }
  }
  return "Stopped at the configured limit of " + config.MAX_AGENT_STEPS + " tool steps. Task branch: " + branch + ". Ask AA to continue after checking the branch.";
}
