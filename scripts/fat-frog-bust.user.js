// ==UserScript==
// @name         Fat Frog Bust
// @namespace    fatfrog.torn.bust
// @version      0.4.9
// @description  Bust and Bail buttons on the jail page and on jailed players' profiles: one press busts the easiest suitable prisoner (with success chance and bust penalty) or bails the cheapest one. Uses its own custom API key (basic, perks, log), never Lily Pad's shared key.
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/jailview.php*
// @match        https://www.torn.com/profiles.php*
// @run-at       document-end
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-bust.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-bust.user.js
// @fatfrog-id   bust
// @fatfrog-icon M41 76H79a5 5 0 0 1 5 5V93a5 5 0 0 1-5 5H41a5 5 0 0 1-5-5V81a5 5 0 0 1 5-5ZM47 76V68a12 12 0 0 1 23-5M60 84V90
// @fatfrog-summary One-press busting and bailing, with success chance, bust penalty and a pause when odds drop
// @fatfrog-notes Lily Pad can now switch this script off, on its own or as part of a preset (Presets, in Lily Pad).
// @fatfrog-page Jail | https://www.torn.com/jailview.php
// @fatfrog-page Profiles of jailed players | https://www.torn.com/profiles.php
// @fatfrog-key custom
// @fatfrog-key-why Reads your level and perks (success chance, nerve per bust, bail discounts) and your bust log (bust penalty). Bail works without it
// @fatfrog-key-selections user.basic, user.perks, user.log
// @fatfrog-tos-storage Only locally (settings; your recent bust times, level and perks)
// @fatfrog-tos-sharing Nobody
// @fatfrog-tos-purpose Competitive advantage (bust odds, faster busting and bailing)
// @fatfrog-tos-key Stored / Used only for automation (this script's own key, on this device; never shared)
// @fatfrog-tos-level Custom (user basic, perks, log)
// ==/UserScript==

/*
 * ─── Compliance ──────────────────────────────────────────────────────────────
 *  • Runs only on the jail page and on profiles you open yourself, and only reads
 *    that page. On a profile the bar only appears if that player is in jail.
 *  • Each press of the bar's button does exactly ONE thing on Torn:
 *      - Bust: sends the same single bust request Torn's own "Bust" link and
 *        "Yes" confirmation send (Torn's first "Bust" link only shows the
 *        confirmation and makes no request).
 *      - Bail: sends the same single bail request Torn's own "Buy" link and
 *        "Yes" confirmation send.
 *      - Next page: clicks Torn's own link to the next jail page.
 *    A press is ignored while the previous bust or bail is still waiting for
 *    Torn's reply, and a held-down Enter key doesn't repeat it.
 *  • Nothing is sent to torn.com automatically. The page watcher and timers
 *    only redraw this script's bar and call the official Torn API
 *    (api.torn.com): your bust log about once a minute while the page is
 *    open and visible, and your level and perks once an hour.
 *  • "Refresh list" reloads the page once, when you press it.
 *  • No outside websites, no websockets.
 *  • API key: this script's own custom key only (user basic, perks, log). It never
 *    reads Lily Pad's shared key or the Torn PDA key, so nobody has to give
 *    Lily Pad (and every other Fat Frog script) a Full key just for busting.
 *
 * ─── ToS ─────────────────────────────────────────────────────────────────────
 *  The five rows are the @fatfrog-tos-* header lines above, copied word for word into
 *  `details` in the FatFrogHubClient() call below (which draws them in settings).
 */

