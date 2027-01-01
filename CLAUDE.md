# Jump In

A Discord bot in TypeScript, running as one Node process on Railway.

## Rules

- **Read section 5 of `docs/tech-spec.md` before changing how the bot behaves.** Those rules are binding. The spec also holds the build order, settings and data model.
- `docs/` is ignored by Git, so a fresh clone, worktree or cloud session won't have it. If the file is missing, ask for it. Don't guess the rules.
- This repo is public. Don't copy anything from `docs/` into tracked files, commit messages or pull requests.
- Build only the chunk being worked on, on its own branch.
- When a decision changes, update `docs/tech-spec.md` too.
- Never commit or print tokens. They live in `.env` files and in Railway.
- Never connect a bot to another Discord app's database. At startup it deletes data for servers its own app isn't in.

## Commands

Use Node 24 (`nvm use`).

| Command | What it does |
| :--- | :--- |
| `npm run check` | Type check, lint and test. Run it before every commit. Needs Postgres running |
| `npm run dev` | Run the development bot and restart on changes |
| `npm run db:up` / `npm run db:down` | Start or stop local Postgres (Docker) |
| `npm run db:migrate -- --name <name>` | After a schema change: create a migration, apply it and update the client |
| `npm run db:deploy` | Apply migrations. Railway runs it before each deploy |
| `npm run history` | Read the watched channels of a test server and print a count for each. Add `-- <server ID>` if the bot is in several |
| `npm run candidates` | Print the top 10 conversations and possible misses of a test server, with links instead of text. Add `-- --sample` for a made-up week, or `-- <server ID>` |
| `npm run samples` | Send the made-up chats in `src/scripts/ai-samples.ts` to the real AI and print what it says. **Costs money, so ask first.** Add `-- --repeat 3` to run each three times, or `-- --only <words in a title>` |
| `npm run time-preview` | Time the AI part of a preview on a made-up busy week. **Costs money, so ask first.** Add `-- --dry-run` to only count, for free |
| `npm run register` | Register slash commands for the app in `.env` |
| `npm run register:prod` | Same, for the app in `.env.production` |
| `npm run build`, then `npm start` | Build and run the way Railway does |

Run one test file with `npx vitest run tests/env.test.ts`.

## Folder layout

| Path | What goes there |
| :--- | :--- |
| `src/index.ts` | Startup and shutdown |
| `src/config/` | Environment variables, checked with Zod, and `settings.ts` for numbers to tune |
| `src/core/` | Ranking and other logic as plain functions, with no Discord or database calls |
| `src/ai/` | The AI's instructions, calls to Claude, and checks on its replies. Only `claude.ts` calls the AI service. No Discord calls |
| `src/logger.ts` | Pino logger. Log errors as `{ err: error }` so unsafe fields are dropped |
| `prisma/` | Database schema and migrations. Every table must cascade from `Server` |
| `src/db/` | All database queries |
| `src/generated/` | Prisma client. Generated, so don't edit or commit it |
| `src/discord/` | Discord events and messages. No ranking logic |
| `src/discord/commands/` | One file per slash command, listed in `index.ts`. Button and menu IDs start with the command's name and a colon, such as `setup:pick-role` |
| `src/scripts/` | Scripts run by hand |
| `tests/` | Vitest tests. `fake-discord.ts` builds servers and clicks with a fake network |

Prisma is pinned to version 7. Version 8 has a different schema format, commands and queries, so use the [version 7 docs](https://www.prisma.io/docs/orm/v7).

Tests never call the real AI. They use the Anthropic library with a fake network, and need no key.

Imports need the `.js` ending, even for `.ts` files.
