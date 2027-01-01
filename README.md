# Jump In

A Discord bot.

## Run it locally

You need Node 24, Docker and a Discord app for development. On Windows, turn on your WSL distro in Docker Desktop under **Settings > Resources > WSL Integration**.

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create an app and copy its bot token.
2. Under **Installation > Default Install Settings > Guild Install**, add the `bot` scope next to `applications.commands`. Under **Permissions**, add **View Channels** and **Read Message History**, then save. Without `bot`, the install link works but the bot never joins the server.
3. On the **Bot** page, under **Privileged Gateway Intents**, turn on **Message Content Intent**, then save. Without it, message text arrives blank.
4. Open the install link and add the bot to a test server.
5. Set up and start the bot:

   ```bash
   nvm install
   npm install
   cp .env.example .env   # then paste in the token
   npm run db:up          # starts Postgres
   npm run db:migrate     # creates the tables
   npm run register
   npm run dev
   ```

6. Type `/ping` in the test server. If it isn't listed, reload Discord with Ctrl+R. Then run `/setup` to pick the channels to watch.
7. To make previews, add an `ANTHROPIC_API_KEY` to `.env` ([how to get one](#check-what-the-ai-says)) and restart the bot. Then run `/setup` and press **See what I missed**. Each preview should cost a few cents, and a server can't spend more than $0.25 a day.

Run `npm run check` before committing. The tests need Postgres running, and use their own `jumpin_test` database.

## Check what the bot reads

After picking channels with `/setup`, run `npm run history` to read the last 7 days and print a count for each channel. It works while the bot is running. It never prints message text and saves nothing. If the bot is in several servers, it lists the command to run for each one.

## Check what the bot finds

Run `npm run candidates` to print the top 10 conversations of the last 7 days, then messages from newcomers and questions that may have gone unanswered. Each has a link that opens it in Discord. Like `npm run history`, it never prints message text and saves nothing.

If your test server is quiet, run `npm run candidates -- --sample`. It ranks the made-up chats in `src/scripts/sample-chats.ts` the same way, without Discord or the database. The numbers to tune are in `src/config/settings.ts`.

## Check what the AI says

`npm run samples` sends 20 made-up chats to Claude and prints its summary, the message it would link to, and whether it matches the expected result. The chats are in `src/scripts/ai-samples.ts` and the AI's instructions are in `src/ai/prompt.ts`. It needs no Discord connection or database.

This costs money, a few cents at most: the script stops before it spends more than $0.10. You need an API key:

1. Sign in to the [Claude Console](https://platform.claude.com/) and buy credits under **Billing**, or claim the ones that some Claude plans include.
2. Create a workspace for development and give it a low monthly spend limit.
3. On the [API keys](https://platform.claude.com/keys/api-keys) page, create a key for that workspace and copy it. It is shown only once.
4. Add it to `.env` as `ANTHROPIC_API_KEY=`.

Replies vary a little, so run `npm run samples -- --repeat 3` after changing the instructions. To run some of them, add words from a title: `npm run samples -- --only newcomer`.

The bot uses the same key for previews. Without it, the bot stays online but can't make them. The tests never need a key.

## Check how fast a preview is

A preview should take under 3 minutes. `npm run time-preview` sends a made-up busy week to the real AI and prints how long it took and what it cost. **This costs money**, and never more than $0.25. Add `-- --dry-run` to count the messages for free. It can't tell how long Discord takes to send the messages.

For a real preview, look for `Preview finished` in the bot's logs. It lists how long each step took, how many items it found and what the AI cost, and never any message text.

## Change the bot's permissions

Changing the install settings doesn't change servers the bot is already in. Open the install link again and approve it for the same server, or give the bot a role with the new permissions. Don't kick the bot first, because that deletes the server's data.

## Change the database

1. Edit `prisma/schema.prisma`. Every table must link back to `Server` with `onDelete: Cascade`, so removing the bot deletes all of a server's data.
2. Run `npm run db:migrate -- --name what_changed` and commit the new folder in `prisma/migrations`.
3. Add new tables to `fillEveryTable` in `tests/servers.test.ts`. The tests fail until you do.

## Deploy to Railway

Use a second Discord app for production, so the development bot never shares its token.

1. Create the production app and add it to a server, with the same `bot` scope, permissions and **Message Content Intent** as above.
2. Install [Railway's GitHub App](https://github.com/apps/railway-app) and give it access to this repo. Without it, pushes don't deploy.
3. In Railway, create a project from **GitHub Repo** and pick this repo from the list. Don't paste its URL, or Railway may treat it as a public template and hide **Wait for CI**.
4. Add a PostgreSQL database to the project. Leave public access off.
5. In the bot service, under **Variables**, add `DISCORD_TOKEN` with the production app's token, and `DATABASE_URL` set to `${{Postgres.DATABASE_URL}}`. Use your database service's name if it isn't `Postgres`. For previews, add `ANTHROPIC_API_KEY` too, with a separate key for production. The bot has no web server, so it needs no domain or health check.
6. Set the bot service's pre-deploy command to `npm run db:deploy --if-present`. It updates the tables before each deploy, and a failure stops the deploy.
7. In the bot service's **Variables**, add `RAILWAY_DEPLOYMENT_DRAINING_SECONDS` set to `10`. Railway otherwise stops the old copy at once during a deploy, so it can't tell an owner that their preview was interrupted.
8. Under **Settings > Source**, check that the branch is `main` and auto deploy is on, then turn on **Wait for CI**.
9. Put the production token in `.env.production` on your computer and run `npm run register:prod`. Run it again whenever commands change.

Never connect a bot to another Discord app's database. When it starts, it deletes the data of every server its own app isn't in.