(function () {
    'use strict';
    // Lily Pad can switch this script off (on its own or with a preset): then it does nothing on this page.
    if (FatFrogSwitchedOff({ id: 'bust', name: 'Fat Frog Bust', version: '0.4.9' })) return;

    const VERSION = '0.4.9'; // keep in step with @version and the version given to FatFrogHubClient below
    const SETTINGS_KEY = 'fatfrog:bust:settings';
    const CACHE_KEY = 'fatfrog:bust:cache';
    const OWN_KEY = 'fatfrog:bust:own-key';
    const ICON = 'M41 76H79a5 5 0 0 1 5 5V93a5 5 0 0 1-5 5H41a5 5 0 0 1-5-5V81a5 5 0 0 1 5-5ZM47 76V68a12 12 0 0 1 23-5M60 84V90'; // open padlock
    const KEY_CREATE_URL = 'https://www.torn.com/preferences.php#tab=api?step=addNewKey&title=FatFrogBust&user=basic,perks,log';

    // ─── Success model ───────────────────────────────────────────────────────
    // From the community busting guide, adjusted against real logged outcomes:
    //   hardness = level × (hours left + 3)
    //   raw      = 266.6 − (0.28 × 60 / skill) × hardness − 2 × min(penalty%, 95)
    //   chance   = 45 + 0.65 × (raw clamped to 1..100 − 45)      → about 16%..81%
    //   skill    = your level × bust-perk factor
    //   penalty% = sum over successful busts in the last 72 h of (1037 / level) / (1 + 0.1 × hours ago)
    const M = { A: 266.6, B: 0.28, W: 2, SAT: 95, K: 0.65, C: 45, P0: 1037, DECAY: 0.1, WINDOW_H: 72 };
    const BASE_NERVE = 5;
    // Bail = $100 × minutes of jail left × prisoner level (Torn wiki, Jail page), less any bail discount
    // you have. Earlier builds used $43 from an older guide, which came out at less than half the
    // real price. Each real bail's price is used to measure your discount (see bailFactor).
    const BAIL_RATE = 100;
    const NERVE_TICK_MIN = 5;            // Torn gives back 1 nerve every 5 minutes
    const BUST_LOG_ID = 5360;            // Torn log id for a successful bust
    const LOG_EVERY_MS = 60e3;           // bust log refresh while the page is open
    const PROFILE_EVERY_MS = 60 * 60e3;  // level and perks

    // ─── Settings (this browser only) ────────────────────────────────────────
    // Red at 65%: just above where easy prisoners bottom out (about 59-64%) once the bust penalty
    // is at its worst, so heavy busting pauses. Yellow at 75% warns a few busts earlier.
    const DEFAULTS = { yellowBelow: 75, redBelow: 65, underRed: 'pause', maxHardness: null, order: 'bust-bail', showBust: true, showBail: true, profileBar: true, maxBail: 100000, dimOver: true, hideDone: true, rowChips: true };
    const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
    // Only settings the player changed are stored, so a later change of default reaches everyone else.
    const mine = load(SETTINGS_KEY, {});
    if (!mine.v) { // 0.2.0 stored every setting, including its old 70/50 defaults: drop those
        if (mine.yellowBelow === 70) delete mine.yellowBelow;
        if (mine.redBelow === 50) delete mine.redBelow;
        for (const k of Object.keys(mine)) if (k in DEFAULTS && mine[k] === DEFAULTS[k]) delete mine[k];
        mine.v = 2;
    }
    delete mine.buttonRight; // 0.3.0's "button on the right" made way for the two-button row
    const S = { ...DEFAULTS, ...mine };
    function save(patch) {
        Object.assign(S, patch);
        for (const [k, v] of Object.entries(patch)) { if (v === DEFAULTS[k]) delete mine[k]; else mine[k] = v; }
        try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(mine)); } catch (e) { /* ignore */ }
        refresh();
    }
    // Cached API data: { level, bonus, nerveCut, perks: [..], busts: [unix s], logAt, profileAt }
    // bailCut: price factor from bail discount perks (1 = none)
    // bailFactors: price factors measured from your last few real bails (paid ÷ full price)
    const cache = { level: 0, bonus: 0, nerveCut: 0, bailCut: 1, bailFactors: [], perks: [], busts: [], logAt: 0, profileAt: 0, ...load(CACHE_KEY, {}) };
    if (cache.bailRate) { // 0.4.0 test builds stored $ per level-minute from one bail: turn it into a factor
        cache.bailFactors = [Math.min(1.05, Math.max(0.3, cache.bailRate / BAIL_RATE))];
        delete cache.bailRate;
    }
    const saveCache = () => { cache.local = localBusts; try { localStorage.setItem(CACHE_KEY, JSON.stringify(cache)); } catch (e) { /* ignore */ } };
    // Busts made here that the API log hasn't shown yet (unix s). Kept with the cache, so reloading the
    // page doesn't forget them and make the penalty look lower than it is.
    let localBusts = Array.isArray(cache.local) ? cache.local.filter(t => t > Date.now() / 1000 - 3600) : [];
    let selfJailed = false; // you were caught busting and sent to jail yourself (until the page is reloaded)
    let apiError = '';
    let keyBlocked = '';   // the key Torn rejected; no more calls with it

    // ─── Fat Frog Hub ────────────────────────────────────────────────────────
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
        id: 'bust',
        name: 'Fat Frog Bust',
        version: '0.4.9',
        access: 'full',
        selections: { user: ['basic', 'perks', 'log'] },
        reason: 'Uses its own custom key (basic, perks, log), set in Fat Frog Bust\'s settings: never Lily Pad\'s shared key',
        // Always its own key, so the hub never flags it or asks for a Full shared key because of it.
        hasOwnKey: true,
        iconPath: ICON,
        visibility: 'public',
        // Saved settings Lily Pad can back up and restore (no keys or caches).
        storage: ['fatfrog:bust:settings'],
        pageUrl: 'https://www.torn.com/jailview.php',
        pageName: 'Jail',
        // Word for word the @fatfrog-page / -key* / -tos-* header lines. Drawn on the API key tab,
        // next to the key box, with or without Lily Pad.
        details: {
            pages: [{ name: 'Jail', url: 'https://www.torn.com/jailview.php' }, { name: 'Profiles of jailed players', url: 'https://www.torn.com/profiles.php' }],
            key: { level: 'custom', optional: false, why: 'Reads your level and perks (success chance, nerve per bust, bail discounts) and your bust log (bust penalty). Bail works without it', selections: ['user.basic', 'user.perks', 'user.log'] },
            tos: {
                storage: 'Only locally (settings; your recent bust times, level and perks)',
                sharing: 'Nobody',
                purpose: 'Competitive advantage (bust odds, faster busting and bailing)',
                key: 'Stored / Used only for automation (this script\'s own key, on this device; never shared)',
                level: 'Custom (user basic, perks, log)',
            },
        },
        settings: { tabs: [{ id: 'main', label: 'Settings' }, { id: 'key', label: 'API key' }], render: renderSettings },
    });
    // Own key only: deliberately not hub.key(), which would fall back to the hub's shared key.
    const apiKey = () => ownKey();

    function renderSettings(tab, box) {
        const ui = hub.ui;
        if (tab === 'key') return renderKey(box);
        const draw = () => { box.textContent = ''; fill(); };
        const set = patch => { save(patch); draw(); };
        const warnFor = k => warnings().filter(w => w.k === k).map(w => { const n = ui.note('⚠ ' + w.t); n.classList.add('ffb-warn'); return n; });
        const pct = (label, hint, k) => ui.number({ label, hint, min: 1, max: 100, value: S[k], suffix: '%',
            onChange: v => set({ [k]: v == null ? DEFAULTS[k] : Math.max(1, Math.min(100, Math.round(v))) }) });
        const fill = () => {
        box.append(
            ui.group('Success chance'),
            ui.note(`Chances shown run from about 16% to 81%: even the easiest bust can fail. Defaults: yellow under ${DEFAULTS.yellowBelow}%, red under ${DEFAULTS.redBelow}%, pause.`),
            pct('Yellow below', 'The button turns yellow under this chance.', 'yellowBelow'), ...warnFor('yellow'),
            pct('Red below', 'The button turns red under this chance.', 'redBelow'), ...warnFor('red'),
            ui.choice({ label: 'When red', hint: 'Pause stops the button; you can still bust once from the link under it.',
                options: [['pause', 'Pause'], ['warn', 'Warn only']], value: S.underRed, onChange: v => set({ underRed: v }) }), ...warnFor('underRed'),
            ui.number({ label: 'Maximum hardness', hint: 'Blank = automatic: the hardest prisoner still above your red line. Hardness = level × (hours left + 3).',
                min: 0, value: S.maxHardness, onChange: v => set({ maxHardness: v == null || v <= 0 ? null : Math.floor(v) }) }), ...warnFor('max'),
            ui.button({ label: 'Back to the recommended settings', text: 'Reset', onClick: () => {
                for (const k of Object.keys(DEFAULTS)) delete mine[k];
                set({ ...DEFAULTS });
            } }),
            ui.group('Bail'),
            ui.note(`Bailing always works and costs no nerve or penalty, only money. The Bail button picks the cheapest prisoner on the page. Torn charges $${BAIL_RATE} × level × minutes left, less your bail discounts. Your discount is read from your perks, then measured from the prices Torn actually charges you. The time on the jail list is rounded down, so each estimate counts one extra minute: it's never under the real price.`),
            ui.number({ label: 'Maximum bail', hint: 'Only bail prisoners whose bail is about this or less. Blank = no limit.', min: 0, value: S.maxBail, suffix: '$',
                onChange: v => set({ maxBail: v == null || v <= 0 ? null : Math.floor(v) }) }), ...warnFor('bail'),
            ui.group('Buttons'),
            ui.toggle({ label: 'Show the Bust button', hint: 'Off: no busting, and no bust log is read.', value: S.showBust, onChange: v => set({ showBust: v }) }),
            ui.toggle({ label: 'Show the Bail button', hint: 'Off: no bailing.', value: S.showBail, onChange: v => set({ showBail: v }) }),
            ui.note('With both on, each takes half the width; with one on, it takes the full width.'),
            ui.toggle({ label: 'Show the bar on jailed players\' profiles', hint: 'Bust and Bail for that one player, at the top of their profile.', value: S.profileBar, onChange: v => save({ profileBar: v }) }),
            ui.choice({ label: 'Order', options: [['bust-bail', 'Bust · Bail'], ['bail-bust', 'Bail · Bust']], value: S.order, onChange: v => save({ order: v }) }), ...warnFor('buttons'),
            ui.group('Jail list'),
            ui.toggle({ label: 'Show hardness, chance and bail on each prisoner', value: S.rowChips, onChange: v => save({ rowChips: v }) }),
            ui.toggle({ label: 'Dim prisoners you wouldn\'t bust', value: S.dimOver, onChange: v => save({ dimOver: v }) }),
            ui.toggle({ label: 'Hide prisoners after busting or bailing them', hint: 'Until the page is reloaded.', value: S.hideDone, onChange: v => save({ hideDone: v }) }),
            ui.group('From your API key'),
            ui.note(cache.level ? `Level ${cache.level} · bust skill bonus ${cache.bonus}% · nerve per bust ${nerveCost()}` +
                (cache.bailCut < 1 ? ` · bail discount from perks ${Math.round((1 - cache.bailCut) * 100)}%` : '') : 'Nothing read yet.'),
        );
        if (cache.bailFactors.length) box.append(ui.note(`From your last ${cache.bailFactors.length} bail${cache.bailFactors.length === 1 ? '' : 's'}: you pay about ${Math.round(bailFactor() * 100)}% of the full price.`));
        if (cache.perks.length) box.append(ui.note('Bust and bail perks found: ' + cache.perks.join(' · ')));
        };
        fill();
    }

    function renderKey(box) {
        const ui = hub.ui;
        const draw = message => {
            box.textContent = '';
            box.append(
                ui.group('API key'),
                ui.note('Fat Frog Bust uses its own key, never Lily Pad\'s shared key. Reading your bust log needs Full access, so instead of giving a Full key to every script, make a custom key for this script with only basic, perks and log.'),
                ui.text({ label: 'Custom API key', value: ownKey(), placeholder: '16-character key', password: true, onChange: v => {
                    v = v.trim();
                    if (v && !/^[A-Za-z0-9]{16}$/.test(v)) return draw('Not saved: an API key is 16 letters and numbers.');
                    try { localStorage.setItem(OWN_KEY, JSON.stringify(v)); } catch (e) { /* ignore */ }
                    keyBlocked = '';
                    apiError = '';
                    cache.logAt = cache.profileAt = 0;
                    delete cache.keyInfo;
                    draw(v ? 'Saved. Checking it with Torn…' : 'Removed.');
                    if (v) checkKey().then(() => draw('')); else refresh();
                    fetchAll();
                } }));
            // Uses the Fat Frog style kit's button (ffs-btn), which keeps its padding inside the hub's
            // window, and sits in its own row so it isn't stretched across the full width.
            const make = el('a', 'ffs-btn', 'Create a custom key with only these');
            make.href = KEY_CREATE_URL;
            make.target = '_blank';
            make.rel = 'noopener';
            make.style.textDecoration = 'none';
            const makeRow = el('div');
            makeRow.append(make);
            box.append(makeRow);
            const k = keyNote();
            if (k) { const n = ui.note(k.text); if (k.warn) n.classList.add('ffb-warn'); box.append(n); }
            if (message) box.append(ui.note(message));
            if (apiError) box.append(ui.note('Last API problem: ' + apiError));
            // Page, key use and Terms of Service, drawn from `details` (the header's facts). Shown here with
            // or without Lily Pad: the key is typed into this tab, and Torn's rules want the terms clearly
            // visible wherever a key is entered (Lily Pad's own Details tab is a separate tab).
            hub.renderDetails(box);
        };
        draw('');
    }

    // What Torn says about the saved key: custom is what we ask for; Full works but gives this script more
    // than it needs; anything lower can't read the bust log.
    function keyNote() {
        const i = cache.keyInfo, key = apiKey();
        if (!key || !i || i.tail !== key.slice(-4)) return null;
        if (i.error) return { warn: true, text: 'Torn rejected this key: ' + i.error };
        if (/custom/i.test(i.type)) return { text: '✓ Custom key. If busting data doesn\'t load, check it includes basic, perks and log.' };
        if (/full/i.test(i.type)) return { warn: true, text: 'This is a Full Access key. It works, but it lets this script see everything. A custom key with only basic, perks and log is safer.' };
        return { warn: true, text: `This is a ${i.type || 'lower'} key, which can't read your bust log. Create a custom key with basic, perks and log.` };
    }
    async function checkKey() {
        const key = apiKey();
        if (!key) return;
        try {
            const r = await (await fetch(`https://api.torn.com/v2/key/info?key=${encodeURIComponent(key)}&comment=FatFrogBust`, { credentials: 'omit' })).json();
            if (r.error) throw new Error(r.error.error || 'the key was rejected');
            cache.keyInfo = { tail: key.slice(-4), type: String(((r.info || {}).access || {}).type || '') };
        } catch (e) {
            cache.keyInfo = { tail: key.slice(-4), type: '', error: (e && e.message) || 'could not check' };
        }
        saveCache();
        refresh();
    }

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
    const dur = s => { const m = Math.max(1, Math.round(s / 60)); return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`; };

    // ─── The model ───────────────────────────────────────────────────────────
    const skillFactor = () => (cache.bonus > 0 ? Math.max(0.4, Math.min(1, (100 + cache.bonus) / 215)) : 0.85);
    const skill = () => Math.max(1, cache.level) * skillFactor();
    const nerveCost = () => Math.max(1, BASE_NERVE - (cache.nerveCut || 0));
    const allBusts = () => cache.busts.concat(localBusts);
    function penaltyAt(t, extra = 0) {
        const lvl = Math.max(1, cache.level);
        let p = 0;
        for (const b of allBusts()) {
            const h = Math.max(0, (t - b) / 3600);
            if (h <= M.WINDOW_H) p += (M.P0 / lvl) / (1 + M.DECAY * h);
        }
        return p + extra * (M.P0 / lvl);
    }
    function chance(hardness, pen) {
        const raw = M.A - (M.B * 60 / skill()) * hardness - M.W * Math.min(pen, M.SAT);
        return Math.round(M.C + M.K * (Math.max(1, Math.min(100, raw)) - M.C));
    }
    // Hardest prisoner that still has at least `pct` chance
    function hardnessFor(pct, pen) {
        const raw = M.C + (pct - M.C) / M.K;
        return Math.max(0, Math.floor((M.A - M.W * Math.min(pen, M.SAT) - raw) * skill() / (M.B * 60)));
    }
    // How long until a prisoner of this hardness is back to at least `pct`
    function recoveryFor(hardness, pct) {
        const t0 = nowS();
        for (let m = 5; m <= M.WINDOW_H * 60; m += 5) if (chance(hardness, penaltyAt(t0 + m * 60)) >= pct) return m * 60;
        return M.WINDOW_H * 3600;
    }

    // ─── Settings that are risky or don't make sense ────────────────────────
    // Lowest chance an easy prisoner falls to however much you bust (the penalty's effect levels off).
    const penaltyFloor = () => (cache.level ? chance(10, M.SAT) : 64);
    function warnings() {
        const w = [];
        const add = (k, t) => w.push({ k, t });
        if (!S.showBust && !S.showBail) add('buttons', 'Both buttons are turned off, so the bar only shows its figures.');
        if (S.showBail && S.maxBail == null) add('bail', 'No bail limit: one press bails the cheapest prisoner on the page whatever it costs, and a long sentence at a high level can cost millions.');
        if (!S.showBust) return w; // the rest are about busting
        if (S.yellowBelow > 81) add('yellow', 'Chances never go above 81%, so the button will always be yellow or red.');
        if (S.redBelow >= S.yellowBelow) add('yellow', 'Yellow is at or under red, so the button never shows yellow: it goes straight from green to red.');
        if (S.redBelow > 78) add('red', 'Almost no bust reaches this chance, so the button will nearly always be paused.');
        else if (S.redBelow <= penaltyFloor()) add('red', `At this line your bust penalty can never pause you: even after heavy busting, easy prisoners stay at about ${penaltyFloor()}%. Recommended: ${DEFAULTS.redBelow}%.`);
        if (S.redBelow < 50) add('red', `Under 50%, more than half of these busts fail, and failed busts can land you in jail.`);
        if (S.underRed === 'warn') add('underRed', 'Warn only: the button keeps busting under your red line, however high your penalty.');
        if (S.maxHardness != null && cache.level) {
            const c = chance(S.maxHardness, 0);
            if (c < S.redBelow) add('max', `At hardness ${S.maxHardness} your chance is only ${c}%, even with no penalty: under your red line.`);
            else if (S.maxHardness > hardnessFor(S.redBelow, 0)) add('max', `Above the automatic limit (${hardnessFor(S.redBelow, 0)}): the hardest prisoners allowed are under ${S.redBelow}% once you have any penalty.`);
        }
        return w;
    }

    // ─── Torn API (automatic calls allowed: api.torn.com only) ───────────────
    async function api(path) {
        const key = apiKey();
        const res = await fetch(`https://api.torn.com/${path}&key=${encodeURIComponent(key)}&comment=FatFrogBust`, { credentials: 'omit' });
        const data = await res.json();
        if (data.error) {
            const { code, error } = data.error;
            if (code === 2 || code === 16) keyBlocked = key;
            throw new Error(code === 16 ? 'this key can\'t read your bust log. Create a custom key with basic, perks and log in Fat Frog Bust\'s settings.'
                : code === 2 ? 'Torn says the key is not correct.' : `Torn API error ${code}: ${error}`);
        }
        return data;
    }
    function readPerks(data) {
        let bonus = 0, cut = 0, bailCut = 1;
        const found = [];
        for (const [k, list] of Object.entries(data)) {
            if (!/_perks$/.test(k) || !Array.isArray(list)) continue;
            for (const p of list) {
                if (typeof p !== 'string') continue;
                const isBust = /bust/i.test(p), isBail = /(bail|buy(ing)?\b.*\bout)/i.test(p);
                if (!isBust && !isBail) continue;
                found.push(p.replace(/^[\s+-]+/, ''));
                // Bail discounts, e.g. "50% decreased bail costs", "5% discount when buying people out"
                if (isBail) { const n = p.match(/([\d.]+)\s*%/); if (n && /(decreas|discount|cheaper|reduc|less)/i.test(p)) bailCut *= Math.max(0, 1 - parseFloat(n[1]) / 100); }
                if (!isBust) continue;
                if (/nerve/i.test(p)) { const n = p.match(/(\d+)/); if (n) cut += +n[1]; }
                else if (/(success|skill|easier)/i.test(p) && !/(harder|resist|defen|less likely)/i.test(p)) {
                    const n = p.match(/([\d.]+)\s*%/);
                    if (n) bonus += parseFloat(n[1]);
                }
            }
        }
        return { bonus, cut, bailCut, found };
    }
    let fetching = false;
    async function fetchAll(force) {
        const key = apiKey();
        if (fetching || !key || key === keyBlocked || document.hidden) return;
        if (onProfile && !barWanted()) return; // no API calls on profiles of players who aren't in jail
        fetching = true;
        try {
            if (force || Date.now() - cache.profileAt > PROFILE_EVERY_MS) {
                const d = await api('user/?selections=basic,perks');
                const p = readPerks(d);
                Object.assign(cache, { level: +d.level || cache.level, bonus: p.bonus, nerveCut: p.cut, bailCut: p.bailCut, perks: p.found, profileAt: Date.now() });
            }
            if (S.showBust && (force || Date.now() - cache.logAt > LOG_EVERY_MS - 5e3)) {
                const d = await api(`user/?selections=log&log=${BUST_LOG_ID}`);
                const cut = nowS() - M.WINDOW_H * 3600;
                const entries = Array.isArray(d.log) ? d.log : Object.values(d.log || {});
                cache.busts = entries.map(e => +e.timestamp).filter(t => t >= cut).sort((a, b) => a - b);
                cache.logAt = Date.now();
                // a bust made here counts until the log shows one within 90 s of it
                // (and once the log is 10 minutes newer than a bust, the log is trusted either way)
                localBusts = localBusts.filter(t => t >= cut && !cache.busts.some(b => Math.abs(b - t) < 90) && cache.logAt / 1000 - t < 600);
            }
            apiError = '';
            saveCache();
        } catch (e) {
            apiError = (e && e.message) || 'the Torn API could not be reached.';
        } finally {
            fetching = false;
            refresh();
        }
    }

    // ─── Reading the jail page ───────────────────────────────────────────────
    function readRow(li) {
        const link = li.querySelector('a.bust[href*="XID="]');
        if (!link) return null;
        const id = (link.getAttribute('href').match(/XID=(\d+)/) || [])[1];
        const level = +((li.querySelector('.level')?.textContent || '').match(/\d+/) || [])[0];
        const timeText = li.querySelector('.time')?.textContent || '';
        if (!id || !level) return null;
        const part = re => +((timeText.match(re) || [])[1] || 0);
        const hours = part(/(\d+)\s*d/) * 24 + part(/(\d+)\s*h/) + part(/(\d+)\s*m/) / 60;
        // Honor-bar names are a picture: its alt/title holds the name. Read that first, because other
        // scripts add their own badges (e.g. a money figure) inside the name link's text.
        const nameEl = li.querySelector('a.user.name, .user-name a[href*="XID"]');
        const img = nameEl?.querySelector('img[alt], img[title]');
        const name = ((img && (img.getAttribute('alt') || img.getAttribute('title'))) || nameEl?.textContent || '')
            .replace(/\s*\[\d+\]\s*$/, '').replace(/\s+/g, ' ').trim() || '#' + id;
        const time = timeText.replace(/^\s*time\s*:?\s*/i, '').replace(/\s+/g, ' ').trim();
        return { li, id, name, level, time, minutes: hours * 60, hardness: Math.floor(level * (hours + 3)) };
    }
    const jailRows = () => [...document.querySelectorAll('ul.user-info-list-wrap > li')];
    // Prisoners still on the list (not busted or bailed by you this visit)
    // ─── On a profile: the one player whose profile this is, if they're in jail ──
    const onProfile = location.pathname.startsWith('/profiles.php');
    let profileDone = false; // you busted or bailed them (or they'd already left) on this visit
    function profileRow() {
        if (profileDone) return null;
        const st = document.querySelector('.profile-status.jail');
        if (!st) return null;
        const desc = (st.querySelector('.main-desc') || st).textContent.replace(/\s+/g, ' ');   // "In jail for 11 hours and 58 minutes"
        const part = re => +((desc.match(re) || [])[1] || 0);
        const d = part(/(\d+)\s*day/i), h = part(/(\d+)\s*hour/i), m = part(/(\d+)\s*min/i);
        const hours = d * 24 + h + m / 60;
        const link = document.querySelector('.profile-button-bust[href*="XID="], .profile-button-bail[href*="XID="]');
        const id = (location.search.match(/XID=(\d+)/) || [])[1] || ((link && link.getAttribute('href').match(/XID=(\d+)/)) || [])[1];
        const box = [...document.querySelectorAll('.box-info')].find(b => /level/i.test((b.querySelector('.box-name') || {}).textContent || ''));
        const level = box ? +[...box.querySelectorAll('.digit')].map(x => x.textContent.trim()).join('') : 0;
        if (!id || !level) return null;
        const nameEl = document.querySelector('.profile-image .user.name[data-placeholder], .user.name[data-placeholder]');
        const name = ((nameEl && nameEl.getAttribute('data-placeholder')) || '').replace(/\s*\[\d+\]\s*$/, '').trim() || '#' + id;
        // Torn's own bail confirmation (if it's open) shows the exact price: "It will cost you $7,190,000".
        const dlg = (document.querySelector('.profile-buttons-dialog .text') || {}).textContent || '';
        const exact = /buy .* out of jail/i.test(dlg) ? +(((dlg.match(/\$\s?([\d,]+)/) || [])[1]) || '').replace(/,/g, '') || null : null;
        const time = [d && d + 'd', h && h + 'h', m + 'm'].filter(Boolean).join(' ');
        return { li: null, id, name, level, time, minutes: hours * 60, hardness: Math.floor(level * (hours + 3)), exactCost: exact };
    }
    // Prisoners still on the list (not busted or bailed by you this visit); on a profile, just that player
    const pageRows = () => (onProfile ? [profileRow()].filter(Boolean)
        : jailRows().filter(li => !li.classList.contains('ffb-done')).map(readRow).filter(Boolean));
    // Your cash, from the sidebar (Torn writes it as data-money, and as text)
    function readMoney() {
        const m = document.querySelector('#user-money, [class*="user-money"]');
        if (!m) return null;
        const v = m.getAttribute('data-money') || (m.textContent || '').replace(/[^\d]/g, '');
        return v === '' ? null : +v;
    }
    // Share of the full price you pay: measured from your recent bails (middle value), else your perks.
    function bailFactor() {
        const f = (cache.bailFactors || []).slice().sort((a, b) => a - b);
        return f.length ? f[Math.floor(f.length / 2)] : (cache.bailCut || 1);
    }
    // The list shows whole minutes, rounded down, so count one more: the estimate is never under the
    // real price (the jail list also doesn't count down, so the real price only gets lower).
    const bailCost = r => r.exactCost || Math.round(BAIL_RATE * bailFactor() * r.level * (r.minutes + 1));
    const fmtMoney = n => {
        for (const [v, x] of [[1e9, 'b'], [1e6, 'm'], [1e3, 'k']]) if (n >= v) return '$' + parseFloat((n / v).toFixed(n / v >= 100 ? 0 : 1)) + x;
        return '$' + Math.round(n);
    };
    function readNerve() {
        const v = document.querySelector('a[class*="nerve_"] [class*="bar-value"], [class*="nerve_"] [class*="bar-value"]');
        const m = (v?.textContent || '').match(/(\d+)\s*\/\s*(\d+)/);
        return m ? { cur: +m[1], max: +m[2] } : null;
    }
    function nextPageLink() {
        const links = [...document.querySelectorAll('a.page-number')];
        const active = links.find(a => a.classList.contains('active'));
        const cur = active ? +active.getAttribute('page') || 1 : 1;
        const next = links.find(a => +a.getAttribute('page') === cur + 1);
        const last = Math.max(cur, ...links.map(a => +a.getAttribute('page') || 0));
        return next ? { link: next, page: cur + 1, of: last } : null;
    }
    function rfcv() {
        try { if (typeof window.getRFC === 'function') return window.getRFC(); } catch (e) { /* fall through */ }
        const m = document.cookie.match(/(?:^|;\s*)rfc_v=([^;]+)/);
        return m ? m[1] : '';
    }

    // ─── What the button does now ────────────────────────────────────────────
    // kind: 'key' | 'wait' | 'jailed' | 'nerve' | 'bust' | 'page' | 'paused' | 'none'
    function plan() {
        if (!apiKey()) return { kind: 'key' };
        if (!cache.level) return { kind: 'wait', rows: [] };
        const pen = penaltyAt(nowS());
        const maxH = S.maxHardness != null ? S.maxHardness : hardnessFor(S.redBelow, pen);
        const rows = pageRows();
        for (const r of rows) { r.chance = chance(r.hardness, pen); r.ok = r.hardness <= maxH; }
        const easiest = rows.reduce((a, r) => (!a || r.hardness < a.hardness ? r : a), null);
        const target = rows.filter(r => r.ok).reduce((a, r) => (!a || r.hardness < a.hardness ? r : a), null);
        const base = { pen, maxH, rows, easiest };
        // These two come first, whoever is on the page: you can't bust anyone while jailed or short of nerve.
        if (selfJailed) return { ...base, kind: 'jailed', target };
        const nerve = readNerve();
        if (nerve && nerve.cur < nerveCost()) return { ...base, kind: 'nerve', target, nerve };
        if (target) {
            const red = target.chance < S.redBelow;
            return { ...base, kind: red && S.underRed === 'pause' ? 'paused' : 'bust', target, tone: red ? 'red' : target.chance < S.yellowBelow ? 'yellow' : 'green' };
        }
        // Nobody suitable here. If even an easy prisoner is under the red line, it's the penalty: pause.
        const penaltyBlocks = chance(Math.min(easiest ? easiest.hardness : 10, 10), pen) < S.redBelow;
        if (penaltyBlocks) {
            if (S.underRed === 'warn' && easiest) return { ...base, kind: 'bust', target: easiest, tone: 'red' };
            return { ...base, kind: 'paused', target: easiest, tone: 'red' };
        }
        const next = nextPageLink();
        if (next) return { ...base, kind: 'page', next };
        return { ...base, kind: 'none', target: easiest };
    }

    // ─── What the Bail button does now ───────────────────────────────────────
    // Bailing always works and costs no nerve or penalty, only money: pick the cheapest prisoner
    // whose estimated bail is within your maximum.
    // kind: 'bail' | 'money' | 'page' | 'none'
    function planBail() {
        const rows = pageRows();
        for (const r of rows) { r.cost = bailCost(r); r.bailOk = S.maxBail == null || r.cost <= S.maxBail; }
        const ok = rows.filter(r => r.bailOk);
        const target = ok.reduce((a, r) => (!a || r.cost < a.cost ? r : a), null);
        const money = readMoney();
        const base = { rows, count: ok.length, money };
        if (target) return { ...base, kind: money != null && money < target.cost ? 'money' : 'bail', target };
        // On a profile you picked this player yourself, so over your limit is a stop with a "once anyway" link.
        if (onProfile && rows[0]) return { ...base, kind: money != null && money < rows[0].cost ? 'money' : 'over', target: rows[0] };
        const next = nextPageLink();
        if (next) return { ...base, kind: 'page', next };
        return { ...base, kind: 'none' };
    }

    // ─── Pressing a button: one press, one action ────────────────────────────
    let busy = '';          // '' | 'bust' | 'bail': one request at a time, across both buttons
    let busted = 0;
    let bailed = 0;
    let lastMsg = '';
    let lastErr = false;
    // Replies meaning the prisoner has already left. Bust says "…no longer in jail"; bail says
    // "<name> is already out of jail." (seen live, 20 Dec). Such a reply never counts as a bust or bail.
    const goneRe = /no longer in jail|not in jail|already out of jail|already been (busted|released|bailed|bought)/i;

    // One request to Torn, the same one its own confirmation button sends.
    async function send(url) {
        const res = await fetch(url, { credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
        const text = await res.text();
        let data;
        try { data = JSON.parse(text); } catch (e) { data = { msg: text }; }
        const msg = plain(data.msg || data.message || data.error) || (res.ok ? 'Torn sent an empty reply.' : 'Torn replied with error ' + res.status + '.');
        return { data, msg };
    }

    async function bust(target) {
        if (busy || !target) return;
        const nerve = readNerve();
        if (nerve && nerve.cur < nerveCost()) return status(`Not enough nerve (${nerve.cur}, need ${nerveCost()}).`, true);
        busy = 'bust';
        status('Busting ' + target.name + '…');
        refresh();
        try {
            const { data, msg } = await send(`/jailview.php?XID=${encodeURIComponent(target.id)}&action=rescue&step=breakout1&rfcv=${encodeURIComponent(rfcv())}`);
            // Only count a bust that actually happened. Torn can reply green when the prisoner has already
            // left (e.g. "This person is no longer in jail."), and that must not add to your penalty.
            const gone = goneRe.test(msg);
            const ok = !gone && (/you busted/i.test(msg) || (data.color === 'green' && /bust/i.test(msg)));
            if (ok) { busted++; localBusts.push(nowS()); saveCache(); }
            if (/put in jail yourself|caught and (put|sent) in(to)? jail/i.test(msg)) selfJailed = true;
            if (ok || gone) { if (target.li) target.li.classList.add('ffb-done'); else profileDone = true; }
            status(msg.slice(0, 300), !ok && !gone);
            if (ok) setTimeout(() => fetchAll(), 40e3); // the log catches up after Torn's ~30 s cache
        } catch (e) {
            status('Torn could not be reached. Try again.', true);
        } finally {
            busy = '';
            refresh();
        }
    }

    async function bail(target) {
        if (busy || !target) return;
        const money = readMoney();
        if (money != null && money < target.cost) return status(`Not enough money to bail ${target.name} (about ${fmtMoney(target.cost)}).`, true);
        busy = 'bail';
        status('Bailing ' + target.name + '…');
        refresh();
        try {
            const { data, msg } = await send(`/jailview.php?XID=${encodeURIComponent(target.id)}&action=rescue&step=buy1&rfcv=${encodeURIComponent(rfcv())}`);
            const gone = goneRe.test(msg);
            const ok = !gone && (/you (bought|bailed|paid)/i.test(msg) || (data.color === 'green' && /(bail|bought|out of jail)/i.test(msg)));
            if (ok) {
                bailed++;
                // Measure your discount from the price Torn charged (paid ÷ full price), so estimates
                // include every discount you have, whatever its wording. Keeps the last five.
                const paid = +(((msg.match(/\$\s?([\d,]+)/) || [])[1]) || '').replace(/,/g, '');
                if (paid > 0 && target.level && target.minutes >= 5) {
                    const f = paid / (BAIL_RATE * target.level * target.minutes);
                    if (f > 0.2 && f < 1.2) { cache.bailFactors = (cache.bailFactors || []).concat(Math.min(1, f)).slice(-5); saveCache(); }
                }
            }
            if (ok || gone) { if (target.li) target.li.classList.add('ffb-done'); else profileDone = true; }
            status(msg.slice(0, 300), !ok && !gone);
        } catch (e) {
            status('Torn could not be reached. Try again.', true);
        } finally {
            busy = '';
            refresh();
        }
    }

    function press(which) {
        if (busy) return;
        const p = which === 'bail' ? planBail() : plan();
        if (p.kind === 'key') return hub.openSettings('key');
        if (p.kind === 'bust') return bust(p.target);
        if (p.kind === 'bail') return bail(p.target);
        if (p.kind === 'page') { status(`Opening page ${p.next.page}…`); p.next.link.click(); }
    }

    // ─── The bar ─────────────────────────────────────────────────────────────
    // Layout: the Bust and Bail buttons side by side, half the width each (order set in settings;
    // Bust takes the full width if Bail is turned off), then the figures (max hardness, bust
    // penalty, nerve, bail limit), then a line with the summary, links and "Refresh list".
    let bar = null;
    let ui = {};

    function status(text, isErr = false) {
        lastMsg = text;
        lastErr = isErr;
        if (ui.status) { ui.status.textContent = text; ui.status.classList.toggle('ffb-err', isErr); }
    }

    function stat(label) {
        const box = el('div', 'ffb-stat');
        const v = el('span', 'ffb-v');
        box.append(el('span', 'ffb-l', label), v);
        return { box, v };
    }

    function makeGo(which) {
        const b = el('button', 'ffb-go');
        b.type = 'button';
        b.dataset.which = which;
        b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); press(which); });
        b.addEventListener('keydown', e => { if (e.repeat) e.preventDefault(); }); // a held key presses once
        return b;
    }

    function buildBar() {
        bar = el('div', 'ffb');
        const row = el('div', 'ffb-row');
        const go = makeGo('bust'), bailGo = makeGo('bail');
        row.append(go, bailGo);
        const maxS = stat(onProfile ? 'Hardness' : 'Max hardness'), penS = stat('Bust penalty'), nerveS = stat('Nerve'), moneyS = stat('Money'), bailS = stat('Bail limit');
        const meter = el('span', 'ffb-meter');
        const fill = el('span');
        meter.append(fill);
        penS.v.after(meter);
        const stats = el('div', 'ffb-stats');
        stats.append(maxS.box, penS.box, nerveS.box, moneyS.box, bailS.box);
        const foot = el('div', 'ffb-foot');
        const info = el('span', 'ffb-info');
        const overBail = el('a', 'ffb-over', 'Bail once anyway');
        overBail.href = '#';
        overBail.addEventListener('click', e => { e.preventDefault(); if (!busy) { const b = planBail(); if (b.kind === 'over') bail(b.target); } });
        const over = el('a', 'ffb-over', 'Bust once anyway');
        over.href = '#';
        over.addEventListener('click', e => { e.preventDefault(); if (!busy) { const p = plan(); if (p.target) bust(p.target); } });
        const warn = el('a', 'ffb-warnlink');
        warn.href = '#';
        warn.addEventListener('click', e => { e.preventDefault(); hub.openSettings('main'); });
        const reload = el('button', 'ffb-btn', 'Refresh list');
        reload.type = 'button';
        reload.addEventListener('click', () => location.reload());
        foot.append(info, over, overBail, warn, reload);
        const st = el('div', 'ffb-status');
        bar.append(row, stats, foot, st);
        ui = { overBail, row, go, bail: bailGo, stats, bustStats: [maxS.box, penS.box, nerveS.box], max: maxS.v, pen: penS.v, fill, nerve: nerveS.v, moneyBox: moneyS.box, money: moneyS.v, bailBox: bailS.box, bailLimit: bailS.v, info, over, warn, status: st };
        status(lastMsg, lastErr);
    }

    // On a profile, the bar is only for a player who is in jail (or was, until you busted or bailed them).
    function barWanted() {
        if (!onProfile) return true;
        return S.profileBar && (profileDone || !!document.querySelector('.profile-status.jail'));
    }
    function ensureBar() {
        if (!barWanted()) { if (bar && bar.isConnected) bar.remove(); return false; }
        if (bar && bar.isConnected) return true;
        const title = document.querySelector('.content-title');
        const list = document.querySelector('.users-list-title');
        if (!title && !list) return false;
        if (!bar) buildBar();
        if (title) {
            const next = title.nextElementSibling;
            (next && next.matches('hr') ? next : title).after(bar);
        } else list.before(bar);
        return true;
    }

    const tone = c => (c < S.redBelow ? 'red' : c < S.yellowBelow ? 'yellow' : 'green');

    // The chip ("H n · c% · ~$x") floats on the right of the prisoner's reason, so it shares that
    // line instead of taking one of its own.
    function setChip(li, r, b) {
        let chip = li.querySelector('.ffb-chip');
        const parts = [];
        if (r) parts.push(`H ${r.hardness} · ${r.chance}%`);
        if (b && S.showBail) parts.push('~' + fmtMoney(b.cost));
        if (!S.rowChips || !parts.length) { if (chip) chip.remove(); return; }
        const text = parts.join(' · ');
        if (!chip) {
            const wrap = li.querySelector('.reason') || li.querySelector('.info-wrap') || li;
            chip = el('span', 'ffb-chip');
            wrap.insertBefore(chip, wrap.firstChild);
        }
        if (chip.textContent !== text) chip.textContent = text;
        const cls = 'ffb-chip ffb-' + (r ? tone(r.chance) : 'bailc');
        if (chip.className !== cls) chip.className = cls;
    }

    // Draw one button: tone (colour), a bold headline, a smaller line under it, and an optional pill.
    function paint(btn, { toneCls = 'grey', head, who = '', pill = '', disabled = false }) {
        btn.className = 'ffb-go ffb-' + toneCls;
        btn.disabled = disabled;
        btn.textContent = '';
        const txt = el('span', 'ffb-txt');
        txt.append(el('b', null, head));
        if (who) txt.append(el('span', 'ffb-who', who));
        btn.append(txt);
        if (pill) btn.append(el('span', 'ffb-pill', pill));
        btn.setAttribute('aria-label', head + (who ? ': ' + who : ''));
    }

    // Torn's "You take a trip down to the jail…" box, shown when you're visiting (not jailed yourself).
    // Only that wording is hidden, so any other message Torn puts in the same place still shows.
    function tidyTrip() {
        if (onProfile) return;
        for (const w of document.querySelectorAll('.msg-info-wrap')) {
            const trip = /take a trip down to the jail/i.test(w.textContent || '');
            w.classList.toggle('ffb-trip', trip);
        }
    }

    function refresh() {
        tidyTrip();
        if (!ensureBar()) return;
        // With Bust turned off, plan() still runs (it's cheap and keeps the code simple), but nothing
        // about busting is shown and the bust log isn't read.
        const p = S.showBust ? plan() : { kind: 'off', rows: [] };
        const bp = S.showBail ? planBail() : null;
        const rows = p.rows || [];
        const byLi = new Map(rows.map(r => [r.li, r]));
        const bailByLi = new Map((bp ? bp.rows : []).map(r => [r.li, r]));
        for (const li of jailRows()) {
            const r = byLi.get(li);
            li.classList.toggle('ffb-next', !!p.target && li === p.target.li && p.kind !== 'paused');
            li.classList.toggle('ffb-bailnext', !!bp && bp.kind === 'bail' && li === bp.target.li);
            li.classList.toggle('ffb-hidden', S.hideDone && li.classList.contains('ffb-done'));
            li.classList.toggle('ffb-dim', S.dimOver && !!r && !r.ok);
            setChip(li, cache.level ? r : null, bailByLi.get(li));
        }

        // Bust button
        ui.go.style.display = S.showBust ? '' : 'none';
        ui.row.style.display = S.showBust || bp ? '' : 'none';
        ui.bustStats.forEach(x => { x.style.display = S.showBust ? '' : 'none'; });
        let b;
        if (p.kind === 'off') b = { head: 'Bust', disabled: true };
        else if (p.kind === 'key') b = { head: 'Add API key', who: 'a custom key, just for busting' };
        else if (p.kind === 'wait') b = { head: 'Loading', who: 'reading your bust history', disabled: true };
        else if (busy === 'bust') b = { head: 'Busting…', toneCls: p.tone || 'green', disabled: true };
        else if (p.kind === 'bust') b = { head: 'Bust', toneCls: p.tone, who: `${p.target.name} · Lv ${p.target.level} · ${p.target.time} · H ${p.target.hardness}`, pill: p.target.chance + '%' };
        else if (p.kind === 'jailed') b = { head: 'You\'re in jail', toneCls: 'paused', who: 'caught busting: reload once you\'re out', disabled: true };
        else if (p.kind === 'nerve') b = { head: 'Not enough nerve', who: `${p.nerve.cur} nerve · ${nerveCost()} needed per bust · enough in about ${(nerveCost() - p.nerve.cur) * NERVE_TICK_MIN}m`, disabled: true };
        else if (p.kind === 'paused') b = { head: 'Paused', toneCls: 'paused', who: p.target ? `best chance ${p.target.chance}% · red under ${S.redBelow}%` : 'penalty too high', disabled: true };
        else if (p.kind === 'page') b = { head: 'Next page', toneCls: 'blue', who: `page ${p.next.page} of ${p.next.of} · nobody to bust here` };
        else if (onProfile && profileDone) b = { head: 'Out of jail', who: 'no longer in jail', disabled: true };
        else if (onProfile && p.target) b = p.target.chance < S.redBelow
            ? { head: 'Too hard', toneCls: 'paused', who: `${p.target.chance}% · red under ${S.redBelow}%`, disabled: true }
            : { head: 'Over your max hardness', toneCls: 'paused', who: `H ${p.target.hardness} · max ${p.maxH}`, disabled: true };
        else if (onProfile) b = { head: 'Can\'t bust', who: 'not readable from this profile yet', disabled: true };
        else b = { head: 'Nobody to bust', who: p.rows.length ? 'nobody suitable on this page' : 'nobody on this page', disabled: true };
        if (busy && busy !== 'bust') b.disabled = true;
        paint(ui.go, b);

        // Bail button
        ui.bail.style.display = bp ? '' : 'none';
        ui.row.classList.toggle('ffb-bail-first', S.order === 'bail-bust');
        if (bp) {
            let c;
            const limit = S.maxBail == null ? 'no limit' : fmtMoney(S.maxBail);
            if (busy === 'bail') c = { head: 'Bailing…', toneCls: 'bail', disabled: true };
            else if (bp.kind === 'bail') c = { head: 'Bail', toneCls: 'bail', who: `${bp.target.name} · Lv ${bp.target.level} · ${bp.target.time}`, pill: (bp.target.exactCost ? '' : '~') + fmtMoney(bp.target.cost) };
            else if (bp.kind === 'money') c = { head: 'Not enough money', who: `${bp.target.name} needs ${bp.target.exactCost ? '' : '~'}${fmtMoney(bp.target.cost)} · you have ${fmtMoney(bp.money)}`, disabled: true };
            else if (bp.kind === 'page') c = { head: 'Next page', toneCls: 'blue', who: `page ${bp.next.page} of ${bp.next.of} · nobody to bail here` };
            else if (bp.kind === 'over') c = { head: 'Over your bail limit', toneCls: 'paused', who: `${bp.target.name} costs ${bp.target.exactCost ? '' : '~'}${fmtMoney(bp.target.cost)} · limit ${limit}`, disabled: true };
            else if (onProfile) c = { head: profileDone ? 'Out of jail' : 'Can\'t bail', who: profileDone ? 'no longer in jail' : 'not readable from this profile yet', disabled: true };
            else c = { head: 'Nobody to bail', who: bp.rows.length ? `nobody under ${limit} here` : 'nobody on this page', disabled: true };
            if (busy && busy !== 'bail') c.disabled = true;
            paint(ui.bail, c);
        }

        const known = !!cache.level;
        ui.max.textContent = !known ? '–' : onProfile ? (p.rows && p.rows[0] ? `${p.rows[0].hardness} · max ${p.maxH}` : '–')
            : (p.maxH + (S.maxHardness != null ? ' (set)' : ` (≥${S.redBelow}%)`));
        const pen = known ? Math.round(p.pen) : 0;
        ui.pen.textContent = known ? pen + '%' : '–';
        ui.fill.style.width = Math.min(100, pen / M.SAT * 100) + '%';
        ui.fill.className = known ? 'ffb-' + tone(chance(10, p.pen)) : '';
        const nerve = readNerve();
        ui.nerve.textContent = (nerve ? `${nerve.cur}/${nerve.max} · ` : '') + (known ? nerveCost() + ' per bust' : '–');
        ui.bailBox.style.display = bp ? '' : 'none';
        // Money only matters to Bail; Bust's own figures take its place when both are on.
        const cash = readMoney();
        ui.moneyBox.style.display = bp && !S.showBust && cash != null ? '' : 'none';
        ui.money.textContent = cash == null ? '–' : fmtMoney(cash);
        ui.bailLimit.textContent = S.maxBail == null ? 'no limit' : fmtMoney(S.maxBail);

        // Footer: counts, busts left, and why it's paused
        const bits = [];
        if (p.kind === 'key') bits.push('Busting needs its own custom key (basic, perks and log), not Lily Pad\'s shared key. Press Add API key to set one.' + (bp ? ' Bail works without one.' : ''));
        else if (known && S.showBust) {
            if (!onProfile) bits.push(`${rows.filter(r => r.ok).length} of ${rows.length} to bust here`);
            const ref = p.target || p.easiest;
            if (ref && p.kind !== 'paused') {
                let n = 0;
                while (n < 50 && chance(ref.hardness, p.pen + (n + 1) * M.P0 / Math.max(1, cache.level)) >= S.yellowBelow) n++;
                if (ref.chance >= S.yellowBelow) bits.push(n ? `about ${n} more bust${n === 1 ? '' : 's'} before H ${ref.hardness} drops under ${S.yellowBelow}%` : `your next bust takes H ${ref.hardness} under ${S.yellowBelow}%`);
            }
            if (p.kind === 'paused' && p.target) bits.push(`Back over ${S.redBelow}% in about ${dur(recoveryFor(p.target.hardness, S.redBelow))}`);
            if (busted) bits.push(`${busted} busted this visit`);
            if (localBusts.length) bits.push('penalty includes busts not yet in your log');
        }
        if (bp) {
            if (!onProfile) bits.push(`${bp.count} to bail under ${S.maxBail == null ? 'any price' : fmtMoney(S.maxBail)}`);
            if (bailed) bits.push(`${bailed} bailed this visit`);
        }
        if (apiError) bits.push('API: ' + apiError);
        ui.info.textContent = bits.join(' · ');
        ui.info.classList.toggle('ffb-err', !!apiError);
        ui.over.style.display = (p.kind === 'paused' || p.kind === 'none') && p.target && !busy ? '' : 'none';
        ui.over.textContent = `Bust ${p.target ? p.target.name : ''} once anyway`;
        ui.overBail.style.display = bp && bp.kind === 'over' && !busy ? '' : 'none';
        ui.overBail.textContent = bp && bp.target ? `Bail ${bp.target.name} once anyway (${bp.target.exactCost ? '' : '~'}${fmtMoney(bp.target.cost)})` : '';
        const ws = p.kind === 'key' ? [] : warnings();
        ui.warn.style.display = ws.length ? '' : 'none';
        ui.warn.textContent = `⚠ ${ws.length} risky setting${ws.length === 1 ? '' : 's'}`;
        ui.warn.setAttribute('aria-label', 'Risky settings: ' + ws.map(x => x.t).join(' '));
    }

    // ─── Styles ──────────────────────────────────────────────────────────────
    const style = el('style');
    style.textContent = `
        .ffb { margin: 8px 0; padding: 10px 12px; border: 1px solid #4a4a4a; border-radius: 6px; background: #262626; color: #e6e6e6; font: 12px/1.35 Arial, sans-serif; clear: both; display: flex; flex-direction: column; gap: 8px; }
        .ffb *, .ffb *::before { box-sizing: border-box; }
        .ffb-row { display: flex; align-items: stretch; gap: 8px; }
        .ffb-row.ffb-bail-first .ffb-go[data-which="bail"] { order: -1; }
        .ffb-go { display: flex; align-items: center; gap: 10px; flex: 1 1 0; min-height: 48px; min-width: 0; padding: 6px 12px; border: 1px solid transparent; border-radius: 6px; cursor: pointer; font: 12px Arial, sans-serif; text-align: left; }
        .ffb-txt { display: flex; flex-direction: column; min-width: 0; }
        .ffb-go b { font-size: 16px; letter-spacing: .03em; }
        .ffb-who { font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
        .ffb-pill { margin-left: auto; flex: none; padding: 3px 8px; border-radius: 10px; background: rgba(0,0,0,.75); font-size: 12px; font-weight: 700; }
        .ffb-go.ffb-green { background: #4CC261; color: #10241A; } .ffb-go.ffb-green .ffb-pill { color: #a6e6b2; }
        .ffb-go.ffb-yellow { background: #f0b44c; color: #2a1c00; } .ffb-go.ffb-yellow .ffb-pill { color: #f6cf85; }
        .ffb-go.ffb-red { background: #e0585c; color: #2a0607; } .ffb-go.ffb-red .ffb-pill { color: #ffb3b5; }
        .ffb-go.ffb-blue { background: #7fb6ff; color: #0b1a2c; }
        .ffb-go.ffb-bail { background: #3fb8af; color: #062420; } .ffb-go.ffb-bail .ffb-pill { color: #9ee6df; }
        .ffb-go.ffb-grey { background: #3a3a3a; color: #ddd; border-color: #555; }
        .ffb-go.ffb-paused { background: #3a3a3a; color: #ffb3b5; border-color: #8a3a3d; }
        .ffb-go:disabled { cursor: default; }
        .ffb-go.ffb-grey:disabled { color: #aaa; }
        .ffb-stats { display: grid; grid-template-columns: repeat(auto-fit, minmax(90px, max-content)); justify-content: start; gap: 4px 22px; }
        .ffb-stat { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
        .ffb-l { color: #9a9a9a; font-size: 11px; white-space: nowrap; }
        .ffb-v { font-weight: 700; }
        .ffb-stat .ffb-meter { display: block; width: 100%; max-width: 90px; height: 5px; border-radius: 3px; background: #3a3a3a; overflow: hidden; margin-top: 2px; }
        .ffb-meter span { display: block; height: 5px; background: #777; }
        .ffb-meter span.ffb-green { background: #4CC261; } .ffb-meter span.ffb-yellow { background: #f0b44c; } .ffb-meter span.ffb-red { background: #e0585c; }
        .ffb-btn { display: inline-block; padding: 5px 10px; border: 1px solid #555; border-radius: 4px; background: #3a3a3a; color: #eee; cursor: pointer; font: 12px Arial, sans-serif; text-decoration: none; }
        .ffb-btn:hover { background: #454545; }
        .ffb-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; color: #b8b8b8; }
        .ffb-info { flex: 1 1 200px; min-width: 0; }
        .ffb-info.ffb-err, .ffb-status.ffb-err { color: #ff8a8d; }
        .ffb-over { color: #ffb3b5; }
        .ffb-warnlink { color: #f0b44c; }
        .ffb-foot .ffb-btn { margin-left: auto; flex: none; }
        .ffs .ffs-note.ffb-warn, #ffh-modal .ffs .ffs-note.ffb-warn { color: #f0b44c; }
        .ffb-status { color: #c9c9c9; }
        .ffb-status:empty { display: none; }
        .ffb-chip { float: right; margin: 0 0 2px 8px; padding: 1px 6px; border-radius: 8px; background: #2c2c2c; font: 700 11px/16px Arial, sans-serif; white-space: nowrap; }
        .ffb-chip.ffb-bailc { color: #9ee6df; }
        .ffb-chip.ffb-green { color: #7fd38e; } .ffb-chip.ffb-yellow { color: #f0b44c; } .ffb-chip.ffb-red { color: #ff8a8d; }
        ul.user-info-list-wrap > li.ffb-next { outline: 2px solid #4CC261 !important; outline-offset: -2px; }
        ul.user-info-list-wrap > li.ffb-bailnext { box-shadow: inset 0 0 0 4px #3fb8af !important; }
        ul.user-info-list-wrap > li.ffb-dim { opacity: .45; }
        ul.user-info-list-wrap > li.ffb-hidden { display: none !important; }
        .msg-info-wrap.ffb-trip { display: none !important; }
        /* Narrow screens: the two buttons stay side by side (half the width each), a little tighter;
           the figures share one row in equal columns. */
        @media (max-width: 700px) {
            .ffb { padding: 8px 10px; }
            .ffb-go { gap: 6px; padding: 6px 8px; }
            .ffb-go b { font-size: 15px; }
            .ffb-pill { padding: 2px 6px; font-size: 11px; }
            .ffb-stats { grid-template-columns: repeat(auto-fit, minmax(70px, 1fr)); gap: 4px 10px; }
            .ffb-stat .ffb-meter { max-width: none; }
        }
    `;
    document.head.appendChild(style);

    // ─── Start ───────────────────────────────────────────────────────────────
    // The page watcher only redraws this script's bar and labels; it never sends anything to Torn.
    let timer = null;
    new MutationObserver(muts => {
        if (timer || muts.every(m => (bar && bar.contains(m.target)) || m.target.closest?.('.ffb-chip') || m.target.classList?.contains('ffb-chip'))) return;
        timer = setTimeout(() => { timer = null; refresh(); }, 150);
    }).observe(document.body, { childList: true, subtree: true });
    setInterval(() => { if (!document.hidden) { refresh(); fetchAll(); } }, 30e3); // penalty fades with time; API only
    document.addEventListener('visibilitychange', () => { if (!document.hidden) { refresh(); fetchAll(); } });
    refresh();
    fetchAll();
    { const k = apiKey(); if (k && barWanted() && (!cache.keyInfo || cache.keyInfo.tail !== k.slice(-4))) checkKey(); }
})();
