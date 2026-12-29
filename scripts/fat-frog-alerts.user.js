// ==UserScript==
// @name         Fat Frog Alerts
// @namespace    fatfrog.torn.alerts
// @version      0.1.9
// @description  A slim bar of alert chips on every Torn page: drug and booster cooldowns, no race, no organized crime, no virus being coded, unused refills, Jewelry Store, Big Al's and Pharmacy security, and trades about to expire. You choose the alerts and their colors. Needs an API key (Public or Minimal; Limited for the trade alert only).
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-alerts.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-alerts.user.js
// @fatfrog-id   alerts
// @fatfrog-icon M40 88H80L74 79V70A14 14 0 0 0 46 70V79ZM54 97A7 7 0 0 0 66 97
// @fatfrog-summary A bar of alerts you choose: cooldowns, races, organized crime, refills, shop security and trades
// @fatfrog-notes New alert: Not coding a virus, for when your computer is idle. It's off until you switch it on, and needs a Minimal key.
// @fatfrog-page Everywhere
// @fatfrog-key minimal
// @fatfrog-key-why Checks the alerts you turn on: cooldowns, refills, racing, organized crime, virus coding and shop security. Only the trade alert needs a Limited key
// @fatfrog-key-selections user.cooldowns, user.refills, user.icons, user.organizedcrime, user.virus, user.trades, torn.shoplifting, key.info
// @fatfrog-tos-storage Only locally (settings, snoozes, the last cooldowns, refills, racing, organized crime, virus coding, shop security and trade times read, recent API call times, and your key’s level and last 4 characters)
// @fatfrog-tos-sharing Nobody
// @fatfrog-tos-purpose Personal gain (reminders about your own cooldowns, refills, races, crimes, viruses and trades)
// @fatfrog-tos-key Not stored / Not shared (uses the Lily Pad key); without Lily Pad: Stored / Used only for automation (its own key, on this device, never shared)
// @fatfrog-tos-level Minimal (user cooldowns, refills, icons, organizedcrime, virus; torn shoplifting; key info). Limited only for the trade alert (user trades)
// ==/UserScript==

/*
 * COMPLIANCE NOTES
 * - Automatic requests go to api.torn.com only, and only for alerts that are switched on, while the tab
 *   is visible: at most one user call and one shoplifting call a minute, and one trades call every two
 *   minutes, shared between open tabs (usually far fewer, as the status icons on the page answer most of
 *   it). One more is made when a cooldown or trade starts. The key's own level is checked when it changes.
 * - Nothing is ever requested from, clicked on or submitted to torn.com. A chip is an ordinary link:
 *   one tap opens one page.
 * - From the page you're on it only reads which of your own status icons are showing.
 * - The page watcher only puts the bar back if Torn redraws the page. No outside sites, no websockets.
 * - The Terms of Service are the @fatfrog-tos-* lines above. They're shown under the key box when Lily Pad
 *   isn't installed, and on Lily Pad's Details tab when it is.
 */

