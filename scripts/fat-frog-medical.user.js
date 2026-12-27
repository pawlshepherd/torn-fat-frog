// ==UserScript==
// @name         Fat Frog Medical
// @namespace    fatfrog.torn.medical
// @version      0.2.8
// @description  A Medical bar on the Items and Faction Armoury pages: one press uses the next medical item for a Full Heal or a Med Out, choosing the mix that costs the least medical cooldown. Needs a Minimal API key (perks, cooldowns, life, status, inventory).
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/item.php*
// @match        https://www.torn.com/factions.php*
// @run-at       document-end
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-medical.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-medical.user.js
// @fatfrog-id   medical
// @fatfrog-icon M50 60H70V72H82V88H70V100H50V88H38V72H50Z
// @fatfrog-summary Full Heal and Med Out buttons on the Items and Armoury pages, using the least medical cooldown
// @fatfrog-notes Medical can now be switched off in a Lily Pad preset. When it's off, it does nothing on the page.
// @fatfrog-page            Items | https://www.torn.com/item.php
// @fatfrog-page            Faction Armoury | https://www.torn.com/factions.php?step=your#/tab=armoury
// @fatfrog-key             minimal
// @fatfrog-key-why         Reads your medical items, effectiveness and life regeneration perks, life, hospital time and medical cooldown
// @fatfrog-key-selections  user.perks, user.cooldowns, user.bars, user.profile, user.inventory
// @fatfrog-tos-storage     Only locally (settings, and the last perks, cooldown, life, status and medical item counts read from the API or the armoury page)
// @fatfrog-tos-sharing     Nobody
// @fatfrog-tos-purpose     Competitive advantage (quicker medical item use that wastes less cooldown)
// @fatfrog-tos-key         Not stored / Not shared (uses the Lily Pad key); without Lily Pad: Stored / Used only for automation (its own key, on this device, never shared)
// @fatfrog-tos-level       Minimal (user perks, cooldowns, bars, profile, inventory)
// ==/UserScript==

/*
 * ─── Compliance ──────────────────────────────────────────────────────────────
 *  • Runs only on the Items page and the Faction Armoury tab you open yourself, and only
 *    reads those pages (sidebar life, hospital time, medical cooldown, item counts).
 *  • Each press of Full Heal or Med Out sends exactly ONE request to Torn: the same single
 *    "use item" request Torn's own Use button sends, for one item. A press is ignored while
 *    the previous one is waiting for Torn's reply, and a held-down key doesn't repeat it.
 *  • Nothing is sent to torn.com automatically. The page watcher and timers only redraw
 *    this script's bar and call the official Torn API (api.torn.com) while the bar is on
 *    screen: perks, cooldown, life and status about once a minute, medical inventory about
 *    every 5 minutes (Torn caches it for 15).
 *  • Faction counts are read from the armoury's Medical list only while it's on screen. The
 *    optional "Check item counts" button clicks Torn's own Medical tab link once (one press,
 *    one click on the page).
 *  • No outside websites, no websockets.
 *
 * ─── ToS ─────────────────────────────────────────────────────────────────────
 *  The same five rows are in the header (@fatfrog-tos-…) and in `details` given to FatFrogHubClient.
 *  Data Storage ......... Only locally (settings, and the last perks, cooldown, life, status and medical item
 *                         counts read from the API or the armoury page)
 *  Data Sharing ......... Nobody
 *  Purpose of Use ....... Competitive advantage (quicker medical item use that wastes less cooldown)
 *  Key Storage & Sharing  Not stored / Not shared (uses the Lily Pad key); without Lily Pad: Stored / Used only
 *                         for automation (its own key, on this device, never shared)
 *  Key Access Level ..... Minimal (user perks, cooldowns, bars, profile, inventory)
 */

