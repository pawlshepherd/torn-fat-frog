// ==UserScript==
// @name         Fat Frog Stats
// @namespace    fatfrog.torn.stats
// @version      0.1.8
// @description  A bar on player profiles that opens to show their Xanax, energy cans, boosters, refills, Stat Enhancers, time played and net worth, as figures and interactive graphs. Needs a Public API key.
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/profiles.php*
// @run-at       document-end
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-stats.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-stats.user.js
// @fatfrog-id   stats
// @fatfrog-icon M34 98V82M52 98V66M70 98V76M88 98V58
// @fatfrog-summary A player's Xanax, cans, refills, activity and net worth on their profile, with graphs
// @fatfrog-notes Graphs are easier to read on phones: each Separate graph has its own axis values and dates, and the date you touch shows right beside its value. Profile links open a real profile.
// @fatfrog-page Profiles | https://www.torn.com/profiles.php?XID=1
// @fatfrog-key public
// @fatfrog-key-why Reads the public personal stats of the player whose profile you're on, now and on past dates
// @fatfrog-key-selections user.personalstats, user.profile
// @fatfrog-tos-storage Only locally (settings, the public stats of players you opened, recent API call times)
// @fatfrog-tos-sharing Nobody
// @fatfrog-tos-purpose Competitive advantage (shows how active other players are and what they use)
// @fatfrog-tos-key Not stored / Not shared (uses the Lily Pad key); without Lily Pad: Stored / Used only for automation (its own key, on this device, never shared)
// @fatfrog-tos-level Public (personal stats, profile)
// ==/UserScript==

/*
 * COMPLIANCE NOTES
 * - Requests go to api.torn.com only, and only after you open the bar on a profile. Closing it stops them.
 * - Nothing is ever requested from, clicked on or submitted to torn.com.
 * - From the page it only reads the ID and age of the player whose profile you're viewing.
 * - No outside sites, no websockets.
 * - The Terms of Service are the @fatfrog-tos-* lines above. They're shown under the key box when Lily Pad
 *   isn't installed, and on Lily Pad's Details tab when it is.
 */

