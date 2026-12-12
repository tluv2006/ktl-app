<p align="center"><img src="public/img/banner.webp" alt="KTL Magic: The Gathering League" width="100%"></p>

# KTL Commander League app

The site, API and Discord bot for the KTL Gaming Commander league and the Alaska tournament week (Dec 26 2026 to Jan 1 2027).
Live at **https://ktl.gridconnectllc.com**.

Screenshots were taken from this code with sample battles; card images come from Scryfall.

## What's in it

| Part | Folder | What it does |
|---|---|---|
| Site | `src/`, `public/`, `index.html` | React 18 + Vite + Tailwind/daisyUI single-page app: schedule, rules, brackets, standings, cash shop, vault, decks, spin wheel, life counter with slab battles, gambit and mode dice. |
| API | `api/` | One Lambda behind API Gateway (HTTP API, Cognito JWT). Shop points and purchases, account links, decks from Discord, slab battles and the vault. `api/battles.js` holds the battle and vault logic, shared with the bot. |
| Discord bot | `bot/` | Lambda behind a Function URL (Ed25519-verified). `/battle start` and `/battle winner`, `[[card]]` slab entries in #slab-entry and vault entries in #vaults (checked every minute), result announcements in #battle-request, `/vault` commands and trade requests in #requests and #trades. |
| Player vaults | `api/playervault.js` | Shared by the API and the bot. Own DynamoDB table (point-in-time recovery on, kept if the stack is deleted); each player's cards are in their own partition and the API only reads the signed-in player's. Tests: `test/vaults/`. |
| Deck watcher | `watcher/` | Hourly Lambda that reads the Discord decks forum and adds new Moxfield decks to the site. |
| Discord sign-in bridge | `bridge/` | Small OIDC shim so Cognito can sign people in with Discord. |
| Infrastructure | `infra/template.yaml` | CloudFormation for everything: S3 + CloudFront (+ WAF), Cognito, DynamoDB, the Lambdas, schedules, custom domain, budget alert. |

All data lives in one DynamoDB table with pod-scoped keys (`pk = POD#<pod>`), so more pods can be added later without mixing data.

## Screenshots

| | |
|---|---|
| **Home** with the live countdown<br><img src="docs/screenshots/home.webp" width="420"> | **Life Counter** with a slab battle locked in from Discord<br><img src="docs/screenshots/life-slab-battle.webp" width="420"> |
| **Slab reveal**: the card back floats in space<br><img src="docs/screenshots/reveal-float.webp" width="420"> | ...then spins and pops with fireworks<br><img src="docs/screenshots/reveal.webp" width="420"> |
| **The Vault**: slabs up for grabs, entered from Discord<br><img src="docs/screenshots/vault.webp" width="420"> | **Decks** as Magic cards with color pips and art<br><img src="docs/screenshots/decks.webp" width="420"> |
| **Spin Wheel** with commander art<br><img src="docs/screenshots/wheel.webp" width="420"> | **Cash Shop** prize tiles<br><img src="docs/screenshots/shop.webp" width="420"> |
| **Standings** podium<br><img src="docs/screenshots/standings.webp" width="420"> | **Mode Dice**<br><img src="docs/screenshots/mode-dice.webp" width="420"> |

On a phone, with the bottom tab bar:

<p><img src="docs/screenshots/phone-home.webp" width="260"> <img src="docs/screenshots/phone-decks.webp" width="260"></p>

The Discord bot in #battle-request and #slab-entry (mockup built from the bot's real messages):

<img src="docs/screenshots/discord-bot.webp" width="520">

## Brand

| Banner | Logo | Wordmark | Icon |
|---|---|---|---|
| <img src="docs/brand/banner.png" width="300"> | <img src="docs/brand/logo-arcane.png" width="150"> | <img src="docs/brand/wordmark-ktl.png" width="70"> | <img src="docs/brand/icon-d20.png" width="70"> |

Full-size originals are in `docs/brand/`. The site uses trimmed web versions from `public/img/` (banner, transparent logo, wordmark used as the site icon).

## How to use it

### Discord bot commands

