<p align="center"><img src="brand/fat-frog-lily-pad-mark.svg" width="96" alt=""></p>

# Fat Frog for Torn

Userscripts for [Torn](https://www.torn.com) by **pawl** [1821105], made with claude.ai.

> **Testing builds.** These are pre-release versions (below 1.0.0) for live testing. The first public release will be 1.0.0.

Start with **Lily Pad**, the jumping-off point for every Fat Frog script: one place for your API key and settings, a list of your scripts, update alerts, and a Details page for each script before you install it. Every script also works on its own.

| Script | What it does | Install |
|---|---|---|
| Lily Pad (Fat Frog Lily Pad) | Shared API key and settings for all Fat Frog scripts | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-lily-pad.user.js) |
| Fat Frog AH Search | Search all live auctions and jump to auctions by time left | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-ah-search.user.js) |
| Fat Frog Alerts | A bar of alerts you choose: cooldowns, races, organized crime, refills, shop security and trades | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-alerts.user.js) |
| Fat Frog Balance | Stock buy/sell by cash amount; trade, PI vault and company vault money boxes auto-filled to max, with custom buttons | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-balance.user.js) |
| Fat Frog Bust | One-press busting and bailing, with success chance, bust penalty and a pause when odds drop | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-bust.user.js) |
| Fat Frog Chain | Up to three alerts, on screen and by sound, before your faction's chain runs out | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-chain.user.js) |
| Fat Frog Filters | Hide and highlight races, hospital, bounty and auction rows with your own rules | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-filters.user.js) |
| Fat Frog Folders | Groups the mobile menu into folders | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-folders.user.js) |
| Fat Frog Gym | One button for training: keeps your stat ratio, picks the best gym and offers new ones (optional key) | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-gym.user.js) |
| Fat Frog Media | Pictures, GIFs and YouTube in chat, full-screen viewer, imgur fix, ImgBB uploads | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-media.user.js) |
| Fat Frog Medical | Full Heal and Med Out buttons on the Items and Armoury pages, using the least medical cooldown | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-medical.user.js) |
| Fat Frog Panic | One-click cash deposits and an attack-aware panic button | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-panic.user.js) |
| Fat Frog Russian Roulette | Daily profit/loss, match countdowns, all-cash bet and confirm button helper (optional key) | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-russian-roulette.user.js) |
| Fat Frog Stats | A player's Xanax, cans, refills, activity and net worth on their profile, with graphs | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-stats.user.js) |
| Fat Frog Status | Hides chosen status icons from your sidebar | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-status.user.js) |

## Installing
- **Tampermonkey, Violentmonkey, Ultimata and similar:** tap Install, and your script app opens its install page. Updates arrive automatically.
- **Torn PDA:** add a new script and paste in the code from the Install link. To get updates, keep the `@downloadURL` and `@updateURL` lines in the script's header.

Your settings are kept in your browser's storage for torn.com, so uninstalling and reinstalling a script keeps them.

## Rules and privacy
Every script follows Torn's scripting rules: one press does one thing, and only calls to api.torn.com ever happen automatically.
Lily Pad downloads `versions.json` from this repository every 6 hours to check for updates, and a script's description and screenshots when you open its Details page. Nothing about you or your key is sent, and the update check can be turned off.
Each script's Terms of Service are shown in its settings and on its Details page in Lily Pad.

## For developers
- `docs/hub-protocol.md` explains how scripts connect to Lily Pad (its file and events still use the name "hub").
- `docs/script-details-standard.md` explains the header lines and `details/<id>.md` files behind each script's Details page.
- `lib/fat-frog-hub-client.js` is the helper code every script includes (copied in by `tools/build.js`).
- `versions.json` is built by `node tools/build.js` from the scripts' headers, so don't edit it by hand.
- `brand/` holds the logos and the brand guide.
