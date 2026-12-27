// ==UserScript==
// @name         Fat Frog Media
// @namespace    fatfrog.torn.media
// @version      0.9.6
// @description  Shows pictures, GIFs and YouTube links in Torn chat as previews you can open full screen, loads blocked pictures (like imgur in the UK) through DuckDuckGo's image proxy, and uploads pictures to your own ImgBB account. No Torn API key.
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/*
// @match        https://i.imgur.com/*
// @run-at       document-start
// @grant        GM_xmlhttpRequest
// @connect      api.imgbb.com
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-media.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-media.user.js
// @fatfrog-id   media
// @fatfrog-icon M36 58H84a6 6 0 0 1 6 6V92a6 6 0 0 1-6 6H36a6 6 0 0 1-6-6V64a6 6 0 0 1 6-6ZM38 91L52 77L62 87L69 80L82 91M77 68h0
// @fatfrog-summary Pictures, GIFs and YouTube in chat, full-screen viewer, imgur fix, ImgBB uploads
// @fatfrog-notes Lily Pad can now switch this script off, on its own or as part of a preset (Presets, in Lily Pad)
// @fatfrog-page Everywhere
// @fatfrog-key  none
// @fatfrog-site proxy.duckduckgo.com | Loads chat previews and imgur pictures so they show where their site is blocked (can be turned off) | https://duckduckgo.com/privacy
// @fatfrog-site i.ytimg.com | YouTube thumbnails on chat previews (through the proxy unless that's turned off) | https://www.youtube.com/t/terms
// @fatfrog-site www.youtube.com | Plays a YouTube link in the viewer, only when you tap its preview | https://www.youtube.com/t/terms
// @fatfrog-site api.imgbb.com | Only when you press Upload: sends your pictures to your own ImgBB account | https://imgbb.com/tos
// @fatfrog-tos-storage Only locally (settings and your ImgBB key, on this device)
// @fatfrog-tos-sharing Nobody (uploads go to your own ImgBB account; anyone with a picture's link can see it)
// @fatfrog-tos-purpose Public community tools (pictures and videos in chat, picture uploads)
// @fatfrog-tos-key Not stored / Not shared (no Torn API key; your ImgBB key stays on this device and is sent only to ImgBB)
// @fatfrog-tos-level None (no Torn API key used)
// ==/UserScript==

/*
 * Torn scripting rules check
 * - Makes no requests to torn.com and never clicks, sends or submits anything on Torn.
 * - Chat: reads links in chat messages already on the page you're viewing and adds a preview
 *   under them. Tapping a preview opens it full screen. Nothing is sent to Torn.
 * - Upload (optional, off until you add your own ImgBB key): the camera button by the chat box
 *   opens a pop-up where you choose up to 10 pictures. One tap of Upload sends them to ImgBB (one
 *   ImgBB request per picture, none to Torn) and puts their links into the chat box. You still
 *   press Torn's own send button yourself.
 * - Pictures elsewhere on Torn: imgur picture addresses are switched to DuckDuckGo's image proxy,
 *   as Fat Frog imgur did. An imgur picture opened in its own tab is sent through the proxy too.
 * - External sites (flag for staff review):
 *   - proxy.duckduckgo.com (on by default; can be turned off in settings, then pictures load
 *     straight from their own site): loads previews and imgur pictures. DuckDuckGo sees your IP address
 *     and the picture's address. Loaded with referrerpolicy="no-referrer", so it isn't told
 *     the pictures came from torn.com.
 *   - Video files play straight from the site they're on (the proxy only handles pictures).
 *   - YouTube links play in YouTube's own player (www.youtube.com, which Torn's page allows)
 *     inside the viewer, loaded only when you tap the preview. YouTube sees your IP address and
 *     that the player was opened on torn.com. The preview's thumbnail comes through the proxy.
 *   - Vimeo, Streamable, Twitch, Dailymotion and TikTok links get a preview tile that opens the
 *     video on its own site in a new tab (Torn's page doesn't allow their players).
 *   - api.imgbb.com: only when you press Upload. Sends the picture, your ImgBB API key and the
 *     delete-after time from settings. Nothing about your Torn account is sent.
 * - No Torn API key is used. No websockets.
 *
 * Terms of Service (same rows as the @fatfrog-tos- header lines and the details block given to FatFrogHubClient)
 * | Data Storage          | Only locally (settings and your ImgBB key, on this device)
 * | Data Sharing          | Nobody (uploads go to your own ImgBB account; anyone with a picture's link can see it)
 * | Purpose of Use        | Public community tools (pictures and videos in chat, picture uploads)
 * | Key Storage & Sharing | Not stored / Not shared (no Torn API key; your ImgBB key stays on this device and is sent only to ImgBB)
 * | Key Access Level      | None (no Torn API key used)
 * ImgBB (opt-in uploads): https://imgbb.com/tos and https://imgbb.com/privacy
 * DuckDuckGo (image proxy): https://duckduckgo.com/terms and https://duckduckgo.com/privacy
 */

