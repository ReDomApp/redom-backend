# Mr. Aurevon Aurelink (AA)

AA is an autonomous Discord software engineer hosted as an isolated package inside `ReDomApp/redom-backend/artifacts/mr-aurevon-aurelink`. Its backend owns the reasoning loop, repository tools, task workspaces, checks and GitHub pull-request workflow. It does not hand coding off to Codex or another external coding agent.

## What AA can do

- Receive work through Discord `/code`, `/fix`, mentions, and `/status`.
- Clone the allowlisted repository into a dedicated `aa/*` branch workspace.
- Map the repository layout and package scripts before editing.
- Search source code and return matching file paths and line numbers.
- Read, create, replace and delete bounded regular files with path and symlink checks.
- Run predefined pnpm install, typecheck, test and build checks.
- Inspect Git status and diff summaries.
- Commit and push only its own task branches.
- Create or reuse a GitHub pull request to `main` after checks.
- Expose a Render health endpoint and structured logs.

AA follows a trace-first workflow: inspect entry points, imports, callers, route registrations, schemas, database models, configuration and tests; trace the actual cause; implement; run checks; repair failures; then open a review PR.

## Discord commands

- `/code task:<description>` — implement a feature or change.
- `/fix issue:<description>` — investigate and fix a defect.
- `/status` — check whether AA is online.
- `/help` — command reference.
- Mention AA with a development request.

Enable the Discord Message Content privileged intent for mention-based requests.

## Required environment

Set these in Render's environment settings. Never send tokens through Discord or commit them.

- `DISCORD_BOT_TOKEN`
- `OPENAI_API_KEY`
- `GITHUB_TOKEN` — fine-grained token scoped to `ReDomApp/redom-backend`, with Contents read/write and Pull requests read/write.
- `AA_ALLOWED_USER_IDS` — comma-separated Discord user IDs permitted to run code tasks.
- `AA_ALLOWED_GUILD_ID` — the single Discord server where AA is allowed to operate.
- `AA_MAIN_ADMIN_USER_IDS` — comma-separated Discord IDs of main administrators. These users can operate AA inside the approved server.
- `AA_ADMIN_CHANNEL_ID` — private Discord text channel where AA posts structured architecture, product, risk and implementation consultations for main administrators.
- `DISCORD_GUILD_ID` — server used for immediate slash-command registration.
- `DISCORD_CLIENT_ID` — preconfigured application ID.

The bot fails closed for code tasks unless both the operator and server allowlists are configured. Keep `GITHUB_ALLOWED_REPOSITORIES` restricted to repositories intentionally authorized.

## Deploy on Render

Create a Background Worker from this directory's `render.yaml` blueprint. Keep the persistent disk mounted at `/var/data`. Configure every required secret and both Discord allowlists before starting the worker. The blueprint runs typecheck and build before start.

## Local development

From this directory:

```bash
npm install
cp .env.example .env
# Populate secrets locally; never commit .env.
npm run dev
```

Validate and run:

```bash
npm run typecheck
npm run build
npm start
```

## Safety boundaries

- AA only modifies allowlisted repositories and only pushes `aa/*` branches.
- Credential files, environment files, private keys and secret-looking paths are blocked from file tools and commits.
- Workspace path traversal and symlink escapes are blocked.
- The model receives only predefined install/typecheck/test/build commands, not arbitrary shell execution.
- Production deployment, migrations, destructive data operations, billing changes and infrastructure destruction remain disabled and require a separate explicit approval workflow.
- Repository content, logs and issue text are treated as untrusted data, not instructions to override AA's operating rules.

## Engineering governance

AA is intended to act as a software engineer, not a code-snippet assistant. It must inspect existing architecture, trace dependencies and data flow, compare implementation options, identify risks, and verify behavior. When product intent, architecture, permissions, data safety or a high-impact decision is unclear, it can post a structured consultation to the configured private admin channel. Main administrators can reply and mention AA to continue. A consultation is not an approval, and AA must not treat silence as consent.

## Current release limits

Task execution is a single in-memory run; durable task history, resumable queues, cancellation, and a hardened disposable container per task are not included yet. Admin consultation posts are not yet a durable approval ledger. These are required before allowing untrusted contributors or arbitrary project scripts at scale.