(function () {
  'use strict';
  if (FatFrogSwitchedOff({ id: 'alerts', name: 'Fat Frog Alerts', version: '0.1.9' })) return; // switched off in Lily Pad

  const VERSION = '0.1.9'; // keep in step with @version and the version given to FatFrogHubClient
  const root = document.documentElement;
  if (window.top !== window.self || root.dataset.fatfrogAlerts) return; // one copy per page
  root.dataset.fatfrogAlerts = VERSION;
  root.dataset.fatfrogAlertsShares = '1'; // tells Fat Frog Chain that the chips can go in its bar

  const SETTINGS = 'fatfrog:alerts:settings';
  const SNOOZE = 'fatfrog:alerts:snooze';
  const CACHE = 'fatfrog:alerts:cache';
  const OWN_KEY = 'fatfrog:alerts:own-key';
  const MIN = 60e3, HOUR = 60 * MIN, DAY = 24 * HOUR;
  const JEWELRY = 24, BIG_AL = 23, PHARMACY = 218; // Torn's shop numbers

  /* ---------------- the alerts ---------------- */

  const COLORS = { green: '#4CC261', blue: '#6CB8FF', yellow: '#FFD43B', orange: '#FF9F43', red: '#FF7B7B', pink: '#FF9AD5', purple: '#C3A3FF', white: '#E8E8E8' };
  const LEVELS = ['', 'Public', 'Minimal', 'Limited', 'Full'];
  const CRIMES = 'https://www.torn.com/page.php?sid=crimes#/shoplifting';
  const POINTS = 'https://www.torn.com/page.php?sid=points';

  const RESET = { label: 'Time from daily reset', hint: 'Shows once 00:00 TCT is this close. 24 = all day.', suffix: 'hours', min: 0.5, max: 24, step: 0.5, def: 2, ms: HOUR };

  // level: lowest key that can read it. sel: the API selection. icon: its name in ICONS. show(): { text, url? } or null.
  const ALERTS = [
    { id: 'trade', icon: 'trades', label: 'Trade about to expire', hint: 'Opens the trade that expires first.', level: 3, sel: 'user.trades', on: false, color: 'red', url: 'https://www.torn.com/trade.php',
      num: { label: 'Show when it expires within', suffix: 'min', min: 1, max: 360, def: 60, ms: MIN },
      show: () => {
        const list = running('trades') === false ? null : fresh('trades', 10 * MIN);
        const t = list && list.filter((x) => x.until > Date.now()).sort((a, b) => a.until - b.until)[0];
        return t && t.until - Date.now() <= limit('trade') ? { text: 'Trade expires in ' + left(t.until), url: 'https://www.torn.com/trade.php#step=view&ID=' + t.id } : null;
      } },
    { id: 'cluster', label: 'Cluster Ring', hint: 'Shows when the Jewelry Store\'s cameras and guard are all down. You also need shoplifting skill 100 and 0% notoriety there, which the API doesn\'t show.', level: 1, sel: 'torn.shoplifting', on: false, color: 'purple', url: CRIMES,
      show: () => {
        const s = shop(JEWELRY);
        return s && s.length && s.every((x) => x.off) ? { text: 'Jewelry Store security down · check notoriety' } : null;
      } },
    { id: 'bigal', label: 'Big Al\'s security', hint: 'Shoplifting at Big Al\'s Gun Shop.', level: 1, sel: 'torn.shoplifting', on: false, color: 'orange', url: CRIMES,
      pick: { label: 'Show when', def: 'any', options: [['any', 'Either is down'], ['cam', 'Cameras are down'], ['guard', 'Guards are down'], ['both', 'Both are down']] },
      show: () => {
        const s = shop(BIG_AL);
        if (!s) return null;
        const down = (re) => s.some((x) => re.test(x.title) && x.off);
        const cam = down(/camera/i), guard = down(/guard/i);
        const want = S.bigal.pick;
        if (!(want === 'cam' ? cam : want === 'guard' ? guard : want === 'both' ? cam && guard : cam || guard)) return null;
        return { text: 'Big Al\'s ' + (cam && guard ? 'cameras + guards' : cam ? 'cameras' : 'guards') + ' down' };
      } },
    { id: 'pharmacy', label: 'Pharmacy security', hint: 'Shows when the Pharmacy\'s cameras and checkpoint are both down.', level: 1, sel: 'torn.shoplifting', on: false, color: 'white', url: CRIMES,
      show: () => {
        const s = shop(PHARMACY);
        const down = (re) => s.some((x) => re.test(x.title) && x.off);
        return s && down(/camera/i) && down(/checkpoint/i) ? { text: 'Pharmacy security down' } : null;
      } },
    { id: 'drug', icon: 'drug', label: 'Drug cooldown', level: 2, sel: 'user.cooldowns', on: true, color: 'green', url: 'https://www.torn.com/item.php#drugs-items',
      num: { label: 'Show when under', hint: '0 = only when it\'s over', suffix: 'min', min: 0, max: 1440, def: 0, ms: MIN },
      show: () => cooldown('drug', 'Drug', 'No drug cooldown') },
    { id: 'booster', icon: 'booster', label: 'Booster cooldown', level: 2, sel: 'user.cooldowns', on: true, color: 'blue', url: 'https://www.torn.com/item.php#boosters-items',
      num: { label: 'Show when under', hint: '0 = only when it\'s over', suffix: 'hours', min: 0, max: 48, step: 0.5, def: 0, ms: HOUR },
      show: () => cooldown('booster', 'Booster', 'No booster cooldown') },
    { id: 'race', icon: 'racing', label: 'Not in a race', level: 1, sel: 'user.icons', on: true, color: 'yellow', url: 'https://www.torn.com/page.php?sid=racing',
      show: () => (running('racing') === false ? { text: 'Not in a race' } : null) },
    { id: 'oc', icon: 'oc', label: 'Not in an organized crime', level: 2, sel: 'user.organizedcrime', on: true, color: 'pink', url: 'https://www.torn.com/factions.php?step=your#/tab=crimes',
      show: () => (running('oc') === false ? { text: 'No organized crime' } : null) },
    { id: 'virus', label: 'Not coding a virus', hint: 'Shows when you aren\'t programming a virus on your computer. You need a computer and the right education course.', level: 2, sel: 'user.virus', on: false, color: 'purple', url: 'https://www.torn.com/pc.php',
      show: () => (fresh('virus', 15 * MIN) === 0 ? { text: 'Not coding a virus' } : null) },
    { id: 'energy', label: 'Energy refill not used', level: 2, sel: 'user.refills', on: true, color: 'green', url: POINTS, num: RESET,
      show: () => refill('energy', 'Energy refill unused') },
    { id: 'nerve', label: 'Nerve refill not used', level: 2, sel: 'user.refills', on: true, color: 'red', url: POINTS, num: RESET,
      show: () => refill('nerve', 'Nerve refill unused') }
  ];

  /* ---------------- storage ---------------- */

  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } };
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});

  let S = {};
  function readSettings() {
    const saved = obj(load(SETTINGS, {}));
    S = {};
    ALERTS.forEach((a) => {
      const v = obj(saved[a.id]);
      S[a.id] = {
        on: typeof v.on === 'boolean' ? v.on : a.on,
        color: COLORS[v.color] ? v.color : a.color,
        num: a.num ? (Number.isFinite(v.num) ? Math.min(a.num.max, Math.max(a.num.min, v.num)) : a.num.def) : undefined,
        pick: a.pick ? (a.pick.options.some(([x]) => x === v.pick) ? v.pick : a.pick.def) : undefined
      };
    });
  }
  // Only what the player changed is stored, so a later change of default reaches everyone.
  function change(id, patch) {
    const saved = obj(load(SETTINGS, {}));
    saved[id] = Object.assign(obj(saved[id]), patch);
    store(SETTINGS, saved);
    readSettings();
    hub.setOwnKey(!hub.installed() && !!ownKey()); // tells Lily Pad which key the chosen alerts need
    render();
    refresh();
  }
  readSettings();

  // { user..., at: { name: time read }, asked: { selection: time }, tail, denied: [selection], info: {rank, selections},
  //   icon: { name: last status icon } }
  let cache = {};
  function readCache() {
    cache = obj(load(CACHE, {}));
    ['at', 'asked', 'icon'].forEach((k) => { cache[k] = obj(cache[k]); });
    if (!Array.isArray(cache.denied)) cache.denied = [];
  }
  readCache();
  // Another tab may have written since: re-read, apply the change, save.
  function updateCache(fn) { readCache(); fn(cache); store(CACHE, cache); }

  /* ---------------- reading the values ---------------- */

  // A value read less than maxAge ago, else undefined (so old data never raises an alert).
  function fresh(name, maxAge) {
    const at = cache.at[name] || 0;
    return at && Date.now() - at < maxAge && at <= Date.now() + MIN ? cache[name] : undefined;
  }
  const alertOf = (id) => ALERTS.find((a) => a.id === id);
  const limit = (id) => (S[id].num || 0) * alertOf(id).num.ms;
  const shop = (id) => { const s = fresh('shops', 3 * MIN); return s && s[id]; };
  const today = (t) => Math.floor(t / DAY); // Torn's day is the UTC day
  function left(until) {
    const m = Math.floor((until - Date.now()) / MIN);
    if (m < 1) return 'under 1m';
    return m < 60 ? m + 'm' : Math.floor(m / 60) + 'h' + (m % 60 ? ' ' + (m % 60) + 'm' : '');
  }
  function cooldown(id, name, clear) {
    const on = running(id);
    if (on === false) return { text: clear };
    const until = fresh(id, 10 * MIN);
    if (!on || !limit(id) || typeof until !== 'number') return null;
    if (until <= Date.now()) return null; // the icon says there's one: a new one, not read yet
    return until - Date.now() < limit(id) ? { text: name + ' cooldown ' + left(until) } : null;
  }
  function refill(id, text) {
    const used = fresh(id, 10 * MIN);
    if (used !== false || today(cache.at[id]) !== today(Date.now())) return null;
    const reset = (today(Date.now()) + 1) * DAY;
    if (reset - Date.now() > limit(id)) return null;
    return { text: text + (limit(id) < DAY ? ' · resets in ' + left(reset) : '') };
  }
  /* ---------------- status icons ---------------- */

  // Your own status icons on the page you're on change the moment something starts or ends, so they decide
  // whether a cooldown, race, organized crime or trade is running. The API is only asked for what they can't
  // show: time left. Torn has no way to hide them; Fat Frog Status hides them by style only, so they're still
  // on the page to be read.
  const ICONS = { drug: [49, 50, 51, 52, 53], booster: [39, 40, 41, 42, 43], racing: [17], oc: [85, 86, 89], trades: [37] };
  const OC_DONE = 90; // a completed crime: the icon doesn't say whether you're in a new one
  let shown = null;        // the icon numbers on the page, null if it has none
  let shownSince = 0;
  const was = {}, leftAt = {}; // each of ours: was it there last time, and when did it go
  function readIcons() {
    const ids = [];
    document.querySelectorAll('ul[class*="status-icons"] > li, ul[class*="statusIcons"] > li').forEach((li) => {
      const m = /(?:^|\s)icon(\d+)_/.exec(li.className);
      if (m) ids.push(+m[1]);
    });
    shown = ids.length ? ids : null;
    if (!shown) { shownSince = 0; return; }
    if (!shownSince) shownSince = Date.now();
    Object.keys(ICONS).forEach((k) => {
      const on = !!iconOf(k);
      if (was[k] && !on) leftAt[k] = Date.now();
      was[k] = on;
    });
    // Gone: the next one is new, so its time is read straight away.
    const over = Object.keys(ICONS).filter((k) => cache.icon[k] && onPage(k) === false);
    if (over.length) updateCache((c) => over.forEach((k) => { c.icon[k] = 0; }));
  }
  const iconOf = (k) => (shown && ICONS[k].find((i) => shown.includes(i))) || 0;
  // true / false, null when this page can't say, undefined while it's settling (Torn redraws the icons).
  function onPage(k) {
    if (!shown) return null;
    if (iconOf(k)) return true;
    if (k === 'oc' && shown.includes(OC_DONE)) return null;
    return Date.now() - Math.max(shownSince, leftAt[k] || 0) < 900 ? undefined : false;
  }
  function fromApi(k) {
    const v = fresh(k, 10 * MIN);
    if (v === undefined) return undefined;
    return k === 'trades' ? v.some((x) => x.until > Date.now()) : typeof v === 'number' ? v > Date.now() : v;
  }
  // Is it running? undefined = not known.
  function running(k) {
    const p = onPage(k);
    return p === null ? fromApi(k) : p;
  }
  const onPc = () => location.pathname === '/pc.php';
  // How long the last API reading will do for an alert (Infinity = the API isn't needed).
  function every(a) {
    if (snoozed(a.id)) return Infinity;
    if (a.sel === 'torn.shoplifting') return MIN;
    if (a.sel === 'user.refills') {
      // Nothing is asked before the player's "Time from daily reset", nor once it's used.
      const same = cache.at[a.id] && today(cache.at[a.id]) === today(Date.now());
      if ((same && cache[a.id] === true) || (today(Date.now()) + 1) * DAY - Date.now() > limit(a.id)) return Infinity;
      return MIN; // unused: checked often, so the alert goes once you use it
    }
    if (a.sel === 'user.virus') {
      // No status icon for it, but it can only be started on your computer's page: checked there and right after.
      if (onPc()) return MIN;
      if (cache.pc) return 0;
      return cache.virus > Date.now() ? 6 * HOUR : cache.virus ? MIN : 10 * MIN;
    }
    const k = a.icon, p = onPage(k), often = k === 'trades' ? 2 * MIN : MIN;
    if (p === null) return shown ? 5 * MIN : often;
    if (!p || !a.num || !limit(a.id)) return Infinity; // the icon says it all
    // Time left is needed. Boosters and trades can be extended, so it's read again before and while it shows.
    if (iconOf(k) !== cache.icon[k]) return 0;
    const v = cache[k];
    const until = k === 'trades' ? Math.min(...(v || []).map((x) => x.until).filter((x) => x > Date.now())) : v;
    if (!(until > Date.now()) || until === Infinity) return often;
    return until - Date.now() > limit(a.id) ? 30 * MIN : 5 * MIN;
  }

  /* ---------------- Lily Pad (optional) ---------------- */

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

  const ownKey = () => String(load(OWN_KEY, '') || '');
  const active = () => ALERTS.filter((a) => S[a.id].on);
  // What the shared key must cover. Trades are left out: only that one alert needs a Limited key, so its
  // own setting says when the key is too low instead of Lily Pad warning on every page.
  const needed = () => active().filter((a) => a.level < 3);
  const hub = FatFrogHubClient({
    id: 'alerts',
    name: 'Fat Frog Alerts',
    version: '0.1.9',
    get access() { return needed().some((a) => a.level === 2) ? 'minimal' : needed().length ? 'public' : ''; },
    get selections() {
      const out = {};
      needed().forEach((a) => { const [c, s] = a.sel.split('.'); out[c] = [...new Set((out[c] || []).concat(s))]; });
      return out;
    },
    reason: 'Checks the alerts you turn on. Only the trade alert needs a Limited key',
    hasOwnKey: false,
    iconPath: 'M40 88H80L74 79V70A14 14 0 0 0 46 70V79ZM54 97A7 7 0 0 0 66 97',
    visibility: 'public',
    siteWide: true,
    storage: ['fatfrog:alerts:settings'],
    // Word for word the @fatfrog-page / -key / -tos header lines.
    details: {
      pages: [{ name: 'Everywhere' }],
      key: { level: 'minimal', optional: false, why: 'Checks the alerts you turn on: cooldowns, refills, racing, organized crime, virus coding and shop security. Only the trade alert needs a Limited key', selections: ['user.cooldowns', 'user.refills', 'user.icons', 'user.organizedcrime', 'user.virus', 'user.trades', 'torn.shoplifting', 'key.info'] },
      tos: {
        storage: 'Only locally (settings, snoozes, the last cooldowns, refills, racing, organized crime, virus coding, shop security and trade times read, recent API call times, and your key’s level and last 4 characters)',
        sharing: 'Nobody',
        purpose: 'Personal gain (reminders about your own cooldowns, refills, races, crimes, viruses and trades)',
        key: 'Not stored / Not shared (uses the Lily Pad key); without Lily Pad: Stored / Used only for automation (its own key, on this device, never shared)',
        level: 'Minimal (user cooldowns, refills, icons, organizedcrime, virus; torn shoplifting; key info). Limited only for the trade alert (user trades)'
      }
    },
    settings: { tabs: [{ id: 'alerts', label: 'Alerts' }], render: (tab, el) => drawSettings(el) }
  });
  // With Lily Pad: always its shared key. Without it: this script's own. Never Torn PDA's.
  const apiKey = () => (hub.installed() ? hub.key('') : ownKey());

  /* ---------------- what the key can read ---------------- */

  const tail = (k) => String(k).slice(-4);
  function keyInfo() {
    const k = apiKey();
    if (!k) return null;
    const h = hub.installed() ? hub.settings().keyInfo : null;
    if (h && h.tail === tail(k)) return h;
    return cache.tail === tail(k) && cache.info ? cache.info : null;
  }
  // true / false, or null when it isn't known yet
  function covered(a) {
    if (!apiKey()) return null;
    if (cache.tail === tail(apiKey()) && cache.denied.includes(a.sel)) return false;
    const i = keyInfo();
    if (!i) return null;
    if (i.rank) return i.rank >= a.level;
    const [c, s] = a.sel.split('.');
    return ((i.selections || {})[c] || []).includes(s);
  }

  /* ---------------- Torn API (api.torn.com only) ---------------- */

  let apiError = '';
  let badKey = '';      // a key Torn rejected: not tried again until it changes
  let pauseUntil = 0;   // after a rate limit or an outage
  const lastHour = (c) => (Array.isArray(c.calls) ? c.calls : []).filter((x) => Date.now() - x < HOUR);
  async function call(path, params) {
    const key = apiKey();
    let d;
    // Counted for the settings page: the times of the last hour's calls, from every tab.
    updateCache((c) => { c.calls = lastHour(c).concat(Date.now()); });
    try {
      const q = new URLSearchParams(Object.assign({}, params, { key, comment: 'FatFrogAlerts', timestamp: Math.floor(Date.now() / 1000) })); // timestamp: a new answer, not a stored one
      d = await (await fetch('https://api.torn.com/v2' + path + '?' + q, { credentials: 'omit' })).json();
    } catch (e) {
      pauseUntil = Date.now() + MIN;
      throw new Error('the Torn API could not be reached');
    }
    if (d && d.error) {
      const c = d.error.code;
      if ([1, 2, 10, 13, 18].includes(c)) badKey = key;
      else if (c !== 16) pauseUntil = Date.now() + MIN;
      throw Object.assign(new Error(d.error.error || 'error ' + c), { code: c });
    }
    return d || {};
  }

  const READ = {
    'user.cooldowns': (d, put) => {
      const c = d.cooldowns;
      if (!c) return;
      ['drug', 'booster'].forEach((k) => { if (Number.isFinite(+c[k])) put(k, Date.now() + c[k] * 1000); });
    },
    'user.refills': (d, put) => {
      const r = d.refills; // true = used today
      if (!r) return;
      ['energy', 'nerve'].forEach((k) => { if (typeof r[k] === 'boolean') put(k, r[k]); });
    },
    'user.icons': (d, put) => { if (Array.isArray(d.icons)) put('racing', d.icons.some((i) => +i.id === 17)); },
    'user.organizedcrime': (d, put) => {
      if (!('organizedCrime' in d)) return;
      const o = d.organizedCrime;
      if (o === null) put('oc', false);
      else if (o && o.id) put('oc', true); // an error object (old-style crimes) says nothing either way
    },
    'user.virus': (d, put) => { // null = not coding one
      if ('virus' in d) put('virus', d.virus && d.virus.until * 1000 > Date.now() ? d.virus.until * 1000 : 0);
    },
    'user.trades': (d, put) => {
      if (Array.isArray(d.trades)) put('trades', d.trades.filter((t) => t.expires_at && !t.completed_at).map((t) => ({ id: +t.id, until: t.expires_at * 1000 })));
    },
    'torn.shoplifting': (d, put) => {
      if (!Array.isArray(d.shoplifting)) return;
      const out = {};
      d.shoplifting.forEach((s) => {
        const status = (s.status || []).map((x) => ({ title: String(x.title), off: x.disabled === true }));
        if ([JEWELRY, BIG_AL, PHARMACY].includes(+s.id)) out[s.id] = status;
        // Only the Pharmacy has three cameras and a checkpoint, so it's also found if its number is different.
        else if (!out[PHARMACY] && status.map((x) => x.title).sort().join() === 'Checkpoint,Three cameras') out[PHARMACY] = status;
      });
      put('shops', out);
    }
  };
  // One request for several selections of the same category.
  async function ask(sels) {
    const cat = sels[0].split('.')[0];
    try {
      const d = await call('/' + cat, { selections: sels.map((s) => s.split('.')[1]).join(',') });
      readIcons();
      updateCache((c) => {
        cache = c;
        sels.forEach((s) => READ[s](d, (name, v) => {
          c[name] = v;
          c.at[name] = Date.now();
          if (ICONS[name]) c.icon[name] = iconOf(name);
        }));
      });
      return;
    } catch (e) {
      if (e.code !== 16) throw e;
    }
    // Key too low for at least one of them: find out which, once, and remember it for this key.
    if (sels.length > 1) { for (const s of sels) await ask([s]); return; }
    updateCache((c) => { if (!c.denied.includes(sels[0])) c.denied.push(sels[0]); });
  }

  const GROUPS = [
    { id: 'user', name: 'Cooldowns, race, organized crime, virus and refills', has: (s) => s.startsWith('user.') && s !== 'user.trades' },
    { id: 'shops', name: 'Shop security (Cluster Ring, Big Al\'s and Pharmacy)', has: (s) => s === 'torn.shoplifting' },
    { id: 'trades', name: 'Trades', has: (s) => s === 'user.trades' }
  ];
  const selsOf = (g) => [...new Set(active().filter((a) => g.has(a.sel) && covered(a) !== false).map((a) => a.sel))];
  // Each selection once per its shortest need; one that's due takes the rest of its group along in the same call.
  const pace = (g) => Math.min(...active().filter((a) => g.has(a.sel) && covered(a) !== false).map(every), Infinity);
  const isDue = (g) => active().some((a) => g.has(a.sel) && covered(a) !== false && Date.now() - (cache.asked[a.sel] || 0) >= every(a));
  let busy = false;
  async function refresh() {
    const key = apiKey();
    if (busy || !key || key === badKey || document.hidden || Date.now() < pauseUntil || attacking()) return;
    readCache();
    readIcons();
    if (onPc() && !cache.pc && S.virus.on) updateCache((c) => { c.pc = true; });
    if (cache.tail === tail(key) && (keyInfo() || Date.now() - (cache.asked.key || 0) < 10 * MIN) && !GROUPS.some(isDue)) return;
    busy = true;
    try {
      if (cache.tail !== tail(key)) {
        // A different key may belong to a different player: start again.
        cache = { tail: tail(key), at: {}, asked: {}, denied: [], icon: {} };
        store(CACHE, cache);
        readIcons();
      }
      if (!keyInfo() && !(Date.now() - (cache.asked.key || 0) < 10 * MIN)) {
        updateCache((c) => { c.asked.key = Date.now(); });
        const i = (await call('/key/info')).info || {};
        const type = String((i.access || {}).type || '').toLowerCase();
        const rank = Math.max(0, LEVELS.findIndex((l) => l && type.includes(l.toLowerCase())));
        updateCache((c) => { c.info = { rank, selections: i.selections || {} }; });
      }
      for (const g of GROUPS) {
        const sels = selsOf(g);
        if (!sels.length || !isDue(g)) continue;
        // Marked before asking, so other open tabs don't ask for the same thing.
        updateCache((c) => {
          sels.forEach((s) => { c.asked[s] = Date.now(); });
          if (sels.includes('user.virus')) c.pc = onPc(); // been to the computer: read once more after leaving
          active().forEach((a) => { if (a.icon && sels.includes(a.sel)) c.icon[a.icon] = iconOf(a.icon); });
        });
        await ask(sels);
      }
      apiError = '';
    } catch (e) {
      apiError = e.message || String(e);
    } finally {
      busy = false;
      render();
      redrawSettings();
    }
  }

  /* ---------------- snoozing ---------------- */

  const snoozes = () => obj(load(SNOOZE, {}));
  const snoozed = (id) => snoozes()[id] > Date.now();
  function snooze(id, until) {
    const z = snoozes();
    Object.keys(z).forEach((k) => { if (!(z[k] > Date.now())) delete z[k]; });
    if (until) z[id] = until; else delete z[id];
    store(SNOOZE, z);
  }

  /* ---------------- the bar ---------------- */

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const button = (cls, text, onClick, label) => {
    const b = el('button', cls, text);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(e); });
    return b;
  };
  const svg = (d) => '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="' + d + '" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const CLOCK = svg('M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7.5V12l3 2');

  const style = el('style');
  style.id = 'fatfrog-alerts-css';
  style.textContent = `
    #fatfrog-alerts{box-sizing:border-box;width:100%;height:36px;margin:0 0 8px;clear:both}
    #fatfrog-alerts.ffa-guest{height:28px;margin:0}
    #fatfrog-alerts .ffa-bar{display:flex;align-items:center;gap:6px;width:100%;height:100%;font:12px/1 Arial,sans-serif}
    #fatfrog-alerts .ffa-bar.stuck{position:fixed;top:0;z-index:99990;height:36px;background:#222;border-bottom:1px solid #444}
    #fatfrog-alerts *{box-sizing:border-box}
    #fatfrog-alerts .ffa-row{display:flex;flex:1 1 auto;min-width:0;gap:6px;overflow-x:auto;overscroll-behavior-x:contain;scrollbar-width:none}
    #fatfrog-alerts .ffa-row::-webkit-scrollbar{display:none}
    #fatfrog-alerts .ffa-row.more{-webkit-mask-image:linear-gradient(to right,#000 calc(100% - 24px),transparent);mask-image:linear-gradient(to right,#000 calc(100% - 24px),transparent)}
    #fatfrog-alerts .ffa-chip{display:flex;flex:none;height:28px;border-radius:14px;overflow:hidden;background:var(--ffa);color:#10181A}
    #fatfrog-alerts .ffa-chip a{display:flex;align-items:center;padding:0 4px 0 12px;color:#10181A;font-weight:bold;text-decoration:none;white-space:nowrap}
    #fatfrog-alerts button{display:flex;align-items:center;justify-content:center;height:28px;margin:0;border:0;cursor:pointer;font:bold 12px Arial,sans-serif;line-height:1}
    #fatfrog-alerts .ffa-z{width:32px;padding:0;background:none;color:#10181A}
    #fatfrog-alerts .ffa-cog{flex:none;width:28px;padding:0;background:none;color:#ccc;font-size:14px;font-weight:normal}
    #fatfrog-alerts .ffa-b{flex:none;padding:0 12px;border-radius:14px;background:#333;color:#eee;white-space:nowrap}
    #fatfrog-alerts .ffa-say{flex:0 1 auto;min-width:0;align-self:center;padding:2px 4px 2px 2px;color:#999;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    #fatfrog-alerts a:focus-visible,#fatfrog-alerts button:focus-visible{outline:2px solid #fff;outline-offset:-2px}
  `;
  (document.head || root).appendChild(style);

  let bar = null, inner = null;
  let follows = false; // stays on screen as the page scrolls: only with alerts to show, and not in Chain's bar
  let drawn = '';
  let asking = ''; // the alert whose snooze choices are showing
  // Top of the page's content: right under the status icons on phones, right under the header on desktop.
  // With Fat Frog Chain's bar showing: in its slot instead, so there's one bar with one cog (Chain's).
  const slot = () => document.getElementById('fatfrog-bar-slot');
  const host = () => slot() || document.querySelector('#mainContainer .content-wrapper') || document.querySelector('.content-wrapper');
  // Never on the attack screen, where a bar appearing could move a button under your finger.
  const attacking = () => /[?&]sid=attack\b/i.test(location.search);

  function chips() {
    return active().filter((a) => covered(a) !== false && !snoozed(a.id)).map((a) => {
      const s = a.show();
      return s && { id: a.id, text: s.text, url: s.url || a.url, color: COLORS[S[a.id].color] };
    }).filter(Boolean);
  }
  let settle = 0;
  function render() {
    readIcons();
    // An icon that has just gone is only believed after a moment: look again then.
    if (!settle && active().some((a) => a.icon && onPage(a.icon) === undefined)) settle = setTimeout(() => { settle = 0; render(); refresh(); }, 1000);
    const h = host();
    if (!h || attacking()) { if (bar) bar.remove(); stick(); return; }
    const list = apiKey() ? chips() : [];
    if (asking && !list.some((c) => c.id === asking)) asking = '';
    // Without Lily Pad the bar stays (slim) even with nothing to say, as it holds the only way to the settings.
    const guest = !!slot();
    const alone = !hub.installed() && !(guest && apiKey());
    if (!list.length && !alone) { if (bar) bar.remove(); stick(); return; }
    const sig = JSON.stringify([list, asking, alone, !!apiKey(), guest]);
    if (!bar) { bar = el('div'); bar.id = 'fatfrog-alerts'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Fat Frog Alerts'); inner = el('div', 'ffa-bar'); bar.append(inner); }
    // Only written when something differs, so it doesn't wake other scripts' page watchers.
    if (sig !== drawn) { drawn = sig; draw(list, guest); }
    follows = !guest && list.length > 0;
    if (bar.parentElement !== h) { h.insertBefore(bar, h.firstChild); edge(); }
    stick();
  }
  // Once the bar's place has scrolled off the top, the bar is held at the top of the screen. Its place keeps its
  // height, so nothing on the page moves. (In Chain's bar, Chain does this for both.)
  function stick() {
    if (!bar) return;
    const at = follows && bar.isConnected ? bar.getBoundingClientRect() : null;
    const now = !!at && at.top < 0;
    if (inner.classList.contains('stuck') !== now) inner.classList.toggle('stuck', now);
    const left = now ? at.left + 'px' : '', width = now ? at.width + 'px' : '';
    if (inner.style.left !== left) inner.style.left = left;
    if (inner.style.width !== width) inner.style.width = width;
  }
  function edge() {
    const r = bar && bar.querySelector('.ffa-row');
    if (r) r.classList.toggle('more', r.scrollWidth - r.clientWidth - r.scrollLeft > 2);
  }
  function draw(list, guest) {
    const old = bar.querySelector('.ffa-row');
    const at = old ? old.scrollLeft : 0;
    const row = el('div', 'ffa-row');
    row.addEventListener('scroll', edge, { passive: true });
    const cog = button('ffa-cog', '⚙️', () => hub.openSettings('alerts'), 'Fat Frog Alerts settings');
    const c = asking && list.find((x) => x.id === asking);
    if (c) {
      const done = (until) => { snooze(c.id, until); asking = ''; render(); redrawSettings(); };
      row.append(el('span', 'ffa-say', 'Snooze ' + alertOf(c.id).label.toLowerCase().replace(/big al/, 'Big Al').replace(/cluster ring/, 'Cluster Ring').replace(/pharmacy/, 'Pharmacy') + ':'),
        button('ffa-b', '1 hour', () => done(Date.now() + HOUR)),
        button('ffa-b', 'Rest of day', () => done((today(Date.now()) + 1) * DAY), 'Rest of the day, until 00:00 TCT'),
        button('ffa-b', 'Cancel', () => { asking = ''; render(); }));
    } else if (!list.length) {
      row.append(apiKey() ? el('span', 'ffa-say', 'No alerts') : button('ffa-b', 'Fat Frog Alerts: add an API key', () => hub.openSettings('alerts')));
    } else {
      list.forEach((x) => {
        const chip = el('div', 'ffa-chip');
        chip.style.setProperty('--ffa', x.color);
        const a = el('a', '', x.text);
        a.href = x.url;
        const z = button('ffa-z', '', () => { asking = x.id; render(); }, 'Snooze: ' + x.text);
        z.innerHTML = CLOCK;
        chip.append(a, z);
        row.append(chip);
      });
    }
    bar.classList.toggle('ffa-guest', guest);
    bar.classList.toggle('ffa-asking', !!c);
    inner.replaceChildren(...(guest ? [row] : [cog, row]));
    if (!c) row.scrollLeft = at;
    edge();
  }

  /* ---------------- settings ---------------- */

  let mounted = null;
  // Redrawn after a check (key pills, snoozes), unless something in it is being typed in.
  function redrawSettings() {
    if (!mounted || !mounted.isConnected) return;
    const f = document.activeElement;
    if (f && mounted.contains(f) && /^(INPUT|SELECT)$/.test(f.tagName)) return;
    drawSettings(mounted);
  }
  // Inline styles, because Lily Pad's window resets margins and padding with a stronger rule.
  function pill(a) {
    const ok = covered(a);
    const p = el('span', 'ffa-pill', (ok ? '✓ ' : ok === false ? '✗ ' : '') + LEVELS[a.level] + ' key');
    p.style.cssText = 'display:inline-block;margin-left:7px;padding:0 7px;border-radius:9px;font-size:11px;line-height:17px;white-space:nowrap;vertical-align:1px;' +
      (ok ? 'background:#1f3a22;color:#8ce99a' : ok === false ? 'background:#4a1f1f;color:#ff9c9c' : 'background:#333;color:#bbb');
    p.setAttribute('aria-label', 'Needs a ' + LEVELS[a.level] + ' key or higher' + (ok ? ': your key covers it' : ok === false ? ': your key is too low' : ''));
    return p;
  }
  function swatches(a) {
    const box = el('div');
    box.style.cssText = 'display:flex;gap:6px';
    Object.keys(COLORS).forEach((name) => {
      const on = S[a.id].color === name;
      const b = button('', '', () => { change(a.id, { color: name }); redrawSettings(); }, a.label + ' color: ' + name);
      b.setAttribute('aria-pressed', String(on));
      b.style.cssText = 'width:24px;height:24px;border-radius:50%;border:2px solid ' + (on ? '#fff' : 'transparent') + ';background:' + COLORS[name] + ';background-clip:padding-box;cursor:pointer';
      box.append(b);
    });
    const r = el('div', 'ffs-row');
    const c = el('div', 'ffs-ctl');
    c.append(box);
    const l = el('div', 'ffs-label', 'Color');
    l.style.flex = '1 1 0';
    r.style.flexWrap = 'nowrap';
    r.append(l, c);
    return r;
  }
  function drawSettings(box) {
    mounted = box;
    box.textContent = '';
    const ui = hub.ui;
    if (!hub.installed()) keySection(box);
    else if (apiError) box.append(ui.note('Last API problem: ' + apiError));
    box.append(ui.group('Alerts'), ui.note('Each label shows the lowest key level that alert needs.'));
    const z = snoozes();
    ALERTS.forEach((a) => {
      const s = S[a.id];
      const card = el('div');
      card.style.cssText = 'display:flex;flex-direction:column;gap:6px;padding:6px 10px;border:1px solid #3a3a3a;border-radius:6px;background:#1d1d1d';
      const top = ui.toggle({ label: a.label, hint: a.hint, value: s.on, onChange: (v) => { change(a.id, { on: v }); redrawSettings(); } });
      top.style.flexWrap = 'nowrap';
      top.querySelector('.ffs-label > span').append(pill(a));
      card.append(top);
      if (s.on) {
        if (covered(a) === false) card.append(ui.note('Your key can\'t read this, so the alert won\'t show. Use a ' + LEVELS[a.level] + ' key' + (a.level < 4 ? ' or higher' : '') + ', or a custom key with ' + a.sel + '.'));
        if (a.num) card.append(ui.number({ label: a.num.label, hint: a.num.hint, suffix: a.num.suffix, min: a.num.min, max: a.num.max, step: a.num.step, value: s.num,
          onChange: (v) => change(a.id, { num: v == null || !Number.isFinite(v) ? a.num.def : Math.min(a.num.max, Math.max(a.num.min, v)) }) }));
        if (a.pick) card.append(ui.select({ label: a.pick.label, options: a.pick.options, value: s.pick, onChange: (v) => change(a.id, { pick: v }) }));
        card.append(swatches(a));
        if (z[a.id] > Date.now()) card.append(ui.button({ label: 'Snoozed for ' + left(z[a.id]), text: 'Show again', onClick: () => { snooze(a.id, 0); render(); redrawSettings(); } }));
      }
      box.append(card);
    });
    usage(box);
  }
  // How often the API is called with the alerts that are on now, and how often it really was.
  function usage(box) {
    const ui = hub.ui;
    const fact = (label, value, hint) => {
      const row = el('div', 'ffs-row'), l = el('div', 'ffs-label'), c = el('div', 'ffs-ctl');
      row.style.flexWrap = 'nowrap';
      l.style.flex = '1 1 0';
      l.append(el('span', '', label));
      if (hint) l.append(el('span', 'ffs-hint', hint));
      c.append(el('b', '', value));
      row.append(l, c);
      box.append(row);
    };
    const on = apiKey() ? GROUPS.filter((g) => selsOf(g).length) : [];
    box.append(ui.group('API calls'));
    box.append(ui.note('Cooldowns, races, organized crime and trades follow your status icons on the page. The API is only asked for time left, refills (from the time you set), viruses and shop security.'));
    const rate = (ms) => (ms === Infinity ? 'not needed now' : ms <= MIN ? '1 a minute' : ms >= HOUR ? '1 every ' + ms / HOUR + ' hours' : '1 every ' + ms / MIN + ' minutes');
    on.forEach((g) => fact(g.name, rate(pace(g))));
    const most = on.reduce((n, g) => n + HOUR / Math.max(MIN, pace(g)), 0);
    fact('Total right now', on.length ? 'up to ' + Math.ceil(most) + ' an hour' : 'none', on.length ? 'Only while a Torn tab is showing. Torn allows 100 a minute across all your scripts.' : '');
    const calls = lastHour(cache);
    fact('Made in the last hour', String(calls.length), calls.length ? 'Last one at ' + hub.time(calls[calls.length - 1] / 1000) : '');
  }
  // Without Lily Pad only: this script's own key, with the Terms of Service right under it.
  function keySection(box) {
    const ui = hub.ui;
    box.append(ui.group('API key'), ui.text({ label: 'Your key', hint: 'Kept in this browser and only sent to api.torn.com.', value: ownKey(), placeholder: '16 characters', password: true, onChange: (v) => {
      v = v.trim();
      if (v && !/^[A-Za-z0-9]{16}$/.test(v)) apiError = 'not saved: an API key is 16 letters and numbers';
      else { store(OWN_KEY, v); apiError = badKey = ''; pauseUntil = 0; }
      if (document.activeElement) document.activeElement.blur();
      render(); redrawSettings(); refresh();
    } }));
    if (apiError) box.append(ui.note('API key: ' + apiError));
    const n = ui.note('');
    const link = (t, href) => { const a = el('a', '', t); a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.style.color = '#4CC261'; return a; };
    n.append(link('Create a key on Torn', 'https://www.torn.com/preferences.php#tab=api?step=addNewKey&title=FatFrogAlerts&user=cooldowns,refills,icons,organizedcrime,virus,trades&torn=shoplifting'), ' · ', link('Torn API terms', 'https://www.torn.com/api.html'));
    box.append(n);
    hub.renderDetails(box);
  }

  /* ---------------- start ---------------- */

  const wake = () => { readSettings(); readCache(); render(); refresh(); };
  let t = 0;
  // Puts the bar back if Torn redraws the page, and notices status icons coming and going.
  new MutationObserver(() => {
    if (t) return;
    t = setTimeout(() => { t = 0; render(); refresh(); }, 300); // refresh() only calls the API when something is due
  }).observe(document.body, { childList: true, subtree: true });
  setInterval(() => { if (!document.hidden) { render(); redrawSettings(); refresh(); } }, 10e3); // countdowns; refresh() keeps its own pace
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
  window.addEventListener('resize', () => { stick(); edge(); }, { passive: true });
  window.addEventListener('scroll', stick, { passive: true });
  window.addEventListener('storage', (e) => {
    if ([SETTINGS, SNOOZE, CACHE, OWN_KEY].includes(e.key)) { readSettings(); readCache(); render(); redrawSettings(); }
  });
  document.addEventListener('fatfrog:hub:ready', wake); // Lily Pad started after this script
  hub.onChange(() => { badKey = ''; wake(); redrawSettings(); });
  wake();
})();
