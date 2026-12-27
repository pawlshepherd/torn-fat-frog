# Fat Frog Hub — connection protocol (v1)

All of pawl's Torn scripts use the Fat Frog branding. The hub script is `scripts/fat-frog-lily-pad.user.js` (Lily Pad, script id `fat-frog-hub`). It runs with @grant none on www.torn.com and supports Tampermonkey, Torn PDA and the Torn app.
Scripts connect by pasting in the `FatFrogHubClient()` helper from `lib/fat-frog-hub-client.js`. Every script must still work when the hub isn't installed.

## Shared storage
- `localStorage["fatfrog:hub:v1"]`: JSON `{ apiKey, keyInfo{name,id,access,rank,custom,selections,tail,checked}, keyError, numberFormat: 'full'|'compact', timeFormat: 'tct'|'local', menuPosition, checkUpdates, updated }`
- `localStorage["fatfrog:hub:scripts"]`: the list of scripts that have connected
- `localStorage["fatfrog:hub:latest"]`: the last downloaded version list `{checked, scripts, error}`
- `localStorage["fatfrog:hub:alert"]`: remembers when the user hid the alert bar for a day
- `localStorage["fatfrog:hub:switch"]`: scripts switched off in Lily Pad `{off: [ids], presets: [{name, off: [ids]}], seen: time}` (see "Switching scripts off")
- `<html data-fatfroghub="version">`: set while the hub is running

## Events (all on `document`, detail is a JSON string)
| Event | Sent by | Detail |
|---|---|---|
| `fatfrog:hub:ready` | hub when it starts | `{version}` |
| `fatfrog:hub:register` | script | `{id, name, version, hasSettings, tabs: [{id, label}], icon, iconPath (symbol drawing), visibility: 'public'\|'private'\|'invite', audience, access: 'public'\|'minimal'\|'limited'\|'full', selections: {category: [selection]}, reason, hasOwnKey, keyOptional, keyUse: 'shared'\|'own'\|'none', siteWide, pageUrl, pageName, storage: [keys to back up], switchable}`; a script that is switched off sends only `{id, name, version, off: true}` |
| `fatfrog:hub:changed` | hub | settings without the key, plus `hasKey`, `keySource` and `keyLevel` |
| `fatfrog:hub:open` | anyone | opens the hub; with `{id, tab}` it opens that script's settings page; with `{page: 'this'}` it opens "This page" |
| `fatfrog:hub:render-settings` | hub | `{id, tab, mount}`; the script draws that tab into the element with id `mount` |
| `fatfrog:hub:open-settings` | hub | `{id}`; older style: the script opens its own pop-up (used for scripts that register no tabs) |
| `fatfrog:hub:status` | hub, whenever the alert state changes | `{alert: 'bad'\|'update'\|'', colour, problems, updates}` |
| `fatfrog:page:join` | script | `{id, name, version, iconPath, tabs, siteWide}` (see "Shared Fat Frog button") |
| `fatfrog:page:hello` | script that started later | none; the others answer with `join` |

