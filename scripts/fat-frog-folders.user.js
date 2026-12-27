// ==UserScript==
// @name         Fat Frog Folders
// @namespace    fatfrog.torn.fat-frog-folders
// @version      0.9.6
// @author       pawl [1821105], with claude.ai
// @description  Groups the mobile "Topbar (legacy)" menu buttons into labelled folders, adds custom Torn links, set up from a folder or button's own long-press menu (shown in Lily Pad if installed, or on the General settings page if not). Uses Torn's own buttons, so badges and alerts keep working. Connects to Lily Pad. No network requests.
// @match        https://www.torn.com/*
// @run-at       document-start
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-folders.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-folders.user.js
// @fatfrog-id   folders
// @fatfrog-icon folders
// @fatfrog-summary Groups the mobile menu into folders
// @fatfrog-notes Can now be switched off from Lily Pad (on its own, or as part of a preset).
// @fatfrog-page            Everywhere
// @fatfrog-key             none
// @fatfrog-tos-storage     Only locally (your folders, links and layout choices, in this browser)
// @fatfrog-tos-sharing     Nobody
// @fatfrog-tos-purpose     Public community tools (organizing your own Torn menu)
// @fatfrog-tos-key         Not stored / Not shared (no API key used)
// @fatfrog-tos-level       None (no API key used)
// ==/UserScript==

/*
 * COMPLIANCE NOTES
 * - Makes no network requests of any kind (no fetch/XHR/websocket, no API key). This script
 *   doesn't use api.torn.com either; it works entirely from the page you're viewing.
 * - Never clicks or submits anything on Torn's page. Buttons in a dropdown are Torn's own
 *   links; tapping one is a normal, user-initiated navigation.
 * - Observers only re-apply this script's own layout when Torn re-renders the menu.
 * - Configuration is stored in this browser's localStorage only.
 * - Optionally connects to Fat Frog Hub (if installed) purely to share its settings page and
 *   show the hub's own alert state as a folder dot; the hub is a separate script and this one
 *   still does everything above with or without it.
 */

