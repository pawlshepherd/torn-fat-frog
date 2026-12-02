<p align="center"><img src="brand/fat-frog-hub-mark.svg" width="96" alt=""></p>

# Fat Frog for Torn

Userscripts for [Torn](https://www.torn.com) by **pawl**, made with claude.ai.

| Script | What it does | Install |
|---|---|---|
| Fat Frog Hub | One place for your API key and settings, shared by every Fat Frog script. It also tells you when a script needs a better key or has an update. | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-hub.user.js) |

| Fat Frog Demo | A test script showing how a script's settings appear in the hub, or in its own pop-up without the hub. | [Install](https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/examples/fat-frog-demo.user.js) |

More scripts will be added here as they join the Fat Frog family.

## Installing
- **Tampermonkey / Firefox:** click Install, and Tampermonkey opens its install page.
- **Torn PDA:** add a new script and paste in the code from the Install link. To get updates, add these two lines just above `// ==/UserScript==`:
  ```
  // @downloadURL https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-hub.user.js
  // @updateURL   https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-hub.user.js
  ```

## Rules and privacy
Every script follows Torn's scripting rules. Each one only makes requests to api.torn.com, or when you click something yourself.
The hub downloads `versions.json` from this repository once a day to check for updates. Nothing about you is sent, and the check can be turned off in the hub.
Each script's Terms of Service are shown wherever it asks for your API key.

## For developers
- `docs/hub-protocol.md` explains how scripts connect to the hub.
- `lib/fat-frog-hub-client.js` is the helper code to paste into each script. It handles the shared key and settings, and shows the script's settings in the hub or in its own pop-up.
- `examples/fat-frog-demo.user.js` is a working example of tabbed settings.
- `versions.json` lists the latest version of each script. Update it with every release.
- `brand/` holds the logos and the brand guide.
