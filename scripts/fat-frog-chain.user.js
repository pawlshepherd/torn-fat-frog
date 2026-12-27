// ==UserScript==
// @name         Fat Frog Chain
// @namespace    fatfrog.torn.chain
// @version      0.1.9
// @description  Chain alerts on every Torn page: up to three warnings before your faction's chain runs out, each with its own time and number of pings. On-screen alerts, sound, or both. Phones need a Public API key; desktop works without one.
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-chain.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-chain.user.js
// @fatfrog-id   chain
// @fatfrog-icon M54 90H41A13 13 0 0 1 41 64H54M66 64H79A13 13 0 0 1 79 90H66M48 77H72
// @fatfrog-summary Up to three alerts, on screen and by sound, before your faction's chain runs out
// @fatfrog-notes When Fat Frog Alerts shares the bar and has something to show, the bar stays on screen as you scroll even with chain alerts off.
// @fatfrog-page Everywhere
// @fatfrog-key public optional
// @fatfrog-key-why Reads your faction's chain timer where Torn's page doesn't show it, as on phones
// @fatfrog-key-selections faction.chain
// @fatfrog-tos-storage Only locally (settings, the last chain count and timer read, which alert was last given, recent API call times, and your key’s last 4 characters)
// @fatfrog-tos-sharing Nobody
// @fatfrog-tos-purpose Competitive advantage (warns you before your faction’s chain runs out)
// @fatfrog-tos-key Not stored / Not shared (uses the Lily Pad key); without Lily Pad: Stored / Used only for automation (its own key, on this device, never shared)
// @fatfrog-tos-level Public (optional; faction chain)
// ==/UserScript==

/*
 * COMPLIANCE NOTES
 * - Automatic requests go to api.torn.com only (your faction's chain), and only while alerts are on, the tab
 *   is visible and the page itself doesn't show the chain timer. Open tabs share the answers.
 * - Nothing is ever requested from, clicked on or submitted to torn.com.
 * - From the page it only reads Torn's own chain bar, or the chain timer on the attack screen.
 * - Only the page you're using is read or asked about. While its tab is hidden, nothing runs. While it's visible
 *   but you're in another window, it reads nothing and calls nothing: it only runs down its last known countdown.
 * - The countdown banner is an ordinary link: one tap opens one page. With that setting off, and on the
 *   attack screen, taps go through it to the page, and nothing there ever moves.
 * - Sounds are made in the browser: no sound files. No outside sites, no websockets.
 * - The Terms of Service are the @fatfrog-tos-* lines above. They're shown under the key box when Lily Pad
 *   isn't installed, and on Lily Pad's Details tab when it is.
 */