| Where | Command or post | Who | What happens |
|---|---|---|---|
| #battle-request | `/battle start player1:@a player2:@b [player3 … player6] [title:"Name"]` | Anyone | Starts a slab battle with 2 to 6 Discord members (no bots). The line-up is locked in on the site's Life Counter page. |
| #battle-request | `/battle winner player:@name` | Tluv (admin) only | Declares the winner of the running battle. Only that player can then press **Reveal** on the site. |
| #slab-entry | `[[Card Name]]` | Anyone | Within a minute the bot replies with the card and a menu of printings. |
| #slab-entry | `[[Card Name\|SET\|number]]`, for example `[[Forest\|EOE\|371]]` | Anyone | Same, but jumps straight to that exact printing. |
| #slab-entry | Buttons on the bot reply: **Add Nonfoil**, **Add Foil** (or other finishes), **Not mine** | Only the person who posted | Confirms the printing and finish you own and adds the slab to the vault under your name, or cancels. |
| #vaults | `[[Card Name]]`, `[[2x Card Name]]`, `[[Card\|SET\|number]]` | Anyone | Adds the card to **your own** vault (pick printing and finish; only you can confirm). New cards start with trade off. |
| Any channel | `/vault show` · `/vault dm` | You | Your vault, privately, or the full list in your DMs. |
| Any channel | `/vault trade card:<pick> [on:false]` · `/vault remove card:<pick>` | You | Put a card up for trade (posts in #trades) or take it off; remove a card. The card list autocompletes from your vault. |
| Any channel | `/vault player user:@name` · `/vault trades` | Anyone | What a player has up for trade; your open trades. |
| #requests | **Accept** / **Decline** on a trade request | Only the card's owner | Requests (with the requester's name and Discord) arrive here and by DM. After accepting, both press **Mark done** once you have swapped. |

The bot also posts in #battle-request when a winner reveals their slab, and its pinned how-to messages in each channel come from `bot/guides.json`.

### A slab battle, start to finish

1. Players post slabs they are willing to give in **#slab-entry** with `[[Card]]` and confirm the printing and finish. They show up on the site's **Vault** page.
2. Someone runs **`/battle start`** in **#battle-request** with 2 to 6 players. The battle appears, locked, on the **Life Counter** page.
3. Play the game on the Life Counter.
4. Tluv declares the winner with **`/battle winner`** (or **Declare winner** on the site).
5. The winner signs in with Discord and presses **Reveal**: the card back floats, spins and flips to show a random slab from the vault, with fireworks.

### A player trade, start to finish

1. Players build their vault: **My Vault** on the site (import a ManaBox or Moxfield CSV, a Moxfield deck link, or add one card), or `[[Card]]` in **#vaults**. Only the owner can see their vault.
2. The owner flips cards to **Up for trade** (site toggle or `/vault trade`). They appear on the site's **Trades** board with the owner's name, and #trades gets a post.
3. Another player presses **Request trade** and offers one card from their vault, league points, or cash (cash is only recorded). The owner gets it in **#requests** and by DM.
4. The owner accepts or declines (site or Discord). After meeting up and swapping, **both** press **Mark done**: the cards move between the two vaults and points move between balances (two shop records). #trades announces it.
5. Limits: 10 requests a day, one open request per card, requests expire after 7 days, notes up to 300 characters.

### On the site

- **Sign in** with Discord (top right). Your Discord name and avatar are used.
- **My Vault / Trades:** your private collection and the trade board (Discord sign-in needed). **Prize Vault** is the slab pool for battles.
- **Cash Shop:** spend your own league points. Admin can buy for a player, refund and open or close the shop.
- **Decks / Spin Wheel / Dice:** browse the pod's decks (new Moxfield links in the Discord decks forum are picked up every hour), spin for a random commander, roll gambit and mode dice.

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
| `infra/setup-discord-bot.ps1` | Set up or update the Discord bot and deck watcher (asks for server and channel IDs, the app public key and the bot token, hidden). Registers `/battle` and `/vault` and posts the channel how-tos (`-GuideFor vaults,requests,trades` posts only those). |

Site-only changes: `npm run build`, then sync `dist/` to the site bucket and invalidate CloudFront (see `infra/deploy.ps1`).

## Secrets

None are in this repo. The Discord bot token, the Discord client secret, the bridge secret and the bridge signing key are kept in AWS (SSM Parameter Store SecureStrings or NoEcho stack parameters) and are typed in hidden when a script asks. `public/config.json` only holds public IDs that the live site serves anyway.

## Card data

Card names, images and color identity come from [Scryfall](https://scryfall.com). Card art is by the credited artists. KTL Gaming is an unofficial fan project, not affiliated with Wizards of the Coast.
