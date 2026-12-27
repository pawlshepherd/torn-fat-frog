// ==UserScript==
// @name         Fat Frog Balance
// @namespace    fatfrog.torn.balance
// @version      0.9.4
// @description  Buy and sell stocks by cash amount, and money boxes (trade, PI vault, company vault) that fill themselves to the max, with your own quick buttons. No API key, no network requests.
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/page.php?sid=stocks*
// @match        https://www.torn.com/trade.php*
// @match        https://www.torn.com/properties.php*
// @match        https://www.torn.com/companies.php*
// @run-at       document-end
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-balance.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-balance.user.js
// @fatfrog-id   balance
// @fatfrog-icon M60 56V98M44 98H76M30 64H90M30 64L22 82H38ZM90 64L82 82H98Z
// @fatfrog-summary Stock buy/sell by cash amount; trade, PI vault and company vault money boxes auto-filled to max, with custom buttons
// @fatfrog-notes Lily Pad can now switch Balance off, on its own or with a preset. If Balance is installed twice, only one copy runs.
// @fatfrog-page Trade | https://www.torn.com/trade.php
// @fatfrog-page Stock market | https://www.torn.com/page.php?sid=stocks
// @fatfrog-page PI vault | https://www.torn.com/properties.php#/p=options&tab=vault
// @fatfrog-page Company vault | https://www.torn.com/companies.php?step=your&type=1
// @fatfrog-key none
// @fatfrog-tos-storage Only locally (your button list and on/off settings, in this browser)
// @fatfrog-tos-sharing Nobody
// @fatfrog-tos-purpose Public community tools
// @fatfrog-tos-key Not stored / Not shared (no API key used)
// @fatfrog-tos-level None (no API key used)
// ==/UserScript==

/*
 * Torn scripting rules check
 * - Makes no requests of any kind: no torn.com pages, no API, no other sites.
 * - It only fills in boxes on the page you're viewing:
 *   - Stock market: typing a cash amount fills in Torn's shares box.
 *   - Trade, PI vault and Company vault: the money box is filled with the most you can put in, and
 *     each of your buttons lowers that number. Filling it in sends nothing.
 *   You still press Torn's own Buy / Sell / Change / Deposit button yourself. Nothing is clicked or
 *   sent for you.
 * - Its page watcher only adds its own boxes and buttons when Torn draws the page (layout only).
 *
 * Terms of Service
 * | Data Storage          | Only locally (your button list and on/off settings, in this browser) |
 * | Data Sharing          | Nobody                                                                |
 * | Purpose of Use        | Public community tools                                                |
 * | Key Storage & Sharing | Not stored / Not shared (no API key used)                             |
 * | Key Access Level      | None (no API key used)                                                |
 */

