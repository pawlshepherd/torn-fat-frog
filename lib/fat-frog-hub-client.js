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
