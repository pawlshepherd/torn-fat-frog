// ==UserScript==
// @name         Fat Frog Reviver
// @namespace    fatfrog.torn.fat-frog-reviver
// @version      0.9.0
// @description  Fast revive buttons on the hospital list and profiles, a one-press Revive bar, a different minimum success chance per faction (contracts), and early discharge skipping. Works without an API key; an optional key reads your revive energy cost.
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/hospitalview.php*
// @match        https://www.torn.com/profiles.php*
// @run-at       document-end
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-reviver.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-reviver.user.js
// @fatfrog-id   fat-frog-reviver
// @fatfrog-icon M52 58h16v14h14v16H68v14H52V88H38V72h14Z
// @fatfrog-summary Fast revive buttons and a one-press Revive bar for the hospital list and profiles, with per-faction contract minimums
// @fatfrog-notes The "You take a trip down to the hospital" message is hidden on the hospital page (switch it back on in the Hospital tab). Faction contracts by ID or name; skip early discharge patients.
// @fatfrog-page Hospital | https://www.torn.com/hospitalview.php
// @fatfrog-page Profiles | https://www.torn.com/profiles.php
// @fatfrog-key minimal optional
// @fatfrog-key-why Reads your faction perks to work out what a revive costs you in energy, and looks up a faction by name or ID when you add a contract
// @fatfrog-key-selections user.perks, faction.basic, faction.search
// @fatfrog-tos-storage Only locally (settings, contracts, energy cost)
// @fatfrog-tos-sharing Nobody
// @fatfrog-tos-purpose Personal gain (faster revive actions in Torn)
// @fatfrog-tos-key Not stored / Not shared (optional: the Lily Pad key is used)
// @fatfrog-tos-level Minimal (optional; your faction perks, faction names)
// ==/UserScript==

/*
 * COMPLIANCE: makes no requests to Torn's pages. All revive actions are user-initiated
 * clicks that trigger a single page action (one Torn request per click). No automated
 * requests to torn.com. Settings are stored in this browser only.
 *
 * Optional API key (hospital page only): if Lily Pad (or Torn PDA) supplies a key, the
 * script calls api.torn.com ONCE an hour (and when you press "Check") with selection `perks`
 * to read your faction's revive energy cost. Automated api.torn.com calls are allowed. The
 * key is never stored by this script and is sent nowhere else. Without a key nothing is
 * requested and you set the cost by hand.
 *
 * Faction contracts: when you add a faction on the Contracts tab (ID or name) and a key is available, the script calls
 * api.torn.com once (faction basic info, or a faction search by name) to fill in that faction's ID and name. Only what you typed
 * is sent, to api.torn.com only. The contracts list is stored in this browser only.
 *
 * Revive bar (profile page): a thin bar above a hospitalised player's profile. Each tap clicks exactly ONE of Torn's own
 * buttons: Revive, then (after Torn shows the chance) Yes, or No if that chance is under your minimum, then Okay. It never
 * clicks on its own; the page watcher only redraws the bar.
 *
 * Revive bar (hospital page): the bar only READS the list you are looking at to pick a
 * patient. Each press of its button does exactly ONE thing: it clicks Torn's own Revive link
 * for that patient, or (if Torn then asks "are you sure?") Torn's own Yes button, or, if the chance Torn shows is under your minimum, Torn's own Revive link for the next player (never both in one press). It never
 * revives on its own, never loops over several patients, and ignores presses for a moment
 * after each click. Timers and the page watcher only redraw the bar. When nobody on the page
 * can be revived, the bar shows three buttons: "Next page" and "Page 1" each click Torn's own
 * page link once, and "Reload" reloads the page once. Each is one press, one action.
 *
 * Terms of Service (the same words as the @fatfrog-tos-… lines in the header)
 * - Data Storage: Only locally (settings, contracts, energy cost)
 * - Data Sharing: Nobody
 * - Purpose of Use: Personal gain (faster revive actions in Torn)
 * - Key Storage & Sharing: Not stored / Not shared (optional: the Lily Pad key is used)
 * - Key Access Level: Minimal (optional; your faction perks, faction names)
 */

