// ==UserScript==
// @name         Fat Frog Demo (settings test)
// @namespace    fatfrog.torn.demo
// @version      1.0.0
// @description  Test script for Fat Frog Hub settings pages. Shows tabbed settings in the hub when it's installed, or in its own pop-up when it isn't. Does nothing else.
// @author       pawl, with claude.ai
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        none
// @license      MIT
// ==/UserScript==

/*
 * COMPLIANCE: makes no network requests at all. Settings are stored in this browser only.
 * Terms of Service: Data Storage: Only locally · Data Sharing: Nobody · Purpose of Use: Other
 * (testing the hub's settings pages) · Key Storage & Sharing: Stored locally / Not shared
 * (the key field is for testing and is never used) · Key Access Level: Public
 */

(function () {
  'use strict';

  // ----- this script's own settings (stored in this browser) -----
  const STORE = 'fatfrog:demo:v1';
  const DEFAULTS = { execute: true, at: 25, fallback: '999', finish: 'leave', side: 'left', apiKey: '', seq: ['Primary, Melee', 'Secondary', ''] };
  let s;
  try { s = Object.assign({}, DEFAULTS, JSON.parse(localStorage.getItem(STORE)) || {}); } catch (e) { s = Object.assign({}, DEFAULTS); }
  const save = (patch) => { Object.assign(s, patch); localStorage.setItem(STORE, JSON.stringify(s)); };

  /* ------------------------------------------------------------------
   * Fat Frog Hub client v2, to paste into each Fat Frog script.
   *
   * The script works on its own, and with the hub installed it:
   * - uses the shared API key and universal settings,
   * - appears in the hub's "Connected scripts" list (with its key needs),
   * - shows its settings as a page inside the hub instead of its own pop-up.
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
   *     icon: 'attack',                            // frog symbol: hub, attack, racing, folders, stock,
   *                                                //   checklist, tag, coin, gear (or iconPath: 'M…')
   *     visibility: 'public',                      // 'public' | 'private' | 'invite'
   *     audience: '39th Family',                   // who a private script is for (shown in the hub)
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
   *   cogButton.onclick = () => hub.openSettings();   // hub page if installed, own pop-up if not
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

    // ---------- own pop-up (used when the hub isn't installed) ----------
    let ownPanel = null;
    const closeOwn = () => { if (ownPanel) { ownPanel.remove(); ownPanel = null; } };
    const openOwn = (tab) => {
      addKit();
      closeOwn();
      const ov = h('div');
      ov.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.6);display:flex;align-items:flex-start;justify-content:center;padding-top:6vh';
      const box = h('div');
      box.style.cssText = 'width:min(520px,94vw);max-height:86vh;overflow:auto;background:#222;color:#ddd;border:1px solid #444;border-top:3px solid #4CC261;border-radius:8px;font:13px Arial,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.6)';
      const head = h('div');
      head.style.cssText = 'display:flex;align-items:center;gap:10px;padding:12px 14px;background:#2c2c2c;border-bottom:1px solid #3a3a3a;position:sticky;top:0;z-index:1';
      const title = h('b', '', meta.name || meta.id);
      title.style.cssText = 'font-size:16px;color:#fff;flex:1';
      const ver = h('small', '', meta.version ? 'v' + meta.version : '');
      ver.style.color = '#888';
      const x = h('button', '', '×');
      x.style.cssText = 'background:none;border:0;color:#aaa;font-size:24px;line-height:1;cursor:pointer;padding:0 4px';
      x.setAttribute('aria-label', 'Close');
      x.addEventListener('click', closeOwn);
      head.append(title, ver, x);
      box.append(head);
      const body = h('div');
      body.style.padding = '14px';
      if (tabs.length > 1) {
        const bar = h('div', 'ffs-tabs');
        tabs.forEach((t) => {
          const b = h('button', '', t.label);
          b.type = 'button';
          b.dataset.tab = t.id;
          b.addEventListener('click', () => { bar.querySelectorAll('button').forEach((y) => y.classList.toggle('on', y === b)); drawTab(t.id, body); });
          bar.append(b);
        });
        box.append(bar);
      }
      box.append(body);
      ov.append(box);
      ov.addEventListener('click', (e) => { if (e.target === ov) closeOwn(); });
      document.body.append(ov);
      ownPanel = ov;
      const first = tabs.find((t) => t.id === tab) || tabs[0];
      const btn = box.querySelector(`.ffs-tabs button[data-tab="${first.id}"]`);
      if (btn) btn.classList.add('on');
      drawTab(first.id, body);
    };

    // ---------- talking to the hub ----------
    const register = () => document.dispatchEvent(new CustomEvent(EV + 'register', { detail: JSON.stringify({
      id: meta.id, name: meta.name, version: meta.version,
      access: meta.access || '', selections: meta.selections || {}, reason: meta.reason || '',
      hasOwnKey: !!meta.hasOwnKey,
      icon: meta.icon || '', iconPath: meta.iconPath || '',
      visibility: meta.visibility || 'public', audience: meta.audience || '',
      tabs: tabs.map((t) => ({ id: String(t.id), label: String(t.label) })),
      hasSettings: !!settings || typeof meta.onOpenSettings === 'function'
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
      if (settings) openOwn();
      else if (typeof meta.onOpenSettings === 'function') meta.onOpenSettings();
    });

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
        } else if (settings) openOwn(tab);
        else if (typeof meta.onOpenSettings === 'function') meta.onOpenSettings();
      },
      settings: () => { const s = Object.assign({ numberFormat: 'full', timeFormat: 'tct' }, read()); delete s.apiKey; return s; },
      key: (own) => own || read().apiKey || (PDA.includes('#') ? '' : PDA),
      setOwnKey: (has) => { meta.hasOwnKey = !!has; register(); },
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

  const hub = FatFrogHubClient({
    id: 'fat-frog-demo',
    name: 'Fat Frog Demo',
    version: '1.0.0',
    access: 'public',
    reason: 'Test script for settings pages',
    icon: 'gear',
    hasOwnKey: !!s.apiKey,
    settings: {
      tabs: [{ id: 'single', label: 'Single' }, { id: 'sequence', label: 'Sequence' }, { id: 'settings', label: 'Settings' }],
      render(tab, el) {
        const ui = hub.ui;
        if (tab === 'single') {
          el.append(
            ui.group('Execute'),
            ui.toggle({ label: 'Execute', value: s.execute, onChange: (v) => save({ execute: v }) }),
            ui.number({ label: 'Execute at', suffix: '% HP', min: 1, max: 99, value: s.at, onChange: (v) => save({ at: v }) }),
            ui.group('Fight'),
            ui.select({ label: 'Fallback weapon', options: [['999', 'Fists / Kick'], ['1', 'Primary'], ['2', 'Secondary'], ['3', 'Melee']], value: s.fallback, onChange: (v) => save({ fallback: v }) }),
            ui.choice({ label: 'Finish with', options: [['leave', 'Leave'], ['mug', 'Mug'], ['hosp', 'Hosp']], value: s.finish, onChange: (v) => save({ finish: v }) })
          );
        } else if (tab === 'sequence') {
          // A custom-built tab: anything a script needs can go here, not only standard rows.
          el.append(ui.group('Saved sequences'));
          s.seq.forEach((txt, i) => {
            const r = document.createElement('div');
            r.className = 'ffs-row';
            r.innerHTML = '<div class="ffs-label"><span></span><span class="ffs-hint"></span></div><div class="ffs-ctl"><button type="button" class="ffs-btn">Edit</button></div>';
            r.querySelector('span').textContent = 'S' + (i + 1);
            r.querySelector('.ffs-hint').textContent = txt || 'Empty';
            r.querySelector('button').addEventListener('click', () => {
              const v = prompt('Weapons for S' + (i + 1) + ' (demo only)', txt);
              if (v === null) return;
              s.seq[i] = v; save({ seq: s.seq });
              r.querySelector('.ffs-hint').textContent = v || 'Empty';
            });
            el.append(r);
          });
          el.append(ui.note('This tab is drawn by the script itself, so it can hold custom controls like the sequence editor.'));
        } else {
          el.append(
            ui.group('API key'),
            ui.text({ label: 'Own API key', hint: 'Optional. Leave empty to use the hub key.', password: true, value: s.apiKey, placeholder: '16 characters', onChange: (v) => { save({ apiKey: v.trim() }); hub.setOwnKey(!!v.trim()); } }),
            ui.group('Layout'),
            ui.choice({ label: 'Button side', options: [['left', 'Left'], ['right', 'Right']], value: s.side, onChange: (v) => save({ side: v }) })
          );
        }
      }
    }
  });

  // ----- settings cog in the page title (opens the hub page if installed, own pop-up if not) -----
  function addCog() {
    if (document.getElementById('ffdemo-cog')) return;
    const title = document.querySelector('div[class^="titleContainer"], .content-title h4, .content-title');
    if (!title) return;
    const b = document.createElement('button');
    b.id = 'ffdemo-cog';
    b.type = 'button';
    b.title = 'Fat Frog Demo settings';
    b.textContent = '⚙';
    b.style.cssText = 'margin-left:8px;background:none;border:0;color:#4CC261;font-size:18px;cursor:pointer;vertical-align:middle';
    b.addEventListener('click', () => hub.openSettings());
    title.appendChild(b);
  }
  addCog();
  new MutationObserver(addCog).observe(document.body, { childList: true, subtree: true });
})();
