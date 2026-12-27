// ==UserScript==
// @name         Fat Frog Status
// @namespace    fatfrog.torn.status
// @version      0.9.4
// @description  Hides chosen status icons (flying, hospital, jail, drug addiction, etc.) from your sidebar. Pick which ones from Lily Pad if installed, or this script's own settings pop-up. Pure CSS/DOM, no network requests, no API key.
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/*
// @run-at       document-idle
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-status.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-status.user.js
// @fatfrog-id   status
// @fatfrog-icon eye
// @fatfrog-summary Hides chosen status icons from your sidebar
// @fatfrog-notes Lily Pad can now switch this script off, alone or as part of a preset (the on/off switch on its page in Lily Pad). It takes effect on the next page load.
// @fatfrog-page Everywhere
// @fatfrog-key none
// @fatfrog-tos-storage Only locally (which icons you've hidden, and the names of icons it has seen on your sidebar)
// @fatfrog-tos-sharing Nobody
// @fatfrog-tos-purpose Public community tools (hides the sidebar status icons you choose)
// @fatfrog-tos-key Not stored / Not shared (no API key is used)
// @fatfrog-tos-level None (no API key used)
// ==/UserScript==

/*
 * COMPLIANCE NOTES
 * - Makes no network requests of any kind (no fetch/XHR/websocket, no API key).
 * - Hiding an icon is a CSS custom-property toggle on <html> (display: var(--fatfrog-status-iconN))
 *   on the phone sidebar, and a plain "display: none" rule in a second style tag on the desktop
 *   sidebar. Never a DOM removal or a page action - it only reacts to what's already rendered on
 *   the page you're viewing.
 * - The sidebar selectors were derived by scanning torn.com directly (not copied from any
 *   third-party script). Torn names the icon list differently by platform, and both spellings are
 *   recognised: phone ul[class*="status-icons___"] and desktop ul[class*="statusIcons___"], each
 *   with li[class*="iconN___"] children.
 * - The settings list shows each icon's real picture by setting a tile's CSS background-image to
 *   Torn's own shared status-icon sprite file (one single image, same URL Torn's own sidebar
 *   already loads on virtually every page: .../v2/svg_icons/sprites/user_status_icons_sprite.svg)
 *   at the position that icon's own number always sits at in that sprite (position = -(id-1)*18px,
 *   confirmed against a live sidebar: every icon tested matched this formula exactly). This never
 *   fetches a new resource - it's the same already-loaded image, just a different crop of it - and
 *   the position is plain arithmetic on the icon's own number, never anything scraped per icon.
 * - The settings list also reads the category name (e.g. "Married", "Subscriber") of whichever
 *   icons are currently showing on your own live sidebar, purely so a real name can be shown
 *   instead of "Icon #N" once you've encountered that one. Only the text before the first colon is
 *   kept, so any personal detail after it (a username, a date) is dropped before it's stored.
 *   Icons you haven't encountered yet just show "Icon #N" as their name - their picture is always
 *   there regardless.
 * - A MutationObserver watches only the live sidebar icon list - a purely local DOM/style reaction,
 *   never a trigger for a request.
 * - All settings are stored in this browser's localStorage only.
 * - Optionally connects to Lily Pad (the Fat Frog hub, if installed) purely to share its settings
 *   page; Lily Pad is a separate script and this one still does everything above with or without it.
 * - Contacts no outside site, so there is no @fatfrog-site line. The @fatfrog-tos-* header lines
 *   are the ToS. This script has no key box, so its own settings show no key table; when Lily Pad
 *   isn't installed they show the same facts (the details block given to FatFrogHubClient below,
 *   word for word from those header lines) through hub.renderDetails. Lily Pad shows them on its
 *   own Details tab, so they are not drawn a second time there.
 */

