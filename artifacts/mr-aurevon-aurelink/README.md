# Mr. Aurevon Aurelink (AA)

Autonomous Discord software-engineering bot, installed as an isolated package inside `ReDomApp/redom-backend`.

## Implemented foundation

- Discord.js bot with slash commands and mention handling.
- OpenAI Responses API reasoning with an application-owned function-calling loop.
- Allowlisted GitHub repository cloning into isolated per-task Git branches.
- Real file listing, reading, writing, replacement and deletion.
- Predefined dependency installation, typecheck, test and build commands.
- Git status, task-branch commits and pushes.
- HTTP health endpoint at `/health`.
- Structured logs with secret-field redaction.
- Render worker blueprint and persistent disk configuration.

AA's backend owns the engineering tools and execution loop. The model proposes tool calls; AA validates and executes them. It does not delegate coding to Codex or another external coding agent.

## Commands

- `/code task:<description>`
- `/fix issue:<description>`
- `/status`
- `/help`
- Mention the bot with a development task.

## Local setup

From this directory:

```bash
npm install
cp .env.example .env
# Fill the secrets locally. Never commit .env.
npm run dev
```

Build:

```bash
npm run typecheck
npm run build
npm start
```

## Required secrets

- `DISCORD_BOT_TOKEN`
- `OPENAI_API_KEY`
- `GITHUB_TOKEN` (fine-grained token with Contents read/write access to the authorized repository)

See `.env.example` for all settings.

## GitHub scope

By default AA can modify only `ReDomApp/redom-backend`, and only on task branches named `aa/*`. Add repositories to `GITHUB_ALLOWED_REPOSITORIES` only when intentionally authorizing them.

## Render deployment

Create a Render Background Worker using this directory's `render.yaml` blueprint. Configure the three secrets in Render's environment settings. Keep the persistent disk mounted at `/var/data` so cloned workspaces survive restarts.

Set `DISCORD_GUILD_ID` during initial setup for immediate guild-only slash command registration. If omitted, commands are registered globally and may take time to propagate.

## Security boundaries

- Configure `AA_ALLOWED_USER_IDS` and `AA_ALLOWED_GUILD_ID` to restrict who can run development tasks.
- Never place API keys or bot tokens in Discord, source code, commits or logs.
- AA blocks access to `.env`, private keys and credential files.
- File writes are confined to the task workspace; path traversal is blocked.
- Only allowlisted repositories can be cloned.
- Terminal access is limited to predefined package-manager checks; arbitrary shell execution is not exposed to the model.
- AA never pushes directly to `main`.
- Production deployment, database migrations, destructive data operations and infrastructure changes are not enabled in this initial release.

## Release boundary

This is the first deployable foundation. AA can create task branches, inspect and change repository files, run the available checks, and push a branch. Pull-request creation, durable task history, queueing, cancellation and human-approved deployment workflows remain follow-on work.
