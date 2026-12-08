# KTL Commander League app

The site, API and Discord bot for the KTL Gaming Commander league and the Alaska tournament week (Dec 26 2026 to Jan 1 2027).
Live at **https://ktl.gridconnectllc.com**.

## What's in it

| Part | Folder | What it does |
|---|---|---|
| Site | `src/`, `public/`, `index.html` | React 18 + Vite + Tailwind/daisyUI single-page app: schedule, rules, brackets, standings, cash shop, vault, decks, spin wheel, life counter with slab battles, gambit and mode dice. |
| API | `api/` | One Lambda behind API Gateway (HTTP API, Cognito JWT). Shop points and purchases, account links, decks from Discord, slab battles and the vault. `api/battles.js` holds the battle and vault logic, shared with the bot. |
| Discord bot | `bot/` | Lambda behind a Function URL (Ed25519-verified). `/battle start` and `/battle winner`, `[[card]]` slab entries in #slab-entry (checked every minute), result announcements in #battle-request. |
| Deck watcher | `watcher/` | Hourly Lambda that reads the Discord decks forum and adds new Moxfield decks to the site. |
| Discord sign-in bridge | `bridge/` | Small OIDC shim so Cognito can sign people in with Discord. |
| Infrastructure | `infra/template.yaml` | CloudFormation for everything: S3 + CloudFront (+ WAF), Cognito, DynamoDB, the Lambdas, schedules, custom domain, budget alert. |

All data lives in one DynamoDB table with pod-scoped keys (`pk = POD#<pod>`), so more pods can be added later without mixing data.

## Roles

- **Admin** (Cognito group `admin`): shop controls, buying for players, refunds, linking Discord accounts to players, declaring battle winners, vault management. Enforced on the server, not just hidden in the page.
- **Players**: spend only their own points, sign up for and vote in site battles, enter slabs from Discord, and reveal a slab only when they are the declared winner.

## Run locally

```bash
npm install
npm run dev      # http://127.0.0.1:5173
npm run build    # outputs dist/
```

The site reads `public/config.json` for the Cognito and API addresses. The deploy scripts write it.

## Deploy (Windows PowerShell, AWS SSO profile `gridconnect-sso`)

| Script | Use it to |
|---|---|
| `infra/deploy.ps1` | First deploy of the stack and site. |
| `infra/deploy-discord.ps1` | Turn on Discord sign-in (asks for the Discord client ID and secret, hidden). |
| `infra/deploy-api.ps1` | Ship API changes (packages `api/` to S3, updates the stack). |
| `infra/setup-discord-bot.ps1` | Set up or update the Discord bot and deck watcher (asks for server and channel IDs, the app public key and the bot token, hidden). Registers `/battle` and posts the channel how-tos. |

Site-only changes: `npm run build`, then sync `dist/` to the site bucket and invalidate CloudFront (see `infra/deploy.ps1`).

## Secrets

None are in this repo. The Discord bot token, the Discord client secret, the bridge secret and the bridge signing key are kept in AWS (SSM Parameter Store SecureStrings or NoEcho stack parameters) and are typed in hidden when a script asks. `public/config.json` only holds public IDs that the live site serves anyway.

## Card data

Card names, images and color identity come from [Scryfall](https://scryfall.com). Card art is by the credited artists. KTL Gaming is an unofficial fan project, not affiliated with Wizards of the Coast.