(function () {
  'use strict';

  // ── Settings (keep existing storage key so current users don't lose settings) ──────────
  const STORE = 'upscript';
  const DEFAULTS = {
    'fastRevive.threshold': 60,        // ONE minimum success chance: Revive buttons are hidden below it and the bar only picks patients at or above it (0 = no minimum)
    'contracts': [],                   // faction contracts: [{ id, name, tag, text, min }], a different minimum chance for that faction's members
    'fastRevive.skipDischarge': false, // skip patients Torn says have early discharge
    'fastRevive.energyCost': 75,       // energy one revive costs you (75 normally, down to 25 with faction perks)
    'profile.bar': true,      // the thin Revive bar above a profile
    'bar.enabled': true,      // the Revive bar on the hospital page
    'bar.hideTrip': true,     // hide Torn's "You take a trip down to the hospital..." message
    'bar.od': false,          // only patients hospitalised for an overdose ("overdose" in the reason)
    'bar.online': false,      // only patients showing as online (green dot)
    'bar.idle': false         // only patients showing as idle (yellow dot)
  };
  let s;
  try { s = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(STORE)) || {}); } catch (e) { s = Object.assign({}, DEFAULTS); }
  let onSave = () => {};   // the hospital page hooks its bar in here
  const save = (patch) => { Object.assign(s, patch); localStorage.setItem(STORE, JSON.stringify(s)); onSave(); };

  // >>> fatfrog-client (copied from lib/fat-frog-hub-client.js by tools/build.js; don't edit here) >>>
  /* ------------------------------------------------------------------
   * Fat Frog Hub client v3, copied into each Fat Frog script by tools/build.js (don't edit copies).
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
   *   const key = hub.key(mySettings.apiKey);          // own key wins, then hub key, then PDA key
   * ------------------------------------------------------------------ */
  function FatFrogHubClient(meta) {
    const EV = 'fatfrog:hub:';
    const STORE = 'fatfrog:hub:v1';
    const PDA = '###PDA-APIKEY###';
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
    const titleHost = () => document.querySelector('div[class^="titleContainer"], div[class*=" titleContainer"], .content-title');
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
    const CLIENT_STAMP = '2026-12-10c';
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
      // Open this script's settings: as a page in the hub if installed, otherwise its own pop-up.
      openSettings: (tab) => {
        if (api.installed() && settings) {
          document.dispatchEvent(new CustomEvent(EV + 'open', { detail: JSON.stringify({ id: meta.id, tab: tab || '' }) }));
        } else if (settings) openPanel(meta.id, tab);
        else if (typeof meta.onOpenSettings === 'function') meta.onOpenSettings();
      },
      settings: () => { const s = Object.assign({ numberFormat: 'full', timeFormat: 'tct' }, read()); delete s.apiKey; return s; },
      key: (own) => own || read().apiKey || (PDA.includes('#') ? '' : PDA),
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

  // ── Icon: filled cross polygon (medical / Red Cross style) ───────────────────────────────
  // A solid cross shape drawn as a closed polygon on the 120×120 frog grid.
  // Rendered via frogSvg() as fill="none" stroke="#fff" stroke-width="7",
  // which outlines the polygon edges — producing a clean cross silhouette.
  // Path: M52 58h16v14h14v16H68v14H52V88H38V72h14Z
  const ICON_PATH = 'M52 58h16v14h14v16H68v14H52V88H38V72h14Z';

  // ── Revive energy cost (optional API key) ───────────────────────────────────────────────
  // Faction perk wording: "+ Reduce reviving cost down to x energy". Torn's base cost is 75.
  let costSeen = '';
  const COST_KEY = 'fatfrog:reviver:cost';
  let costInfo = null;                       // { cost, at, tail } from the last check
  try { costInfo = JSON.parse(localStorage.getItem(COST_KEY)) || null; } catch (e) { costInfo = null; }
  let costErr = '';
  let costBusy = null;
  const keyTail = (k) => String(k || '').slice(-4);
  const apiKey = () => hub.key('');          // Lily Pad key, or the Torn PDA key; Reviver has no key of its own
  function parseCost(data) {
    let cost = null;
    costSeen = '';
    Object.keys(data || {}).forEach((k) => {
      if (!/_perks$/.test(k) || !Array.isArray(data[k])) return;
      data[k].forEach((perk) => {
        if (typeof perk !== 'string' || !/reviv/i.test(perk) || !/(cost|energy)/i.test(perk)) return;
        const n = +((perk.match(/(\d+)/) || [])[1]);
        if (!n) return;
        // "down to 25" / "to 25 energy" = the cost itself. Any other reduction wording ("reduced by 50", "-50", "reduction 50") = an amount taken off 75.
        const isTarget = /down to|\bto\s+\d+\s*(energy|e\b)/i.test(perk);
        const c = isTarget ? n : (/(reduc|decreas|lower|less|discount|cheaper|-\s*\d)/i.test(perk) ? 75 - n : n);
        if (cost === null || c < cost) { cost = c; costSeen = perk.trim(); }
      });
    });
    return cost === null ? 75 : Math.max(25, Math.min(75, cost));
  }
  // Calls api.torn.com only (allowed to run automatically). At most once an hour unless forced.
  function fetchCost(force) {
    const key = apiKey();
    if (!key || costBusy) return costBusy || Promise.resolve();
    if (!force && costInfo && costInfo.tail === keyTail(key) && Date.now() - costInfo.at < 60 * 60e3) return Promise.resolve();
    costBusy = fetch('https://api.torn.com/user/?selections=perks&comment=FatFrogReviver&key=' + encodeURIComponent(key), { credentials: 'omit' })
      .then((r) => r.json())
      .then((d) => {
        if (d.error) throw new Error(d.error.code === 2 ? 'Torn says the key is not correct.' : d.error.code === 16 ? 'this key can\'t read perks (it needs Minimal access).' : 'Torn API error ' + d.error.code + '.');
        costInfo = { cost: parseCost(d), at: Date.now(), tail: keyTail(key), seen: costSeen };
        costErr = '';
        try { localStorage.setItem(COST_KEY, JSON.stringify(costInfo)); } catch (e) { /* ignore */ }
      })
      .catch((e) => { costErr = (e && e.message) || 'the Torn API could not be reached.'; })
      .then(() => { costBusy = null; onSave(); });
    return costBusy;
  }
  const costFromKey = () => (costInfo && apiKey() && costInfo.tail === keyTail(apiKey()) ? costInfo.cost : null);

  // ── Faction contracts ─────────────────────────────────────────────────────────────────────
  // A contract is a faction with its own minimum success chance, used instead of the normal minimum for that
  // faction's members. A faction can be typed as its ID (7049) or its full name; once the faction is known by
  // ID, both are treated the same. Tags are not used: they are not unique and profiles don't show them. Looking a faction up uses api.torn.com only (allowed to run automatically).
  const baseMin = () => Number(s['fastRevive.threshold']) || 0;
  const eqi = (a, b) => !!a && !!b && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
  const contractLabel = (c) => ([c.name || (eqi(c.text, c.tag) ? '' : c.text), c.tag ? '[' + c.tag + ']' : ''].filter(Boolean).join(' ') || 'Faction') + (c.id ? ' · #' + c.id : '');
  function factionOfRow(li) {          // hospital rows show the faction tag picture and link
    const a = li && li.querySelector('a.user.faction[href*="ID="]');
    if (!a) return null;
    const m = (a.getAttribute('href') || '').match(/[?&]ID=(\d+)/);
    const img = a.querySelector('img');
    return { id: m ? m[1] : '', tag: img ? (img.getAttribute('alt') || img.getAttribute('title') || '').trim() : '', name: '' };
  }
  function factionOfProfile() {        // profiles show the faction name as a link in the info table
    const a = document.querySelector('.info-table a[href*="step=profile"][href*="ID="]:not([href*="userID"])');
    if (!a) return null;
    const m = (a.getAttribute('href') || '').match(/[?&]ID=(\d+)/);
    return { id: m ? m[1] : '', tag: '', name: (a.textContent || '').trim() };
  }
  function contractFor(f) {
    if (!f) return null;
    const list = s.contracts || [];
    for (const c of list) {
      let hit = false;
      if (c.id && f.id) hit = String(c.id) === String(f.id);       // the ID settles it
      else {
        const t = c.text || '';
        hit = eqi(c.name, f.name) || eqi(t, f.name) || (!!t && /^\d+$/.test(t) && t === f.id);
        if (hit && !c.id && f.id) {      // first time we see this faction by ID: remember it, so name and ID both match from now on
          c.id = f.id; c.name = c.name || f.name || '';
          try { localStorage.setItem(STORE, JSON.stringify(s)); } catch (e) { /* ignore */ }
        }
      }
      if (hit) return c;
    }
    return null;
  }
  // The minimum that applies to a hospital row / the profile on screen: the contract's, else the normal one.
  const minInfoFor = (f) => { const c = contractFor(f); return { min: c ? Number(c.min) || 0 : baseMin(), contract: !!c }; };
  const minForRow = (li) => minInfoFor(factionOfRow(li));
  const minForProfile = () => minInfoFor(factionOfProfile());

  function apiJson(url) {
    return fetch(url, { credentials: 'omit' }).then((r) => r.json()).then((d) => {
      if (d && d.error) throw new Error(d.error.code === 2 ? 'Torn says the key is not correct.' : 'Torn API error ' + (d.error.code || '') + '.');
      return d;
    });
  }
  // Fill in id / name / tag for a typed faction. Without a key it is kept as typed and matched by text, and the
  // first player from that faction you see fills in the rest.
  async function resolveFaction(text) {
    const t = text.trim();
    const entry = /^\d+$/.test(t) ? { id: t, name: '', tag: '', text: '' } : { id: '', name: '', tag: '', text: t };
    const key = apiKey();
    if (!key) return { entry, note: 'No API key set, so it will be matched as typed' + (entry.id ? '' : ' (full name, on profiles) and completed the first time you see a player from that faction on a profile') + '.' };
    try {
      if (entry.id) {
        const d = await apiJson('https://api.torn.com/faction/' + encodeURIComponent(entry.id) + '?selections=basic&comment=FatFrogReviver&key=' + encodeURIComponent(key));
        entry.name = d.name || ''; entry.tag = d.tag || '';
        return { entry, note: entry.name ? '' : 'Torn returned no name for that ID.' };
      }
      const d = await apiJson('https://api.torn.com/v2/faction/search?name=' + encodeURIComponent(t) + '&limit=20&comment=FatFrogReviver&key=' + encodeURIComponent(key));
      let arr = [];
      Object.keys(d || {}).forEach((k) => { if (Array.isArray(d[k]) && d[k].some((x) => x && x.id)) arr = d[k]; });
      const hit = arr.find((x) => eqi(x.name, t));
      if (hit) { entry.id = String(hit.id); entry.name = hit.name || ''; entry.tag = hit.tag || ''; entry.text = ''; return { entry, note: '' }; }
      return { entry: null, note: 'Torn found no faction with that exact name. Use the faction\'s full name or its ID (tags can\'t be used).' };
    } catch (e) {
      return { entry, note: 'Couldn\'t look it up (' + ((e && e.message) || 'the Torn API could not be reached') + '), so it will be matched as typed.' };
    }
  }

  // ── Lily Pad registration ──────────────────────────────────────────────────────────────────────
  const hub = FatFrogHubClient({
    id: 'fat-frog-reviver',
    name: 'Fat Frog Reviver',
    version: '0.9.0',
    keyOptional: true,                 // works without a key; with one, the revive energy cost is read from faction perks
    keyUse: 'none',
    selections: { user: ['perks'] },
    pageUrl: 'https://www.torn.com/hospitalview.php',  // where Lily Pad sends you when Reviver isn't running
    pageName: 'Hospital',
    access: 'minimal',
    reason: 'Optional: reads your faction perks for the revive energy cost, and looks up factions you add as contracts',
    hasOwnKey: false,
    iconPath: ICON_PATH,
    visibility: 'public',
    settings: {
      tabs: [
        { id: 'general',  label: 'Reviving' },
        { id: 'contracts', label: 'Contracts' },
        { id: 'hospital', label: 'Hospital' },
        { id: 'profile',  label: 'Profile' }
      ],
      render(tab, el) {
        const ui = hub.ui;
        if (tab === 'general') {
          const key = apiKey();
          const costText = () => (!key ? 'No API key set. Add one in Lily Pad (Minimal access) and your revive cost is read from your faction perks; until then the number below is used.'
            : costFromKey() != null ? 'From your API key: ' + costFromKey() + ' energy per revive' + (costInfo && costInfo.seen ? ' (perk "' + costInfo.seen + '").' : ' (no revive perk found, so the base cost).')
            : costErr ? 'Couldn\'t read your faction perks: ' + costErr : 'Reading your faction perks…');
          const costNote = ui.note('');
          const costSpan = document.createElement('span');
          costSpan.textContent = costText();
          costNote.append(costSpan);
          if (key) {
            const again = document.createElement('button');
            again.type = 'button';
            again.className = 'ffs-btn';
            again.textContent = 'Check again';
            // compact and floated right, so it never changes the height of the line
            again.style.cssText = 'float:right;height:22px;padding:0 8px;margin:0 0 0 8px;font-size:11px';
            again.addEventListener('click', () => { costSpan.textContent = 'Checking…'; fetchCost(true).then(() => { costSpan.textContent = costText(); }); });
            costNote.prepend(again);
          }
          el.append(
            ui.group('Who to revive'),
            ui.number({
              label: 'Minimum success chance',
              hint:  'Hospital and profiles. If Torn shows a lower chance, the bar turns red instead of reviving. 0 = no minimum. Factions with a contract (Contracts tab) use their own.',
              suffix: '%',
              min: 0, max: 100, step: 1,
              value: s['fastRevive.threshold'],
              onChange: (v) => save({ 'fastRevive.threshold': v === null ? 0 : Math.max(0, Math.min(100, Math.round(v))) })
            }),
            ui.toggle({
              label: 'Skip early discharge patients',
              hint:  'Torn mentions early discharge in its confirmation line for some patients. When on, those are skipped like a too-low chance.',
              value: s['fastRevive.skipDischarge'],
              onChange: (v) => save({ 'fastRevive.skipDischarge': v })
            }),
            ui.group('Energy'),
            costNote,
            ui.number({
              label: 'Energy per revive',
              hint:  'Normally 75, down to 25 with faction perks. Used when there is no API key. Bars stop below this much energy.',
              suffix: 'E',
              min: 25, max: 75, step: 1,
              value: s['fastRevive.energyCost'],
              onChange: (v) => save({ 'fastRevive.energyCost': v === null ? 75 : Math.max(25, Math.min(75, Math.round(v))) })
            })
          );
        } else if (tab === 'contracts') {
          let msg = '';
          const draw = () => { el.textContent = ''; fill(); };
          const setList = (list) => { save({ contracts: list }); draw(); };
          const fill = () => {
            const list = (s.contracts || []).slice();
            el.append(
              ui.group('Faction contracts'),
              ui.note('Some factions pay for their players to be revived above a set success chance. Add a faction here and its members use that chance instead of the normal minimum (on the Reviving tab), on the hospital list and on profiles.')
            );
            if (!list.length) el.append(ui.note('No contracts yet.'));
            list.forEach((c, i) => {
              const r = ui.number({
                label: contractLabel(c),
                hint: c.id ? '' : 'Matched by the full name "' + (c.text || c.name || '') + '" on profiles until its ID is known. Remove and re-add by ID if it never matches.',
                suffix: '%', min: 0, max: 100, step: 1, value: c.min,
                onChange: (v) => { const l = (s.contracts || []).slice(); l[i] = Object.assign({}, l[i], { min: v === null ? 0 : Math.max(0, Math.min(100, Math.round(v))) }); save({ contracts: l }); }
              });
              const rm = document.createElement('button');
              rm.type = 'button'; rm.className = 'ffs-btn'; rm.textContent = 'Remove';
              rm.style.cssText = 'margin-left:8px;height:26px;padding:0 8px;font-size:11px';
              rm.addEventListener('click', () => { const l = (s.contracts || []).slice(); l.splice(i, 1); msg = ''; setList(l); });
              (r.lastElementChild || r).append(rm);
              el.append(r);
            });
            el.append(ui.group('Add a contract'));
            const tRow = ui.text({ label: 'Faction', hint: 'Faction ID or full name: 7049 and 39th Street Healers mean the same faction. Tags can\'t be used.', placeholder: '7049' });
            const mRow = ui.number({ label: 'Minimum success chance', suffix: '%', min: 0, max: 100, step: 1, value: baseMin() });
            const tIn = tRow.querySelector('input'), mIn = mRow.querySelector('input');
            const add = ui.button({
              label: '', text: 'Add contract', primary: true,
              onClick: async (ev) => {
                const text = tIn.value.trim();
                if (!text) { msg = 'Type a faction ID or name first.'; draw(); return; }
                const min = Math.max(0, Math.min(100, Math.round(Number(mIn.value) || 0)));
                ev.target.disabled = true; ev.target.textContent = 'Adding…';
                const r = await resolveFaction(text);
                const l = (s.contracts || []).slice();
                const e = r.entry;
                if (!e) { msg = r.note; draw(); return; }
                const dup = l.findIndex((c) => (e.id && String(c.id) === String(e.id)) || (e.text && (eqi(c.text, e.text) || eqi(c.name, e.text))) || (e.name && eqi(c.name, e.name)));
                if (dup >= 0) { l[dup] = Object.assign({}, l[dup], e, { min }); msg = 'Updated the existing contract. ' + r.note; }
                else { l.push(Object.assign(e, { min })); msg = 'Added ' + contractLabel(e) + '. ' + r.note; }
                setList(l);
              }
            });
            el.append(tRow, mRow, add);
            if (msg) el.append(ui.note(msg.trim()));
          };
          fill();
        } else if (tab === 'hospital') {
          const draw = () => { el.textContent = ''; fill(); };
          const set = (patch) => { save(patch); draw(); };
          const fill = () => {
            el.append(
              ui.group('Revive bar'),
              ui.toggle({ label: 'Show the Revive bar', hint: 'Under the page title. Each tap does one thing: opens the best patient\'s Revive, then confirms it. It never revives on its own.', value: s['bar.enabled'], onChange: (v) => set({ 'bar.enabled': v }) }),
              ui.toggle({ label: 'Hide the \"trip to the hospital\" message', hint: 'Hides Torn\'s \"You take a trip down to the hospital to see who\'s been unlucky today.\" bar. Only a display change.', value: s['bar.hideTrip'], onChange: (v) => set({ 'bar.hideTrip': v }) }),
              ui.group('Only revive players who are'),
              ui.toggle({ label: 'Overdosed', hint: 'Their reason says overdose. Picked first.', value: s['bar.od'], onChange: (v) => set({ 'bar.od': v }) }),
              ui.toggle({ label: 'Online', hint: 'Green dot.', value: s['bar.online'], onChange: (v) => set({ 'bar.online': v }) }),
              ui.toggle({ label: 'Idle', hint: 'Yellow dot.', value: s['bar.idle'], onChange: (v) => set({ 'bar.idle': v }) })
            );
            el.append(ui.note(s['bar.od'] || s['bar.online'] || s['bar.idle'] ? 'A patient who matches any switched-on rule counts.' : 'All three off: any patient counts.'));
          };
          fill();
        } else {
          el.append(
            ui.group('Revive bar'),
            ui.toggle({
              label: 'Show the Revive bar on profiles',
              hint:  'A thin bar above a hospitalised player\'s profile: tap to open Revive, tap again to confirm. On desktop, press R for the same tap.',
              value: s['profile.bar'],
              onChange: (v) => save({ 'profile.bar': v })
            })
          );
        }
      }
    }
  });

  // ── One click, and the page must not move ─────────────────────────────────────────────────
  // Torn focuses its confirmation box after our click, and the browser scrolls to it. For one second after
  // each of this script's own clicks, scrolling is blocked (focus never scrolls, scrollIntoView / scrollTo do
  // nothing), then everything is put back exactly as it was. Your own scrolling is never touched.
  let held = null, heldTimer = null;
  function holdScroll() {
    if (!held) {
      const of = HTMLElement.prototype.focus, osi = Element.prototype.scrollIntoView;
      const w = { scrollTo: window.scrollTo, scrollBy: window.scrollBy, scroll: window.scroll };
      HTMLElement.prototype.focus = function (o) { return of.call(this, Object.assign({}, o, { preventScroll: true })); };
      Element.prototype.scrollIntoView = function () {};
      window.scrollTo = window.scrollBy = window.scroll = function () {};
      held = { of, osi, w };
    }
    clearTimeout(heldTimer);
    heldTimer = setTimeout(() => {
      HTMLElement.prototype.focus = held.of;
      Element.prototype.scrollIntoView = held.osi;
      window.scrollTo = held.w.scrollTo; window.scrollBy = held.w.scrollBy; window.scroll = held.w.scroll;
      held = null;
    }, 1000);
  }
  // The script's only way of clicking Torn's own links: one real click per tap.
  function click1(el) { holdScroll(); el.click(); }

  // ── Energy (shared by the hospital and profile pages) ─────────────────────────────────────
  // Your energy, read from Torn's sidebar bar (e.g. "150/150"). Not yet checked live; if it can't be
  // read, nothing is blocked.
  function readEnergy() {
    const v = document.querySelector('a[class*="energy_"] [class*="bar-value"], [class*="energy_"] [class*="bar-value"]');
    const m = ((v && v.textContent) || '').match(/(\d+)\s*\/\s*(\d+)/);
    return m ? { cur: +m[1], max: +m[2] } : null;
  }
  // Cost: the API key's faction perk first; with no key (or none readable), the number set by hand (75 by default).
  const energyCost = () => Math.max(1, costFromKey() != null ? costFromKey() : Number(s['fastRevive.energyCost']) || 75);
  function energyShort() {
    const e = readEnergy();
    return e && e.cur < energyCost() ? `Not enough energy (${e.cur}, a revive costs ${energyCost()})` : '';
  }

  // ══════════════════════════════════════════════════════════════════════════════════════════
  //  HOSPITAL PAGE  (hospitalview.php)
  // ══════════════════════════════════════════════════════════════════════════════════════════
  if (location.pathname.startsWith('/hospitalview.php')) {

    // The shared Fat Frog button (from the client above) handles settings access.
    // This script no longer adds its own cog.

    // ── Revive buttons ───────────────────────────────────────────────────────────────────
    //
    // Each row in the hospital list looks like:
    //   <li> ... <div class="torn-item__actions"> ... revive link ... </div> </li>
    //
    // We add a "Revive" button that clicks the existing revive link (one click → one request).
    // On first click the button turns red and shows "YES?"; second click confirms by clicking
    // the existing "Yes" confirmation that Torn shows.
    //

    const REVIVE_BTN_CLASS   = 'ffreviver-btn';
    const REVIVE_BTN_CONFIRM = 'ffreviver-btn-confirm';
    const REVIVE_SEL = 'a[href*="revive"]:not(.reviveNotAvailable), a[class*="revive"]:not(.reviveNotAvailable)';


    function extractChance(row) {
      // The revive success chance appears in a title/tooltip on the revive link, e.g.
      // "79.60% chance of success" or just as text near the link. We look for a % figure
      // anywhere in the row's text content as a fallback.
      const link = row.querySelector(REVIVE_SEL);
      if (!link) return null;
      // Torn's rows carry no percentage. Once you press Torn's own Revive link, its confirmation
      // text in .confirm-revive shows the chance, so read it from there when it is present.
      const cm = ((row.querySelector('.confirm-revive') || {}).textContent || '').match(/([\d.]+)\s*%/);
      if (cm) return parseFloat(cm[1]);
      const src = (link.title || link.getAttribute('data-title') || link.closest('[title]')?.title || '');
      const m = src.match(/([\d.]+)\s*%/);
      if (m) return parseFloat(m[1]);
      return null;
    }

    function addHospitalButtons(row) {
      if (row.querySelector('.' + REVIVE_BTN_CLASS)) return; // already added

      const reviveLink = row.querySelector(REVIVE_SEL);
      if (!reviveLink) return;

      // Sit on the reason line (floated right, like the pill) so the button never forces a new row.
      const container = row.querySelector('.reason') || row.querySelector('.info-wrap') || reviveLink.parentElement || row;

      // Revive button — 2-click flow
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = REVIVE_BTN_CLASS;
      const label = 'Revive';
      btn.textContent = label;
      btn.style.cssText = [
        'float:right',
        'margin:0 0 2px 6px',
        'padding:3px 8px',
        'background:#3BAA4F',
        'color:#10241A',
        'border:none',
        'border-radius:4px',
        'font-size:12px',
        'font-weight:bold',
        'cursor:pointer',
        'line-height:1.4'
      ].join(';');

      btn.addEventListener('click', () => {
        if (energyShort()) {
          btn.textContent = 'Low energy';
          setTimeout(() => { btn.textContent = label; }, 1500);
          return;
        }
        // One press: Torn's own link, one click. First press = Torn's Revive link (Torn then asks "Yes / No"
        // in the row); the next press = Torn's Yes.
        const yes = yesFor(row);
        if (yes) {
          if (dischargeSkip(row)) { btn.textContent = 'Early discharge'; btn.disabled = true; return; }
          const cc = extractChance(row), mn = minForRow(row).min;
          if (cc !== null && mn > 0 && cc < mn) {   // under your minimum: Torn's No, not a revive
            btn.textContent = 'Too low ' + cc.toFixed(0) + '%'; btn.disabled = true;   // nothing is clicked; Torn's line stays as it is
            return;
          }
          btn.textContent = '…'; btn.disabled = true; click1(yes); return;
        }
        click1(reviveLink);
        btn.textContent = '…';
        setTimeout(() => {
          if (!yesFor(row)) { btn.disabled = true; return; }
          const cc = extractChance(row), mn = minForRow(row).min;
          if (dischargeSkip(row)) { btn.textContent = 'Early discharge'; btn.disabled = true; } else
          if (cc !== null && mn > 0 && cc < mn) { btn.textContent = 'Too low ' + cc.toFixed(0) + '%'; btn.disabled = true; } else btn.textContent = 'Confirm';
        }, 500);
      });

      container.insertBefore(btn, container.firstChild);
    }

    // Torn's own "You take a trip down to the hospital..." message: hidden (display only, nothing is sent or clicked).
    function tripMessage() {
      document.querySelectorAll('.msg-info-wrap').forEach((w) => {
        const hide = !!s['bar.hideTrip'] && /take a trip down to the hospital/i.test(w.textContent || '');
        if (w.classList.contains('ffrb-trip') !== hide) w.classList.toggle('ffrb-trip', hide);
      });
    }
    function scanHospitalRows() {
      tripMessage();
      document.querySelectorAll('.users-list li, .hospital-list li, [class*="user-"] li, li[class*="user"]').forEach(addHospitalButtons);
      // Broader fallback: any li containing a revive link
      document.querySelectorAll('li').forEach((li) => {
        const l = li.querySelector(REVIVE_SEL);
        if (l && l.closest('li') === li) addHospitalButtons(li);
      });
    }

    scanHospitalRows();
    new MutationObserver(scanHospitalRows).observe(document.body, { childList: true, subtree: true });

    // ── Revive bar ───────────────────────────────────────────────────────────────────────
    // A bar under the page title. It reads the hospital list you are viewing and picks ONE
    // patient: over your minimum success %, and (if switched on) overdosed, online and/or idle. One
    // press = one click on Torn's own Revive link; if Torn then shows its own confirmation,
    // the next press = one click on Torn's Yes. Nothing is ever clicked without a press.
    //
    // Not yet checked on the live page: the status-icon markup for "online", the wording Torn
    // uses for an overdose, and the class of Torn's confirmation button (.confirm-action-yes).
    const ONLINE_SEL = '#iconTray li[title*="Online" i], #iconTray [aria-label="Online"], [class*="user-status-16-Online"], [class*="user-status"][title*="Online" i], [class*="user-status"][aria-label*="Online" i], svg[fill*="status_online" i], svg[fill*="online" i]';
    const IDLE_SEL = '#iconTray li[title*="Idle" i], #iconTray [aria-label="Idle"], [class*="user-status-16-Idle"], [class*="user-status"][title*="Idle" i], [class*="user-status"][aria-label*="Idle" i], svg[fill*="status_idle" i], svg[fill*="idle" i]';
    const CONFIRM_SEL = '.confirm-action-yes';
    let bar = null, ui = {};
    let pending = null;       // the patient whose Revive link was pressed, while Torn's confirmation is showing
    let locked = false;       // a short pause after each click, so a double tap can't act twice
    let barMsg = '';

    function readPatient(li, idx) {
      if (li.classList.contains('ffrb-done') || li.classList.contains('ffrb-skip')) return null;
      const link = li.querySelector(REVIVE_SEL);
      if (!link || link.closest('li') !== li) return null;   // each row holds a small <li> icon tray; only the row itself counts
      const nameEl = li.querySelector('a.user.name, a[href*="profiles.php?XID"]');
      const img = nameEl && nameEl.querySelector('img[alt], img[title]');
      // Honor-bar names are a picture (alt/title holds the name); other scripts add badges to the link text.
      const name = ((img && (img.getAttribute('alt') || img.getAttribute('title'))) || (nameEl && nameEl.textContent) || '')
        .replace(/\s*\[\d+\]\s*$/, '').replace(/\s+/g, ' ').trim() || 'player';
      const reasonEl = li.querySelector('.reason, [class*="reason"]');
      const od = /overdos/i.test((reasonEl || li).textContent || '');
      const online = !!li.querySelector(ONLINE_SEL);
      const idle = !online && !!li.querySelector(IDLE_SEL);
      return { li, link, idx, name, chance: extractChance(li), od, online, idle };
    }
    const patients = () => [...document.querySelectorAll('li')].map(readPatient).filter(Boolean)
      .map((p, i) => Object.assign(p, { idx: i }));

    function plan() {
      const all = patients();
      const min = Number(s['fastRevive.threshold']) || 0;
      const wantOd = !!s['bar.od'], wantOn = !!s['bar.online'], wantIdle = !!s['bar.idle'];
      const focus = wantOd || wantOn || wantIdle;   // all three off: any patient
      const tier = (p) => (wantOd && p.od ? 0 : 1);
      all.forEach((p) => {
        const pm = minForRow(p.li).min;
        p.ok = !dischargeSkip(p.li) && (p.chance === null || p.chance >= pm) && (!focus || (wantOd && p.od) || (wantOn && p.online) || (wantIdle && p.idle));
      });
      const eligible = all.filter((p) => p.ok).sort((a, b) => tier(a) - tier(b) || (b.chance === null ? -1 : b.chance) - (a.chance === null ? -1 : a.chance) || a.idx - b.idx);
      return { all, eligible, target: eligible[0] || null, focus, min };
    }

    // Torn's own "Revive X has a N% chance of success and will use E energy. Yes / No" line appears inside that
    // row's .confirm-revive after you press its Revive link. Find that row's Yes link by its wording.
    function yesFor(li) {
      if (!li) return null;
      const c = li.querySelector('.confirm-revive');
      const hit = c && [...c.querySelectorAll('a, button, [role="button"]')].find((e) => /^\s*yes\s*$/i.test(e.textContent || ''));
      return hit || li.querySelector(CONFIRM_SEL) || null;
    }
    function confirmShowing() { return pending ? yesFor(pending.li) : null; }
    // Torn's own chance for the patient being confirmed is below your minimum: don't revive, skip them.
    function belowMin() {
      if (!pending || !yesFor(pending.li)) return null;
      const c = extractChance(pending.li), min = minForRow(pending.li).min;
      return c !== null && min > 0 && c < min ? c : null;
    }
    // Torn adds "Early Discharge is available for this patient." to its confirmation line for some patients.
    const DISCHARGE_RE = /early\s+discharge/i;
    function dischargeSkip(li) {
      if (!s['fastRevive.skipDischarge'] || !li || !yesFor(li)) return false;
      const c = li.querySelector('.confirm-revive');
      return !!(c && DISCHARGE_RE.test(c.textContent || ''));
    }
    function noFor(li) {
      const c = li && li.querySelector('.confirm-revive');
      return (c && [...c.querySelectorAll('a, button, [role="button"]')].find((e) => /^\s*no\s*$/i.test(e.textContent || ''))) || null;
    }

    function press() {
      if (locked) return;
      const yes = confirmShowing();
      if (!yes && energyShort()) { refreshBar(); return; }
      const low = yes && belowMin();
      const disch = !!yes && dischargeSkip(pending.li);
      if (yes && (low !== null || disch)) {              // chance under your minimum: skip them; this press opens the NEXT player (one click)
        if (energyShort()) { refreshBar(); return; }
        const a = pending;
        a.li.classList.add('ffrb-skip');
        pending = null;
        const nb = plan().target;
        barMsg = 'Skipped ' + a.name + (disch ? ' (early discharge).' : ' (' + low.toFixed(0) + '% is under ' + minForRow(a.li).min + '%).');
        if (nb) {
          locked = true;
          pending = nb;
          click1(nb.link);                    // Torn's own Revive link for the next player: one click
          setTimeout(() => {
            if (!yesFor(nb.li) && pending === nb) { nb.li.classList.add('ffrb-done'); barMsg = 'Revive sent for ' + nb.name + '.'; pending = null; }
            refreshBar();
          }, 400);
        }
      } else if (yes) {                       // Torn is asking "are you sure?": this press is the Yes
        locked = true;
        pending.li.classList.add('ffrb-done');
        barMsg = 'Revive sent for ' + pending.name + '.';
        pending = null;
        click1(yes);
      } else {
        const p = plan().target;
        if (!p) return;
        locked = true;
        pending = p;
        barMsg = '';
        click1(p.link);                       // Torn's own Revive link: one click
        // If Torn asks for confirmation, the button becomes "Confirm"; if not, the revive was sent.
        setTimeout(() => {
          if (!yesFor(p.li) && pending === p) {
            p.li.classList.add('ffrb-done');
            barMsg = 'Revive sent for ' + p.name + '.';
            pending = null;
          }
          refreshBar();
        }, 400);
      }
      setTimeout(() => { locked = false; refreshBar(); }, 700);
      refreshBar();
    }

    function el(tag, cls, text) {
      const n = document.createElement(tag);
      if (cls) n.className = cls;
      if (text != null) n.textContent = text;
      return n;
    }

    // Torn's own page links (hash pagination). Pressing one only clicks that link.
    function pageInfo() {
      const links = [...document.querySelectorAll('a.page-number')];
      const active = links.find((a) => a.classList.contains('active'));
      const cur = active ? (+active.getAttribute('page') || 1) : 1;
      const last = Math.max(cur, ...links.map((a) => +a.getAttribute('page') || 0));
      const arrow = [...document.querySelectorAll('i.pagination-right')].filter((i) => !i.classList.contains('disable')).map((i) => i.closest('a')).find((a) => a && !a.classList.contains('disable'));
      const next = arrow || links.find((a) => +a.getAttribute('page') === cur + 1) || null;
      const first = links.find((a) => +a.getAttribute('page') === 1) || null;
      return { cur, last, next, first };
    }
    function navPress(kind) {
      if (locked) return;
      const pg = pageInfo();
      if (kind === 'reload') { locked = true; location.reload(); return; }
      const target = kind === 'first' ? pg.first : (pg.next || pg.first);   // past the last page, Next goes back to page 1
      if (!target || (kind === 'first' && pg.cur === 1)) return;
      locked = true;
      target.click();                                                        // Torn's own page link: one click
      setTimeout(() => { locked = false; refreshBar(); }, 700);
    }

    function buildBar() {
      bar = el('div', 'ffrb');
      bar.id = 'ffrb-bar';
      const go = el('button', 'ffrb-go');
      go.type = 'button';
      go.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); press(); });
      go.addEventListener('keydown', (e) => { if (e.repeat) e.preventDefault(); }); // a held key presses once
      const foot = el('div', 'ffrb-foot');
      const info = el('span', 'ffrb-info');
      const infoL = el('span', 'ffrb-infol'), infoS = el('span', 'ffrb-infos');
      info.append(infoL, infoS);
      const seg = el('span', 'ffrb-seg');
      // On a phone Online and Idle show status icons (drawn to match Torn's) instead of words.
      [['bar.od', 'OD', ''], ['bar.online', 'Online', 'online'], ['bar.idle', 'Idle', 'idle']].forEach(([k, label, kind]) => {
        const b = el('button', null);
        b.type = 'button';
        b.dataset.key = k;
        b.setAttribute('aria-label', label);
        if (kind) {
          b.dataset.kind = kind;
          b.append(el('span', 'ffrb-tx', label), el('span', 'ffrb-ic'));
        } else b.append(el('span', null, label));
        b.addEventListener('click', () => save({ [k]: !s[k] }));   // a setting only: no Torn request
        seg.append(b);
      });
      const cfg = el('button', 'ffrb-cfg');
      cfg.type = 'button';
      cfg.setAttribute('aria-label', 'Revive bar settings');
      cfg.textContent = '⚙️';                 // the same gear as Fat Frog Filters' panel
      cfg.addEventListener('click', (e) => { e.preventDefault(); hub.openSettings('bar'); });
      seg.append(cfg);                       // the cog is the last button of the chip bar
      foot.append(info, seg);
      // Shown instead of the big button when nobody on the page can be revived: Next page : Page 1 : Reload (2:1:2)
      const nav = el('div', 'ffrb-nav');
      const mk = (cls, kind) => {
        const b = el('button', 'ffrb-nb ' + cls);
        b.type = 'button';
        b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); navPress(kind); });
        b.addEventListener('keydown', (e) => { if (e.repeat) e.preventDefault(); });
        return b;
      };
      const nNext = mk('ffrb-n2', 'next'), nFirst = mk('ffrb-n1', 'first'), nReload = mk('ffrb-n2', 'reload');
      nav.append(nNext, nFirst, nReload);
      bar.append(go, nav, foot);
      ui = { go, info, infoL, infoS, seg, nav, nNext, nFirst, nReload };
    }

    function ensureBar() {
      if (!s['bar.enabled']) { if (bar && bar.isConnected) bar.remove(); return false; }
      if (bar && bar.isConnected) return true;
      const title = document.querySelector('.content-title');
      const list = document.querySelector('.users-list-title, .users-list, .hospital-list');
      if (!title && !list) return false;
      if (!bar) buildBar();
      if (title) {
        const next = title.nextElementSibling;
        (next && next.matches('hr') ? next : title).after(bar);
      } else list.before(bar);
      return true;
    }

    function refreshBar() {
      if (!ensureBar()) return;
      const p = plan();
      if (pending && !locked && !yesFor(pending.li)) pending = null;   // Torn's question went away (you pressed No)
      const yes = confirmShowing();
      const go = ui.go;
      go.textContent = '';
      let head, who = '', tone = 'grey', pill = '';
      const low = yes ? '' : energyShort();
      if (low && p.target) { head = 'Not enough energy'; who = low.replace('Not enough energy ', ''); }
      else if (yes && dischargeSkip(pending.li)) { head = 'Early discharge'; who = pending.name + ' has early discharge' + (p.target ? ' · tap to open ' + p.target.name : ' · nobody else here'); tone = 'red'; }
      else if (yes && belowMin() !== null) { head = 'Too low'; who = pending.name + ' is only ' + belowMin().toFixed(0) + '% (min ' + minForRow(pending.li).min + '%' + (minForRow(pending.li).contract ? ', contract' : '') + ')' + (p.target ? ' · tap to open ' + p.target.name : ' · nobody else here'); tone = 'red'; pill = belowMin().toFixed(0) + '%'; }
      else if (yes) { head = 'Confirm'; who = 'Torn is asking you to confirm reviving ' + pending.name; tone = 'green'; const cc = extractChance(pending.li); if (cc !== null) pill = cc.toFixed(0) + '%'; }
      else if (p.target) {
        head = 'Revive';
        const tags = [p.target.od ? 'OD' : '', p.target.online ? 'online' : '', p.target.idle ? 'idle' : ''].filter(Boolean).join(' · ');
        who = p.target.name + (tags ? ' · ' + tags : '');
        pill = p.target.chance === null ? '' : p.target.chance.toFixed(0) + '%';
        tone = 'green';
      } else { head = 'Nobody to revive'; who = p.all.length ? 'nobody matches your rules on this page' : 'nobody on this page'; }
      const nobody = !yes && !low && !p.target;
      go.style.display = nobody ? 'none' : '';
      ui.nav.style.display = nobody ? 'flex' : 'none';
      if (nobody) {
        const pg = pageInfo();
        const fill = (b, head2, sub) => { b.textContent = ''; b.append(el('b', null, head2)); if (sub) b.append(el('span', 'ffrb-who', sub)); };
        fill(ui.nNext, pg.cur < pg.last ? 'Next page' : 'Back to 1', 'page ' + pg.cur + (pg.last > 1 ? ' of ' + pg.last : '') + ' · nobody to revive');
        const sub = ui.nNext.querySelector('.ffrb-who'); if (sub) sub.classList.add('ffrb-nsub');
        fill(ui.nFirst, 'Page 1', '');
        fill(ui.nReload, 'Reload', 'refresh the list');
        ui.nNext.disabled = locked || (!pg.next && !pg.first);
        ui.nFirst.disabled = locked || !pg.first || pg.cur === 1;
        ui.nReload.disabled = locked;
      }
      go.className = 'ffrb-go ffrb-' + tone;
      go.disabled = locked || (!yes && (!p.target || !!low));
      const txt = el('span', 'ffrb-txt');
      txt.append(el('b', null, head));
      if (who) txt.append(el('span', 'ffrb-who', who));
      go.append(txt);
      if (pill) go.append(el('span', 'ffrb-pill', pill));
      go.setAttribute('aria-label', head + (who ? ': ' + who : ''));

      const bits = [`${p.eligible.length} of ${p.all.length} match (min ${p.min}%)`];
      const en = readEnergy();
      if (en) bits.push(`energy ${en.cur} · ${Math.floor(en.cur / energyCost())} revive${Math.floor(en.cur / energyCost()) === 1 ? '' : 's'}`);
      if (barMsg) bits.push(barMsg);
      ui.infoL.textContent = bits.join(' · ');
      // Phone wording: short enough that the chips stay on the same line.
      const sb = barMsg ? [barMsg] : [`${p.eligible.length} of ${p.all.length}`];
      if (!barMsg && en) sb.push(`${en.cur}E · ${Math.floor(en.cur / energyCost())}×`);
      ui.infoS.textContent = sb.join(' · ');
      ui.seg.querySelectorAll('button[data-key]').forEach((b) => b.classList.toggle('on', !!s[b.dataset.key]));
      ui.seg.querySelectorAll('button[data-kind]').forEach((b) => {
        const slot = b.querySelector('.ffrb-ic');
        if (!slot) return;
        if (slot.dataset.set === 'fb') return;
        // Torn draws its status icons with CSS (nothing to copy), so these are drawings in Torn's colours: green dot for online; gold dot with clock hands for idle.
        slot.innerHTML = b.dataset.kind === 'online'
          ? '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="#78a300"/></svg>'
          : '<svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="#b38600"/><path d="M8 4v4.2l2.6 1.6" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>';
        slot.dataset.set = 'fb';
      });
      p.all.forEach((row) => row.li.classList.toggle('ffrb-next', !!p.target && row === p.target && !yes));
    }
    onSave = () => { refreshBar(); scanHospitalRows(); };
    hub.setKeyUse(apiKey() ? 'shared' : 'none');
    hub.onChange(() => { hub.setKeyUse(apiKey() ? 'shared' : 'none'); fetchCost(false); });
    fetchCost(false);

    const barStyle = document.createElement('style');
    barStyle.textContent = `
      .ffrb { margin: 8px 0; padding: 10px 12px; border: 1px solid #4a4a4a; border-radius: 6px; background: #262626; color: #e6e6e6; font: 12px/1.35 Arial, sans-serif; clear: both; display: flex; flex-direction: column; gap: 8px; }
      .ffrb *, .ffrb *::before { box-sizing: border-box; }
      .ffrb-go { display: flex; align-items: center; gap: 12px; width: 100%; max-width: 420px; min-height: 48px; min-width: 0; padding: 6px 14px; border: 1px solid transparent; border-radius: 6px; cursor: pointer; font: 12px Arial, sans-serif; text-align: left; }
      .ffrb-txt { display: flex; flex-direction: column; min-width: 0; }
      .ffrb-go b { font-size: 16px; letter-spacing: .03em; }
      .ffrb-who { font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .ffrb-pill { margin-left: auto; flex: none; padding: 3px 8px; border-radius: 10px; background: rgba(0,0,0,.75); color: #a6e6b2; font-size: 12px; font-weight: 700; }
      .ffrb-go.ffrb-green { background: #4CC261; color: #10241A; }
      .ffrb-go.ffrb-red { background: #e0585c; color: #2a0607; }
      .ffrb-go.ffrb-grey { background: #3a3a3a; color: #aaa; border-color: #555; }
      .ffrb-go:disabled { cursor: default; }
      .ffrb-foot { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; color: #b8b8b8; }
      .ffrb-info { flex: 1 1 220px; min-width: 0; }
      .ffrb-infos { display: none; }
      .ffrb-seg { display: inline-flex; border: 1px solid #555; border-radius: 5px; overflow: hidden; }
      .ffrb-seg button { display: inline-flex; align-items: center; justify-content: center; height: 26px; padding: 0 10px; background: #1b1b1b; color: #bbb; border: 0; border-left: 1px solid #555; cursor: pointer; font: 11px Arial, sans-serif; }
      .ffrb-seg button:first-child { border-left: 0; }
      .ffrb-seg button.on { background: #4CC261; color: #10241A; font-weight: bold; }
      .ffrb-seg .ffrb-cfg { width: 32px; padding: 0; font-size: 14px; line-height: 1; }
      .ffrb-ic { display: none; width: 16px; height: 16px; align-items: center; justify-content: center; }
      .ffrb-ic svg { width: 16px; height: 16px; display: block; }
      .ffrb-seg button > span { line-height: 1; }
      @media (max-width: 700px) {
        .ffrb-seg button[data-kind] .ffrb-tx { display: none; }
        .ffrb-seg button[data-kind] .ffrb-ic { display: inline-flex; }
        .ffrb-seg button[data-kind] { width: 34px; padding: 0; }
        .ffrb-seg button[data-kind].on { background: #2c3f30; box-shadow: inset 0 0 0 2px #4CC261; }
        .ffrb-nsub { display: none; }
        .ffrb-foot { flex-wrap: nowrap; gap: 8px; }
        .ffrb-info { flex: 1 1 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
        .ffrb-infol { display: none; }
        .ffrb-infos { display: inline; }
        .ffrb-seg { flex: none; }
      }
      .ffrb-nav { display: none; gap: 8px; width: 100%; max-width: 420px; }
      .ffrb-nb { display: flex; flex-direction: column; justify-content: center; align-items: center; min-width: 0; min-height: 48px; padding: 6px 8px; border: 1px solid #555; border-radius: 6px; background: #3a3a3a; color: #eee; cursor: pointer; font: 12px Arial, sans-serif; text-align: center; }
      .ffrb-nb b { font-size: 14px; }
      .ffrb-nb .ffrb-who { max-width: 100%; }
      .ffrb-n2 { flex: 2 1 0; } .ffrb-n1 { flex: 1 1 0; }
      .ffrb-nb:first-child { background: #7fb6ff; color: #0b1a2c; border-color: transparent; }
      .ffrb-nb:disabled { opacity: .5; cursor: default; }
      .ffrb-trip { display: none !important; }
      li.ffrb-next { outline: 2px solid #4CC261 !important; outline-offset: -2px; }
      li.ffrb-done, li.ffrb-skip { opacity: .45; }
    `;
    document.head.appendChild(barStyle);

    // The page watcher and timer only redraw the bar; they never click or send anything.
    let barTimer = null;
    new MutationObserver((muts) => {
      if (barTimer || muts.every((m) => bar && bar.contains(m.target))) return;
      barTimer = setTimeout(() => { barTimer = null; refreshBar(); }, 200);
    }).observe(document.body, { childList: true, subtree: true });
    refreshBar();
  }

  // ══════════════════════════════════════════════════════════════════════════════════════════
  //  PROFILE PAGE  (profiles.php)
  // ══════════════════════════════════════════════════════════════════════════════════════════
  // A thin bar above the profile. One tap = one click on Torn's own button:
  //   Revive button  ->  (Torn asks "Reviving X has a N% chance of success...")  ->  Yes  ->  (result)  ->  Okay.
  // If Torn's chance is under your minimum, the bar turns red and its tap is Torn's No instead of Yes.
  // Nothing is clicked without a tap; the page watcher and timer only redraw the bar.
  if (location.pathname.startsWith('/profiles.php')) {
    let pbar = null, pui = {}, plocked = false, pmsg = '';

    const pRevive = () => document.querySelector('.profile-button-revive');
    const pDialog = () => document.querySelector('.profile-buttons-dialog');
    const pYes = () => document.querySelector('.confirm-action-yes');
    const pNo = () => document.querySelector('.confirm-action-no');
    const pOkay = () => [...document.querySelectorAll('.profile-buttons a, .profile-buttons button, .profile-buttons-dialog a, .profile-buttons-dialog button')]
      .find((e) => /^\s*(okay|ok)\s*$/i.test(e.textContent || ''));
    const pName = () => {
      const t = (document.querySelector('.profile-buttons-dialog .text') || {}).textContent || '';
      const m = t.match(/Reviving\s+(.+?)\s+has a/i);
      if (m) return m[1];
      const h = document.querySelector('.profile-image .user.name .honor-text:not(.honor-text-svg), .user.name [data-placeholder]');
      const img = document.querySelector('.profile-image .honor-text-wrap img[alt]');
      return ((h && h.textContent) || (img && img.getAttribute('alt')) || (document.querySelector('.user.name') || {getAttribute: () => ''}).getAttribute('data-placeholder') || 'player').replace(/\s*\[\d+\]\s*$/, '').replace(/\s*\(.*\)\s*$/, '').trim();
    };
    const pChance = () => {
      const b = document.querySelector('.profile-buttons-dialog .text b');
      const m = ((b && b.textContent) || '').match(/([\d.]+)\s*%/);
      return m ? parseFloat(m[1]) : null;
    };
    function pState() {
      if (pYes()) {
        const c = pChance(), min = minForProfile().min;
        const d = document.querySelector('.profile-buttons-dialog .text');
        if (s['fastRevive.skipDischarge'] && d && DISCHARGE_RE.test(d.textContent || '')) return { kind: 'low', chance: c, min, discharge: true };
        return { kind: c !== null && min > 0 && c < min ? 'low' : 'confirm', chance: c, min };
      }
      if (pOkay()) return { kind: 'okay' };
      const r = pRevive();
      if (r && !r.classList.contains('disabled')) return { kind: 'revive' };
      if (document.querySelector('.profile-status.hospital') && r) return { kind: 'off' };   // in hospital, but Torn won't let you revive them
      return { kind: 'none' };
    }

    function pPress() {
      if (plocked) return;
      const st = pState();
      let target = null;
      if (st.kind === 'revive') { if (energyShort()) { pRefresh(); return; } target = pRevive(); pmsg = ''; }
      else if (st.kind === 'confirm') { target = pYes(); pmsg = 'Revive sent.'; }
      else if (st.kind === 'low') { target = pNo(); pmsg = st.discharge ? 'Cancelled: early discharge.' : 'Cancelled: ' + st.chance.toFixed(0) + '% is under ' + st.min + '%.'; }
      else if (st.kind === 'okay') { target = pOkay(); pmsg = ''; }
      if (!target) return;
      plocked = true;
      click1(target);
      setTimeout(() => { plocked = false; pRefresh(); }, 700);
      pRefresh();
    }

    function pBuild() {
      pbar = document.createElement('div');
      pbar.id = 'ffpb-bar';
      pbar.className = 'ffpb';
      const go = document.createElement('button');
      go.type = 'button';
      go.className = 'ffpb-go';
      go.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); pPress(); });
      go.addEventListener('keydown', (e) => { if (e.repeat) e.preventDefault(); });
      const cfg = document.createElement('button');
      cfg.type = 'button';
      cfg.className = 'ffpb-cfg';
      cfg.textContent = '⚙️';
      cfg.setAttribute('aria-label', 'Revive bar settings');
      cfg.addEventListener('click', (e) => { e.preventDefault(); hub.openSettings('profile'); });
      pbar.append(go, cfg);
      pui = { go };
    }

    function pEnsure() {
      if (!s['profile.bar']) { if (pbar && pbar.isConnected) pbar.remove(); return false; }
      if (!pRevive() && !pDialog() && !document.querySelector('.profile-status.hospital')) { if (pbar && pbar.isConnected) pbar.remove(); return false; }
      if (pbar && pbar.isConnected) return true;
      const title = document.querySelector('.content-title');
      const root = document.getElementById('profileroot');
      if (!title && !root) return false;
      if (!pbar) pBuild();
      if (title) {
        const after = title.querySelector(':scope > hr.page-head-delimiter') || title;
        (title.nextElementSibling && title.nextElementSibling.matches('hr') ? title.nextElementSibling : title).after(pbar);
      } else root.before(pbar);
      return true;
    }

    function pRefresh() {
      if (!pEnsure()) return;
      const st = pState();
      const name = pName();
      const en = readEnergy();
      const low = st.kind === 'revive' ? energyShort() : '';
      let text = '', tone = 'grey', disabled = true;
      if (st.kind === 'revive') {
        if (low) { text = 'Not enough energy (' + en.cur + ', a revive costs ' + energyCost() + ')'; }
        else { text = 'Revive ' + name + (en ? ' · ' + energyCost() + 'E' : ''); tone = 'green'; disabled = false; }
      } else if (st.kind === 'confirm') {
        text = 'Confirm revive' + (st.chance !== null ? ' · ' + st.chance.toFixed(0) + '%' : '') + ' · ' + energyCost() + 'E'; tone = 'green'; disabled = false;
      } else if (st.kind === 'low') {
        text = st.discharge ? 'Early discharge · tap to cancel' : 'Too low: ' + st.chance.toFixed(0) + '% (min ' + st.min + '%' + (minForProfile().contract ? ', contract' : '') + ') · tap to cancel'; tone = 'red'; disabled = false;
      } else if (st.kind === 'okay') {
        text = (pmsg || 'Done') + ' Tap to dismiss'; tone = 'blue'; disabled = false;
      } else if (st.kind === 'off') {
        text = name + " can't be revived (revives off)";
      } else {
        text = pmsg || '';
      }
      pui.go.textContent = text;
      pui.go.className = 'ffpb-go ffpb-' + tone;
      pui.go.disabled = plocked || disabled;
      pbar.style.display = text ? '' : 'none';
    }
    onSave = () => pRefresh();
    hub.setKeyUse(apiKey() ? 'shared' : 'none');
    hub.onChange(() => { hub.setKeyUse(apiKey() ? 'shared' : 'none'); fetchCost(false); });
    fetchCost(false);

    const pStyle = document.createElement('style');
    pStyle.textContent = `
      .ffpb { display: flex; align-items: stretch; gap: 6px; margin: 6px 0; clear: both; font: 13px Arial, sans-serif; }
      .ffpb *, .ffpb *::before { box-sizing: border-box; }
      .ffpb-go { flex: 1 1 auto; min-width: 0; height: 34px; padding: 0 12px; border: 1px solid transparent; border-radius: 6px; cursor: pointer; font: bold 13px Arial, sans-serif; text-align: center; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .ffpb-green { background: #4CC261; color: #10241A; }
      .ffpb-red { background: #e0585c; color: #2a0607; }
      .ffpb-blue { background: #7fb6ff; color: #0b1a2c; }
      .ffpb-grey { background: #3a3a3a; color: #aaa; border-color: #555; font-weight: normal; }
      .ffpb-go:disabled { cursor: default; }
      .ffpb-cfg { flex: none; width: 34px; height: 34px; padding: 0; background: #1b1b1b; border: 1px solid #555; border-radius: 6px; cursor: pointer; font-size: 14px; line-height: 1; }
    `;
    document.head.appendChild(pStyle);

    // R key (desktop) = the same tap on the bar.
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'r' && e.key !== 'R') return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT' || e.target.isContentEditable) return;
      if (s['profile.bar']) pPress();
    });

    // The page watcher and timer only redraw the bar; they never click or send anything.
    let pTimer = null;
    new MutationObserver((muts) => {
      if (pTimer || muts.every((m) => pbar && pbar.contains(m.target))) return;
      pTimer = setTimeout(() => { pTimer = null; pRefresh(); }, 200);
    }).observe(document.body, { childList: true, subtree: true });
    pRefresh();
  }


})();
