# Jump In

A Discord bot.

## Run it locally

You need Node 24 and a Discord app for development.

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create an app and copy its bot token.
2. Under **Installation > Default Install Settings > Guild Install**, add the `bot` scope next to `applications.commands` and save. Without `bot`, the install link works but the bot never joins the server.
3. Open the install link and add the bot to a test server.
4. Set up and start the bot:

   ```bash
   nvm install
   npm install
   cp .env.example .env   # then paste in the token
   npm run register
   npm run dev
   ```

5. Type `/ping` in the test server. If it isn't listed, reload Discord with Ctrl+R.

Run `npm run check` before committing.

## Deploy to Railway

Use a second Discord app for production, so the development bot never shares its token.

1. Create the production app and add it to a server, with the same `bot` scope as above.
2. Install [Railway's GitHub App](https://github.com/apps/railway-app) and give it access to this repo. Without it, pushes don't deploy.
3. In Railway, create a project from **GitHub Repo** and pick this repo from the list. Don't paste its URL, or Railway may treat it as a public template and hide **Wait for CI**.
4. Under **Variables**, add `DISCORD_TOKEN` with the production app's token. The bot has no web server, so it needs no domain or health check.
5. Under **Settings > Source**, check that the branch is `main` and auto deploy is on, then turn on **Wait for CI**.
6. Put the production token in `.env.production` on your computer and run `npm run register:prod`. Run it again whenever commands change.
