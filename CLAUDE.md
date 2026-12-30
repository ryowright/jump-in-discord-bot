# Jump In

A Discord bot in TypeScript, running as one Node process on Railway.

## Rules

- **Read section 5 of `docs/tech-spec.md` before changing how the bot behaves.** Those rules are binding. The spec also holds the build order, settings and data model.
- `docs/` is ignored by Git, so a fresh clone, worktree or cloud session won't have it. If the file is missing, ask for it. Don't guess the rules.
- This repo is public. Don't copy anything from `docs/` into tracked files, commit messages or pull requests.
- Build only the chunk being worked on, on its own branch.
- When a decision changes, update `docs/tech-spec.md` too.
- Never commit or print tokens. They live in `.env` files and in Railway.

## Commands

Use Node 24 (`nvm use`).

| Command | What it does |
| :--- | :--- |
| `npm run check` | Type check, lint and test. Run it before every commit |
| `npm run dev` | Run the development bot and restart on changes |
| `npm run register` | Register slash commands for the app in `.env` |
| `npm run register:prod` | Same, for the app in `.env.production` |
| `npm run build`, then `npm start` | Build and run the way Railway does |

Run one test file with `npx vitest run tests/env.test.ts`.

## Folder layout

| Path | What goes there |
| :--- | :--- |
| `src/index.ts` | Startup and shutdown |
| `src/config/` | Environment variables, checked with Zod |
| `src/logger.ts` | Pino logger. Log errors as `{ err: error }` so unsafe fields are dropped |
| `src/discord/` | Discord events and messages. No ranking logic |
| `src/discord/commands/` | One file per slash command, listed in `index.ts` |
| `src/scripts/` | Scripts run by hand |
| `tests/` | Vitest tests |

Imports need the `.js` ending, even for `.ts` files.