(function () {
  'use strict';
  // Switched off in Lily Pad: do nothing else on this page.
  if (FatFrogSwitchedOff({ id: 'balance', name: 'Fat Frog Balance', version: '0.9.4' })) return;
  // Installed twice: only the first copy runs, so the buttons aren't drawn or pressed twice.
  if (document.documentElement.dataset.fatfrogBalance) return;
  document.documentElement.dataset.fatfrogBalance = '1';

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

  const STORE = 'fatfrog:balance:v1';
  const SELL_FEE = 0.001;           // Torn takes 0.1% when you sell shares
  const CASH_CLASS = 'ffb-cash';    // the stock page's "$ cash" box
  const BAR_ID = 'ffb-trade-bar';   // the button row under a money box (trade, PI vault, company vault)

  // Trade buttons: each takes `amount` off the money box ('max' empties it). `label` is the
  // button's own text; empty means the automatic one (e.g. "−1m").
  const DEFAULT_BUTTONS = [100e3, 1e6, 5e6, 10e6, 50e6, 100e6, 500e6, 1e9].map((amount) => ({ amount, label: '' }));
  const copyButtons = (list) => list.map((b) => ({ amount: b.amount, label: b.label }));

  // ---------- button amounts ----------
  // A button's amount is a dollar number, 'max' (all of it), or part of what's in the box:
  // a fraction ('1/2') or a percentage ('25%'), kept as text.
  // readAmount turns typed or saved text into one of those, or null if it isn't one.
  function readAmount(v) {
    if (typeof v === 'number') return Number.isFinite(v) && v > 0 ? v : null;
    const t = String(v == null ? '' : v).trim().toLowerCase().replace(/\s/g, '');
    if (t === 'max' || t === 'all') return 'max';
    let m = t.match(/^(\d+)\/(\d+)$/);
    if (m) return +m[1] > 0 && +m[2] > 0 && +m[1] <= +m[2] ? (+m[1]) + '/' + (+m[2]) : null;
    m = t.match(/^(\d*\.?\d+)%$/);
    if (m) return +m[1] > 0 && +m[1] <= 100 ? parseFloat(m[1]) + '%' : null;
    const n = parseShort(t);
    return n > 0 ? n : null;
  }
  // The share of the box a fraction or percentage stands for (0.5 for '1/2'), or null.
  function partOf(a) {
    if (typeof a !== 'string') return null;
    let m = a.match(/^(\d+)\/(\d+)$/);
    if (m) return +m[1] / +m[2];
    m = a.match(/^(\d*\.?\d+)%$/);
    return m ? +m[1] / 100 : null;
  }
  const amountText = (a) => (a === 'max' ? 'max' : typeof a === 'string' ? a : shortLabel(a));

  // ---------- settings (this browser only) ----------
  // One page's settings (Trade, PI vault, Company vault), from what was saved or the defaults.
  function pageCfg(s) {
    s = s || {};
    // Older saves held bare amounts; turn them into { amount, label }.
    const asButton = (b) => (b && typeof b === 'object' ? { amount: b.amount, label: String(b.label || '').slice(0, 20) } : { amount: b, label: '' });
    return {
      on: s.on !== false,
      buttons: Array.isArray(s.buttons) ? s.buttons.map(asButton).map((b) => ({ amount: readAmount(b.amount), label: b.label })).filter((b) => b.amount !== null) : copyButtons(DEFAULT_BUTTONS),
      autoMax: s.autoMax !== false,                              // keep the box filled to the max
      reset: s.reset !== false,                                  // the "back to max" button
      resetLabel: typeof s.resetLabel === 'string' ? s.resetLabel.slice(0, 20) : '',
      resetPos: s.resetPos === 'last' ? 'last' : 'first',
      empty: s.empty !== false,                                  // the red Zero button
      emptyLabel: typeof s.emptyLabel === 'string' ? s.emptyLabel.slice(0, 20) : '',
      emptyPos: s.emptyPos === 'last' ? 'last' : 'first'
    };
  }
  function load() {
    let s = {};
    try { s = JSON.parse(localStorage.getItem(STORE)) || {}; } catch (e) { s = {}; }
    const pages = s.pages && typeof s.pages === 'object' ? s.pages : {};
    // Saves from before the vault pages kept the trade settings at the top level.
    const legacy = ['trade', 'buttons', 'autoMax', 'reset', 'resetLabel', 'resetPos', 'empty', 'emptyLabel', 'emptyPos'].some((k) => k in s);
    const oldTrade = pages.trade || (legacy ? Object.assign({}, s, { on: s.trade }) : undefined);
    return {
      stocks: s.stocks !== false,
      pages: { trade: pageCfg(oldTrade), vault: pageCfg(pages.vault), company: pageCfg(pages.company) }
    };
  }
  let set = load();
  function save() {
    try { localStorage.setItem(STORE, JSON.stringify(set)); } catch (e) { console.warn('[Fat Frog Balance] could not save', e); }
    refresh();
  }

  // ---------- small helpers ----------
  const nativeValueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  function safe(fn) {
    try { return fn(); } catch (err) { console.warn('[Fat Frog Balance]', err); }
  }
  function toNumber(text) {
    if (text === null || text === undefined) return NaN;
    const n = Number(String(text).replace(/[$,\s]/g, ''));
    return Number.isFinite(n) ? n : NaN;
  }
  function formatCash(n) {
    return '$' + Math.max(0, n).toLocaleString('en-US', { maximumFractionDigits: 0 });
  }
  // "1.5m", "500k", "2b", "$1,000,000" → number. NaN if it isn't one.
  function parseShort(text) {
    const m = String(text || '').toLowerCase().replace(/[$,\s]/g, '').match(/^(\d*\.?\d+)([kmb]?)$/);
    if (!m) return NaN;
    return Math.round(parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]] || 1));
  }
  // 1000000 → "1m", 2500000 → "2.5m", 250000 → "250k"
  function shortLabel(n) {
    for (const [v, s] of [[1e9, 'b'], [1e6, 'm'], [1e3, 'k']]) {
      if (n >= v) return parseFloat((n / v).toFixed(2)) + s;
    }
    return String(n);
  }
  // Fill in a Torn box the way typing would, so Torn's own code sees the change.
  function fill(input, text) {
    nativeValueSetter.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const onStocks = () => /[?&]sid=stocks\b/.test(location.search);
  const onTrade = () => /\/trade\.php$/.test(location.pathname);

  // =====================================================================
  // Stock market: the "$ cash" box (same behaviour as Stock Cash Buy/Sell 2.0.0)
  // =====================================================================
  function getShareInput(group) {
    return group.querySelector(`:scope > input.input-money:not(.${CASH_CLASS}):not([type="hidden"])`);
  }
  function getCashInput(group) {
    return group.querySelector(`:scope > .${CASH_CLASS}`);
  }
  function isSell(el) {
    return !!el.closest('[class*="sellBlock"]');
  }
  // Share price shown in the stock's row.
  function getPrice(shareInput) {
    // 1) The usual spot: 7 levels up, then the previous sibling.
    let node = shareInput;
    for (let i = 0; i < 7 && node; i++) node = node.parentElement;
    const direct = node && node.previousElementSibling && node.previousElementSibling.querySelector('[class^="price"]');
    if (direct) {
      const v = toNumber(direct.textContent);
      if (v > 0) return v;
    }
    // 2) Fallback: walk up until a previous sibling holds a price.
    for (node = shareInput; node && node !== document.body; node = node.parentElement) {
      const prev = node.previousElementSibling;
      const priceEl = prev && prev.querySelector('[class^="price"]');
      if (priceEl) {
        const v = toNumber(priceEl.textContent);
        if (v > 0) return v;
      }
    }
    return NaN;
  }
  // Price per share after the sell fee (if selling).
  function effectivePrice(shareInput) {
    const price = getPrice(shareInput);
    return isSell(shareInput) ? price * (1 - SELL_FEE) : price;
  }
  function getWallet() {
    const el = document.getElementById('user-money');
    if (!el) return NaN;
    const fromAttr = toNumber(el.getAttribute('data-money'));
    return Number.isFinite(fromAttr) ? fromAttr : toNumber(el.textContent);
  }
  // Torn stores the max shares (owned, when selling) on the shares box.
  function getMaxShares(shareInput) {
    const n = toNumber(shareInput.getAttribute('data-money'));
    return n > 0 ? n : NaN;
  }
  // Most cash this box can stand for: wallet when buying, value of owned shares when selling.
  function getMaxCash(shareInput, price) {
    if (isSell(shareInput)) {
      const owned = getMaxShares(shareInput);
      return Number.isFinite(owned) ? Math.floor(owned * price) : NaN;
    }
    return getWallet();
  }
  // What was typed in the cash box → dollars. Understands 1.5m, 500k, 2b, max/all, half, quarter, 25%, 1/3.
  function parseCash(text, max) {
    const t = String(text || '').trim().toLowerCase().replace(/[$,\s]/g, '');
    if (!t) return NaN;
    if (t === 'max' || t === 'all') return max;
    if (t === 'half') return max / 2;
    if (t === 'quarter') return max / 4;
    let m = t.match(/^(\d*\.?\d+)%$/);
    if (m) return max * parseFloat(m[1]) / 100;
    m = t.match(/^(\d+)\/(\d+)$/);
    if (m && +m[2] > 0) return max * +m[1] / +m[2];
    return parseShort(t);
  }
  function setShares(shareInput, shares) {
    fill(shareInput, shares === '' ? '' : String(shares));
  }

  // Cash typed → number of shares.
  function onCashInput(cash) {
    const group = cash.parentElement;
    const shareInput = group && getShareInput(group);
    if (!shareInput) return;
    if (!cash.value.trim()) { setShares(shareInput, ''); return; }
    const price = effectivePrice(shareInput);
    if (!(price > 0)) return;
    const max = getMaxCash(shareInput, price);
    let amount = parseCash(cash.value, max);
    if (!(amount >= 0)) return; // not a number (yet): e.g. "1.5" typed, "m" still to come
    if (Number.isFinite(max)) amount = Math.min(amount, max);

    // Buying: never spend more than typed. Selling: raise at least what was typed.
    let shares = isSell(shareInput)
      ? Math.ceil(amount / price - 1e-9)
      : Math.floor(amount / price + 1e-9);

    const maxShares = getMaxShares(shareInput);
    if (Number.isFinite(maxShares)) shares = Math.min(shares, maxShares);

    setShares(shareInput, Math.max(0, shares));
  }

  // Shares changed → show what they cost / pay out.
  function updateCashFromShares(group) {
    const cash = getCashInput(group);
    const shareInput = getShareInput(group);
    if (!cash || !shareInput) return;
    if (document.activeElement === cash) return; // you're typing in the cash box; leave it alone

    const raw = shareInput.value.trim();
    const shares = toNumber(raw);
    if (!raw || !(shares >= 0)) { cash.value = ''; return; }

    const price = effectivePrice(shareInput);
    if (!(price > 0)) return;

    const total = shares * price;
    cash.value = formatCash(isSell(shareInput) ? Math.floor(total) : Math.ceil(total));
  }

  function attachCash(symbol) {
    if (symbol.closest('.send-cash')) return;          // not a stock box
    const group = symbol.parentElement;
    if (!group || getCashInput(group)) return;         // already has one: never insert twice
    const shareInput = getShareInput(group);
    if (!shareInput) return;                           // not drawn yet; the next scan retries

    const cash = document.createElement('input');
    cash.type = 'text';
    cash.className = 'input-money ' + CASH_CLASS;
    cash.placeholder = '$ cash';
    // No title attribute (it sticks on phones).
    cash.setAttribute('aria-label', 'Cash amount: 1.5m, 500k, max, half, 25%, 1/3');
    cash.autocomplete = 'off';
    cash.spellcheck = false;
    cash.setAttribute('autocorrect', 'off');
    cash.setAttribute('autocapitalize', 'off');
    cash.setAttribute('data-lpignore', 'true');

    symbol.before(cash);
    safe(() => updateCashFromShares(group));
  }

  function scanStocks() {
    if (!set.stocks || !onStocks()) return;
    document.querySelectorAll('.input-money-symbol').forEach((symbol) => safe(() => attachCash(symbol)));
  }
  function removeStocks() {
    document.querySelectorAll('.' + CASH_CLASS).forEach((n) => n.remove());
  }

  // =====================================================================
  // Money boxes: Trade, PI vault, Company vault
  // =====================================================================
  // The same buttons on each page's money box, each page with its own settings. Filling in the box
  // sends nothing: you still press Torn's own button.
  //
  // What's been taken off the maximum, in two parts, so fractions stay a share of the full amount:
  //   offFixed: dollars (from dollar buttons, or your own typing); Infinity after Zero
  //   offPart:  a share of the maximum (from fraction / % buttons), e.g. 1/3 + 1/3 = 2/3
  // The box shows max − offFixed − offPart × max. If your cash changes, the fractions follow it.
  let offFixed = 0;
  let offPart = 0;
  let lastMax = NaN;
  let activeKey = '';
  const watched = new Set();   // the figures we watch for changes

  const $q = (sel) => document.querySelector(sel);
  const figure = (sel) => { const el = $q(sel); return el ? toNumber(el.textContent) : NaN; };
  // The side bar's money figure, which Torn keeps up to date on every page.
  const sideCash = () => { const el = document.getElementById('user-money'); return el ? toNumber(el.getAttribute('data-money')) : NaN; };
  const first = (...vals) => { for (const v of vals) if (Number.isFinite(v)) return v; return NaN; };

  const PAGES = {
    // Trade (trade.php, Add money). Max = "You have $…" + what was in the trade when the page opened
    // (as Ghost Trade Helper did): that figure is live and is what the page checks against.
    trade: {
      name: 'Trade', where: 'trade',
      match: () => /\/trade\.php$/.test(location.pathname),
      input: () => [...document.querySelectorAll('.user-id.input-money')].find((i) => i.type !== 'hidden') || null,
      cash: () => first(figure('.money-value'), sideCash()),
      keepStart: true,
      figures: ['.money-value']
    },
    // Private Island vault (properties.php, Vault tab, the deposit side). "You have $… on you" is
    // your cash; the deposit box carries the vault's size (data-max); "There is $… stored in the
    // vault" is what's in it. Max = the smaller of your cash and the space left, since Torn only
    // keeps what fits.
    vault: {
      name: 'PI vault', where: 'vault',
      match: () => /\/properties\.php$/.test(location.pathname),
      input: () => $q('form.deposit-box input.input-money[type="text"]') || $q('input.input-money[data-deposit]:not([type="hidden"])'),
      cash: () => first(figure('#vault-dvalue'), sideCash()),
      room: (input) => {
        const size = toNumber(input.getAttribute('data-max'));
        const stored = first(figure('#vault-wvalue'), toNumber(input.getAttribute('data-deposit')));
        return size > 0 && Number.isFinite(stored) ? Math.max(0, size - stored) : Infinity;
      },
      figures: ['#vault-dvalue', '#vault-wvalue']
    },
    // Company vault (companies.php, Manage Company > Funds, the deposit side). "You have $… " above
    // the deposit box is your cash; the company funds have no limit, so Max = your cash.
    company: {
      name: 'Company vault', where: 'company vault',
      match: () => /\/companies\.php$/.test(location.pathname),
      input: () => $q('.funds-wrap.deposit input.input-money[type="text"]') || $q('input[aria-labelledby="deposit-label"][type="text"]'),
      cash: () => first(figure('#user-bank'), sideCash()),
      figures: ['#user-bank', '#user-money']
    }
  };
  const PAGE_KEYS = Object.keys(PAGES);
  const cfgOf = (key) => set.pages[key];

  // The page you're on and its money box, if that page's buttons are switched on.
  function activePage() {
    for (const key of PAGE_KEYS) {
      const p = PAGES[key];
      if (!p.match() || !cfgOf(key).on) continue;
      const input = p.input();
      if (input && input.parentElement) return { key, p, c: cfgOf(key), input };
    }
    return null;
  }
  // The most you can put in: cash (plus what was already in a trade), and no more than a vault has room for.
  function boxMax(a) {
    const start = toNumber(a.input.dataset.ffbStart);
    let max = a.p.cash();
    if (!Number.isFinite(max)) {
      const attr = toNumber(a.input.getAttribute('data-money'));   // last resort: written at page load
      if (!(attr > 0)) return NaN;
      max = attr;
    } else if (a.p.keepStart && Number.isFinite(start)) max += start;
    if (a.p.room) max = Math.min(max, a.p.room(a.input));
    return Math.max(0, max);
  }
  function setBox(input, n) {
    const v = Math.max(0, Math.round(n));
    fill(input, v.toLocaleString('en-US'));
    // Keep Torn's hidden partner box in step, if it has one beside it.
    const hidden = input.parentElement && input.parentElement.querySelector('input.input-money[type="hidden"]');
    if (hidden) hidden.value = String(v);
  }
  const wanted = (max) => Math.max(0, Math.round(max - offFixed - offPart * max));
  // Put the box at what it should show. Only writes when the number would actually change.
  function fillMax(a) {
    const max = boxMax(a);
    if (!Number.isFinite(max)) return;
    lastMax = max;
    const want = wanted(max);
    if (toNumber(a.input.value) !== want) setBox(a.input, want);
  }
  // If the box holds something other than what we'd show (typed, or Max fill is off), start from it.
  function startFromBox(input, max) {
    const now = toNumber(input.value);
    const inBox = Number.isFinite(now) ? Math.max(0, now) : 0;
    if (inBox !== wanted(max)) { offFixed = max - inBox; offPart = 0; }
  }
  function pressAmount(a, amount) {
    const max = boxMax(a);
    if (!Number.isFinite(max)) return;
    startFromBox(a.input, max);
    const part = partOf(amount);
    if (amount === 'max') offFixed = Infinity;
    else if (part !== null) offPart += part;   // e.g. 1/3: a third of the full amount
    else offFixed += amount;
    fillMax(a);
  }
  const autoText = (a) => '−' + (a === 'max' ? 'Max' : amountText(a));
  const buttonText = (b) => (b.label || '').trim() || autoText(b.amount);
  const resetText = (c) => (c.resetLabel || '').trim() || 'Max';
  const emptyText = (c) => (c.emptyLabel || '').trim() || 'Zero';

  // Typing in the box yourself: remember how far below the max you went, so a later money change
  // doesn't overwrite what you typed.
  document.addEventListener('input', (e) => {
    if (!e.isTrusted) return;
    const a = activePage();
    if (!a || e.target !== a.input) return;
    const max = boxMax(a), now = toNumber(a.input.value);
    if (Number.isFinite(max) && Number.isFinite(now)) { offFixed = max - Math.max(0, now); offPart = 0; }
  }, true);

  // A figure changed (cash, or what's in the vault): with Max fill on, the box follows it.
  // Layout only, no requests.
  function followCash() {
    const a = activePage();
    if (a && a.c.autoMax && a.input.dataset.ffbStart && boxMax(a) !== lastMax) safe(() => fillMax(a));
  }
  const cashWatcher = new MutationObserver(followCash);
  // Safety net, as Ghost Trade Helper did: also re-read every second while the page is in view, and
  // straight away when you come back to the tab. Reads the page only.
  function recheckCash() { if (!document.hidden) followCash(); }
  setInterval(recheckCash, 1000);
  document.addEventListener('visibilitychange', recheckCash);
  window.addEventListener('focus', recheckCash);
  window.addEventListener('pageshow', recheckCash);

  function watchFigures(a) {
    // Watch the element around each figure, so a figure Torn swaps for a new one is still seen.
    const els = new Set(a.p.figures.map((sel) => { const f = $q(sel); return f ? (f.id === 'user-money' ? f : f.parentElement) : null; }).filter(Boolean));
    if (els.size === watched.size && [...els].every((el) => watched.has(el))) return;
    cashWatcher.disconnect();
    watched.clear();
    els.forEach((el) => {
      watched.add(el);
      cashWatcher.observe(el, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['data-money'] });
    });
  }

  function drawBar() {
    const old = document.getElementById(BAR_ID);
    const a = activePage();
    if (!a) { if (old) old.remove(); return; }
    if (a.key !== activeKey) { activeKey = a.key; lastMax = NaN; }
    if (!a.input.dataset.ffbStart) {         // a money box we haven't seen yet: fill it to the max
      a.input.dataset.ffbStart = String(toNumber(a.input.value) || 0);
      offFixed = 0; offPart = 0; lastMax = NaN;
      if (a.c.autoMax) safe(() => fillMax(a));
    } else if (a.c.autoMax && boxMax(a) !== lastMax) safe(() => fillMax(a));
    watchFigures(a);
    const c = a.c;
    const sig = JSON.stringify([a.key, c.buttons, c.reset, c.resetLabel, c.resetPos, c.empty, c.emptyLabel, c.emptyPos]);
    if (old && old.dataset.sig === sig && old.previousElementSibling === a.input.parentElement) return;
    if (old) old.remove();

    const bar = document.createElement('div');
    bar.id = BAR_ID;
    bar.dataset.sig = sig;
    // One tap changes the number in the box. Nothing is sent: you still press Torn's own button.
    const add = (text, label, cls, act) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ffb-btn' + (cls ? ' ' + cls : '');
      btn.textContent = text;
      btn.setAttribute('aria-label', label);
      btn.addEventListener('click', (e) => { e.preventDefault(); const now = activePage(); if (now) safe(() => act(now)); });
      bar.append(btn);
    };
    // Max and Zero go first or last (each as set); when both are on the same side, Max comes first.
    const maxBtn = () => add(resetText(c), 'Put the box back to the most you can put in', 'reset', (x) => { offFixed = 0; offPart = 0; fillMax(x); });
    const emptyBtn = () => add(emptyText(c), 'Empty the box', 'empty', (x) => { offFixed = Infinity; offPart = 0; fillMax(x); });
    if (c.reset && c.resetPos === 'first') maxBtn();
    if (c.empty && c.emptyPos === 'first') emptyBtn();
    c.buttons.forEach((b) => add(buttonText(b), b.amount === 'max' ? 'Take all of it out' : partOf(b.amount) !== null ? 'Take ' + b.amount + ' of it out' : 'Take out ' + formatCash(b.amount), '', (x) => pressAmount(x, b.amount)));
    if (c.reset && c.resetPos === 'last') maxBtn();
    if (c.empty && c.emptyPos === 'last') emptyBtn();
    a.input.parentElement.insertAdjacentElement('afterend', bar);
  }

  function addStyle() {
    if (document.getElementById('ffb-css')) return;
    const st = document.createElement('style');
    st.id = 'ffb-css';
    // Stock page (from Stock Cash Buy/Sell 2.0.0): the cash box is rounded on the left like the
    // start of Torn's box, the arrow between the boxes is square, and Torn's row is allowed to widen
    // so it stays centred instead of being pushed to the side.
    const stockCss = onStocks() ? `
.${CASH_CLASS}{border-radius:5px 0 0 5px !important;min-width:90px}
.${CASH_CLASS} + .input-money-symbol{border-radius:0 !important}
[class*="withInput"]{width:auto !important}
` : '';
    st.textContent = stockCss + `
#${BAR_ID}{display:flex;flex-wrap:wrap;gap:4px;margin:8px 0;clear:both}
#${BAR_ID} .ffb-btn{min-width:40px;height:25px;margin:0;padding:0 8px;border-radius:4px;border:1px solid #999;background:#2b2b2b;color:#fff;font:bold 12px Arial,sans-serif;cursor:pointer;line-height:23px}
#${BAR_ID} .ffb-btn.reset{border-color:#3BAA4F;color:#8ce99a}
#${BAR_ID} .ffb-btn.empty{border-color:#c33;color:#ff8787}
#${BAR_ID} .ffb-btn:active{transform:translateY(1px)}
`;
    (document.head || document.documentElement).append(st);
  }

  // =====================================================================
  // Watching the page (layout only: adds our own boxes when Torn draws its own)
  // =====================================================================
  const isOurs = (n) => n.nodeType === 1 && (n.classList.contains(CASH_CLASS) || n.id === BAR_ID || !!(n.closest && n.closest('#' + BAR_ID)));
  let queued = false;
  function queueScan() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; safe(scanStocks); safe(drawBar); });
  }
  function refresh() {
    if (!set.stocks) removeStocks();
    queueScan();
  }

  document.addEventListener('input', (e) => {
    const t = e.target;
    if (!(t instanceof HTMLInputElement) || !set.stocks || !onStocks()) return;
    if (t.classList.contains(CASH_CLASS)) { safe(() => onCashInput(t)); return; }
    const group = t.parentElement;
    if (group && getCashInput(group)) safe(() => updateCashFromShares(group));
  }, true);

  // Leaving the cash box: show the real cost of the shares that were picked.
  document.addEventListener('focusout', (e) => {
    const t = e.target;
    if (t instanceof HTMLInputElement && t.classList.contains(CASH_CLASS)) {
      const group = t.parentElement;
      setTimeout(() => safe(() => updateCashFromShares(group)), 0);
    }
  }, true);

  new MutationObserver((mutations) => {
    for (const m of mutations) {
      if (m.type === 'childList') {
        for (const node of m.addedNodes) {
          if (node.nodeType === 1 && !isOurs(node)) { queueScan(); break; }
        }
      } else if (m.type === 'attributes' && !isOurs(m.target)) {
        // Torn updates data-money on the shares box (e.g. its own max/quick buttons).
        const group = m.target.parentElement;
        if (group && getCashInput(group)) safe(() => updateCashFromShares(group));
      }
    }
  }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-money'] });
  window.addEventListener('hashchange', queueScan); // trade, property and company pages change step in the address

  addStyle();
  queueScan();

  // =====================================================================
  // Settings (a page in Lily Pad, or the shared pop-up without Lily Pad)
  // =====================================================================
  // One page's settings tab (Trade, PI vault or Company vault).
  function renderPage(key, el) {
    const c = cfgOf(key);
    const p = PAGES[key];
    const labelBox = (value, auto, onSave) => {
      const t = document.createElement('input');
      t.className = 'ffs-input';
      t.type = 'text';
      t.maxLength = 20;
      t.placeholder = auto;
      t.value = value || '';
      t.style.cssText = 'width:0;flex:1 1 80px;min-width:60px';
      t.setAttribute('aria-label', 'Button label (leave empty for "' + auto + '")');
      t.addEventListener('change', () => { onSave(t.value.trim().slice(0, 20)); t.value = t.value.trim().slice(0, 20); });
      return t;
    };

    const labelRow = (value, auto, onSave) => {
      const r = document.createElement('div');
      r.style.cssText = 'display:flex;align-items:center;gap:6px';
      const n = document.createElement('span');
      n.className = 'ffs-hint';
      n.textContent = 'Label';
      n.style.cssText = 'flex:none;width:96px';
      r.append(n, labelBox(value, auto, onSave));
      return r;
    };
    const posRow = (value, onSave) => hub.ui.choice({ label: 'Position', options: [['first', 'First'], ['last', 'Last']], value, onChange: onSave });

    // "Copy from …": take another page's buttons and Max / Zero / Max fill settings, for any other
    // page whose buttons are switched on. Asks first, in the panel itself.
    const others = PAGE_KEYS.filter((k) => k !== key && cfgOf(k).on);
    if (others.length) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;align-items:center';
      const ask = document.createElement('div');
      ask.style.cssText = 'display:none;align-items:center;gap:6px;flex-wrap:wrap;width:100%';
      others.forEach((k) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ffs-btn';
        b.textContent = 'Copy from ' + PAGES[k].name;
        b.addEventListener('click', () => {
          ask.innerHTML = '';
          const t = document.createElement('span');
          t.className = 'ffs-hint';
          t.textContent = 'Replace this page\'s buttons and settings with ' + PAGES[k].name + '\'s?';
          const yes = document.createElement('button');
          yes.type = 'button';
          yes.className = 'ffs-btn';
          yes.style.cssText = 'background:#4a1f1f;border-color:#7a2e2e;color:#ffb3b3';
          yes.textContent = 'Copy';
          const no = document.createElement('button');
          no.type = 'button';
          no.className = 'ffs-btn';
          no.textContent = 'Cancel';
          no.addEventListener('click', () => { ask.style.display = 'none'; });
          yes.addEventListener('click', () => {
            const from = cfgOf(k);
            set.pages[key] = Object.assign({}, from, { on: c.on, buttons: copyButtons(from.buttons) });
            save();
            el.innerHTML = '';
            renderPage(key, el);
          });
          ask.append(t, yes, no);
          ask.style.display = 'flex';
        });
        row.append(b);
      });
      el.append(row, ask);
    }

    const roomNote = p.room ? ', up to the space left in the vault' : '';
    el.append(
      hub.ui.toggle({ label: p.name + ' buttons', hint: 'Buttons under the ' + p.where + ' money box', value: c.on, onChange: (v) => { c.on = v; save(); } }),
      hub.ui.toggle({ label: 'Max fill', hint: 'Automatically fill the ' + p.where + ' box with your full on-hand balance' + roomNote, value: c.autoMax, onChange: (v) => { c.autoMax = v; save(); } }),
      hub.ui.group('Max button'),
      hub.ui.toggle({ label: 'Show it', hint: 'Fills the ' + p.where + ' with your full cash on hand' + roomNote, value: c.reset, onChange: (v) => { c.reset = v; save(); } }),
      labelRow(c.resetLabel, 'Max', (v) => { c.resetLabel = v; save(); }),
      posRow(c.resetPos, (v) => { c.resetPos = v; save(); }),
      hub.ui.group('Zero button'),
      hub.ui.toggle({ label: 'Show it', hint: 'Empties the ' + p.where + ' box', value: c.empty, onChange: (v) => { c.empty = v; save(); } }),
      labelRow(c.emptyLabel, 'Zero', (v) => { c.emptyLabel = v; save(); }),
      posRow(c.emptyPos, (v) => { c.emptyPos = v; save(); })
    );

    el.append(
      hub.ui.group('Buttons'),
      hub.ui.note('Each button takes its amount off the box. Amounts: 500k, 1.5m or 2b; a part of the full amount, like 1/2, 1/4 or 25%; or max to empty it. The label is what the button shows; leave it empty for the amount (e.g. −1m).')
    );
    const list = document.createElement('div');
    list.style.cssText = 'display:flex;flex-direction:column;gap:6px';
    el.append(list);

    const draw = () => {
      list.innerHTML = '';
      c.buttons.forEach((b, i) => {
        const r = document.createElement('div');
        r.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:nowrap';

        const amt = document.createElement('input');
        amt.className = 'ffs-input';
        amt.type = 'text';
        amt.style.cssText = 'width:96px;flex:none';
        amt.value = amountText(b.amount);
        amt.setAttribute('aria-label', 'Amount to take off');
        const lab = labelBox(b.label, autoText(b.amount), (v) => { b.label = v; save(); });
        amt.addEventListener('change', () => {
          const t = amt.value.trim().toLowerCase();
          const n = readAmount(t);
          const good = n !== null;
          if (good) { b.amount = n; save(); }
          amt.value = amountText(b.amount);
          amt.style.borderColor = good ? '' : '#c33';
          lab.placeholder = autoText(b.amount);
        });

        const small = (text, label, on) => {
          const x = document.createElement('button');
          x.type = 'button';
          x.className = 'ffs-btn';
          x.style.cssText = 'width:30px;padding:0;flex:none';
          x.textContent = text;
          x.setAttribute('aria-label', label);
          x.addEventListener('click', on);
          return x;
        };
        const move = (d) => () => {
          const j = i + d;
          if (j < 0 || j >= c.buttons.length) return;
          [c.buttons[i], c.buttons[j]] = [c.buttons[j], c.buttons[i]];
          save(); draw();
        };
        r.append(amt, lab,
          small('↑', 'Move up', move(-1)),
          small('↓', 'Move down', move(1)),
          small('×', 'Remove this button', () => { c.buttons.splice(i, 1); save(); draw(); }));
        list.append(r);
      });
      if (!c.buttons.length) list.append(hub.ui.note('No buttons yet.'));
    };
    draw();

    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:6px;flex-wrap:wrap;margin-top:4px';
    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'ffs-btn primary';
    addBtn.textContent = 'Add button';
    addBtn.addEventListener('click', () => { c.buttons.push({ amount: 1e6, label: '' }); save(); draw(); });
    const reset = document.createElement('button');
    reset.type = 'button';
    reset.className = 'ffs-btn';
    reset.textContent = 'Reset to defaults';
    // Asks first, in the panel itself (no browser pop-up).
    const ask = document.createElement('div');
    ask.style.cssText = 'display:none;align-items:center;gap:6px;flex-wrap:wrap;width:100%';
    const askText = document.createElement('span');
    askText.className = 'ffs-hint';
    askText.textContent = 'Replace your buttons with the default set?';
    const yes = document.createElement('button');
    yes.type = 'button';
    yes.className = 'ffs-btn';
    yes.style.cssText = 'background:#4a1f1f;border-color:#7a2e2e;color:#ffb3b3';
    yes.textContent = 'Reset';
    const no = document.createElement('button');
    no.type = 'button';
    no.className = 'ffs-btn';
    no.textContent = 'Cancel';
    ask.append(askText, yes, no);
    const showAsk = (on) => { ask.style.display = on ? 'flex' : 'none'; addBtn.style.display = reset.style.display = on ? 'none' : ''; };
    reset.addEventListener('click', () => showAsk(true));
    no.addEventListener('click', () => showAsk(false));
    yes.addEventListener('click', () => { c.buttons = copyButtons(DEFAULT_BUTTONS); save(); draw(); showAsk(false); });
    actions.append(addBtn, reset, ask);
    el.append(actions);
    // Where it works, no API key, and the Terms of Service, only in Balance's own pop-up:
    // with Lily Pad installed, its own Details tab already shows them.
    if (key === 'trade' && !hub.installed()) hub.renderDetails(el);
  }

  function renderStocks(el) {
    el.append(
      hub.ui.toggle({ label: 'Cash box on stocks', hint: 'A "$ cash" box next to each shares box', value: set.stocks, onChange: (v) => { set.stocks = v; save(); } }),
      hub.ui.group('How it works'),
      hub.ui.note('Type how much money you want to spend (buying) or raise (selling), and the shares box is filled in for you. Then press Torn\'s own Buy or Sell button.'),
      hub.ui.note('You can type 1.5m, 500k, 2b, max (or all), half, quarter, 25% or 1/3. Buying never spends more than you typed; selling raises at least what you typed, after Torn\'s 0.1% fee.')
    );
  }

  const hub = FatFrogHubClient({
    id: 'balance',
    name: 'Fat Frog Balance',
    version: '0.9.4',
    access: '',
    hasOwnKey: false,
    iconPath: 'M60 56V98M44 98H76M30 64H90M30 64L22 82H38ZM90 64L82 82H98Z',
    visibility: 'public',
    // Saved settings Lily Pad can back up and restore (no keys or caches).
    storage: ['fatfrog:balance:v1'],
    pageUrl: 'https://www.torn.com/trade.php',
    pageName: 'Trade',
    // The same facts as the @fatfrog-page / @fatfrog-key / @fatfrog-tos-* header lines, word for word.
    details: {
      pages: [{ name: 'Trade' }, { name: 'Stock market' }, { name: 'PI vault' }, { name: 'Company vault' }],
      key: { level: 'none', optional: false },
      tos: {
        storage: 'Only locally (your button list and on/off settings, in this browser)',
        sharing: 'Nobody',
        purpose: 'Public community tools',
        key: 'Not stored / Not shared (no API key used)',
        level: 'None (no API key used)'
      }
    },
    settings: {
      tabs: [{ id: 'trade', label: 'Trade' }, { id: 'vault', label: 'PI vault' }, { id: 'company', label: 'Company' }, { id: 'stocks', label: 'Stocks' }],
      render(tab, el) {
        if (tab === 'stocks') renderStocks(el);
        else renderPage(PAGES[tab] ? tab : 'trade', el);
      }
    }
  });
})();