## Key requirements
- Each script declares the `access` level it needs. Scripts can also list `selections`, which are used to check custom keys.
- The hub reads the key's level from `/v2/key/info`, using `access.type` ("Public Only", "Minimal Access", "Limited Access", "Full Access" or "Custom").
- The key is re-checked in the background at most every 12 hours, or whenever the key changes. These are api.torn.com calls only.
- **Optional keys** (client `2026-12-10b`, hub 0.13.0): a script that works without a key sends `keyOptional: true` and `keyUse` (the user's choice in that script: `shared`, `own` or `none`; `hub.setKeyUse()` updates it). Such a script never raises a key problem, never counts towards the key level the hub asks for, and gets a tag naming the level it would use, then what the user chose: "Optional Public key · off", "· own key", "· ✓", "· no shared key set", "· yours is too low", "· key not working" or "· not checked" ("Optional key · …" if the script declares no level). Older hubs ignore the fields and treat the script as needing its `access` level.
- The key box under the shared key (hub 0.12.1+) only appears when a script isn't covered: no key, a key below a script's level, or a custom key missing a selection.
- An alert bar appears at the top of `.content-wrapper`, and the menu frog turns red, when a script that relies on the hub key isn't covered by it or when no key is set. Scripts that report `hasOwnKey: true` are left out of this check.

## Update check
- **How it downloads (hub 0.13.0):** Torn's page rules (Content Security Policy `connect-src`) only allow Torn, api.torn.com and some ad/analytics sites, so a plain `fetch()` to GitHub is always blocked; it never worked before 0.13.0. The hub now uses the script app's own download tool: `GM.xmlHttpRequest`, then `GM_xmlhttpRequest` (Tampermonkey, Ultimata), then `PDA_httpGet` (Torn PDA), with `fetch()` only as a last resort. The header has `@grant GM_xmlhttpRequest`, `@grant GM.xmlHttpRequest`, `@grant unsafeWindow` and `@connect raw.githubusercontent.com`. Because of the grants, Tampermonkey runs the hub in its sandbox. Events and `localStorage` are unaffected, and `window.FatFrogHub` is put on the page window via `unsafeWindow` (with `cloneInto` on Firefox). The status line says which tool worked, or "blocked by Torn's page rules".
- Every 6 hours, and only if the user hasn't turned it off, the hub downloads `versions.json` from `https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/versions.json`. It is read-only: nothing about the user is sent.
- `versions.json` format: `{ "scripts": { "<script id>": { "name", "version", "install", "notes", "description", "iconPath", "icon", "visibility": "public" } } }`. The hub's own id is `fat-frog-hub`. Each other script's id must match the `id` it sends to `FatFrogHubClient()`.
- `install` links are only shown if they point to greasyfork.org, update.greasyfork.org, github.com or raw.githubusercontent.com.
- When an update is available, the menu frog turns blue. If there is a key problem, it turns red instead. The hub header and the script's row show an "Update to vX" link.
- **When releasing:** bump `@version` in the script; `node tools/build.js` rebuilds `versions.json` from the headers.

## Launcher
- **How the button is made:** it is built from scratch, never copied. For each part of a button (wrappers, link, icon holder, label), the hub reads the classes that every Torn button on the page shares. Torn's class names are auto-generated, so they can't be hard-coded. Alert, badge and current-page styling only appears on some buttons, so it is never picked up.
- **Menu icon:** a one-colour frog (tile and eyes as one shape, pupils and smile cut out), using Torn's most common icon gradient and shading. It turns red for a key problem and blue for an update.
- **Mobile top bar:** added as a new slide in `#sidebar .swiper-wrapper`, with the label "Fat Frog" and the marker `data-fatfrog-hub="menu"`. If another script (e.g. Folders) moves the button somewhere else on the page, it is left there.
- **Desktop:** inserted into the sidebar list at `#sidebar [class*="area-desktop___"]`.
- **Fly-out sidebar (mobile):** inserted among `#sidebar [class*="area-mobile___"]` links outside the top bar. There is no floating button; the hub always lives in the menu.

## Branding
See `brand/`. The hub mark is the frog tile with a white dashboard symbol. On Torn's dark pages the hub always uses Bright green `#4CC261` (not user-changeable), with Ink `#10241A` text on buttons.

## Alert state for other scripts (e.g. Fat Frog Folders)
- The hub's menu button is `[data-fatfrog-hub="menu"]`. While it is alerting, it also carries `data-fatfrog-alert="bad"` (key problem, red `#ff6b6b`) or `data-fatfrog-alert="update"` (blue `#4dabf7`). The attribute is removed when there is nothing to report.
- The same information is sent in the `fatfrog:hub:status` event, and scripts running in the page can read it from `window.FatFrogHub.status()`.
- Folders already does this: when working out a folder's alert dot it also looks for the attribute, re-checking on `data-fatfrog-alert` changes and on `fatfrog:hub:status`. Torn's own green and blue alerts take priority; red only ever comes from the hub.

## Script settings (one set of settings, two places)
- A script describes its settings once: `settings: { tabs: [{id, label}], render(tabId, el) }` in `FatFrogHubClient()`. `render` draws one tab into `el`, either with the `hub.ui` building blocks (`group`, `toggle`, `number`, `select`, `choice`, `text`, `button`, `note`) or with any custom content, such as a list the player can reorder.
- **Hub installed:** the hub's Settings button, and the script's own shortcuts via `hub.openSettings()`, open a page inside the hub. It has a back arrow, the script's name and its tabs. The hub sends `render-settings` for each tab and the script draws into it. Every installed script has a Settings page (hub 0.11.0+), even when it isn't running on the current page; the bottom of that page shows "In the hub" details and, when the script isn't running here, "Remove from this list" (asks first). When the script isn't running on this page, its settings page says so and, if the script sent `pageUrl` (a `https://www.torn.com/` address, client `2026-12-10c`+), shows a **Go to <pageName>** button linking there.
- **Script alone:** `hub.openSettings()` opens the script's own pop-up, with the same tabs and the same content.
- **Look:** both use the Fat Frog style kit (`.ffs` classes such as `ffs-row`, `ffs-switch`, `ffs-seg`, `ffs-tabs`). The client injects it as `fatfrog-kit-css-v1`. The hub has its own copy scoped to `#ffh-modal`, so it wins over the hub's style shield. **Keep the two copies in step** (`tools/build.js` does this).
- Scripts save their own settings as they change, in their own storage. The hub only provides the frame.
- For a working example, see any current script: Medical (one tab), Filters (many tabs with custom content) or Russian Roulette (optional key). Fat Frog Demo was removed on 11 Dec 2026.

## Switching scripts off (client `2026-12-27a`, Lily Pad 0.14.9)
- Lily Pad can switch a script off, on its own or with a preset (a name and the scripts it switches off; "All on" is built in). Changes take effect on the next page load.
- A script supports this by making the check its very first line, right after `'use strict';`, before it reads settings, adds styles or watches the page:
  `if (FatFrogSwitchedOff({ id: 'bust', name: 'Fat Frog Bust', version: '0.4.9' })) return;`
  Use the same id, name and version as its `FatFrogHubClient()` call. Having the client in the file isn't enough: without this line the script can't be switched off.
- A switched-off script does nothing on the page except send Lily Pad its name and version (`off: true`), so updates still show.
- Lily Pad offers the switch only for scripts that make the check (`switchable`). Presets leave other scripts on.
- Lily Pad refreshes `seen` every 6 hours while something is off. If Lily Pad is removed, switched-off scripts come back on by themselves within 7 days.

## Backing up settings (client `2026-12-23b`, Lily Pad 0.14.6)
- Lily Pad can export every script's settings as text and import them again. Everything stays on the player's device.
- A script lists its saved settings in `storage`: `localStorage` keys, or `{key, omit: [fields]}` when a saved object holds something that must never be exported or overwritten.
- **Never list API keys or caches.** If an own API key is saved inside a settings object, name that field in `omit`; on import it keeps the value it has on that device.
- At most 10 keys per script, and keys starting with `fatfrog:hub:` are refused. A script without `storage` is left out of backups.

## Script list, visibility and frog icons
- **Your scripts:** every script that has connected on this device, each shown with its frog icon. Private (faction-only) and invite-only scripts show a tag: "🔒 Private · <audience>" or "🔑 Invite only".
- **More Fat Frog scripts:** a collapsed section listing **public** scripts from `versions.json` that aren't installed, each with an Install link.
- **Privacy rule (decided 2 Dec 2026):** only public scripts are ever advertised. Private and invite-only scripts must **never** be listed in `versions.json`, in the hub's code or anywhere public, and their code must not be in the public repository. You share their install links yourself, through faction channels, Discord or a Torn message. Once installed, the script registers itself with its `visibility` and `audience`, and gets everything a public script gets (shared key, key checks, settings page, icon, tag). As a safety net, the hub ignores any `versions.json` entry whose visibility isn't public. The hub doesn't look up the player's faction.
- **Updates for private scripts** don't show in the hub. Tampermonkey's own update check works from wherever they're hosted; PDA users add the update lines by hand.
- **Possible later:** list faction-only scripts in the hub through a membership check on the Cloudflare Worker. The hub would send the player's key to the Worker, which asks Torn for their faction and returns only what they may see. This was set aside for now because it means sending keys to a server, a Terms of Service change and a staff review flag.
- **Frog icons:** the script supplies its own icon. The client sends the symbol drawing as `iconPath` (SVG path data), either from its `FROG_SYMBOLS` list (`icon: 'attack'` etc.) or a drawing the script provides. `versions.json` entries carry `iconPath` too, so new scripts and new symbols never need a hub update. The hub only accepts path data (path letters, numbers, spaces, commas, dots and minus signs, up to 1,500 characters). Its own `SYMBOLS` list is kept only for older scripts that send just a name. A script with no icon gets the brand smile. New symbols follow the brand guide: a white line drawing within x 22–98, y 52–102, stroke 7, round ends.

## Shared Fat Frog button ("This page")
- The client (v3) adds **one** button to the page title: `#fatfrog-cog`, a small one-colour frog placed first inside the page's heading, before the page name, sized in `em` and coloured like the heading text (since client `2026-12-10a`; see the script guide's "Client changes"). However many Fat Frog scripts are running, there is only ever one. The **newest client copy** on the page draws it (`data-fatfrog-client` holds its `CLIENT_STAMP`; a newer copy replaces an older copy's button), and it's put back on the next frame if Torn redraws the title.
- **Scripts on the page** announce themselves with `fatfrog:page:join` (`{id, name, version, iconPath, tabs, siteWide}`, as a JSON string). A script that starts later sends `fatfrog:page:hello` and the others announce again. So every script knows every other script on the page, and whichever drew the button can show them all.
- **With the hub:** the button sends `fatfrog:hub:open` with `{page: 'this'}`. The hub shows "This page", headed with the Torn page's name: with several scripts, a picker row (`.ffs-pick`, frog icon and name, scrolls sideways on phones) sits above the chosen script's tabs. A single script goes straight to its own page. ‹ returns to the full hub.
- **Without the hub:** the button opens a shared pop-up with the same picker and tabs. The script that drew the button draws its own settings directly, and asks the others to draw theirs with `fatfrog:hub:render-settings` (`{id, tab, mount}`), the same event the hub uses.
- Scripts don't add their own settings cog any more. `cog: false` in `FatFrogHubClient()` opts a script out of drawing the shared button.
- **Site-wide scripts (`siteWide: true`; client `2026-12-07h`, hub 0.12.0):** for scripts that run on every page and aren't about the page you're on (e.g. Folders). They're listed in the hub's main list with a full Settings page, but **never** in a page's picker (the hub's "This page" or the shared pop-up), and they never draw the frog button. A page where only site-wide scripts run has no frog at all. Their own shortcuts (`hub.openSettings()`) still open their settings directly. Older clients ignore the field, which is safe because the newest client on the page draws the button and builds the picker.

## Release tool
`node tools/build.js` runs before every release. It:
- keeps the client copied into every script (between the `fatfrog-client` markers)
- keeps the hub's style kit copy in step (between the `fatfrog-kit` markers)
- checks that the version numbers and ids match
- refuses any private or invite-only script in this repository
- rebuilds `versions.json` from each script's `@fatfrog-*` header lines

`--check` reports without changing anything.
