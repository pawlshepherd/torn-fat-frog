# Fat Frog Hub — connection protocol (v1)

All of pawl's Torn scripts use the Fat Frog branding. The hub script is `scripts/fat-frog-hub.user.js` (v0.8.0). It runs with @grant none on www.torn.com and supports Tampermonkey, Torn PDA and the Torn app.
Scripts connect by pasting in the `FatFrogHubClient()` helper from `lib/fat-frog-hub-client.js`. Every script must still work when the hub isn't installed.

## Shared storage
- `localStorage["fatfrog:hub:v1"]`: JSON `{ apiKey, keyInfo{name,id,access,rank,custom,selections,tail,checked}, keyError, numberFormat: 'full'|'compact', timeFormat: 'tct'|'local', menuPosition, checkUpdates, debug, updated }`
- `localStorage["fatfrog:hub:scripts"]`: the list of scripts that have connected
- `localStorage["fatfrog:hub:latest"]`: the last downloaded version list `{checked, scripts, error}`
- `localStorage["fatfrog:hub:alert"]`: remembers when the user hid the alert bar for a day
- `<html data-fatfroghub="version">`: set while the hub is running

## Events (all on `document`, detail is a JSON string)
| Event | Sent by | Detail |
|---|---|---|
| `fatfrog:hub:ready` | hub when it starts | `{version}` |
| `fatfrog:hub:register` | script | `{id, name, version, hasSettings, tabs: [{id, label}], icon, iconPath, visibility: 'public'\|'private'\|'invite', audience, access: 'public'\|'minimal'\|'limited'\|'full', selections: {category: [selection]}, reason, hasOwnKey}` |
| `fatfrog:hub:changed` | hub | settings without the key, plus `hasKey`, `keySource` and `keyLevel` |
| `fatfrog:hub:open` | anyone | opens the hub; with `{id, tab}` it opens that script's settings page |
| `fatfrog:hub:render-settings` | hub | `{id, tab, mount}`; the script draws that tab into the element with id `mount` |
| `fatfrog:hub:open-settings` | hub | `{id}`; older style: the script opens its own pop-up (used for scripts that register no tabs) |
| `fatfrog:hub:status` | hub, whenever the alert state changes | `{alert: 'bad'\|'update'\|'', colour, problems, updates}` |

## Key requirements
- Each script declares the `access` level it needs. Scripts can also list `selections`, which are used to check custom keys.
- The hub reads the key's level from `/v2/key/info`, using `access.type` ("Public Only", "Minimal Access", "Limited Access", "Full Access" or "Custom").
- The key is re-checked in the background at most every 12 hours, or whenever the key changes. These are api.torn.com calls only.
- An alert bar appears at the top of `.content-wrapper`, and the menu frog turns red, when a script that relies on the hub key isn't covered by it or when no key is set. Scripts that report `hasOwnKey: true` are left out of this check.

## Update check
- Once a day, and only if the user hasn't turned it off, the hub downloads `versions.json` from `https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/versions.json`. It is read-only: nothing about the user is sent.
- `versions.json` format: `{ "scripts": { "<script id>": { "name", "version", "install", "notes", "description", "icon", "visibility": "public" } } }`. The hub's own id is `fat-frog-hub`. Each other script's id must match the `id` it sends to `FatFrogHubClient()`.
- `install` links are only shown if they point to greasyfork.org, update.greasyfork.org, github.com or raw.githubusercontent.com.
- When an update is available, the menu frog turns blue. If there is a key problem, it turns red instead. The hub header and the script's row show an "Update to vX" link.
- **When releasing:** bump `@version` in the script, then bump the same number in `versions.json`.

## Launcher
- **How the button is made:** it is built from scratch, never copied. For each part of a button (wrappers, link, icon holder, label), the hub reads the classes that every Torn button on the page shares. Torn's class names are auto-generated, so they can't be hard-coded. Alert, badge and current-page styling only appears on some buttons, so it is never picked up.
- **Menu icon:** a one-colour frog (tile and eyes as one shape, pupils and smile cut out), using Torn's most common icon gradient and shading. It turns red for a key problem and blue for an update.
- **Mobile top bar:** added as a new slide in `#sidebar .swiper-wrapper`, with the label "Fat Frog" and the marker `data-fatfrog-hub="menu"`. If another script (e.g. MMF) moves the button somewhere else on the page, it is left there.
- **Desktop:** inserted into the sidebar list at `#sidebar [class*="area-desktop___"]`.
- **Fly-out sidebar (mobile):** inserted among `#sidebar [class*="area-mobile___"]` links outside the top bar. There is no floating button; the hub always lives in the menu.