(function () {
  'use strict';

  // Lily Pad's on/off switch (and presets): when this script is switched off, do nothing else on the page.
  if (FatFrogSwitchedOff({ id: 'folders', name: 'Fat Frog Folders', version: '0.9.6' })) return;

  const VERSION = '0.9.6';
  const CFG_KEY = 'tmbg-config-v1';
  const KNOWN_KEY = 'tmbg-known-v1';
  const SCROLL_KEY = 'tmbg-scroll';
  const NAV_SETTINGS_URL = '/preferences.php#tab=navigation-settings'; // Torn's menu order page
  const W_SEL = '#sidebar .swiper-wrapper';
  const SETTINGS_URL = '/preferences.php#tab=settings';
  const DEFAULT_CFG = { v: 1, enabled: true, layout: 'grid', align: 'left', groups: [], bar: [], links: [] };
  // Torn's menu alerts: blue dots and green (numbered) highlights. Anything else on an icon isn't an alert.
  const COLOUR_FALLBACK = { green: '#85b200', blue: '#3fa6e0' };
  const LINK_SVG = '<svg xmlns="http://www.w3.org/2000/svg" stroke="transparent" stroke-width="0" width="18" height="18" viewBox="0 0 24 24"><path d="M10.6 13.4a1 1 0 0 1 0-1.4l4-4a1 1 0 1 1 1.4 1.4l-4 4a1 1 0 0 1-1.4 0zM8.5 19.8a4.3 4.3 0 0 1-3-7.3l2.1-2.1a1 1 0 1 1 1.4 1.4L6.9 13.9a2.3 2.3 0 0 0 3.2 3.2l2.1-2.1a1 1 0 1 1 1.4 1.4l-2.1 2.1a4.3 4.3 0 0 1-3 1.3zm8.4-7.2a1 1 0 0 1-.7-1.7l2.1-2.1a2.3 2.3 0 0 0-3.2-3.2L13 7.7a1 1 0 1 1-1.4-1.4l2.1-2.1a4.3 4.3 0 0 1 6 6l-2.1 2.1a1 1 0 0 1-.7.3z"/></svg>';
  const FOLDER_SVG = '<svg xmlns="http://www.w3.org/2000/svg" stroke="transparent" stroke-width="0" width="18" height="16" viewBox="0 0 18 16"><path d="M1 2.6A1.6 1.6 0 0 1 2.6 1h4.1l2 2h6.7A1.6 1.6 0 0 1 17 4.6v8.8a1.6 1.6 0 0 1-1.6 1.6H2.6A1.6 1.6 0 0 1 1 13.4z"/></svg>';

  /* ---------------- helpers ---------------- */

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = (s) => CSS.escape(s);
  const escHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const stem = (c) => c.replace(/_{2,3}[A-Za-z0-9_-]{3,}$/, '');
  const asEl = (n) => (n && n.nodeType === 1 ? n : n && n.parentElement) || null;
  const uid = () => 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
  const cap = (s) => s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
  const prettyId = (id) => cap(String(id).replace(/^nav-/, '').replace(/[_-]+/g, ' '));
  const isOurs = (n) => { const el = asEl(n); return !!(el && el.closest && el.closest('.tmbg-label, .tmbg-link, .tmbg-title, .tmbg-backdrop, #tmbg-settings')); };
  const keepOnly = (el, stems) => [...el.classList].forEach((c) => { if (!stems.includes(stem(c))) el.classList.remove(c); });

  function load(key, def) {
    try { const v = JSON.parse(localStorage.getItem(key)); return v == null ? def : v; } catch (e) { return def; }
  }
  function save(key, v) {
    try { localStorage.setItem(key, JSON.stringify(v)); } catch (e) { /* storage unavailable */ }
  }

  function waitFor(sel, timeout) {
    return new Promise((resolve) => {
      const found = $(sel);
      if (found) { resolve(found); return; }
      const obs = new MutationObserver(() => {
        const el = $(sel);
        if (el) { obs.disconnect(); clearTimeout(t); resolve(el); }
      });
      obs.observe(document.documentElement, { childList: true, subtree: true });
      const t = setTimeout(() => { obs.disconnect(); resolve(null); }, timeout);
    });
  }

  /* ---------------- custom links ---------------- */

  // Only links to Torn itself are allowed; they become normal same-site navigations.
  function cleanUrl(raw) {
    let t = String(raw || '').trim();
    if (!t) return null;
    if (/^(www\.)?torn\.com(\/|$)/i.test(t)) t = 'https://' + t; // pasted without https://
    try {
      const u = new URL(t, 'https://www.torn.com');
      if (!/^https?:$/.test(u.protocol) || !/(^|\.)torn\.com$/i.test(u.hostname)) return null;
      return u.pathname + u.search + u.hash;
    } catch (e) { return null; }
  }
  const linkItemId = (l) => 'tmbg-link-' + l.id;
  const linkByItemId = (id) => (cfg.links || []).find((l) => linkItemId(l) === id);
  const DEFAULT_G_COLOR_CLOSED = '#888888'; // default closed-folder swatch, matches --tmbg-muted
  const DEFAULT_G_COLOR_OPEN = '#6b8e23'; // default open-folder swatch, matches --tmbg-acc
  const cleanColor = (raw) => {
    let t = String(raw || '').trim();
    if (t && t[0] !== '#') t = '#' + t;
    return /^#[0-9a-f]{6}$/i.test(t) ? t.toLowerCase() : '';
  };

  /* ---------------- config ---------------- */

  let cfg = Object.assign({}, DEFAULT_CFG, load(CFG_KEY, {}));
  let known = load(KNOWN_KEY, { order: [], items: {} });
  let lastIds = known.order.slice();

  function normalize(ids) {
    const before = JSON.stringify(cfg);
    cfg.links = (Array.isArray(cfg.links) ? cfg.links : []).filter((l) => l && l.id).map((l) => ({
      id: String(l.id), label: String(l.label ?? 'Link'), url: String(l.url ?? '')
    }));
    ids = ids.filter((id) => !id.startsWith('tmbg-link-'));
    ids = ids.concat(cfg.links.map(linkItemId));
    const seen = new Set();
    cfg.groups = (Array.isArray(cfg.groups) ? cfg.groups : []).filter((g) => g && g.id).map((g) => ({
      id: String(g.id),
      name: String(g.name ?? 'Folder'),
      label: String(g.label ?? g.name ?? 'Folder'),
      colorClosed: cleanColor(g.colorClosed),
      colorOpen: cleanColor(g.colorOpen),
      items: (Array.isArray(g.items) ? g.items : []).map(String).filter((i) => (seen.has(i) ? false : (seen.add(i), true)))
    }));
    const gids = new Set(cfg.groups.map((g) => g.id));
    const out = [], used = new Set();
    for (const e of Array.isArray(cfg.bar) ? cfg.bar : []) {
      if (typeof e !== 'string' || used.has(e)) continue;
      if (e.startsWith('g:') && gids.has(e.slice(2))) { out.push(e); used.add(e); }
      else if (e.startsWith('i:') && !seen.has(e.slice(2))) { out.push(e); used.add(e); }
    }
    for (const g of cfg.groups) if (!used.has('g:' + g.id)) { out.push('g:' + g.id); used.add('g:' + g.id); }
    for (const id of ids) if (!seen.has(id) && !used.has('i:' + id)) { out.push('i:' + id); used.add('i:' + id); }
    cfg.bar = out;
    cfg.layout = cfg.layout === 'list' ? 'list' : 'grid';
    cfg.align = cfg.align === 'right' ? 'right' : 'left';
    cfg.enabled = cfg.enabled !== false;
    cfg.v = 1;
    if (JSON.stringify(cfg) !== before) save(CFG_KEY, cfg);
  }

  const active = () => cfg.enabled && (cfg.groups.length > 0 || (cfg.links || []).some((l) => cleanUrl(l.url)));

  /* ---------------- reading Torn's menu ---------------- */

  function itemIdOf(slide) {
    const area = slide.querySelector(':scope > [id^="nav-"]');
    return area ? area.id : (slide.id || null);
  }

  function readItems(w) {
    return [...w.children]
      .filter((s) => s.classList.contains('swiper-slide') && !s.classList.contains('tmbg-label'))
      .map((s) => {
        const id = itemIdOf(s);
        if (!id) return null;
        const a = s.querySelector('a');
        const text = (a ? a.textContent : s.textContent).replace(/\s+/g, ' ').trim();
        return { id, label: cap(text) || prettyId(id), foreign: !id.startsWith('nav-'), slide: s };
      }).filter(Boolean);
  }

  function findSlide(id) {
    const w = bar.w;
    if (!w) return null;
    const direct = w.querySelector(`:scope > #${esc(id)}`);
    if (direct) return direct;
    const inner = w.querySelector(`:scope > .swiper-slide > #${esc(id)}`);
    return inner ? inner.parentElement : null;
  }

  function updateKnown(items) {
    const next = { order: items.map((i) => i.id), items: Object.assign({}, known.items) };
    for (const i of items) next.items[i.id] = { label: i.label, foreign: i.foreign };
    lastIds = next.order;
    if (JSON.stringify(next) !== JSON.stringify(known)) { known = next; save(KNOWN_KEY, known); }
  }

  // Buttons Torn adds and removes by itself (not player options), e.g. "Traveling" while flying.
  // They keep their saved spot, simply don't show while Torn hides them, and are never offered for removal.
  // Matched by Torn's id or by the button's label (letters only, lower case).
  //  - Traveling: while flying.
  //  - Abroad: People (every country), Hunting (South Africa), Rehab (Switzerland), the Cayman
  //    Islands' own Bank, and each country's shop, named after the country's short name.
  //    The abroad Hospital replaces Torn's normal Hospital button, so it isn't listed.
  const SITUATIONAL_LABELS = new Set([
    'traveling', 'people', 'hunting', 'rehab',
    'mexico', 'caymans', 'canada', 'hawaii', 'uk', 'argentina',
    'swiss', 'japan', 'china', 'uae', 'africa'
  ]);
  const isSituational = (id) => {
    if (/travel+ing/i.test(id)) return true;
    const label = String((known.items[id] && known.items[id].label) || '').toLowerCase().replace(/[^a-z]/g, '');
    if (label === 'bank') return id !== 'nav-city_bank'; // the Cayman Islands' bank, not Torn's City Bank
    return SITUATIONAL_LABELS.has(label);
  };
  const labelOf = (id) => { const l = linkByItemId(id); if (l) return l.label || 'Link'; return (known.items[id] && known.items[id].label) || prettyId(id); };

  /* ---------------- static styles ---------------- */

  function injectStaticCss() {
    const css = document.createElement('style');
    css.id = 'tmbg-static';
    css.textContent = `
      body{--tmbg-bg:#f2f2f2;--tmbg-fg:#333;--tmbg-card:#fff;--tmbg-line:#ccc;--tmbg-acc:#6b8e23;--tmbg-muted:#888}
      body.dark-mode{--tmbg-bg:#262626;--tmbg-fg:#ddd;--tmbg-card:#333;--tmbg-line:#4a4a4a;--tmbg-acc:#8fb33a;--tmbg-muted:#999}

      .tmbg-label{cursor:pointer;-webkit-tap-highlight-color:transparent;user-select:none;-webkit-user-select:none}
      .tmbg-label [class*="area-row"],.tmbg-label .tmbg-fallback{position:relative}
      .tmbg-label a{cursor:pointer}
      .tmbg-label .tmbg-label-text{display:block;white-space:nowrap;overflow:visible}
      .tmbg-label.tmbg-open a,.tmbg-label.tmbg-open .tmbg-label-text{color:var(--tmbg-g-open,var(--tmbg-acc))!important}
      .tmbg-label.tmbg-open svg{fill:var(--tmbg-g-open,var(--tmbg-acc))!important}
      .tmbg-label.tmbg-custom-closed:not(.tmbg-open):not(.tmbg-has-active) svg{fill:var(--tmbg-g-closed)!important}
      .tmbg-label.tmbg-has-active:not(.tmbg-open) a,.tmbg-label.tmbg-has-active:not(.tmbg-open) .tmbg-label-text{color:#fff!important}
      .tmbg-label.tmbg-has-active:not(.tmbg-open) svg{fill:#fff!important}
      .tmbg-link.tmbg-link-active a,.tmbg-link.tmbg-link-active .tmbg-label-text{color:#fff!important}
      .tmbg-link.tmbg-link-active svg{fill:#fff!important}
      .tmbg-link .tmbg-label-text{display:block;white-space:nowrap;overflow:visible}
      .tmbg-label .tmbg-fallback{display:flex;flex-direction:column;align-items:center;justify-content:center;height:100%;
        color:var(--tmbg-muted);font:10px/1 Arial,sans-serif;text-transform:uppercase;gap:3px}
      .tmbg-label .tmbg-fallback svg{fill:currentColor}
      .tmbg-icon-host{position:relative!important}
      .tmbg-dots{position:absolute!important;top:-4px!important;right:-6px!important;display:flex!important;flex-direction:column!important;flex:none!important;align-items:center!important;gap:1px!important;width:auto!important;height:auto!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;pointer-events:none;z-index:3;white-space:nowrap}
      .tmbg-dot-row{display:flex!important;flex-direction:row!important;flex:none!important;gap:3px!important;align-items:center!important;width:auto!important;height:auto!important;margin:0!important;padding:0!important}
      .tmbg-chip{box-sizing:border-box!important;display:block!important;flex:none!important;margin:0!important;padding:0!important;width:7px!important;height:7px!important;min-width:7px!important;min-height:7px!important;max-width:7px!important;max-height:7px!important;border-radius:50%!important;box-shadow:0 0 0 1px rgba(0,0,0,.45)!important}
      .tmbg-num{box-sizing:content-box!important;display:block!important;width:auto!important;height:auto!important;max-width:none!important;max-height:none!important;margin:0!important;padding:0!important;font:bold 10px/1 Arial,sans-serif!important;color:var(--tmbg-num-colour,#85b200)!important;text-shadow:0 0 2px rgba(0,0,0,.85),0 0 2px rgba(0,0,0,.85)!important}

      .tmbg-title,.tmbg-backdrop{display:none;position:absolute;box-sizing:border-box}
      .tmbg-title{pointer-events:none}
      .tmbg-title{z-index:2;padding:6px 10px 0;font:bold 12px/16px Arial,sans-serif;color:#ddd;
        white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      .tmbg-backdrop{z-index:-1;background:#2b2b2b;border:1px solid rgba(255,255,255,.12);border-radius:0 0 6px 6px;
        box-shadow:0 6px 14px rgba(0,0,0,.45)}
      html[data-tmbg] #sidebar .swiper-wrapper [class*="contextMenu___"]:not(.bustr-context-menu):not([id*="bustr"]){visibility:hidden!important;pointer-events:none!important}
      .tmbg-label,.tmbg-link{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
      .tmbg-ctxmenu{position:fixed;z-index:100000;display:flex;gap:4px;padding:4px;background:#333;border:1px solid #444;border-radius:5px;box-shadow:0 2px 8px rgba(0,0,0,.5)}
      .tmbg-ctxmenu .tmbg-ctx-btn{display:flex;align-items:center;justify-content:center;width:32px;height:32px;border-radius:4px}
      .tmbg-ctxmenu .tmbg-ctx-btn:active,.tmbg-ctxmenu .tmbg-ctx-btn:hover{background:#444}
      .tmbg-ctxmenu svg{width:18px!important;height:18px!important;fill:#CCC}
      .tmbg-ctx-arrow{position:absolute;top:-6px;width:10px;height:10px;background:#333;border-left:1px solid #444;border-top:1px solid #444;transform:rotate(45deg)}
      .tmbg-settings-box a.tmbg-s-nav{color:var(--default-blue-color,#069);text-decoration:none}
      .tmbg-settings-box .tmbg-s-flash{outline:2px solid var(--tmbg-accent);outline-offset:1px;transition:outline-color 1.5s}

      .tmbg-settings-box{clear:both;display:block!important;margin:10px!important;padding:10px!important;border-radius:5px;background:var(--tmbg-bg);color:var(--tmbg-fg)!important;
        font:12px/1.4 Arial,sans-serif!important;border:1px solid var(--tmbg-line)}
      .tmbg-settings-box *{box-sizing:border-box}
      .tmbg-settings-box .tmbg-s-head{display:flex;justify-content:space-between;align-items:baseline;font-weight:bold;font-size:13px;margin-bottom:8px!important}
      .tmbg-settings-box .tmbg-s-head small{font-weight:normal;color:var(--tmbg-muted)}
      .tmbg-settings-box .tmbg-s-opts{display:flex;flex-direction:column;gap:6px;margin-bottom:8px!important}
      .tmbg-settings-box .tmbg-s-opt{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center}
      .tmbg-settings-box .tmbg-s-opt .tmbg-s-sep{min-width:70px}
      .tmbg-settings-box .tmbg-s-opts label{display:inline-flex;align-items:center;gap:4px;cursor:pointer}
      .tmbg-settings-box .tmbg-s-sep{color:var(--tmbg-muted)}
      .tmbg-settings-box .tmbg-s-help,.tmbg-settings-box .tmbg-s-tos{color:var(--tmbg-muted);margin-bottom:8px!important}
      .tmbg-settings-box .tmbg-s-tos{margin:8px 0 0!important}
      .tmbg-settings-box .tmbg-s-note{padding:6px 8px!important;border-radius:4px;background:var(--tmbg-card);margin-bottom:8px!important}
      .tmbg-settings-box .tmbg-s-warn{border-left:3px solid #e0a000}
      .tmbg-settings-box .tmbg-s-list{display:flex;flex-direction:column;gap:6px}
      .tmbg-settings-box .tmbg-s-group,.tmbg-settings-box .tmbg-s-item{background:var(--tmbg-card);border:1px solid var(--tmbg-line);border-radius:5px;padding:6px!important}
      .tmbg-settings-box .tmbg-s-item{display:flex;align-items:center;gap:6px}
      .tmbg-settings-box .tmbg-s-ghead{display:flex;flex-wrap:wrap;gap:6px;align-items:center}
      .tmbg-settings-box input[data-field]{min-width:0;padding:5px 6px!important;border-radius:4px;border:1px solid var(--tmbg-line);background:var(--tmbg-bg);color:var(--tmbg-fg);font:12px Arial,sans-serif}
      .tmbg-settings-box input[data-field="label"]{flex:0 1 90px;font-weight:bold}
      .tmbg-settings-box input[data-field="name"]{flex:1 1 140px}
      .tmbg-settings-box .tmbg-s-btns{display:inline-flex;gap:4px;margin-left:auto!important;align-items:center}
      .tmbg-settings-box .tmbg-s-colors{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:6px!important}
      .tmbg-settings-box .tmbg-s-colors .tmbg-s-sep{font-size:11px;min-width:0}
      .tmbg-settings-box .tmbg-s-swatch{padding:0!important;border:1px solid var(--tmbg-line);border-radius:4px;
        min-height:26px!important;min-width:34px;width:34px;height:26px;cursor:pointer}
      .tmbg-settings-box .tmbg-s-colors button[data-act="clear-color"]{min-height:26px!important;min-width:26px;padding:0!important;font-size:12px}

      /* On a narrow screen (e.g. the hub's own modal, capped at 94vw) a folder's label, full-name
         and its five reorder/delete buttons no longer fit on one line at their normal width, so the
         button group wraps below instead of sitting flush right next to them - shrinking the "full
         name" field's starting width here (it still grows to fill any extra room either way) keeps
         them together on narrow screens without changing how the row looks when there's room. */
      @media (max-width:480px) {
        .tmbg-settings-box .tmbg-s-ghead{gap:4px}
        .tmbg-settings-box input[data-field="name"]{flex-basis:30px}
        .tmbg-settings-box .tmbg-s-btns{gap:2px}
        .tmbg-settings-box .tmbg-s-ghead button{min-width:26px}
      }

      /* custom colour picker modal */
      #tmbg-picker{position:fixed;inset:0;z-index:100001;display:none}
      #tmbg-picker.tmbg-picker-show{display:block}
      #tmbg-picker .tmbg-picker-backdrop{position:absolute;inset:0;background:rgba(0,0,0,.5)}
      #tmbg-picker .tmbg-picker-card{position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);width:220px;
        background:#2b2b2b;border:1px solid #444;border-radius:8px;box-shadow:0 8px 24px rgba(0,0,0,.6);padding:12px;
        font:12px/1.4 Arial,sans-serif;color:#ddd}
      #tmbg-picker .tmbg-picker-head{display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:8px;font-weight:bold}
      #tmbg-picker .tmbg-picker-head button{background:none;border:none;color:#ddd;font-size:14px;cursor:pointer;padding:2px 4px}
      #tmbg-picker .tmbg-picker-sq-wrap{position:relative;width:196px;height:196px;margin:0 auto}
      #tmbg-picker .tmbg-picker-sq{display:block;width:196px;height:196px;border-radius:4px;cursor:crosshair;touch-action:none}
      #tmbg-picker .tmbg-picker-marker{position:absolute;width:14px;height:14px;border:2px solid #fff;border-radius:50%;
        box-shadow:0 0 0 1px rgba(0,0,0,.6);transform:translate(-7px,-7px);pointer-events:none}
      #tmbg-picker .tmbg-picker-hue{position:relative;width:196px;height:16px;margin:10px auto 0;border-radius:8px;cursor:pointer;touch-action:none;
        background:linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)}
      #tmbg-picker .tmbg-picker-hue-thumb{position:absolute;top:-2px;width:20px;height:20px;border-radius:50%;border:2px solid #fff;
        box-shadow:0 0 0 1px rgba(0,0,0,.6);transform:translateX(-10px);pointer-events:none}
      #tmbg-picker .tmbg-picker-row{display:flex;align-items:center;gap:6px;margin-top:10px}
      #tmbg-picker .tmbg-picker-swatch{display:inline-block;width:26px;height:26px;border-radius:5px;border:1px solid #555;flex:0 0 auto}
      #tmbg-picker .tmbg-picker-hex{flex:1 1 auto;min-width:0;padding:5px 6px;border-radius:4px;border:1px solid #555;background:#1e1e1e;color:#ddd;font:12px monospace}
      #tmbg-picker .tmbg-picker-hex.tmbg-s-hex-bad{border-color:#e0a000;color:#e0a000}
      #tmbg-picker .tmbg-picker-foot{display:flex;justify-content:space-between;gap:6px;margin-top:10px}
      #tmbg-picker .tmbg-picker-foot button{padding:6px 10px;border-radius:4px;border:1px solid #555;background:#1e1e1e;color:#ddd;font:12px Arial,sans-serif;cursor:pointer}
      #tmbg-picker .tmbg-picker-foot button[data-pk="ok"]{background:var(--tmbg-acc);border-color:var(--tmbg-acc);color:#fff;font-weight:bold}
      .tmbg-settings-box button,.tmbg-settings-box select{min-height:30px!important;min-width:28px;padding:2px 6px!important;border-radius:4px;border:1px solid var(--tmbg-line);
        background:var(--tmbg-bg);color:var(--tmbg-fg);font:12px Arial,sans-serif;cursor:pointer}
      .tmbg-settings-box button:disabled{opacity:.35;cursor:default}
      .tmbg-settings-box select{max-width:150px}
      .tmbg-settings-box .tmbg-s-contents{margin-top:8px!important;padding:4px 6px 6px!important;border:1px solid var(--tmbg-line);border-radius:5px;background:var(--tmbg-bg)}
      .tmbg-settings-box .tmbg-s-ctitle{font-size:10px;text-transform:uppercase!important;letter-spacing:.05em!important;color:var(--tmbg-muted);margin:0 0 2px!important}
      .tmbg-settings-box .tmbg-s-items{list-style:none;margin:0 0 6px!important;padding:0!important}
      .tmbg-settings-box .tmbg-s-items li{display:flex;align-items:center;gap:6px;padding:3px 0!important}
      .tmbg-settings-box .tmbg-s-items li + li{border-top:1px solid var(--tmbg-line)}
      .tmbg-settings-box .tmbg-s-empty{color:var(--tmbg-muted);font-style:italic}
      .tmbg-settings-box .tmbg-s-iname{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      .tmbg-settings-box .tmbg-s-kind{font-size:10px;color:var(--tmbg-muted);margin-left:4px!important}
      .tmbg-settings-box .tmbg-s-miss{font-style:italic}
      .tmbg-settings-box .tmbg-s-miss[hidden]{display:none}
      .tmbg-settings-box .tmbg-s-sub{font-weight:bold;margin:12px 0 6px!important}
      .tmbg-settings-box .tmbg-s-link{display:flex;flex-wrap:wrap;gap:6px;align-items:center;background:var(--tmbg-card);border:1px solid var(--tmbg-line);border-radius:5px;padding:6px!important;margin-bottom:6px!important}
      .tmbg-settings-box input[data-lfield]{min-width:0;padding:5px 6px!important;border-radius:4px;border:1px solid var(--tmbg-line);background:var(--tmbg-bg);color:var(--tmbg-fg);font:12px Arial,sans-serif}
      .tmbg-settings-box input[data-lfield="label"]{flex:0 1 90px;font-weight:bold}
      .tmbg-settings-box input[data-lfield="url"]{flex:1 1 160px}
      .tmbg-settings-box .tmbg-s-bad{flex:1 0 100%;color:#e0a000;font-size:11px}
      .tmbg-settings-box .tmbg-s-foot{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:8px!important}
      .tmbg-settings-box .tmbg-s-status{color:var(--tmbg-acc);margin-left:auto!important}
    `;
    (document.head || document.documentElement).appendChild(css);
  }

  /* ---------------- live menu bar ---------------- */

  const bar = { w: null, cont: null, open: null, styleEl: null, applied: false, prevTouch: undefined, watching: false, geo: null, sig: '', touching: false, pending: false, pendingUpdate: false, wrapObs: null };

  function slideSel(id) {
    const e = esc(id);
    return `${W_SEL} > :is(#${e}, .swiper-slide:has(> #${e}))`;
  }

  function buildCss() {
    if (!active()) return '';
    const H = 'html[data-tmbg]';
    const R = [
      `${H} ${W_SEL} > .swiper-slide{display:none!important}`,
      `${H} ${W_SEL} > .swiper-slide.tmbg-label{display:block!important}`,
      // slides we cannot identify stay visible at the end of the bar
      `${H} ${W_SEL} > .swiper-slide:not([id]):not(:has(> [id^="nav-"])){display:block!important;order:490!important}`
    ];
    // Right-align: a stretchy spacer before the first button soaks up any spare room. When the
    // buttons overflow the bar there is no spare room, so it shrinks to nothing and swiping is unchanged.
    if (cfg.align === 'right') R.push(`${H} ${W_SEL}::before{content:"";display:block;order:-1;flex:1 1 0;min-width:0;height:1px}`);
    cfg.bar.forEach((e, i) => {
      if (e.startsWith('i:')) R.push(`${H} ${slideSel(e.slice(2))}{display:block!important;order:${i + 1}!important}`);
      // Folder order lives in the stylesheet: Swiper wipes inline styles on slides when it rebuilds.
      else R.push(`${H} ${W_SEL} > #tmbg-label-${esc(e.slice(2))}{order:${i + 1}!important}`);
    });

    const g = bar.open && cfg.groups.find((x) => x.id === bar.open);
    const geo = bar.geo;
    if (g && geo) {
      // Let the dropdown hang below the bar while still clipping the strip sideways.
      R.push('html[data-tmbg-open] #sidebar, html[data-tmbg-open] #sidebar .swiper-container{overflow-x:clip!important;overflow-y:visible!important}');
      R.push('html[data-tmbg-open] #sidebar .areasWrapper{z-index:1000!important}');
      R.push(`${H} ${W_SEL} > .tmbg-title{display:block;left:${geo.panelL}px;top:${geo.top}px;width:${geo.panelW}px;height:${geo.headH}px}`);
      R.push(`${H} ${W_SEL} > .tmbg-backdrop{display:block;left:${geo.panelL}px;top:${geo.top}px;width:${geo.panelW}px;height:${geo.height}px}`);
      if (geo.bg) R.push(`${H} ${W_SEL} > .tmbg-backdrop{background:${geo.bg}}`);
      for (const id of g.items) {
        const p = geo.pos[id];
        if (!p) continue;
        const S = `${H} ${slideSel(id)}`;
        // A slide showing Torn's long-press menu must sit above its neighbours, or the menu is hidden under them.
        R.push(`${S}:has([class*="contextMenu"]){z-index:20!important}`);
        R.push(`${S}{display:block!important;position:absolute!important;left:${p.x}px!important;top:${p.y}px!important;width:${p.w}px!important;height:${p.h}px!important;margin:0!important;padding:0 2px!important;z-index:2!important;box-sizing:border-box!important}`);
        if (cfg.layout === 'list') {
          R.push(`${S} > :is([id], [class*="area-mobile"]){width:100%!important;max-width:none!important;height:100%!important;margin:0!important;display:block!important}`);
          R.push(`${S} [class*="area-row"]{width:100%!important;max-width:none!important;height:100%!important;margin:0!important;position:relative!important;display:block!important}`);
          R.push(`${S} a[class*="mobileLink"]{display:flex!important;flex-direction:row!important;align-items:center!important;justify-content:flex-start!important;gap:8px!important;width:100%!important;height:100%!important;margin:0!important;padding:0 30px 0 10px!important;box-sizing:border-box!important;text-align:left!important;border-bottom:1px solid var(--tmbg-line)!important}`);
          R.push(`${S} [class*="svgIconWrap"]{flex:0 0 26px!important;width:26px!important;margin:0!important;display:flex!important;justify-content:center!important;align-items:center!important;overflow:visible!important}`);
          R.push(`${S} [class*="svgIconWrap"] > *{flex:0 0 auto!important;margin:0!important}`);
          R.push(`${S} a[class*="mobileLink"] > span:last-child{display:block!important;margin:0!important;font-size:11px!important;line-height:1!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important}`);
          R.push(`${S} [class*="mobileAmount"]{position:absolute!important;left:auto!important;right:10px!important;top:50%!important;transform:translateY(-50%)!important;margin:0!important}`);
        } else {
          R.push(`${S} > :is([id], [class*="area-mobile"]){width:46px!important;max-width:46px!important;margin:4px auto 0!important;position:relative!important}`); // keeps Torn's badge beside its icon
        }
      }
    }
    return R.join('\n');
  }

  // The dropdown uses the menu bar's own background (the bar stays dark in light mode too),
  // so Torn's grey icons and labels stay readable.
  function barBackground() {
    for (let el = bar.w; el && el !== document.documentElement; el = el.parentElement) {
      const cs = getComputedStyle(el);
      const img = cs.backgroundImage && cs.backgroundImage.includes('gradient') ? cs.backgroundImage : '';
      const m = /rgba?\(([^)]+)\)/.exec(cs.backgroundColor || '');
      const alpha = m ? (m[1].split(',')[3] === undefined ? 1 : parseFloat(m[1].split(',')[3])) : 0;
      if (img || alpha > 0.5) return [img, alpha > 0 ? cs.backgroundColor : ''].filter(Boolean).join(', ');
    }
    return '';
  }

  function computeGeo(g) {
    const w = bar.w, cont = bar.cont;
    const label = w && w.querySelector(`:scope > .tmbg-label[data-group="${esc(g.id)}"]`);
    if (!label || !cont) return null;
    const wr = w.getBoundingClientRect();
    const cr = cont.getBoundingClientRect();
    const lr = label.getBoundingClientRect();
    const visL = cr.left - wr.left;
    const visW = cr.width;
    const top = Math.round(lr.bottom - wr.top) + 1;
    // Sized and slotted from the folder's full, configured item list - not from whichever of
    // those items Swiper happens to have a live slide mounted for at this instant. Torn's menu
    // strip recycles slides outside the visible scroll range (so a folder whose items are spread
    // across the whole bar can have some of them briefly missing from the DOM for no reason a
    // player did), and findSlide() only ever sees what's mounted right now. Sizing and packing the
    // panel from that momentary subset made the whole dropdown resize and its icons reflow into
    // fewer rows every time Swiper recycled a slide out, then back again the instant it recycled
    // back in - visible as the panel flickering between "fully open" and "mostly cut off" while a
    // single folder stayed open the entire time. Keying every item's slot to its fixed position in
    // g.items (not to its index among only the currently-mounted ones) keeps the panel's size and
    // every icon's place constant; an item with no mounted slide right now simply has no display
    // rule written for it this pass (see buildCss's `if (!p) continue`), so it's invisible for that
    // instant and reappears in its own slot, not someone else's, the moment Swiper remounts it.
    const total = g.items.length;
    const pos = {};
    let panelL, panelW, height;
    if (cfg.layout === 'list') {
      const headH = 24, rowH = 34;
      panelW = Math.round(Math.min(180, visW - 8));
      const want = lr.left - wr.left;
      panelL = Math.round(Math.max(visL + 4, Math.min(want, visL + visW - panelW - 4)));
      g.items.forEach((id, i) => { if (findSlide(id)) pos[id] = { x: panelL, y: top + headH + i * rowH, w: panelW, h: rowH }; });
      height = headH + Math.max(1, total) * rowH + 4;
      return { top, headH, panelL, panelW, height, pos };
    }
    const headH = 26, rowH = 46, cellW = 62, pad = 4;
    const maxCols = Math.max(1, Math.floor((visW - 8 - pad * 2) / cellW));
    const cols = Math.max(1, Math.min(maxCols, total || 1));
    panelW = Math.round(Math.min(visW - 8, Math.max(cols * cellW + pad * 2, 160)));
    const want = lr.left - wr.left;
    panelL = Math.round(Math.max(visL + 4, Math.min(want, visL + visW - panelW - 4)));
    g.items.forEach((id, i) => {
      if (!findSlide(id)) return;
      pos[id] = { x: panelL + pad + (i % cols) * cellW, y: top + headH + Math.floor(i / cols) * rowH, w: cellW, h: rowH };
    });
    height = headH + Math.max(1, Math.ceil(total / cols)) * rowH + 6;
    return { top, headH, panelL, panelW, height, pos };
  }

  function setCss(css) {
    if (!bar.styleEl) {
      bar.styleEl = document.createElement('style');
      bar.styleEl.id = 'tmbg-dynamic';
      (document.head || document.documentElement).appendChild(bar.styleEl);
    }
    if (bar.styleEl.textContent !== css) bar.styleEl.textContent = css;
  }

  const swiper = () => bar.cont && bar.cont.swiper;

  function swiperUpdate() {
    if (bar.touching) { bar.pendingUpdate = true; return; }
    const sw = swiper();
    requestAnimationFrame(() => {
      try {
        if (sw && typeof sw.update === 'function') sw.update();
        else window.dispatchEvent(new Event('resize')); // local event only; lets Swiper re-measure
      } catch (e) { /* ignore */ }
    });
  }

  function setSwiperTouch(on) {
    const sw = swiper();
    if (!sw) return;
    try {
      if (!on) {
        if (sw.allowTouchMove !== false) { bar.prevTouch = sw.allowTouchMove; sw.allowTouchMove = false; }
      } else {
        sw.allowTouchMove = bar.prevTouch === undefined ? true : bar.prevTouch;
      }
    } catch (e) { /* ignore */ }
  }

  function teardown() {
    const html = document.documentElement;
    html.removeAttribute('data-tmbg');
    html.removeAttribute('data-tmbg-open');
    if (bar.open) setSwiperTouch(true);
    bar.open = null;
    bar.geo = null;
    setCss('');
    if (bar.w) $$(':scope > .tmbg-label, :scope > .tmbg-link, :scope > .tmbg-title, :scope > .tmbg-backdrop', bar.w).forEach((n) => n.remove());
    if (bar.applied) { bar.applied = false; bar.sig = ''; swiperUpdate(); }
  }

  function makeLinkSlide(w, l) {
    const slide = document.createElement('div');
    const native = w.querySelector(':scope > .swiper-slide:not(.tmbg-label):not(.tmbg-link) > [id^="nav-"]');
    let a;
    if (native) {
      const hashed = [...native.parentElement.classList].filter((c) => stem(c) === 'slide');
      slide.className = ['swiper-slide', ...hashed, 'tmbg-link'].join(' ');
      const inner = native.cloneNode(true);
      inner.removeAttribute('id');
      keepOnly(inner, ['area-mobile']);
      inner.querySelectorAll('[class*="mobileAmount"], [class*="contextMenu"]').forEach((n) => n.remove());
      a = inner.querySelector('a');
      if (a) {
        keepOnly(a, ['mobileLink', 'sidebarMobileLink']);
        const icon = a.querySelector('[class*="defaultIcon"]');
        if (icon) { keepOnly(icon, ['defaultIcon', 'mobile']); icon.innerHTML = LINK_SVG; }
        const txt = a.querySelector(':scope > span:last-child');
        if (txt) { txt.className = 'tmbg-label-text'; txt.textContent = ''; }
      }
      slide.appendChild(inner);
    }
    if (!a) {
      slide.className = 'swiper-slide tmbg-link';
      a = document.createElement('a');
      a.className = 'tmbg-fallback';
      a.innerHTML = `${LINK_SVG}<span class="tmbg-label-text"></span>`;
      slide.appendChild(a);
    }
    slide.id = linkItemId(l);
    return slide;
  }

  function currentPath() { return location.pathname + location.search + location.hash; }

  function ensureLinks(w) {
    const valid = new Map();
    for (const l of cfg.links || []) { const u = cleanUrl(l.url); if (u) valid.set(linkItemId(l), { l, u }); }
    $$(':scope > .tmbg-link', w).forEach((el) => { if (!valid.has(el.id)) el.remove(); });
    const here = currentPath();
    for (const [id, { l, u }] of valid) {
      let el = w.querySelector(`:scope > #${esc(id)}`);
      if (!el) { el = makeLinkSlide(w, l); w.appendChild(el); }
      const a = el.querySelector('a');
      if (a && a.getAttribute('href') !== u) a.setAttribute('href', u);
      const t = el.querySelector('.tmbg-label-text');
      if (t && t.textContent !== l.label) t.textContent = l.label;
      if (el.getAttribute('aria-label') !== l.label) el.setAttribute('aria-label', l.label);
      const u2 = u.includes('#') || u.includes('?') ? u : u.replace(/\/$/, '');
      el.classList.toggle('tmbg-link-active', here === u || here === u2 || (!u.includes('#') && location.pathname + location.search === u));
    }
  }

  function makeLabel(w, g) {
    const slide = document.createElement('div');
    const native = w.querySelector(':scope > .swiper-slide:not(.tmbg-label) > [id^="nav-"]');
    let inner;
    if (native) {
      const hashed = [...native.parentElement.classList].filter((c) => stem(c) === 'slide');
      slide.className = ['swiper-slide', ...hashed, 'tmbg-label'].join(' ');
      inner = native.cloneNode(true);
      inner.removeAttribute('id');
      keepOnly(inner, ['area-mobile']);
      inner.querySelectorAll('[class*="mobileAmount"], [class*="contextMenu"]').forEach((n) => n.remove());
      const a = inner.querySelector('a');
      if (a) {
        a.removeAttribute('href');
        a.removeAttribute('tabindex');
        keepOnly(a, ['mobileLink', 'sidebarMobileLink']);
        const icon = a.querySelector('[class*="defaultIcon"]');
        if (icon) { keepOnly(icon, ['defaultIcon', 'mobile']); icon.innerHTML = FOLDER_SVG; }
        const txt = a.querySelector(':scope > span:last-child');
        if (txt) { txt.className = 'tmbg-label-text'; txt.textContent = ''; }
      }
    } else {
      slide.className = 'swiper-slide tmbg-label';
      inner = document.createElement('div');
      inner.className = 'tmbg-fallback';
      inner.innerHTML = `${FOLDER_SVG}<span class="tmbg-label-text"></span>`;
    }
    inner.classList.add('tmbg-label-inner');
    // The dots badge is anchored to the icon itself (not the whole label row, which also
    // contains the text underneath it) - otherwise its "top-right corner" offset is measured
    // against a box that's taller/wider than the icon, and the badge ends up floating above or
    // beside the icon instead of tucked onto its corner, especially once a folder has more than
    // one alert chip to show (see updateIndicators()).
    const iconHost = inner.querySelector('[class*="defaultIcon"]') || inner.querySelector('[class*="area-row"]') || inner;
    iconHost.classList.add('tmbg-icon-host');
    const dots = document.createElement('span');
    dots.className = 'tmbg-dots';
    iconHost.appendChild(dots);
    slide.appendChild(inner);
    slide.id = 'tmbg-label-' + g.id;
    slide.dataset.group = g.id;
    slide.setAttribute('role', 'button');
    slide.tabIndex = 0;
    slide.addEventListener('click', onLabelClick);
    slide.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); toggle(slide.dataset.group); } });
    return slide;
  }

  function ensureBar() {
    const w = $(W_SEL);
    if (!w || $('#fly-out-panel')) { if (bar.applied) teardown(); return; }
    if (bar.w !== w) { bar.w = w; bar.cont = w.parentElement; bar.applied = false; bar.sig = ''; if (bar.watching) watchWrapper(w); }
    normalize(readItems(w).map((i) => i.id));
    if (!active()) { teardown(); return; }
    ensureLinks(w);
    const items = readItems(w);
    updateKnown(items);
    normalize(items.map((i) => i.id));

    const html = document.documentElement;
    html.setAttribute('data-tmbg', '');
    bar.applied = true;

    const groups = new Map(cfg.groups.map((g) => [g.id, g]));
    if (bar.open && !groups.has(bar.open)) { bar.open = null; setSwiperTouch(true); }

    $$(':scope > .tmbg-label', w).forEach((el) => { if (!groups.has(el.dataset.group)) el.remove(); });
    cfg.bar.forEach((e, i) => {
      if (!e.startsWith('g:')) return;
      const g = groups.get(e.slice(2));
      let el = w.querySelector(`:scope > .tmbg-label[data-group="${esc(g.id)}"]`);
      if (!el) { el = makeLabel(w, g); w.appendChild(el); }
      if (el.style.order) el.style.removeProperty('order');
      const t = el.querySelector('.tmbg-label-text');
      if (t && t.textContent !== g.label) t.textContent = g.label;
      if (el.getAttribute('aria-label') !== g.name) el.setAttribute('aria-label', g.name);
      if (g.colorClosed) { el.classList.add('tmbg-custom-closed'); el.style.setProperty('--tmbg-g-closed', g.colorClosed); }
      else { el.classList.remove('tmbg-custom-closed'); el.style.removeProperty('--tmbg-g-closed'); }
      if (g.colorOpen) el.style.setProperty('--tmbg-g-open', g.colorOpen); else el.style.removeProperty('--tmbg-g-open');
      const isOpen = bar.open === g.id;
      el.classList.toggle('tmbg-open', isOpen);
      if (el.getAttribute('aria-expanded') !== String(isOpen)) el.setAttribute('aria-expanded', String(isOpen));
    });

    let title = w.querySelector(':scope > .tmbg-title');
    if (!title) { title = document.createElement('div'); title.className = 'tmbg-title'; w.appendChild(title); }
    if (!w.querySelector(':scope > .tmbg-backdrop')) { const bd = document.createElement('div'); bd.className = 'tmbg-backdrop'; w.appendChild(bd); }

    const og = bar.open && groups.get(bar.open);
    const tText = og ? og.name + (og.items.some((id) => findSlide(id)) ? '' : ' (empty)') : '';
    if (title.textContent !== tText) title.textContent = tText;
    if (og) html.setAttribute('data-tmbg-open', og.id); else html.removeAttribute('data-tmbg-open');

    // Closed-state layout first, so the label position is measured on the real bar.
    bar.geo = null;
    setCss(buildCss());
    if (og) { bar.geo = computeGeo(og); if (bar.geo) bar.geo.bg = barBackground(); setCss(buildCss()); }

    const sig = cfg.bar.join('|') + '#' + items.map((i) => i.id).join('|');
    if (sig !== bar.sig && !bar.open) { bar.sig = sig; swiperUpdate(); }

    updateIndicators(items);
    refreshMissing(items);
  }

  function colourOf(slide, stemName) {
    const a = slide.querySelector('a');
    const txt = a && a.querySelector(':scope > span:last-child');
    const c = txt ? getComputedStyle(txt).color : '';
    // Torn's icon fills are SVG gradients, so the text colour is the reliable source.
    const m = c && c.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/);
    if (m) {
      const [r, g, b] = [m[1], m[2], m[3]].map(Number);
      const alpha = m[4] === undefined ? 1 : Number(m[4]);
      const isGrey = Math.max(r, g, b) - Math.min(r, g, b) < 16;
      if (!isGrey && alpha > 0 && COLOUR_FALLBACK[stemName]) return c;
    }
    // Only Torn's green and blue alert classes count. Other state classes Torn adds to icons
    // (e.g. while you're in jail or hospital) must not produce a dot.
    return COLOUR_FALLBACK[stemName] || null;
  }

  function slideState(slide) {
    const area = slide.querySelector(':scope > [id^="nav-"]');
    if (!area) return null; // third-party buttons keep their own indicators
    const badge = slide.querySelector('[class*="mobileAmount"]');
    const n = badge ? parseInt(badge.textContent.replace(/\D+/g, ''), 10) : NaN;
    const icon = slide.querySelector('[class*="defaultIcon"]');
    const colourStem = icon ? [...icon.classList].map(stem).find((c) => !['defaultIcon', 'mobile', 'active'].includes(c)) : null;
    const colour = colourStem ? colourOf(slide, colourStem) : null;
    return {
      count: Number.isFinite(n) ? n : 0,
      badgeColour: badge ? getComputedStyle(badge).color : null,
      colourStem: colour ? colourStem : null,
      colour,
      active: [...area.classList].some((c) => stem(c) === 'active')
    };
  }

  // The Fat Frog Hub (if installed) is just another button on Torn's menu, marked
  // data-fatfrog-hub="menu". While it has something to report it also carries
  // data-fatfrog-alert="bad" (key problem) or "update" (new version); we show that as a folder
  // dot too, same as any other button's alert, but only when Torn's own alert isn't already showing.
  const FATFROG_ALERT_COLOUR = { bad: '#ff6b6b', update: '#4dabf7' };
  function fatFrogAlertOf(slide) {
    if (!slide) return null;
    const el = slide.matches('[data-fatfrog-hub="menu"]') ? slide : slide.querySelector('[data-fatfrog-hub="menu"][data-fatfrog-alert]');
    const a = el && el.getAttribute('data-fatfrog-alert');
    return FATFROG_ALERT_COLOUR[a] || null;
  }

  // Lily Pad 0.13.6+ also marks that same menu button data-fatfrog-new="<count>" while there
  // are new public scripts the player hasn't seen yet. That's a separate fact from the alert
  // above (key problem / update available), so it always gets its own dot, never replacing it.
  const FATFROG_NEW_COLOUR = '#4CC261';
  function fatFrogNewOf(slide) {
    if (!slide) return null;
    const el = slide.matches('[data-fatfrog-hub="menu"]') ? slide : slide.querySelector('[data-fatfrog-hub="menu"][data-fatfrog-new]');
    const n = el && parseInt(el.getAttribute('data-fatfrog-new'), 10);
    return Number.isFinite(n) && n > 0 ? FATFROG_NEW_COLOUR : null;
  }

  function updateIndicators(items) {
    const w = bar.w;
    if (!w) return;
    const byId = new Map(items.map((i) => [i.id, i.slide]));
    for (const g of cfg.groups) {
      const el = w.querySelector(`:scope > .tmbg-label[data-group="${esc(g.id)}"]`);
      if (!el) continue;
      const dotColours = new Map(); // one plain dot per distinct alert colour (Torn's own blue/green, or the hub's)
      let total = 0, numColour = null;
      let act = false, activeSlide = null;
      for (const id of g.items) {
        const s = byId.get(id);
        if (s && s.classList.contains('tmbg-link-active')) act = true;
        const st = s && slideState(s);
        if (st && st.active) { act = true; activeSlide = s; }
        // A colour and a count are independent facts about the same item (e.g. Messages shows
        // both a green highlight and an unread count) - checking one must never skip the other.
        // Torn's green always comes with a count right beside it (a dot would just repeat the
        // number), while blue never carries one - so green never draws a dot, only the number.
        if (st && st.colourStem) { if (st.colourStem !== 'green') dotColours.set(st.colour, true); }
        else { const ff = fatFrogAlertOf(s); if (ff) dotColours.set(ff, true); }
        const fn = fatFrogNewOf(s);
        if (fn) dotColours.set(fn, true);
        if (st && st.count > 0) {
          total += st.count;
          if (!numColour) numColour = st.badgeColour || COLOUR_FALLBACK.green;
        }
      }
      el.classList.toggle('tmbg-has-active', act);
      mirrorActive(el, activeSlide);
      // One small row of plain colour dots (Torn's own look), and - if anything inside the
      // folder carries a count - a single combined number underneath, instead of a row of
      // mixed-shape badges that never lined up cleanly.
      const dotsRow = [...dotColours.keys()].slice(0, 3).map((c) => `<span class="tmbg-chip" style="background:${escHtml(c)}"></span>`).join('');
      const html = (dotsRow ? `<span class="tmbg-dot-row">${dotsRow}</span>` : '') +
        (total > 0 ? `<span class="tmbg-num" style="--tmbg-num-colour:${escHtml(numColour || COLOUR_FALLBACK.green)}">${total > 99 ? '99+' : total}</span>` : '');
      const dots = el.querySelector('.tmbg-dots');
      if (dots && dots.innerHTML !== html) dots.innerHTML = html;
    }
  }

  // Copy Torn's own "current page" classes onto the folder so it highlights exactly like a native button.
  function mirrorActive(label, activeSlide) {
    const pairs = [
      [label.querySelector('.tmbg-label-inner'), activeSlide && activeSlide.querySelector(':scope > [id^="nav-"]')],
      [label.querySelector('[class*="defaultIcon"]'), activeSlide && activeSlide.querySelector('[class*="defaultIcon"]')]
    ];
    for (const [target, source] of pairs) {
      if (!target) continue;
      const want = source ? [...source.classList].filter((c) => stem(c) === 'active') : [];
      const had = (target.dataset.tmbgActive || '').split(' ').filter(Boolean);
      for (const c of had) if (!want.includes(c)) target.classList.remove(c);
      for (const c of want) target.classList.add(c);
      const next = want.join(' ');
      if ((target.dataset.tmbgActive || '') !== next) target.dataset.tmbgActive = next;
    }
  }

  function onLabelClick(ev) {
    ev.preventDefault();
    ev.stopPropagation();
    toggle(ev.currentTarget.dataset.group);
  }

  function toggle(gid) {
    if (bar.open === gid) { closeDropdown(); return; }
    bar.open = gid;
    setSwiperTouch(false); // the strip must stay still while a dropdown hangs from it
    ensureBar();
  }

  function closeDropdown() {
    if (!bar.open) return;
    bar.open = null;
    ensureBar();
    setSwiperTouch(true);
    bar.sig = '';
    swiperUpdate();
  }

  /* ---- long-press tooltip: add a shortcut to this script's settings ---- */

  // Torn's own long-press menu picks its side from the button's place in Torn's order, which is
  // wrong once buttons are reordered, foldered or right-aligned. So on the bar we hide Torn's menu
  // and show our own copy of it instead: the same links (open in new window, menu order settings)
  // plus our settings shortcut, placed under the button and kept on screen. Torn still decides
  // when a long-press happens and when its menu closes; we just mirror it.
  let nativeTemplate = null; // a copy of Torn's last long-press menu, for the case below
  function onNativeMenu(menu) {
    if (!menu || /bustr/i.test(menu.className + ' ' + (menu.id || ''))) return; // BUSTR draws its own
    learnNativeMenu(menu);
    nativeTemplate = menu.cloneNode(true);
    const slide = menu.closest('.swiper-slide');
    if (slide) openCtx(slide, menu);
  }

  // Torn's menu is hidden, so it stays open after ours closes, and a second long press on the
  // same button then adds nothing new for us to notice. So after every long press on one of
  // Torn's buttons, if our copy isn't showing for it, show it anyway.
  function onNativeLongPress(e) {
    const el = asEl(e.target);
    const slide = el && el.closest && el.closest('#sidebar .swiper-wrapper > .swiper-slide');
    if (!slide || slide.classList.contains('tmbg-label') || slide.classList.contains('tmbg-link')) return;
    if (!slide.querySelector(':scope > [id^="nav-"]')) return; // Torn's own buttons only
    setTimeout(() => {
      if (!slide.isConnected || (ctxEl && ctxEl._slide === slide)) return;
      // Torn's (hidden) menu is often still open from the last press, so Torn adds nothing new:
      // reuse it. Otherwise build one from the last menu Torn showed.
      const open = [...slide.querySelectorAll('[class*="contextMenu___"]')].find((x) => !/bustr/i.test(x.className));
      if (open) { openCtx(slide, open); return; }
      if (!nativeTemplate) return;
      const fake = nativeTemplate.cloneNode(true);
      const own = slide.querySelector('a[class*="mobileLink"]');
      const ownHref = own && own.getAttribute('href');
      fake.querySelectorAll('a[href]').forEach((a) => {
        if (!/navigation-settings/.test(a.getAttribute('href')) && ownHref) a.setAttribute('href', ownHref);
      });
      openCtx(slide, fake);
    }, 120);
  }

  /* ---------------- our own long-press menus ---------------- */

  // Torn's long-press menu only exists for its own buttons, so folders and custom links get a
  // look-alike. We remember the address of Torn's "menu order" link and its icons the first time
  // Torn shows its own menu, so our copy can offer the same shortcut.
  const CTX_KEY = 'tmbg-ctx-v1';
  let nativeCtx = load(CTX_KEY, null);
  const ICON_NEWTAB = '<svg xmlns="http://www.w3.org/2000/svg" fill="#CCC" width="18" height="18" viewBox="0 0 24 24"><path d="M14 3h7v7h-2V6.4l-8.3 8.3-1.4-1.4L17.6 5H14V3zM5 5h6v2H5v12h12v-6h2v8H3V5h2z"/></svg>';
  const ICON_GRID = '<svg xmlns="http://www.w3.org/2000/svg" fill="#CCC" width="18" height="18" viewBox="0 0 24 24"><path d="M3 3h8v8H3zm10 0h8v8h-8zM3 13h8v8H3zm10 0h8v8h-8z"/></svg>';
  const ICON_ORDER = '<svg xmlns="http://www.w3.org/2000/svg" fill="#CCC" width="18" height="18" viewBox="0 0 24 24"><path d="M3 5h12v2H3zm0 6h12v2H3zm0 6h12v2H3zm15-9 3-4 3 4h-2v8h2l-3 4-3-4h2V8z" transform="translate(-2 0)"/></svg>';

  // Torn's icons are drawn at different sizes; give each a viewBox so it scales to our 18px.
  function normSvg(v) {
    if (!v) return '';
    const c = v.cloneNode(true);
    if (!c.getAttribute('viewBox')) {
      const w = parseFloat(c.getAttribute('width')) || v.getBoundingClientRect().width || 18;
      const h = parseFloat(c.getAttribute('height')) || v.getBoundingClientRect().height || 18;
      c.setAttribute('viewBox', `0 0 ${w} ${h}`);
    }
    c.removeAttribute('width'); c.removeAttribute('height'); c.removeAttribute('style');
    c.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    return c.outerHTML;
  }

  function learnNativeMenu(menu) {
    try {
      const slide = menu.closest('.swiper-slide');
      const own = slide && slide.querySelector('a[class*="mobileLink"]');
      const ownHref = own && own.getAttribute('href');
      const links = [...menu.querySelectorAll('a[href]')].filter((a) => !a.classList.contains('tmbg-ctx'));
      const order = links.find((a) => a.getAttribute('href') !== ownHref && a.getAttribute('target') !== '_blank');
      const newTab = links.find((a) => a !== order);
      const svgOf = (a) => normSvg(a && a.querySelector('svg'));
      const next = {
        orderHref: order ? order.getAttribute('href') : '',
        orderTitle: order ? (order.getAttribute('title') || order.getAttribute('aria-label') || order.textContent.trim()) : '',
        orderSvg: svgOf(order),
        newTabSvg: svgOf(newTab)
      };
      if ((next.orderSvg || next.newTabSvg) && JSON.stringify(next) !== JSON.stringify(nativeCtx)) {
        nativeCtx = next;
        save(CTX_KEY, next);
      }
    } catch (e) { /* ignore */ }
  }

  const press = { timer: 0, x: 0, y: 0, target: null, fired: 0, ctxTouch: 0 };
  let ctxEl = null;

  function closeCtx() {
    if (ctxEl) { ctxEl.remove(); ctxEl = null; }
  }

  // Links between preferences tabs only change the part after '#', which doesn't reload the page
  // and Torn doesn't switch tabs on its own. So on preferences.php we set the new tab address and
  // reload once: one tap = one page load, nothing else.
  function prefsTab(e, href) {
    if (location.pathname !== '/preferences.php') return;
    const m = /^\/preferences\.php#tab=([\w-]+)/.exec(href);
    if (!m) return;
    e.preventDefault();
    location.hash = 'tab=' + m[1];
    location.reload();
  }

  // '1' = the whole panel, 'g:<id>' = one folder, 'l:<id>' = one custom link. Without the hub,
  // settings live on Torn's own preferences page as before: remember where to scroll once it
  // (re)loads. With the hub installed, the whole panel lives in the hub's overlay instead, so we
  // open that directly rather than navigating away, and still scroll to the same target once the
  // hub draws our settings in (see the hub registration's render() below).
  function goSettings(target) {
    try { sessionStorage.setItem(SCROLL_KEY, target || '1'); } catch (e) { /* ignore */ }
    if (hub.installed()) { hub.openSettings(); return true; }
    return false;
  }

  function ctxButton(href, svg, title, opts = {}) {
    const a = document.createElement('a');
    a.className = 'tmbg-ctx-btn';
    a.href = href;
    a.setAttribute('aria-label', title);
    if (opts.newTab) { a.target = '_blank'; a.rel = 'noopener'; }
    a.innerHTML = svg;
    a.addEventListener('click', (e) => {
      e.stopPropagation();
      const handled = opts.onClick ? opts.onClick() : false;
      if (handled) e.preventDefault();
      else if (!opts.newTab) prefsTab(e, href);
      setTimeout(closeCtx, 0);
    });
    return a;
  }

  function openCtx(slide, native) {
    closeCtx();
    const btns = [];
    if (native) {
      // Mirror Torn's own menu links, then add our settings shortcut.
      const svgOf = (a) => normSvg(a.querySelector('svg'));
      for (const a of native.querySelectorAll('a[href]')) {
        const href = a.getAttribute('href');
        const blank = a.getAttribute('target') === '_blank';
        const isOrder = /navigation-settings/.test(href);
        const title = a.getAttribute('aria-label') || a.getAttribute('title') || (blank ? 'Open in new tab' : isOrder ? 'Menu order settings' : 'Open');
        // Torn's own new-window icon has lots of blank space around it, so use ours for that one.
        btns.push(ctxButton(href, blank ? ICON_NEWTAB : (svgOf(a) || (isOrder ? ICON_ORDER : ICON_NEWTAB)), title, { newTab: blank }));
      }
      if (!btns.length) return;
      btns.push(ctxButton(SETTINGS_URL, ICON_GRID, 'Fat Frog Folders settings', { onClick: () => goSettings('1') }));
    } else if (slide.classList.contains('tmbg-link')) {
      const l = linkByItemId(slide.id);
      const u = l && cleanUrl(l.url);
      if (!u) return;
      btns.push(ctxButton(u, ICON_NEWTAB, 'Open in new tab', { newTab: true }));
      btns.push(ctxButton(SETTINGS_URL, ICON_GRID, 'Link settings', { onClick: () => goSettings('l:' + l.id) }));
    } else if (slide.classList.contains('tmbg-label')) {
      const gid = slide.dataset.group;
      btns.push(ctxButton(NAV_SETTINGS_URL, (nativeCtx && nativeCtx.orderSvg) || ICON_ORDER, 'Menu order settings'));
      btns.push(ctxButton(SETTINGS_URL, ICON_GRID, 'Folder settings', { onClick: () => goSettings('g:' + gid) }));
    } else return;
    const m = document.createElement('div');
    m.className = 'tmbg-ctxmenu';
    if (native) m.dataset.native = '1';
    m.dataset.sy = String(window.scrollY);
    m.setAttribute('role', 'menu');
    btns.forEach((b) => m.appendChild(b));
    const arrow = document.createElement('span');
    arrow.className = 'tmbg-ctx-arrow';
    m.appendChild(arrow);
    document.body.appendChild(m);
    ctxEl = m;
    m._slide = slide;
    // Place it under the pressed button, kept on screen.
    const r = slide.getBoundingClientRect();
    const mw = m.offsetWidth || btns.length * 36 + 8;
    const cx = r.left + r.width / 2;
    const left = Math.max(6, Math.min(window.innerWidth - mw - 6, cx - mw / 2));
    m.style.left = left + 'px';
    m.style.top = (r.bottom + 8) + 'px';
    arrow.style.left = Math.max(8, Math.min(mw - 16, cx - left - 6)) + 'px';
    if (!native && navigator.vibrate) { try { navigator.vibrate(15); } catch (e) { /* ignore */ } }
  }

  function ourPressable(t) {
    const el = asEl(t);
    return el && el.closest && el.closest('#sidebar .tmbg-label, #sidebar .tmbg-link');
  }

  function onPressStart(e) {
    const slide = ourPressable(e.target);
    if (ctxEl && ctxEl.contains(asEl(e.target))) press.ctxTouch = Date.now();
    else if (ctxEl) closeCtx();
    if (!slide) return;
    const p = e.touches ? e.touches[0] : e;
    if (e.type === 'pointerdown' && e.pointerType !== 'mouse') return; // touches handled by touchstart
    if (e.type === 'pointerdown' && e.button !== 0) return;
    clearTimeout(press.timer);
    press.x = p.clientX; press.y = p.clientY; press.target = slide;
    press.timer = setTimeout(() => { press.fired = Date.now(); openCtx(slide); }, 500);
  }
  function onPressMove(e) {
    if (!press.timer) return;
    const p = e.touches ? e.touches[0] : e;
    if (Math.abs(p.clientX - press.x) > 10 || Math.abs(p.clientY - press.y) > 10) { clearTimeout(press.timer); press.timer = 0; }
  }
  function onPressEnd() { clearTimeout(press.timer); press.timer = 0; }
  // Swallow the tap that ends a long press, so the folder doesn't toggle / the link doesn't open.
  function onPressClick(e) {
    if (press.fired && Date.now() - press.fired < 800 && ourPressable(e.target)) {
      e.preventDefault(); e.stopImmediatePropagation();
    }
  }
  function onContextMenu(e) {
    const slide = ourPressable(e.target);
    if (!slide) return;
    e.preventDefault(); // no browser "copy link" sheet on our buttons
    if (!ctxEl) { press.fired = Date.now(); openCtx(slide); }
  }

  function watchPress() {
    document.addEventListener('touchstart', onPressStart, { capture: true, passive: true });
    document.addEventListener('pointerdown', onPressStart, { capture: true, passive: true });
    document.addEventListener('touchmove', onPressMove, { capture: true, passive: true });
    document.addEventListener('pointermove', onPressMove, { capture: true, passive: true });
    ['touchend', 'touchcancel', 'pointerup', 'pointercancel'].forEach((t) => document.addEventListener(t, onPressEnd, { capture: true, passive: true }));
    window.addEventListener('click', onPressClick, true);
    document.addEventListener('contextmenu', onContextMenu, true);
    document.addEventListener('contextmenu', onNativeLongPress, true);
    // Close on a real scroll only; tiny page jiggles during a long-press shouldn't close it.
    window.addEventListener('scroll', () => { if (ctxEl && Math.abs(window.scrollY - (+ctxEl.dataset.sy || 0)) > 12) closeCtx(); }, { passive: true });
    window.addEventListener('resize', closeCtx);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeCtx(); });
  }

  const ensureSoon = debounce(() => {
    if (bar.touching) { bar.pending = true; return; }
    ensureBar();
  }, 150);

  // Watch only the menu strip itself: badge/colour changes, context menus, re-rendered slides.
  function watchWrapper(w) {
    if (bar.wrapObs) bar.wrapObs.disconnect();
    bar.wrapObs = new MutationObserver((muts) => {
      let relevant = false;
      for (const m of muts) {
        if (isOurs(m.target)) continue;
        if (m.type === 'childList') {
          for (const n of m.addedNodes) {
            if (n.nodeType !== 1) continue;
            if (/contextMenu___/.test(n.className)) onNativeMenu(n);
            else if (n.querySelectorAll) n.querySelectorAll('[class*="contextMenu___"]').forEach(onNativeMenu);
          }
          // Torn closed its (hidden) menu: close our copy too.
          for (const n of m.removedNodes) {
            // (unless the player is tapping one of our buttons: Torn closes its menu on any outside touch)
            if (n.nodeType === 1 && /contextMenu___/.test(n.className) && ctxEl && ctxEl.dataset.native === '1' && Date.now() - press.ctxTouch > 1500) {
              // Torn sometimes swaps its menu for a fresh copy; only close if none is left.
              const which = ctxEl;
              setTimeout(() => {
                const still = bar.w && [...bar.w.querySelectorAll('[class*="contextMenu___"]')].some((x) => !/bustr/i.test(x.className));
                if (!still && ctxEl === which) closeCtx();
              }, 60);
            }
          }
          const nodes = [...m.addedNodes, ...m.removedNodes].filter((n) => n.nodeType === 1);
          if (nodes.length && nodes.every((n) => isOurs(n) || /contextMenu/.test(n.className))) continue;
        } else if (m.type === 'attributes' && m.attributeName === 'class' && m.target.classList && (m.target.classList.contains('swiper-slide') || /contextMenu/.test(m.target.className))) {
          continue; // Swiper rewrites slide classes constantly (a data-fatfrog-alert/-new change still falls through)
        }
        relevant = true;
      }
      if (relevant) ensureSoon();
    });
    bar.wrapObs.observe(w, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'data-fatfrog-alert', 'data-fatfrog-new'], characterData: true });
  }

  // Swipe-vs-tap tracking. Swiper only swallows the click that follows a swipe while its
  // slide animation is running; at the ends of the strip there is no animation, so the
  // browser's click reaches the button the swipe started on. We swallow that click ourselves.
  const gesture = { x: 0, y: 0, moved: 0, suppressUntil: 0 };

  function pointOf(e) {
    const t = (e.touches && e.touches[0]) || (e.changedTouches && e.changedTouches[0]) || e;
    return { x: t.clientX || 0, y: t.clientY || 0 };
  }

  function onTouchStart(e) {
    if (!(bar.w && bar.w.contains(e.target))) return;
    bar.touching = true;
    const p = pointOf(e);
    gesture.x = p.x; gesture.y = p.y; gesture.moved = 0;
  }
  function onTouchMove(e) {
    if (!bar.touching) return;
    const p = pointOf(e);
    gesture.moved = Math.max(gesture.moved, Math.abs(p.x - gesture.x), Math.abs(p.y - gesture.y));
  }
  function onSwipeClick(e) {
    if (Date.now() > gesture.suppressUntil) return;
    if (!(bar.w && bar.w.contains(e.target))) return;
    gesture.suppressUntil = 0;
    e.preventDefault();
    e.stopImmediatePropagation();
  }
  function onTouchEnd(e) {
    if (!bar.touching) return;
    if (e && e.type !== 'pointerup' && e.type !== 'pointercancel') onTouchMove(e);
    if (gesture.moved > 10) gesture.suppressUntil = Date.now() + 600;
    // Hold any re-layout until the gesture (and Swiper's snap) has finished.
    setTimeout(() => {
      bar.touching = false;
      if (bar.pending) { bar.pending = false; ensureBar(); }
      if (bar.pendingUpdate) { bar.pendingUpdate = false; swiperUpdate(); }
    }, 400);
  }

  function watchSidebar() {
    if (bar.watching) return;
    bar.watching = true;
    // Only notice the strip being replaced wholesale (e.g. React remounting the sidebar).
    const root = $('#sidebarroot') || document.body;
    const checkReplaced = debounce(() => { if ($(W_SEL) !== bar.w) ensureSoon(); }, 200);
    new MutationObserver(checkReplaced).observe(root, { childList: true, subtree: true });

    document.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
    document.addEventListener('pointerdown', onTouchStart, { capture: true, passive: true });
    document.addEventListener('touchmove', onTouchMove, { capture: true, passive: true });
    document.addEventListener('pointermove', onTouchMove, { capture: true, passive: true });
    window.addEventListener('click', onSwipeClick, true); // runs before Swiper's and React's handlers
    document.addEventListener('touchend', onTouchEnd, { capture: true, passive: true });
    document.addEventListener('touchcancel', onTouchEnd, { capture: true, passive: true });
    document.addEventListener('pointerup', onTouchEnd, { capture: true, passive: true });
    document.addEventListener('pointercancel', onTouchEnd, { capture: true, passive: true });

    document.addEventListener('click', (e) => {
      if (!bar.open) return;
      // Taps on the dropdown's own background (inside the strip) are ignored rather than closing it.
      if (bar.w && bar.w.contains(e.target)) return;
      closeDropdown();
    }, true);
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDropdown(); });
    window.addEventListener('resize', debounce(() => { if (bar.open) ensureBar(); }, 150));
    window.addEventListener('hashchange', () => ensureSoon()); // custom links may match the new hash
  }

  async function startBar() {
    const w = await waitFor(W_SEL, 30000);
    if (!w) return;
    // Apply immediately so the full strip never flashes, then re-measure once Swiper is ready.
    ensureBar();
    watchSidebar();
    watchWrapper(bar.w || w);
    let tries = 0;
    const check = () => {
      const c = bar.cont || w.parentElement;
      if (c && (c.swiper || c.classList.contains('swiper-container-horizontal'))) { bar.sig = ''; ensureBar(); }
      else if (++tries < 40) setTimeout(check, 250);
    };
    check();
  }

  /* ---------------- settings panel (General settings) ---------------- */

  // Update the "not on menu" tags in place when the bar changes (e.g. BUSTR adds its button after
  // the settings were drawn), without redrawing the panel under the player's fingers.
  // hubMount is the element the Fat Frog Hub (or this script's own pop-up, via the hub client)
  // last asked us to draw settings into; it's a fresh element each time, so we track whichever
  // one is currently on screen alongside the box permanently embedded in Torn's preferences page.
  let hubMount = null;
  function liveSettingsBoxes() {
    return [$('#tmbg-settings'), hubMount].filter((b) => b && b.isConnected);
  }

  function refreshMissing(items) {
    const boxes = liveSettingsBoxes();
    if (!boxes.length) return;
    const ids = new Set(items.map((i) => i.id));
    let back = false;
    for (const box of boxes) {
      box.querySelectorAll('[data-miss]').forEach((el) => {
        const here = ids.has(el.dataset.miss);
        if (here && !el.hidden) back = true;
        el.hidden = here;
      });
    }
    // A button turned up late (e.g. BUSTR): redraw so its row gets its normal controls back,
    // unless the player is typing in a panel right now.
    const ae = document.activeElement;
    const typing = ae && boxes.some((box) => box.contains(ae)) && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName);
    if (back && !typing) renderAll();
  }

  function settingsItems() {
    const w = $(W_SEL);
    if (w && !$('#fly-out-panel')) { const it = readItems(w); updateKnown(it); return { live: true, ids: it.map((i) => i.id) }; }
    return { live: false, ids: known.order.slice() };
  }

  /* ---------------- colour picker (own modal, no native input) ---------------- */

  function hsvToHex(h, s, v) {
    const c = v * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = v - c;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; b = 0; }
    else if (h < 120) { r = x; g = c; b = 0; }
    else if (h < 180) { r = 0; g = c; b = x; }
    else if (h < 240) { r = 0; g = x; b = c; }
    else if (h < 300) { r = x; g = 0; b = c; }
    else { r = c; g = 0; b = x; }
    const to255 = (n) => Math.round((n + m) * 255);
    return '#' + [to255(r), to255(g), to255(b)].map((n) => n.toString(16).padStart(2, '0')).join('');
  }
  function hexToHsv(hex) {
    const m = /^#([0-9a-f]{6})$/i.exec(hex || '');
    if (!m) return { h: 0, s: 1, v: 1 };
    const n = parseInt(m[1], 16);
    const r = ((n >> 16) & 255) / 255, gg = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
    const max = Math.max(r, gg, b), min = Math.min(r, gg, b), d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === r) h = ((gg - b) / d) % 6;
      else if (max === gg) h = (b - r) / d + 2;
      else h = (r - gg) / d + 4;
      h *= 60; if (h < 0) h += 360;
    }
    return { h, s: max === 0 ? 0 : d / max, v: max };
  }

  const picker = { el: null, sq: null, sqCtx: null, hue: null, marker: null, hueThumb: null, hexInput: null, swatch: null,
    title: null, h: 0, s: 1, v: 1, result: '', target: null };

  function drawPickerSquare() {
    const ctx = picker.sqCtx, w = picker.sq.width, h = picker.sq.height;
    ctx.fillStyle = hsvToHex(picker.h, 1, 1);
    ctx.fillRect(0, 0, w, h);
    let g = ctx.createLinearGradient(0, 0, w, 0);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
    g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(1, 'rgba(0,0,0,1)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, h);
  }
  function positionPickerMarker() {
    const w = picker.sq.clientWidth, h = picker.sq.clientHeight;
    picker.marker.style.left = (picker.s * w) + 'px';
    picker.marker.style.top = ((1 - picker.v) * h) + 'px';
  }
  function positionPickerHue() {
    const w = picker.hue.clientWidth;
    picker.hueThumb.style.left = ((picker.h / 360) * w) + 'px';
    picker.hueThumb.style.background = hsvToHex(picker.h, 1, 1);
  }
  function updatePickerPreview() {
    const hex = hsvToHex(picker.h, picker.s, picker.v);
    picker.result = hex;
    picker.swatch.style.background = hex;
    if (document.activeElement !== picker.hexInput) picker.hexInput.value = hex;
    picker.hexInput.classList.remove('tmbg-s-hex-bad');
  }

  function ensurePicker() {
    if (picker.el) return picker.el;
    const el = document.createElement('div');
    el.id = 'tmbg-picker';
    el.innerHTML = `<div class="tmbg-picker-backdrop"></div>
      <div class="tmbg-picker-card">
        <div class="tmbg-picker-head"><span class="tmbg-picker-title"></span><button type="button" data-pk="cancel" aria-label="Close">✕</button></div>
        <div class="tmbg-picker-sq-wrap"><canvas class="tmbg-picker-sq" width="196" height="196"></canvas><div class="tmbg-picker-marker"></div></div>
        <div class="tmbg-picker-hue"><div class="tmbg-picker-hue-thumb"></div></div>
        <div class="tmbg-picker-row">
          <span class="tmbg-picker-swatch"></span>
          <input type="text" class="tmbg-picker-hex" maxlength="7" autocomplete="off" aria-label="Colour hex code">
        </div>
        <div class="tmbg-picker-foot">
          <button type="button" data-pk="default">Default</button>
          <span style="flex:1 1 auto"></span>
          <button type="button" data-pk="cancel">Cancel</button>
          <button type="button" data-pk="ok">Use colour</button>
        </div>
      </div>`;
    document.body.appendChild(el);
    picker.el = el;
    picker.sq = el.querySelector('.tmbg-picker-sq');
    picker.sqCtx = picker.sq.getContext('2d');
    picker.marker = el.querySelector('.tmbg-picker-marker');
    picker.hue = el.querySelector('.tmbg-picker-hue');
    picker.hueThumb = el.querySelector('.tmbg-picker-hue-thumb');
    picker.hexInput = el.querySelector('.tmbg-picker-hex');
    picker.swatch = el.querySelector('.tmbg-picker-swatch');
    picker.title = el.querySelector('.tmbg-picker-title');

    el.querySelector('.tmbg-picker-backdrop').addEventListener('click', closePicker);
    el.addEventListener('click', (ev) => {
      const b = ev.target.closest('button[data-pk]');
      if (!b) return;
      if (b.dataset.pk === 'ok') applyPicker();
      else if (b.dataset.pk === 'default') { picker.result = ''; applyPicker(); }
      else closePicker();
    });
    picker.hexInput.addEventListener('input', () => {
      const clean = cleanColor(picker.hexInput.value);
      if (!clean) { picker.hexInput.classList.add('tmbg-s-hex-bad'); return; }
      const hsv = hexToHsv(clean);
      picker.h = hsv.h; picker.s = hsv.s; picker.v = hsv.v;
      drawPickerSquare(); positionPickerMarker(); positionPickerHue(); updatePickerPreview();
    });

    let draggingSq = false, draggingHue = false;
    const sqMove = (ev) => {
      const r = picker.sq.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      const y = Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height));
      picker.s = x; picker.v = 1 - y;
      positionPickerMarker(); updatePickerPreview();
    };
    picker.sq.addEventListener('pointerdown', (ev) => { draggingSq = true; picker.sq.setPointerCapture(ev.pointerId); sqMove(ev); });
    picker.sq.addEventListener('pointermove', (ev) => { if (draggingSq) sqMove(ev); });
    picker.sq.addEventListener('pointerup', () => { draggingSq = false; });

    const hueMove = (ev) => {
      const r = picker.hue.getBoundingClientRect();
      const x = Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width));
      picker.h = x * 360;
      drawPickerSquare(); positionPickerHue(); updatePickerPreview();
    };
    picker.hue.addEventListener('pointerdown', (ev) => { draggingHue = true; picker.hue.setPointerCapture(ev.pointerId); hueMove(ev); });
    picker.hue.addEventListener('pointermove', (ev) => { if (draggingHue) hueMove(ev); });
    picker.hue.addEventListener('pointerup', () => { draggingHue = false; });

    return el;
  }

  function openPicker(groupId, field, current, label) {
    ensurePicker();
    const fallback = field === 'colorOpen' ? DEFAULT_G_COLOR_OPEN : DEFAULT_G_COLOR_CLOSED;
    const hsv = hexToHsv(current || fallback);
    picker.h = hsv.h; picker.s = hsv.s; picker.v = hsv.v;
    picker.target = { groupId, field };
    picker.title.textContent = label;
    picker.el.classList.add('tmbg-picker-show');
    drawPickerSquare();
    requestAnimationFrame(() => { positionPickerMarker(); positionPickerHue(); updatePickerPreview(); });
  }
  function closePicker() {
    if (picker.el) picker.el.classList.remove('tmbg-picker-show');
    picker.target = null;
  }
  function applyPicker() {
    const t = picker.target;
    closePicker();
    if (!t) return;
    const g = cfg.groups.find((x) => x.id === t.groupId);
    if (!g) return;
    g[t.field] = picker.result; // '' (Default) clears back to the built-in colour
    commit();
  }

  // Draws the panel into any container: the box embedded in Torn's preferences page, or the
  // element the hub (or this script's own pop-up) hands us. Pure aside from the innerHTML write.
  function renderSettingsInto(box) {
    const { live, ids } = settingsItems();
    normalize(ids);
    const present = new Set(ids);
    const flyout = !!($('#fly-out-sidebar-option') && $('#fly-out-sidebar-option').checked);
    const ungrouped = cfg.bar.filter((e) => e.startsWith('i:')).map((e) => e.slice(2));
    const name = (id) => {
      const l = linkByItemId(id);
      if (l) return escHtml(labelOf(id)) + ' <span class="tmbg-s-kind">link</span>' + (cleanUrl(l.url) ? '' : ' <span class="tmbg-s-kind tmbg-s-miss">no valid link yet</span>');
      // "not on menu" = saved here but Torn isn't showing that button (removed in Navigation
      // settings, or a script that isn't installed). Kept live, since other scripts add theirs late.
      return escHtml(labelOf(id)) +
        (known.items[id] && known.items[id].foreign ? ' <span class="tmbg-s-kind">script</span>' : '') +
        (isSituational(id) ? ' <span class="tmbg-s-kind">travel only</span>' :
        ` <span class="tmbg-s-kind tmbg-s-miss" data-miss="${escHtml(id)}"${live && !present.has(id) ? '' : ' hidden'}>not on menu</span>`);
    };
    const n = cfg.bar.length;
    // A Torn/script button that is saved here but not on the menu right now can be removed for good.
    const gone = (id) => live && !present.has(id) && !linkByItemId(id) && !isSituational(id);

    // The hub already shows this script's name and version in its own header, so skip ours there
    // to avoid showing it twice; the page-embedded copy still needs its own, since nothing else
    // labels it on the preferences page.
    const inHub = box === hubMount;
    let h = inHub ? '' : `<div class="tmbg-s-head"><span>Fat Frog Folders</span><small>v${VERSION}</small></div>`;
    if (flyout) h += '<div class="tmbg-s-note tmbg-s-warn">Fat Frog Folders only works with <b>Topbar (legacy)</b> navigation. Select it above to use them – your folders are kept.</div>';
    h += `<div class="tmbg-s-opts">
      <div class="tmbg-s-opt"><label><input type="checkbox" data-act="enabled" ${cfg.enabled ? 'checked' : ''}> Enabled</label></div>
      <div class="tmbg-s-opt"><span class="tmbg-s-sep">Dropdown:</span>
        <label><input type="radio" name="tmbg-layout" data-act="layout" value="grid" ${cfg.layout === 'grid' ? 'checked' : ''}> Grid</label>
        <label><input type="radio" name="tmbg-layout" data-act="layout" value="list" ${cfg.layout === 'list' ? 'checked' : ''}> List</label></div>
      <div class="tmbg-s-opt"><span class="tmbg-s-sep">Bar:</span>
        <label><input type="radio" name="tmbg-align" data-act="align" value="left" ${cfg.align !== 'right' ? 'checked' : ''}> Left</label>
        <label><input type="radio" name="tmbg-align" data-act="align" value="right" ${cfg.align === 'right' ? 'checked' : ''}> Right</label></div>
    </div>`;
    h += '<div class="tmbg-s-help">This list is your menu bar, in order. Each folder shows its short <b>label</b> on the bar (about 9 letters fit); tap it to open the folder, headed by its full <b>name</b>. Coloured dots on a folder show alerts inside it. Buttons outside a folder stay on the bar. To add or remove buttons from Torn\'s menu itself, use <a class="t-blue h tmbg-s-nav" href="/preferences.php#tab=navigation-settings">Navigation settings</a>.</div>';
    // The Details facts (page/key/ToS) only need showing here when there's no Lily Pad Details tab
    // to show them instead - i.e. the standalone preferences.php box and the shared pop-up, never
    // the copy drawn inside Lily Pad itself.
    if (!inHub) h += hub.detailsHtml('tmbg-s-tos');
    if (!live && !ids.length) h += '<div class="tmbg-s-note">Your menu buttons haven\'t been seen yet. Switch to Topbar (legacy) and load any page, then come back.</div>';
    if (!cfg.groups.length) h += '<div class="tmbg-s-note">Create a folder to start.</div>';

    h += '<div class="tmbg-s-list">';
    cfg.bar.forEach((e, idx) => {
      const mv = moveBtns('', idx, n);
      if (e.startsWith('g:')) {
        const g = cfg.groups.find((x) => x.id === e.slice(2));
        h += `<div class="tmbg-s-group" data-e="${escHtml(e)}">
          <div class="tmbg-s-ghead">
            <input data-field="label" maxlength="12" value="${escHtml(g.label)}" placeholder="Bar label" aria-label="Bar label (short)">
            <input data-field="name" maxlength="40" value="${escHtml(g.name)}" placeholder="Full name" aria-label="Full name">
            <span class="tmbg-s-btns">${mv}<button type="button" data-act="del-group" aria-label="Delete folder">✕</button></span>
          </div>
          <div class="tmbg-s-colors">
            <span class="tmbg-s-sep">Closed:</span>
            <button type="button" class="tmbg-s-swatch" data-act="pick-color" data-cfield="colorClosed" style="background:${g.colorClosed || DEFAULT_G_COLOR_CLOSED}" aria-label="Folder icon colour when closed"></button>
            ${g.colorClosed ? '<button type="button" data-act="clear-color" data-cfield="colorClosed" aria-label="Reset closed colour to default">↺</button>' : ''}
            <span class="tmbg-s-sep">Open:</span>
            <button type="button" class="tmbg-s-swatch" data-act="pick-color" data-cfield="colorOpen" style="background:${g.colorOpen || DEFAULT_G_COLOR_OPEN}" aria-label="Folder colour when open"></button>
            ${g.colorOpen ? '<button type="button" data-act="clear-color" data-cfield="colorOpen" aria-label="Reset open colour to default">↺</button>' : ''}
          </div>
          <div class="tmbg-s-contents"><div class="tmbg-s-ctitle">Folder contents</div><ol class="tmbg-s-items">`;
        g.items.forEach((id, j) => {
          h += `<li data-i="${escHtml(id)}"><span class="tmbg-s-iname">${name(id)}</span><span class="tmbg-s-btns">
            ${moveBtns('item-', j, g.items.length)}
            ${gone(id) ? '<button type="button" data-act="forget" aria-label="Remove">✕</button>' : '<button type="button" data-act="item-out" aria-label="Back to bar">✕</button>'}</span></li>`;
        });
        if (!g.items.length) h += '<li class="tmbg-s-empty">No buttons yet</li>';
        h += `</ol><select data-act="add-item" aria-label="Add a button"><option value="">+ Add a button…</option>${ungrouped.map((id) => `<option value="${escHtml(id)}">${escHtml(labelOf(id))}</option>`).join('')}</select></div></div>`;
      } else {
        const id = e.slice(2);
        const sel = cfg.groups.length ? `<select data-act="to-group" aria-label="Move to folder"><option value="">Folder…</option>${cfg.groups.map((g) => `<option value="${escHtml(g.id)}">${escHtml(g.label)}</option>`).join('')}</select>` : '';
        const end = gone(id) ? '<button type="button" data-act="forget" aria-label="Remove">✕</button>' : sel;
        h += `<div class="tmbg-s-item" data-e="${escHtml(e)}"><span class="tmbg-s-iname">${name(id)}</span><span class="tmbg-s-btns">${mv}${end}</span></div>`;
      }
    });
    h += '</div>';
    h += '<div class="tmbg-s-foot"><button type="button" data-act="add-group">+ New folder</button><button type="button" data-act="reset">Reset</button><span class="tmbg-s-status"></span></div>';
    h += '<div class="tmbg-s-sub">Custom links</div><div class="tmbg-s-help">Add your own buttons for Torn pages you use often, such as a forum thread. Only torn.com links are allowed at present. New links appear at the end of the bar list above, where you can move them or put them in a folder.</div>';
    for (const l of cfg.links) {
      const bad = l.url.trim() && !cleanUrl(l.url);
      h += `<div class="tmbg-s-link" data-l="${escHtml(l.id)}">
        <input data-lfield="label" maxlength="12" value="${escHtml(l.label)}" placeholder="Label" aria-label="Link label">
        <input data-lfield="url" value="${escHtml(l.url)}" placeholder="https://www.torn.com/…" aria-label="Link address" inputmode="url" autocomplete="off">
        <button type="button" data-act="del-link" aria-label="Delete link">✕</button>
        ${bad ? '<div class="tmbg-s-bad">Only www.torn.com addresses can be used.</div>' : ''}</div>`;
    }
    h += '<button type="button" data-act="add-link">+ Add link</button>';
    box.innerHTML = h;
  }

  // The embedded box on Torn's preferences page, specifically.
  function renderSettings() {
    const box = $('#tmbg-settings');
    if (box) renderSettingsInto(box);
  }
  // Every live settings view: the embedded box, and the hub/own-pop-up mount if one is open.
  function renderAll() {
    renderSettings();
    if (hubMount && hubMount.isConnected) renderSettingsInto(hubMount);
  }
  function wireSettingsBox(box) {
    if (box.dataset.tmbgWired) return;
    box.dataset.tmbgWired = '1';
    box.addEventListener('click', onSettingsClick);
    box.addEventListener('change', onSettingsChange);
    box.addEventListener('input', onSettingsInput);
    box.addEventListener('focusout', onSettingsBlur);
  }

  function moveBtns(prefix, i, len) {
    const b = (act, label, glyph, off) => `<button type="button" data-act="${prefix}${act}" ${off ? 'disabled' : ''} aria-label="${label}">${glyph}</button>`;
    return b('top', 'Move to top', '⇈', i === 0) + b('up', 'Move up', '▲', i === 0) +
      b('down', 'Move down', '▼', i === len - 1) + b('bottom', 'Move to bottom', '⇊', i === len - 1);
  }

  function moveTo(arr, i, act) {
    const j = act === 'top' ? 0 : act === 'bottom' ? arr.length - 1 : i + (act === 'up' ? -1 : 1);
    if (i < 0 || j < 0 || j >= arr.length || i === j) return false;
    arr.splice(j, 0, arr.splice(i, 1)[0]);
    return true;
  }

  function flash(msg) {
    const statuses = liveSettingsBoxes().map((b) => b.querySelector('.tmbg-s-status')).filter(Boolean);
    statuses.forEach((s) => { s.textContent = msg; });
    clearTimeout(flash.t);
    flash.t = setTimeout(() => statuses.forEach((s) => { s.textContent = ''; }), 1500);
  }

  function commit() {
    normalize(lastIds);
    save(CFG_KEY, cfg);
    renderAll();
    ensureBar();
    flash('Saved');
  }

  function onSettingsClick(e) {
    const nav = e.target.closest && e.target.closest('a.tmbg-s-nav');
    if (nav) { prefsTab(e, nav.getAttribute('href')); return; }
    const b = e.target.closest('button[data-act]');
    if (!b) return;
    e.preventDefault();
    const entry = b.closest('[data-e]');
    const key = entry ? entry.dataset.e : null;
    const g = key && key.startsWith('g:') ? cfg.groups.find((x) => x.id === key.slice(2)) : null;
    const li = b.closest('li[data-i]');
    const iid = li ? li.dataset.i : null;
    switch (b.dataset.act) {
      case 'top': case 'up': case 'down': case 'bottom': {
        if (!moveTo(cfg.bar, cfg.bar.indexOf(key), b.dataset.act)) return;
        break;
      }
      case 'item-top': case 'item-up': case 'item-down': case 'item-bottom': {
        if (!g || !moveTo(g.items, g.items.indexOf(iid), b.dataset.act.slice(5))) return;
        break;
      }
      case 'item-out': {
        if (!g) return;
        g.items = g.items.filter((x) => x !== iid);
        cfg.bar.splice(cfg.bar.indexOf('g:' + g.id) + 1, 0, 'i:' + iid);
        break;
      }
      case 'clear-color': {
        if (!g) return;
        g[b.dataset.cfield] = '';
        break;
      }
      case 'pick-color': {
        if (!g) return;
        const field = b.dataset.cfield;
        const label = (g.name || 'Folder') + (field === 'colorOpen' ? ': colour when open' : ': colour when closed');
        openPicker(g.id, field, g[field], label);
        return; // the picker saves on its own "Use colour" action
      }
      case 'forget': {
        // Drop a button that is no longer on Torn's menu. If it ever comes back it reappears at the end of the bar.
        const id = iid || (key && key.startsWith('i:') ? key.slice(2) : null);
        if (!id) return;
        cfg.bar = cfg.bar.filter((x) => x !== 'i:' + id);
        for (const gg of cfg.groups) gg.items = gg.items.filter((x) => x !== id);
        if (known.items[id]) { delete known.items[id]; save(KNOWN_KEY, known); }
        break;
      }
      case 'del-group': {
        if (!g || !confirm(`Delete the folder "${g.name}"? Its buttons go back on the bar.`)) return;
        cfg.bar.splice(cfg.bar.indexOf(key), 1, ...g.items.map((x) => 'i:' + x));
        cfg.groups = cfg.groups.filter((x) => x !== g);
        if (bar.open === g.id) closeDropdown();
        break;
      }
      case 'add-group': {
        const ng = { id: uid(), name: 'New folder', label: 'Folder', items: [] };
        cfg.groups.push(ng);
        cfg.bar.push('g:' + ng.id);
        commit();
        const inp = e.currentTarget.querySelector(`[data-e="g:${esc(ng.id)}"] input[data-field="label"]`);
        if (inp) { inp.focus(); inp.select(); }
        return;
      }
      case 'reset': {
        if (!confirm('Remove all folders and go back to the normal bar order? Custom links are kept.')) return;
        closeDropdown();
        cfg = Object.assign({}, DEFAULT_CFG, { groups: [], bar: [], links: cfg.links || [] });
        break;
      }
      case 'add-link': {
        const nl = { id: 'l' + uid().slice(1), label: 'Link', url: '' };
        cfg.links.push(nl);
        commit();
        const inp = e.currentTarget.querySelector(`[data-l="${esc(nl.id)}"] input[data-lfield="url"]`);
        if (inp) inp.focus();
        return;
      }
      case 'del-link': {
        const row = b.closest('[data-l]');
        const l = row && cfg.links.find((x) => x.id === row.dataset.l);
        if (!l || !confirm(`Delete the link "${l.label}"?`)) return;
        const id = linkItemId(l);
        cfg.links = cfg.links.filter((x) => x !== l);
        cfg.bar = cfg.bar.filter((x) => x !== 'i:' + id);
        for (const g of cfg.groups) g.items = g.items.filter((x) => x !== id);
        break;
      }
      default: return;
    }
    commit();
  }

  function onSettingsChange(e) {
    const t = e.target;
    const a = t.dataset.act;
    if (!a) return;
    const entry = t.closest('[data-e]');
    const key = entry ? entry.dataset.e : null;
    if (a === 'enabled') { cfg.enabled = t.checked; if (!t.checked) closeDropdown(); }
    else if (a === 'layout') cfg.layout = t.value;
    else if (a === 'align') cfg.align = t.value === 'right' ? 'right' : 'left';
    else if (a === 'add-item') {
      const g = key && cfg.groups.find((x) => x.id === key.slice(2));
      if (!g || !t.value) return;
      g.items.push(t.value);
      cfg.bar = cfg.bar.filter((x) => x !== 'i:' + t.value);
    } else if (a === 'to-group') {
      const g = cfg.groups.find((x) => x.id === t.value);
      if (!g || !key) return;
      g.items.push(key.slice(2));
      cfg.bar = cfg.bar.filter((x) => x !== key);
    } else return;
    commit();
  }

  const saveSoon = debounce(() => { save(CFG_KEY, cfg); ensureBar(); flash('Saved'); }, 400);

  function onSettingsInput(e) {
    const t = e.target;
    const lf = t.dataset.lfield;
    if (lf) {
      const row = t.closest('[data-l]');
      const l = row && cfg.links.find((x) => x.id === row.dataset.l);
      if (!l) return;
      l[lf] = t.value;
      saveSoon();
      return;
    }
    const f = t.dataset.field;
    if (!f) return;
    const entry = t.closest('[data-e]');
    const g = entry && cfg.groups.find((x) => x.id === entry.dataset.e.slice(2));
    if (!g) return;
    g[f] = t.value;
    saveSoon();
  }

  function onSettingsBlur(e) {
    const t = e.target;
    if (t.dataset.lfield) {
      const row = t.closest('[data-l]');
      const l = row && cfg.links.find((x) => x.id === row.dataset.l);
      if (!l) return;
      if (t.dataset.lfield === 'label' && !l.label.trim()) l.label = 'Link';
      if (t.dataset.lfield === 'url') { const u = cleanUrl(l.url); if (u) l.url = 'https://www.torn.com' + u; }
      commit(); // re-render so the bar list and warnings update
      return;
    }
    const f = t.dataset.field;
    if (!f) return;
    const entry = t.closest('[data-e]');
    const g = entry && cfg.groups.find((x) => x.id === entry.dataset.e.slice(2));
    if (g && !String(g[f]).trim()) { g[f] = f === 'label' ? 'Folder' : 'New folder'; commit(); }
  }

  // '1' = the whole panel, 'g:<id>' = one folder, 'l:<id>' = one custom link. Scrolls within
  // whichever box is showing the settings right now: the page-embedded one, or the hub's.
  function scrollSettingsTo(key, box) {
    box = box || $('#tmbg-settings');
    if (!box) return;
    let el = null;
    if (key.startsWith('g:')) el = box.querySelector(`.tmbg-s-group[data-e="${esc(key)}"]`);
    else if (key.startsWith('l:')) el = box.querySelector(`[data-l="${esc(key.slice(2))}"]`);
    (el || box).scrollIntoView({ behavior: 'smooth', block: el ? 'center' : 'start' });
    if (el) { el.classList.add('tmbg-s-flash'); setTimeout(() => el.classList.remove('tmbg-s-flash'), 2000); }
  }

  async function initSettings() {
    const radio = await waitFor('input[name="flyoutsidebar"]', 15000);
    if (!radio) return;
    // With the hub installed, the whole panel lives in the hub's overlay instead (see the hub
    // registration's render() below) - don't also embed it on Torn's own preferences page. We wait
    // for the page itself to be ready first (above) so the hub, if present, has had time to mark
    // itself installed before we check.
    if (hub.installed()) return;
    const list = radio.closest('ul.settings-list') || radio.closest('ul.inner-block') || radio.closest('ul');
    if (!list || $('#tmbg-settings')) return;
    const box = document.createElement('div');
    box.id = 'tmbg-settings';
    box.classList.add('tmbg-settings-box');
    list.after(box);
    wireSettingsBox(box);
    $$('input[name="flyoutsidebar"]').forEach((r) => r.addEventListener('change', () => setTimeout(renderSettings, 50)));
    renderSettings();
    let scroll = null;
    try { scroll = sessionStorage.getItem(SCROLL_KEY); sessionStorage.removeItem(SCROLL_KEY); } catch (e) { /* ignore */ }
    if (scroll) setTimeout(() => scrollSettingsTo(scroll, box), 400);
    // The check above can still lose a race: Torn can render this "flyoutsidebar" input as part
    // of the page's own early markup, before the hub's document-end script has actually run and
    // marked itself installed - in which case hub.installed() reads false here even though the
    // hub is genuinely present, and this page-embedded box gets created needlessly alongside the
    // hub's own modal copy. If the hub turns out to announce itself after all, this box steps
    // aside rather than leaving both on screen at once. (The hub sets its installed flag
    // synchronously before it ever dispatches this event, so by the time it arrives hub.installed()
    // is reliably true - no need to re-check it here.)
    document.addEventListener('fatfrog:hub:ready', () => { const b = $('#tmbg-settings'); if (b) b.remove(); }, { once: true });
  }

  /* ---------------- Fat Frog Hub (optional; this script works the same without it) ---------------- */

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

  // Register with the hub. Fat Frog Folders needs no API key at all, so it declares no access
  // level (blank, not 'public' - 'public' is Torn's lowest *key* tier and would still make the
  // hub expect a key and warn when one isn't set) and never calls hub.key(); this is purely so
  // the hub can list it and show its settings as a page inside the hub (or, without the hub, its
  // own tabbed pop-up).
  const hub = FatFrogHubClient({
    id: 'folders',
    name: 'Fat Frog Folders',
    version: '0.9.6',
    access: '',
    reason: "Doesn't use an API key; works only from the page you're viewing",
    hasOwnKey: false,
    icon: 'folders',
    visibility: 'public',
    // Saved settings Lily Pad can back up and restore (no keys or caches).
    storage: ['tmbg-config-v1'],
    // Same facts as the @fatfrog-* header lines above, word for word - shown in the standalone
    // settings view via hub.detailsHtml() (see renderSettingsInto), and read by Lily Pad's own
    // Details tab from the header itself. If one changes, change both.
    details: {
      pages: [{ name: 'Everywhere' }],
      key: { level: 'none' },
      tos: {
        storage: 'Only locally (your folders, links and layout choices, in this browser)',
        sharing: 'Nobody',
        purpose: 'Public community tools (organizing your own Torn menu)',
        key: 'Not stored / Not shared (no API key used)',
        level: 'None (no API key used)'
      }
    },
    // Folders runs on every page, so it isn't part of any one page's settings: it's listed in the
    // hub's main list only, never in a page's Fat Frog picker, and never draws the Fat Frog button.
    // Its own way in is the long-press shortcuts, which call hub.openSettings() and go straight to
    // Folders' page in the hub (or its own pop-up without the hub).
    siteWide: true,
    settings: {
      render(tab, el) {
        hubMount = el;
        el.classList.add('tmbg-settings-box'); // this panel brings its own styling, kept self-contained
        wireSettingsBox(el);
        renderSettingsInto(el);
        // A long-press settings shortcut may have asked for a specific folder or link just
        // before opening the hub (see goSettings) - scroll to it now that it's drawn.
        let scroll = null;
        try { scroll = sessionStorage.getItem(SCROLL_KEY); sessionStorage.removeItem(SCROLL_KEY); } catch (e) { /* ignore */ }
        if (scroll) setTimeout(() => scrollSettingsTo(scroll, el), 50);
      }
    }
  });

  /* ---------------- start ---------------- */

  function start() {
    injectStaticCss();
    // Hide grouped buttons from the very first paint, using the saved layout.
    if (active()) { document.documentElement.setAttribute('data-tmbg', ''); setCss(buildCss()); }
    startBar();
    watchPress();
    // A cheap extra nudge for the hub's own alert dot, on top of the wrapper's mutation observer.
    document.addEventListener('fatfrog:hub:status', () => ensureSoon());
    if (location.pathname === '/preferences.php') initSettings();
  }
  // Some script managers run us before the page has an <html> element at all.
  if (document.documentElement) start();
  else {
    const mo = new MutationObserver(() => { if (document.documentElement) { mo.disconnect(); start(); } });
    mo.observe(document, { childList: true });
  }
})();
