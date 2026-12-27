// ==UserScript==
// @name         Fat Frog AH Search
// @namespace    fatfrog.torn.ah-search
// @version      0.4.5
// @description  Search every live auction on the Auction House by item, seller, bonus, rarity, bid and stats, open any result's page, and jump to auctions by time left. Uses a Public API key.
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/amarket.php*
// @run-at       document-end
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-ah-search.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-ah-search.user.js
// @fatfrog-id   ah-search
// @fatfrog-icon M38 72a16 16 0 1 0 32 0a16 16 0 1 0 -32 0ZM66 84L82 98
// @fatfrog-summary Search all live auctions and jump to auctions by time left
// @fatfrog-notes Lily Pad can now switch this script off, on its own or as part of a preset (Presets, in Lily Pad).
// @fatfrog-page            Auction House | https://www.torn.com/amarket.php#itemtab=weapons
// @fatfrog-key             public
// @fatfrog-key-why         Loads the live auctions when you press Search, Reload or a Jump button
// @fatfrog-key-selections  market.auctionhouse
// @fatfrog-tos-storage     Only locally (your search filters and the auctions you loaded, on this device)
// @fatfrog-tos-sharing     Nobody
// @fatfrog-tos-purpose     Competitive advantage (finding auctions to bid on)
// @fatfrog-tos-key         Stored / Used only for automation (uses your Lily Pad key; without Lily Pad, your own key is kept on this device)
// @fatfrog-tos-level       Public (market.auctionhouse)
// ==/UserScript==

/*
 * ─── Compliance ──────────────────────────────────────────────────────────────
 *  • Runs only on the Auction House page you open yourself.
 *  • The only network requests are to the official Torn API (api.torn.com),
 *    endpoint /v2/market/auctionhouse, and only when you press Search, Reload
 *    or a "Jump to time left" button: about 1 request a second until all live
 *    auctions are loaded (for a jump, until that time is reached).
 *    The results are kept for 5 minutes. Filtering happens on this device.
 *  • Never bids, submits or presses anything on Torn's page. "View" and
 *    the jump buttons are ones you tap yourself: each opens one Auction House page.
 *
 * ─── ToS ─────────────────────────────────────────────────────────────────────
 *  The five @fatfrog-tos-* lines in the header above. The `details` given to
 *  FatFrogHubClient below repeats them word for word for the standalone view.
 */