(function () {
  'use strict';

  // Lily Pad's on/off switch (and presets): when this script is switched off, do nothing else on the page.
  if (FatFrogSwitchedOff({ id: 'status', name: 'Fat Frog Status', version: '0.9.4' })) return;

  const VERSION = '0.9.4';
  const STORE_KEY = 'fatfrog:status:v1';
  const ICON_MIN = 1;
  const ICON_MAX = 91; // the ids are fixed/baked into Torn itself, not this script's own numbering

  // The sidebar's status-icon list. Torn spells its name differently by platform: phone
  // "status-icons___xxxx" (hyphen), desktop "statusIcons___xxxxx" (camelCase). Both are accepted
  // everywhere; the <li> children carry the same "iconN___hash" class on both.
  const LIST_SEL = 'ul[class*="status-icons___"], ul[class*="statusIcons___"]';

  // Torn's own shared status-icon sprite - one image, every icon's picture already in it.
  // position = -(id-1) * ICON_STEP, confirmed against a live sidebar (every icon tested matched).
  const SPRITE_URL = 'https://www.torn.com/images/v2/svg_icons/sprites/user_status_icons_sprite.svg';
  const ICON_STEP = 18;
  function spritePos(n) { return '-' + ((n - 1) * ICON_STEP) + 'px 0px'; }

  /* ---------------- storage ---------------- */

  function load(key, def) {
    try { const v = JSON.parse(localStorage.getItem(key)); return v && typeof v === 'object' ? v : def; }
    catch (e) { return def; }
  }
  function save(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* storage unavailable */ }
  }

  const state = Object.assign({ hidden: [], labels: {} }, load(STORE_KEY, {}));
  if (!Array.isArray(state.hidden)) state.hidden = [];
  if (!state.labels || typeof state.labels !== 'object') state.labels = {};

  const isHidden = (n) => state.hidden.indexOf(n) !== -1;
  function setHidden(n, hidden) {
    const i = state.hidden.indexOf(n);
    if (hidden && i === -1) state.hidden.push(n);
    if (!hidden && i !== -1) state.hidden.splice(i, 1);
    save(STORE_KEY, state);
  }
  function labelOf(n) { return state.labels[n] || ('Icon #' + n); }
  function learnLabel(n, text) {
    text = String(text || '').replace(/\s+/g, ' ').trim();
    if (!text || state.labels[n] === text) return;
    state.labels[n] = text.slice(0, 60);
    save(STORE_KEY, state);
  }

  /* ---------------- sidebar hiding (CSS only) ---------------- */

  // Phone sidebar: every icon gets a rule that reads a custom property on <html>; setting the
  // property to "none" hides that icon (see applyStyle). This rule is NOT used for the desktop
  // list: an "inline-block" fallback there would override Torn's own desktop layout for every icon
  // that isn't hidden.
  const STYLE_ID = 'fatfrog-status-style';
  function ensureStyleTag() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    const rules = [];
    for (let n = ICON_MIN; n <= ICON_MAX; n++) {
      rules.push(
        'ul[class*="status-icons___"] > li[class*="icon' + n + '___"] { ' +
        'display: var(--fatfrog-status-icon' + n + ', inline-block); }'
      );
    }
    style.textContent = rules.join('\n');
    (document.head || document.documentElement).appendChild(style);
  }

  // Desktop sidebar: a second style tag that holds ONLY "display: none !important" rules, one per
  // icon that is currently hidden, so every icon that isn't hidden is left exactly as Torn draws
  // it. The text is rebuilt only when the hidden set changes (desktopCss remembers the last text).
  const DESKTOP_STYLE_ID = 'fatfrog-status-style-desktop';
  let desktopCss = null; // null until the first call for this page load
  function applyDesktopStyle() {
    const rules = [];
    for (let n = ICON_MIN; n <= ICON_MAX; n++) {
      if (isHidden(n)) {
        rules.push('ul[class*="statusIcons___"] > li[class*="icon' + n + '___"] { display: none !important; }');
      }
    }
    const css = rules.join('\n');
    let tag = document.getElementById(DESKTOP_STYLE_ID);
    if (tag && css === desktopCss) return;
    if (!tag) {
      tag = document.createElement('style');
      tag.id = DESKTOP_STYLE_ID;
      (document.head || document.documentElement).appendChild(tag);
    }
    tag.textContent = css;
    desktopCss = css;
  }

  // Only ever touches the custom properties whose hidden/shown state actually changed since the
  // last call - not all 91 of them every time. Unconditionally rewriting every property on every
  // observer tick forces a full-page style recalculation for no reason, which is wasteful and, on
  // some pages, can visibly collide with other scripts doing their own layout reads at the same
  // moment (e.g. a script positioning an open dropdown). applied caches what's currently live on
  // <html> so a quiet page costs nothing after the first call.
  let applied = null; // null until the first call for this page load
  function applyStyle() {
    const root = document.documentElement.style;
    const next = {};
    for (let n = ICON_MIN; n <= ICON_MAX; n++) next[n] = isHidden(n) ? 'none' : 'initial';
    if (applied) {
      for (let n = ICON_MIN; n <= ICON_MAX; n++) {
        if (applied[n] !== next[n]) root.setProperty('--fatfrog-status-icon' + n, next[n]);
      }
    } else {
      for (let n = ICON_MIN; n <= ICON_MAX; n++) root.setProperty('--fatfrog-status-icon' + n, next[n]);
    }
    applied = next;
    applyDesktopStyle();
  }

  // Find each icon <li>'s own number from its class (e.g. "icon6___ZF8xo" -> 6) and hand it, with
  // the element, to a callback - shared by the hide/show logic and by label-learning below.
  function scanSidebarIcons(list, onEach) {
    const items = list.children;
    for (let i = 0; i < items.length; i++) {
      const li = items[i];
      const classes = String(li.className || '').split(/\s+/);
      for (let j = 0; j < classes.length; j++) {
        const m = /^icon(\d{1,3})___/.exec(classes[j]);
        if (m) {
          const n = parseInt(m[1], 10);
          if (n >= ICON_MIN && n <= ICON_MAX) onEach(n, li);
          break;
        }
      }
    }
  }

  // Read-only: never adds a click handler or changes anything on Torn's page. Whichever icons are
  // currently true for you already carry their own category name (e.g. "Married: To Goblin_") on
  // the inner link's aria-label/title - only the text before the first colon is kept, so any
  // personal detail after it never reaches storage. Icons you haven't encountered yet simply keep
  // showing "Icon #N" as their name until you do; their picture is always there regardless (see
  // spritePos above).
  function learnLabelsFromSidebar(list) {
    scanSidebarIcons(list, (n, li) => {
      const a = li.querySelector('a');
      const raw = (a && (a.getAttribute('aria-label') || a.getAttribute('title'))) ||
        li.getAttribute('aria-label') || li.getAttribute('title') || '';
      learnLabel(n, raw.split(':')[0]);
    });
  }

  function isOnPreferences() { return location.pathname.indexOf('preferences.php') !== -1; }

  let sidebarObserver = null;
  function findSidebarIconList() { return document.querySelector(LIST_SEL); }
  function onSidebarChange() {
    const list = findSidebarIconList();
    if (!list) return;
    applyStyle();
    learnLabelsFromSidebar(list);
  }
  function watchSidebar() {
    const list = findSidebarIconList();
    if (!list) { setTimeout(watchSidebar, 500); return; }
    learnLabelsFromSidebar(list);
    if (sidebarObserver) sidebarObserver.disconnect();
    sidebarObserver = new MutationObserver(onSidebarChange);
    sidebarObserver.observe(list, { childList: true, attributes: true, subtree: true });
  }

  /* ---------------- settings panel (used by Lily Pad, and by this script's own pop-up) ---------------- */

  const TILE_KIT_ID = 'fatfrog-status-kit-css';
  function ensureTileKit() {
    if (document.getElementById(TILE_KIT_ID)) return;
    const st = document.createElement('style');
    st.id = TILE_KIT_ID;
    st.textContent =
      '.fatfrog-status-grid{display:flex;flex-wrap:wrap;gap:8px;max-height:55vh;overflow:auto;padding:4px 0}' +
      '.fatfrog-status-tile{position:relative;width:40px;height:40px;display:flex;align-items:center;justify-content:center;' +
      'border-radius:6px;border:1px solid #3a3a3a;background:#1b1b1b;cursor:pointer;padding:2px;transition:opacity .12s}' +
      '.fatfrog-status-tile:focus-visible{outline:2px solid #4CC261;outline-offset:1px}' +
      '.fatfrog-status-art{width:18px;height:18px;background-repeat:no-repeat;background-size:auto;flex:none}';
    (document.head || document.documentElement).appendChild(st);
  }

  // The order the tiles are drawn in, grouped by kind of icon rather than by Torn's own id numbers
  // (which follow no grouping). It follows the arrangement pawl gave from TornTools' "Hidden Sidebar
  // Icons" list (a picture grid), with each picture matched to its Torn icon id by comparing it with
  // this script's own id-ordered grid. Only the order is used: no code, text or artwork.
  // Rows of the reference list, for reading:
  //   presence, gender, leaf, stars, ID card, sun | married, badge, job briefcases |
  //   fists, bricks, education, banks | money and trading icons, book, globe, racing |
  //   racing, maps, target, gavels, hospital beds | jail, warning, skull, drugs (bottles, needles) |
  //   needles, cannabis, brains | brains, radiation, tax notices.
  // Four icons aren't in that list (it predates them) and are placed beside their closest match:
  // 14 (dartboard) after 13 (target), 88 (dollar chip) after 28 (dollar coin), 69 and 77 at the end.
  // Any id ever missing from this list is still drawn, after the rest, so nothing can disappear.
  const DISPLAY_ORDER = [
    1, 62, 2, 6, 7, 87, 72, 3, 4, 11, 10,
    8, 5, 21, 22, 23, 24, 25, 26, 73, 27, 83,
    74, 9, 81, 75, 76, 19, 20, 29, 30, 31, 32,
    33, 34, 35, 36, 54, 38, 84, 37, 68, 71, 17,
    18, 85, 86, 89, 90, 13, 14, 28, 88, 55, 56, 15, 82,
    91, 16, 70, 12, 39, 40, 41, 42, 43, 44, 45,
    46, 47, 48, 49, 50, 51, 52, 53, 57, 58, 59,
    60, 61, 63, 64, 65, 66, 67, 78, 79, 80,
    69, 77
  ];

  let displayOrderCache = null;
  function displayOrder() {
    if (displayOrderCache) return displayOrderCache;
    const seen = new Set();
    const order = [];
    DISPLAY_ORDER.forEach((n) => {
      if (n >= ICON_MIN && n <= ICON_MAX && !seen.has(n)) { order.push(n); seen.add(n); }
    });
    for (let n = ICON_MIN; n <= ICON_MAX; n++) if (!seen.has(n)) order.push(n);
    displayOrderCache = order;
    return order;
  }

  // A clickable grid of each icon's own picture - full opacity when visible, reduced opacity when
  // hidden - mirroring how Torn's own "Change your icon settings" page looks, since a bare on/off
  // switch next to a number isn't something most people can match to an actual sidebar icon.
  function renderSettingsInto(el) {
    ensureTileKit();
    el.innerHTML = '';
    el.classList.add('ffs');
    el.append(hub.ui.group('Status icons'));
    el.append(hub.ui.note('Tap an icon to hide or show it on your sidebar. Names fill in as you encounter each one yourself - until then it just shows "Icon #N", but its picture is always there.'));

    const search = document.createElement('input');
    search.type = 'text';
    search.className = 'ffs-input wide';
    search.placeholder = 'Filter icons…';
    search.setAttribute('aria-label', 'Filter icons');
    el.append(search);

    const grid = document.createElement('div');
    grid.className = 'fatfrog-status-grid';
    el.append(grid);

    function makeTile(n) {
      const label = labelOf(n);
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'fatfrog-status-tile';
      tile.dataset.n = String(n);
      tile.setAttribute('aria-label', label);
      tile.setAttribute('aria-pressed', String(!isHidden(n)));
      tile.style.opacity = isHidden(n) ? '0.4' : '1';
      const art = document.createElement('div');
      art.className = 'fatfrog-status-art';
      art.style.backgroundImage = 'url("' + SPRITE_URL + '")';
      art.style.backgroundPosition = spritePos(n);
      tile.append(art);
      tile.addEventListener('click', () => {
        const nowHidden = !isHidden(n);
        setHidden(n, nowHidden);
        applyStyle();
        tile.style.opacity = nowHidden ? '0.4' : '1';
        tile.setAttribute('aria-pressed', String(!nowHidden));
      });
      return tile;
    }

    function draw(filter) {
      grid.innerHTML = '';
      const f = filter.toLowerCase();
      displayOrder().forEach((n) => {
        if (f && labelOf(n).toLowerCase().indexOf(f) === -1) return;
        grid.append(makeTile(n));
      });
      if (!grid.children.length) grid.append(hub.ui.note('No icons match.'));
    }
    draw('');
    search.addEventListener('input', () => draw(search.value.trim()));

    // Without Lily Pad nothing else shows the page / key / ToS facts, so show them here. With Lily Pad
    // installed (it is what is drawing this panel then) its own Details tab already does.
    if (!hub.installed()) hub.renderDetails(el);
  }

  // The box embedded directly on preferences.php when the hub isn't installed (this script's own
  // entry point in that case - it draws no Fat Frog button, see siteWide below).
  function initOwnSettingsBox() {
    if (!isOnPreferences() || hub.installed() || document.getElementById('fatfrog-status-settings')) return;
    const anchor = document.querySelector('input[name="flyoutsidebar"]');
    const list = anchor && (anchor.closest('ul.settings-list') || anchor.closest('ul.inner-block') || anchor.closest('ul'));
    if (!list) { setTimeout(initOwnSettingsBox, 500); return; }
    const box = document.createElement('div');
    box.id = 'fatfrog-status-settings';
    box.style.cssText = 'clear:both;display:block;margin:10px;padding:10px;border-radius:5px;background:#262626;border:1px solid #3a3a3a';
    const head = document.createElement('div');
    head.style.cssText = 'font-weight:bold;font-size:13px;margin-bottom:8px;color:#ddd';
    head.textContent = 'Fat Frog Status v' + VERSION;
    box.append(head);
    list.after(box);
    renderSettingsInto(box);
    // The check above can still lose a race: if Torn's preferences page renders this anchor input
    // as part of its own early markup, this can run and find hub.installed() still false even
    // though the hub is genuinely on the page, just not finished starting yet - in which case this
    // box gets created needlessly alongside the hub's own modal copy. If the hub turns out to
    // announce itself after all, step aside rather than leaving both on screen at once. (The hub
    // sets its installed flag synchronously before it ever dispatches this event, so by the time
    // it arrives hub.installed() is reliably true - no need to re-check it here.)
    document.addEventListener('fatfrog:hub:ready', () => {
      const b = document.getElementById('fatfrog-status-settings');
      if (b) b.remove();
    }, { once: true });
  }

  /* ---------------- Lily Pad (optional; this script works the same without it) ---------------- */

  // >>> fatfrog-client (copied from lib/fat-frog-hub-client.js by tools/build.js; don't edit here) >>>
  /* ------------------------------------------------------------------
   * Fat Frog Hub client v4, copied into each Fat Frog script by tools/build.js (don't edit copies).
   *
   * The script works on its own, and with the hub installed it:
   * - uses the shared API key and universal settings,
   * - appears in the hub's "Connected scripts" list (with its key needs),
   * - shows its settings as a page inside the hub instead of its own pop-up.
   *
   * Settings button: the client adds ONE Fat Frog button (a small frog just before the page's name), shared by
   * every Fat Frog script running on the page. It opens the hub's "This page" view, or without
   * the hub a shared pop-up with a script picker. Pass `cog: false` to leave it out.
   *
   * Settings are written once: give `settings.tabs` and a `settings.render(tabId, el)`
   * function. The same content is shown in the hub (with the hub installed) or in the
   * script's own pop-up (without it). Use `hub.ui` to build rows in the Fat Frog style.
   *
   *   const hub = FatFrogHubClient({
   *     id: 'attack-suite', name: 'Attack Suite', version: '1.4.0',
   *     access: 'public',                          // 'public' | 'minimal' | 'limited' | 'full'
   *     selections: { user: ['basic'] },           // optional, for custom keys
   *     reason: 'Shows execute and fight timing',  // optional, shown in the hub
   *     hasOwnKey: !!mySettings.apiKey,
   *     keyOptional: true,                         // the script works without a key; the hub shows an "Optional" tag and never warns
   *     keyUse: 'shared',                          // for optional keys only: 'shared' (hub key) | 'own' | 'none'; call hub.setKeyUse() when it changes
   *     icon: 'attack',                            // a symbol from FROG_SYMBOLS below, or
   *     iconPath: 'M60 52V102…',                   //   your own drawing (SVG path data, 120 x 120 grid)
   *     visibility: 'public',                      // 'public' | 'private' (faction-only) | 'invite'; only public scripts are listed in the hub before install
   *     siteWide: false,                           // true for scripts that run on every page (e.g. Folders): listed in the hub's
   *                                                //   main list only, never in a page's picker, and never draws the frog button
   *     audience: '39th Family',                   // who a faction-only script is for (shown in the hub)
   *     pageUrl: 'https://www.torn.com/hospitalview.php', // a Torn page where the script runs; the hub links to it
   *     pageName: 'Hospital',                      //   when its settings are opened somewhere it isn't running
   *     storage: ['fatfrog:bust:settings',         // saved settings Lily Pad can back up and restore (localStorage keys).
   *       { key: 'fatfrog:x:v1', omit: ['apiKey'] }], //   Leave out keys and caches; omit = fields inside a saved object that
   *                                                //   are never exported or overwritten (e.g. an own API key)
   *     details: {                                 // the exact same facts as the script's @fatfrog-* header lines
   *       pages: [{ name: 'Hospital', url: 'https://www.torn.com/hospitalview.php' }], // or [{ name: 'Everywhere' }]
   *       key: { level: 'minimal', optional: false, why: 'Reads your life and medical cooldown', selections: ['user.bars'] },
   *       tos: { storage: '…', sharing: '…', purpose: '…', key: '…', level: '…' }, // the five ToS rows, word for word
   *       sites: [{ host: 'api.imgbb.com', why: 'Only when you press Upload', tos: 'https://imgbb.com/tos' }] // omit if none
   *     },                                          // -> hub.renderDetails(el) / hub.detailsHtml() draw this wherever
   *                                                  //    it's needed, once installed, without a network request.
   *                                                  //    Lily Pad's own Details tab (before install, and its own
   *                                                  //    "Details" tab once installed) is unaffected - it keeps
   *                                                  //    reading the header via tools/build.js, same as before.
   *     settings: {
   *       tabs: [{ id: 'single', label: 'Single' }, { id: 'sequence', label: 'Sequence' }],
   *       render(tab, el) {
   *         if (tab === 'single') el.append(
   *           hub.ui.group('Execute'),
   *           hub.ui.toggle({ label: 'Execute', value: s.execute, onChange: (v) => save({ execute: v }) }),
   *           hub.ui.number({ label: 'At', suffix: '% HP', min: 1, max: 99, value: s.at, onChange: (v) => save({ at: v }) })
   *         );
   *       }
   *     }
   *   });
   *   hub.openSettings();                              // opens this script's settings (hub page or shared pop-up)
   *
   * Switching off: Lily Pad can switch a script off (and presets switch several at once). Make this the
   * script's very first line, before it reads settings, adds styles or watches the page:
   *
   *   if (FatFrogSwitchedOff({ id: 'bust', name: 'Fat Frog Bust', version: '0.4.9' })) return;
   *
   * Same id, name and version as the FatFrogHubClient call. When the script is switched off it does
   * nothing else on that page: the check only tells Lily Pad the script's version, so updates still
   * show. Lily Pad only offers the on/off switch for scripts that make this check.
   *   const key = hub.key(mySettings.apiKey);          // own key wins, then hub key; never Torn PDA's own
   * ------------------------------------------------------------------ */
  // Lily Pad's on/off list. A function of its own (not part of FatFrogHubClient) so it can run first
  // thing, even at document-start before Lily Pad has started. Reads one localStorage key, nothing else.
  // The list only counts while Lily Pad is still about: it refreshes "seen" every 6 hours, so if
  // Lily Pad is removed, switched-off scripts come back on by themselves within 7 days.
  function FatFrogSwitchedOff(meta) {
    FatFrogSwitchedOff.checked = true; // tells Lily Pad (through register) that this script can be switched off
    const id = String((meta && meta.id) || '');
    let sw = null;
    try { sw = JSON.parse(localStorage.getItem('fatfrog:hub:switch')); } catch (e) { return false; }
    if (!id || !sw || !Array.isArray(sw.off) || !sw.off.includes(id)) return false;
    if (!(Date.now() - (Number(sw.seen) || 0) < 7 * 864e5)) return false;
    const tell = () => document.dispatchEvent(new CustomEvent('fatfrog:hub:register', { detail: JSON.stringify({
      id, name: String(meta.name || id), version: String(meta.version || ''), off: true }) }));
    tell();                                                    // Lily Pad already running
    document.addEventListener('fatfrog:hub:ready', tell);      // Lily Pad started after this script
    return true;
  }

  function FatFrogHubClient(meta) {
    const EV = 'fatfrog:hub:';
    const STORE = 'fatfrog:hub:v1';
    const read = () => { try { return JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { return {}; } };
    const detail = (e) => { try { return typeof e.detail === 'string' ? JSON.parse(e.detail) : e.detail || {}; } catch (_) { return {}; } };
    const settings = meta.settings && typeof meta.settings.render === 'function' ? meta.settings : null;
    const tabs = settings ? (settings.tabs && settings.tabs.length ? settings.tabs : [{ id: 'main', label: 'Settings' }]) : [];

    // ---------- Fat Frog settings style kit (identical copy in the hub; first one loaded wins) ----------
    const KIT_ID = 'fatfrog-kit-css-v1';
    const KIT_CSS = `
  .ffs{font:13px/1.45 Arial,sans-serif;color:#ddd;text-align:left}
  .ffs *{box-sizing:border-box;margin:0;padding:0;line-height:inherit;letter-spacing:normal;text-transform:none;font-family:inherit;float:none}
  .ffs{display:flex;flex-direction:column;gap:8px}
  .ffs .ffs-group{color:#4CC261;font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:.07em;line-height:1;margin-top:8px}
  .ffs .ffs-group:first-child{margin-top:0}
  .ffs .ffs-row{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:32px;flex-wrap:wrap}
  .ffs .ffs-row>.ffs-label{flex:1 1 140px;color:#ccc;display:flex;flex-direction:column;gap:1px}
  .ffs .ffs-row>.ffs-ctl{display:flex;align-items:center;gap:6px;margin-left:auto;flex:none}
  .ffs .ffs-hint,.ffs .ffs-note{color:#888;font-size:12px}
  .ffs .ffs-input,.ffs .ffs-select{height:32px;background:#111;color:#eee;border:1px solid #555;border-radius:5px;padding:0 8px;font-size:13px;max-width:100%}
  .ffs .ffs-input[type=number]{width:76px}
  .ffs .ffs-input.wide{width:200px}
  .ffs .ffs-btn{display:inline-flex;align-items:center;justify-content:center;height:32px;padding:0 12px;background:#333;color:#eee;border:1px solid #555;border-radius:5px;cursor:pointer;font-size:12px;white-space:nowrap}
  .ffs .ffs-btn.primary{background:#4CC261;border-color:#4CC261;color:#10241A;font-weight:bold}
  .ffs .ffs-switch{position:relative;width:40px;height:24px;border-radius:12px;border:0;background:#555;cursor:pointer;flex:none}
  .ffs .ffs-switch::after{content:'';position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:left .15s}
  .ffs .ffs-switch.on{background:#4CC261}
  .ffs .ffs-switch.on::after{left:19px}
  .ffs .ffs-seg{display:inline-flex;border:1px solid #555;border-radius:5px;overflow:hidden}
  .ffs .ffs-seg button{height:30px;padding:0 12px;background:#1b1b1b;color:#bbb;border:0;border-left:1px solid #555;cursor:pointer;font-size:12px}
  .ffs .ffs-seg button:first-child{border-left:0}
  .ffs .ffs-seg button.on{background:#4CC261;color:#10241A;font-weight:bold}
  .ffs-tabs{display:flex;gap:4px;padding:8px 12px 0;background:#262626;border-bottom:1px solid #3a3a3a;overflow-x:auto;font:13px Arial,sans-serif}
  .ffs-tabs button{margin:0;padding:8px 14px;background:none;border:0;border-bottom:2px solid transparent;color:#aaa;cursor:pointer;font:inherit;white-space:nowrap}
  .ffs-tabs button.on{color:#fff;border-bottom-color:#4CC261;font-weight:bold}
  .ffs-pick{display:flex;flex-wrap:nowrap;gap:6px;padding:10px 12px;background:#252525;border-bottom:1px solid #333;overflow-x:auto;overscroll-behavior-x:contain;scroll-snap-type:x proximity;scrollbar-width:none;-webkit-overflow-scrolling:touch;font:13px Arial,sans-serif}
  .ffs-pick::-webkit-scrollbar{display:none}
  .ffs-pick.fade-r{-webkit-mask-image:linear-gradient(to right,#000 calc(100% - 32px),transparent);mask-image:linear-gradient(to right,#000 calc(100% - 32px),transparent)}
  .ffs-pick.fade-l{-webkit-mask-image:linear-gradient(to left,#000 calc(100% - 32px),transparent);mask-image:linear-gradient(to left,#000 calc(100% - 32px),transparent)}
  .ffs-pick.fade-l.fade-r{-webkit-mask-image:linear-gradient(to right,transparent,#000 32px,#000 calc(100% - 32px),transparent);mask-image:linear-gradient(to right,transparent,#000 32px,#000 calc(100% - 32px),transparent)}
  .ffs-pick button{flex:none;white-space:nowrap;scroll-snap-align:start;display:flex;align-items:center;gap:6px;height:34px;margin:0;padding:0 12px 0 6px;border-radius:17px;border:1px solid #3a3a3a;background:#1d1d1d;color:#bbb;cursor:pointer;font:inherit}
  .ffs-pick button.on{border-color:#4CC261;color:#fff;background:#203022}
  .ffs-pick svg{flex:none}
  `;
    const addKit = () => {
      if (document.getElementById(KIT_ID)) return;
      const st = document.createElement('style');
      st.id = KIT_ID;
      st.textContent = KIT_CSS;
      (document.head || document.documentElement).appendChild(st);
    };

    // ---------- building blocks for settings rows ----------
    const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const row = (label, hint, controls) => {
      const r = h('div', 'ffs-row');
      const l = h('div', 'ffs-label');
      l.append(h('span', '', label));
      if (hint) l.append(h('span', 'ffs-hint', hint));
      const c = h('div', 'ffs-ctl');
      controls.forEach((x) => c.append(x));
      r.append(l, c);
      return r;
    };
    const ui = {
      group: (title) => h('div', 'ffs-group', title),
      note: (text) => h('div', 'ffs-note', text),
      toggle: ({ label, hint, value, onChange }) => {
        const b = h('button', 'ffs-switch' + (value ? ' on' : ''));
        b.type = 'button';
        b.setAttribute('role', 'switch');
        b.setAttribute('aria-checked', String(!!value));
        b.setAttribute('aria-label', label);
        b.addEventListener('click', () => {
          const on = !b.classList.contains('on');
          b.classList.toggle('on', on);
          b.setAttribute('aria-checked', String(on));
          if (onChange) onChange(on);
        });
        return row(label, hint, [b]);
      },
      select: ({ label, hint, options, value, onChange }) => {
        const s = h('select', 'ffs-select');
        (options || []).forEach(([v, t]) => { const o = h('option', '', t); o.value = v; if (String(v) === String(value)) o.selected = true; s.append(o); });
        s.addEventListener('change', () => onChange && onChange(s.value));
        return row(label, hint, [s]);
      },
      number: ({ label, hint, value, min, max, step, suffix, onChange }) => {
        const i = h('input', 'ffs-input');
        i.type = 'number';
        if (min != null) i.min = min;
        if (max != null) i.max = max;
        if (step != null) i.step = step;
        i.value = value == null ? '' : value;
        i.addEventListener('change', () => onChange && onChange(i.value === '' ? null : Number(i.value)));
        return row(label, hint, suffix ? [i, h('span', 'ffs-hint', suffix)] : [i]);
      },
      text: ({ label, hint, value, placeholder, password, onChange }) => {
        const i = h('input', 'ffs-input wide');
        i.type = password ? 'password' : 'text';
        i.value = value || '';
        if (placeholder) i.placeholder = placeholder;
        i.addEventListener('change', () => onChange && onChange(i.value));
        return row(label, hint, [i]);
      },
      choice: ({ label, hint, options, value, onChange }) => {
        const seg = h('div', 'ffs-seg');
        (options || []).forEach(([v, t]) => {
          const b = h('button', String(v) === String(value) ? 'on' : '', t);
          b.type = 'button';
          b.addEventListener('click', () => {
            seg.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
            if (onChange) onChange(v);
          });
          seg.append(b);
        });
        return row(label, hint, [seg]);
      },
      button: ({ label, hint, text, primary, onClick }) => {
        const b = h('button', 'ffs-btn' + (primary ? ' primary' : ''), text || label);
        b.type = 'button';
        if (onClick) b.addEventListener('click', onClick);
        return row(label, hint, [b]);
      }
    };

    // ---------- shared "Details" content (page / key / ToS) ----------
    // Built once from meta.details, which is the same facts as the script's own @fatfrog-* header
    // lines (word for word, not a paraphrase of them) - so there is exactly one place a script
    // writer decides what these say, and both Lily Pad's Details tab (which reads the header via
    // tools/build.js, before and after install) and the script's own standalone view (drawn here,
    // from meta.details, with no network request) show the same thing. The long write-up and any
    // screenshots stay Lily-Pad-only: those come from GitHub, which a script promising "no network
    // requests" can't fetch for itself.
    const cap1 = (s) => (s ? String(s).charAt(0).toUpperCase() + String(s).slice(1) : s);
    const detailsRows = () => {
      const d = meta.details || {};
      const rows = [];
      if (d.pages && d.pages.length) {
        rows.push(['Where it works', d.pages.map((p) => p.name).join(', ')]);
      }
      if (d.key) {
        const lvl = d.key.level === 'none' ? 'None' : cap1(d.key.level) + (d.key.optional ? ' (optional)' : '');
        rows.push(['API key', lvl + (d.key.why ? ' \u2014 ' + d.key.why : '')]);
        if (d.key.selections && d.key.selections.length) rows.push(['Key selections', d.key.selections.join(', ')]);
      }
      if (d.tos) {
        rows.push(['Data Storage', d.tos.storage]);
        rows.push(['Data Sharing', d.tos.sharing]);
        rows.push(['Purpose of Use', d.tos.purpose]);
        rows.push(['Key Storage & Sharing', d.tos.key]);
        rows.push(['Key Access Level', d.tos.level]);
      }
      if (d.sites && d.sites.length) {
        rows.push(['Also contacts', d.sites.map((s) => s.host + (s.why ? ' (' + s.why + ')' : '')).join('; ')]);
      }
      return rows.filter(([, v]) => v);
    };
    // For scripts using the DOM-based `ui.*` style: draw a "Details" section into any element.
    // The rows go in their own .ffs-details box. Their layout is set on each element itself (inline
    // styles), because a style sheet can lose: Lily Pad repeats the kit under its window's id, which
    // beats any class-only rule. The label takes 38% and the value fills the rest and wraps, so long
    // ToS values stay inside a phone-width pop-up, with or without Lily Pad.
    const renderDetails = (el) => {
      addKit();
      el.classList.add('ffs');
      const box = h('div', 'ffs-details');
      box.style.cssText = 'display:flex;flex-direction:column;gap:6px';
      box.append(ui.group('Details'));
      detailsRows().forEach(([label, value]) => {
        const v = h('span', '', value);
        v.style.cssText = 'text-align:right;white-space:normal;overflow-wrap:anywhere;color:#ddd';
        const r = row(label, '', [v]);
        r.style.flexWrap = 'nowrap';
        r.style.alignItems = 'flex-start';
        const [l, c] = r.children;
        l.style.flex = '0 0 38%';
        l.style.minWidth = '0';
        c.style.flex = '1 1 0';
        c.style.minWidth = '0';
        c.style.justifyContent = 'flex-end';
        box.append(r);
      });
      el.append(box);
    };
    // For scripts that build their settings as an HTML string (e.g. Folders): the same content,
    // as a ready-made fragment. cls lets the host script reuse one of its own CSS classes for spacing.
    const escD = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const detailsHtml = (cls) => {
      const rows = detailsRows();
      if (!rows.length) return '';
      return `<div class="${cls || ''}"><b>Details</b><br>` +
        rows.map(([l, v]) => `${escD(l)}: ${escD(v)}`).join('<br>') + '</div>';
    };

    // Draw one tab of this script's settings into el (used by the hub and by the own pop-up).
    const drawTab = (tab, el) => {
      addKit();
      el.innerHTML = '';
      el.classList.add('ffs');
      try { settings.render(tab, el); } catch (e) { el.append(ui.note('These settings could not be shown: ' + (e.message || e))); }
    };

    // ---------- frog symbols ----------
    // White line drawings for the frog tile (120 x 120 grid, stroke 7, within x 22–98, y 52–102).
    // The script sends its drawing to the hub, so new symbols never need a hub update:
    // add one here (and recopy the client), or pass iconPath directly.
    const FROG_SYMBOLS = {
      "hub": "M32 56H88A6 6 0 0 1 94 62V67A6 6 0 0 1 88 73H32A6 6 0 0 1 26 67V62A6 6 0 0 1 32 56ZM32 81H49A6 6 0 0 1 55 87V92A6 6 0 0 1 49 98H32A6 6 0 0 1 26 92V87A6 6 0 0 1 32 81ZM71 81H88A6 6 0 0 1 94 87V92A6 6 0 0 1 88 98H71A6 6 0 0 1 65 92V87A6 6 0 0 1 71 81Z",
      "attack": "M42 77a18 18 0 1 0 36 0a18 18 0 1 0 -36 0ZM60 52V62M60 92V102M35 77H45M75 77H85",
      "racing": "M36 100V56M36 58H86L76 70L86 82H36",
      "folders": "M28 63a6 6 0 0 1 6-6h15l7 7h30a6 6 0 0 1 6 6v24a6 6 0 0 1-6 6H34a6 6 0 0 1-6-6Z",
      "stock": "M28 96L48 76L62 86L90 58M74 58H90V74",
      "checklist": "M30 63l6 6 10-10M58 64H90M30 88l6 6 10-10M58 89H90",
      "tag": "M34 57H58L90 89L72 101L34 81ZM45 70a3 3 0 1 0 6 0a3 3 0 1 0 -6 0Z",
      "coin": "M39 78a21 21 0 1 0 42 0a21 21 0 1 0 -42 0ZM60 66V90M52 72H64a5 5 0 0 1 0 10H56a5 5 0 0 0 0 10H68",
      "gear": "M51 78a9 9 0 1 0 18 0a9 9 0 1 0 -18 0ZM60 56V62M60 94V100M38 78H44M76 78H82M44 62L48 66M72 90L76 94M44 94L48 90M72 66L76 62",
      "eye": "M24 77Q60 54 96 77Q60 100 24 77ZM51 77a9 9 0 1 0 18 0a9 9 0 1 0 -18 0"
    };

    // ---------- talking to the hub ----------
    const register = () => document.dispatchEvent(new CustomEvent(EV + 'register', { detail: JSON.stringify({
      id: meta.id, name: meta.name, version: meta.version,
      access: meta.access || '', selections: meta.selections || {}, reason: meta.reason || '',
      hasOwnKey: !!meta.hasOwnKey,
      keyOptional: !!meta.keyOptional, keyUse: String(meta.keyUse || ''),
      icon: meta.icon || '', iconPath: meta.iconPath || FROG_SYMBOLS[meta.icon] || '',
      visibility: meta.visibility || 'public', audience: meta.audience || '',
      tabs: tabs.map((t) => ({ id: String(t.id), label: String(t.label) })),
      hasSettings: !!settings || typeof meta.onOpenSettings === 'function',
      storage: Array.isArray(meta.storage) ? meta.storage : [],
      switchable: !!FatFrogSwitchedOff.checked,
      siteWide: !!meta.siteWide,
      pageUrl: String(meta.pageUrl || ''), pageName: String(meta.pageName || '')
    }) }));
    register();                                        // hub already running
    document.addEventListener(EV + 'ready', register); // hub started after this script

    // The hub asks this script to draw a settings tab into an area of the hub.
    document.addEventListener(EV + 'render-settings', (e) => {
      const d = detail(e);
      if (d.id !== meta.id || !settings) return;
      const el = document.getElementById(d.mount);
      if (el) drawTab(d.tab || tabs[0].id, el);
    });
    // Older style: the hub asks the script to open its own pop-up.
    document.addEventListener(EV + 'open-settings', (e) => {
      if (detail(e).id !== meta.id) return;
      if (settings) openPanel(meta.id);
      else if (typeof meta.onOpenSettings === 'function') meta.onOpenSettings();
    });

    // ---------- shared Fat Frog settings button and pop-up ----------
    // Every Fat Frog script on the page announces itself, and each keeps the full list. So
    // whichever script draws the page's one Fat Frog button can show every script's settings:
    // its own directly, the others by asking them to draw into the pop-up (render-settings).
    const EVP = 'fatfrog:page:';
    const COG_ID = 'fatfrog-cog';
    const safePath = (d) => (typeof d === 'string' && /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]{1,1500}$/.test(d) ? d : '');
    const tabList = (list) => list.map((t) => ({ id: String(t.id).slice(0, 30), label: String(t.label || t.id).slice(0, 30) }));
    const onPage = new Map();
    const meInfo = () => ({ id: String(meta.id), name: String(meta.name || meta.id), version: String(meta.version || ''),
      iconPath: safePath(meta.iconPath || FROG_SYMBOLS[meta.icon] || ''), tabs: tabList(tabs), siteWide: !!meta.siteWide });
    const announce = () => { if (settings) document.dispatchEvent(new CustomEvent(EVP + 'join', { detail: JSON.stringify(meInfo()) })); };
    document.addEventListener(EVP + 'join', (e) => {
      const d = detail(e);
      if (!d || typeof d.id !== 'string' || !d.id || !Array.isArray(d.tabs)) return;
      const id = d.id.slice(0, 60);
      onPage.set(id, { id, name: String(d.name || id).slice(0, 80), version: String(d.version || '').slice(0, 20), iconPath: safePath(d.iconPath), tabs: tabList(d.tabs.slice(0, 8)), siteWide: !!d.siteWide });
    });
    document.addEventListener(EVP + 'hello', announce); // a script that started later asks who's here

    const FROG_TILE = '<circle cx="33" cy="30" r="18" fill="#3BAA4F"/><circle cx="87" cy="30" r="18" fill="#3BAA4F"/><rect x="6" y="32" width="108" height="82" rx="26" fill="#3BAA4F"/>' +
      '<circle cx="33" cy="28" r="10.5" fill="#fff"/><circle cx="87" cy="28" r="10.5" fill="#fff"/><circle cx="35.5" cy="29.5" r="5.5" fill="#10241A"/><circle cx="89.5" cy="29.5" r="5.5" fill="#10241A"/>';
    const frogSvg = (path, size) => `<svg viewBox="0 0 120 120" width="${size}" height="${size}" aria-hidden="true">${FROG_TILE}` +
      (path ? `<path d="${path}" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/>`
        : '<path d="M38 74 Q60 94 82 74" fill="none" stroke="#10241A" stroke-width="6.5" stroke-linecap="round"/>') + '</svg>';

    // Frog row: one line that scrolls sideways when it doesn't fit (phones). Fades the edge that
    // has more to scroll to, and keeps the selected script in view.
    const pickScroll = (row) => {
      const edges = () => {
        const max = row.scrollWidth - row.clientWidth;
        row.classList.toggle('fade-l', row.scrollLeft > 2);
        row.classList.toggle('fade-r', max > 2 && row.scrollLeft < max - 2);
      };
      row.addEventListener('scroll', edges, { passive: true });
      return () => {
        const on = row.querySelector('button.on');
        if (on) row.scrollLeft = Math.max(0, on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2);
        edges();
      };
    };

    let panel = null;
    let mountSeq = 0;
    const escKey = (e) => { if (e.key === 'Escape') closePanel(); };
    const closePanel = () => { if (panel) { panel.remove(); panel = null; } document.removeEventListener('keydown', escKey); };
    // The shared pop-up (no hub): script picker (if more than one script), tabs, content.
    const openPanel = (startId, startTab) => {
      addKit();
      closePanel();
      // Site-wide scripts (e.g. Folders) aren't part of any one page, so they stay out of the page's
      // picker; they're only listed when their own settings were asked for.
      const list = [...onPage.values()].filter((s) => !s.siteWide || s.id === startId).sort((a, b) => a.name.localeCompare(b.name));
      if (!list.length) return;
      const multi = list.length > 1;
      const ov = h('div');
      ov.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.6);display:flex;align-items:flex-start;justify-content:center;padding-top:6vh';
      const box = h('div');
      box.style.cssText = 'width:min(520px,94vw);max-height:86vh;overflow:auto;background:#222;color:#ddd;border:1px solid #444;border-top:3px solid #4CC261;border-radius:8px;font:13px Arial,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.6)';
      const head = h('div');
      head.style.cssText = 'display:flex;align-items:center;gap:10px;padding:12px 14px;background:#2c2c2c;border-bottom:1px solid #3a3a3a;position:sticky;top:0;z-index:1';
      const title = h('b');
      title.style.cssText = 'font-size:16px;color:#fff;flex:1';
      const sub = h('small');
      sub.style.color = '#888';
      const x = h('button', '', '×');
      x.style.cssText = 'background:none;border:0;color:#aaa;font-size:24px;line-height:1;cursor:pointer;padding:0 4px';
      x.setAttribute('aria-label', 'Close');
      x.addEventListener('click', closePanel);
      head.append(title, sub, x);
      box.append(head);
      let pick = null;
      if (multi) {
        pick = h('div', 'ffs-pick');
        list.forEach((s) => {
          const b = h('button');
          b.type = 'button';
          b.dataset.id = s.id;
          b.innerHTML = frogSvg(s.iconPath, 24);
          b.append(h('span', '', s.name));
          b.addEventListener('click', () => show(s));
          pick.append(b);
        });
        box.append(pick);
      }
      const settle = pick ? pickScroll(pick) : null;
      const bar = h('div', 'ffs-tabs');
      const body = h('div');
      body.style.padding = '14px';
      box.append(bar, body);
      ov.append(box);
      ov.addEventListener('click', (e) => { if (e.target === ov) closePanel(); });
      document.body.append(ov);
      document.addEventListener('keydown', escKey);
      panel = ov;

      function show(s, tab) {
        const ts = s.tabs.length ? s.tabs : [{ id: 'main', label: 'Settings' }];
        const t = ts.find((y) => y.id === tab) || ts[0];
        const where = multi ? pageTitle() : '';
        title.textContent = multi ? (where || 'Fat Frog settings') : s.name;
        sub.textContent = multi ? (where ? 'Fat Frog settings' : 'this page') : (s.version ? 'v' + s.version : '');
        if (pick) pick.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.id === s.id));
        if (settle) settle();
        bar.innerHTML = '';
        bar.style.display = ts.length > 1 ? '' : 'none';
        ts.forEach((y) => {
          const b = h('button', y.id === t.id ? 'on' : '', y.label);
          b.type = 'button';
          b.addEventListener('click', () => show(s, y.id));
          bar.append(b);
        });
        body.innerHTML = '';
        body.id = 'fatfrog-mount-' + (++mountSeq) + '-' + Math.random().toString(36).slice(2, 7);
        if (s.id === meta.id) drawTab(t.id, body);
        else document.dispatchEvent(new CustomEvent(EV + 'render-settings', { detail: JSON.stringify({ id: s.id, tab: t.id, mount: body.id }) }));
      }
      show(list.find((s) => s.id === startId) || list.find((s) => s.id === meta.id) || list[0], startTab);
    };

    // The one Fat Frog button: a small one-colour frog just before the page's name, inside the heading
    // itself. It's sized in em and coloured with the heading's own text colour, so it always matches
    // the heading's text, on every page and screen size, without copying or measuring anything else
    // on Torn's page. Every part carries inline !important styles so page CSS can't restyle it.
    const COG_SVG = () => {
      const w = (c) => `style="fill:${c} !important;stroke:none !important"`;
      return '<svg viewBox="0 0 120 120" aria-hidden="true" focusable="false" style="display:block !important;width:100% !important;height:100% !important;visibility:visible !important;opacity:1 !important;overflow:visible !important;margin:0 !important">' +
        '<defs><mask id="fatfrog-cog-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="120" height="120">' +
        `<circle cx="33" cy="30" r="18" ${w('#fff')}/><circle cx="87" cy="30" r="18" ${w('#fff')}/><rect x="6" y="32" width="108" height="82" rx="26" ${w('#fff')}/>` +
        `<circle cx="35.5" cy="29.5" r="7.5" ${w('#000')}/><circle cx="89.5" cy="29.5" r="7.5" ${w('#000')}/>` +
        '<path d="M38 74 Q60 94 82 74" style="fill:none !important;stroke:#000 !important;stroke-width:9px !important;stroke-linecap:round !important"/></mask></defs>' +
        '<path d="M0 0H120V120H0Z" mask="url(#fatfrog-cog-mask)" style="fill:currentColor !important;stroke:none !important"/></svg>';
    };
    // Size and position, all relative to the heading's own font (em), so nothing is measured:
    // the frog is about the height of the heading's capitals and sits on the same line, centred on
    // the text. The padding widens the tap area on phones; the matching negative margin keeps that
    // from moving the heading's text.
    const COG_STYLE = 'display:inline-block !important;position:relative !important;box-sizing:content-box !important;' +
      'width:.9em !important;height:.9em !important;vertical-align:-.1em !important;' +
      'padding:.3em !important;margin:-.3em .05em -.3em -.3em !important;' +
      'color:inherit !important;opacity:.85 !important;cursor:pointer !important;text-decoration:none !important;' +
      'line-height:0 !important;float:none !important;background:none !important;border:0 !important';
    // The name of the Torn page you're on (e.g. "Hospital"), for the shared pop-up's heading.
    const titleHost = () => document.querySelector('div[class^="titleContainer"], div[class*=" titleContainer"], .content-title, .crimes-app-header');
    const heading = () => { const host = titleHost(); return host ? host.querySelector('h4, h1, h2') : null; };
    const pageTitle = () => {
      const el = (heading() || titleHost() || document.createElement('i')).cloneNode(true);
      el.querySelectorAll('#' + COG_ID + ', button, svg, script, style').forEach((n) => n.remove());
      return (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
    };
    const cogClick = (e) => {
      // Stop here, so a heading that does something when clicked (e.g. a profile name's "click to
      // copy") doesn't react to a tap on the frog.
      e.preventDefault();
      e.stopPropagation();
      if (api.installed()) document.dispatchEvent(new CustomEvent(EV + 'open', { detail: JSON.stringify({ page: 'this' }) }));
      else openPanel();
    };
    // Which client drew the button, for fault-finding (shown by the Fat Frog Diagnose tool).
    const CLIENT_STAMP = '2026-12-27a';
    // Several scripts can carry different copies of this client. The newest copy wins: it replaces
    // a button drawn by an older one (no stamp counts as oldest), so one out-of-date script can't
    // leave the page with a broken button.
    const olderCog = (el) => !!el && (el.dataset.fatfrogClient || '') < CLIENT_STAMP;
    // Where the frog goes: first thing inside the page's heading. If a page's title bar has no
    // heading element, first thing in the title bar instead.
    const cogSpot = () => heading() || titleHost();
    const ensureCog = () => {
      const old = document.getElementById(COG_ID);
      const spot = cogSpot();
      if (old && !olderCog(old) && spot && old.parentElement === spot) return;
      if (!spot) return;
      if (old) old.remove();
      const b = document.createElement('a');
      b.id = COG_ID;
      b.href = '#';
      b.setAttribute('role', 'button');
      // No title attribute: on phones it becomes a tooltip that can get stuck.
      b.setAttribute('aria-label', 'Fat Frog settings');
      b.dataset.fatfrogBy = String(meta.id) + ' ' + String(meta.version || '');
      b.dataset.fatfrogClient = CLIENT_STAMP;
      b.setAttribute('style', COG_STYLE);
      b.innerHTML = COG_SVG();
      b.addEventListener('click', cogClick);
      spot.insertBefore(b, spot.firstChild);
    };

    if (settings) {
      onPage.set(String(meta.id), meInfo());
      announce();
      document.dispatchEvent(new CustomEvent(EVP + 'hello'));
      if (meta.cog !== false && !meta.siteWide) {
        // Put the button back on the next frame if Torn redraws the page title (local layout only).
        let frame = 0;
        ensureCog();
        new MutationObserver(() => {
          if (frame) return;
          const cog = document.getElementById(COG_ID);
          if (!cog || olderCog(cog) || cog.parentElement !== cogSpot()) frame = requestAnimationFrame(() => { frame = 0; ensureCog(); });
        }).observe(document.documentElement, { childList: true, subtree: true });
      }
    }

    const compact = (n) => {
      const a = Math.abs(n);
      for (const [v, s] of [[1e12, 't'], [1e9, 'b'], [1e6, 'm'], [1e3, 'k']]) {
        if (a >= v) { const x = n / v; return parseFloat(x.toFixed(Math.abs(x) >= 100 ? 0 : Math.abs(x) >= 10 ? 1 : 2)) + s; }
      }
      return String(Math.round(n));
    };

    const api = {
      installed: () => !!document.documentElement.dataset.fatfroghub,
      ui,
      // The script's own page/key/ToS facts (see meta.details above), for standalone use only -
      // call these when !api.installed(), since Lily Pad's own Details tab covers it otherwise.
      renderDetails,
      detailsHtml,
      // Open this script's settings: as a page in the hub if installed, otherwise its own pop-up.
      openSettings: (tab) => {
        if (api.installed() && settings) {
          document.dispatchEvent(new CustomEvent(EV + 'open', { detail: JSON.stringify({ id: meta.id, tab: tab || '' }) }));
        } else if (settings) openPanel(meta.id, tab);
        else if (typeof meta.onOpenSettings === 'function') meta.onOpenSettings();
      },
      settings: () => { const s = Object.assign({ numberFormat: 'full', timeFormat: 'tct' }, read()); delete s.apiKey; return s; },
      key: (own) => own || read().apiKey || '',
      setOwnKey: (has) => { meta.hasOwnKey = !!has; register(); },
      // Optional-key scripts: tell the hub whether the user chose the shared key, their own, or none.
      setKeyUse: (use) => { meta.keyUse = String(use || ''); register(); },
      number: (n) => (read().numberFormat === 'compact' ? compact(Number(n) || 0) : (Number(n) || 0).toLocaleString('en-US')),
      money: (n) => { const v = Number(n) || 0; return (v < 0 ? '-$' : '$') + api.number(Math.abs(v)); },
      time: (ts) => { const d = new Date(Number(ts) * 1000); return read().timeFormat === 'local' ? d.toLocaleTimeString() : d.toISOString().slice(11, 19) + ' TCT'; },
      open: () => document.dispatchEvent(new CustomEvent(EV + 'open')),
      onChange: (cb) => {
        document.addEventListener(EV + 'changed', () => cb(api.settings()));
        window.addEventListener('storage', (e) => { if (e.key === STORE) cb(api.settings()); });
      }
    };
    return api;
  }
  // <<< fatfrog-client <<<

  // Fat Frog Status needs no API key at all, so it declares no access level (blank, not
  // 'public' - that's Torn's lowest *key* tier and would make the hub expect a key).
  const hub = FatFrogHubClient({
    id: 'status',
    name: 'Fat Frog Status',
    version: '0.9.4', // keep in step with @version and VERSION above (tools/build.js checks this)
    access: '',
    hasOwnKey: false,
    icon: 'eye',
    visibility: 'public',
    // Saved settings Lily Pad can back up and restore (no keys or caches).
    storage: ['fatfrog:status:v1'],
    // Hiding icons isn't about any one page, so it's listed in the hub's main list only, never in
    // a page's picker, and it never draws the Fat Frog button. Without the hub, its own settings
    // box is embedded directly on preferences.php (see initOwnSettingsBox) since it has no other
    // on-page element to hang a shortcut off.
    siteWide: true,
    // Word for word the @fatfrog-page / @fatfrog-key / @fatfrog-tos-* header lines above.
    details: {
      pages: [{ name: 'Everywhere' }],
      key: { level: 'none', optional: false },
      tos: {
        storage: "Only locally (which icons you've hidden, and the names of icons it has seen on your sidebar)",
        sharing: 'Nobody',
        purpose: 'Public community tools (hides the sidebar status icons you choose)',
        key: 'Not stored / Not shared (no API key is used)',
        level: 'None (no API key used)'
      }
    },
    settings: {
      tabs: [{ id: 'icons', label: 'Icons' }],
      render(tab, el) { renderSettingsInto(el); }
    }
  });

  /* ---------------- start ---------------- */

  function start() {
    ensureStyleTag();
    applyStyle();
    watchSidebar();
    if (location.pathname === '/preferences.php') initOwnSettingsBox();
  }
  if (document.documentElement) start();
  else {
    const mo = new MutationObserver(() => { if (document.documentElement) { mo.disconnect(); start(); } });
    mo.observe(document, { childList: true });
  }
})();