(function () {
  'use strict';

  const PROXY = 'https://proxy.duckduckgo.com/iu/?u=';
  const NAME = 'Fat Frog Media';

  // An imgur picture opened on its own in a tab: send the tab through the proxy instead. (This runs
  // on imgur's own site, which can't see the settings saved on Torn, so it ignores the proxy switch.)
  // replace() keeps the blocked imgur address out of the back-button history.
  if (location.hostname === 'i.imgur.com') {
    location.replace(PROXY + encodeURIComponent(location.href));
    return;
  }

  // Lily Pad's on/off switch (and presets): when this script is switched off, do nothing else on Torn.
  // (The imgur tab redirect above runs on imgur's own site, which can't see Lily Pad's switch.)
  if (FatFrogSwitchedOff({ id: 'media', name: NAME, version: '0.9.6' })) return;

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

  // ================================================================== settings
  const STORE = 'fatfrog:media:v1';
  const DEFAULTS = {
    inline: true,       // previews under media links in chat
    proxy: true,        // load pictures through DuckDuckGo's image proxy (gets round regional blocks)
    autoload: true,     // load previews straight away (off: tap a tile to view)
    size: 'm',          // preview height: s / m / l
    video: true,        // previews for video links
    upload: true,       // upload button in chat (does nothing until a key is saved)
    key: '',            // the player's own ImgBB API key
    expiry: '0'         // ImgBB delete-after, in seconds ('0' = never)
  };
  const SIZES = { s: 80, m: 120, l: 180 };
  const EXPIRY = [['3600', '1 hour'], ['86400', '1 day'], ['604800', '1 week'], ['2592000', '30 days'], ['15552000', '180 days'], ['0', 'Never']];
  const load = () => { try { return Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(STORE)) || {}); } catch (e) { return Object.assign({}, DEFAULTS); } };
  let S = load();
  const save = (patch) => {
    S = Object.assign(load(), patch);
    try { localStorage.setItem(STORE, JSON.stringify(S)); } catch (e) { console.warn('[' + NAME + '] could not save settings', e); }
    apply();
  };
  window.addEventListener('storage', (e) => { if (e.key === STORE) { S = load(); apply(); } });

  let count = 0; // pictures loaded through the proxy on this page (imgur fixes and chat previews)

  // ================================================================== small helpers
  const h = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const link = (text, href) => { const a = h('a', '', text); a.href = href; a.target = '_blank'; a.rel = 'noopener noreferrer'; return a; };
  const viaProxy = (src) => PROXY + encodeURIComponent(src);
  // Pictures go through the proxy unless the player turned that off (no regional blocks for them).
  const pic = (src) => (S.proxy ? viaProxy(src) : src);
  const picture = (src) => {
    const img = document.createElement('img');
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.alt = '';
    img.src = src;
    return img;
  };
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const icon = (d, size) => {
    const s = document.createElementNS(SVG_NS, 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('width', size);
    s.setAttribute('height', size);
    s.setAttribute('aria-hidden', 'true');
    const p = document.createElementNS(SVG_NS, 'path');
    p.setAttribute('d', d);
    p.setAttribute('fill', 'none');
    p.setAttribute('stroke', 'currentColor');
    p.setAttribute('stroke-width', '2');
    p.setAttribute('stroke-linecap', 'round');
    p.setAttribute('stroke-linejoin', 'round');
    s.append(p);
    return s;
  };
  const ICON_CAMERA = 'M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1ZM12 16.5a3.5 3.5 0 1 0 0-7a3.5 3.5 0 0 0 0 7Z';
  const ICON_CLOSE = 'M6 6l12 12M18 6L6 18';
  // The Fat Frog tile (green frog with a smile): opens this script's settings.
  const MEDIA_ICON = 'M36 58H84a6 6 0 0 1 6 6V92a6 6 0 0 1-6 6H36a6 6 0 0 1-6-6V64a6 6 0 0 1 6-6ZM38 91L52 77L62 87L69 80L82 91M77 68h0';
  // This script's own frog tile (the same picture-frame frog the hub shows): opens its settings.
  const FROG_SVG = '<svg viewBox="0 0 120 120" width="22" height="22" aria-hidden="true"><circle cx="33" cy="30" r="18" fill="#3BAA4F"/><circle cx="87" cy="30" r="18" fill="#3BAA4F"/><rect x="6" y="32" width="108" height="82" rx="26" fill="#3BAA4F"/><circle cx="33" cy="28" r="10.5" fill="#fff"/><circle cx="87" cy="28" r="10.5" fill="#fff"/><circle cx="35.5" cy="29.5" r="5.5" fill="#10241A"/><circle cx="89.5" cy="29.5" r="5.5" fill="#10241A"/><path d="' + MEDIA_ICON + '" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const frogButton = (cls, onClick) => {
    const b = h('button', cls);
    b.type = 'button';
    b.setAttribute('aria-label', NAME + ' settings');
    b.innerHTML = FROG_SVG;
    b.addEventListener('click', (e) => { e.stopPropagation(); onClick(); });
    return b;
  };
  const ICON_OPEN = 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5';

  // ================================================================== styles
  const CSS = `
.ffmd-strip{display:flex !important;flex-wrap:wrap;gap:6px;margin:4px 0 2px;clear:both;line-height:normal;max-width:100%;min-width:0;box-sizing:border-box}
.ffmd-thumb{position:relative;display:inline-flex;align-items:center;justify-content:center;height:var(--ffmd-h,120px);min-width:56px;max-width:100%;margin:0;padding:0;border:1px solid rgba(128,128,128,.4);border-radius:6px;background:#151515;overflow:hidden;cursor:zoom-in;line-height:0;vertical-align:top;box-sizing:border-box;-webkit-tap-highlight-color:transparent}
.ffmd-thumb>img{display:block;height:100%;width:auto;max-width:min(260px,100%);min-width:0;object-fit:cover}
.ffmd-thumb.ffmd-vid{cursor:pointer}
.ffmd-thumb>img.ffmd-sizer{visibility:hidden;object-fit:fill}
.ffmd-vid .ffmd-tile{justify-content:flex-end;padding-bottom:8px}
.ffmd-thumb.ffmd-vid>img:not(.ffmd-sizer){position:absolute;inset:0;width:100%;height:100%;max-width:none}
.ffmd-tile{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;padding:0 10px;color:#bbb;font:11px/1.3 Arial,sans-serif;text-align:center;box-sizing:border-box}
.ffmd-tile b{color:#ddd;font-size:12px}
.ffmd-play{position:absolute;left:50%;top:50%;width:38px;height:38px;margin:-19px 0 0 -19px;border-radius:50%;background:rgba(0,0,0,.65);border:2px solid #fff;display:flex;align-items:center;justify-content:center;color:#fff;box-sizing:border-box}
.ffmd-play svg{margin-left:3px}
.ffmd-up{display:inline-flex;align-items:center;justify-content:center;flex:none;width:30px;height:30px;margin:0 4px 0 0;padding:0;border:0;border-radius:6px;background:transparent;color:inherit;opacity:.75;cursor:pointer;align-self:center}
.ffmd-up:hover{opacity:1}
.ffmd-v{position:fixed;inset:0;z-index:2147483650;background:rgba(0,0,0,.94);display:flex;flex-direction:column;font:13px Arial,sans-serif;color:#eee;text-align:left}
.ffmd-v *{box-sizing:border-box}
.ffmd-v-bar{display:flex;align-items:center;gap:6px;padding:8px 10px;padding-top:max(8px,env(safe-area-inset-top));flex:none}
.ffmd-v-btn.ffmd-v-frog{background:rgba(255,255,255,.12);padding:0 9px}
.ffmd-v-bar .ffmd-v-host{flex:1;min-width:0;color:#999;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ffmd-v-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:40px;min-width:40px;padding:0 10px;border:0;border-radius:20px;background:rgba(255,255,255,.12);color:#fff;font:13px Arial,sans-serif;text-decoration:none;cursor:pointer}
.ffmd-v-stage{flex:1;min-height:0;display:flex;align-items:center;justify-content:center;overflow:hidden;padding:0 6px 6px;padding-bottom:max(6px,env(safe-area-inset-bottom));touch-action:pan-x pan-y}
.ffmd-v-stage.zoomed{display:block;overflow:auto;-webkit-overflow-scrolling:touch}
.ffmd-v-media{display:block;max-width:100%;max-height:100%;object-fit:contain;-webkit-user-select:none;user-select:none}
.ffmd-v-stage.zoomed .ffmd-v-media{max-width:none;max-height:none;margin:auto}
.ffmd-v-frame{width:min(100%,calc((100vh - 70px)*16/9));width:min(100%,calc((100dvh - 70px)*16/9));aspect-ratio:16/9;background:#000;border-radius:6px;overflow:hidden}
.ffmd-v-frame.tall{width:min(100%,calc((100vh - 70px)*9/16));width:min(100%,calc((100dvh - 70px)*9/16));aspect-ratio:9/16}
.ffmd-v-stage.ffmd-v-col{flex-direction:column;gap:10px}
.ffmd-v-hint{color:#aaa;font-size:13px;text-align:center}
.ffmd-v-hint a{color:#4CC261}
.ffmd-v-frame iframe{display:block;width:100%;height:100%;border:0}
.ffmd-v-msg{color:#bbb;text-align:center;padding:20px;max-width:420px;line-height:1.5}
.ffmd-v-msg a{color:#4CC261}
.ffmd-m{position:fixed;inset:0;z-index:2147483300;background:rgba(0,0,0,.6);display:flex;align-items:flex-start;justify-content:center;padding-top:8vh;font:13px/1.45 Arial,sans-serif;text-align:left}
.ffmd-m.ffmd-top{z-index:2147483600}
.ffmd-m *{box-sizing:border-box}
.ffmd-m-box{width:min(440px,94vw);max-height:84vh;overflow:auto;background:#222;color:#ddd;border:1px solid #444;border-top:3px solid #4CC261;border-radius:8px;box-shadow:0 8px 30px rgba(0,0,0,.6)}
.ffmd-m-head{display:flex;align-items:center;gap:10px;padding:12px 14px;background:#2c2c2c;border-bottom:1px solid #3a3a3a}
.ffmd-m-head b{flex:1;font-size:16px;color:#fff}
.ffmd-m-head .ffmd-m-frog{display:inline-flex;align-items:center;justify-content:center;width:32px;height:32px;margin:-4px 0;padding:0;border:0;border-radius:6px;background:none;cursor:pointer}
.ffmd-m-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(84px,1fr));gap:6px}
.ffmd-m-grid.empty{display:flex;align-items:center;justify-content:center;min-height:110px;border:1px dashed #555;border-radius:6px;color:#888}
.ffmd-m-cell{cursor:zoom-in;position:relative;aspect-ratio:1;background:#151515;border-radius:6px;overflow:hidden}
.ffmd-m-cell img{display:block;width:100%;height:100%;object-fit:cover}
.ffmd-m-cell.done img,.ffmd-m-cell.busy img{opacity:.55}
.ffmd-m-badge{position:absolute;right:4px;bottom:4px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:rgba(0,0,0,.75);color:#fff;font:bold 12px/20px Arial,sans-serif;text-align:center}
.ffmd-m-cell.done .ffmd-m-badge{background:#4CC261;color:#10241A}
.ffmd-m-cell.bad .ffmd-m-badge{background:#c0392b}
.ffmd-m-del{position:absolute;right:3px;top:3px;width:24px;height:24px;padding:0;border:0;border-radius:12px;background:rgba(0,0,0,.7);color:#fff;font-size:16px;line-height:24px;cursor:pointer}
.ffmd-m-head button{background:none;border:0;color:#aaa;font-size:24px;line-height:1;cursor:pointer;padding:0 4px}
.ffmd-m-body{padding:14px;display:flex;flex-direction:column;gap:10px}
.ffmd-m-body p{margin:0;color:#ccc}
.ffmd-m-body ol{margin:0;padding-left:20px;display:flex;flex-direction:column;gap:6px;color:#ccc}
.ffmd-m-body a{color:#4CC261}
.ffmd-m-note{color:#888;font-size:12px}
.ffmd-m-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.ffmd-m-input,.ffmd-m-select{height:36px;background:#111;color:#eee;border:1px solid #555;border-radius:5px;padding:0 8px;font-size:13px}
.ffmd-m-input{flex:1;min-width:0}
.ffmd-m-btn{display:inline-flex;align-items:center;justify-content:center;height:36px;padding:0 14px;background:#333;color:#eee;border:1px solid #555;border-radius:5px;cursor:pointer;font-size:13px;white-space:nowrap}
.ffmd-m-btn.primary{background:#4CC261;border-color:#4CC261;color:#10241A;font-weight:bold}
.ffmd-m-btn:disabled{opacity:.5;cursor:default}
.ffmd-m-link{background:none;border:0;padding:0;color:#4CC261;text-decoration:underline;cursor:pointer;font:inherit;text-align:left}
.ffmd-m-status{min-height:18px;font-size:12px;color:#aaa}
.ffmd-m-status.bad{color:#e57373}
.ffs .ffmd-links a{color:#4CC261}
`;
  const addCss = () => {
    if (document.getElementById('ffmd-css')) return;
    const st = document.createElement('style');
    st.id = 'ffmd-css';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  };
  const setSize = () => document.documentElement.style.setProperty('--ffmd-h', (SIZES[S.size] || SIZES.m) + 'px');
  addCss();
  setSize();

  // ================================================================== imgur pictures anywhere on Torn
  // The proxy address for an imgur image, or null if the address isn't an imgur image file.
  // i.imgur.com only serves media, so anything there counts. On imgur.com itself, only a direct
  // file such as imgur.com/abc123.png counts; pages, albums and galleries are left alone.
  const proxied = (raw) => {
    if (!raw || raw.indexOf('imgur') === -1) return null;
    let u;
    try { u = new URL(raw.trim(), location.href); } catch (e) { return null; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const host = u.hostname.toLowerCase();
    if (host !== 'i.imgur.com') {
      if (!/^(www\.|m\.)?imgur\.com$/.test(host) || !/^\/[A-Za-z0-9]+\.[A-Za-z0-9]{3,4}$/.test(u.pathname)) return null;
      u.hostname = 'i.imgur.com';
    }
    u.protocol = 'https:';
    return viaProxy(u.href);
  };

  // srcset is a comma-separated list of "address size" pairs; swap only the imgur addresses.
  const fixSrcset = (set) => {
    if (!set || set.indexOf('imgur') === -1) return null;
    let changed = false;
    const out = set.split(',').map((part) => {
      const m = /^(\s*)(\S+)([\s\S]*)$/.exec(part);
      const p = m && proxied(m[2]);
      if (!p) return part;
      changed = true;
      return m[1] + p + m[3];
    }).join(',');
    return changed ? out : null;
  };

  const noReferrer = (img) => { if (img && img.tagName === 'IMG' && img.referrerPolicy !== 'no-referrer') img.referrerPolicy = 'no-referrer'; };

  const fix = (el) => {
    if (!S.proxy) return; // proxy turned off: imgur pictures load as normal
    const tag = el.tagName;
    if (tag === 'IMG') {
      const set = fixSrcset(el.getAttribute('srcset'));
      const src = proxied(el.getAttribute('src'));
      if (set || src) noReferrer(el);
      if (set) el.setAttribute('srcset', set);
      if (src) { el.setAttribute('src', src); count++; }
    } else if (tag === 'SOURCE' && el.parentElement && el.parentElement.tagName === 'PICTURE') {
      const set = fixSrcset(el.getAttribute('srcset'));
      if (set) { noReferrer(el.parentElement.querySelector('img')); el.setAttribute('srcset', set); }
    }
    // A background picture set on the element itself (style="background: url(...)").
    const st = el.getAttribute && el.getAttribute('style');
    if (st && st.indexOf('imgur') !== -1 && el.style) {
      const bg = el.style.backgroundImage;
      let hit = false;
      const next = bg.replace(/url\((['"]?)(.*?)\1\)/g, (all, q, addr) => {
        const p = proxied(addr);
        if (!p) return all;
        hit = true;
        return 'url("' + p + '")';
      });
      if (hit) { el.style.backgroundImage = next; count++; }
    }
  };

  const scanImgur = (root) => {
    fix(root);
    root.querySelectorAll('img, picture > source, [style*="imgur"]').forEach(fix);
  };

  // ================================================================== which links are media
  const IMG_EXT = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;
  const VID_EXT = /\.(mp4|webm|m4v|mov)$/i;
  const isTorn = (host) => host === 'torn.com' || host.endsWith('.torn.com');

  // Video sites that can play inside the viewer: { kind: 'embed', site, src, embed, poster?, shape }.
  const ytSeconds = (t) => {
    if (!t) return 0;
    if (/^\d+$/.test(t)) return Number(t);
    const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/.exec(t);
    return m ? (Number(m[1]) || 0) * 3600 + (Number(m[2]) || 0) * 60 + (Number(m[3]) || 0) : 0;
  };
  const embedOf = (u, rawHost) => {
    const host = rawHost.replace(/^(www\.|m\.)/, '');
    const parts = u.pathname.split('/').filter(Boolean);
    // Torn's page only allows players from its own list of sites (Content Security Policy
    // "frame-src": *.torn.com, youtube.com, soundcloud.com and a few sign-in/payment sites; seen in
    // pawl's console, 15 Dec). So only YouTube can play inside the viewer. Other video sites get a
    // preview that opens the video on its own site (external: true).
    const IN_TORN = ['YouTube'];
    const mk = (site, embed, extra) => Object.assign({ kind: 'embed', site, src: u.href, host, embed, shape: 'wide', external: !IN_TORN.includes(site) }, extra || {});
    const parent = '&parent=' + encodeURIComponent(location.hostname); // Twitch only plays on the page it's told about
    // No autoplay: phone apps' built-in browsers block it, which left YouTube's player blank (pawl,
    // Ultimata, 15 Dec). Without it each site shows its own play button.
    if (host === 'youtube.com' || host === 'music.youtube.com' || host === 'youtube-nocookie.com' || host === 'youtu.be') {
      let id = '';
      if (host === 'youtu.be') id = parts[0] || '';
      else if (parts[0] === 'watch') id = u.searchParams.get('v') || '';
      else if (['shorts', 'live', 'embed', 'v'].includes(parts[0])) id = parts[1] || '';
      if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return null;
      const start = ytSeconds(u.searchParams.get('t') || u.searchParams.get('start'));
      return mk('YouTube', 'https://www.youtube.com/embed/' + id + '?playsinline=1&rel=0' + (start ? '&start=' + start : ''),
        { poster: 'https://i.ytimg.com/vi/' + id + '/hqdefault.jpg', shape: parts[0] === 'shorts' ? 'tall' : 'wide' });
    }
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const i = parts.findIndex((p) => /^\d+$/.test(p));
      if (i < 0) return null;
      const hash = u.searchParams.get('h') || (/^[0-9a-f]{6,}$/.test(parts[i + 1] || '') ? parts[i + 1] : '');
      return mk('Vimeo', 'https://player.vimeo.com/video/' + parts[i] + (hash ? '?h=' + hash : ''));
    }
    if (host === 'streamable.com') {
      const id = parts[0] === 'e' ? parts[1] : parts[0];
      return /^[A-Za-z0-9]+$/.test(id || '') ? mk('Streamable', 'https://streamable.com/e/' + id) : null;
    }
    if (host === 'clips.twitch.tv') {
      return parts[0] && parts[0] !== 'embed' ? mk('Twitch', 'https://clips.twitch.tv/embed?clip=' + encodeURIComponent(parts[0]) + parent + '&autoplay=false') : null;
    }
    if (host === 'twitch.tv') {
      if (parts[1] === 'clip' && parts[2]) return mk('Twitch', 'https://clips.twitch.tv/embed?clip=' + encodeURIComponent(parts[2]) + parent + '&autoplay=false');
      if (parts[0] === 'videos' && /^\d+$/.test(parts[1] || '')) return mk('Twitch', 'https://player.twitch.tv/?video=' + parts[1] + parent + '&autoplay=false');
      return null;
    }
    if (host === 'dailymotion.com' || host === 'dai.ly') {
      const id = ((host === 'dai.ly' ? parts[0] : parts[0] === 'video' ? parts[1] : '') || '').split('_')[0];
      return /^[A-Za-z0-9]+$/.test(id) ? mk('Dailymotion', 'https://www.dailymotion.com/embed/video/' + id) : null;
    }
    if (host === 'tiktok.com') {
      const i = parts.indexOf('video');
      const id = i >= 0 ? parts[i + 1] : '';
      return /^\d+$/.test(id || '') ? mk('TikTok', 'https://www.tiktok.com/embed/v2/' + id, { shape: 'tall' }) : null;
    }
    return null;
  };

  // { kind: 'image' | 'video', src, host, gif?, poster? } for a direct picture or video file,
  // otherwise null. Pages, albums, YouTube and the like aren't files, so they stay plain links.
  const mediaOf = (raw, inner) => {
    let u;
    try { u = new URL(String(raw).trim(), location.href); } catch (e) { return null; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    const host = u.hostname.toLowerCase();
    // A link that already points at the proxy: look at the address inside it.
    if (host === 'proxy.duckduckgo.com') {
      const wrapped = !inner && u.searchParams.get('u');
      return wrapped ? mediaOf(wrapped, true) : null;
    }
    if (isTorn(host)) return null;
    const embedded = embedOf(u, host);
    if (embedded) return embedded;
    let imgur = host === 'i.imgur.com';
    if (!imgur && /^(www\.|m\.)?imgur\.com$/.test(host) && /^\/[A-Za-z0-9]+\.[A-Za-z0-9]{3,5}$/.test(u.pathname)) {
      u.hostname = 'i.imgur.com';
      imgur = true;
    }
    if (imgur) {
      u.protocol = 'https:';
      if (/\.gifv$/i.test(u.pathname)) u.pathname = u.pathname.replace(/\.gifv$/i, '.mp4');
    }
    if (VID_EXT.test(u.pathname)) {
      const m = { kind: 'video', src: u.href, host: u.hostname };
      if (imgur) {
        // imgur also serves every clip as a GIF and a still picture, which the proxy can show.
        const base = 'https://i.imgur.com' + u.pathname.replace(VID_EXT, '');
        m.gif = base + '.gif';
        m.poster = base + '.jpg';
      }
      return m;
    }
    if (IMG_EXT.test(u.pathname)) return { kind: 'image', src: u.href, host: u.hostname };
    return null;
  };

  // ================================================================== chat previews
  const CHAT = '#chatRoot';
  const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/gi;
  const SKIP = 'textarea, input, script, style, [contenteditable=""], [contenteditable="true"], .ffmd-ui';
  const MAX_PER_MESSAGE = 4;

  // The chat's scrolling list that holds this element, if any.
  const scrollerOf = (el) => {
    const stop = el.closest(CHAT);
    for (let p = el.parentElement; p && p !== stop; p = p.parentElement) {
      if (p.scrollHeight > p.clientHeight + 1) {
        const oy = getComputedStyle(p).overflowY;
        if (oy === 'auto' || oy === 'scroll') return p;
      }
    }
    return null;
  };

  // Tiles without a picture (videos, tap-to-load, failed) get their width from an invisible image
  // in the tile's shape. Pictures can shrink when a chat message is short of room, a fixed-width
  // box can't: with Torn's message layout that pushed video tiles past the chat edge.
  const sizer = (w, h2) => {
    const img = document.createElement('img');
    img.className = 'ffmd-sizer';
    img.alt = '';
    img.setAttribute('aria-hidden', 'true');
    img.src = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + w + ' ' + h2 + '" width="' + w * 100 + '" height="' + h2 * 100 + '"/>');
    return img;
  };
  const tile = (title, sub) => {
    const t = h('span', 'ffmd-tile');
    t.append(h('b', '', title));
    if (sub) t.append(h('span', '', sub));
    return t;
  };

  const thumb = (m) => {
    const b = h('button', 'ffmd-thumb ffmd-ui');
    b.type = 'button';
    b.dataset.src = m.src;
    b.setAttribute('aria-label', m.kind === 'embed' ? (m.external ? 'Open ' : 'Play ') + m.site + ' video' : m.kind === 'video' ? 'Play video from ' + m.host : 'View picture from ' + m.host);
    b.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      // Sites Torn won't let play inside its page open in a new tab instead.
      if (m.external) window.open(m.src, '_blank', 'noopener,noreferrer');
      else openViewer(m);
    });
    if (m.kind === 'image') {
      if (S.autoload) {
        const img = picture(pic(m.src));
        img.loading = 'lazy';
        img.addEventListener('error', () => b.replaceChildren(sizer(6, 5), tile('Picture unavailable', 'Tap to try full size')));
        b.append(img);
        if (S.proxy) count++;
      } else {
        b.append(sizer(6, 5), tile('Picture', 'Tap to view · ' + m.host));
      }
    } else {
      b.classList.add('ffmd-vid');
      b.append(sizer(3, 2));
      b.append(m.kind === 'embed' ? tile(m.site, m.external ? 'Opens on ' + m.site : 'Tap to play') : tile('Video', m.host));
      if (S.autoload && m.poster) {
        const img = picture(pic(m.poster));
        img.loading = 'lazy';
        img.addEventListener('error', () => img.remove());
        b.append(img);
      }
      const play = h('span', 'ffmd-play');
      const tri = document.createElementNS(SVG_NS, 'svg');
      tri.setAttribute('viewBox', '0 0 24 24');
      tri.setAttribute('width', '16');
      tri.setAttribute('height', '16');
      tri.setAttribute('aria-hidden', 'true');
      const p = document.createElementNS(SVG_NS, 'path');
      p.setAttribute('d', 'M6 4l14 8-14 8Z');
      p.setAttribute('fill', 'currentColor');
      tri.append(p);
      play.append(tri);
      b.append(play);
    }
    return b;
  };

  // Add a preview for m under the element that holds its link. Torn's own nodes are never
  // changed or removed; the previews sit in one extra element added at the end.
  const attach = (holder, m) => {
    let strip = null;
    for (const c of holder.children) if (c.classList.contains('ffmd-strip')) { strip = c; break; }
    if (strip) {
      for (const t of strip.children) if (t.dataset.src === m.src) return;
      if (strip.children.length >= MAX_PER_MESSAGE) return;
    }
    const scroller = scrollerOf(holder);
    const atBottom = scroller && scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 48;
    if (!strip) strip = h('div', 'ffmd-strip ffmd-ui');
    strip.append(thumb(m));
    if (!strip.parentNode) holder.appendChild(strip);
    // Previews have a fixed height, so one adjustment keeps the newest message in view.
    if (atBottom) scroller.scrollTop = scroller.scrollHeight;
  };

  // Previews go at the end of the whole message (Torn: span.message___…), so they sit below its text.
  const holderOf = (el) => el.closest('[class*="message___"]') || el.parentElement;

  const trimUrl = (s) => s.replace(/[),.!?;:\]]+$/, '');

  const scanChat = (root) => {
    if (!S.inline) return;
    const found = [];
    // Links Torn has already turned into <a> tags.
    const anchors = root.matches('a[href]') ? [root] : [];
    root.querySelectorAll('a[href]').forEach((a) => anchors.push(a));
    for (const a of anchors) {
      if (a.closest(SKIP) || !a.parentElement) continue;
      const m = mediaOf(a.getAttribute('href'));
      if (m) found.push([holderOf(a), m]);
    }
    // Addresses written as plain text.
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walk.currentNode.nodeType === 3 ? walk.currentNode : walk.nextNode(); n; n = walk.nextNode()) {
      const text = n.nodeValue;
      if (!text || text.indexOf('http') === -1) continue;
      const parent = n.parentElement;
      if (!parent || parent.closest('a, ' + SKIP)) continue;
      const hits = text.match(URL_RE);
      if (hits) hits.forEach((raw) => { const m = mediaOf(trimUrl(raw)); if (m) found.push([holderOf(parent), m]); });
    }
    for (const [holder, m] of found) {
      if (m.kind !== 'image' && !S.video) continue;
      attach(holder, m);
    }
  };

  // ================================================================== full-screen viewer
  let viewer = null;
  let viewerKey = null;
  let oldOverflow = '';
  const closeViewer = () => {
    if (!viewer) return;
    const v = viewer.querySelector('video');
    if (v) { try { v.pause(); } catch (e) { /* ignore */ } v.removeAttribute('src'); }
    viewer.remove();
    viewer = null;
    document.removeEventListener('keydown', viewerKey, true);
    document.documentElement.style.overflow = oldOverflow;
  };

  // Double-tap or double-click zooms in on that spot; pinch zooms with two fingers; drag to move
  // around while zoomed. Double-tap again to fit the screen.
  const zoomable = (stage, img) => {
    let scale = 1;
    let baseW = 0;
    const fit = () => {
      scale = 1;
      stage.classList.remove('zoomed');
      img.style.width = '';
    };
    const zoomTo = (s, cx, cy) => {
      if (scale === 1) baseW = img.getBoundingClientRect().width || img.naturalWidth || 300;
      const r = img.getBoundingClientRect();
      const fx = r.width ? (cx - r.left) / r.width : 0.5;
      const fy = r.height ? (cy - r.top) / r.height : 0.5;
      scale = Math.max(1, Math.min(6, s));
      if (scale <= 1.02) { fit(); return; }
      stage.classList.add('zoomed');
      img.style.width = Math.round(baseW * scale) + 'px';
      // Keep the spot under the finger (or pointer) in the same place on screen.
      const nr = img.getBoundingClientRect();
      stage.scrollLeft += (nr.left + fx * nr.width) - cx;
      stage.scrollTop += (nr.top + fy * nr.height) - cy;
    };
    const toggle = (cx, cy) => {
      if (scale > 1) fit();
      else {
        const natural = img.naturalWidth && baseW ? img.naturalWidth / baseW : 0;
        zoomTo(Math.max(2.5, Math.min(natural || 2.5, 4)), cx, cy);
      }
    };
    let lastTap = 0;
    img.addEventListener('click', (e) => {
      e.stopPropagation();
      const now = Date.now();
      if (now - lastTap < 320) { lastTap = 0; toggle(e.clientX, e.clientY); } else lastTap = now;
    });
    let pinch = null;
    const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
    stage.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        pinch = { d: dist(e.touches), s: scale, x: (e.touches[0].clientX + e.touches[1].clientX) / 2, y: (e.touches[0].clientY + e.touches[1].clientY) / 2 };
      }
    }, { passive: true });
    stage.addEventListener('touchmove', (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      zoomTo(pinch.s * dist(e.touches) / (pinch.d || 1), pinch.x, pinch.y);
    }, { passive: false });
    stage.addEventListener('touchend', (e) => { if (e.touches.length < 2) pinch = null; });
  };

  const openViewer = (m) => {
    closeViewer();
    addCss();
    const ov = h('div', 'ffmd-v ffmd-ui');
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', m.kind === 'image' ? 'Picture' : 'Video');
    const bar = h('div', 'ffmd-v-bar');
    const host = h('span', 'ffmd-v-host', m.kind === 'embed' ? m.site : m.host);
    const open = link('', m.local ? m.src : m.kind === 'image' ? pic(m.src) : m.src);
    open.className = 'ffmd-v-btn';
    open.setAttribute('aria-label', 'Open in a new tab');
    open.append(icon(ICON_OPEN, 18));
    const gear = frogButton('ffmd-v-btn ffmd-v-frog', () => { closeViewer(); hub.openSettings('chat'); });
    const x = h('button', 'ffmd-v-btn');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    x.append(icon(ICON_CLOSE, 20));
    x.addEventListener('click', (e) => { e.stopPropagation(); closeViewer(); });
    bar.append(host);
    if (!m.local) bar.append(open); // a picture not yet uploaded has no address to open
    bar.append(gear, x);
    const stage = h('div', 'ffmd-v-stage');
    const msg = (text, href) => {
      const d = h('div', 'ffmd-v-msg', text + ' ');
      if (href) d.append(link('Open it in a new tab', href));
      stage.replaceChildren(d);
      stage.classList.remove('zoomed');
    };
    const showPicture = (src, failText) => {
      const img = picture(src);
      img.className = 'ffmd-v-media';
      img.addEventListener('error', () => msg(failText, m.src));
      stage.replaceChildren(img);
      zoomable(stage, img);
    };
    if (m.kind === 'image') {
      showPicture(m.local ? m.src : pic(m.src), 'This picture couldn\'t be loaded.');
    } else if (m.kind === 'embed') {
      // The site's own player. Loaded only now, when the player tapped the preview.
      const box = h('div', 'ffmd-v-frame' + (m.shape === 'tall' ? ' tall' : ''));
      const f = document.createElement('iframe');
      f.title = m.site + ' video';
      f.allow = 'autoplay; encrypted-media; picture-in-picture; fullscreen';
      f.referrerPolicy = 'strict-origin-when-cross-origin'; // YouTube refuses to play without knowing the site
      f.src = m.embed;
      box.append(f);
      const hint = h('div', 'ffmd-v-hint', 'Not playing? ');
      hint.append(link('Watch on ' + m.site, m.src));
      stage.classList.add('ffmd-v-col');
      stage.replaceChildren(box, hint);
    } else {
      const v = document.createElement('video');
      v.className = 'ffmd-v-media';
      v.controls = true;
      v.autoplay = true;
      v.playsInline = true;
      v.setAttribute('playsinline', '');
      v.preload = 'metadata';
      v.addEventListener('click', (e) => e.stopPropagation());
      v.addEventListener('error', () => {
        // Blocked or unplayable here: imgur clips fall back to their GIF through the proxy.
        if (m.gif && S.proxy) showPicture(viaProxy(m.gif), 'This video couldn\'t be played here.');
        else msg('This video couldn\'t be played here. Its site may be blocked where you are.', m.src);
      });
      v.src = m.src;
      stage.replaceChildren(v);
    }
    ov.addEventListener('click', (e) => { if (e.target === ov || e.target === stage || e.target === bar || e.target.classList.contains('ffmd-v-hint')) closeViewer(); });
    viewerKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); closeViewer(); } };
    document.addEventListener('keydown', viewerKey, true);
    oldOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    ov.append(bar, stage);
    document.body.append(ov);
    viewer = ov;
  };

  // ================================================================== small pop-ups (upload, key help)
  // Escape closes only the top pop-up, never one underneath or a settings window behind it.
  const popups = [];
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !popups.length || viewer) return; // the viewer closes first
    e.stopImmediatePropagation();
    e.stopPropagation();
    popups[popups.length - 1]();
  }, true);
  const modal = (title, top, onFrog) => {
    addCss();
    const ov = h('div', 'ffmd-m ffmd-ui' + (top ? ' ffmd-top' : ''));
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', title);
    const box = h('div', 'ffmd-m-box');
    const head = h('div', 'ffmd-m-head');
    const x = h('button', '', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    if (onFrog) head.append(frogButton('ffmd-m-frog', () => { close(); onFrog(); }));
    head.append(h('b', '', title), x);
    const body = h('div', 'ffmd-m-body');
    box.append(head, body);
    ov.append(box);
    const close = () => { ov.remove(); const i = popups.indexOf(close); if (i >= 0) popups.splice(i, 1); };
    popups.push(close);
    x.addEventListener('click', close);
    ov.addEventListener('click', (e) => { e.stopPropagation(); if (e.target === ov) close(); });
    // Keep clicks inside from reaching anything behind (e.g. a hub window that closes on outside clicks).
    box.addEventListener('click', (e) => e.stopPropagation());
    document.body.append(ov);
    return { body, close };
  };

  const openKeyHelp = () => {
    const { body, close } = modal('Getting your ImgBB key', true);
    const steps = h('ol');
    const li = (...parts) => { const l = h('li'); parts.forEach((p) => l.append(typeof p === 'string' ? document.createTextNode(p) : p)); return l; };
    steps.append(
      li('Make a free ImgBB account at ', link('imgbb.com/signup', 'https://imgbb.com/signup'), ', or sign in if you already have one.'),
      li('While signed in, open ', link('api.imgbb.com', 'https://api.imgbb.com/'), '.'),
      li('Under "Your API key", add a key if there isn\'t one yet, then copy it. It\'s a long mix of letters and numbers.'),
      li('Come back here, paste it into the ImgBB key box, and save.')
    );
    const ok = h('button', 'ffmd-m-btn primary', 'Got it');
    ok.type = 'button';
    ok.addEventListener('click', close);
    body.append(
      h('p', '', 'Uploads go to your own ImgBB account, so the script needs your ImgBB API key. It\'s free and takes about a minute.'),
      steps,
      h('p', 'ffmd-m-note', 'Your key is kept only on this device and is only ever sent to ImgBB, when you press Upload. Don\'t share it: anyone with it can upload to your account. You can delete uploads, or replace the key, from your ImgBB account at any time.'),
      h('p', 'ffmd-m-note', 'Pictures you upload can be seen by anyone who has their link.'),
      ok
    );
  };

  // ================================================================== uploading to ImgBB
  const API = 'https://api.imgbb.com/1/upload';
  const NET = 'Couldn\'t reach ImgBB. Check your connection and try again.';
  const FORM = { 'Content-Type': 'application/x-www-form-urlencoded' };

  // Plan B (script manager / Torn PDA requests): the picture as base64 text in an ordinary form.
  // These go through the app's own bridge, which is slow with big bodies, so it's only used
  // when a direct request can't be made.
  const sendText = (body) => new Promise((resolve, reject) => {
    if (typeof GM_xmlhttpRequest === 'function') {
      GM_xmlhttpRequest({
        method: 'POST', url: API, headers: FORM, data: body, timeout: 180000, anonymous: true,
        onload: (r) => resolve({ status: r.status, text: r.responseText }),
        onerror: () => reject(new Error(NET)),
        ontimeout: () => reject(new Error('The upload took too long. Check your connection and try again.'))
      });
      return;
    }
    if (typeof PDA_httpPost === 'function') { // Torn PDA
      Promise.resolve(PDA_httpPost(API, FORM, body)).then(
        (r) => resolve({ status: r && r.status, text: r && r.responseText }),
        () => reject(new Error(NET)));
      return;
    }
    reject(new Error(NET));
  });

  const readBase64 = (file) => new Promise((resolve, reject) => {
    const fr = new FileReader();
    fr.onerror = () => reject(new Error('That file couldn\'t be read.'));
    fr.onload = () => resolve(String(fr.result).split(',')[1] || '');
    fr.readAsDataURL(file);
  });

  // One upload = one request to ImgBB. Plan A: the browser's own fetch, sending the file as-is
  // (fast, no conversion). If that can't connect at all (blocked or not allowed), plan B.
  const send = async (file, expiry) => {
    if (typeof fetch === 'function' && typeof FormData === 'function') {
      const form = new FormData();
      form.append('key', S.key);
      form.append('image', file, file.name || 'picture');
      if (expiry && expiry !== '0') form.append('expiration', expiry);
      let r = null;
      try { r = await fetch(API, { method: 'POST', body: form, credentials: 'omit', referrerPolicy: 'no-referrer' }); } catch (e) { r = null; }
      if (r) return { status: r.status, text: await r.text() };
    }
    let body = 'key=' + encodeURIComponent(S.key) + '&image=' + encodeURIComponent(await readBase64(file));
    if (expiry && expiry !== '0') body += '&expiration=' + encodeURIComponent(expiry);
    return sendText(body);
  };

  const upload = async (file, expiry) => {
    if (!/^image\//.test(file.type || '')) throw new Error('That isn\'t a picture file.');
    if (file.size > 32 * 1024 * 1024) throw new Error('That picture is over ImgBB\'s 32 MB limit.');
    const r = await send(file, expiry);
    let j = null;
    try { j = JSON.parse(r.text); } catch (e) { /* not JSON */ }
    if (j && j.success && j.data && j.data.url) return j.data.url;
    const said = j && j.error && j.error.message ? String(j.error.message) : '';
    if (/key/i.test(said) || r.status === 401 || r.status === 403) throw new Error('ImgBB didn\'t accept your API key. Check it in ' + NAME + ' settings.');
    if (r.status === 429) throw new Error('ImgBB says you\'re uploading too fast. Wait a minute and try again.');
    throw new Error(said ? 'ImgBB: ' + said : 'The upload didn\'t work (status ' + (r.status || '?') + ').');
  };

  // Put the link into the chat box (without sending it) in a way Torn's page notices.
  const insertLink = (ta, url) => {
    if (!ta || !ta.isConnected) return false;
    const cur = ta.value || '';
    const next = cur && !/\s$/.test(cur) ? cur + ' ' + url : cur + url;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set;
    setter.call(ta, next);
    ta.dispatchEvent(new Event('input', { bubbles: true }));
    try { ta.focus(); ta.setSelectionRange(next.length, next.length); } catch (e) { /* ignore */ }
    return true;
  };

  const keyRow = (onSaved) => {
    const wrap = h('div', 'ffmd-m-row');
    const i = h('input', 'ffmd-m-input');
    i.type = 'password';
    i.placeholder = 'Paste your ImgBB API key';
    i.autocomplete = 'off';
    i.value = S.key || '';
    const b = h('button', 'ffmd-m-btn primary', 'Save');
    b.type = 'button';
    b.addEventListener('click', () => { save({ key: i.value.trim() }); if (onSaved) onSaved(); });
    wrap.append(i, b);
    return wrap;
  };
  const helpLink = () => {
    const b = h('button', 'ffmd-m-link', 'How do I get an ImgBB key?');
    b.type = 'button';
    b.addEventListener('click', openKeyHelp);
    return b;
  };

  // The upload pop-up. Pick one or more pictures; each tap of Upload sends the next one to ImgBB
  // (one tap, one request) and adds its link to the chat box.
  let closeUploadPopup = null;
  const MAX_FILES = 10;
  const openUpload = (ta, presets) => {
    if (closeUploadPopup) closeUploadPopup();
    const toSettings = () => hub.openSettings('upload');
    const { body, close } = modal('Upload pictures', false, toSettings);
    closeUploadPopup = () => { close(); closeUploadPopup = null; };
    const done = closeUploadPopup;

    if (!S.key) {
      body.append(
        h('p', '', 'Uploads go to your own free ImgBB account, so you need an ImgBB API key first.'),
        helpLink(),
        keyRow(() => { done(); if (S.key) openUpload(ta, presets); })
      );
      return;
    }

    const items = []; // { file, url, state: 'wait' | 'busy' | 'done' | 'bad', cell, badge, del }
    let busy = false;
    const picker = h('input');
    picker.type = 'file';
    picker.accept = 'image/*';
    picker.multiple = true;
    picker.style.display = 'none';
    const grid = h('div', 'ffmd-m-grid empty', 'No pictures chosen');
    const choose = h('button', 'ffmd-m-btn', 'Choose pictures');
    choose.type = 'button';
    choose.addEventListener('click', () => picker.click());
    const go = h('button', 'ffmd-m-btn primary', 'Upload');
    go.type = 'button';
    const status = h('div', 'ffmd-m-status');
    const say = (text, bad) => { status.textContent = text; status.classList.toggle('bad', !!bad); };

    const waiting = () => items.filter((i) => i.state === 'wait' || i.state === 'bad');
    const refresh = () => {
      grid.classList.toggle('empty', !items.length);
      if (!items.length) grid.textContent = 'No pictures chosen';
      const left = waiting().length;
      go.disabled = busy || !left;
      if (!busy) go.textContent = left > 1 ? 'Upload all ' + left : 'Upload';
      choose.disabled = busy || items.length >= MAX_FILES;
    };
    const add = (files) => {
      const pics = [...(files || [])].filter((f) => /^image\//.test(f.type || ''));
      if (!pics.length) return;
      if (!items.length) grid.textContent = '';
      pics.slice(0, MAX_FILES - items.length).forEach((file) => {
        const url = URL.createObjectURL(file);
        const cell = h('div', 'ffmd-m-cell');
        const img = document.createElement('img');
        img.alt = '';
        img.src = url;
        const badge = h('span', 'ffmd-m-badge', String(items.length + 1));
        const del = h('button', 'ffmd-m-del', '×');
        del.type = 'button';
        del.setAttribute('aria-label', 'Remove this picture');
        const item = { file, url, state: 'wait', cell, badge, del };
        del.addEventListener('click', (e) => {
          e.stopPropagation();
          if (item.state === 'busy' || item.state === 'done') return;
          items.splice(items.indexOf(item), 1);
          cell.remove();
          URL.revokeObjectURL(url);
          items.forEach((it, n) => { if (it.state !== 'done') it.badge.textContent = String(n + 1); });
          refresh();
        });
        // Tap a picture to see it full screen before uploading (it's on this device only).
        cell.setAttribute('role', 'button');
        cell.setAttribute('aria-label', 'Preview ' + (file.name || 'picture'));
        cell.addEventListener('click', () => openViewer({ kind: 'image', local: true, src: url, host: file.name || 'Picture to upload' }));
        cell.append(img, badge, del);
        grid.append(cell);
        items.push(item);
      });
      if (pics.length > MAX_FILES) say('Up to ' + MAX_FILES + ' pictures at a time.');
      refresh();
    };
    picker.addEventListener('change', () => { add(picker.files); picker.value = ''; });

    // One tap uploads every chosen picture, one after another (one ImgBB request each), adding
    // each link to the chat box as it finishes.
    const links = [];
    go.addEventListener('click', async () => {
      const queue = waiting();
      if (!queue.length || busy) return;
      busy = true;
      queue.forEach((it) => { it.del.remove(); });
      refresh();
      let failed = 0;
      let lastError = '';
      let chatGone = false;
      for (let n = 0; n < queue.length; n++) {
        const it = queue[n];
        it.state = 'busy';
        it.cell.className = 'ffmd-m-cell busy';
        it.badge.textContent = '…';
        go.textContent = queue.length > 1 ? 'Uploading ' + (n + 1) + ' of ' + queue.length + '…' : 'Uploading…';
        say('');
        try {
          const url = await upload(it.file, S.expiry);
          it.state = 'done';
          it.cell.className = 'ffmd-m-cell done';
          it.badge.textContent = '✓';
          links.push(url);
          if (!insertLink(ta, url)) chatGone = true;
        } catch (err) {
          it.state = 'bad';
          it.cell.className = 'ffmd-m-cell bad';
          it.badge.textContent = '!';
          it.cell.append(it.del);
          failed++;
          lastError = err.message || String(err);
        }
      }
      busy = false;
      if (!failed && !chatGone) { items.forEach((x) => URL.revokeObjectURL(x.url)); done(); return; }
      if (chatGone) say('Uploaded, but the chat box has closed, so copy the link' + (links.length > 1 ? 's' : '') + ': ' + links.join(' '), !!failed);
      else say((failed > 1 ? failed + ' pictures didn\'t upload. ' : '') + lastError + ' Tap Upload to try again.', true);
      refresh();
    });

    const keep = (EXPIRY.find(([v]) => v === S.expiry) || EXPIRY[EXPIRY.length - 1])[1];
    const btnRow = h('div', 'ffmd-m-row');
    btnRow.append(choose, go);
    body.append(
      picker, grid, btnRow, status,
      h('p', 'ffmd-m-note', 'Upload sends your pictures to ImgBB and adds their links to the chat box. Nothing goes to chat until you send it yourself.'),
      h('p', 'ffmd-m-note', 'Kept on ImgBB: ' + (S.expiry === '0' ? 'forever' : 'for ' + keep) + '. Change this in Media settings, via the Fat Frog in the pop-up header.')
    );
    add(presets);
    refresh();
  };

  // A camera button at the left of each chat box (Torn: div.root___… holding the textarea).
  const addUploadButtons = () => {
    if (!S.upload) { document.querySelectorAll('.ffmd-up').forEach((b) => b.remove()); return; }
    document.querySelectorAll(CHAT + ' textarea').forEach((ta) => {
      const parent = ta.parentElement;
      if (!parent) return;
      for (const c of parent.children) if (c.classList.contains('ffmd-up')) return;
      const b = h('button', 'ffmd-up ffmd-ui');
      b.type = 'button';
      b.setAttribute('aria-label', 'Upload pictures');
      b.append(icon(ICON_CAMERA, 20));
      b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openUpload(ta); });
      parent.insertBefore(b, parent.firstChild);
    });
  };

  // Pasting pictures (e.g. a screenshot) into a chat box opens the upload pop-up with them ready.
  document.addEventListener('paste', (e) => {
    if (!S.upload) return;
    const ta = e.target;
    if (!ta || ta.tagName !== 'TEXTAREA' || !ta.closest(CHAT)) return;
    const cd = e.clipboardData;
    if (!cd || cd.getData('text/plain')) return; // ordinary text pastes are left alone
    const pics = [...(cd.files || [])].filter((x) => /^image\//.test(x.type));
    if (!pics.length) return;
    e.preventDefault();
    openUpload(ta, pics);
  }, true);

  // ================================================================== entry in Torn's chat settings
  // Torn's chat settings panel (the cog at the end of the chat bar: #settings_panel) gets a
  // "Fat Frog Media" section with one button that opens this script's settings. It's always there,
  // whatever is switched off, so the settings can always be reached without the hub. The look is
  // copied from Torn's own "Utilities" section on the page (its class names), not hard-coded.
  const FROG_SVG_24 = FROG_SVG.replace('width="22" height="22"', 'width="24" height="24"');
  const addChatSettingsEntry = () => {
    const panel = document.getElementById('settings_panel');
    if (!panel || panel.querySelector('.ffmd-chatset')) return;
    const content = panel.querySelector('[class*="content___"]');
    if (!content || !content.lastElementChild) return;
    const sample = content.querySelector('button[class] [class*="iconWrapper"]');
    const sampleBtn = sample && sample.closest('button');
    const sampleSection = sampleBtn && sampleBtn.parentElement && sampleBtn.parentElement.parentElement;
    const sampleHead = sampleSection && sampleSection.querySelector('[class*="header___"]');
    const cls = (el) => (el ? el.className : '');
    const section = h('div', (cls(sampleSection) + ' ffmd-ui ffmd-chatset').trim());
    const head = h('span', cls(sampleHead), NAME);
    const row = h('div', cls(sampleBtn && sampleBtn.parentElement));
    const btn = h('button', cls(sampleBtn));
    btn.type = 'button';
    const iconWrap = h('div', cls(sampleBtn && sampleBtn.querySelector('[class*="iconWrapper"]')));
    iconWrap.innerHTML = FROG_SVG_24;
    // Torn sizes and centres its own icons with classes on the <svg>; give the frog the same ones.
    const sampleSvg = sampleBtn && sampleBtn.querySelector('[class*="iconWrapper"] svg');
    const frog = iconWrap.firstElementChild;
    if (sampleSvg && frog) {
      if (sampleSvg.getAttribute('class')) frog.setAttribute('class', sampleSvg.getAttribute('class'));
      ['width', 'height'].forEach((a) => { if (sampleSvg.getAttribute(a)) frog.setAttribute(a, sampleSvg.getAttribute(a)); });
    }
    const divider = h('div', cls(sampleBtn && sampleBtn.querySelector('[class*="divider"]')));
    const title = h('span', cls(sampleBtn && sampleBtn.querySelector('[class*="title___"]')), 'Settings');
    btn.append(iconWrap, divider, title);
    btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); hub.openSettings('chat'); });
    if (!sampleBtn) { // Torn changed the panel: a plain version that still works
      section.style.cssText = 'padding:8px 12px;display:flex;flex-direction:column;gap:6px';
      btn.style.cssText = 'display:flex;align-items:center;gap:8px;background:none;border:0;color:inherit;cursor:pointer;padding:4px 0';
    }
    row.append(btn);
    section.append(head, row);
    content.insertBefore(section, content.lastElementChild); // just above Torn's version line
  };

  // ================================================================== watching the page
  let queued = new Set();
  let frame = 0;
  const flush = () => {
    frame = 0;
    const roots = queued;
    queued = new Set();
    let chatTouched = false;
    for (const r of roots) {
      if (!r.isConnected) continue;
      scanImgur(r);
      const inChat = r.closest(CHAT) || (r.querySelector && r.querySelector(CHAT));
      if (inChat) {
        chatTouched = true;
        const chatRoot = r.closest(CHAT) ? r : r.querySelector(CHAT);
        if (!chatRoot.closest('.ffmd-ui')) scanChat(chatRoot);
      }
    }
    if (chatTouched) { addUploadButtons(); addChatSettingsEntry(); }
  };
  const queue = (n) => {
    if (!n || n.nodeType !== 1) {
      if (n && n.nodeType === 3 && n.parentElement) n = n.parentElement; else return;
    }
    if (n.closest('.ffmd-ui')) return; // our own additions
    queued.add(n);
    if (!frame) frame = requestAnimationFrame(flush);
  };

  new MutationObserver((list) => {
    for (const m of list) {
      if (m.type === 'childList') m.addedNodes.forEach(queue);
      else fix(m.target);
    }
  }).observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'srcset', 'style'] });
  queue(document.documentElement);

  // Settings changed (here or in another tab): redraw what depends on them.
  function apply() {
    setSize();
    document.querySelectorAll('.ffmd-strip').forEach((s) => s.remove());
    const chat = document.querySelector(CHAT);
    if (chat) scanChat(chat);
    addUploadButtons();
    addChatSettingsEntry();
  }

  // ================================================================== Lily Pad (the Fat Frog hub)
  // Site-wide: listed in Lily Pad's main list, never adds a frog button to any page. Without
  // Lily Pad, its settings open from Torn's chat settings panel (always), and from the frog in the
  // upload pop-up and the full-screen viewer.
  const linksNote = (...parts) => { const d = h('div', 'ffs-note ffmd-links'); parts.forEach((p) => d.append(typeof p === 'string' ? document.createTextNode(p) : p)); return d; };

  const hub = FatFrogHubClient({
    id: 'media',
    name: NAME,
    version: '0.9.6',
    access: '',
    hasOwnKey: false,
    iconPath: MEDIA_ICON,
    visibility: 'public',
    // Saved settings Lily Pad can back up and restore (no keys or caches).
    storage: [{ key: 'fatfrog:media:v1', omit: ['key'] }],
    siteWide: true,
    // Word for word the @fatfrog-page / -key / -site / -tos- header lines (Lily Pad's Details tab
    // reads those). Shown in this script's own settings only when Lily Pad isn't installed.
    details: {
      pages: [{ name: 'Everywhere' }],
      key: { level: 'none', optional: false },
      tos: {
        storage: 'Only locally (settings and your ImgBB key, on this device)',
        sharing: "Nobody (uploads go to your own ImgBB account; anyone with a picture's link can see it)",
        purpose: 'Public community tools (pictures and videos in chat, picture uploads)',
        key: 'Not stored / Not shared (no Torn API key; your ImgBB key stays on this device and is sent only to ImgBB)',
        level: 'None (no Torn API key used)'
      },
      sites: [
        { host: 'proxy.duckduckgo.com', why: 'Loads chat previews and imgur pictures so they show where their site is blocked (can be turned off)', tos: 'https://duckduckgo.com/privacy' },
        { host: 'i.ytimg.com', why: "YouTube thumbnails on chat previews (through the proxy unless that's turned off)", tos: 'https://www.youtube.com/t/terms' },
        { host: 'www.youtube.com', why: 'Plays a YouTube link in the viewer, only when you tap its preview', tos: 'https://www.youtube.com/t/terms' },
        { host: 'api.imgbb.com', why: 'Only when you press Upload: sends your pictures to your own ImgBB account', tos: 'https://imgbb.com/tos' }
      ]
    },
    settings: {
      tabs: [{ id: 'chat', label: 'Chat' }, { id: 'upload', label: 'Upload' }, { id: 'about', label: 'About' }],
      render(tab, el) {
        const s = load();
        const ui = hub.ui;
        if (tab === 'chat') {
          el.append(
            ui.group('Previews in chat'),
            ui.toggle({ label: 'Show pictures and videos', hint: 'For links to picture, GIF and video files', value: s.inline, onChange: (v) => save({ inline: v }) }),
            ui.toggle({ label: 'Load pictures through DuckDuckGo', hint: 'Gets round regional blocks, e.g. imgur in the UK. Off: pictures load straight from their own site', value: s.proxy, onChange: (v) => save({ proxy: v }) }),
            ui.toggle({ label: 'Load previews straight away', hint: 'Off: tap a tile to view it', value: s.autoload, onChange: (v) => save({ autoload: v }) }),
            ui.toggle({ label: 'Video links', hint: "YouTube plays in the viewer. Vimeo, Streamable, Twitch, Dailymotion and TikTok open on their own site (Torn's page doesn't allow their players)", value: s.video, onChange: (v) => save({ video: v }) }),
            ui.choice({ label: 'Preview size', options: [['s', 'Small'], ['m', 'Medium'], ['l', 'Large']], value: s.size, onChange: (v) => save({ size: v }) }),
            ui.note('Tap a preview to see it full screen. Double-tap or pinch to zoom.')
          );
        } else if (tab === 'upload') {
          const help = ui.button({ label: 'ImgBB API key help', text: 'How do I get a key?', onClick: openKeyHelp });
          el.append(
            ui.group('Upload button'),
            ui.toggle({ label: 'Upload button in chat', hint: 'Also when you paste a picture into a chat box', value: s.upload, onChange: (v) => save({ upload: v }) }),
            ui.group('Your ImgBB account'),
            ui.text({ label: 'ImgBB API key', hint: s.key ? 'Saved' : 'Needed for uploads', value: s.key, password: true, placeholder: 'Paste your key', onChange: (v) => save({ key: String(v || '').trim() }) }),
            help,
            ui.select({ label: 'Delete uploads after', hint: 'How long ImgBB keeps them', options: EXPIRY, value: s.expiry, onChange: (v) => save({ expiry: v }) }),
            linksNote('Uploads use ImgBB: ', link('terms', 'https://imgbb.com/tos'), ' and ', link('privacy', 'https://imgbb.com/privacy'), '.')
          );
        } else {
          el.append(
            ui.group('Good to know'),
            ui.note('Video files play from their own site; blocked imgur clips fall back to their GIF through the proxy.'),
            ui.note('imgur pictures elsewhere on Torn load through the proxy too, and so does an imgur picture opened in its own tab.'),
            ui.note('On this page: ' + count + (count === 1 ? ' picture' : ' pictures') + ' loaded through the proxy.'),
            ui.group('Privacy'),
            ui.note('Nothing is sent to Torn. With the proxy on, DuckDuckGo sees your IP address and which pictures you load, but isn\'t told they came from Torn. With it off, each picture\'s own site sees that instead. Video sites see your IP address (and that you\'re on Torn) when you play one of their videos.')
          );
          // Lily Pad shows these facts (and the sites' terms links) on its own Details tab.
          if (!hub.installed()) {
            hub.renderDetails(el);
            el.append(linksNote('DuckDuckGo: ', link('terms', 'https://duckduckgo.com/terms'), ' and ', link('privacy', 'https://duckduckgo.com/privacy'), '.'));
          }
        }
      }
    }
  });
})();
