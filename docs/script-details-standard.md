# Fat Frog script details standard (Lily Pad "Details" pages)

Decided 20 Dec 2026. Applies to every **public** Fat Frog script. Private and invite-only scripts are never in the public repo, so they never get a Details page.

Lily Pad lists public scripts that someone hasn't installed under "More Fat Frog scripts". Each has a **Details** button that opens a page with the script's description, screenshots, where it works, what API key it needs, any outside sites it contacts, its Terms of Service table, its latest changes, and an Install button.

Once installed, the same Details stay available as a **Details tab** on the script's settings page in Lily Pad, for later reference. Lily Pad adds that tab itself from the same data: **scripts must not build their own Details tab**, and need no code for it.

`tools/build.js` builds that page's facts from the script's header into `versions.json`. A script whose details are missing or wrong is still listed, but without a Details page (only a plain Install button), and the build report lists exactly what is missing. All scripts are assumed to work on every platform (desktop, mobile, Torn PDA, Ultimata), so there's no platform field.

## 1. Header lines (all required unless marked optional)

Add these to the `// ==UserScript==` header, after the existing `@fatfrog-` lines.

```
// @fatfrog-page            <Page name> | https://www.torn.com/<page>
// @fatfrog-key             none | public | minimal | limited | full | custom   [optional]
// @fatfrog-key-why         <what the key is used for, one line>
// @fatfrog-key-selections  <category.selection, category.selection>
// @fatfrog-site            <host> | <why it's contacted> | <link to that site's terms or privacy policy>
// @fatfrog-tos-storage     <Data Storage row>
// @fatfrog-tos-sharing     <Data Sharing row>
// @fatfrog-tos-purpose     <Purpose of Use row>
// @fatfrog-tos-key         <Key Storage & Sharing row>
// @fatfrog-tos-level       <Key Access Level row>
```

- **`@fatfrog-page`**: where the script works. One line per page (repeat the line for more, up to 4). The link must start `https://www.torn.com/`. Use the same page as the `pageUrl`/`pageName` given to `FatFrogHubClient`. A site-wide script writes `// @fatfrog-page Everywhere` with no link.
- **`@fatfrog-key`**: the key level, then the word `optional` if the script works without a key (e.g. `minimal optional`). Must match the `access`/`keyOptional` given to `FatFrogHubClient`. Scripts with no key write `none`.
- **`@fatfrog-key-why`**: required whenever the key isn't `none`. Plain words, e.g. "Reads your bust log to work out your bust penalty".
- **`@fatfrog-key-selections`**: required for `custom`; optional (but welcome) otherwise. Comma-separated, e.g. `user.bars, user.log`.
- **`@fatfrog-site`**: one line for **every** site other than torn.com and api.torn.com that the script contacts or loads anything from, including images or a proxy loaded into the page. Every `@connect` host other than Torn's must have a matching line or the build refuses the Details page. The third part (link to the other site's terms or privacy policy) is required: Torn's rules need it for any integration with another service. Leave the line out entirely if the script contacts no outside site.
- **`@fatfrog-tos-*`**: the five rows of the Torn ToS table, using Torn's wording first, then a short explanation in brackets where it helps:
  - Storage: `No / Only locally` · `Temporary - less than a minute` · `Temporary - less than a day` · `Persistent - until account deletion` · `Persistent - forever`
  - Sharing: `Nobody` · `Faction` · `Friends & faction` · `General public` · `Service owners` · `Service owners & their customers`
  - Purpose: `Non malicious statistical analysis` · `Public amusement` · `Public community tools` · `Competitive advantage (specify)` · `Personal gain (specify)` · `Other (specify)`
  - Key: `Not stored / Not shared` · `Stored / Used only for automation` · `Stored / Shared with the faction` · `Stored / Shared with other services`
  - Level: `Public` · `Minimal` · `Limited` · `Full` · `Custom (list selections)`, or `None (no API key used)`
  
  **These must say the same as the ToS table the script shows in its own settings.** If one changes, change both.

Each line's value must fit on that one header line. Don't use `|` inside a value except as the separator shown.

## 2. Description file: `details/<id>.md`

One file per script, named with its `@fatfrog-id` (e.g. `details/bust.md`, `details/fat-frog-reviver.md`). Lily Pad downloads it from GitHub only when someone opens the Details page.

**Content** (aim for 60 to 300 words; the build warns under 40):
1. An opening paragraph: what the script does and why someone would want it, in plain words. Don't repeat the one-line `@fatfrog-summary`, which is already shown above it.
2. `## What you get`: a short list of the main features.
3. Optional `## How to use`: a few steps, only if it isn't obvious.
4. Screenshots where they help (optional, but strongly encouraged): one or two is plenty.
5. Optional: a sentence on anything a player should know (e.g. it never clicks for you, what it doesn't do).

Don't repeat the page, API key, outside sites, ToS or changes: Lily Pad shows those from the header.

**Formats Lily Pad understands** (anything else shows as plain text, so nothing in the file can run code):
- Paragraphs, separated by a blank line
- `## Heading`
- `- List item` (one per line)
- `**bold**`
- A screenshot, on its own line: `![Caption shown under the picture](img/<file>.png)`

No HTML (the build flags it) and no links.

## 3. Screenshots: `details/img/`

- PNG, JPG or WebP, at most **500 KB** each. File names lowercase with hyphens, starting with the script id, e.g. `details/img/bust-jail-bar.png`.
- Take them on a phone-width screen where possible (most players use mobile); about 400 to 1000 pixels wide.
- Crop to the part the script adds. **Don't show other players' names, IDs or anything private**; blur or crop them out. Don't show an API key.
- Images load from GitHub in Torn's page; this was tested in Ultimata on 12 Dec 2026 and works.

## 4. Example (Fat Frog Bust)

```
// @fatfrog-page            Jail | https://www.torn.com/jailview.php
// @fatfrog-key             limited optional
// @fatfrog-key-why         Reads your bust log to work out your current bust penalty
// @fatfrog-key-selections  user.log
// @fatfrog-tos-storage     Only locally (your recent busts, to work out the penalty)
// @fatfrog-tos-sharing     Nobody
// @fatfrog-tos-purpose     Public community tools (bust success chances)
// @fatfrog-tos-key         Not stored / Not shared (uses the Lily Pad key)
// @fatfrog-tos-level       Limited (optional; user.log)
```

`details/bust.md`:

```
Bust shows your chance of busting each prisoner before you press anything, so you only spend nerve on busts you're likely to win.

## What you get
- A **success chance** on every prisoner in the jail list
- A one-press Bust button for the best target
- A pause when your bust penalty makes the odds too low

![Bust's bar at the top of the jail list](img/bust-bar.png)

Each press of the Bust button makes exactly one bust, like Torn's own button.
```

(The values above are illustrative; the Bust chat must check them against the real script.)

## 5. Checking your work

Run `node tools/build.js` from the repository root. The report's "LISTED WITHOUT A DETAILS PAGE" section names anything missing for each script. When a script no longer appears there, its Details page is complete.

Don't push until pawl says so.