## Branding
See `brand/`. The hub mark is the frog tile with a white dashboard symbol. On Torn's dark pages the hub always uses Bright green `#4CC261` (not user-changeable), with Ink `#10241A` text on buttons.

## Alert state for other scripts (e.g. Mobile Menu Folders)
- The hub's menu button is `[data-fatfrog-hub="menu"]`. While it is alerting, it also carries `data-fatfrog-alert="bad"` (key problem, red `#ff6b6b`) or `data-fatfrog-alert="update"` (blue `#4dabf7`). The attribute is removed when there is nothing to report.
- The same information is sent in the `fatfrog:hub:status` event, and scripts running in the page can read it from `window.FatFrogHub.status()`.
- Suggested MMF change: when working out a folder's alert dot, also look for the attribute.
  ```js
  const ff = folderEl.querySelector('[data-fatfrog-hub="menu"][data-fatfrog-alert]');
  if (ff) dotColour = ff.getAttribute('data-fatfrog-alert') === 'bad' ? '#ff6b6b' : '#4dabf7';
  ```
  Re-check when the attribute changes, either by watching `data-fatfrog-alert` with MMF's existing MutationObserver (`attributeFilter: ['data-fatfrog-alert']`) or by listening for `fatfrog:hub:status`. Torn's own green and blue alerts should still take priority if MMF prefers; red only ever comes from the hub.

## Script settings (one set of settings, two places)
- A script describes its settings once: `settings: { tabs: [{id, label}], render(tabId, el) }` in `FatFrogHubClient()`. `render` draws one tab into `el`, either with the `hub.ui` building blocks (`group`, `toggle`, `number`, `select`, `choice`, `text`, `button`, `note`) or with any custom content, such as the attack suite's sequence editor.
- **Hub installed:** the hub's Settings button, and the script's own cog via `hub.openSettings()`, open a page inside the hub. It has a back arrow, the script's name and its tabs. The hub sends `render-settings` for each tab and the script draws into it.
- **Script alone:** `hub.openSettings()` opens the script's own pop-up, with the same tabs and the same content.
- **Look:** both use the Fat Frog style kit (`.ffs` classes such as `ffs-row`, `ffs-switch`, `ffs-seg`, `ffs-tabs`). The client injects it as `fatfrog-kit-css-v1`. The hub has its own copy scoped to `#ffh-modal`, so it wins over the hub's style shield. **Keep the two copies in step.**
- Scripts save their own settings as they change, in their own storage. The hub only provides the frame.
- `examples/fat-frog-demo.user.js` is a working example with three tabs (Single, Sequence, Settings).

## Script list, visibility and frog icons
- **Your scripts:** every script that has connected on this device, each shown with its frog icon. Private (faction-only) and invite-only scripts show a tag: "🔒 Private · <audience>" or "🔑 Invite only".
- **More Fat Frog scripts:** a collapsed section listing **public** scripts from `versions.json` that aren't installed, each with an Install link.
- **Privacy rule (decided 2 Dec 2026):** only public scripts are ever advertised. Private and invite-only scripts must **never** be listed in `versions.json`, in the hub's code or anywhere public, and their code must not be in the public repository. You share their install links yourself, through faction channels, Discord or a Torn message. Once installed, the script registers itself with its `visibility` and `audience`, and gets everything a public script gets (shared key, key checks, settings page, icon, tag). As a safety net, the hub ignores any `versions.json` entry whose visibility isn't public. The hub doesn't look up the player's faction.
- **Updates for private scripts** don't show in the hub. Tampermonkey's own update check works from wherever they're hosted; PDA users add the update lines by hand.
- **Possible later:** list faction-only scripts in the hub through a membership check on the Cloudflare Worker. The hub would send the player's key to the Worker, which asks Torn for their faction and returns only what they may see. This was set aside for now because it means sending keys to a server, a Terms of Service change and a staff review flag.
- **Frog icons:** each script names a symbol with `icon` (`hub`, `attack`, `racing`, `folders`, `stock`, `checklist`, `tag`, `coin`, `gear`) or sends its own drawing as `iconPath` (SVG path data only, which the hub checks). A script with neither gets the brand smile. New symbols follow the brand guide: a white line drawing within x 22–98, y 52–102, stroke 7, round ends.