(function () {
  'use strict';
  if (FatFrogSwitchedOff({ id: 'chain', name: 'Fat Frog Chain', version: '0.1.9' })) return; // switched off in Lily Pad

  const VERSION = '0.1.9'; // keep in step with @version and the version given to FatFrogHubClient
  const root = document.documentElement;
  if (window.top !== window.self || root.dataset.fatfrogChain) return; // one copy per page
  root.dataset.fatfrogChain = VERSION;

  const SETTINGS = 'fatfrog:chain:settings';
  const CACHE = 'fatfrog:chain:cache';
  const FIRED = 'fatfrog:chain:fired';
  const OWN_KEY = 'fatfrog:chain:own-key';
  const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN;
  const FULL = 300;   // a hit puts the timer back to 5 minutes
  const WAR = 'https://www.torn.com/factions.php?step=your#/war/rank';
  const BEAT = 0.5;   // seconds from one ping to the next, and from one flash to the next
  const LATEST = 285; // the earliest warning that can be set, in seconds left

  /* ---------------- storage and settings ---------------- */

  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } };
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const clamp = (v, min, max, def) => (Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : def);

  const DEFAULTS = [{ on: true, sec: 60, pings: 1 }, { on: true, sec: 40, pings: 2 }, { on: true, sec: 20, pings: 3 }];
  const VOLUMES = { low: 0.12, medium: 0.35, high: 0.9 };
  // Made in the browser, each under half a second so it fits the beat. A sound is a list of tones:
  // [pitch, loudness, length, wave, start, pitch it slides to]. Pitches in Hz, times in seconds.
  const SOUNDS = {
    ping: ['Ping', [[1175, 0.7, 0.34], [2350, 0.25, 0.34]]],
    bell: ['Bell', [[830, 0.45, 0.45], [1245, 0.25, 0.4], [2290, 0.2, 0.3], [3400, 0.08, 0.2]]],
    chime: ['Chime', [[1047, 0.6, 0.22], [1568, 0.6, 0.32, 'sine', 0.12]]],
    beep: ['Beep', [[988, 0.3, 0.2, 'square']]],
    drop: ['Drop', [[520, 0.9, 0.16, 'sine', 0, 1500], [700, 0.5, 0.14, 'sine', 0.14, 1900]]],
    siren: ['Siren', [[650, 0.4, 0.4, 'sawtooth', 0, 1400]]],
    croak: ['Croak', [0, 1, 2, 3, 4, 7, 8, 9, 10, 11].map((n) => [n < 6 ? 230 : 290, 0.6, 0.032, 'sawtooth', n * 0.034, n < 6 ? 180 : 210])]
  };
  const VISUALS = [['full', 'Banner + edges'], ['banner', 'Banner'], ['off', 'Off']];

  let S = {};
  function readSettings() {
    const s = obj(load(SETTINGS, {}));
    const saved = Array.isArray(s.alerts) ? s.alerts : [];
    S = {
      on: s.on === true,
      sound: s.sound !== false,
      link: s.link !== false,
      volume: VOLUMES[s.volume] ? s.volume : 'medium',
      visual: VISUALS.some(([v]) => v === s.visual) ? s.visual : 'full',
      min: clamp(s.min, 1, 100000, 10),
      alerts: DEFAULTS.map((d, i) => {
        const a = obj(saved[i]);
        return { on: typeof a.on === 'boolean' ? a.on : d.on, sec: clamp(a.sec, 5, LATEST, d.sec), pings: clamp(a.pings, 0, 5, d.pings),
          tone: [a.tone, s.tone, 'ping'].find((t) => Object.keys(SOUNDS).includes(t)) }; // s.tone: the one sound for all alerts in 0.1.5 to 0.1.7
      })
    };
  }
  function save(patch) {
    store(SETTINGS, Object.assign(obj(load(SETTINGS, {})), patch));
    readSettings();
    tick();
  }
  const saveAlert = (i, patch) => save({ alerts: S.alerts.map((a, n) => (n === i ? Object.assign({}, a, patch) : a)) });
  readSettings();

  // Alerts that are on, last warning first.
  const live = () => S.alerts.filter((a) => a.on).sort((a, b) => a.sec - b.sec);
  // The last warning is always red, the one before it orange, the earliest yellow.
  const colorOf = (a) => ['#FF6B6B', '#FF9F43', '#FFD43B'][Math.max(0, live().findIndex((x) => x.sec === a.sec))];

  // { tail, at, asked, end, count, seen, calls } shared between open tabs
  let cache = {};
  const readCache = () => { cache = obj(load(CACHE, {})); };
  function updateCache(patch) { readCache(); Object.assign(cache, patch); store(CACHE, cache); }
  readCache();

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
    id: 'chain',
    name: 'Fat Frog Chain',
    version: '0.1.9',
    access: 'public',
    selections: { faction: ['chain'] },
    reason: 'Reads your faction\'s chain timer where Torn\'s page doesn\'t show it, as on phones',
    hasOwnKey: false,
    keyOptional: true,
    keyUse: 'shared',
    iconPath: 'M54 90H41A13 13 0 0 1 41 64H54M66 64H79A13 13 0 0 1 79 90H66M48 77H72',
    visibility: 'public',
    siteWide: true,
    storage: ['fatfrog:chain:settings'],
    // Word for word the @fatfrog-page / -key / -tos header lines.
    details: {
      pages: [{ name: 'Everywhere' }],
      key: { level: 'public', optional: true, why: 'Reads your faction\'s chain timer where Torn\'s page doesn\'t show it, as on phones', selections: ['faction.chain'] },
      tos: {
        storage: 'Only locally (settings, the last chain count and timer read, which alert was last given, recent API call times, and your key’s last 4 characters)',
        sharing: 'Nobody',
        purpose: 'Competitive advantage (warns you before your faction’s chain runs out)',
        key: 'Not stored / Not shared (uses the Lily Pad key); without Lily Pad: Stored / Used only for automation (its own key, on this device, never shared)',
        level: 'Public (optional; faction chain)'
      }
    },
    settings: { tabs: [{ id: 'chain', label: 'Chain' }], render: (tab, box) => drawSettings(box) }
  });
  // With Lily Pad: always its shared key. Without it: this script's own. Never Torn PDA's.
  const apiKey = () => (hub.installed() ? hub.key('') : ownKey());

  /* ---------------- the chain, from Torn's page ---------------- */

  const seconds = (text) => {
    const m = /(?:(\d+):)?(\d{1,2}):(\d{2})/.exec(text || '');
    return m ? (+m[1] || 0) * 3600 + +m[2] * 60 + +m[3] : null;
  };
  function hits(text) {
    const m = /(\d[\d,.]*)\s*([km]?)/i.exec(text || '');
    if (!m) return null;
    const unit = { k: 1e3, m: 1e6 }[m[2].toLowerCase()];
    return unit ? Math.round(parseFloat(m[1].replace(/,/g, '')) * unit) : parseInt(m[1].replace(/[,.]/g, ''), 10);
  }
  let cooling = false, lastLeft = 0;
  // { count, left }. left: seconds; 0 = no chain; null = this page doesn't show the timer. null = nothing to read.
  function readPage() {
    // Attack screen: "2,630 (04:01)"
    for (const e of document.querySelectorAll('[class*="labelTitle___"]')) {
      const m = /^\s*(\d[\d,.]*\s*[km]?)\s*\(\s*(\d+:\d{2}(?::\d{2})?)\s*\)\s*$/i.exec(e.textContent);
      if (m) return pageChain(hits(m[1]), seconds(m[2]), false);
    }
    // Everywhere else: Torn's chain bar. On phones it has the hits but no timer.
    let found = null;
    for (const bar of document.querySelectorAll('#barChain, a[class*="chain-bar___"], a[class*="chainBar___"]')) {
      const value = bar.querySelector('[class*="bar-value___"], [class*="barValue___"]');
      const time = bar.querySelector('[class*="bar-timeleft___"], [class*="barTimeLeft___"], [class*="barTimeleft___"]');
      const text = value ? value.textContent : (/\d[\d,.]*\s*[km]?\s*\/\s*\d/i.exec(bar.textContent) || [''])[0];
      const p = pageChain(hits(text), time ? seconds(time.textContent) : null, !!bar.querySelector('[class*="cooldown"]') || /cooldown/i.test(bar.className));
      if (p.left != null) return p;
      if (p.count != null) found = found || p;
    }
    return found;
  }
  function pageChain(count, left, cooldown) {
    if (count === 0 || cooldown) return { count: 0, left: 0 };
    if (left != null) {
      // After a chain the same bar counts its cooldown down. A chain timer is never over 5 minutes,
      // so once a longer one was seen, it's the cooldown until the timer jumps up again.
      if (left > FULL) cooling = true;
      else if (cooling && left > lastLeft + 2) cooling = false;
      lastLeft = left;
      if (cooling) return { count: 0, left: 0 };
    }
    return { count, left };
  }

  /* ---------------- the chain, from the Torn API (api.torn.com only) ---------------- */

  const tail = (k) => String(k).slice(-4);
  const lastHour = () => (Array.isArray(cache.calls) ? cache.calls : []).filter((t) => Date.now() - t < HOUR);
  let busy = false, apiError = '', badKey = '', pauseUntil = 0, failedAt = 0;
  async function ask() {
    const key = apiKey();
    if (busy || !key || key === badKey || Date.now() < pauseUntil) return;
    busy = true;
    const sent = Date.now();
    readCache();
    if (cache.tail !== tail(key)) { cache = { tail: tail(key), seen: cache.seen, calls: cache.calls }; store(CACHE, cache); }
    updateCache({ asked: sent, calls: lastHour().concat(sent) }); // before asking, so other tabs don't ask too
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), 8 * SEC);
    try {
      // The timestamp asks Torn for a new answer: a stored one could miss the latest hit.
      const q = new URLSearchParams({ timestamp: Math.floor(sent / SEC), key, comment: 'FatFrogChain' });
      const d = await (await fetch('https://api.torn.com/v2/faction/chain?' + q, { credentials: 'omit', signal: stop.signal })).json();
      if (d && d.error) throw Object.assign(new Error(d.error.error || 'error ' + d.error.code), { code: d.error.code });
      const c = obj(d && d.chain);
      const left = Number(c.timeout) || 0;
      const got = Date.now();
      let end = left > 0 ? Math.round((sent + got) / 2) + left * SEC : 0;
      // Torn sends whole seconds, so ignore tiny differences.
      if (end && c.current === cache.count && Math.abs(end - cache.end) < 1500) end = cache.end;
      updateCache({ at: got, from: sent, count: Number(c.current) || 0, end });
      apiError = '';
    } catch (e) {
      failedAt = Date.now();
      apiError = e.code ? e.message : 'the Torn API could not be reached';
      if ([1, 2, 10, 13, 16, 18].includes(e.code)) badKey = key;            // not tried again until the key changes
      else pauseUntil = Date.now() + (e.code === 6 || e.code === 7 ? 10 * MIN : e.code ? 30 * SEC : 5 * SEC);
    } finally {
      clearTimeout(timer);
      busy = false;
      tick();
      redrawSettings();
    }
  }

  // Is this the page being used? Phone browsers and apps show one page at a time and often report no focus until
  // the first tap, so there a visible page counts.
  const phone = window.matchMedia('(hover: none) and (pointer: coarse)');
  const active = () => !document.hidden && (phone.matches || document.hasFocus());
  // The last countdown read by the page in use, shared so a second Torn window never runs down an older one.
  function hold(c) {
    const h = cache.held;
    const next = c && c.end ? { count: c.count, end: c.end } : null;
    if (!next && !h) return;
    if (next && h && h.count === next.count && Math.abs(h.end - next.end) < 2 * SEC) return;
    updateCache({ held: next });
  }
  const held = () => (cache.held && cache.held.end > Date.now() ? { count: cache.held.count, end: cache.held.end, src: 'held' } : null);

  // Seconds left, as Torn shows them. Torn's own timer is used as it is. A countdown run here goes by whole
  // seconds from the API, so it rounds down: never behind Torn's timer because of rounding.
  const leftOf = (c) => { const s = (c.end - Date.now()) / SEC; return Math.max(0, c.src === 'page' ? Math.round(s) : Math.floor(s)); };

  let hitAt = 0; // when the page's hit count last changed: anything read before that is out of date
  // { count, end, src } while a chain runs, else null
  function current(p) {
    const now = Date.now();
    if (p && p.left === 0) return null;
    if (p && p.left != null) return { count: p.count, end: now + p.left * SEC, src: 'page' }; // exactly Torn's own timer
    const known = apiKey() && cache.tail === tail(apiKey()) && cache.end > now;
    if (known) return { count: p && p.count != null ? Math.max(p.count, cache.count || 0) : cache.count, end: cache.end, src: 'api' };
    // The API says no chain is running: Torn's phone bar may still show the hits of the last one.
    if (apiKey() && cache.tail === tail(apiKey()) && cache.at && cache.end === 0 && cache.from >= hitAt) return null;
    return p && p.count ? { count: p.count, end: 0, src: '' } : null; // running, time unknown
  }
  const recent = () => cache.at && Date.now() - cache.from < 3 * SEC && cache.from >= hitAt;
  // The API is only needed while alerts are on and the page doesn't show the timer.
  function maybeAsk(p, c) {
    if (!S.on || !live().length || (p && p.left != null)) return;
    const now = Date.now();
    const since = now - (cache.asked || 0);
    if (p && p.count != null && p.count !== cache.seen) {
      if (cache.seen != null) hitAt = now + SEC; // give Torn a second to count the hit
      updateCache({ seen: p.count });
    }
    if (hitAt && now >= hitAt && (cache.from || 0) < hitAt && since >= 2 * SEC) { ask(); return; }
    let every;
    if (!c) every = 30 * SEC;
    else if (!c.end) every = 5 * SEC;
    else {
      const left = (c.end - now) / SEC;
      const next = live().find((a) => left <= a.sec + 2 && !given(a, c.end));
      // Hits only ever move the end later, so the moments that matter are just before an alert.
      every = next && !recent() ? 2 * SEC : left <= live()[live().length - 1].sec ? 5 * SEC : 15 * SEC;
    }
    if (since >= every || since < 0) ask();
  }

  /* ---------------- sound ---------------- */

  let audio = null, ringing = null, owed = null;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  const audible = () => !!audio && audio.state === 'running';
  function wakeAudio() {
    if (!Ctx) return;
    try {
      if (!audio) { audio = new Ctx(); audio.onstatechange = () => { payOwed(); tick(); }; }
      if (audio.state !== 'running') audio.resume().catch(() => {});
    } catch (e) { audio = null; }
  }
  // Browsers only allow sound after a tap or key press on the page. An alert that came just before it rings then.
  function payOwed() {
    if (!owed || !audible()) return;
    const o = owed;
    owed = null;
    if (Date.now() < o.until) { play(o.pings, o.tone); if (o.color) flash(o.color, o.pings); }
  }
  function ring(pings, tone, color) {
    if (!pings) return;
    wakeAudio();
    if (audible()) play(pings, tone); else owed = { pings, tone, color, until: Date.now() + 5 * SEC };
  }
  function play(pings, tone) {
    if (ringing) { try { ringing.gain.cancelScheduledValues(0); ringing.gain.value = 0; } catch (e) { /* already gone */ } }
    const out = audio.createGain();
    out.gain.value = VOLUMES[S.volume];
    out.connect(audio.destination);
    ringing = out;
    const start = audio.currentTime + 0.05; // the flash takes the same 0.05 s to reach full brightness
    for (let i = 0; i < pings; i++) strike(audio, out, start + i * BEAT, SOUNDS[tone][1]);
  }
  function strike(ctx, out, at, tones) {
    tones.forEach(([hz, level, length, wave, wait, to]) => {
      const t = at + (wait || 0), o = ctx.createOscillator(), g = ctx.createGain();
      o.type = wave || 'sine';
      o.frequency.setValueAtTime(hz, t);
      if (to) o.frequency.exponentialRampToValueAtTime(to, t + length);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(level, t + Math.min(0.012, length / 4));
      if (wave === 'square' || wave === 'sawtooth') g.gain.setValueAtTime(level, t + length * 0.7); // these hold, then stop
      g.gain.exponentialRampToValueAtTime(0.0001, t + length);
      o.connect(g);
      g.connect(out);
      o.start(t);
      o.stop(t + length + 0.02);
    });
  }
  const gesture = () => { if (S.on && S.sound && !audible()) wakeAudio(); payOwed(); };
  ['pointerup', 'touchend', 'keydown', 'click'].forEach((t) => document.addEventListener(t, gesture, { capture: true, passive: true }));

  /* ---------------- alerting ---------------- */

  // Was this alert, or a later one, already given for this countdown? A hit moves the end by 15 seconds or more.
  // Kept in storage, so changing page or having two windows open doesn't repeat it.
  function given(a, end) {
    const f = obj(load(FIRED, {}));
    return Math.abs((f.end || 0) - end) < 8 * SEC && f.sec <= a.sec;
  }
  let demo = null; // { alert, until } from a Test button
  function alarm(a, test) {
    const color = S.visual === 'full' ? colorOf(a) : '';
    if (S.sound || test) ring(a.pings, a.tone, color);
    if (color) flash(color, Math.max(1, a.pings));
  }
  function check(c) {
    if (!S.on || !c || !c.end || c.count < S.min) return null;
    const left = leftOf(c);
    if (left <= 0) return null;
    const a = live().find((x) => left <= x.sec);
    if (!a) return null;
    if (!given(a, c.end)) {
      // From the API: only after a new answer, so a hit that just landed never sets it off. If Torn's API
      // can't be reached, warn anyway: a needless alert is better than a lost chain.
      if (c.src === 'api' && !recent() && !(Date.now() - failedAt < 30 * SEC)) return null;
      store(FIRED, { end: c.end, sec: a.sec });
      alarm(a);
      say.textContent = 'Chain: ' + left + ' seconds left';
    }
    return { a, left, count: c.count, own: c.src === 'held' };
  }

  /* ---------------- on screen ---------------- */

  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const button = (cls, text, onClick, label) => {
    const b = el('button', cls, text);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); onClick(e); });
    return b;
  };
  const clock = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
  const count = (n) => Number(n || 0).toLocaleString('en-US');

  const style = el('style');
  style.id = 'fatfrog-chain-css';
  style.textContent = `
    #fatfrog-chain{box-sizing:border-box;width:100%;height:36px;margin:0 0 8px;clear:both}
    #fatfrog-chain .ffch-row{display:flex;align-items:center;gap:6px;width:100%;height:36px;font:12px/1 Arial,sans-serif}
    #fatfrog-chain .ffch-row.stuck{position:fixed;top:0;z-index:99990;background:#222;border-bottom:1px solid #444}
    #fatfrog-chain *{box-sizing:border-box}
    #fatfrog-chain button{display:flex;align-items:center;justify-content:center;flex:none;height:28px;margin:0;border:0;cursor:pointer;font:bold 12px Arial,sans-serif;line-height:1}
    #fatfrog-chain .ffch-own{display:flex;align-items:center;gap:6px;flex:0 1 auto;min-width:0}
    #fatfrog-chain .ffch-slot{flex:1 1 0;min-width:0;padding-left:8px;border-left:1px solid #555}
    #fatfrog-chain .ffch-row:has(.ffa-asking) .ffch-slot{padding-left:0;border-left:0}
    #fatfrog-chain .ffch-slot:empty,#fatfrog-chain .menu+.ffch-slot{display:none}
    #fatfrog-chain .ffch-row:has(.ffa-asking) .ffch-own{display:none}
    #fatfrog-chain .ffch-b svg{margin-right:6px}
    #fatfrog-chain .ffch-cog{width:28px;padding:0;background:none;color:#ccc;font-size:14px;font-weight:normal}
    #fatfrog-chain .ffch-b{padding:0 12px;border-radius:14px;background:#333;color:#eee;white-space:nowrap}
    #fatfrog-chain .ffch-sw{background:none;border:1.5px solid #777;color:#aaa}
    #fatfrog-chain .ffch-sw.on{border-color:#4CC261;color:#4CC261}
    body:not(.dark-mode) #fatfrog-chain .ffch-row:not(.stuck) .ffch-sw{color:#555}
    body:not(.dark-mode) #fatfrog-chain .ffch-row:not(.stuck) .ffch-sw.on{border-color:#2E8F43;color:#1F7A33}
    #fatfrog-chain .ffch-say{flex:0 1 auto;min-width:0;padding:2px 0;color:#999;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
    #fatfrog-chain button:focus-visible{outline:2px solid #fff;outline-offset:-2px}
    #fatfrog-chain-alert{position:fixed;z-index:2147483101;top:calc(var(--ffch-top,8px) + env(safe-area-inset-top,0px));left:50%;transform:translateX(-50%);display:flex;align-items:baseline;gap:10px;padding:10px 18px;border-radius:24px;color:#10181A;font:bold 14px/1 Arial,sans-serif;white-space:nowrap;text-decoration:none;box-shadow:0 3px 14px rgba(0,0,0,.55);pointer-events:none}
    #fatfrog-chain-alert:hover{color:#10181A;text-decoration:none}
    #fatfrog-chain-alert.tap{pointer-events:auto;cursor:pointer}
    #fatfrog-chain-alert:focus-visible{outline:2px solid #fff;outline-offset:2px}
    #fatfrog-chain-alert b{font-size:22px;font-variant-numeric:tabular-nums}
    #fatfrog-chain-edge{position:fixed;inset:0;z-index:2147483100;pointer-events:none;opacity:0;box-shadow:inset 0 0 0 5px var(--ffch),inset 0 0 46px 8px var(--ffch);animation:ffch-pulse ${BEAT}s linear var(--ffch-n)}
    @keyframes ffch-pulse{0%{opacity:0}10%,25%{opacity:1}90%,100%{opacity:0}}
    @media (prefers-reduced-motion:reduce){#fatfrog-chain-edge{animation:ffch-hold 1.5s linear 1}@keyframes ffch-hold{0%,95%{opacity:.8}100%{opacity:0}}}
    #fatfrog-chain-say{position:fixed;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);pointer-events:none}
  `;
  (document.head || root).appendChild(style);
  const say = el('div'); // for screen readers, only when an alert is given
  say.id = 'fatfrog-chain-say';
  say.setAttribute('role', 'alert');
  document.body.appendChild(say);

  function flash(color, times) {
    const old = document.getElementById('fatfrog-chain-edge');
    if (old) old.remove();
    const e = el('div');
    e.id = 'fatfrog-chain-edge';
    e.setAttribute('aria-hidden', 'true');
    e.style.setProperty('--ffch', color);
    e.style.setProperty('--ffch-n', times);
    // Speakers, and Bluetooth most of all, play a little late: hold the flash back by as much, where the browser says.
    e.style.animationDelay = (audible() ? Math.min(0.5, audio.outputLatency || 0) : 0) + 's';
    e.addEventListener('animationend', () => e.remove());
    document.body.appendChild(e);
  }

  let banner = null, bannerSig = '', since = 0;
  function drawBanner(now) {
    if (demo && Date.now() > demo.until) demo = null;
    const show = demo ? { a: demo.alert, left: demo.alert.sec, count: 0 } : now;
    const top = stuck ? '44px' : '8px'; // below the bar when that's at the top of the screen
    if (!show || S.visual === 'off') { if (banner) { banner.remove(); banner = null; bannerSig = ''; } return; }
    if (!banner) { banner = el('a'); banner.id = 'fatfrog-chain-alert'; banner.setAttribute('aria-hidden', 'true'); since = Date.now(); }
    // Not in the first moment, so a tap already on its way to the page isn't caught. Never on the attack screen or in a test.
    if (S.link !== banner.hasAttribute('href')) {
      if (S.link) { banner.href = WAR; banner.setAttribute('aria-label', 'Chain running out: open your faction\'s war page'); banner.removeAttribute('aria-hidden'); }
      else { banner.removeAttribute('href'); banner.removeAttribute('aria-label'); banner.setAttribute('aria-hidden', 'true'); }
    }
    banner.classList.toggle('tap', S.link && !demo && !attacking() && Date.now() - since >= 700);
    const sig = [show.left, show.count, colorOf(show.a), !!demo, show.own].join();
    if (sig !== bannerSig) {
      bannerSig = sig;
      banner.style.background = colorOf(show.a);
      banner.replaceChildren(el('span', '', demo ? 'Chain (test)' : 'Chain ' + count(show.count) + (show.own ? ' · not updating' : '')), el('b', '', clock(show.left)));
    }
    if (banner.style.getPropertyValue('--ffch-top') !== top) banner.style.setProperty('--ffch-top', top);
    if (!banner.isConnected) document.body.appendChild(banner);
  }

  // The bar: only while a chain runs. Same place as the other Fat Frog bars, never on the attack screen,
  // where something appearing could move a button under your finger.
  let bar = null, row = null, own = null, menu = false, barSig = '', stuck = false, chaining = false;
  // Fat Frog Alerts, when it's running too, puts its chips in this bar's slot, so there's one bar and one cog.
  const shared = () => !!root.dataset.fatfrogAlertsShares;
  const settingsOf = (id) => {
    menu = false;
    if (id === 'chain') hub.openSettings('chain');
    else document.dispatchEvent(new CustomEvent('fatfrog:hub:' + (hub.installed() ? 'open' : 'open-settings'), { detail: JSON.stringify({ id }) }));
    tick();
  };
  const BELL = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M6 17V11a6 6 0 0 1 12 0v6l1.5 1.5h-15ZM10 21h4';
  const bell = (on) => BELL + (on ? '' : 'M3 3L21 21') + '" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const host = () => document.querySelector('#mainContainer .content-wrapper') || document.querySelector('.content-wrapper');
  const attacking = () => /[?&]sid=attack\b/i.test(location.search);
  // Once the bar's place has scrolled off the top, the bar is held at the top of the screen. Its place keeps its
  // height, so nothing on the page moves.
  function stick() {
    if (!bar) return;
    // Also for Fat Frog Alerts' chips in the slot, whatever this script's own switch says.
    const at = bar.isConnected && ((S.on && chaining) || row.querySelector('.ffa-chip, .ffa-asking')) ? bar.getBoundingClientRect() : null;
    const now = !!at && at.top < 0;
    if (now !== stuck) { stuck = now; row.classList.toggle('stuck', now); }
    const left = now ? at.left + 'px' : '', width = now ? at.width + 'px' : '';
    if (row.style.left !== left) row.style.left = left;
    if (row.style.width !== width) row.style.width = width;
  }
  function drawBar(p, c) {
    const h = host();
    const alone = !hub.installed();
    const running = chaining = !!c && c.count >= S.min;
    // Without Lily Pad the bar stays with nothing to say, as it holds the only way to the settings.
    if (!h || attacking() || (!running && !alone)) { if (bar) bar.remove(); stick(); return; }
    const left = running && c.end ? leftOf(c) : null;
    const key = apiKey();
    // Alerts are on but can't work here: say so instead of staying silent.
    const problem = !running || !S.on || c.end || !active() ? '' : !key ? 'nokey' : key === badKey || apiError ? 'error' : '';
    const away = !active();
    const text = !running ? (c && c.count ? 'Chain ' + count(c.count) + ' · alerts start at ' + count(S.min) : away ? 'Click Torn to check for a chain' : 'No chain') : problem === 'error' ? 'Can\'t read the timer: ' + apiError
      : 'Chain ' + count(c.count) + (left != null && (S.on || c.src !== 'api') ? ' · ' + clock(left) : '') +
        (away ? ' · not updating: click Torn' : S.on && !live().length ? ' · no alerts set' : S.on && S.sound && !audible() && live().some((a) => a.pings) ? ' · tap the page for sound' : '');
    const both = shared();
    if (!both) menu = false;
    if (!bar) { bar = el('div'); bar.id = 'fatfrog-chain'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Fat Frog Chain'); row = el('div', 'ffch-row'); own = el('div', 'ffch-own'); const slot = el('div', 'ffch-slot'); slot.id = 'fatfrog-bar-slot'; row.append(own, slot); bar.append(row); }
    // Sharing: hits and timer go on the switch itself, to leave room for the chips. Text beside it only when something's wrong.
    const pill = !both ? (S.on ? 'Alerts on' : 'Alerts off') : running && !problem ? text.split(' · ').slice(0, 2).join(' · ') : running ? 'Chain ' + count(c.count) : 'Chain';
    const beside = !both ? text : problem === 'error' ? text : running ? (problem ? '' : text.split(' · ').slice(c.end && (S.on || c.src !== 'api') ? 2 : 1).join(' · ')) : '';
    const shape = [running, S.on, problem, both, menu, !!beside].join('|');
    const sig = [shape, pill, beside].join('|');
    if (sig !== barSig) {
      barSig = sig;
      if (own.dataset.shape === shape) { // only the text changes each second, so the buttons stay put
        const b = own.querySelector('.ffch-pill'), t = own.querySelector('.ffch-say');
        if (b && b.textContent !== pill) b.textContent = pill;
        if (t && t.textContent !== beside) t.textContent = beside;
      } else {
        own.dataset.shape = shape;
        own.classList.toggle('menu', menu);
        const parts = [button('ffch-cog', '⚙️', () => { if (both) { menu = !menu; tick(); } else settingsOf('chain'); }, both ? 'Fat Frog settings' : 'Fat Frog Chain settings')];
        if (menu) {
          parts.push(button('ffch-b', 'Chain settings', () => settingsOf('chain')), button('ffch-b', 'Alerts settings', () => settingsOf('alerts')), button('ffch-b', 'Cancel', () => { menu = false; tick(); }));
        } else {
          if (running) {
            const b = button('ffch-b ffch-sw' + (S.on ? ' on' : ''), '', toggle, 'Chain alerts');
            if (both) b.innerHTML = bell(S.on);
            b.append(el('span', 'ffch-pill', pill));
            b.setAttribute('role', 'switch');
            b.setAttribute('aria-checked', String(S.on));
            parts.push(b);
          }
          if (problem === 'nokey') parts.push(button('ffch-b', both ? 'Add API key' : 'Add a Public API key', () => (alone ? hub.openSettings('chain') : hub.open())));
          if (beside) parts.push(el('span', 'ffch-say', beside));
        }
        own.replaceChildren(...parts);
      }
    }
    if (bar.parentElement !== h) h.insertBefore(bar, h.firstChild);
    stick();
  }
  const sample = () => (live().find((a) => a.pings) || S.alerts[0]).tone;
  function toggle() {
    const on = !S.on;
    if (on && S.sound) ring(1, sample()); // one ping, so you hear that sound works
    save({ on });
    redrawSettings();
  }

  /* ---------------- settings ---------------- */

  let mounted = null;
  // Redrawn after a check, unless something in it is being typed in.
  function redrawSettings() {
    if (!mounted || !mounted.isConnected) return;
    const f = document.activeElement;
    if (f && mounted.contains(f) && /^(INPUT|SELECT)$/.test(f.tagName)) return;
    drawSettings(mounted);
  }
  function drawSettings(box) {
    mounted = box;
    box.textContent = '';
    const ui = hub.ui;
    box.append(ui.toggle({ label: 'Chain alerts', hint: 'Stays as you leave it, also for the next chain. The same switch is at the top of the page while a chain runs.', value: S.on,
      onChange: () => toggle() }));
    if (S.on && !S.sound && S.visual === 'off') box.append(ui.note('Sound and on-screen alerts are both off, so nothing will happen.'));
    box.append(ui.group('Alerts'));
    S.alerts.forEach((a, i) => {
      const card = el('div');
      // Inline styles, because Lily Pad's window resets margins and padding with a stronger rule.
      card.style.cssText = 'display:flex;flex-direction:column;gap:6px;padding:6px 10px;border:1px solid #3a3a3a;border-radius:6px;background:#1d1d1d';
      card.append(ui.toggle({ label: 'Alert ' + (i + 1), value: a.on, onChange: (v) => { saveAlert(i, { on: v }); redrawSettings(); } }));
      if (a.on) {
        const at = ui.number({ label: 'Time left on the chain', suffix: 'seconds', min: 5, max: LATEST, value: a.sec, onChange: (v) => {
          saveAlert(i, { sec: v == null ? DEFAULTS[i].sec : v });
          at.querySelector('input').value = S.alerts[i].sec;
        } });
        card.append(at,
          ui.select({ label: 'Pings', options: [[0, 'Silent'], [1, '1 ping'], [2, '2 pings'], [3, '3 pings'], [4, '4 pings'], [5, '5 pings']], value: a.pings, onChange: (v) => { saveAlert(i, { pings: Number(v) }); if (document.activeElement) document.activeElement.blur(); redrawSettings(); } }),
          ...(S.sound && a.pings ? [ui.select({ label: 'Sound', hint: 'Plays once when you pick it.', options: Object.keys(SOUNDS).map((k) => [k, SOUNDS[k][0]]), value: a.tone, onChange: (v) => { saveAlert(i, { tone: v }); ring(1, v); } })] : []),
          ui.button({ label: 'Try it', text: 'Test', onClick: () => { const t = S.alerts[i]; demo = { alert: t, until: Date.now() + 3 * SEC }; alarm(t, S.sound); tick(); } }));
      }
      box.append(card);
    });
    box.append(ui.group('Sound'),
      ui.toggle({ label: 'Play sounds', hint: 'After opening a page, some browsers need one tap on it before they allow sound.', value: S.sound, onChange: (v) => { save({ sound: v }); redrawSettings(); } }));
    if (S.sound) box.append(ui.choice({ label: 'Volume', options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']], value: S.volume, onChange: (v) => { save({ volume: v }); ring(1, sample()); } }));
    box.append(ui.group('On screen'),
      ui.choice({ label: 'Show', hint: 'The banner counts down until someone hits. Edges flash once per ping.', options: VISUALS, value: S.visual, onChange: (v) => { save({ visual: v }); redrawSettings(); } }),
      ...(S.visual === 'off' ? [] : [ui.toggle({ label: 'Tap the banner for the war page', hint: 'Opens your faction\'s ranked war page. Off: taps go through the banner. Never on the attack screen.', value: S.link, onChange: (v) => save({ link: v }) })]),
      ui.group('Chain'),
      ui.number({ label: 'Start at', hint: 'Shorter chains are ignored.', suffix: 'hits', min: 1, max: 100000, value: S.min, onChange: (v) => save({ min: v == null ? 10 : v }) }),
      ui.note('Alerts work while a Torn page is showing on your screen, not from a tab in the background. While you use another window beside it, Chain runs down its last known countdown and can\'t see new hits until you click Torn again.'));
    if (!hub.installed()) keySection(box);
    else if (!apiKey()) box.append(ui.note('Phones need a Public API key in Lily Pad, because Torn\'s phone page doesn\'t show the chain timer.'));
    else if (apiError) box.append(ui.note('Last API problem: ' + apiError));
    if (apiKey()) box.append(ui.note('API calls in the last hour: ' + lastHour().length + '. Only made while alerts are on and the page has no chain timer: 4 a minute during a chain, 12 a minute once an alert is showing, more only around hits and alerts.'));
  }
  // Without Lily Pad only: this script's own key, with the Terms of Service right under it.
  function keySection(box) {
    const ui = hub.ui;
    box.append(ui.group('API key'), ui.text({ label: 'Your key (Public)', hint: 'Needed on phones, where Torn\'s page doesn\'t show the chain timer. Kept in this browser and only sent to api.torn.com.', value: ownKey(), placeholder: '16 characters', password: true, onChange: (v) => {
      v = v.trim();
      if (v && !/^[A-Za-z0-9]{16}$/.test(v)) apiError = 'not saved: an API key is 16 letters and numbers';
      else { store(OWN_KEY, v); apiError = badKey = ''; pauseUntil = 0; hub.setOwnKey(!!v); }
      if (document.activeElement) document.activeElement.blur();
      tick(); redrawSettings();
    } }));
    if (apiError) box.append(ui.note('API key: ' + apiError));
    const n = ui.note('');
    const link = (t, href) => { const a = el('a', '', t); a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.style.color = '#4CC261'; return a; };
    n.append(link('Create a key on Torn', 'https://www.torn.com/preferences.php#tab=api?step=addNewKey&title=FatFrogChain&faction=chain'), ' · ', link('Torn API terms', 'https://www.torn.com/api.html'));
    box.append(n);
    hub.renderDetails(box);
  }

  /* ---------------- start ---------------- */

  function tick() {
    if (document.hidden) return;
    let p = null, c;
    if (active()) {
      p = readPage();
      c = current(p);
      hold(c);
      maybeAsk(p, c);
    } else c = held(); // in another window: no reading, no API
    const due = check(c);
    drawBar(p, c);
    drawBanner(due);
  }
  const wake = () => { readSettings(); readCache(); tick(); };
  if (ownKey()) hub.setOwnKey(!hub.installed());
  if (S.on && S.sound) wakeAudio(); // some browsers allow sound straight away after a tap on the page before
  setInterval(tick, 500);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) wake(); });
  ['focus', 'blur'].forEach((t) => window.addEventListener(t, () => tick()));
  ['scroll', 'resize'].forEach((t) => window.addEventListener(t, stick, { passive: true }));
  window.addEventListener('storage', (e) => {
    if ([SETTINGS, OWN_KEY].includes(e.key)) { wake(); redrawSettings(); } else if (e.key === CACHE) readCache();
  });
  document.addEventListener('fatfrog:hub:ready', wake); // Lily Pad started after this script
  hub.onChange(() => { badKey = apiError = ''; pauseUntil = 0; wake(); redrawSettings(); });
  wake();
})();