(function () {
    'use strict';
    // Lily Pad can switch this script off (on its own or with a preset): then it does nothing on this page.
    if (FatFrogSwitchedOff({ id: 'ah-search', name: 'Fat Frog AH Search', version: '0.4.5' })) return;

    const VERSION = '0.4.5'; // keep in step with @version and the version given to FatFrogHubClient below
    const KEY_KEY = 'fatfrog:ah-search:own-key';
    const SEARCH_KEY = 'fatfrog:ah-search:search';   // last filters
    const FOUND_KEY = 'fatfrog:ah-search:found';     // { id, ts }: auction to outline after "View"
    const NAMES_KEY = 'fatfrog:ah-search:names';     // item names seen at auction, for the suggestions
    const DATA_KEY = 'fatfrog:ah-search:data';       // loaded auctions (this browser tab only)

    const JUMP_KEY = 'fatfrog:ah-search:jump';       // auctions loaded for a jump (this browser tab only)

    const FRESH_MS = 5 * 60e3;             // Search re-uses auctions loaded within this time
    const KEEP_MS = 30 * 60e3;             // still shown after a page load for this long
    const FOUND_MS = 3 * 60e3;             // how long a viewed auction stays outlined
    const GAP_MS = 1000;                   // pause between API requests
    const MAX_REQUESTS = 250;
    const AH_PAGE = 10;                    // auctions on one Auction House page
    const PER = 15;                        // results on one page here

    // ─── Storage (this browser only) ─────────────────────────────────────────
    const store = {
        get(key, fallback) {
            try {
                const raw = localStorage.getItem(key);
                return raw == null ? fallback : JSON.parse(raw);
            } catch (e) { return fallback; }
        },
        set(key, value) {
            try {
                localStorage.setItem(key, JSON.stringify(value));
            } catch (e) { /* ignore */ }
        },
    };

    // ─── Lily Pad (the Fat Frog hub) ─────────────────────────────────────────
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

    const ownKey = () => store.get(KEY_KEY, '') || '';
    const OPTIONS_KEY = 'fatfrog:ah-search:options';
    const options = { pagination: true, ...(store.get(OPTIONS_KEY, null) || {}) };
    const setOption = (k, v) => { options[k] = v; store.set(OPTIONS_KEY, options); };
    const hub = FatFrogHubClient({
        id: 'ah-search',
        name: 'Fat Frog AH Search',
        version: '0.4.5',
        access: 'public',
        selections: { market: ['auctionhouse'] },
        reason: 'Loads the live auctions when you press Search, Reload or a Jump button', // = @fatfrog-key-why
        hasOwnKey: false,             // with Lily Pad, only its shared key is used
        iconPath: 'M38 72a16 16 0 1 0 32 0a16 16 0 1 0 -32 0ZM66 84L82 98', // magnifying glass
        visibility: 'public',
        // Saved settings Lily Pad can back up and restore (no keys or caches).
        storage: ['fatfrog:ah-search:search', 'fatfrog:ah-search:options'],
        pageUrl: 'https://www.torn.com/amarket.php#itemtab=weapons', // Lily Pad's "Go to" button
        pageName: 'Auction House',
        // The same facts as the @fatfrog-page / -key / -tos header lines, word for word. Shown by
        // hub.renderDetails() only when Lily Pad isn't installed (Lily Pad has its own Details tab).
        details: {
            pages: [{ name: 'Auction House', url: 'https://www.torn.com/amarket.php#itemtab=weapons' }],
            key: { level: 'public', optional: false, why: 'Loads the live auctions when you press Search, Reload or a Jump button', selections: ['market.auctionhouse'] },
            tos: {
                storage: 'Only locally (your search filters and the auctions you loaded, on this device)',
                sharing: 'Nobody',
                purpose: 'Competitive advantage (finding auctions to bid on)',
                key: 'Stored / Used only for automation (uses your Lily Pad key; without Lily Pad, your own key is kept on this device)',
                level: 'Public (market.auctionhouse)',
            },
        },
        settings: { tabs: [{ id: 'key', label: 'Settings' }], render: renderSettings },
    });
    // With Lily Pad: its shared key only. Without it: this script's own key. Never Torn PDA's own.
    const getApiKey = () => hub.key(hub.installed() ? '' : ownKey());

    function renderSettings(tab, box) {
        const ui = hub.ui;
        const draw = message => {
            box.textContent = '';
            box.append(ui.group('Auction House'),
                ui.toggle({ label: 'Page links at both ends', hint: 'A copy of Torn\'s page numbers at the other end of the list. If another script (e.g. Fat Frog Filters) also adds one, turn it off in one of them.',
                    value: options.pagination, onChange: v => { setOption('pagination', v); syncPagination(true); } }));
            // With Lily Pad, its own page shows the key status and a Details tab, so nothing more here.
            if (hub.installed()) return;
            const own = ownKey();
            box.append(ui.group('API key'));
            if (!own) box.append(ui.note('No key is set. Add a Public key below, or install Lily Pad to share one key between your Fat Frog scripts.'));
            box.append(ui.text({ label: 'API key', value: own, placeholder: '16-character Public key', password: true, onChange: v => {
                v = v.trim();
                if (v && !/^[A-Za-z0-9]{16}$/.test(v)) return draw('Not saved: an API key is 16 letters and numbers.');
                store.set(KEY_KEY, v);
                draw(v ? 'Saved.' : 'Removed.');
                idleStatus();
            } }));
            if (message) box.append(ui.note(message));
            hub.renderDetails(box);
            const tos = el('a', null, 'Torn API terms');
            tos.href = 'https://www.torn.com/api.html';
            tos.target = '_blank';
            tos.rel = 'noopener';
            const n = ui.note('');
            n.append(tos);
            box.append(n);
        };
        draw('');
    }
    function needKey() {
        if (hub.installed()) { status('Add a Public API key in Lily Pad first.', true); hub.open(); }
        else { status('Add a Public API key first.', true); hub.openSettings('key'); }
    }

    // ─── Names ───────────────────────────────────────────────────────────────
    const NAME_MAP = { Full: 'EOD', Negative: 'Delta', Poisoned: 'Poison' };
    const BONUS_NAMES = ['Achilles', 'Assassinate', 'Backstab', 'Berserk', 'Bleed', 'Blindfire', 'Blindside', 'Bloodlust',
        'Burn', 'Comeback', 'Conserve', 'Cripple', 'Crusher', 'Cupid', 'Deadeye', 'Deadly', 'Delta', 'Demoralize', 'Disarm',
        'Double Tap', 'Double-Edged', 'EOD', 'Emasculate', 'Empower', 'Eviscerate', 'Execute', 'Expose', 'Finale', 'Focus',
        'Freeze', 'Frenzy', 'Fury', 'Grace', 'Hazardous', 'Home Run', 'Immutable', 'Impassable', 'Impenetrable',
        'Imperviable', 'Impregnable', 'Insurmountable', 'Invulnerable', 'Irradiate', 'Irrepressible', 'Kinetokinesis',
        'Laceration', 'Motivation', 'Paralyze', 'Parry', 'Penetrate', 'Plunder', 'Poison', 'Powerful', 'Proficience',
        'Puncture', 'Quicken', 'Radiation Protection', 'Rage', 'Revitalize', 'Roshambo', 'Severe Burning', 'Shock', 'Sleep',
        'Slow', 'Smash', 'Smurf', 'Specialist', 'Spray', 'Storage', 'Stricken', 'Stun', 'Suppress', 'Sure Shot', 'Throttle',
        'Toxin', 'Warlord', 'Weaken', 'Wind-Up', 'Wither'];
    const NO_VALUE = new Set(['irradiate', 'smash', 'radiationprotection', 'sleep', 'storage', 'severeburning']);
    const norm = s => String(s || '').toLowerCase().replace(/[^a-z]/g, '');
    const KNOWN = new Set(BONUS_NAMES.map(norm));

    // ─── Small helpers ───────────────────────────────────────────────────────
    function el(tag, cls, text) {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    }
    function button(text, onClick, cls = '') {
        const b = el('button', 'ffah-btn ' + cls, text);
        b.type = 'button';
        b.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); onClick(); });
        return b;
    }
    function select(options, value, onChange) {
        const s = el('select');
        for (const [v, t] of options) { const o = el('option', null, t); o.value = v; s.appendChild(o); }
        s.value = value;
        s.addEventListener('change', () => onChange(s.value));
        return s;
    }
    const fmtNum = v => v.toLocaleString('en-US');
    const isNum = v => typeof v === 'number' && Number.isFinite(v);
    const has = s => String(s == null ? '' : s).trim() !== '';

    // "50m", "1.2b", "500k", "50,000,000" → number; anything else → null
    function parseNum(text) {
        const m = String(text).trim().match(/^\$?\s*(\d[\d,]*(?:\.\d+)?|\.\d+)\s*([kmb%])?$/i);
        if (!m) return null;
        return parseFloat(m[1].replace(/,/g, '')) * ({ k: 1e3, m: 1e6, b: 1e9 }[(m[2] || '').toLowerCase()] || 1);
    }
    function ago(ts) {
        const mins = Math.round((Date.now() - ts) / 60000);
        return mins < 1 ? 'just now' : mins < 60 ? mins + 'm ago' : Math.round(mins / 60) + 'h ago';
    }
    function timeLeft(ts) {
        const s = Math.max(0, ts - Date.now() / 1000);
        const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60);
        return d ? `${d}d ${h}h` : h ? `${h}h ${m}m` : m ? `${m}m` : 'under 1m';
    }

    // ─── Filters ─────────────────────────────────────────────────────────────
    const NUM_FILTERS = ['bMin', 'bMax', 'pMin', 'pMax', 'qMin', 'dMin', 'aMin', 'arMin'];
    const DEFAULTS = { open: true, type: 'weapons', name: '', seller: '', bonus: '', rarity: [], sort: 'end', page: 0 };
    for (const k of NUM_FILTERS) DEFAULTS[k] = '';
    let search = { ...DEFAULTS, ...(store.get(SEARCH_KEY, null) || {}) };
    function saveSearch() { store.set(SEARCH_KEY, search); }

    // The API's item type → Auction House tab
    function tabOf(type) {
        const t = String(type || '').toLowerCase();
        if (/armou?r|defensive/.test(t)) return 'armor';
        if (/weapon|primary|secondary|melee/.test(t)) return 'weapons';
        return 'items';
    }

    function buildFilter() {
        const n = {};
        for (const k of NUM_FILTERS) n[k] = has(search[k]) ? parseNum(search[k]) : null; // a value that isn't a number is ignored (and outlined red)
        const name = search.name.trim().toLowerCase();
        const seller = search.seller.trim().toLowerCase();
        const bonus = norm(search.bonus);
        const exactBonus = KNOWN.has(bonus); // a full bonus name must match exactly; part of one matches any bonus containing it
        const wantsBonus = bonus || n.bMin != null || n.bMax != null;
        const between = (v, lo, hi) => (lo == null || (isNum(v) && v >= lo)) && (hi == null || (isNum(v) && v <= hi));
        return a => {
            if (search.type !== 'all' && a.tab !== search.type) return false;
            if (name && !a.name.toLowerCase().includes(name)) return false;
            if (seller && !a.seller.toLowerCase().includes(seller)) return false;
            if (search.rarity.length && !search.rarity.includes(a.rarity || 'none')) return false;
            if (wantsBonus && !a.bonuses.some(b => (!bonus || (exactBonus ? norm(b.name) === bonus : norm(b.name).includes(bonus)))
                && between(b.value, n.bMin, n.bMax))) return false;
            return between(a.price, n.pMin, n.pMax) && between(a.quality, n.qMin, null) && between(a.damage, n.dMin, null)
                && between(a.accuracy, n.aMin, null) && between(a.armor, n.arMin, null);
        };
    }

    const topBonus = a => Math.max(0, ...a.bonuses.map(b => b.value || 0));
    const high = k => (x, y) => (y[k] || 0) - (x[k] || 0);
    const SORTS = {
        end: ['Ending soonest', (x, y) => x.ends - y.ends],
        endDesc: ['Ending latest', (x, y) => y.ends - x.ends],
        bid: ['Lowest bid', (x, y) => x.price - y.price],
        bidDesc: ['Highest bid', (x, y) => y.price - x.price],
        quality: ['Quality', high('quality')],
        damage: ['Damage', high('damage')],
        accuracy: ['Accuracy', high('accuracy')],
        armor: ['Armour', high('armor')],
        bonus: ['Bonus %', (x, y) => topBonus(y) - topBonus(x)],
    };

    // ─── Loading auctions from the Torn API ──────────────────────────────────
    let data = restoreData(DATA_KEY); // { ts, list, complete }
    let jumpData = restoreData(JUMP_KEY); // the same, but only loaded as far as a jump needed

    let loading = null;       // { stop } while loading

    function restoreData(key) {
        try {
            const d = JSON.parse(sessionStorage.getItem(key));
            return d && Array.isArray(d.list) && Date.now() - d.ts < KEEP_MS ? d : null;
        } catch (e) { return null; }
    }
    // Kept so that results are still there after "View" loads another Auction House page
    function keepData(key, d) {
        try { sessionStorage.setItem(key, JSON.stringify(d)); } catch (e) { try { sessionStorage.removeItem(key); } catch (e2) { /* ignore */ } }
    }

    function slim(a) {
        const it = a.item, st = it.stats || {};
        const num = v => (v == null || v === '' || !Number.isFinite(+v) ? null : +v);
        const rarity = String(it.rarity || '').toLowerCase();
        return {
            id: String(a.id), price: num(a.price) || 0, ends: num(a.timestamp) || 0,
            seller: a.seller?.name || '', sellerId: num(a.seller?.id),
            name: it.name || 'Item', tab: tabOf(it.type), rarity: ['yellow', 'orange', 'red'].includes(rarity) ? rarity : '',
            damage: num(st.damage), accuracy: num(st.accuracy), armor: num(st.armor), quality: num(st.quality),
            bonuses: (Array.isArray(it.bonuses) ? it.bonuses : []).map(b => ({ name: NAME_MAP[b.title] || b.title || '', value: num(b.value) })),
        };
    }

    async function pause(ms, job) {
        const end = Date.now() + ms;
        while (!job.stop && Date.now() < end) await new Promise(r => setTimeout(r, Math.min(250, Math.max(1, end - Date.now()))));
    }

    async function apiGet(url, job) {
        for (let attempt = 0; ; attempt++) {
            const u = new URL(url);
            if (u.origin !== 'https://api.torn.com') throw new Error('Unexpected link in the API reply.'); // only ever follow links on the API
            u.searchParams.set('key', getApiKey());
            u.searchParams.set('comment', 'FatFrogAHSearch');
            let reply;
            try { reply = await (await fetch(u.toString(), { credentials: 'omit' })).json(); }
            catch (e) { throw new Error('The Torn API could not be reached. Try again in a moment.'); }
            if (!reply.error) return reply;
            const { code, error } = reply.error;
            if (code === 5 && attempt < 3 && !job.stop) {
                status('Torn API limit reached, carrying on in 30 seconds…');
                await pause(30e3, job);
                if (job.stop) return null;
                continue;
            }
            if (code === 2) throw new Error('Torn says the API key is not correct. Check it in ' + (hub.installed() ? 'Lily Pad.' : 'settings (⚙).'));
            throw new Error(`Torn API error ${code}: ${error}`);
        }
    }

    // Auctions arrive soonest-ending first. onPage gets everything loaded so far after each
    // request; returning true stops there.
    async function loadAuctions(job, onPage) {
        const byId = new Map();
        let url = 'https://api.torn.com/v2/market/auctionhouse?cat=ongoing&limit=100&sort=asc';
        for (let i = 0; i < MAX_REQUESTS && !job.stop; i++) {
            status(`Loading auctions… ${fmtNum(byId.size)} so far`);
            const reply = await apiGet(url, job);
            if (!reply) return;
            const before = byId.size;
            for (const a of reply.auctionhouse || []) if (a && a.item && a.id != null) byId.set(String(a.id), slim(a));
            status(`Loading auctions… ${fmtNum(byId.size)} so far`);
            url = reply._metadata?.links?.next || null;
            const complete = !url || byId.size === before;
            if (onPage({ ts: Date.now(), list: [...byId.values()], complete }) || complete) return;
            await pause(GAP_MS, job);
        }
    }

    async function runSearch(force) {
        if (loading) return;
        search.page = 0;
        saveSearch();
        if (!getApiKey()) return needKey();
        if (!force && data && data.complete && Date.now() - data.ts < FRESH_MS) { renderResults(); return idleStatus(); }
        const job = loading = { stop: false };
        syncButtons();
        let err = null;
        const old = data;
        try { await loadAuctions(job, d => { data = d; renderResults(); }); } catch (e) { err = e; }
        loading = null;
        if (data && data !== old) {
            keepData(DATA_KEY, data);
            store.set(NAMES_KEY, [...new Set([...store.get(NAMES_KEY, []), ...data.list.map(a => a.name)])].sort());
            fillNames();
        }
        syncButtons();
        renderResults();
        if (err) status(err.message || String(err), true); else idleStatus();
    }

    // ─── Where an auction sits on the Auction House ──────────────────────────
    // Its tab, in order of ending time, 10 a page. Auctions that have ended since loading are left out.
    function positions(live) {
        const byTab = {}, pos = new Map();
        for (const a of live) (byTab[a.tab] = byTab[a.tab] || []).push(a);
        for (const [tab, arr] of Object.entries(byTab)) {
            arr.sort((x, y) => (x.ends - y.ends) || (x.id - y.id));
            arr.forEach((a, i) => pos.set(a.id, `#itemtab=${tab}${i >= AH_PAGE ? '&start=' + Math.floor(i / AH_PAGE) * AH_PAGE : ''}`));
        }
        return pos;
    }
    // The Auction House reads the tab and page from the address when it loads, so the address is
    // changed quietly (pushState: Torn's page isn't told) and then loaded: one tap, one page load.
    function goTo(hash) {
        if (location.hash !== hash) history.pushState(null, '', hash);
        location.reload();
    }

    // Outline the auction chosen with "View" (rows carry the auction id as their element id)
    let scrolledTo = null;
    function markFound() {
        const f = store.get(FOUND_KEY, null);
        const left = f ? f.ts + FOUND_MS - Date.now() : 0;
        for (const li of document.querySelectorAll('ul.items-list > li')) {
            const on = left > 0 && li.id === f.id;
            if (li.classList.contains('ffah-found') === on) continue;
            li.classList.toggle('ffah-found', on);
            if (on) {
                setTimeout(markFound, left + 100);
                if (scrolledTo !== f.id) { // scroll to it once only
                    scrolledTo = f.id;
                    setTimeout(() => li.scrollIntoView({ block: 'center', behavior: 'smooth' }), 150);
                }
            }
        }
    }

    // ─── Jump to time left ───────────────────────────────────────────────────
    // Opens the page of the tab you're on where auctions with about N hours left start.
    function currentTab() {
        const tabs = ['weapons', 'armor', 'items'];
        const h = (location.hash.match(/itemtab=(\w+)/) || [])[1];
        if (tabs.includes(h)) return h;
        const a = document.querySelector('#auction-house-tabs li.ui-tabs-active a, #auction-house-tabs li.active a');
        const n = (a?.getAttribute('href') || '').match(/types-tab-(\d)/);
        return (n && tabs[n[1] - 1]) || 'weapons';
    }
    async function jumpTo(hours) {
        if (loading) return;
        if (!getApiKey()) return needKey();
        const tab = currentTab();
        const target = Date.now() / 1000 + hours * 3600;
        const covers = d => d && Date.now() - d.ts < FRESH_MS && (d.complete || d.list.some(a => a.tab === tab && a.ends >= target));
        let src = [data, jumpData].find(covers);
        if (!src) {
            const job = loading = { stop: false };
            syncButtons();
            let err = null, got = null;
            try { await loadAuctions(job, d => { got = d; return covers(d); }); } catch (e) { err = e; }
            loading = null;
            syncButtons();
            renderResults();
            if (got) { jumpData = got; keepData(JUMP_KEY, got); }
            if (err) return status(err.message || String(err), true);
            if (!covers(got)) return status('Jump stopped.');
            src = got;
        }
        const live = src.list.filter(a => a.ends > Date.now() / 1000);
        const list = live.filter(a => a.tab === tab).sort((x, y) => (x.ends - y.ends) || (x.id - y.id));
        if (!list.length) return status('No auctions in this tab.', true);
        const hit = list.find(a => a.ends >= target);
        const a = hit || list[list.length - 1];
        const hash = positions(live).get(a.id);
        const text = `${a.name}: ${timeLeft(a.ends)} left · page ${Math.floor(list.indexOf(a) / AH_PAGE) + 1}` + (hit ? '' : ' (the last one in this tab)');
        status(text);
        store.set(FOUND_KEY, { id: a.id, ts: Date.now(), text });
        goTo(hash);
    }

    // ─── Panel ───────────────────────────────────────────────────────────────
    let panel = null;

    function status(text, isErr = false) {
        const n = panel?.querySelector('.ffah-status');
        if (!n) return;
        n.textContent = text;
        n.classList.toggle('ffah-err', isErr);
    }
    function idleStatus() {
        status(!data ? ''
            : `${fmtNum(data.list.length)} auctions loaded ${ago(data.ts)}` + (data.complete ? '' : ' (not all of them)'));
    }
    function syncButtons() {
        if (!panel) return;
        panel.querySelectorAll('.ffah-load').forEach(b => { b.disabled = !!loading; });
        const s = panel.querySelector('.ffah-stop');
        if (s) s.style.display = loading ? '' : 'none';
    }
    function fillNames() {
        const dl = panel?.querySelector('#ffah-names');
        if (!dl) return;
        dl.textContent = '';
        for (const n of store.get(NAMES_KEY, [])) { const o = el('option'); o.value = n; dl.appendChild(o); }
    }

    function ensurePanel() {
        if (panel && panel.isConnected) return;
        const anchor = document.getElementById('auction-house-tabs') || document.querySelector('ul.items-list')?.parentElement;
        if (!anchor) return;
        const isNew = !panel;
        if (isNew) {
            panel = el('div', 'ffah');
            panel.setAttribute('data-cx-owned', 'ffah'); // other scripts (Cortex) skip these nodes when reading bids
        }
        // Fat Frog Filters keeps its own panel right above the tabs, so go above that one
        let spot = anchor;
        while (spot.previousElementSibling?.classList.contains('rr-panel')) spot = spot.previousElementSibling;
        spot.before(panel);
        if (isNew) {
            renderPanel();
            const f = store.get(FOUND_KEY, null); // just jumped here: say where to
            if (f && f.text && Date.now() - f.ts < 30e3) status(f.text);
        }
    }

    function renderPanel() {
        panel.textContent = '';
        // One header row, like Fat Frog Filters' panel: title, status, then the jump buttons and ⚙
        const head = el('div', 'ffah-hd');
        const title = el('span', 'ffah-title', (search.open ? '▾ ' : '▸ ') + 'Auction search');
        title.setAttribute('role', 'button');
        title.tabIndex = 0;
        const toggle = () => { search.open = !search.open; saveSearch(); renderPanel(); };
        title.addEventListener('click', toggle);
        title.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
        const ctl = el('span', 'ffah-ctl');
        ctl.appendChild(el('span', 'ffah-hint', 'Jump:'));
        for (const [t, h] of [['6h', 6], ['12h', 12], ['1d', 24], ['3d', 72]]) {
            const b = button(t, () => jumpTo(h), 'ffah-load ffah-sm');
            b.setAttribute('aria-label', `Jump to auctions with about ${t} left`);
            ctl.appendChild(b);
        }
        const cog = el('span', 'ffah-cog', '⚙️');
        cog.setAttribute('role', 'button');
        cog.tabIndex = 0;
        cog.setAttribute('aria-label', 'Fat Frog AH Search settings');
        cog.addEventListener('click', e => { e.stopPropagation(); hub.openSettings('key'); });
        ctl.append(button('Stop', () => { if (loading) loading.stop = true; }, 'ffah-stop ffah-sm'), cog);
        head.append(title, el('span', 'ffah-status'), ctl);
        panel.appendChild(head);
        if (search.open) {
            const body = el('div', 'ffah-body');
            buildForm(body);
            panel.appendChild(body);
            fillNames();
            renderResults();
        }
        syncButtons();
        idleStatus();
    }

    let typeTimer = null;
    function changed() { search.page = 0; saveSearch(); renderResults(); }

    function buildForm(body) {
        const lists = [['ffah-names', []], ['ffah-bonuses', BONUS_NAMES]];
        for (const [id, names] of lists) {
            const dl = el('datalist');
            dl.id = id;
            for (const n of names) { const o = el('option'); o.value = n; dl.appendChild(o); }
            body.appendChild(dl);
        }
        const grid = el('div', 'ffah-grid');
        const wrap = (label, node) => { const l = el('label', 'ffah-f'); l.append(el('span', null, label), node); grid.appendChild(l); };
        const text = (k, label, ph = '', list = null) => {
            const i = el('input');
            i.type = 'text';
            i.autocomplete = 'off';
            i.name = 'ffah-' + k;
            i.value = search[k];
            i.placeholder = ph;
            if (list) i.setAttribute('list', list);
            const check = () => i.classList.toggle('ffah-bad', NUM_FILTERS.includes(k) && has(i.value) && parseNum(i.value) == null);
            check();
            i.addEventListener('input', () => {
                search[k] = i.value;
                check();
                clearTimeout(typeTimer);
                typeTimer = setTimeout(changed, 250); // filter what's already loaded as you type
            });
            wrap(label, i);
        };
        wrap('Type', select([['weapons', 'Weapons'], ['armor', 'Armour'], ['items', 'Items'], ['all', 'All']], search.type, v => { search.type = v; changed(); }));
        text('name', 'Item', 'e.g. MP5k', 'ffah-names');
        text('seller', 'Seller', 'name, or part of it');
        text('bonus', 'Bonus', 'e.g. Revitalize', 'ffah-bonuses');
        text('bMin', 'Bonus % from', 'e.g. 10');
        text('bMax', 'Bonus % to');
        text('pMin', 'Bid from', 'e.g. 50m');
        text('pMax', 'Bid to', 'e.g. 400m');
        text('qMin', 'Quality ≥', 'e.g. 100');
        text('dMin', 'Damage ≥');
        text('aMin', 'Accuracy ≥');
        text('arMin', 'Armour ≥');
        body.appendChild(grid);

        const rar = el('div', 'ffah-row');
        rar.appendChild(el('span', 'ffah-hint', 'Rarity (none ticked = any):'));
        for (const [v, t] of [['yellow', 'Yellow'], ['orange', 'Orange'], ['red', 'Red'], ['none', 'None']]) {
            const lab = el('label', 'ffah-check');
            const cb = el('input');
            cb.type = 'checkbox';
            cb.checked = search.rarity.includes(v);
            cb.addEventListener('change', () => { search.rarity = search.rarity.filter(x => x !== v).concat(cb.checked ? [v] : []); changed(); });
            lab.append(cb, t);
            rar.appendChild(lab);
        }
        body.appendChild(rar);

        const ctl = el('div', 'ffah-row');
        ctl.append(button('Search', () => runSearch(false), 'ffah-primary ffah-load'), button('Reload auctions', () => runSearch(true), 'ffah-load'),
            button('Clear', () => { clearTimeout(typeTimer); search = { ...DEFAULTS, rarity: [], type: search.type, sort: search.sort }; saveSearch(); renderPanel(); }),
            select(Object.entries(SORTS).map(([k, v]) => [k, v[0]]), search.sort, v => { search.sort = v; changed(); }));
        body.append(ctl, el('div', 'ffah-results'));
        grid.addEventListener('keydown', e => {
            if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
            e.preventDefault();
            clearTimeout(typeTimer);
            runSearch(false);
        });
    }

    function renderResults() {
        const box = panel?.querySelector('.ffah-results');
        if (!box) return;
        box.textContent = '';
        if (!data) return;
        const now = Date.now() / 1000;
        const live = data.list.filter(a => a.ends > now);
        const hits = live.filter(buildFilter()).sort((SORTS[search.sort] || SORTS.end)[1]);
        const pos = positions(live);
        const pages = Math.max(1, Math.ceil(hits.length / PER));
        search.page = Math.max(0, Math.min(search.page || 0, pages - 1));
        box.appendChild(el('div', 'ffah-hint', `${fmtNum(hits.length)} match${hits.length === 1 ? '' : 'es'}`
            + (pages > 1 ? ` · page ${search.page + 1} of ${pages}` : '') + (loading ? ' · still loading' : '')));
        for (const a of hits.slice(search.page * PER, (search.page + 1) * PER)) box.appendChild(resultRow(a, pos.get(a.id)));
        if (pages > 1) {
            const nav = el('div', 'ffah-row');
            const go = n => { search.page = n; saveSearch(); renderResults(); box.scrollIntoView({ block: 'nearest' }); };
            if (search.page > 0) nav.appendChild(button('‹ Prev', () => go(search.page - 1)));
            if (search.page < pages - 1) nav.appendChild(button('Next ›', () => go(search.page + 1)));
            box.appendChild(nav);
        }
        if (hits.length) box.appendChild(el('div', 'ffah-hint', '"View" opens the page the auction should be on and outlines it for 3 minutes. The page is worked out from ending times, so it can be one out.'));
    }

    function resultRow(a, hash) {
        const row = el('div', 'ffah-r' + (a.rarity ? ' ffah-r-' + a.rarity : ''));
        const l1 = el('div', 'ffah-l1');
        l1.appendChild(el('b', null, a.name));
        for (const b of a.bonuses) {
            const n = norm(b.name);
            const v = b.value == null || NO_VALUE.has(n) ? '' : b.value + (n === 'disarm' ? 'T ' : n === 'freeze' ? 's ' : '% ');
            l1.appendChild(el('span', 'ffah-pill' + (a.rarity ? ' ffah-pill-' + a.rarity : ''), v + b.name));
        }
        const l2 = el('div', 'ffah-l2');
        for (const [icon, label, v, unit] of [['✱', 'Damage', a.damage, ''], ['⌖', 'Accuracy', a.accuracy, ''], ['🛡', 'Armour', a.armor, ''], ['Q', 'Quality', a.quality, '%']]) {
            if (v == null) continue;
            const s = el('span', null, `${icon} ${v.toFixed(2)}${unit}`);
            s.setAttribute('aria-label', `${label} ${v.toFixed(2)}${unit}`);
            l2.appendChild(s);
        }
        const l3 = el('div', 'ffah-l2');
        l3.append(el('span', 'ffah-bid', 'Bid ' + hub.money(a.price)), el('span', null, 'ends in ' + timeLeft(a.ends)));
        if (a.sellerId) {
            const s = el('span', null, 'seller ');
            const link = el('a', null, a.seller || '#' + a.sellerId);
            link.href = 'https://www.torn.com/profiles.php?XID=' + a.sellerId;
            link.target = '_blank';
            link.rel = 'noopener';
            s.appendChild(link);
            l3.appendChild(s);
        }
        if (hash) {
            const v = el('a', 'ffah-view', 'View');
            v.href = 'https://www.torn.com/amarket.php' + hash;
            const remember = () => store.set(FOUND_KEY, { id: a.id, ts: Date.now() });
            v.addEventListener('auxclick', remember);
            v.addEventListener('click', e => {
                remember();
                if (e.ctrlKey || e.metaKey || e.shiftKey) return; // new tab, as usual
                e.preventDefault();
                e.stopPropagation();
                goTo(hash);
            });
            l3.appendChild(v);
        }
        row.append(l1, l2, l3);
        return row;
    }

    // ─── Page numbers at both ends of the list ───────────────────────────────
    // Torn's own page-number bar stays where it is, and a copy is shown at the other end of the list.
    // Taps on the copy are passed to the matching link in Torn's bar, so it works exactly as tapping
    // the original (one tap, one page change). Optional: "Page links at both ends" in Settings (on by default).
    // The copy carries none of Torn's class names (Torn's own code finds its bars by class), and is
    // styled by copying the original's computed look instead.
    const pagWatched = new WeakSet();
    let pagTimer = null;
    const PAG_PROPS = ['display', 'position', 'float', 'clear', 'box-sizing', 'min-width', 'min-height', 'max-width',
        'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
        'border-top', 'border-right', 'border-bottom', 'border-left', 'border-radius', 'background-color', 'background-image',
        'background-position', 'background-size', 'background-repeat', 'color', 'font-family', 'font-size', 'font-weight',
        'font-style', 'line-height', 'text-align', 'text-decoration-line', 'text-transform', 'letter-spacing', 'vertical-align',
        'white-space', 'overflow', 'opacity', 'cursor', 'top', 'right', 'bottom', 'left', 'z-index', 'flex-grow', 'flex-shrink',
        'flex-basis', 'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'gap', 'box-shadow', 'text-shadow', 'visibility',
        'transform', 'fill', 'stroke', 'mask-image', 'mask-size', 'mask-position', 'mask-repeat', '-webkit-mask-image', '-webkit-mask-size',
        '-webkit-mask-position', '-webkit-mask-repeat', 'border-color', 'border-width', 'border-style'];
    function pagSchedule() { clearTimeout(pagTimer); pagTimer = setTimeout(syncPagination, 50); }
    function watchPagination(orig) {
        if (pagWatched.has(orig)) return;
        pagWatched.add(orig);
        new MutationObserver(pagSchedule).observe(orig, { childList: true, subtree: true, attributes: true, characterData: true });
    }
    let pagResizeHooked = false;
    function cssOf(cs, keepSize) {
        const parts = [];
        for (const p of PAG_PROPS) { const v = cs.getPropertyValue(p); if (v) parts.push(p + ':' + v); }
        if (keepSize) parts.push('width:' + cs.width, 'height:' + cs.height);
        return parts.join(';');
    }
    // Arrows and similar icons are often drawn by Torn's CSS as ::before / ::after or as a
    // background on an empty box; those are rebuilt as real elements on the copy.
    function pseudoCopy(src, which) {
        let cs;
        try { cs = getComputedStyle(src, which); } catch (e) { return null; }
        const content = cs.getPropertyValue('content');
        if (!content || content === 'none' || content === 'normal') return null;
        const n = document.createElement('span');
        n.setAttribute('style', cssOf(cs, true) + (cs.display === 'inline' ? ';display:inline-block' : ''));
        const m = content.match(/^["'](.*)["']$/);
        if (m) n.textContent = m[1].replace(/\\([0-9a-f]{1,6}) ?/gi, (x, h) => String.fromCodePoint(parseInt(h, 16)));
        return n;
    }
    function styleLike(src, dst) {
        const cs = getComputedStyle(src);
        // block boxes keep their natural width; small boxes (page numbers, arrows) and empty
        // or picture-only boxes keep their size
        const keepSize = (cs.display !== 'block' && cs.display !== 'flex')
            || cs.backgroundImage !== 'none' || !src.textContent.trim();
        dst.setAttribute('style', cssOf(cs, keepSize && cs.display !== 'none'));
        const before = pseudoCopy(src, '::before'), after = pseudoCopy(src, '::after');
        if (before) dst.prepend(before);
        if (after) dst.append(after);
        dst.removeAttribute('class');
        dst.removeAttribute('id');
        dst.removeAttribute('page');
        dst.removeAttribute('href');
    }
    function syncPagination(force) {
        if (!options.pagination) { document.querySelectorAll('.ffah-pag-clone').forEach(c => c.remove()); return; }
        if (!pagResizeHooked) { pagResizeHooked = true; window.addEventListener('resize', () => { clearTimeout(pagTimer); pagTimer = setTimeout(() => syncPagination(true), 200); }); }
        for (const orig of document.querySelectorAll('.tab-menu-cont .pagination-wrap')) {
            watchPagination(orig);
            const host = orig.parentElement;
            const list = host.querySelector(':scope > .items-list-wrap');
            if (!list) continue;
            let clone = host.querySelector(':scope > .ffah-pag-clone');
            if (!host.offsetParent) continue; // hidden tab: its sizes can't be read yet
            const sig = orig.innerHTML + '|' + (orig.getAttribute('style') || '');
            if (clone && clone.dataset.sig === sig && force !== true) continue;
            const fresh = orig.cloneNode(true);
            const from = [orig, ...orig.querySelectorAll('*')], to = [fresh, ...fresh.querySelectorAll('*')];
            for (let i = 0; i < from.length; i++) styleLike(from[i], to[i]);
            fresh.className = 'ffah-pag-clone';
            fresh.setAttribute('data-cx-owned', 'ffah');
            fresh.dataset.sig = sig;
            fresh.addEventListener('click', e => {
                const a = e.target.closest('a');
                if (!a) return;
                e.preventDefault(); e.stopPropagation();
                const mine = Array.from(fresh.querySelectorAll('a')), theirs = Array.from(orig.querySelectorAll('a'));
                const target = theirs[mine.indexOf(a)];
                if (target) target.click();
            });
            if (clone) clone.replaceWith(fresh);
            // put the copy at the other end of the list from Torn's bar
            else if (orig.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING) list.after(fresh);
            else list.before(fresh);
        }
    }


    // ─── Styles ──────────────────────────────────────────────────────────────
    const style = el('style');
    style.textContent = `
        .ffah { margin: 8px 0; border: 1px solid #555; border-radius: 6px; background: #262626; color: #ececec; font: 12px/1.35 Arial, sans-serif; clear: both; }
        .ffah *, .ffah *::before { box-sizing: border-box; }
        .ffah-hd { display: flex; align-items: center; gap: 6px 8px; flex-wrap: wrap; padding: 7px 9px; background: #2f2f2f; border-radius: 6px; }
        .ffah-title { font-weight: 700; color: #fff; cursor: pointer; user-select: none; }
        .ffah-ctl { display: inline-flex; align-items: center; gap: 5px; margin-left: auto; }
        .ffah-sm { padding: 1px 7px; font-size: 11px; }
        .ffah-cog { cursor: pointer; font-size: 14px; margin-left: 3px; }
        .ffah-status { flex: 1; color: #c9c9c9; min-width: 0; }
        .ffah-status:empty { display: none; }
        .ffah-status.ffah-err { color: #ff8a8d; }
        .ffah-body { padding: 8px; border-top: 1px solid #3a3a3a; }
        .ffah-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 6px 8px; margin-bottom: 6px; }
        .ffah-f { display: flex; flex-direction: column; gap: 2px; font-size: 11px; color: #b8b8b8; min-width: 0; }
        .ffah input[type=text], .ffah input[type=password], .ffah select { width: 100%; min-width: 0; height: 28px; margin: 0; padding: 4px 6px; background: #1d1d1d;
            color: #eee; border: 1px solid #555; border-radius: 4px; font: 12px Arial, sans-serif; }
        .ffah input.ffah-bad { border-color: #ff5c61; }
        .ffah-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; margin: 6px 0; }
        .ffah .ffah-row select, .ffah .ffah-row input[type=password], .ffah .ffah-row input[type=text] { width: auto; }
        .ffah-row > input { flex: 1; }
        .ffah-check { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
        .ffah-hint { font-size: 11px; color: #b8b8b8; }
        .ffah-btn { padding: 4px 9px; border: 1px solid #555; border-radius: 4px; background: #3a3a3a; color: #eee; cursor: pointer; font: 12px Arial, sans-serif; }
        .ffah-btn:hover { background: #454545; }
        .ffah-btn:disabled { opacity: .5; cursor: default; }
        .ffah-primary { background: #4CC261; border-color: #4CC261; color: #10241A; font-weight: bold; }
        .ffah-primary:hover { background: #3BAA4F; }
        .ffah-r { margin: 6px 0; padding: 6px 8px; border: 1px solid #444; border-left: 4px solid #666; border-radius: 4px; background: #222; }
        .ffah-r-yellow { border-left-color: #c8b400; } .ffah-r-orange { border-left-color: #e07b00; } .ffah-r-red { border-left-color: #d0202e; }
        .ffah-l1 { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
        .ffah-l1 b { color: #fff; font-weight: 700; margin-right: 2px; }
        .ffah-l2 { display: flex; flex-wrap: wrap; gap: 2px 12px; margin-top: 3px; color: #c9c9c9; font-size: 11px; }
        .ffah-pill { padding: 1px 6px; border-radius: 4px; background: #5a5a5a; color: #fff; font-weight: 600; white-space: nowrap; }
        .ffah-pill-yellow { background: #7d6f00; } .ffah-pill-orange { background: #a35a00; } .ffah-pill-red { background: #a80f2b; }
        .ffah-bid { color: #fff; font-weight: 700; }
        .ffah .ffah-l2 a { color: inherit; text-decoration: underline; }
        .ffah .ffah-l2 a.ffah-view { margin-left: auto; padding: 1px 10px; border: 1px solid #4CC261; border-radius: 4px; color: #4CC261; font-weight: 700; text-decoration: none; }
        .ffs a[href*="api.html"] { color: #4CC261; }
        li.ffah-found { outline: 3px solid #4CC261 !important; outline-offset: -3px; }
    `;
    document.head.appendChild(style);

    // ─── Start ───────────────────────────────────────────────────────────────
    let timer = null;
    function check() { timer = null; ensurePanel(); markFound(); try { syncPagination(); } catch (e) { console.warn('[Fat Frog AH Search] page numbers', e); } }
    new MutationObserver(muts => {
        if (timer || muts.every(m => (panel && panel.contains(m.target)) || m.target.closest?.('.ffah-pag-clone'))) return;
        timer = setTimeout(check, 200);
    }).observe(document.body, { childList: true, subtree: true });
    hub.onChange(() => { renderResults(); if (!loading) idleStatus(); }); // Lily Pad's number format or shared key changed
    check();
})();