(function () {
  'use strict';
  if (FatFrogSwitchedOff({ id: 'stats', name: 'Fat Frog Stats', version: '0.1.8' })) return; // switched off in Lily Pad

  const root = document.documentElement;
  if (window.top !== window.self || root.dataset.fatfrogStats) return; // one copy per page
  root.dataset.fatfrogStats = '0.1.8';

  const SETTINGS = 'fatfrog:stats:settings';
  const CACHE = 'fatfrog:stats:cache';
  const CALLS = 'fatfrog:stats:calls';
  const OWN_KEY = 'fatfrog:stats:own-key';
  const DAY = 86400;        // seconds
  const HOUR = 3600e3;      // milliseconds
  const PLAYERS = 40;       // players whose history is kept
  const PER_MINUTE = 40;    // of the 100 calls a minute Torn allows, shared with every other script

  /* ---------------- what can be shown ---------------- */

  const STATS = [
    { id: 'xantaken', label: 'Xanax', color: '#338ced' },
    { id: 'energydrinkused', label: 'Energy cans', color: '#e76624' },
    { id: 'boostersused', label: 'Boosters', sub: 'Includes FHCs', color: '#00a888' },
    { id: 'refills', label: 'Energy refills', color: '#d28e05' },
    { id: 'statenhancersused', label: 'Stat Enhancers', color: '#e24d8b' },
    { id: 'timeplayed', label: 'Time played', color: '#0aac23', time: true },
    { id: 'networth', label: 'Net worth', color: '#9887ef', money: true }
  ];
  // One call carries up to 10 stats, so all are asked for at once: showing one later needs no new calls.
  // Overdoses are only used to adjust the Xanax figure.
  const FIELDS = STATS.map((s) => s.id).concat('overdosed');
  const OD = FIELDS.indexOf('overdosed');
  const RANGES = [
    { id: '1m', label: '1M', name: '1 month', days: 30 },
    { id: '3m', label: '3M', name: '3 months', days: 90 },
    { id: '6m', label: '6M', name: '6 months', days: 180 },
    { id: '1y', label: '1Y', name: '1 year', days: 365 },
    { id: '3y', label: '3Y', name: '3 years', days: 1095 },
    { id: 'all', label: 'All', name: 'All time', days: Infinity }
  ];
  // Most points a graph may have. Fewer points, fewer calls.
  const DETAIL = { low: 6, normal: 12, high: 32 };
  // Days between points. Points sit on fixed dates and the steps mostly divide into each other, so
  // the dates already fetched for one range are used again for the others, and again tomorrow.
  const STEPS = [1, 3, 6, 9, 12, 18, 36, 72, 108, 216, 324, 432, 648, 1296];
  // An overdose on Xanax leaves about 24.5 hours of drug cooldown instead of about 7.
  const OD_DAYS = 17.5 / 24;
  const XAN_MAX = 24 / 7;
  // Every stat here was being recorded by then, so one missing from a later answer is a zero.
  const RECORDED = 18779; // 1 June 2021, in days since 1970

  /* ---------------- storage and settings ---------------- */

  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const list = (v) => (Array.isArray(v) ? v : []);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  let S = {};
  function readSettings() {
    const s = obj(load(SETTINGS, {}));
    const off = list(s.off), hidden = list(s.hidden), rangesOff = list(s.rangesOff);
    const ranges = RANGES.filter((r) => !rangesOff.includes(r.id));
    S = {
      off, hidden, rangesOff,
      stats: STATS.filter((x) => !off.includes(x.id)),              // chosen in the settings
      ranges: ranges.length ? ranges : [RANGES[0]],
      detail: has(DETAIL, s.detail) ? s.detail : 'normal',
      adjust: s.adjust !== false,
      tab: s.tab === 'graphs' ? 'graphs' : 'stats',
      view: s.view === 'separate' ? 'separate' : 'together',
      start: s.start
    };
    if (!S.ranges.some((r) => r.id === S.start)) S.start = S.ranges[0].id;
  }
  function save(patch) {
    store(SETTINGS, Object.assign(obj(load(SETTINGS, {})), patch));
    readSettings();
  }
  readSettings();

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
  const hub = FatFrogHubClient({
    id: 'stats',
    name: 'Fat Frog Stats',
    version: '0.1.8',
    access: 'public',
    selections: { user: ['personalstats', 'profile'] },
    reason: 'Reads the public personal stats of the player whose profile you\'re on, now and on past dates',
    hasOwnKey: false,
    iconPath: 'M34 98V82M52 98V66M70 98V76M88 98V58',
    visibility: 'public',
    pageUrl: 'https://www.torn.com/profiles.php?XID=1',
    pageName: 'Profiles',
    storage: ['fatfrog:stats:settings'],
    // Word for word the @fatfrog-page / -key / -tos header lines.
    details: {
      pages: [{ name: 'Profiles', url: 'https://www.torn.com/profiles.php?XID=1' }],
      key: { level: 'public', optional: false, why: 'Reads the public personal stats of the player whose profile you\'re on, now and on past dates', selections: ['user.personalstats', 'user.profile'] },
      tos: {
        storage: 'Only locally (settings, the public stats of players you opened, recent API call times)',
        sharing: 'Nobody',
        purpose: 'Competitive advantage (shows how active other players are and what they use)',
        key: 'Not stored / Not shared (uses the Lily Pad key); without Lily Pad: Stored / Used only for automation (its own key, on this device, never shared)',
        level: 'Public (personal stats, profile)'
      }
    },
    settings: { tabs: [{ id: 'show', label: 'Stats' }, { id: 'dates', label: 'Dates and API' }], render: (tab, box) => drawSettings(tab, box) }
  });
  // With Lily Pad: always its shared key. Without it: this script's own. Never Torn PDA's.
  const apiKey = () => (hub.installed() ? hub.key('') : ownKey());

  /* ---------------- the player on this page ---------------- */

  function playerId() {
    const m = /[?&]XID=(\d+)/i.exec(location.search);
    if (m) return m[1];
    // Profiles opened by name have no ID in the address: Torn shows it as "Name [123]".
    for (const e of document.querySelectorAll('#profileroot .user-info-value, #profileroot .info-table span')) {
      const n = /\[(\d{1,8})\]\s*$/.exec((e.textContent || '').trim());
      if (n) return n[1];
    }
    return '';
  }
  // Days since the player joined, from the profile's Age box.
  function pageAge() {
    const box = [...document.querySelectorAll('.box-info')].find((b) => /^\s*age\s*$/i.test((b.querySelector('.box-name') || {}).textContent || ''));
    return box ? Number([...box.querySelectorAll('.digit')].map((d) => d.textContent.trim()).join('')) || 0 : 0;
  }

  /* ---------------- the Torn API (api.torn.com only) ---------------- */

  const today = () => Math.floor(Date.now() / 1000 / DAY);
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const callsMade = () => list(load(CALLS, [])).filter((t) => Date.now() - t < HOUR);
  const stopped = () => Object.assign(new Error('stopped'), { stopped: true });

  async function call(path, params, job) {
    // Wait for room, so a long graph never uses up the calls your other scripts need.
    for (;;) {
      if (job.stop) throw stopped();
      const recent = callsMade().filter((t) => Date.now() - t < 60e3);
      if (recent.length < PER_MINUTE) break;
      job.waiting = true;
      job.draw();
      await sleep(Math.min(2000, 60e3 - (Date.now() - recent[0]) + 50));
    }
    job.waiting = false;
    const key = apiKey();
    if (!key) throw new Error('no API key is set');
    store(CALLS, callsMade().concat(Date.now()));
    const q = new URLSearchParams(Object.assign({}, params, { key, comment: 'FatFrogStats' }));
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 15e3);
    let d;
    try {
      d = await (await fetch('https://api.torn.com/v2/' + path + '?' + q, { credentials: 'omit', signal: stop.signal })).json();
    } catch (e) {
      throw new Error('the Torn API could not be reached');
    } finally { clearTimeout(timer); }
    if (d && d.error) throw new Error(d.error.code === 2 ? 'Torn says the API key is not correct' : d.error.code === 5 ? 'Torn\'s limit of 100 API calls a minute was reached. Wait a minute' : String(d.error.error || 'error ' + d.error.code));
    return obj(d);
  }

  // { playerId: { at, born, d: { day: [values in the order of FIELDS, then when they were fetched] } } }
  // Past days never change, so a day is only ever fetched once.
  const readPlayer = (id) => obj(obj(load(CACHE, {}))[id]);
  function writePlayer(id, change) {
    const all = obj(load(CACHE, {}));
    const p = obj(all[id]);
    p.d = obj(p.d);
    change(p);
    p.at = Date.now();
    all[id] = p;
    const byAge = Object.keys(all).sort((a, b) => (all[b].at || 0) - (all[a].at || 0));
    byAge.slice(PLAYERS).forEach((x) => delete all[x]);
    // Storage full: keep only this player.
    if (!store(CACHE, all)) store(CACHE, { [id]: p });
  }
  // Torn takes its daily snapshot around midnight. Read in the first 6 hours of its day it may not be the
  // final one, so then it only counts for an hour.
  const fresh = (day, e) => { const at = e[FIELDS.length]; return at >= day * DAY * 1000 + 6 * HOUR || Date.now() - at < HOUR; };
  const known = (p, day) => { const e = obj(p.d)[day]; return Array.isArray(e) && fresh(day, e) ? e : null; };

  async function fetchDay(id, day, job) {
    const d = await call('user/' + id + '/personalstats', { stat: FIELDS.join(','), timestamp: day * DAY }, job);
    if (!Array.isArray(d.personalstats)) throw new Error('Torn sent an answer this version doesn\'t understand');
    const got = {};
    d.personalstats.forEach((x) => { if (x && Number.isFinite(x.value)) got[x.name] = x.value; });
    const any = FIELDS.some((f) => has(got, f));
    const row = FIELDS.map((f) => (has(got, f) ? got[f] : any && f !== 'networth' && day >= RECORDED ? 0 : null));
    writePlayer(id, (p) => { p.d[day] = row.concat(Date.now()); });
    return any;
  }

  // The day the player joined, in days since 1970. The page shows their age; the API is only asked if it can't be read.
  async function bornDay(id, job) {
    const p = readPlayer(id);
    if (p.born) return p.born;
    const age = pageAge();
    let born = age ? today() - age : 0;
    if (!born) {
      const up = obj((await call('user/' + id + '/profile', {}, job)).profile).signed_up;
      born = up ? Math.floor(up / DAY) : 0;
      if (!born) throw new Error('this player\'s age could not be read');
    }
    writePlayer(id, (x) => { x.born = born; });
    return born;
  }

  // The dates one view needs, oldest first. graph false: only the first and the last.
  function datesFor(range, born, end, graph, detail = S.detail) {
    const start = Math.max(born, range.days === Infinity ? born : end - range.days);
    const out = [start];
    if (graph) {
      const step = STEPS.find((s) => (end - start) / s <= DETAIL[detail]) || STEPS[STEPS.length - 1];
      // Dates closer than half a step to either end are left out.
      for (let d = Math.ceil((start + step / 2) / step) * step; d <= end - step / 2; d += step) out.push(d);
    }
    if (end > start) out.push(end);
    return out;
  }

  /* ---------------- loading ---------------- */

  let id = '', open = false, range = S.start, focus = '', hover = null;
  let job = null;    // the load in progress
  let error = '', shown = null; // shown: { key, days, rows } ready to draw
  let detailFor = {}; // graph detail picked under a graph: for that date range of this player only, never saved
  const detailOf = () => detailFor[rangeOf().id] || S.detail;
  const place1 = () => [id, S.tab, range].join('|');
  const wanted = () => place1() + '|' + (S.tab === 'graphs' ? detailOf() : '');
  const rangeOf = () => S.ranges.find((r) => r.id === range) || S.ranges[0];

  async function get() {
    if (job) job.stop = true;
    error = '';
    if (!open || !id || !apiKey()) { job = null; draw(); return; }
    const j = job = { stop: false, waiting: false, done: 0, total: 0, draw: () => { if (job === j) drawProgress(); } };
    const key = wanted(), at = place1();
    try {
      const born = await bornDay(id, j);
      if (j.stop) return;
      // Newest first. Just after midnight today's snapshot may not be there yet: then use yesterday's.
      let end = Math.max(today(), born);
      if (!known(readPlayer(id), end)) {
        j.total = 2;
        draw();
        await fetchDay(id, end, j);
      }
      if (!known(readPlayer(id), end).slice(0, FIELDS.length).some((v) => v != null) && end > born) end -= 1;
      const days = datesFor(rangeOf(), born, end, S.tab === 'graphs', detailOf());
      const p = readPlayer(id);
      const todo = days.filter((d) => d !== born && !known(p, d)).reverse(); // on the day they joined, everything is 0
      j.total = todo.length;
      j.done = 0;
      if (todo.length) draw();
      // Three at a time.
      const worker = async () => {
        while (todo.length) {
          if (j.stop) throw stopped();
          await fetchDay(id, todo.shift(), j);
          j.done++;
          j.draw();
        }
      };
      const results = await Promise.allSettled([worker(), worker(), worker()]);
      const bad = results.find((r) => r.status === 'rejected');
      if (bad) throw bad.reason;
      if (j.stop) return;
      const q = readPlayer(id);
      shown = { key, at, born, days, rows: days.map((d) => (d === born ? FIELDS.map((f) => (f === 'networth' ? null : 0)) : (known(q, d) || obj(q.d)[d] || []))) };
    } catch (e) {
      if (e.stopped || j.stop) return;
      error = e.message || String(e);
    }
    if (job === j) job = null;
    hover = null;
    draw();
    redrawSettings();
  }

  /* ---------------- the figures ---------------- */

  // One stat over the dates shown.
  // total: change from the first known date to the last. avg: per day over the same time.
  // v: for each gap between two dates, use per day (net worth: its value on the later date).
  function figures(s) {
    const { days, rows, born } = shown;
    const at = (i, f) => (rows[i] && rows[i][f] != null ? rows[i][f] : null);
    const f = FIELDS.indexOf(s.id);
    const idx = days.map((d, i) => i).filter((i) => at(i, f) != null);
    if (!idx.length) return null;
    const a = idx[0], b = idx[idx.length - 1], span = days[b] - days[a];
    const out = { s, now: at(b, f), total: at(b, f) - at(a, f), span, from: days[a], v: [], adj: null, adjAvg: null };
    out.avg = span ? out.total / span : null;
    out.life = days[b] > born ? out.now / (days[b] - born) : null;
    for (let i = 1; i < days.length; i++) {
      const x = at(i - 1, f), y = at(i, f);
      out.v.push(s.money ? y : x == null || y == null ? null : Math.max(0, y - x) / (days[i] - days[i - 1]));
    }
    if (s.money) out.first = at(0, f);
    if (s.id === 'xantaken' && S.adjust) {
      const ods = (i, k) => (at(i, OD) == null || at(k, OD) == null ? null : Math.max(0, at(k, OD) - at(i, OD)));
      // Takes the lost time off the days, so someone who takes one a day isn't credited with three.
      const fix = (used, len, n) => (n ? Math.max(used / len, Math.min(XAN_MAX, used / Math.max(len - n * OD_DAYS, len * 0.05))) : used / len);
      const all = ods(a, b);
      if (span && all != null) out.adjAvg = fix(out.total, span, all);
      const adj = out.v.map((r, i) => { const n = ods(i, i + 1); return r == null || n == null ? null : fix(r * (days[i + 1] - days[i]), days[i + 1] - days[i], n); });
      if (adj.some((x, i) => x != null && x > out.v[i] + 1e-9)) out.adj = adj;
    }
    return out;
  }

  /* ---------------- numbers and dates as text ---------------- */

  const trim = (n, places) => String(parseFloat(n.toFixed(places)));
  function money(n, sign) {
    const a = Math.abs(n);
    const [v, u] = [[1e12, 't'], [1e9, 'b'], [1e6, 'm'], [1e3, 'k'], [1, '']].find(([x]) => a >= x) || [1, ''];
    const x = a / v;
    return (n < 0 ? '-' : sign ? '+' : '') + '$' + trim(x, x >= 100 ? 0 : x >= 10 ? 1 : 2) + u;
  }
  const hm = (sec) => { const m = Math.round(sec / 60); return m >= 60 ? Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm' : m + 'm'; };
  const dh = (sec) => { const h = Math.round(sec / 3600); return h >= 48 ? Math.floor(h / 24) + 'd ' + (h % 24) + 'h' : h + 'h'; };
  const count = (n) => Math.round(n).toLocaleString('en-US');
  const perDay = (n) => (n >= 10 ? n.toFixed(1) : n.toFixed(2));
  const total = (s, n) => (n == null ? '–' : s.money ? money(n) : s.time ? dh(n) : count(n));
  const rate = (s, n) => (n == null ? '–' : s.money ? money(n) : s.time ? hm(n) : perDay(n));
  const date = (day, year) => new Date(day * DAY * 1000).toLocaleDateString('en-GB', Object.assign({ day: 'numeric', month: 'short', timeZone: 'UTC' }, year === false ? {} : { year: year === 'short' ? '2-digit' : 'numeric' }));
  const nameOf = (s) => s.label + (s.sub ? ' (inc. FHCs)' : '');

  /* ---------------- drawing ---------------- */

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const button = (cls, text, onClick, label) => {
    const b = el('button', cls, text);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(e); });
    return b;
  };
  const pressed = (b, on) => { b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); return b; };

  const FROG = '<svg viewBox="0 0 120 120" width="26" height="26" aria-hidden="true"><circle cx="33" cy="30" r="18" fill="#3BAA4F"/><circle cx="87" cy="30" r="18" fill="#3BAA4F"/><rect x="6" y="32" width="108" height="82" rx="26" fill="#3BAA4F"/><circle cx="33" cy="28" r="10.5" fill="#fff"/><circle cx="87" cy="28" r="10.5" fill="#fff"/><circle cx="35.5" cy="29.5" r="5.5" fill="#10241A"/><circle cx="89.5" cy="29.5" r="5.5" fill="#10241A"/><path d="M34 98V82M52 98V66M70 98V76M88 98V58" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round"/></svg>';
  const ARROW = '<svg class="ffst-arrow" viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2 4l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  const style = el('style');
  style.id = 'fatfrog-stats-css';
  style.textContent = `
    #fatfrog-stats{margin:6px 0;clear:both;background:#222;border:1px solid #444;border-radius:6px;overflow:hidden;color:#ddd;font:13px/1.4 Arial,sans-serif;text-align:left}
    #fatfrog-stats *{box-sizing:border-box}
    #fatfrog-stats button{margin:0;font-family:Arial,sans-serif;line-height:1.2;letter-spacing:normal;text-transform:none;text-shadow:none;cursor:pointer}
    #fatfrog-stats button:focus-visible{outline:2px solid #fff;outline-offset:-2px}
    #fatfrog-stats .ffst-head{display:flex;align-items:center;gap:10px;width:100%;min-height:44px;padding:6px 12px;border:0;background:#2b2b2b;color:#eee;text-align:left}
    #fatfrog-stats .ffst-head b{flex:1;font-size:14px}
    #fatfrog-stats .ffst-head svg{flex:none;display:block}
    #fatfrog-stats .ffst-arrow{color:#bbb}
    #fatfrog-stats.open .ffst-arrow{transform:rotate(180deg)}
    #fatfrog-stats .ffst-dim{color:#a8a8a8;font-size:12px}
    #fatfrog-stats .ffst-tabs{display:flex;padding:0 0 0 12px;background:#262626;border-bottom:1px solid #3a3a3a}
    #fatfrog-stats .ffst-tabs button{min-height:42px;padding:0 14px;border:0;border-bottom:2px solid transparent;background:none;color:#aaa;font-size:13px}
    #fatfrog-stats .ffst-tabs button.on{border-bottom-color:#4CC261;color:#fff;font-weight:bold}
    #fatfrog-stats .ffst-tabs .ffst-cog{width:44px;margin-left:auto;padding:0;font-size:15px}
    #fatfrog-stats .ffst-body{display:flex;flex-direction:column;gap:12px;padding:12px}
    #fatfrog-stats .ffst-seg{display:flex;border:1px solid #555;border-radius:5px;overflow:hidden}
    #fatfrog-stats .ffst-seg button{flex:1;min-width:0;min-height:38px;padding:0;border:0;border-left:1px solid #555;background:#1b1b1b;color:#bbb;font-size:12px}
    #fatfrog-stats .ffst-seg button:first-child{border-left:0}
    #fatfrog-stats .ffst-seg button.on{background:#4CC261;color:#10241A;font-weight:bold}
    #fatfrog-stats .ffst-views{display:flex;gap:4px;padding:3px;border-radius:7px;background:#181818}
    #fatfrog-stats .ffst-views button{flex:1;min-height:36px;padding:0;border:0;border-radius:5px;background:none;color:#aaa;font-size:13px}
    #fatfrog-stats .ffst-views button.on{background:#484848;color:#fff;font-weight:bold}
    #fatfrog-stats .ffst-chips{display:flex;flex-wrap:wrap;gap:6px}
    #fatfrog-stats .ffst-chips button{display:inline-flex;align-items:center;gap:7px;min-height:36px;padding:0 11px;border:1px solid #444;border-radius:18px;background:#1b1b1b;color:#a8a8a8;font-size:12px}
    #fatfrog-stats .ffst-chips button.on{border-color:#777;background:#333;color:#fff}
    #fatfrog-stats .ffst-line{display:flex;justify-content:space-between;gap:10px}
    #fatfrog-stats .ffst-dot{flex:none;width:10px;height:10px;border:2px solid var(--c);border-radius:50%}
    #fatfrog-stats .on>.ffst-dot,#fatfrog-stats .ffst-dot.on{background:var(--c)}
    #fatfrog-stats table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}
    #fatfrog-stats th,#fatfrog-stats td{padding:8px 0 8px 8px;border:0;border-bottom:1px solid #333;background:none;color:#ddd;text-align:right;vertical-align:top;font-weight:normal;line-height:1.4}
    #fatfrog-stats th:first-child{padding-left:0;text-align:left}
    #fatfrog-stats thead th{border-bottom-color:#444;color:#a8a8a8;font-size:12px}
    #fatfrog-stats tbody th,#fatfrog-stats tbody td:last-child{color:#fff;font-weight:bold}
    #fatfrog-stats tbody tr:last-child>*{border-bottom:0}
    #fatfrog-stats small{display:block;color:#a8a8a8;font-size:11px;font-weight:normal;line-height:1.5}
    #fatfrog-stats td small{color:#6fd481;font-size:12px}
    #fatfrog-stats .ffst-small{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:14px 24px}
    #fatfrog-stats .ffst-small>div{min-width:0}
    #fatfrog-stats .ffst-name{display:flex;align-items:center;gap:7px;margin-bottom:4px;color:#eee}
    #fatfrog-stats .ffst-name>span:nth-child(2){flex:1}
    #fatfrog-stats b{font-variant-numeric:tabular-nums}
    #fatfrog-stats .ffst-plot{position:relative;flex:1;min-width:0;cursor:crosshair;touch-action:pan-y;-webkit-user-select:none;user-select:none}
    #fatfrog-stats .ffst-plot svg{display:block;width:100%;height:100%;overflow:visible}
    #fatfrog-stats .ffst-plot path{vector-effect:non-scaling-stroke;fill:none;stroke-linejoin:round;stroke-linecap:round}
    #fatfrog-stats .ffst-mark{position:absolute;top:0;bottom:0;width:1px;background:#ddd;pointer-events:none}
    #fatfrog-stats .ffst-mark[hidden]{display:none}
    #fatfrog-stats .ffst-axis{display:flex;flex-direction:column;justify-content:space-between;flex:none;width:40px;color:#a8a8a8;font-size:11px;line-height:1;text-align:right}
    #fatfrog-stats .ffst-date{color:#fff;font-size:12px;font-weight:bold}
    #fatfrog-stats .ffst-under{margin:3px 0 0 50px;font-size:11px}
    #fatfrog-stats .ffst-axis.own{color:#fff;font-weight:bold}
    #fatfrog-stats .ffst-row{display:flex;border-top:1px solid #333}
    #fatfrog-stats .ffst-row.focus{background:#383838}
    #fatfrog-stats .ffst-row button{display:flex;align-items:center;min-height:42px;border:0;background:none;color:#a0a0a0;font-size:13px}
    #fatfrog-stats .ffst-row.shown button{color:#fff}
    #fatfrog-stats .ffst-tick{justify-content:center;flex:none;width:42px;padding:0}
    #fatfrog-stats .ffst-tick span{display:flex;align-items:center;justify-content:center;width:18px;height:18px;border:2px solid var(--c);border-radius:4px;color:#111}
    #fatfrog-stats .shown .ffst-tick span{background:var(--c)}
    #fatfrog-stats .ffst-pick{flex:1;min-width:0;gap:8px;padding:0 8px 0 0;text-align:left}
    #fatfrog-stats .ffst-pick>span:first-child{flex:1}
    #fatfrog-stats .ffst-rows{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));column-gap:24px}
    #fatfrog-stats .ffst-btn{align-self:flex-start;min-height:36px;padding:0 14px;border:1px solid #555;border-radius:5px;background:#333;color:#eee;font-size:13px}
    #fatfrog-stats .ffst-detail{display:flex;align-items:flex-start;justify-content:space-between;gap:10px;min-height:49px;color:#ccc;font-size:12px}
    #fatfrog-stats .ffst-detail>span{padding-top:8px}
    #fatfrog-stats .ffst-detail>div:last-child{flex:0 0 204px}
    #fatfrog-stats .ffst-detail.busy{flex-direction:column;align-items:stretch;justify-content:center;gap:6px}
    #fatfrog-stats .ffst-detail.busy>div:last-child{flex:none}
    #fatfrog-stats .ffst-detail .ffst-seg button{min-height:32px}
    #fatfrog-stats .ffst-costs{display:flex;margin-top:3px;color:#a8a8a8;font-size:11px;text-align:center;line-height:14px}
    #fatfrog-stats .ffst-costs span{flex:1 1 0}
    #fatfrog-stats .ffst-count{min-height:17px;white-space:nowrap}
    #fatfrog-stats .ffst-count b{color:#ddd}
    #fatfrog-stats .ffst-costs .over,#fatfrog-stats .ffst-count b.over{color:#ffa94d;font-weight:bold}
    #fatfrog-stats .ffst-load{height:6px;border-radius:3px;background:#111;overflow:hidden}
    #fatfrog-stats .ffst-load i{display:block;height:100%;background:#4CC261;transition:width .2s}
  `;
  (document.head || root).appendChild(style);

  let bar = null, body = null, say = null;
  let live = []; // redraws the values when the date being looked at changes

  function build() {
    bar = el('div');
    bar.id = 'fatfrog-stats';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Fat Frog Stats');
    const head = button('ffst-head', '', () => {
      open = !open;
      focus = '';
      get();
    });
    head.innerHTML = FROG + '<b>Stats</b><span class="ffst-dim"></span>' + ARROW;
    say = head.querySelector('.ffst-dim');
    body = el('div');
    bar.append(head, body);
  }

  const chosen = () => S.stats.filter((s) => !S.hidden.includes(s.id));
  const flip = (sid) => { if (focus === sid) focus = ''; save({ hidden: S.hidden.includes(sid) ? S.hidden.filter((x) => x !== sid) : S.hidden.concat(sid) }); draw(); };

  function segment(cls, label, items, current, onPick) {
    const box = el('div', cls);
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', label);
    items.forEach(([v, text, name]) => box.append(pressed(button('', text, () => onPick(v), name), v === current)));
    return box;
  }

  function drawProgress() {
    if (!body || !job) return;
    const t = body.querySelector('.ffst-progress'), i = body.querySelector('.ffst-load i');
    if (!t || !i) return;
    t.textContent = job.waiting ? 'Waiting a moment, to leave API calls for your other scripts…' : 'Loading' + (job.total ? ' ' + Math.min(job.done + 1, job.total) + ' of ' + job.total : '') + '…';
    i.style.width = (job.total ? job.done / job.total * 100 : 0) + '%';
  }

  function draw() {
    if (!bar) return;
    bar.classList.toggle('open', open);
    bar.firstChild.setAttribute('aria-expanded', String(open));
    say.textContent = open ? '' : 'Tap to load';
    live = [];
    if (!open) { body.replaceChildren(); return; }
    const tabs = el('div', 'ffst-tabs');
    [['stats', 'Statistics'], ['graphs', 'Graphs']].forEach(([v, text]) => tabs.append(pressed(button('', text, () => { if (S.tab !== v) { save({ tab: v }); get(); } }), S.tab === v)));
    tabs.append(button('ffst-cog', '⚙️', () => hub.openSettings('show'), 'Fat Frog Stats settings'));
    const box = el('div', 'ffst-body');
    body.replaceChildren(tabs, box);

    if (!apiKey()) {
      box.append(el('div', '', 'Stats needs a Public API key to read this player\'s personal stats.'),
        button('ffst-btn', hub.installed() ? 'Add a key in Lily Pad' : 'Add an API key', () => (hub.installed() ? hub.open() : hub.openSettings('dates'))));
      return;
    }
    if (!S.stats.length) { box.append(el('div', '', 'Every stat is switched off in the settings.')); return; }
    if (S.tab === 'graphs') box.append(segment('ffst-views', 'Graph view', [['separate', 'Separate'], ['together', 'Together']], S.view, (v) => { save({ view: v }); hover = null; draw(); }));
    if (S.ranges.length > 1) box.append(segment('ffst-seg', 'Date range', S.ranges.map((r) => [r.id, r.label, r.name]), rangeOf().id, (v) => { if (v !== range) { range = v; get(); } }));
    if (error) {
      box.append(el('div', '', 'Couldn\'t load the stats: ' + error + '.'), button('ffst-btn', 'Try again', get));
      return;
    }
    // More detail for the graph on screen: it stays there while the extra dates load.
    const more = !!job && !!shown && S.tab === 'graphs' && shown.at === place1();
    if (!more && (!shown || shown.key !== wanted())) {
      if (!job) return;
      const load = el('div', 'ffst-load');
      load.append(el('i'));
      box.append(el('div', 'ffst-dim ffst-progress'), load);
      if (S.tab === 'graphs') counter(box);
      drawProgress();
      return;
    }
    if (S.tab === 'stats') drawTable(box);
    else if (S.view === 'separate') drawSeparate(box);
    else drawTogether(box);
    live.forEach((f) => f());
    drawProgress();
  }

  /* ---- Statistics ---- */

  function drawTable(box) {
    const all = rangeOf().days === Infinity;
    const end = shown.days[shown.days.length - 1], start = shown.days[0];
    const t = el('table'), head = el('tr'), rows = el('tbody');
    ['Stat', 'All time', ...(all ? [] : [rangeOf().name]), 'Per day'].forEach((x) => { const h = el('th', '', x); h.scope = 'col'; head.append(h); });
    S.stats.forEach((s) => {
      const f = figures(s), tr = el('tr'), name = el('th', '', s.label);
      name.scope = 'row';
      const adj = f && f.adjAvg != null;
      if (s.sub || adj) name.append(el('small', '', s.sub || 'Adjusted for ODs (est.)'));
      tr.append(name, el('td', '', f ? total(s, f.now) : '–'));
      if (!all) tr.append(el('td', '', !f || !f.span ? '–' : s.money ? money(f.total, true) : total(s, f.total)));
      const day = el('td', '', !f ? '–' : s.money ? (all || f.avg == null ? '–' : money(f.avg, true)) : rate(s, all ? f.life : f.avg));
      if (adj) day.append(el('small', '', perDay(f.adjAvg)));
      tr.append(day);
      rows.append(tr);
    });
    const h = el('thead');
    h.append(head);
    t.append(h, rows);
    box.append(t, el('div', 'ffst-dim', (all ? 'Since they joined on ' + date(start) : date(start) + ' to ' + date(end)) + '. Torn updates these once a day.'));
  }

  /* ---- Graphs ---- */

  // Left to right: 0 to 1000 across the dates shown. A rate sits in the middle of its gap, net worth on its date.
  const xDay = (d) => { const a = shown.days[0], b = shown.days[shown.days.length - 1]; return b > a ? (d - a) / (b - a) * 1000 : 0; };
  function points(f, values) {
    const d = shown.days;
    if (f.s.money) return [[xDay(d[0]), f.first], ...values.map((v, i) => [xDay(d[i + 1]), v])];
    const mid = values.map((v, i) => [xDay((d[i] + d[i + 1]) / 2), v]);
    return mid.length ? [[0, mid[0][1]], ...mid, [1000, mid[mid.length - 1][1]]] : [];
  }
  function path(pts, lo, hi, height) {
    let pen = false;
    return pts.map(([x, v]) => {
      if (v == null) { pen = false; return ''; }
      const y = (height - 1 - (v - lo) / ((hi - lo) || 1) * (height - 3)).toFixed(1);
      const out = (pen ? 'L' : 'M') + x.toFixed(1) + ' ' + y;
      pen = true;
      return out;
    }).join('');
  }
  const nums = (...lists) => lists.flat().filter((v) => v != null);
  // Low, middle and high marks on round numbers.
  function axis(lo, hi) {
    if (!(hi > lo)) { const pad = Math.abs(hi) * 0.1 || 1; hi += pad; if (lo) lo -= pad; }
    const p0 = Math.floor(Math.log10((hi - lo) / 2)) - 1;
    for (let p = p0; p < p0 + 5; p++) for (const k of [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8]) {
      const step = k * 10 ** p, base = Math.floor(lo / step + 1e-9) * step;
      if (base + 2 * step >= hi * (hi > 0 ? 1 - 1e-9 : 1)) return [base, base + step, base + 2 * step];
    }
    return [lo, (lo + hi) / 2, hi];
  }

  // A plot area that follows the finger or mouse. Every plot on show points at the same dates.
  function plot(height, svg, label, onTap) {
    const p = el('div', 'ffst-plot'), mark = el('span', 'ffst-mark');
    p.style.height = height + 'px';
    p.innerHTML = `<svg viewBox="0 0 1000 ${height}" preserveAspectRatio="none" role="img">${svg}</svg>`;
    p.firstChild.setAttribute('aria-label', label);
    p.append(mark);
    const where = (e) => { const r = p.getBoundingClientRect(); return { x: Math.max(0, Math.min(1, (e.clientX - r.left) / (r.width || 1))) * 1000, y: e.clientY - r.top }; };
    const move = (e) => {
      const { x } = where(e), d = shown.days;
      let i = 0;
      while (i < d.length - 2 && xDay(d[i + 1]) < x) i++;
      if (i !== hover) { hover = i; live.forEach((f) => f()); }
    };
    p.addEventListener('pointerdown', move);
    p.addEventListener('pointermove', move);
    // A finger lifted leaves its reading on screen; a mouse moving away clears it.
    p.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { hover = null; live.forEach((f) => f()); } });
    if (onTap) p.addEventListener('click', (e) => onTap(where(e)));
    live.push(() => {
      mark.hidden = hover == null;
      if (hover != null) mark.style.left = xDay((shown.days[hover] + shown.days[hover + 1]) / 2) / 10 + '%';
    });
    return p;
  }
  const line = (d, color, width, extra) => `<path d="${d}" stroke="${color}" stroke-width="${width}" ${extra || ''}/>`;
  const valueText = (f) => (hover == null ? rate(f.s, f.s.money ? f.now : f.avg) : rate(f.s, f.v[hover]));
  const adjText = (f) => { const a = f.adjAvg == null ? null : hover == null ? f.adjAvg : (f.adj || f.v)[hover]; return a == null ? '' : '(' + perDay(a) + ' adj.)'; };
  // The dates being touched, if any.
  const touched = (year) => { const d = shown.days; return hover == null ? '' : date(d[hover], false) + (year === true ? ' to ' : ' – ') + date(d[hover + 1], year); };
  // The line above the graphs: which dates the figures are for.
  function caption(box, hint, right) {
    const l = el('div', 'ffst-line ffst-dim'), a = el('span'), b = el('span', '', right);
    l.append(a, b);
    live.push(() => { a.textContent = touched(true) || hint; a.classList.toggle('ffst-date', hover != null); });
    box.append(l);
  }
  const ends = (cls) => { const l = el('div', 'ffst-line ffst-dim ' + (cls || '')); l.append(el('span', '', date(shown.days[0])), el('span', '', date(shown.days[shown.days.length - 1]))); return l; };
  const DASHED = 'stroke-dasharray="4 4"';
  const adjNote = () => el('div', 'ffst-dim', 'Dashed line: Xanax adjusted for overdose cooldowns (estimate).');

  // Calls Stats made in the last minute, kept up to date while it's on screen. Torn doesn't tell scripts the
  // total for all of them. A cost with more calls than there's room for turns orange.
  let counting = 0;
  function counter(box) {
    const line = el('div', 'ffst-line ffst-dim ffst-count'), n = el('b'), text = el('span', '', 'Stats calls this minute: '), note = el('span');
    text.append(n);
    line.append(text, note);
    box.append(line);
    const update = () => {
      if (!line.isConnected) { clearInterval(counting); return; }
      const used = callsMade().filter((t) => Date.now() - t < 60e3).length, room = Math.max(0, PER_MINUTE - used);
      const set = (e, v) => { if (e.textContent !== v) e.textContent = v; };
      let over = false;
      box.querySelectorAll('.ffst-costs [data-calls]').forEach((c) => { const x = Number(c.dataset.calls) > room; over = over || x; c.classList.toggle('over', x); });
      set(n, used + ' of ' + PER_MINUTE);
      n.classList.toggle('over', !room);
      set(note, over ? 'Orange: has to wait' : '');
    };
    clearInterval(counting);
    counting = setInterval(update, 1000);
    update();
  }

  // Low / Normal / High for this graph only, each with the calls it would still need.
  function detailSwitch(box) {
    const wrap = el('div', 'ffst-detail');
    if (job) {
      const load = el('div', 'ffst-load');
      load.append(el('i'));
      wrap.append(el('div', 'ffst-dim ffst-progress'), load);
      wrap.classList.add('busy');
      box.append(wrap);
      counter(box);
      return;
    }
    const p = readPlayer(id), end = shown.days[shown.days.length - 1], col = el('div'), costs = el('div', 'ffst-costs');
    const need = (d) => datesFor(rangeOf(), shown.born, end, true, d).filter((x) => x !== shown.born && !known(p, x)).length;
    col.append(segment('ffst-seg', 'Detail for these dates', [['low', 'Low'], ['normal', 'Normal'], ['high', 'High']], detailOf(), (v) => {
      if (v === detailOf()) return;
      detailFor[rangeOf().id] = v;
      get();
    }), costs);
    Object.keys(DETAIL).forEach((d) => { const n = need(d), c = el('span', '', d === detailOf() ? 'shown' : n ? '+' + n + (n === 1 ? ' call' : ' calls') : 'no calls'); if (d !== detailOf() && n) c.dataset.calls = n; costs.append(c); });
    wrap.append(el('span', '', 'Detail for these dates'), col);
    box.append(wrap);
    counter(box);
  }

  function drawSeparate(box) {
    if (shown.days.length < 2) { box.append(el('div', '', 'Not enough history for a graph yet.')); return; }
    const chips = el('div', 'ffst-chips');
    S.stats.forEach((s) => {
      const b = pressed(button('', '', () => flip(s.id)), !S.hidden.includes(s.id)), dot = el('span', 'ffst-dot');
      dot.style.setProperty('--c', s.color);
      b.append(dot, nameOf(s));
      chips.append(b);
    });
    box.append(chips);
    caption(box, 'Touch a graph for one date', 'Per day');
    const grid = el('div', 'ffst-small'), H = 54;
    let dashed = false;
    chosen().forEach((s) => {
      const f = figures(s), item = el('div'), name = el('div', 'ffst-name'), dot = el('span', 'ffst-dot on'), extra = el('span', 'ffst-dim'), value = el('b');
      dot.style.setProperty('--c', s.color);
      name.append(dot, el('span', '', nameOf(s)), extra, value);
      item.append(name);
      grid.append(item);
      if (!f || !nums(f.v).length) { item.append(el('div', 'ffst-dim', 'No history for these dates.')); return; }
      const pts = points(f, f.v), all = nums(pts.map((p) => p[1]), f.adj || []), u = s.time ? 3600 : 1;
      const marks = axis(s.money ? Math.min(...all) / u : 0, Math.max(...all) / u), lo = marks[0] * u, hi = marks[2] * u;
      const full = pts.filter((p) => p[1] != null), d = path(pts, lo, hi, H);
      const area = full.length === pts.length ? `<path d="${d}L${full[full.length - 1][0].toFixed(1)} ${H}L${full[0][0].toFixed(1)} ${H}Z" style="fill:${s.color};fill-opacity:.14" stroke="none"/>` : '';
      if (f.adj) dashed = true;
      const p = plot(H, area + (f.adj ? line(path(points(f, f.adj), lo, hi, H), '#e8e8e8', 1.5, DASHED) : '') + line(d, s.color, 2), nameOf(s) + ', ' + date(shown.days[0]) + ' to ' + date(shown.days[shown.days.length - 1]));
      p.style.borderBottom = '1px solid #555';
      const wrap = el('div', 'ffst-line'), ax = el('div', 'ffst-axis'), dates = ends('ffst-under');
      [marks[2], marks[0]].forEach((n) => ax.append(el('span', '', s.money ? money(n) : trim(n, Math.abs(n) < 1 ? 3 : 2) + (s.time ? 'h' : ''))));
      wrap.append(ax, p);
      item.append(wrap, dates);
      const when = el('span', 'ffst-date');
      extra.before(when);
      live.push(() => { value.textContent = valueText(f); when.textContent = touched(shown.days[shown.days.length - 1] - shown.days[0] > 300 ? 'short' : false); extra.textContent = s.money ? (hover == null ? 'now' : '') : adjText(f); });
    });
    box.append(grid);
    if (dashed) box.append(adjNote());
    detailSwitch(box);
  }

  function drawTogether(box) {
    if (shown.days.length < 2) { box.append(el('div', '', 'Not enough history for a graph yet.')); return; }
    const H = 230;
    const all = S.stats.map((s) => ({ s, f: figures(s) }));
    const vis = all.filter(({ s, f }) => !S.hidden.includes(s.id) && f && nums(f.v).length);
    const foc = vis.find(({ s }) => s.id === focus);
    // Time is drawn in hours, so everything counted per day fits one scale. Net worth, and a tapped stat, get their own.
    const unit = (s) => (s.time ? 3600 : 1);
    const values = (x, v) => points(x.f, v).map(([a, b]) => [a, b == null ? null : b / unit(x.s)]);
    const ys = (x, v) => nums(values(x, v).map((p) => p[1]));
    const shared = axis(0, Math.max(0, ...vis.filter(({ s }) => !s.money).flatMap((x) => ys(x, x.f.v))));
    const own = (x) => { const v = ys(x, x.f.v).concat(x.f.adj ? ys(x, x.f.adj) : []); return axis(x.s.money ? Math.min(...v) : 0, Math.max(...v)); };
    const scale = (x) => (x.s.money || x === foc ? own(x) : shared);
    const marks = foc ? own(foc) : shared;
    const tick = (n) => (foc && foc.s.money ? money(n) : trim(n, Math.abs(n) < 1 ? 3 : 2) + (foc && foc.s.time ? 'h' : ''));
    const draw1 = (x, w, extra) => { const k = scale(x); return line(path(values(x, x.f.v), k[0], k[2], H), x.s.color, w, extra); };
    let svg = line(`M0 1H1000M0 ${H / 2}H1000`, '#3a3a3a', 1) + line(`M0 ${H - 1}H1000`, '#666', 1);
    svg += vis.filter((x) => x !== foc).map((x) => draw1(x, 2, (x.s.money ? 'stroke-dasharray="1 5" ' : '') + (foc ? 'stroke-opacity=".25"' : ''))).join('');
    if (foc) svg += (foc.f.adj ? line(path(values(foc, foc.f.adj), marks[0], marks[2], H), '#e8e8e8', 1.5, DASHED) : '') + draw1(foc, 3);

    caption(box, foc ? 'Tap it again to go back' : 'Tap a line or name for its own scale', foc ? nameOf(foc.s) + (foc.s.money ? '' : ' per day') : 'Per day');
    const wrap = el('div', 'ffst-line'), ax = el('div', 'ffst-axis' + (foc ? ' own' : ''));
    marks.slice().reverse().forEach((n) => ax.append(el('span', '', tick(n))));
    const pick = (sid) => { focus = focus === sid ? '' : sid; if (S.hidden.includes(sid)) save({ hidden: S.hidden.filter((x) => x !== sid) }); draw(); };
    // Tapping on or near a line is the same as tapping its name.
    const tap = ({ x, y }) => {
      const near = vis.map((v) => {
        const k = scale(v), pts = values(v, v.f.v);
        const i = pts.findIndex((p, n) => n && p[0] >= x);
        if (i < 1 || pts[i][1] == null || pts[i - 1][1] == null) return [Infinity, ''];
        const [a, b] = [pts[i - 1], pts[i]], at = a[1] + (b[1] - a[1]) * ((x - a[0]) / ((b[0] - a[0]) || 1));
        return [Math.abs(H - 1 - (at - k[0]) / ((k[2] - k[0]) || 1) * (H - 3) - y), v.s.id];
      }).sort((a, b) => a[0] - b[0])[0];
      if (near && near[0] <= 14) pick(near[1]);
    };
    wrap.append(ax, plot(H, svg, 'Graph of ' + (vis.map(({ s }) => nameOf(s)).join(', ') || 'nothing: every stat is hidden'), tap));
    const dates = ends();
    dates.style.margin = '-6px 0 0 50px';
    box.append(wrap, dates);
    detailSwitch(box);

    const rows = el('div', 'ffst-rows');
    all.forEach(({ s, f }) => {
      const on = !S.hidden.includes(s.id), r = el('div', 'ffst-row' + (on ? ' shown' : '') + (foc && foc.s === s ? ' focus' : ''));
      r.style.setProperty('--c', s.color);
      const tickBox = pressed(button('ffst-tick', '', () => flip(s.id), (on ? 'Hide ' : 'Show ') + nameOf(s)), on), sq = el('span');
      if (on) sq.innerHTML = '<svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true"><path d="M2 6.5l3 3 5-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
      tickBox.append(sq);
      const name = pressed(button('ffst-pick', '', () => { if (f) pick(s.id); }), !!foc && foc.s === s), extra = el('span', 'ffst-dim'), value = el('b');
      name.append(el('span', '', nameOf(s)), extra, value);
      r.append(tickBox, name);
      rows.append(r);
      live.push(() => { value.textContent = f ? valueText(f) : '–'; extra.textContent = !f ? '' : s.money ? (foc && foc.s === s ? '' : 'own scale') : adjText(f); });
    });
    box.append(rows);
    if (foc && foc.f.adj) box.append(adjNote());
  }

  /* ---------------- settings ---------------- */

  let mounted = null, mountedTab = '';
  function redrawSettings() {
    if (!mounted || !mounted.isConnected) return;
    const f = document.activeElement;
    if (f && mounted.contains(f) && /^(INPUT|SELECT)$/.test(f.tagName)) return;
    drawSettings(mountedTab, mounted);
  }
  // A change that may need other dates: load them now if the bar is open.
  const changed = (patch) => { save(patch); if (!S.ranges.some((r) => r.id === range)) range = S.start; if (open) get(); else draw(); };
  const without = (l, v, on) => (on ? l.filter((x) => x !== v) : l.concat(v));
  // The most calls one range can need for a player never opened before.
  function mostCalls(detail) {
    const end = today();
    return Math.max(...S.ranges.map((r) => datesFor(r, end - 4000, end, true, detail).filter((d) => d !== end - 4000).length));
  }
  // The detail buttons, each with its cost under it. Inline styles, because Lily Pad's window has stronger rules.
  function detailRow() {
    const row = hub.ui.choice({ label: 'Graph detail', hint: 'Calls for one date range of a new player.', options: [['low', 'Low'], ['normal', 'Normal'], ['high', 'High']], value: S.detail, onChange: (v) => { detailFor = {}; changed({ detail: v }); redrawSettings(); } });
    const seg = row.querySelector('.ffs-seg'), ctl = seg.parentElement, costs = el('div');
    ctl.style.cssText = 'flex-direction:column;align-items:stretch;gap:3px;width:180px';
    row.style.flexWrap = 'nowrap'; // the buttons stay beside the label, however narrow the screen
    row.querySelector('.ffs-label').style.cssText = 'flex:1 1 0;min-width:0';
    seg.style.display = 'flex';
    seg.querySelectorAll('button').forEach((b) => { b.style.cssText = 'flex:1 1 0;min-width:0;padding:0'; });
    costs.style.display = 'flex';
    Object.keys(DETAIL).forEach((d) => {
      const c = el('span', '', '~' + mostCalls(d) + ' calls');
      c.style.cssText = 'flex:1 1 0;text-align:center;font-size:11px;color:' + (d === S.detail ? '#ddd' : '#999');
      costs.append(c);
    });
    ctl.append(costs);
    return row;
  }
  function drawSettings(tab, box) {
    mounted = box;
    mountedTab = tab;
    box.textContent = '';
    const ui = hub.ui;
    if (tab === 'dates') { drawDates(box); return; }
    box.append(ui.group('Stats to show'));
    STATS.forEach((s) => box.append(ui.toggle({ label: s.label, hint: s.id === 'boostersused' ? 'Every booster item they used. Torn doesn\'t count FHCs on their own, so they\'re in here.' : '', value: !S.off.includes(s.id),
      onChange: (on) => { save({ off: without(S.off, s.id, on) }); draw(); } })));
    box.append(ui.note('Off removes a stat from both tabs. To hide one for a while, use its tick box under the graph. Neither changes the number of API calls: one call brings every stat for a date.'),
      ui.group('Overdoses'),
      ui.toggle({ label: 'Show adjusted Xanax', hint: 'An estimate of their Xanax a day without the 24 hour cooldown an overdose causes. Torn counts overdoses on any drug together.', value: S.adjust, onChange: (v) => { save({ adjust: v }); draw(); } }));
  }
  function drawDates(box) {
    const ui = hub.ui;
    box.append(ui.group('Graph date ranges'), ui.note('Statistics uses these too, and always shows the all time total.'));
    RANGES.forEach((r) => box.append(ui.toggle({ label: r.name, value: S.ranges.includes(r), onChange: (on) => {
      if (!on && S.ranges.length < 2) { redrawSettings(); return; } // one always stays
      changed({ rangesOff: without(S.rangesOff, r.id, on) });
      redrawSettings();
    } })));
    box.append(ui.select({ label: 'Open with', options: S.ranges.map((r) => [r.id, r.name]), value: S.start, onChange: (v) => { range = v; changed({ start: v }); } }),
      detailRow());
    const players = Object.keys(obj(load(CACHE, {}))).length;
    box.append(ui.group('API calls'),
      ui.note('Nothing is asked until you open the bar on a profile. Statistics then takes 2 calls for a new player. Past dates are kept on this device, so the same player and range costs only 2 or 3 calls the next day.'),
      ui.note('Made in the last hour: ' + callsMade().length + '. Stats never makes more than ' + PER_MINUTE + ' a minute, of the 100 Torn allows for all your scripts together.'),
      ui.button({ label: 'Saved history', hint: players + (players === 1 ? ' player' : ' players') + ' on this device. The ' + PLAYERS + ' you opened last are kept.', text: 'Clear', onClick: () => { try { localStorage.removeItem(CACHE); } catch (e) { /* storage unavailable */ } redrawSettings(); } }));
    if (!hub.installed()) keySection(box);
    else if (!apiKey()) box.append(ui.note('Add a Public API key in Lily Pad to use Stats.'));
  }
  // Without Lily Pad only: this script's own key, with the Terms of Service right under it.
  let keyError = '';
  function keySection(box) {
    const ui = hub.ui;
    box.append(ui.group('API key'), ui.text({ label: 'Your key (Public)', hint: 'Kept in this browser and only sent to api.torn.com.', value: ownKey(), placeholder: '16 characters', password: true, onChange: (v) => {
      v = v.trim();
      if (v && !/^[A-Za-z0-9]{16}$/.test(v)) keyError = 'Not saved: an API key is 16 letters and numbers.';
      else { store(OWN_KEY, v); keyError = ''; hub.setOwnKey(!!v); if (open) get(); }
      if (document.activeElement) document.activeElement.blur();
      redrawSettings();
    } }));
    if (keyError) box.append(ui.note(keyError));
    const n = ui.note('');
    const link = (t, href) => { const a = el('a', '', t); a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.style.color = '#4CC261'; return a; };
    n.append(link('Create a key on Torn', 'https://www.torn.com/preferences.php#tab=api?step=addNewKey&title=FatFrogStats&user=personalstats,profile'), ' · ', link('Torn API terms', 'https://www.torn.com/api.html'));
    box.append(n);
    hub.renderDetails(box);
  }

  /* ---------------- start ---------------- */

  // Under the page title, and under the Revive and Bust bars when they're there.
  function place() {
    if (!id) id = playerId();
    if (!id) return;
    const title = document.querySelector('.content-title'), profile = document.getElementById('profileroot');
    if (!title && !profile) return;
    if (!bar) { build(); draw(); }
    if (!title) { if (bar.nextElementSibling !== profile) profile.before(bar); return; }
    const next = title.nextElementSibling;
    let spot = next && next.matches('hr') ? next : title;
    document.querySelectorAll('#ffpb-bar, .ffb').forEach((b) => { if (b.parentElement === title.parentElement && spot.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) spot = b; });
    if (spot.nextElementSibling !== bar) spot.after(bar);
  }
  let timer = 0;
  new MutationObserver((changes) => {
    if (timer || (bar && bar.isConnected && changes.every((c) => bar.contains(c.target)))) return;
    timer = setTimeout(() => { timer = 0; place(); }, 200);
  }).observe(document.body, { childList: true, subtree: true });
  if (ownKey()) hub.setOwnKey(!hub.installed());
  hub.onChange(() => { if (open && (error || !shown || !apiKey())) get(); else draw(); redrawSettings(); });
  place();
})();
