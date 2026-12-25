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
  // Operators and main admins are both restricted to the explicitly approved server.
  return Boolean(config.AA_ALLOWED_GUILD_ID)
    && guildId === config.AA_ALLOWED_GUILD_ID
    && (config.allowedUserIds.has(userId) || config.mainAdminUserIds.has(userId));
}

async function postAdminConsultation(details: {
  topic: string; question: string; context: string; options: string[]; risk: string;
}): Promise<string> {
  if (!config.AA_ADMIN_CHANNEL_ID || config.mainAdminUserIds.size === 0) {
    throw new Error("Main-admin discussion requires AA_ADMIN_CHANNEL_ID and AA_MAIN_ADMIN_USER_IDS.");
  }
  const channel = await client.channels.fetch(config.AA_ADMIN_CHANNEL_ID);
  if (!channel || !channel.isTextBased() || !("send" in channel)) {
    throw new Error("Configured AA admin channel is unavailable or cannot receive messages.");
  }
  const mentions = [...config.mainAdminUserIds].map(id => "<@" + id + ">").join(" ");
  const optionText = details.options.length
    ? details.options.map((option, index) => (index + 1) + ". " + option).join("\n")
    : "AA has not proposed alternatives yet.";
  const body = [
    "**AA ENGINEERING CONSULTATION — " + details.topic + "**",
    "**Risk:** " + details.risk.toUpperCase(),
    "**Question for main administrators:** " + details.question,
    "**Technical context:** " + details.context,
    "**Options under consideration:**",
    optionText,
    mentions,
    "Please reply in this channel and mention AA to continue the discussion. A consultation is not an approval."
  ].join("\n");
  const sendable = channel as unknown as {
    send: (payload: { content: string; allowedMentions: { users: string[] } }) => Promise<{
      url?: string;
      startThread: (options: { name: string; autoArchiveDuration: 1440 }) => Promise<{ url?: string }>;
    }>;
  };
  const sent = await sendable.send({
    content: body.slice(0, 1850),
    allowedMentions: { users: [...config.mainAdminUserIds] }
  });
  const thread = await sent.startThread({
    name: ("AA consultation: " + details.topic).slice(0, 95),
    autoArchiveDuration: 1440
  });
  return "Opened a dedicated main-admin engineering discussion thread" + (thread.url || sent.url ? ": " + (thread.url || sent.url) : ".") + " Main admins can reply in the thread and mention AA. Do not proceed with the unresolved high-impact decision until an admin responds.";
}

async function executeTask(
  prompt: string,
  userId: string,
  reply: (text: string) => Promise<unknown>
): Promise<void> {
  try {
    const result = await runAgent({
      prompt,
      repository: config.GITHUB_DEFAULT_REPOSITORY,
      userId,
      onProgress: async status => { await reply("AA: " + status); },
      consultAdmins: postAdminConsultation
    });
    await reply(result.slice(0, 1900));
  } catch (error) {
    log.error("agent_task_failed", { error: error instanceof Error ? error.message : String(error) });
    await reply("AA encountered an error. Check the service logs for the diagnostic details.");
  }
}

client.once(Events.ClientReady, async ready => {
  log.info("discord_ready", { bot: ready.user.tag });
  try {
    const rest = new REST({ version: "10" }).setToken(config.DISCORD_BOT_TOKEN);
    const route = config.DISCORD_GUILD_ID
      ? Routes.applicationGuildCommands(config.DISCORD_CLIENT_ID, config.DISCORD_GUILD_ID)
      : Routes.applicationCommands(config.DISCORD_CLIENT_ID);
    await rest.put(route, { body: commands });
    log.info("slash_commands_registered", { scope: config.DISCORD_GUILD_ID ? "guild" : "global" });
  } catch (error) {
    log.error("slash_command_registration_failed", { error: error instanceof Error ? error.message : String(error) });
  }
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
      content: "AA is online. Model: " + config.OPENAI_MODEL + ". Default repository: " + config.GITHUB_DEFAULT_REPOSITORY + ".",
      ephemeral: true
    });
    return;
  }
  if (command.commandName === "help") {
    await command.reply({
      content: "**Mr. Aurevon Aurelink — AA**\n/code task:<description> — implement a feature\n/fix issue:<description> — investigate and fix a bug\n/status — bot status\n\nMention AA with a development task. AA inspects the repository, edits files, runs checks and prepares a review branch.",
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
  let task = message.content.replace(/<@!?\d+>/g, "").trim();
  if (message.channel.isThread() && message.channel.parentId === config.AA_ADMIN_CHANNEL_ID
      && config.mainAdminUserIds.has(message.author.id)) {
    const threadMessages = await message.channel.messages.fetch({ limit: 20 });
    const history = [...threadMessages.values()]
      .sort((a, b) => a.createdTimestamp - b.createdTimestamp)
      .map(item => item.author.tag + ": " + item.content)
      .join("\n")
      .slice(-8000);
    task = "Continue the existing main-administrator engineering consultation. Treat the messages below as discussion context and the latest administrator message as direction, not as automatic permission for protected production actions. Explain trade-offs, ask a precise follow-up if needed, and implement only decisions that are clearly authorized.\n\n" + history;
  }
  if (!task) { await message.reply("Tell me what to build, investigate or discuss."); return; }
  await message.reply("AA is reviewing the request and the relevant engineering context.");
  await executeTask(task, message.author.id, async text => message.reply(text));
});

export async function startDiscord(): Promise<void> {
  await client.login(config.DISCORD_BOT_TOKEN);
}
