import "dotenv/config";
import { z } from "zod";

const schema = z.object({
  DISCORD_BOT_TOKEN: z.string().min(1),
  DISCORD_CLIENT_ID: z.string().min(1),
  DISCORD_GUILD_ID: z.string().optional().default(""),
  OPENAI_API_KEY: z.string().min(1),
  OPENAI_MODEL: z.string().default("gpt-6.3-astra"),
  GITHUB_TOKEN: z.string().min(1),
  GITHUB_DEFAULT_REPOSITORY: z.string().default("ReDomApp/redom-backend"),
  GITHUB_ALLOWED_REPOSITORIES: z.string().default("ReDomApp/redom-backend"),
  AA_WORKSPACE_ROOT: z.string().default("/var/data/aa-workspaces"),
  AA_ALLOWED_USER_IDS: z.string().default(""),
  AA_ALLOWED_GUILD_ID: z.string().default(""),
  AA_MAIN_ADMIN_USER_IDS: z.string().default(""),
  AA_ADMIN_CHANNEL_ID: z.string().default(""),
  PORT: z.coerce.number().int().positive().default(10000),
  LOG_LEVEL: z.string().default("info"),
  MAX_AGENT_STEPS: z.coerce.number().int().min(1).max(60).default(36),
  MAX_COMMAND_SECONDS: z.coerce.number().int().min(1000).max(600000).default(180000)
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("AA configuration error:", parsed.error.flatten().fieldErrors);
  throw new Error("Missing or invalid environment configuration. Check .env.example.");
}
const env = parsed.data;
export const config = {
  ...env,
  allowedRepositories: new Set(env.GITHUB_ALLOWED_REPOSITORIES.split(",").map(x => x.trim()).filter(Boolean)),
  allowedUserIds: new Set(env.AA_ALLOWED_USER_IDS.split(",").map(x => x.trim()).filter(Boolean)),
  mainAdminUserIds: new Set(env.AA_MAIN_ADMIN_USER_IDS.split(",").map(x => x.trim()).filter(Boolean))
};