(function () {
    'use strict';
    // Switched off in a Lily Pad preset: do nothing else on this page (still reports name and version for updates).
    if (FatFrogSwitchedOff({ id: 'medical', name: 'Fat Frog Medical', version: '0.2.8' })) return;

    const VERSION = '0.2.8'; // keep in step with @version and the version given to FatFrogHubClient below
    const SETTINGS_KEY = 'fatfrog:medical:settings';
    const CACHE_KEY = 'fatfrog:medical:cache';
    const OWN_KEY = 'fatfrog:medical:own-key';
    const ICON = 'M50 60H70V72H82V88H70V100H50V88H38V72H50Z'; // medical cross

    // ─── Medical items (Torn wiki, Dec 2026) ─────────────────────────────────
    // mins = hospital minutes removed, life = % of max life restored, cd = medical cooldown minutes.
    // Education and faction perks raise mins and life by up to 50% (cooldown stays the same).
    const ITEMS = [
        { key: 'sfak', name: 'Small First Aid Kit', short: 'SFAK', id: 68, mins: 20, life: 5, cd: 10 },
        { key: 'fak', name: 'First Aid Kit', short: 'FAK', id: 67, mins: 40, life: 10, cd: 15 },
        { key: 'morphine', name: 'Morphine', short: 'Morphine', id: 66, mins: 70, life: 15, cd: 20 },
        { key: 'blood', name: 'Blood Bag', short: 'Blood Bag', id: null, mins: 120, life: 30, cd: 30 },
    ];
    const BLOOD_IDS = { 'A+': 732, 'A-': 733, 'B+': 734, 'B-': 735, 'AB+': 736, 'AB-': 737, 'O+': 738, 'O-': 739 };
    // Bags each blood type can take (Torn wiki). The wrong bag sends you to hospital for 90 minutes.
    const BLOOD_OK = {
        'O-': ['O-'], 'O+': ['O+', 'O-'], 'A-': ['A-', 'O-'], 'A+': ['A+', 'A-', 'O+', 'O-'],
        'B-': ['B-', 'O-'], 'B+': ['B+', 'B-', 'O+', 'O-'], 'AB-': ['AB-', 'A-', 'B-', 'O-'], 'AB+': ['AB+', 'AB-', 'A+', 'A-', 'B+', 'B-', 'O+', 'O-'],
    };
    const INV_EVERY_MS = 5 * 60e3;       // Torn caches inventory for 15 minutes per category
    const INV_CACHE_S = 15 * 60;
    const BASE_CD_MAX_MIN = 6 * 60;      // Torn's maximum medical cooldown without faction perks
    const API_EVERY_MS = 60e3;
    const PENDING_MS = 30e3;             // how long a used item's effect is assumed before the sidebar shows it

    // ─── Settings (this browser only) ────────────────────────────────────────
    const DEFAULTS = { sfak: true, fak: true, morphine: true, blood: 'off', lifeAs: 'pct', healSlack: 0, barItems: true, barArmoury: true, checkBtn: true, bloodAny: false }; // blood = your blood type
    const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
    // Only settings the player changed are stored, so a later change of default reaches everyone.
    const mine = load(SETTINGS_KEY, {});
    const S = { ...DEFAULTS, ...mine };
    function save(patch) {
        Object.assign(S, patch);
        for (const [k, v] of Object.entries(patch)) { if (v === DEFAULTS[k]) delete mine[k]; else mine[k] = v; }
        try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(mine)); } catch (e) { /* ignore */ }
        refresh();
    }
    // Last values from the API: { bonus, cdExtraMin, perks, at, life:{cur,max}, hospUntil, cdUntil,
    //   inv: { id: amount }, invAt, uses: [{ id, t, was }] (items used here that the cached inventory may not show yet) }
    // facInv / facInvAt: the faction's usable medical items, last read from the armoury's Medical list.
    const cache = { bonus: null, cdExtraMin: 0, perks: [], at: 0, inv: null, invAt: 0, uses: [], facInv: null, facInvAt: 0, ...load(CACHE_KEY, {}) };
    delete cache.facNo; delete cache.facKey; // from the API version (unreleased)
    const saveCache = () => { try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch (e) { /* ignore */ } };
    let apiError = '';
    let keyBlocked = '';

    // ─── Lily Pad (formerly Fat Frog Hub) ─────────────────────────────────────────────────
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

    const ownKey = () => load(OWN_KEY, '') || '';
    const hub = FatFrogHubClient({
        id: 'medical',
        name: 'Fat Frog Medical',
        version: '0.2.8',
        access: 'minimal',
        selections: { user: ['perks', 'cooldowns', 'bars', 'profile', 'inventory'] },
        reason: 'Reads your medical items, effectiveness and life regeneration perks, life, hospital time and medical cooldown', // same words as @fatfrog-key-why
        hasOwnKey: false, // with the hub, always the hub's shared key
        iconPath: ICON,
        visibility: 'public',
        // Saved settings Lily Pad can back up and restore (no keys or caches).
        storage: ['fatfrog:medical:settings'],
        pageUrl: 'https://www.torn.com/item.php',
        pageName: 'Items',
        // Word for word the same as the @fatfrog-page / -key… / -tos-… header lines (Lily Pad's Details
        // tab reads those). Shown in this script's own API key tab only when Lily Pad isn't installed.
        details: {
            pages: [
                { name: 'Items', url: 'https://www.torn.com/item.php' },
                { name: 'Faction Armoury', url: 'https://www.torn.com/factions.php?step=your#/tab=armoury' },
            ],
            key: { level: 'minimal', optional: false, why: 'Reads your medical items, effectiveness and life regeneration perks, life, hospital time and medical cooldown', selections: ['user.perks', 'user.cooldowns', 'user.bars', 'user.profile', 'user.inventory'] },
            tos: {
                storage: 'Only locally (settings, and the last perks, cooldown, life, status and medical item counts read from the API or the armoury page)',
                sharing: 'Nobody',
                purpose: 'Competitive advantage (quicker medical item use that wastes less cooldown)',
                key: 'Not stored / Not shared (uses the Lily Pad key); without Lily Pad: Stored / Used only for automation (its own key, on this device, never shared)',
                level: 'Minimal (user perks, cooldowns, bars, profile, inventory)',
            },
        },
        settings: { tabs: [{ id: 'main', label: 'Settings' }], render: renderSettings }, // the API key box is at the bottom, without Lily Pad only
    });
    // With the hub installed: always the hub's shared key. Without it: this script's own key. Never Torn PDA's own.
    const apiKey = () => (hub.installed() ? hub.key('') : ownKey());

    // ─── Small helpers ───────────────────────────────────────────────────────
    function el(tag, cls, text) {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    }
    const plain = html => {
        try { return (new DOMParser().parseFromString(String(html || ''), 'text/html').body.textContent || '').replace(/\s+/g, ' ').trim(); }
        catch (e) { return String(html || ''); }
    };
    const nowS = () => Date.now() / 1000;
    const num = t => +String(t || '').replace(/[^\d]/g, '') || 0;
    // 4512 s → "1h 15m"; 245 s → "4m 05s"
    function dur(s) {
        s = Math.max(0, Math.round(s));
        const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
        if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
        return `${m}m ${String(x).padStart(2, '0')}s`;
    }
    const clock = s => { s = Math.max(0, Math.round(s)); return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
    const mins = m => (m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? ' ' + (m % 60) + 'm' : ''}` : `${m}m`);
    const hms = t => { const p = t.split(':').map(Number); return p[0] * 3600 + p[1] * 60 + p[2]; };

    // ─── Where we are ────────────────────────────────────────────────────────
    const onItems = () => /\/item\.php/i.test(location.pathname);
    const onArmoury = () => /\/factions\.php/i.test(location.pathname) && /armou?ry/i.test(location.hash + location.search);
    const source = () => (onItems() ? 'personal' : 'faction');

    // ─── Reading React props behind Torn's sidebar (read only) ───────────────
    function fiberOf(node) {
        const k = node && Object.keys(node).find(x => x.startsWith('__reactFiber') || x.startsWith('__reactInternalInstance'));
        return k ? node[k] : null;
    }
    // Walk up from a page element's React node and look through its props until `visit` returns a value.
    function propsFind(node, visit) {
        let f = fiberOf(node);
        for (let i = 0; f && i < 15; i++, f = f.return) {
            const seen = new Set();
            const walk = (v, d) => {
                if (v == null || d > 6 || seen.size > 400) return undefined;
                const r = visit(v);
                if (r !== undefined) return r;
                if (typeof v !== 'object' || seen.has(v)) return undefined;
                seen.add(v);
                for (const k of Object.keys(v)) {
                    if (k === '_owner' || k === 'return' || k.startsWith('__')) continue;
                    const x = walk(v[k], d + 1);
                    if (x !== undefined) return x;
                }
                return undefined;
            };
            const r = walk(f.memoizedProps, 0);
            if (r !== undefined) return r;
        }
        return undefined;
    }
    const timerIn = node => propsFind(node, v => (v && typeof v === 'object' && typeof v.timerExpiresAt === 'number' && v.timerExpiresAt > 0 ? v.timerExpiresAt : undefined));

    // Torn names the sidebar's status-icon list differently by layout: "status-icons___…" on phones,
    // "statusIcons___…" on desktop. Accept both; the icons inside (li "iconN___…" > a[aria-label]) match.
    const statusIcons = () => document.querySelector('ul[class*="status-icons"], ul[class*="statusIcons"]');
    function readLife() {
        const v = document.querySelector('a[class*="life_"] [class*="bar-value"], [class*="life_"] [class*="bar-value"]');
        const m = (v?.textContent || '').replace(/,/g, '').match(/(\d+)\s*\/\s*(\d+)/);
        return m && +m[2] > 0 ? { cur: +m[1], max: +m[2] } : null;
    }
    // Hospital: unix time you're out, 0 = not in hospital, null = can't tell from the page.
    function readHospital() {
        const icon = document.querySelector('a[aria-label^="Hospital"], ul[class*="status-icons"] li[class*="icon15_"] a, ul[class*="statusIcons"] li[class*="icon15_"] a');
        if (!icon) return statusIcons() ? 0 : null;
        const t = timerIn(icon);
        return t && t > nowS() ? t : null;
    }
    // Medical cooldown: { until, max } (unix time and seconds), or null if the page doesn't show it.
    function readCooldown() {
        const icon = document.querySelector('a[aria-label^="Medical Cooldown"], a[aria-label^="Medical cooldown"]');
        if (!icon) return statusIcons() ? { until: 0, max: null } : null;
        let max = null, cur = null;
        propsFind(icon, v => {
            if (typeof v !== 'string') return undefined;
            const m = v.match(/(\d+:\d\d:\d\d)\s*\/\s*(\d+:\d\d:\d\d)/);
            if (m) { cur = hms(m[1]); max = hms(m[2]); return true; }
            return undefined;
        });
        const t = timerIn(icon);
        const until = t && t > nowS() ? t : cur != null ? nowS() + cur : null;
        return until == null ? null : { until, max };
    }

    // ─── Item counts on the page (null = not shown here) ─────────────────────
    const usedHere = {}; // items used from this page visit, which Torn's list doesn't show yet
    // Items Torn said you have none of ("don't have", "already been used"), kept across reloads as
    // { 'personal:66': { t, was } }. Cleared when the API amount changes from `was`, or after an hour.
    if (!cache.empty || typeof cache.empty !== 'object') cache.empty = {};
    const emptyKey = id => source() + ':' + id;
    function isEmpty(id) {
        const e = cache.empty[emptyKey(id)];
        if (!e) return false;
        const inv = source() === 'personal' ? cache.inv : null;
        const now = inv ? (+inv[id] || 0) : null;
        if (Date.now() - e.t > 3600e3 || (now != null && e.was != null && now !== e.was)) { delete cache.empty[emptyKey(id)]; saveCache(); return false; }
        return true;
    }
    function readCount(id) {
        if (isEmpty(id)) return 0;
        // Armoury page: its lists can be your own items (the deposit list) or the faction's, split
        // into several stacks, so they aren't read. Faction counts are unknown (treated as plenty).
        if (source() === 'faction') return apiCount(id);
        let host = document.querySelector(`li[data-item="${id}"]`);
        if (!host) {
            const mark = document.querySelector(`[data-itemid="${id}"], [data-item="${id}"], img[src*="/items/${id}/"]`);
            host = mark && mark.closest('li');
        }
        if (!host) return apiCount(id);
        let n = host.dataset.qty != null ? num(host.dataset.qty) : null;
        if (n == null) {
            const q = host.querySelector('.item-amount, .qty, [class*="qty"], [class*="amount"], [class*="quantity"]');
            const m = (q ? q.textContent : host.textContent).match(/x\s*([\d,]+)|([\d,]+)\s*x\b/i) || (q && q.textContent.match(/([\d,]+)/));
            n = m ? num(m[1] || m[2]) : null;
        }
        return n == null ? apiCount(id) : Math.max(0, n - (usedHere[id] || 0));
    }
    // Personal items from the API (faction items only come from the armoury page). Torn caches the
    // inventory for up to 15 minutes, so items used here count until the cached amount drops.
    function apiCount(id) {
        const fac = source() === 'faction';
        const inv = fac ? facInvUsable() : cache.inv;
        if (!inv) return null;
        const have = +inv[id] || 0;
        const recent = (cache.uses || []).filter(u => u.id === id && !!u.fac === fac && nowS() - u.t < (fac ? FAC_TTL_S : INV_CACHE_S) && u.was === have).length;
        return Math.max(0, have - recent);
    }
    // Faction counts only count when they were read with the key in use now.
    // Faction counts last read from the armoury's Medical list, kept for an hour.
    const FAC_TTL_S = 3600;
    const facInvUsable = () => (cache.facInv && Date.now() - (cache.facInvAt || 0) < FAC_TTL_S * 1000 ? cache.facInv : null);
    // The armoury's Medical list, when it's loaded and on screen: the faction's medical items, adding up
    // stacks of the same item and leaving out stacks loaned to someone (they have no active Use link).
    const medicalPanel = () => document.getElementById('tab=armoury&sub=medical');
    const medicalShown = () => { const p = medicalPanel(); return !!p && p.style.display !== 'none' && p.getAttribute('aria-hidden') !== 'true' && !!p.querySelector('ul.item-list'); };
    function readArmouryMedical() {
        if (!onArmoury() || !medicalShown()) return;
        const inv = {};
        for (const li of medicalPanel().querySelectorAll('ul.item-list > li')) {
            const id = +(li.querySelector('[data-itemid]') || {}).dataset?.itemid;
            if (!id || !li.querySelector('.item-action a.use.active, .item-action a[data-role="use"].active')) continue;
            inv[id] = (inv[id] || 0) + num((li.querySelector('.qty') || {}).textContent);
        }
        const same = cache.facInv && JSON.stringify(cache.facInv) === JSON.stringify(inv);
        cache.facInv = inv;
        cache.facInvAt = Date.now();
        cache.uses = (cache.uses || []).filter(u => !u.fac || (nowS() - u.t < FAC_TTL_S && (+inv[u.id] || 0) === u.was));
        if (!same) saveCache();
    }

    // ─── What's true right now ───────────────────────────────────────────────
    let pending = null; // { at, items, raw }: items used here that the sidebar may not show yet, and what it showed then
    const bonus = () => Math.max(0, Math.min(50, cache.bonus || 0));
    function state() {
        const t = nowS();
        let life = readLife();
        let hosp = readHospital();
        let cd = readCooldown();
        const fresh = cache.at && Date.now() - cache.at < 10 * 60e3;
        if (!life && fresh && cache.life) life = { ...cache.life };
        if (hosp == null && fresh && cache.hospUntil != null) hosp = cache.hospUntil > t ? cache.hospUntil : 0;
        if (!cd && fresh && cache.cdUntil != null) cd = { until: cache.cdUntil, max: null };
        // What the page (or API) says, before any guess below: a later press compares against these.
        const raw = { hosp, cd: cd ? cd.until : null, life: life ? life.cur : null };
        // Just used items here: until the sidebar changes, assume their effect (each field on its own).
        if (pending && Date.now() - pending.at < PENDING_MS) {
            const m = 1 + bonus() / 100;
            const sum = k => pending.items.reduce((a, it) => a + it[k], 0);
            if (hosp && pending.raw.hosp === hosp) hosp = hosp - sum('mins') * m * 60 > t ? hosp - sum('mins') * m * 60 : 0;
            if (cd && pending.raw.cd === cd.until) cd = { ...cd, until: Math.max(t, cd.until) + sum('cd') * 60 };
            if (life && pending.raw.life === life.cur) life = { ...life, cur: Math.min(life.max, Math.round(life.cur + life.max * sum('life') * m / 100)) };
        } else pending = null;
        const cdMax = (cd && cd.max) || (BASE_CD_MAX_MIN + (cache.cdExtraMin || 0)) * 60;
        return {
            life,
            hospLeft: hosp == null ? null : Math.max(0, hosp - t),
            cdLeft: cd ? Math.max(0, cd.until - t) : null,
            cdMax,
            raw,
        };
    }

    // The items you can use here, with this player's effectiveness.
    function usable() {
        const m = 1 + bonus() / 100;
        return ITEMS.map(it => {
            if (it.key === 'blood') return bloodBag(it, m);
            if (S[it.key] === false) return null;
            const count = readCount(it.id);
            if (count === 0) return null;
            return { ...it, count, mins: it.mins * m, life: it.life * m };
        }).filter(Boolean);
    }
    // The blood bag to use: any type your blood can take that you have, your own type first,
    // then whichever you have most of. Counts unknown: only your own type.
    // Your own blood type first. With "other compatible blood bags" on (the same for your own items and
    // the faction's), any type your blood can take, whichever you have most of, once your own runs out.
    // Counts unknown: your own type only.
    function bloodBag(it, m) {
        const ok = BLOOD_OK[S.blood];
        if (!ok) return null;
        const types = S.bloodAny ? ok : [S.blood];
        const have = types.map(t => ({ t, id: BLOOD_IDS[t], count: readCount(BLOOD_IDS[t]) }));
        const own = have[0];
        let pick, total = own.count;
        if (own.count == null) pick = own;
        else {
            const owned = have.filter(b => b.count != null && b.count > 0);
            if (!owned.length) return null;
            pick = owned.find(b => b.t === S.blood) || owned.sort((a, b) => b.count - a.count)[0];
            total = owned.reduce((a, b) => a + b.count, 0); // the plan can use all of them
        }
        return { ...it, id: pick.id, count: total, shown: pick.count, name: `Blood Bag : ${pick.t}`, short: pick.t === S.blood ? 'Blood Bag' : `Blood Bag ${pick.t}`, mins: it.mins * m, life: it.life * m };
    }

    // ─── Planning: the mix of items that reaches the target with the least cooldown ─
    // items: [{ value, cd, count|null }], target in the same units as value.
    // Tries every count of each bigger item and fills the rest with the smallest one.
    // `full` (optional, ≥ target): when two mixes cost the same, prefer the one that gets closer to it.
    function cheapest(items, target, full = target) {
        if (target <= 0 || !items.length) return null;
        const list = [...items].sort((a, b) => b.value - a.value);
        const cap = it => Math.min(it.count == null ? Infinity : it.count, Math.ceil(target / it.value));
        let best = null, tries = 0;
        const counts = new Array(list.length).fill(0);
        const consider = () => {
            let got = 0, cost = 0, n = 0;
            for (let i = 0; i < list.length; i++) { got += counts[i] * list[i].value; cost += counts[i] * list[i].cd; n += counts[i]; }
            if (got + 1e-9 < target) return;
            const waste = got - target, gap = Math.max(0, full - got);
            if (!best || cost < best.cost || (cost === best.cost && (gap < best.gap - 1e-9 || (Math.abs(gap - best.gap) < 1e-9 && (n < best.n || (n === best.n && waste < best.waste))))))
                best = { cost, n, waste, gap, counts: counts.slice() };
        };
        const go = i => {
            if (++tries > 300000) return;
            if (i === list.length - 1) {
                let have = 0;
                for (let j = 0; j < i; j++) have += counts[j] * list[j].value;
                const need = Math.max(0, Math.ceil((target - have) / list[i].value - 1e-9));
                if (need > cap(list[i]) && list[i].count != null) return;
                counts[i] = need;
                consider();
                counts[i] = 0;
                return;
            }
            const c = cap(list[i]);
            for (let k = 0; k <= c; k++) { counts[i] = k; go(i + 1); }
            counts[i] = 0;
        };
        go(0);
        if (!best) return null;
        const uses = [];
        list.forEach((it, i) => { for (let k = 0; k < best.counts[i]; k++) uses.push(it); });
        return { uses, cost: best.cost }; // biggest item first
    }
    function plan(kind, st) {
        const items = usable();
        let target;
        let full;
        if (kind === 'heal') {
            if (!st.life) return { why: 'life unknown' };
            full = (st.life.max - st.life.cur) / st.life.max * 100;
            if (full <= 0) return { why: 'full life' };
            // "Good enough" setting: stop up to healSlack % short of full life when that saves cooldown.
            const slack = Math.max(0, +S.healSlack || 0);
            if (full <= slack + 1e-9) return { why: 'good enough' };
            target = full - slack;
        } else {
            if (st.hospLeft == null) return { why: 'hospital time unknown' };
            target = st.hospLeft / 60;
            if (target <= 0) return { why: 'not in hospital' };
        }
        const valOf = it => ({ ...it, value: kind === 'heal' ? it.life : it.mins });
        // What you'd still need, as a mix of the items you've turned on (as if you had plenty).
        const missingFor = short => {
            const m = 1 + bonus() / 100;
            const kinds = ITEMS.filter(it => (it.key === 'blood' ? !!BLOOD_OK[S.blood] : S[it.key] !== false))
                .map(it => valOf({ ...it, count: null, mins: it.mins * m, life: it.life * m }));
            return kinds.length ? cheapest(kinds, short) : null;
        };
        if (!items.length) {
            const anyOn = ITEMS.some(it => (it.key === 'blood' ? !!BLOOD_OK[S.blood] : S[it.key] !== false));
            return { why: anyOn ? 'no items' : 'no items turned on', short: anyOn ? target : 0, missing: anyOn ? missingFor(target) : null };
        }
        const vals = items.map(valOf);
        let p = cheapest(vals, target, full);
        // Not enough to reach the target: use everything you have, biggest first, and say what's left.
        if (!p) {
            const uses = [];
            vals.sort((a, b) => b.value - a.value).forEach(it => { for (let k = 0; k < it.count; k++) uses.push(it); });
            const got = uses.reduce((a, it) => a + it.value, 0);
            p = { uses, cost: uses.reduce((a, it) => a + it.cd, 0), short: target - got };
            p.missing = missingFor(p.short);
        }
        // How many of these fit in the medical cooldown you have left (an item can be used while you're under the maximum).
        let cd = st.cdLeft || 0, fit = 0;
        for (const it of p.uses) { if (cd >= st.cdMax) break; cd += it.cd * 60; fit++; }
        p.allIn = 0;
        if (kind === 'heal') p.endPct = Math.min(100, 100 - full + p.uses.reduce((a, it) => a + it.value, 0));
        // The cooldown limit holds items back: play it out over time instead. While you wait for the
        // cooldown to drop under the maximum, hospital time keeps running down and life regenerates
        // (5% at every :00/:05/:10… of the clock, more with perks), so later items may not be needed.
        if (fit < p.uses.length) {
            const t0 = nowS(), regen = regenPct();
            const gain = (a, b) => (kind === 'out' ? (b - a) / 60 : regen * (Math.floor((t0 + b) / 300) - Math.floor((t0 + a) / 300)));
            const pool = vals.map(v => ({ ...v }));
            let t = 0, c = st.cdLeft || 0, need = target, gained = 0, last = 0;
            const uses = [];
            fit = 0;
            for (let i = 0; i < 80 && need > 1e-9; i++) {
                if (c >= st.cdMax) {
                    const w = c - st.cdMax + 1, g = gain(t, t + w);
                    need -= g; gained += g; t += w; c = st.cdMax - 1;
                    if (need <= 1e-9) break;
                }
                const avail = pool.filter(v => v.count == null || v.count > 0);
                if (!avail.length) break;
                const q = cheapest(avail, need, kind === 'heal' ? need + (full - target) : need);
                const it = q ? q.uses[0] : avail.sort((a, b) => b.value - a.value)[0];
                uses.push(it);
                if (it.count != null) it.count--;
                need -= it.value; c += it.cd * 60; last = t;
                if (t === 0) fit++;
            }
            if (!uses.length) {
                // Waiting does it: out of hospital (or healed enough) before the cooldown allows an item.
                return { why: kind === 'out' ? 'out first' : 'healed first', waitFor: t };
            }
            const q = { uses, cost: uses.reduce((a, it) => a + it.cd, 0), allIn: last };
            if (need > 1e-9) { q.short = need; q.missing = missingFor(need); }
            if (kind === 'heal') q.endPct = Math.min(100, 100 - full + uses.reduce((a, it) => a + it.value, 0) + gained);
            // The button shows the real count of the next item (the plan above counted its copies down).
            return { ...q, fit, next: vals.find(v => v.id === uses[0].id) || uses[0] };
        }
        return { ...p, fit, next: p.uses[0] };
    }
    // Life regenerated at each 5-minute tick, in % of maximum life. Base 5%; the book doubles the base
    // (not the other perks), and faction, company and property perks add points per tick.
    const regenPct = () => 5 * (1 + (cache.regenRel || 0) / 100) + (cache.regenFlat || 0);
    function itemList(uses) {
        const n = new Map();
        for (const it of uses) n.set(it.short, (n.get(it.short) || 0) + 1);
        return [...n].map(([k, c]) => `${c}× ${k}`).join(' + ');
    }
    function summary(p) {
        if (!p.uses || !p.uses.length) return '';
        const to = p.endPct != null && p.endPct < 99.5 && !(p.short > 0) ? ` · to ${Math.floor(p.endPct)}%` : '';
        return itemList(p.uses) + to + ` · +${mins(p.cost)} CD`;
    }
    // "Missing 20m · needs 1 FAK" / "Missing 25% · needs Morphine + FAK"
    function missingText(kind, p) {
        if (!(p.short > 0)) return '';
        const amount = kind === 'heal' ? `${Math.ceil(p.short)}%` : mins(Math.ceil(p.short - 1e-6));
        return `Missing ${amount}` + (p.missing ? ` · needs ${itemList(p.missing.uses)}` : '');
    }

    // ─── Torn API (automatic calls allowed: api.torn.com only) ───────────────
    let fetching = false;
    async function fetchApi(force) {
        const key = apiKey();
        if (fetching || !key || key === keyBlocked || document.hidden || !bar || !bar.isConnected) return;
        if (!force && Date.now() - cache.at < API_EVERY_MS - 5e3) return;
        fetching = true;
        try {
            const res = await fetch(`https://api.torn.com/user/?selections=perks,cooldowns,bars,profile&key=${encodeURIComponent(key)}&comment=FatFrogMedical`, { credentials: 'omit' });
            const d = await res.json();
            if (d.error) {
                if (d.error.code === 2 || d.error.code === 16) keyBlocked = key;
                throw new Error(d.error.code === 2 ? 'Torn says the key is not correct.' : d.error.code === 16 ? 'the key\'s access level is too low (needs Minimal).' : `Torn API error ${d.error.code}: ${d.error.error}`);
            }
            let b = 0, extra = 0, regenRel = 0, regenFlat = 0;
            const found = [];
            for (const [k, list] of Object.entries(d)) {
                if (!/_perks$/.test(k) || !Array.isArray(list)) continue;
                for (const p of list) {
                    // Life regeneration, all measured against the 5% base (pawl, 15 Dec):
                    //  book "Doubles life regeneration" → +100% of base (+5 points); everything else adds points per tick:
                    //  faction Fortitude ("+ 1.0% life regeneration"), company (Fitness Center, Meat Warehouse +3,
                    //  Restaurant +2) and property (Medical Facility +1).
                    if (typeof p === 'string' && /regenerat/i.test(p) && /life/i.test(p)) {
                        const m = p.match(/([\d.]+)\s*%/);
                        if (/doubl/i.test(p)) regenRel += 100;
                        else if (m) regenFlat += parseFloat(m[1]);
                        else continue;
                        found.push(p.replace(/^[\s+-]+/, '').trim());
                        continue;
                    }
                    if (typeof p !== 'string' || !/medical/i.test(p)) continue;
                    found.push(p.replace(/^[\s+-]+/, '').trim());
                    if (/effectiveness/i.test(p)) { const m = p.match(/([\d.]+)\s*%/); if (m) b += parseFloat(m[1]); }
                    else if (/cooldown/i.test(p) && /(max|limit|capacity)/i.test(p)) {
                        const h = p.match(/([\d.]+)\s*hours?/i), m = p.match(/([\d.]+)\s*min/i);
                        extra += h ? parseFloat(h[1]) * 60 : m ? parseFloat(m[1]) : 0;
                    }
                }
            }
            const t = nowS();
            Object.assign(cache, {
                bonus: b, cdExtraMin: extra, regenRel, regenFlat, perks: found, at: Date.now(),
                life: d.life && d.life.maximum ? { cur: +d.life.current, max: +d.life.maximum } : cache.life,
                hospUntil: d.status ? (/hospital/i.test(d.status.state || '') ? +d.status.until || 0 : 0) : cache.hospUntil,
                cdUntil: d.cooldowns && d.cooldowns.medical != null ? t + +d.cooldowns.medical : cache.cdUntil,
            });
            if (force || Date.now() - (cache.invAt || 0) > INV_EVERY_MS) await fetchInventory(key);
            apiError = '';
            saveCache();
        } catch (e) {
            apiError = (e && e.message) || 'the Torn API could not be reached.';
        } finally {
            fetching = false;
            refresh();
        }
    }

    // Your medical items (API v2, Minimal key). The reply's exact shape is read loosely: any list of
    // objects with an id and an amount (or quantity).
    // Any list of objects with an id and an amount (or quantity); stacks of the same item are added up.
    function readInv(d) {
        const inv = {};
        const walk = v => {
            if (Array.isArray(v)) return v.forEach(walk);
            if (!v || typeof v !== 'object') return;
            const id = +(v.id ?? v.item_id ?? v.ID);
            const n = v.amount ?? v.quantity ?? v.qty;
            if (id && n != null && !isNaN(+n)) inv[id] = (inv[id] || 0) + +n;
            else Object.values(v).forEach(walk);
        };
        walk(d);
        return inv;
    }
    async function fetchInventory(key) {
        const res = await fetch(`https://api.torn.com/v2/user/inventory?cat=Medical&limit=250&key=${encodeURIComponent(key)}&comment=FatFrogMedical`, { credentials: 'omit' });
        const d = await res.json();
        if (d.error) throw new Error(`inventory: Torn API error ${d.error.code}: ${d.error.error}`);
        const inv = readInv(d);
        cache.inv = inv;
        cache.invAt = Date.now();
        cache.uses = (cache.uses || []).filter(u => u.fac || (nowS() - u.t < INV_CACHE_S && (+inv[u.id] || 0) === u.was));
    }

    // ─── Using an item: one press, one request ───────────────────────────────
    let busy = false;
    let lastMsg = '', lastErr = false, msgTimer = 0;
    function rfcv() {
        try { if (typeof window.getRFC === 'function') return window.getRFC(); } catch (e) { /* fall through */ }
        const m = document.cookie.match(/(?:^|;\s*)rfc_v=([^;]+)/);
        return m ? m[1] : '';
    }
    function status(text, isErr = false) {
        lastMsg = text;
        lastErr = isErr;
        clearTimeout(msgTimer);
        if (text && !busy) msgTimer = setTimeout(() => status(''), 10e3);
        if (ui.status) { ui.status.textContent = text; ui.status.classList.toggle('ffm-err', isErr); }
    }

    async function use(kind) {
        if (busy) return;
        // No key: with Lily Pad, its shared key is the only one used, so open Lily Pad; without it, the key box in Settings.
        if (!apiKey()) {
            if (hub.installed()) return hub.open();
            hub.openSettings('main');
            const k = document.querySelector('.ffm-keybox');
            if (k && k.scrollIntoView) k.scrollIntoView({ block: 'start' });
            return;
        }
        const st = state();
        const p = plan(kind, st);
        if (!p.next || (st.cdLeft || 0) >= st.cdMax) return;
        const it = p.next;
        busy = true;
        status(`Using ${it.name}…`);
        refresh();
        try {
            const body = new URLSearchParams({ step: 'useItem', itemID: String(it.id) });
            if (source() === 'faction') body.set('fac', '1');
            const res = await fetch(`/item.php?rfcv=${encodeURIComponent(rfcv())}`, {
                method: 'POST', body, credentials: 'same-origin',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest' },
            });
            const text = await res.text();
            let data;
            try { data = JSON.parse(text); } catch (e) { data = { text }; }
            const msg = plain(data.text || data.msg || data.message || data.error || '') || (res.ok ? 'Torn sent an empty reply.' : `Torn replied with error ${res.status}.`);
            const failed = !res.ok || data.success === false || data.error ||
                /(can't|cannot|can not|not enough|don't have|do not have|unable|too high|must wait|not allowed|no permission|invalid)/i.test(msg);
            // None left (or none you can see): treat it as empty and ask the API again straight away.
            if (/(don't|do not) have|already been used|no longer (have|available)/i.test(msg)) {
                cache.empty[emptyKey(it.id)] = { t: Date.now(), was: source() === 'personal' && cache.inv ? (+cache.inv[it.id] || 0) : null };
                saveCache();
                setTimeout(() => fetchApi(true), 300);
            }
            if (!failed) {
                usedHere[it.id] = (usedHere[it.id] || 0) + 1;
                const inv = source() === 'faction' ? facInvUsable() : cache.inv;
                if (inv) { cache.uses.push({ id: it.id, t: nowS(), was: +inv[it.id] || 0, fac: source() === 'faction' }); saveCache(); }
                const base = ITEMS.find(x => x.key === it.key); // unboosted figures; the bonus is applied in state()
                const same = pending && ['hosp', 'cd', 'life'].every(k => pending.raw[k] === st.raw[k]);
                pending = same ? { ...pending, at: Date.now(), items: [...pending.items, base] } : { at: Date.now(), items: [base], raw: st.raw };
                setTimeout(() => fetchApi(true), 5e3);
            }
            // Torn's own message isn't shown when it worked (the bar already shows the new figures);
            // only a failure gets a short line, so it isn't silent.
            status(failed ? msg.slice(0, 200) : '', !!failed);
        } catch (e) {
            status('Torn could not be reached. Try again.', true);
        } finally {
            busy = false;
            refresh();
            if (lastMsg) { clearTimeout(msgTimer); msgTimer = setTimeout(() => status(''), 10e3); }
        }
    }

    // ─── The bar ─────────────────────────────────────────────────────────────
    //   ┌──────────────┬──────┬──────────────┐
    //   │              │ life │              │
    //   │  Full Heal   ├──────┤   Med Out    │
    //   │              │ Set. │              │
    //   ├──────────────┼──────┼──────────────┤
    //   │ items needed │  CD  │ items needed │
    //   └──────────────┴──────┴──────────────┘
    let bar = null;
    let ui = {};
    function bigButton(cls, kind) {
        const b = el('button', 'ffm-go ' + cls);
        b.type = 'button';
        b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); use(kind); });
        b.addEventListener('keydown', e => { if (e.repeat) e.preventDefault(); });
        const head = el('b'), sub = el('span', 'ffm-sub');
        b.append(head, sub);
        return { b, head, sub };
    }
    function buildBar() {
        bar = el('div', 'ffm');
        const grid = el('div', 'ffm-grid');
        const heal = bigButton('ffm-heal', 'heal');
        const out = bigButton('ffm-out', 'out');
        const life = el('button', 'ffm-life');
        life.type = 'button';
        life.setAttribute('aria-label', 'Life: tap to switch between % and numbers');
        life.addEventListener('click', () => save({ lifeAs: S.lifeAs === 'pct' ? 'num' : 'pct' }));
        const set = el('button', 'ffm-set', 'Settings');
        set.type = 'button';
        set.addEventListener('click', () => hub.openSettings('main'));
        const healNeed = el('div', 'ffm-need ffm-need-heal');
        const cd = el('div', 'ffm-cd');
        const outNeed = el('div', 'ffm-need ffm-need-out');
        grid.append(heal.b, life, set, out.b, healNeed, cd, outNeed);
        const st = el('div', 'ffm-status');
        // Armoury only, when the Medical list isn't on screen: one press clicks Torn's own Medical tab
        // link, so the list loads and its counts can be read.
        const check = el('button', 'ffm-check', 'Check item counts');
        check.type = 'button';
        check.addEventListener('click', e => {
            e.preventDefault();
            // Torn shows the armoury sections as a dropdown ("Manage Armories and Deposit to Faction") on
            // phones and as a row of tabs on desktop: use whichever is on screen, once.
            const pick = document.getElementById('armour-nav-list');
            const tab = document.querySelector('a[href="#tab=armoury&sub=medical"]');
            const visible = n => !!n && !!(n.offsetWidth || n.offsetHeight || n.getClientRects().length);
            const dropShown = pick && (visible(pick) || visible(pick.parentElement));
            if (dropShown) {
                pick.value = 'medical';
                if (window.jQuery) window.jQuery(pick).trigger('change');
                else pick.dispatchEvent(new Event('change', { bubbles: true }));
            } else if (tab) tab.click();
            else location.hash = '#/tab=armoury&start=0&sub=medical';
        });
        bar.append(grid, check, st);
        ui = { heal, out, life, healNeed, cd, outNeed, check, status: st };
        status(lastMsg, lastErr);
    }
    function ensureBar() {
        const want = (onItems() && S.barItems !== false) || (onArmoury() && S.barArmoury !== false);
        if (!want) { if (bar) bar.remove(); return false; }
        if (bar && bar.isConnected) return true;
        const title = document.querySelector('.content-title');
        if (!title) return false;
        if (!bar) buildBar();
        const next = title.nextElementSibling;
        (next && next.matches('hr') ? next : title).after(bar);
        return true;
    }

    function drawButton(btn, kind, p, st, cdFull) {
        const label = kind === 'heal' ? 'Full Heal' : 'Med Out';
        let sub = '', ok = false;
        if (!apiKey()) { sub = hub.installed() ? 'add a key in Lily Pad' : 'add an API key'; ok = true; }
        else if (busy) sub = 'using…';
        else if (p.why === 'full life') sub = 'full life';
        else if (p.why === 'out first') sub = `out in ${dur(st.hospLeft)}, before cooldown allows`;
        else if (p.why === 'healed first') sub = `regen first · ~${mins(Math.max(1, Math.ceil(p.waitFor / 60)))}`;
        else if (p.why === 'good enough') sub = `good enough (${Math.floor(st.life.cur / st.life.max * 100)}%)`;
        else if (p.why === 'not in hospital') sub = 'not in hospital';
        else if (p.why) sub = p.why;
        else if (cdFull) sub = `cooldown full · ${dur(st.cdLeft - st.cdMax + 1)}`;
        else {
            ok = true;
            sub = (kind === 'out' ? dur(st.hospLeft) + ' · ' : '') + p.next.short + ((p.next.shown ?? p.next.count) != null ? ` (${p.next.shown ?? p.next.count})` : '');
        }
        btn.head.textContent = label;
        btn.sub.textContent = sub;
        btn.b.disabled = busy || !ok;
        btn.b.classList.toggle('ffm-ready', ok && !busy && !!apiKey());
        btn.b.classList.toggle('ffm-key', !apiKey());
        // Hazard stripes: not enough items to finish the job (or none at all).
        btn.b.classList.toggle('ffm-short', !!apiKey() && ok && p.short > 0);
        btn.b.setAttribute('aria-label', `${label}: ${sub}`);
    }

    function refresh() {
        if (!ensureBar()) return;
        readArmouryMedical();
        ui.check.style.display = onArmoury() && S.checkBtn !== false && !medicalShown() ? '' : 'none';
        if (ui.check.style.display === '') {
            const at = facInvUsable() ? cache.facInvAt : 0;
            ui.check.textContent = at ? `Check item counts · last read ${Math.max(1, Math.round((Date.now() - at) / 60e3))}m ago` : 'Check item counts';
        }
        const st = state();
        const cdFull = (st.cdLeft || 0) >= st.cdMax;
        const heal = plan('heal', st), out = plan('out', st);
        drawButton(ui.heal, 'heal', heal, st, cdFull);
        drawButton(ui.out, 'out', out, st, cdFull);

        if (st.life) ui.life.textContent = S.lifeAs === 'num' ? `${hub.number(st.life.cur)}/${hub.number(st.life.max)}` : `${Math.floor(st.life.cur / st.life.max * 100)}%`;
        else ui.life.textContent = '–';
        // Life fills the cell like the cooldown does: green from 70%, yellow from 35%, red below.
        if (st.life) {
            const pct = Math.max(0, Math.min(1, st.life.cur / st.life.max));
            ui.life.className = 'ffm-life ffm-cd-' + (pct >= 0.7 ? 'green' : pct >= 0.35 ? 'yellow' : 'red');
            ui.life.style.setProperty('--ffm-used', (pct * 100).toFixed(1) + '%');
        } else ui.life.className = 'ffm-life';

        const need = (box, p, kind) => {
            let t = summary(p);
            if (!t && p.why === 'no items turned on') t = 'turn items on in settings';
            if (p.why === 'out first') t = 'No item needed: you\'re out before your cooldown allows one';
            if (p.why === 'healed first') t = `No item needed: regeneration gets you there in ~${mins(Math.max(1, Math.ceil(p.waitFor / 60)))}, before your cooldown allows one`;
            box.textContent = t || (p.short > 0 ? '' : '–');
            box.classList.remove('ffm-warn');
            // Cooldown limit: "1 now · all 3 in ~28m" / "cooldown full · all 3 in ~1h 05m"
            if (p.uses && p.uses.length && p.fit < p.uses.length) {
                const all = p.uses.length, when = mins(Math.max(1, Math.ceil(p.allIn / 60)));
                box.append(el('span', 'ffm-miss', all === 1 ? `Cooldown full · usable in ~${when}`
                    : (p.fit ? `Cooldown limit: ${p.fit} now` : 'Cooldown full') + ` · all ${all} in ~${when}`));
            }
            const miss = missingText(kind, p);
            if (miss) box.append(el('span', 'ffm-miss', miss));
        };
        need(ui.healNeed, heal, 'heal');
        need(ui.outNeed, out, 'out');
        // Cooldown used of the maximum: green under half, yellow to 80%, red above (and when full).
        ui.cd.textContent = '';
        if (st.cdLeft == null) ui.cd.textContent = 'CD –';
        else {
            const used = Math.min(1, st.cdLeft / st.cdMax);
            const tone = cdFull || used >= 0.8 ? 'red' : used >= 0.5 ? 'yellow' : 'green';
            ui.cd.append(el('b', null, clock(st.cdLeft)), el('span', 'ffm-cdmax', '/ ' + mins(Math.round(st.cdMax / 60))));
            ui.cd.className = 'ffm-cd ffm-cd-' + tone;
            ui.cd.style.setProperty('--ffm-used', (used * 100).toFixed(1) + '%');
        }
        ui.cd.setAttribute('aria-label', st.cdLeft == null ? 'Medical cooldown unknown' : `Medical cooldown ${clock(st.cdLeft)} of ${mins(Math.round(st.cdMax / 60))} maximum`);
        if (!apiKey() && !lastMsg) {
            ui.status.textContent = hub.installed() ? 'Fat Frog Medical needs a Minimal API key: add one in Lily Pad.' : 'Fat Frog Medical needs a Minimal API key: add one in Settings.';
            ui.status.classList.add('ffm-err');
        } else if (apiError && !lastMsg) { ui.status.textContent = 'API: ' + apiError; ui.status.classList.add('ffm-err'); }
        else if (!lastMsg) ui.status.textContent = '';
    }

    // ─── Settings ────────────────────────────────────────────────────────────
    function renderSettings(tab, box) {
        const ui2 = hub.ui;
        const draw = () => { box.textContent = ''; fill(); };
        const set = patch => { save(patch); draw(); };
        const fill = () => {
            box.append(
                ui2.group('Items to use'),
                ui2.note('The buttons pick the mix of these that needs the least medical cooldown, and use the biggest one first.'),
                ui2.toggle({ label: 'Small First Aid Kit', hint: '20 min hospital · 5% life · 10 min cooldown', value: S.sfak, onChange: v => save({ sfak: v }) }),
                ui2.toggle({ label: 'First Aid Kit', hint: '40 min · 10% · 15 min', value: S.fak, onChange: v => save({ fak: v }) }),
                ui2.toggle({ label: 'Morphine', hint: '70 min · 15% · 20 min', value: S.morphine, onChange: v => save({ morphine: v }) }),
                ui2.select({ label: 'Your blood type', hint: 'Blood bags: 120 min · 30% · 30 min (needs Intravenous Therapy). Torn\'s API doesn\'t give your blood type, so set it here: the wrong bag puts you in hospital for 90 minutes.',
                    options: [['off', 'Don\'t use blood bags'], ...Object.keys(BLOOD_OK).map(t => [t, t])], value: S.blood, onChange: v => set({ blood: v }) }),
                ui2.toggle({ label: 'Also use other compatible blood bags', hint: bloodHint(),
                    value: !!S.bloodAny, onChange: v => set({ bloodAny: v }) }),
                ui2.group('Full Heal'),
                ui2.number({ label: 'Good enough within', hint: '0 = always heal to 100%. For example 5: Full Heal may stop at 95% or more when that saves medical cooldown, and does nothing once you\'re at 95%+.',
                    min: 0, max: 30, value: S.healSlack, suffix: '% of full', onChange: v => set({ healSlack: v == null ? 0 : Math.max(0, Math.min(30, Math.round(v))) }) }),
                ui2.group('Bar'),
                ui2.toggle({ label: 'Show on the Items page', value: S.barItems !== false, onChange: v => save({ barItems: v }) }),
                ui2.toggle({ label: 'Show on the Faction Armoury', value: S.barArmoury !== false, onChange: v => save({ barArmoury: v }) }),
                ui2.toggle({ label: '"Check item counts" button on the armoury', hint: 'Shown when the Medical list isn\'t open: opens it so the faction\'s counts can be read. Without counts, the buttons use the best items as if the faction has plenty.',
                    value: S.checkBtn !== false, onChange: v => save({ checkBtn: v }) }),
                ui2.choice({ label: 'Show life as', hint: 'You can also tap the life figure on the bar.', options: [['pct', '%'], ['num', 'Numbers']], value: S.lifeAs, onChange: v => save({ lifeAs: v }) }),
                ui2.group('Medical item effectiveness'),
            );
            if (cache.bonus != null) {
                box.append(ui2.note(`+${bonus()}% from your education and faction perks.`));
                if (cache.perks.length) box.append(ui2.note('Medical perks found: ' + cache.perks.join(' · ')));
            } else box.append(ui2.note(apiKey() ? 'Not read yet.' : 'Read from your perks once an API key is added.'));
            {
                const parts = [];
                if (cache.regenRel) parts.push(`+${+(5 * cache.regenRel / 100).toFixed(2)}% from the book`);
                if (cache.regenFlat) parts.push(`+${+cache.regenFlat.toFixed(2)}% from faction, company and property perks`);
                box.append(ui2.note(`Life regeneration: ${+regenPct().toFixed(2)}% every 5 minutes (5% base${parts.length ? ', ' + parts.join(', ') : ''}). Used when the cooldown limit makes you wait.`));
            }
            // With Lily Pad, its shared key is the only one used and its own page shows the key status and
            // Details, so there's no key section here.
            if (!hub.installed()) {
                const keyBox = el('div', 'ffm-keybox');
                box.append(keyBox);
                renderKey(keyBox);
            }
        };
        fill();
    }

    // The blood bag order, said once (under the "compatible blood bags" switch), for your blood type.
    function bloodHint() {
        const tail = ' Applies to your items and the faction\'s.';
        const ok = BLOOD_OK[S.blood];
        if (!ok) return 'Your own type is always used first; when it runs out, any type your blood can take, whichever there\'s most of.' + tail;
        const others = ok.filter(t => t !== S.blood);
        if (!others.length) return `Your type (${S.blood}) can only take ${S.blood}, so this makes no difference.`;
        return `${S.blood} first; when it runs out, ${others.join(', ')}, whichever there\'s most of.` + tail;
    }

    // The API key section (without Lily Pad only): own key box, Details and the Torn API terms link.
    function renderKey(box) {
        const ui2 = hub.ui;
        const draw = message => {
            box.textContent = '';
            box.append(ui2.group('API key (needed)'));
            {
                box.append(ui2.text({ label: 'API key', hint: 'Without Lily Pad, this script keeps its own key.', value: ownKey(), placeholder: '16-character key (Minimal)', password: true, onChange: v => {
                    v = v.trim();
                    if (v && !/^[A-Za-z0-9]{16}$/.test(v)) return draw('Not saved: an API key is 16 letters and numbers.');
                    try { localStorage.setItem(OWN_KEY, JSON.stringify(v)); } catch (e) { /* ignore */ }
                    keyBlocked = ''; apiError = ''; cache.at = 0; cache.invAt = 0;
                    draw(v ? 'Saved.' : 'Removed.');
                    fetchApi(true);
                } }));
            }
            if (message) box.append(ui2.note(message));
            if (apiError) box.append(ui2.note('Last API problem: ' + apiError));
            // Where it works, what the key is for and the ToS, right under the key box (Lily Pad's own Details
            // tab shows these when it's installed, and then this section isn't drawn at all).
            {
                hub.renderDetails(box);
                const tos = el('a', null, 'Torn API terms');
                tos.href = 'https://www.torn.com/api.html';
                tos.target = '_blank';
                tos.rel = 'noopener';
                const n = ui2.note('The key is only sent to api.torn.com. ');
                n.append(tos);
                box.append(n);
            }
        };
        draw('');
    }

    // ─── Styles ──────────────────────────────────────────────────────────────
    const style = el('style');
    style.textContent = `
        .ffm { margin: 8px 0; padding: 8px; border: 1px solid #4a4a4a; border-radius: 6px; background: #262626; color: #e6e6e6; font: 12px/1.3 Arial, sans-serif; clear: both; }
        .ffm *, .ffm *::before { box-sizing: border-box; }
        .ffm-grid { display: grid; grid-template-columns: minmax(0, 45fr) minmax(66px, 10fr) minmax(0, 45fr); grid-template-rows: 24px 24px auto; gap: 4px 6px; }
        .ffm-go { grid-row: 1 / 3; display: flex; flex-direction: column; align-items: center; justify-content: center; min-width: 0; padding: 2px 8px; border: 1px solid #555; border-radius: 6px; background: #3a3a3a; color: #aaa; cursor: default; font: 12px Arial, sans-serif; }
        .ffm-go b { font-size: 15px; letter-spacing: .03em; line-height: 1.1; }
        .ffm-sub { font-size: 11px; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .ffm-heal { grid-column: 1; }
        .ffm-out { grid-column: 3; }
        .ffm-go.ffm-ready { cursor: pointer; border-color: transparent; }
        .ffm-heal.ffm-ready { background: #4CC261; color: #10241A; }
        .ffm-out.ffm-ready { background: #e0585c; color: #2a0607; }
        .ffm-go.ffm-ready:hover { filter: brightness(1.08); }
        .ffm-go.ffm-key { cursor: pointer; color: #ddd; border-color: #777; }
        /* Not enough items: hazard stripes over the button's own colour, amber edge. */
        .ffm-go.ffm-short { border-color: #f0b44c; background-image: repeating-linear-gradient(-45deg, rgba(0,0,0,.22) 0 7px, transparent 7px 14px); }
        .ffm-go.ffm-short b, .ffm-go.ffm-short .ffm-sub { text-shadow: 0 0 3px rgba(255,255,255,.35); }
        .ffm-miss { display: block; color: #f0b44c; font-weight: 700; }
        .ffm-life, .ffm-set { grid-column: 2; min-width: 0; padding: 0 4px; border: 1px solid #555; border-radius: 4px; background: #333; color: #eee; font: 700 12px Arial, sans-serif; cursor: pointer; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .ffm-life { grid-row: 1; }
        .ffm-life[class*="ffm-cd-"] { background: linear-gradient(to right, var(--ffm-fill, #555) var(--ffm-used, 0%), #2e2e2e var(--ffm-used, 0%)); }
        .ffm-set { grid-row: 2; font-weight: 400; font-size: 11px; color: #ccc; }
        .ffm-set:hover { background: #3d3d3d; }
        .ffm-life:hover { filter: brightness(1.15); }
        .ffm-need, .ffm-cd { grid-row: 3; min-width: 0; font-size: 11px; color: #b8b8b8; text-align: center; }
        .ffm-need-heal { grid-column: 1; }
        .ffm-cd { grid-column: 2; align-self: start; padding: 2px 4px; border-radius: 4px; color: #ddd; white-space: nowrap; line-height: 1.25;
            background: linear-gradient(to right, var(--ffm-fill, #555) var(--ffm-used, 0%), #2e2e2e var(--ffm-used, 0%)); }
        .ffm-cd b { display: block; font-size: 12px; }
        .ffm-cdmax { display: block; font-size: 10px; opacity: .8; }
        .ffm-cd-green { --ffm-fill: rgba(76,194,97,.35); color: #a6e6b2; }
        .ffm-cd-yellow { --ffm-fill: rgba(240,180,76,.4); color: #f6cf85; }
        .ffm-cd-red { --ffm-fill: rgba(224,88,92,.45); color: #ffb3b5; }
        .ffm-need-out { grid-column: 3; }
        .ffm-warn { color: #f0b44c !important; }
        .ffm-check { display: block; width: 100%; margin-top: 6px; padding: 4px 8px; border: 1px dashed #666; border-radius: 4px; background: #2e2e2e; color: #ccc; font: 12px Arial, sans-serif; cursor: pointer; }
        .ffm-check:hover { background: #363636; color: #fff; }
        .ffm-keybox { display: flex; flex-direction: column; gap: 8px; scroll-margin-top: 70px; } /* clear of the pop-up's sticky header when scrolled to */
        .ffm-status { margin-top: 6px; color: #c9c9c9; font-size: 12px; }
        .ffm-status:empty { display: none; }
        .ffm-status.ffm-err { color: #ff8a8d; }
    `;
    document.head.appendChild(style);

    // ─── Start ───────────────────────────────────────────────────────────────
    // The page watcher and timers only redraw this script's bar; they never send anything to Torn.
    let timer = null;
    new MutationObserver(muts => {
        if (timer || muts.every(m => bar && bar.contains(m.target))) return;
        timer = setTimeout(() => { timer = null; refresh(); }, 150);
    }).observe(document.body, { childList: true, subtree: true });
    window.addEventListener('hashchange', () => { refresh(); fetchApi(); });
    setInterval(() => { if (!document.hidden) refresh(); }, 1000);          // countdowns
    setInterval(() => { if (!document.hidden) fetchApi(); }, API_EVERY_MS); // api.torn.com only
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { refresh(); fetchApi(); } });
    refresh();
    fetchApi();
})();
