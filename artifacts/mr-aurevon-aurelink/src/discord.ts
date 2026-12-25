import {
  Client, GatewayIntentBits, REST, Routes, SlashCommandBuilder, Events,
  type Message, type ChatInputCommandInteraction
} from "discord.js";
import { config } from "./config.js";
import { runAgent } from "./agent.js";
import { log } from "./logger.js";

export const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]
});

const commands = [
  new SlashCommandBuilder().setName("code").setDescription("Implement a software change").addStringOption(o => o.setName("task").setDescription("What AA should implement").setRequired(true)),
  new SlashCommandBuilder().setName("fix").setDescription("Investigate and fix a bug").addStringOption(o => o.setName("issue").setDescription("Bug or error details").setRequired(true)),
  new SlashCommandBuilder().setName("status").setDescription("Check AA status"),
  new SlashCommandBuilder().setName("help").setDescription("Show AA commands")
].map(command => command.toJSON());

function authorized(userId: string, guildId: string | null): boolean {
  if (config.allowedUserIds.size > 0 && !config.allowedUserIds.has(userId)) return false;
  if (config.AA_ALLOWED_GUILD_ID && guildId !== config.AA_ALLOWED_GUILD_ID) return false;
  return true;
}

async function executeTask(prompt: string, userId: string, reply: (text: string) => Promise<unknown>): Promise<void> {
  try {
    const result = await runAgent({
      prompt, repository: config.GITHUB_DEFAULT_REPOSITORY, userId,
      onProgress: async status => { await reply("⏳ " + status); }
    });
    await reply(result.slice(0, 1900));
  } catch (error) {
    log.error("agent_task_failed", { error: error instanceof Error ? error.message : String(error) });
    await reply("AA encountered an error: " + (error instanceof Error ? error.message : "Unknown error"));
  }
}

client.once(Events.ClientReady, async ready => {
  log.info("discord_ready", { bot: ready.user.tag });
  const rest = new REST({ version: "10" }).setToken(config.DISCORD_BOT_TOKEN);
  const route = config.DISCORD_GUILD_ID
    ? Routes.applicationGuildCommands(config.DISCORD_CLIENT_ID, config.DISCORD_GUILD_ID)
    : Routes.applicationCommands(config.DISCORD_CLIENT_ID);
  await rest.put(route, { body: commands });
  log.info("slash_commands_registered", { scope: config.DISCORD_GUILD_ID ? "guild" : "global" });
});

client.on(Events.InteractionCreate, async interaction => {
  if (!interaction.isChatInputCommand()) return;
  const command = interaction as ChatInputCommandInteraction;
  if (!authorized(command.user.id, command.guildId)) {
    await command.reply({ content: "You are not authorized to operate AA.", ephemeral: true });
    return;
  }
  if (command.commandName === "status") {
    await command.reply({
      content: "AA is online. Model: " + config.OPENAI_MODEL + ". Default repository: " + config.GITHUB_DEFAULT_REPOSITORY + ". Autonomous workspace engine: enabled.",
      ephemeral: true
    });
    return;
  }
  if (command.commandName === "help") {
    await command.reply({
      content: "**Mr. Aurevon Aurelink — AA**\n/code task:<description> — implement a feature\n/fix issue:<description> — investigate and fix a bug\n/status — bot status\n\nYou can also mention AA with a development task. AA creates a task branch, edits real files, runs checks and can push the branch. Production deployments and database migrations require separate approval.",
      ephemeral: true
    });
    return;
  }
  const option = command.commandName === "fix" ? "issue" : "task";
  const task = command.options.getString(option, true);
  await command.deferReply();
  await executeTask(task, command.user.id, async text => command.editReply(text));
});

client.on(Events.MessageCreate, async (message: Message) => {
  if (message.author.bot || !message.guild || !client.user || !message.mentions.has(client.user)) return;
  if (!authorized(message.author.id, message.guildId)) {
    await message.reply("You are not authorized to operate AA.");
    return;
  }
  const task = message.content.replace(/<@!?\d+>/g, "").trim();
  if (!task) { await message.reply("Tell me what to build or fix."); return; }
  await message.reply("AA accepted the task and is inspecting the project.");
  await executeTask(task, message.author.id, async text => message.channel.send(text));
});

export async function startDiscord(): Promise<void> {
  await client.login(config.DISCORD_BOT_TOKEN);
}
