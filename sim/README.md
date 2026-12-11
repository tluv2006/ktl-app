# KTL Deck Lab (local simulator)

Playtest Commander decks from Moxfield, ManaBox and the KTL site, and play them against Forge's AI. It runs on the homelab (Docker on Proxmox) for now; the plan is to fold it into ktl.gridconnectllc.com later.

| Part | What it does |
|---|---|
| **Deck Lab** (`web/`, `server/`) | Import decks, see opening-hand odds and the mana curve, and goldfish them in a Moxfield-style playtester. Port 8088. |
| **Forge screen** (`docker/Dockerfile.forge-gui`) | The real [Forge](https://github.com/Card-Forge/forge) desktop app in your browser (noVNC). Full rules and AI opponents. Port 5800. |
| **AI vs AI runs** | Forge's headless `sim` mode plays 2 to 6 of your decks against each other and reports win rates, average and fastest winning round, and the game logs. |

<img src="../docs/screenshots/deck-lab-playtest.webp" width="720">

| Decks and hand odds | AI vs AI results |
|---|---|
| <img src="../docs/screenshots/deck-lab-decks.webp" width="360"> | <img src="../docs/screenshots/deck-lab-forge.webp" width="360"> |

Screenshots are from the test run, which used stand-in card images.

## Install on the homelab

Run these in the shell of the VM or LXC that runs Docker. In the Proxmox web UI, select that machine, then **Console**.

```bash
git clone -b deck-lab https://github.com/tluv2006/ktl-app.git   # private repo: sign in with your GitHub user and a personal access token
cd ktl-app/sim
./install.sh --test
```

`install.sh` does four things:
- Downloads the latest Forge release into a Docker volume.
- Builds both images and starts them.
- Prints the two addresses.
- With `--test`, imports two tiny decks and has Forge play one real game, as a check that everything works end to end.

**To update later:**

```bash
cd ktl-app && git pull && cd sim && ./install.sh
```

**Settings** go in `sim/docker/.env`; see `.env.example` for the ports, a password for the Forge screen, the "Open Forge" link and memory.

## Using it

1. **Decks tab:** paste a list or upload a ManaBox CSV/TXT, paste a Moxfield link, or import a deck straight from the KTL site's deck list. Tick any card to make it the commander.
2. **Playtest:**
   - **Mouse:** click a card in hand to play it, and click a permanent to tap it. Right-click (or long-press) for every other move: counters, transform, face-down, copies, and moving to any zone. You can also drag cards between zones.
   - **Library tools:** search, scry, surveil, mill, draw X and shuffle. **Tokens** searches Scryfall for real token cards, or makes your own.
   - **Rules handled for you:** the first mulligan is free, then you choose cards to bottom (London mulligan). Commander tax adds up on its own.
   - **Keys:** N next turn, D draw, U untap, S shuffle, Z undo.
3. **Send to Forge:** saves the deck into Forge's Commander deck folder as `KTL - <name>`.
4. **Forge AI tab:**
   - **Open Forge** to play against the AI. Choose Commander, then pick your deck.
   - **Or start an AI-vs-AI run:** pick decks, choose a number of games, and press Start.
   - **AI play style** per deck, from Forge's own AI profiles: Default, Cautious (avoids bad attacks), Reckless (attacks into trades), Experimental (newer logic, removes unblockable threats early), Hard and Hardest (hold up mana for instant-speed answers). Mixing styles makes for more interactive games. Forge enforces every rule either way.

## Game replays

Every finished AI-vs-AI run has a **Watch replays** button. Each game opens in a replay viewer:
- **Play and scrub:** play the game turn by turn (Space plays and pauses, ← → step), or jump straight to a big turn.
- **Turn feed:** card images for land drops, spells, commander casts, abilities, triggers, ramp, attacks, damage, life changes, deaths and discards.
- **Interaction:** counterspells (what was countered, and whose it was), removal of other players' permanents with the card that did it (exiled, destroyed, bounced, killed in combat), who blocked what, and poison counters with their source. Attacks show evasion as Forge saw it at that moment (flying, menace, trample, infect, toxic and so on), and mark attackers the defender could not block at all.
- **Poison and commander damage:** each player's poison counters (out of 10) and commander damage taken (out of 21) at every turn, a poison chart, and plain loss reasons such as "10 poison counters" or "21 commander damage".
- **Rulings:** click any card, in the feed, on a board or in a hand, for its Oracle text, every official ruling, and the rules text for the keywords on it. **Rules in this game** lists the rules that came up (poison, commander damage, counterspells, evasion and so on), and each opens the Comprehensive Rules text. These come from the [mtg-mcp](https://github.com/nathanmartins/mtg-mcp) server, set with `MTG_MCP_URL` (by default port 8089 on the same host). If it can't be reached, rulings come straight from Scryfall.
- **Hands and board:** both players' hands and battlefields at the end of every turn, straight from Forge. Cards drawn that turn are marked. Tapped cards are turned sideways, creatures show power and toughness, and tokens, commanders and stolen cards are labeled. Each game also shows both opening hands.
- **Charts:** life, mana made each turn (ramp), mana sources in play, and lands played.
- **Stats per game:** kept hand and mulligans, lands, mana sources, most mana in a turn, first spell, spells, commander casts, triggers, attackers, combat and other damage, top damage sources, and the main trigger engines.
- **Combos:** pulled from [Commander Spellbook](https://commanderspellbook.com) for each deck. A game shows each combo whose pieces were played, and the turn all of them had been played. Big turns list who exploded and with what.
- **Run summary:** each deck's averages across the run (including counterspells, removal, blocks and poison per game, and how its wins came: damage, poison or commander damage), the cards cast most and how often they were cast in wins, the biggest damage sources, and the deck's combos plus the ones that are one card away.
- **Readable log:** a cleaned-up log for each game, with phases dropped and names shortened, available to download as .txt.

Hands and battlefields come from `forge-tap/src/KtlSim.java`, a small wrapper around Forge's simulator. It records every player's zones, poison counters and commander damage at each turn, every card drawn, and every declared attack with each attacker's evasion. Deck Lab compiles it once per Forge version (that's why the image has a JDK). If that compile ever fails, runs fall back to Forge's plain sim mode: replays then rebuild the board from the log and leave out hands. Runs made before this update have no hands.

## Notes

- Card data and images come from [Scryfall](https://scryfall.com). Lookups are cached in the `sim-data` volume.
- Moxfield sometimes blocks automated requests. If a link fails, use Moxfield's *Export > Copy as plain text* and paste it instead.
- Forge names two-faced cards by their front face and split cards as `A // B`; the export handles that. If Forge doesn't know a card (very new sets), the run lists it.
- AI-vs-AI runs use Forge's default AI. Commander games with 4 or more players can take a few minutes each.
- The Forge screen has no password unless you set `FORGE_GUI_PASSWORD`. Keep ports 8088 and 5800 on your LAN or tailnet.

## Develop

```bash
cd sim/server && npm install && npm test            # unit + API tests (Scryfall and Forge are mocked)
node index.js                                       # API on :8088
cd ../web && npm install && npm run dev             # UI on :5173, proxies /api to :8088
```
