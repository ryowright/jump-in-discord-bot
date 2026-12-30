# Jump In

A Discord bot.

## Run it locally

You need Node 24 and a Discord app for development.

1. In the [Discord Developer Portal](https://discord.com/developers/applications), create an app and copy its bot token.
2. Under **Installation**, turn on **Guild Install** with the `bot` and `applications.commands` scopes, then open the install link to add the bot to a test server.
3. Set up and start the bot:

   ```bash
   nvm install
   npm install
   cp .env.example .env   # then paste in the token
   npm run register
   npm run dev
   ```

4. Type `/ping` in the test server.

Run `npm run check` before committing.

## Deploy to Railway

Use a second Discord app for production, so the development bot never shares its token.

1. Create a Railway project from this GitHub repo, deploying from `main`.
2. Add `DISCORD_TOKEN` with the production app's token. The bot has no web server, so it needs no domain or health check.
3. Turn on **Wait for CI** in the service settings.
4. Put the production token in `.env.production` on your computer and run `npm run register:prod` once, and again whenever commands change.
