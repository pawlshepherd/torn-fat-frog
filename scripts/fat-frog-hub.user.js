// ==UserScript==
// @name         Fat Frog Hub
// @namespace    fatfrog.torn.hub
// @version      0.8.0
// @description  One dashboard for all Fat Frog scripts on Torn: a shared API key, universal settings, and a check that your key is good enough for every connected script.
// @author       pawl, with claude.ai
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        none
// @license      MIT
// ==/UserScript==

/*
 * COMPLIANCE NOTES
 * - Network: only api.torn.com is contacted. The key is checked when you press
 *   "Save & test", and quietly re-checked at most every 12 hours so key-level warnings stay
 *   correct (automated api.torn.com calls are allowed). No Torn pages are fetched, nothing is
 *   clicked for you.
 * - Update check (can be turned off in the hub): once a day the hub downloads a public list of
 *   the latest Fat Frog script versions from GitHub (raw.githubusercontent.com). This is a plain
 *   download: nothing about you, your key or your game is sent. FLAG FOR STAFF REVIEW: external
 *   site contact (read-only, no data sent).
 * - The menu button and alert bar only change the page locally. A MutationObserver puts
 *   them back if Torn redraws the page (layout only, no requests).
 * - Storage: settings live in this browser's localStorage for www.torn.com, so your other
 *   Fat Frog scripts can read them.
 *
 * HOW SCRIPTS CONNECT (see fat-frog-hub-client.js; all events on `document`, detail = JSON string)
 *   fatfrog:hub:ready          hub -> scripts   {version}
 *   fatfrog:hub:register       script -> hub    {id,name,version,hasSettings,access,selections,reason,hasOwnKey}
 *   fatfrog:hub:changed        hub -> scripts   settings without the key
 *   fatfrog:hub:open           anyone -> hub    opens the pop-up; {id, tab} opens that script's settings page
 *   fatfrog:hub:render-settings hub -> script  {id, tab, mount}: draw that settings tab into element #mount
 *   fatfrog:hub:open-settings  hub -> script    {id}  (the script opens its own settings)
 *   fatfrog:hub:status         hub -> anyone    {alert:'bad'|'update'|'', colour, problems, updates} on change
 *   Menu button: [data-fatfrog-hub="menu"], plus data-fatfrog-alert="bad"|"update" while alerting.
 *   Storage: localStorage "fatfrog:hub:v1"; <html data-fatfroghub="version"> while running.
 */

(function () {
  'use strict';

  if (document.documentElement.dataset.fatfroghub) return; // already running on this page

  const VERSION = '0.8.0';
  document.documentElement.dataset.fatfroghub = VERSION;

  const NS = 'ffh';
  const EV = 'fatfrog:hub:';
  const STORE = 'fatfrog:hub:v1';
  const SEEN = 'fatfrog:hub:scripts';
  const ALERT = 'fatfrog:hub:alert';
  const PDA_KEY = '###PDA-APIKEY###'; // Torn PDA swaps this for your key; elsewhere it stays as-is
  const IS_PDA = !PDA_KEY.includes('#');
  const RECHECK_MS = 12 * 60 * 60 * 1000;
  const LATEST = 'fatfrog:hub:latest';
  const HUB_ID = 'fat-frog-hub';
  const MANIFEST_URL = 'https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/versions.json';
  const UPDATE_MS = 24 * 60 * 60 * 1000;
  const GITHUB_PRIVACY = 'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement';
  const NEW_KEY_URL = 'https://www.torn.com/preferences.php#tab=api?step=addNewKey&title=Fat%20Frog%20Hub';

  const LEVELS = { public: 1, minimal: 2, limited: 3, full: 4 };
  const LEVEL_NAMES = ['None', 'Public', 'Minimal', 'Limited', 'Full'];

  const DEFAULTS = {
    apiKey: '',
    keyInfo: null,          // { name, id, access, rank, custom, selections, tail, checked } from the last check
    keyError: '',
    numberFormat: 'full',   // 'full' = $1,234,567 · 'compact' = $1.23m
    timeFormat: 'tct',      // 'tct' = Torn City Time (UTC) · 'local' = your device time
    menuPosition: 'last',   // 'first' | 'last' in the menu bar
    checkUpdates: true,
    debug: false,
    updated: 0
  };


  // ---------- helpers ----------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function readJSON(k, fallback) {
    try { const v = JSON.parse(localStorage.getItem(k)); return v && typeof v === 'object' ? v : fallback; }
    catch (e) { return fallback; }
  }
  function writeJSON(k, v) {
    try { localStorage.setItem(k, JSON.stringify(v)); return true; }
    catch (e) { console.warn('[Fat Frog Hub] could not save', e); return false; }
  }
  const log = (...a) => { if (state.debug) console.log('[Fat Frog Hub]', ...a); };
  const tail = (k) => (k ? String(k).slice(-4) : '');

  // One-off move from the pre-branding test version (Torn Script Hub 0.1.0).
  if (!localStorage.getItem(STORE) && localStorage.getItem('tornhub:v1')) {
    const old = readJSON('tornhub:v1', {});
    delete old.keyInfo;
    writeJSON(STORE, old);
    ['tornhub:v1', 'tornhub:scripts'].forEach((k) => localStorage.removeItem(k));
  }

  let state = Object.assign({}, DEFAULTS, readJSON(STORE, {}));
  delete state.accent; // accent colour removed: the hub always uses Fat Frog green
  let seen = readJSON(SEEN, {});
  let latest = readJSON(LATEST, { checked: 0, scripts: {}, error: '' });
  const live = new Map();

  const activeKey = () => state.apiKey || (IS_PDA ? PDA_KEY : '');
  const keySource = () => (state.apiKey ? 'manual' : IS_PDA ? 'pda' : 'none');
  const currentInfo = () => (state.keyInfo && state.keyInfo.tail === tail(activeKey()) ? state.keyInfo : null);

  function publicView() {
    const view = Object.assign({}, state);
    delete view.apiKey;
    view.hasKey = !!activeKey();
    view.keySource = keySource();
    view.keyLevel = currentInfo() ? LEVEL_NAMES[currentInfo().rank] || 'Custom' : '';
    return view;
  }

  function save(patch) {
    Object.assign(state, patch, { updated: Date.now() });
    writeJSON(STORE, state);
    applyAccent();
    document.dispatchEvent(new CustomEvent(EV + 'changed', { detail: JSON.stringify(publicView()) }));
    updateAlert();
    log('saved', Object.keys(patch));
  }

  // ---------- formatting (shared with scripts) ----------
  function compactNumber(n) {
    const a = Math.abs(n);
    for (const [v, s] of [[1e12, 't'], [1e9, 'b'], [1e6, 'm'], [1e3, 'k']]) {
      if (a >= v) {
        const x = n / v;
        return parseFloat(x.toFixed(Math.abs(x) >= 100 ? 0 : Math.abs(x) >= 10 ? 1 : 2)) + s;
      }
    }
    return String(Math.round(n));
  }
  const format = {
    number: (n) => (state.numberFormat === 'compact' ? compactNumber(Number(n) || 0) : (Number(n) || 0).toLocaleString('en-US')),
    money: (n) => { const v = Number(n) || 0; return (v < 0 ? '-$' : '$') + format.number(Math.abs(v)); },
    time: (ts) => {
      const d = new Date(Number(ts) * 1000);
      return state.timeFormat === 'local' ? d.toLocaleTimeString() : d.toISOString().slice(11, 19) + ' TCT';
    },
    dateTime: (ts) => {
      const d = new Date(Number(ts) * 1000);
      return state.timeFormat === 'local' ? d.toLocaleString() : d.toISOString().slice(0, 16).replace('T', ' ') + ' TCT';
    }
  };

  // ---------- API key check (api.torn.com only) ----------
  function rankFromType(type) {
    const t = String(type || '').toLowerCase();
    if (t.includes('full')) return 4;
    if (t.includes('limited')) return 3;
    if (t.includes('minimal')) return 2;
    if (t.includes('public')) return 1;
    return 0; // Custom
  }
  async function testKey(key) {
    const q = 'key=' + encodeURIComponent(key) + '&comment=FatFrogHub';
    const get = (path) => fetch('https://api.torn.com/v2' + path + '?' + q).then((r) => r.json());
    const [info, basic] = await Promise.all([get('/key/info'), get('/user/basic')]);
    const err = (info && info.error) || (basic && basic.error);
    if (err) throw new Error(err.error || 'The API rejected this key');
    const i = (info && info.info) || {};
    const access = i.access || {};
    const profile = (basic && basic.profile) || {};
    const type = access.type || '';
    const rank = rankFromType(type);
    const selections = {};
    if (i.selections && typeof i.selections === 'object') {
      Object.keys(i.selections).forEach((cat) => { if (Array.isArray(i.selections[cat])) selections[cat] = i.selections[cat].map(String); });
    }
    return {
      name: profile.name || 'Unknown',
      id: profile.id || '',
      access: type || 'Unknown',
      rank,
      custom: rank === 0,
      selections,
      tail: tail(key),
      checked: Date.now()
    };
  }

  async function backgroundCheck() {
    const key = activeKey();
    if (!key) return;
    const info = currentInfo();
    if (info && Date.now() - info.checked < RECHECK_MS) return;
    try {
      const fresh = await testKey(key);
      save({ keyInfo: fresh, keyError: '' });
      log('key re-checked', fresh.access);
    } catch (e) {
      save({ keyError: String(e.message || e) });
      log('key check failed', e);
    }
  }

  localStorage.removeItem('fatfrog:hub:factions'); // left over from v0.7.0, no longer used

  // ---------- update check (GitHub, read-only) ----------
  function cmpVer(a, b) {
    const pa = String(a || '0').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
    const pb = String(b || '0').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
      const d = (pa[i] || 0) - (pb[i] || 0);
      if (d) return d > 0 ? 1 : -1;
    }
    return 0;
  }
  const safeInstall = (u) => (typeof u === 'string' && /^https:\/\/(greasyfork\.org|update\.greasyfork\.org|github\.com|raw\.githubusercontent\.com)\//.test(u) ? u : '');

  async function checkUpdates(force) {
    if (!force && (!state.checkUpdates || Date.now() - (latest.checked || 0) < UPDATE_MS)) return;
    try {
      const r = await fetch(MANIFEST_URL, { cache: 'no-store' });
      if (!r.ok) throw new Error('version list not found (' + r.status + ')');
      const data = await r.json();
      const scripts = {};
      const src = (data && data.scripts) || {};
      Object.keys(src).slice(0, 100).forEach((id) => {
        const e = src[id] || {};
        if (typeof e.version !== 'string') return;
        // Only public scripts are ever listed. Private (faction-only) and invite-only scripts must
        // never be in this file; they connect to the hub once installed. This check is a safety
        // net in case one is added by mistake.
        if (e.visibility && e.visibility !== 'public') return;
        scripts[String(id).slice(0, 60)] = {
          version: e.version.slice(0, 20),
          name: String(e.name || id).slice(0, 80),
          install: safeInstall(e.install),
          notes: String(e.notes || '').slice(0, 200),
          description: String(e.description || '').slice(0, 140),
          icon: String(e.icon || '').slice(0, 20)
        };
      });
      latest = { checked: Date.now(), scripts, error: '' };
    } catch (e) {
      latest = Object.assign({}, latest, { checked: Date.now(), error: String(e.message || e) });
    }
    writeJSON(LATEST, latest);
    log('update check', latest);
    updateAlert();
    if (isOpen() && !page) renderModal();
  }

  // Newer version listed on GitHub for this script id, or null.
  function updateFor(id, current) {
    const l = latest.scripts && latest.scripts[id];
    return l && current && cmpVer(l.version, current) > 0 ? l : null;
  }
  function updatesCount() {
    let n = updateFor(HUB_ID, VERSION) ? 1 : 0;
    Object.values(seen).forEach((s) => { if (updateFor(s.id, s.version)) n++; });
    return n;
  }

  // ---------- script registry + key requirements ----------
  function parseDetail(e) {
    try { return typeof e.detail === 'string' ? JSON.parse(e.detail) : e.detail; } catch (_) { return null; }
  }
  function cleanSelections(sel) {
    const out = {};
    if (!sel || typeof sel !== 'object') return out;
    Object.keys(sel).slice(0, 10).forEach((cat) => {
      if (Array.isArray(sel[cat])) out[String(cat).slice(0, 20)] = sel[cat].slice(0, 40).map((s) => String(s).slice(0, 40));
    });
    return out;
  }

  document.addEventListener(EV + 'register', (e) => {
    const m = parseDetail(e);
    if (!m || typeof m.id !== 'string' || !m.id) return;
    const id = m.id.slice(0, 60);
    const access = String(m.access || '').toLowerCase();
    const entry = {
      id,
      name: String(m.name || id).slice(0, 80),
      version: String(m.version || '').slice(0, 20),
      hasSettings: !!m.hasSettings,
      access: LEVELS[access] ? access : '',
      selections: cleanSelections(m.selections),
      reason: String(m.reason || '').slice(0, 140),
      hasOwnKey: !!m.hasOwnKey,
      // Sent by the script itself, so private scripts are only known where they're installed.
      visibility: ['private', 'invite'].includes(m.visibility) ? m.visibility : 'public',
      audience: String(m.audience || '').slice(0, 40),
      icon: String(m.icon || '').slice(0, 20),
      iconPath: /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]{1,600}$/.test(m.iconPath || '') ? m.iconPath : '',
      tabs: (Array.isArray(m.tabs) ? m.tabs : []).slice(0, 8)
        .filter((t) => t && t.id != null)
        .map((t) => ({ id: String(t.id).slice(0, 30), label: String(t.label || t.id).slice(0, 30) }))
    };
    live.set(id, entry);
    seen[id] = Object.assign({}, entry, { lastSeen: Date.now() });
    writeJSON(SEEN, seen);
    log('registered', entry);
    updateAlert();
    if (isOpen() && !page) renderModal();
  });
  // Open the hub; scripts can ask for their own settings page: detail {id, tab}.
  document.addEventListener(EV + 'open', (e) => {
    const d = parseDetail(e) || {};
    openModal();
    if (d.id && seen[d.id]) openPage(String(d.id), d.tab ? String(d.tab) : '');
  });

  // What does this script need, and does the hub key cover it?
  function evaluate(s) {
    const need = LEVELS[s.access] || 0;
    if (!need) return { status: 'ok', need };
    if (s.hasOwnKey) return { status: 'own', need };
    if (!activeKey()) return { status: 'nokey', need };
    const info = currentInfo();
    if (!info) return { status: state.keyError ? 'bad' : 'unknown', need };
    if (info.custom) {
      const cats = Object.keys(s.selections || {});
      if (!cats.length) return { status: 'unknown', need };
      const missing = [];
      cats.forEach((c) => (s.selections[c] || []).forEach((sel) => {
        if (!(info.selections[c] || []).includes(sel)) missing.push(c + '.' + sel);
      }));
      return missing.length ? { status: 'low', need, missing } : { status: 'ok', need };
    }
    return info.rank >= need ? { status: 'ok', need } : { status: 'low', need };
  }

  // Highest level needed by connected scripts that rely on the hub key.
  function recommendation() {
    let need = 0; const by = [];
    Object.values(seen).forEach((s) => {
      const n = LEVELS[s.access] || 0;
      if (!n || s.hasOwnKey) return;
      if (n > need) { need = n; by.length = 0; }
      if (n === need) by.push(s.name);
    });
    return { need, by };
  }

  function problems() {
    const out = [];
    if (activeKey() && state.keyError && !currentInfo()) out.push({ name: '', text: 'Your shared API key is not working: ' + state.keyError });
    Object.values(seen).forEach((s) => {
      const ev = evaluate(s);
      if (ev.status === 'low') {
        const have = currentInfo() ? currentInfo().access : 'your key';
        out.push({ name: s.name, text: ev.missing
          ? `${s.name} needs ${ev.missing.join(', ')}, which your custom key doesn't include.`
          : `${s.name} needs a ${LEVEL_NAMES[ev.need]} key. Yours is ${have}.` });
      } else if (ev.status === 'nokey') {
        out.push({ name: s.name, text: `${s.name} needs a ${LEVEL_NAMES[ev.need]} key, and no key is set.` });
      }
    });
    return out;
  }

  // Keep in step with changes made in another tab.
  window.addEventListener('storage', (e) => {
    if (e.key === STORE) { state = Object.assign({}, DEFAULTS, readJSON(STORE, {})); applyAccent(); ensureLauncher(); updateAlert(); if (isOpen() && !page) renderModal(); }
    if (e.key === LATEST) { latest = readJSON(LATEST, latest); markLauncher(); if (isOpen() && !page) renderModal(); }
    if (e.key === SEEN) { seen = readJSON(SEEN, {}); updateAlert(); if (isOpen() && !page) renderModal(); }
  });

  // ---------- styles ----------
  // Fat Frog bright green, the brand colour on dark backgrounds (fixed, not a setting).
  function applyAccent() { document.documentElement.style.setProperty('--ffh-accent', '#4CC261'); }
  // Fat Frog settings style kit, the same rules as in the client code, but scoped to the hub
  // so they win over the hub's own style shield. A script's settings look the same in the
  // hub and in its own pop-up. (Keep in step with KIT_CSS in fat-frog-hub-client.js.)
  const KIT_CSS = `
#${NS}-modal .ffs{font:13px/1.45 Arial,sans-serif;color:#ddd;text-align:left}
#${NS}-modal .ffs *{box-sizing:border-box;margin:0;padding:0;line-height:inherit;letter-spacing:normal;text-transform:none;font-family:inherit;float:none}
#${NS}-modal .ffs{display:flex;flex-direction:column;gap:8px}
#${NS}-modal .ffs .ffs-group{color:#4CC261;font-size:11px;font-weight:bold;text-transform:uppercase;letter-spacing:.07em;line-height:1;margin-top:8px}
#${NS}-modal .ffs .ffs-group:first-child{margin-top:0}
#${NS}-modal .ffs .ffs-row{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:32px;flex-wrap:wrap}
#${NS}-modal .ffs .ffs-row>.ffs-label{flex:1 1 140px;color:#ccc;display:flex;flex-direction:column;gap:1px}
#${NS}-modal .ffs .ffs-row>.ffs-ctl{display:flex;align-items:center;gap:6px;margin-left:auto;flex:none}
#${NS}-modal .ffs .ffs-hint,#${NS}-modal .ffs .ffs-note{color:#888;font-size:12px}
#${NS}-modal .ffs .ffs-input,#${NS}-modal .ffs .ffs-select{height:32px;background:#111;color:#eee;border:1px solid #555;border-radius:5px;padding:0 8px;font-size:13px;max-width:100%}
#${NS}-modal .ffs .ffs-input[type=number]{width:76px}
#${NS}-modal .ffs .ffs-input.wide{width:200px}
#${NS}-modal .ffs .ffs-btn{display:inline-flex;align-items:center;justify-content:center;height:32px;padding:0 12px;background:#333;color:#eee;border:1px solid #555;border-radius:5px;cursor:pointer;font-size:12px;white-space:nowrap}
#${NS}-modal .ffs .ffs-btn.primary{background:#4CC261;border-color:#4CC261;color:#10241A;font-weight:bold}
#${NS}-modal .ffs .ffs-switch{position:relative;width:40px;height:24px;border-radius:12px;border:0;background:#555;cursor:pointer;flex:none}
#${NS}-modal .ffs .ffs-switch::after{content:'';position:absolute;top:3px;left:3px;width:18px;height:18px;border-radius:50%;background:#fff;transition:left .15s}
#${NS}-modal .ffs .ffs-switch.on{background:#4CC261}
#${NS}-modal .ffs .ffs-switch.on::after{left:19px}
#${NS}-modal .ffs .ffs-seg{display:inline-flex;border:1px solid #555;border-radius:5px;overflow:hidden}
#${NS}-modal .ffs .ffs-seg button{height:30px;padding:0 12px;background:#1b1b1b;color:#bbb;border:0;border-left:1px solid #555;cursor:pointer;font-size:12px}
#${NS}-modal .ffs .ffs-seg button:first-child{border-left:0}
#${NS}-modal .ffs .ffs-seg button.on{background:#4CC261;color:#10241A;font-weight:bold}
#${NS}-modal .ffs-tabs{display:flex;gap:4px;padding:8px 12px 0;background:#262626;border-bottom:1px solid #3a3a3a;overflow-x:auto;font:13px Arial,sans-serif}
#${NS}-modal .ffs-tabs button{margin:0;padding:8px 14px;background:none;border:0;border-bottom:2px solid transparent;color:#aaa;cursor:pointer;font:inherit;white-space:nowrap}
#${NS}-modal .ffs-tabs button.on{color:#fff;border-bottom-color:#4CC261;font-weight:bold}
`;
  function injectKit() {
    if (document.getElementById(NS + '-kit-css')) return;
    const st = document.createElement('style');
    st.id = NS + '-kit-css';
    st.textContent = KIT_CSS;
    document.head.appendChild(st);
  }

  function injectCSS() {
    const css = document.createElement('style');
    css.id = NS + '-css';
    css.textContent = `
      #${NS}-overlay{position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.6);display:flex;align-items:flex-start;justify-content:center;padding-top:6vh}
      #${NS}-modal{width:min(520px,94vw);max-height:86vh;overflow:auto;background:#222;color:#ddd;border:1px solid #444;border-top:3px solid var(--ffh-accent);border-radius:8px;font:13px/1.45 Arial,sans-serif;box-shadow:0 8px 30px rgba(0,0,0,.6);text-align:left}
      /* Shield the hub from Torn's page styles (headings, tables, inputs), then space it ourselves. */
      #${NS}-modal *{box-sizing:border-box;margin:0;padding:0;line-height:inherit;letter-spacing:normal;text-transform:none;font-family:inherit;float:none;min-height:0}
      #${NS}-modal .${NS}-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;background:#2c2c2c;border-bottom:1px solid #3a3a3a;position:sticky;top:0;z-index:1}
      #${NS}-modal .${NS}-head .t{display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0}
      #${NS}-modal .${NS}-head .t svg{flex:none}
      #${NS}-modal .${NS}-head b{font-size:17px;color:#fff;line-height:1.2}
      #${NS}-modal .${NS}-head small{color:#888;font-size:12px}
      #${NS}-modal .${NS}-back{background:none;border:0;color:#ccc;font-size:26px;line-height:1;cursor:pointer;padding:0 6px 2px 0;flex:none}
      #${NS}-modal .${NS}-page{padding:14px}
      #${NS}-modal .ffs-tabs{position:sticky;top:57px;z-index:1}
      #${NS}-modal .${NS}-x{background:none;border:0;color:#aaa;font-size:24px;line-height:1;cursor:pointer;padding:4px 6px;flex:none}
      #${NS}-modal .${NS}-sec{display:flex;flex-direction:column;gap:10px;padding:14px;border-bottom:1px solid #333}
      #${NS}-modal .${NS}-sec:last-child{border-bottom:0}
      #${NS}-modal .${NS}-h{color:var(--ffh-accent);font-size:12px;font-weight:bold;text-transform:uppercase;letter-spacing:.07em;line-height:1}
      #${NS}-modal .${NS}-row{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
      #${NS}-modal .${NS}-row.set{justify-content:space-between;min-height:32px}
      #${NS}-modal .${NS}-row.set>label{flex:1 1 150px;color:#ccc}
      #${NS}-modal .${NS}-row.set>.ctl{display:flex;gap:8px;align-items:center;flex:none;margin-left:auto}
      #${NS}-modal .${NS}-list{display:flex;flex-direction:column;gap:6px}
      #${NS}-modal .${NS}-in{flex:1 1 180px;min-width:0;height:34px;background:#111;color:#eee;border:1px solid #555;border-radius:5px;padding:0 10px;font:13px monospace}
      #${NS}-modal .${NS}-sel{height:32px;background:#111;color:#eee;border:1px solid #555;border-radius:5px;padding:0 8px;font-size:13px;max-width:100%}
      #${NS}-modal input[type=checkbox]{width:20px;height:20px;accent-color:var(--ffh-accent);cursor:pointer}
      #${NS}-modal .${NS}-btn{display:inline-flex;align-items:center;justify-content:center;height:32px;padding:0 12px;background:#333;color:#eee;border:1px solid #555;border-radius:5px;cursor:pointer;font-size:12px;text-decoration:none;white-space:nowrap}
      #${NS}-modal .${NS}-btn.sm{height:26px;padding:0 9px;font-size:11px}
      #${NS}-modal .${NS}-btn.primary{background:var(--ffh-accent);border-color:var(--ffh-accent);color:#10241A;font-weight:bold}
      #${NS}-modal .${NS}-btn:disabled{opacity:.5;cursor:default}
      #${NS}-modal .${NS}-status{color:#aaa;font-size:12px}
      #${NS}-modal .${NS}-status:empty{display:none}
      #${NS}-modal .${NS}-status.ok{color:#8ce99a}#${NS}-modal .${NS}-status.err{color:#ff8787}
      #${NS}-modal .${NS}-need{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border-radius:0;background:#2a2a2a;border-left:3px solid var(--ffh-accent);font-size:12px}
      #${NS}-modal .${NS}-need.warn{border-left-color:#f59f00;background:#2e2717}
      #${NS}-modal .${NS}-tos{display:grid;grid-template-columns:auto 1fr;border:1px solid #3a3a3a;border-radius:5px;overflow:hidden;font-size:11px}
      #${NS}-modal .${NS}-tos>div{padding:5px 8px;border-top:1px solid #333}
      #${NS}-modal .${NS}-tos>div:nth-child(-n+2){border-top:0}
      #${NS}-modal .${NS}-tos>.k{color:#999;background:#262626;white-space:nowrap}
      #${NS}-modal .${NS}-tos>.v{color:#ccc}
      @media (max-width:420px){#${NS}-modal .${NS}-tos{grid-template-columns:1fr}#${NS}-modal .${NS}-tos>.k{border-top:1px solid #333;padding-bottom:0;background:none}#${NS}-modal .${NS}-tos>.v{border-top:0;padding-top:1px}#${NS}-modal .${NS}-tos>div:first-child{border-top:0}}
      #${NS}-modal .${NS}-script{display:flex;align-items:center;gap:8px;padding:10px;background:#272727;border:1px solid #333;border-radius:6px;flex-wrap:wrap}
      #${NS}-modal .${NS}-script .n{flex:1 1 170px;min-width:0;display:flex;flex-direction:column;gap:2px}
      #${NS}-modal .${NS}-script .n b{color:#eee;font-size:13px}
      #${NS}-modal .${NS}-script .tags{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
      #${NS}-modal .${NS}-dot{width:8px;height:8px;border-radius:50%;background:#555;flex:none;align-self:center}
      #${NS}-modal .${NS}-script .${NS}-frog{flex:none;align-self:center}
      #${NS}-modal .${NS}-script.dim{background:#242424}
      #${NS}-modal .${NS}-tag.priv{background:#2f2547;color:#c8b6ff}
      #${NS}-modal .${NS}-tag.inv{background:#3a3220;color:#ffd43b}
      #${NS}-modal details.${NS}-more>summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:8px;padding:10px;background:#262626;border:1px solid #333;border-radius:6px;color:#eee}
      #${NS}-modal details.${NS}-more>summary::-webkit-details-marker{display:none}
      #${NS}-modal details.${NS}-more>summary::after{content:'';margin-left:auto;margin-right:4px;width:7px;height:7px;border-right:2px solid #aaa;border-bottom:2px solid #aaa;transform:rotate(45deg)}
      #${NS}-modal details.${NS}-more[open]>summary::after{transform:rotate(-135deg)}
      #${NS}-modal details.${NS}-more>.${NS}-list{margin-top:6px}
      #${NS}-modal .${NS}-dot.on{background:#8ce99a}
      #${NS}-modal .${NS}-tag{font-size:11px;line-height:18px;padding:0 8px;border-radius:9px;background:#333;color:#bbb;white-space:nowrap}
      #${NS}-modal .${NS}-tag.ok{background:#1f3a22;color:#8ce99a}#${NS}-modal .${NS}-tag.low{background:#4a1f1f;color:#ff8787}#${NS}-modal .${NS}-tag.unk{background:#3a3220;color:#ffd43b}
      #${NS}-modal .${NS}-muted{color:#888;font-size:12px}
      #${NS}-modal .${NS}-keyinfo{display:flex;flex-direction:column;gap:2px}
      #${NS}-modal .${NS}-sec.key{gap:8px}
      #${NS}-modal details.${NS}-terms>summary{cursor:pointer;list-style:none;display:flex;align-items:center;gap:8px}
      #${NS}-modal details.${NS}-terms>summary::-webkit-details-marker{display:none}
      #${NS}-modal details.${NS}-terms>summary::after{content:'';width:7px;height:7px;border-right:2px solid currentColor;border-bottom:2px solid currentColor;transform:rotate(-45deg);margin-left:2px}
      #${NS}-modal details.${NS}-terms[open]>summary::after{transform:rotate(45deg) translate(-2px,-2px)}
      #${NS}-modal details.${NS}-terms:not([open]){gap:0}
      #${NS}-modal a{color:var(--ffh-accent)}
      #${NS}-modal .${NS}-ta{width:100%;height:72px;background:#111;color:#cfc;border:1px solid #555;border-radius:5px;padding:8px;font:11px monospace;resize:vertical}
      .${NS}-alertdot{position:absolute;top:2px;right:2px;width:8px;height:8px;border-radius:50%;background:#ff6b6b;box-shadow:0 0 0 2px #222}
      .${NS}-alertdot.upd{background:#4dabf7}
      .${NS}-upd{display:inline-block;font-size:11px;line-height:18px;padding:0 8px;border-radius:9px;background:#1c3550;color:#a5d8ff;text-decoration:none;white-space:nowrap}
      #${NS}-alert{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:6px 0 10px;padding:8px 10px;border-radius:5px;background:#3b2a12;border:1px solid #f59f00;color:#ffe8b3;font:12px Arial,sans-serif}
      #${NS}-alert .msg{flex:1 1 200px;min-width:0}
      #${NS}-alert .msg div+div{margin-top:2px}
      #${NS}-alert svg{color:var(--ffh-accent);flex:none}
    `;
    document.head.appendChild(css);
  }

  // ---------- Fat Frog marks (brand guide: 120 x 120 grid) ----------
  const BRAND = { frog: '#3BAA4F', deep: '#1E7A39', ink: '#10241A', mint: '#E7F2E6', bright: '#4CC261' };

  // The frog tile with eyes, shared by every Fat Frog mark.
  const FROG_TILE = `<circle cx="33" cy="30" r="18" fill="${BRAND.frog}"/><circle cx="87" cy="30" r="18" fill="${BRAND.frog}"/>
    <rect x="6" y="32" width="108" height="82" rx="26" fill="${BRAND.frog}"/>
    <circle cx="33" cy="28" r="10.5" fill="#fff"/><circle cx="87" cy="28" r="10.5" fill="#fff"/>
    <circle cx="35.5" cy="29.5" r="5.5" fill="${BRAND.ink}"/><circle cx="89.5" cy="29.5" r="5.5" fill="${BRAND.ink}"/>`;

  // Hub product symbol: a dashboard (one wide panel over two small ones). White line drawing
  // inside x 22–98, y 52–102, stroke 7, round caps and joins, no fill.
  const HUB_SYMBOL = `<g fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round">
    <rect x="26" y="56" width="68" height="17" rx="6"/><rect x="26" y="81" width="29" height="17" rx="6"/><rect x="65" y="81" width="29" height="17" rx="6"/></g>`;

  // Product symbols for script frog icons (white line drawings, 120 x 120 grid, stroke 7).
  // A script names one with `icon`, or sends its own drawing as `iconPath` (path data only).
  const SYMBOLS = {
    hub: '<rect x="26" y="56" width="68" height="17" rx="6"/><rect x="26" y="81" width="29" height="17" rx="6"/><rect x="65" y="81" width="29" height="17" rx="6"/>',
    attack: '<circle cx="60" cy="77" r="18"/><path d="M60 52V62M60 92V102M35 77H45M75 77H85"/>',
    racing: '<path d="M36 100V56"/><path d="M36 58H86L76 70L86 82H36"/>',
    folders: '<path d="M28 63a6 6 0 0 1 6-6h15l7 7h30a6 6 0 0 1 6 6v24a6 6 0 0 1-6 6H34a6 6 0 0 1-6-6Z"/>',
    stock: '<path d="M28 96L48 76L62 86L90 58"/><path d="M74 58H90V74"/>',
    checklist: '<path d="M30 63l6 6 10-10M58 64H90M30 88l6 6 10-10M58 89H90"/>',
    tag: '<path d="M34 57H58L90 89L72 101L34 81Z"/><circle cx="48" cy="70" r="3"/>',
    coin: '<circle cx="60" cy="78" r="21"/><path d="M60 66V90M52 72H64a5 5 0 0 1 0 10H56a5 5 0 0 0 0 10H68"/>',
    gear: '<circle cx="60" cy="78" r="9"/><path d="M60 56V62M60 94V100M38 78H44M76 78H82M44 62L48 66M72 90L76 94M44 94L48 90M72 66L76 62"/>'
  };
  // Script frog: the brand tile with the script's symbol, or the brand smile if it has none.
  function frogIcon(entry, size) {
    const sym = entry && (entry.iconPath ? `<path d="${entry.iconPath}"/>` : SYMBOLS[entry.icon]);
    const inner = sym
      ? `<g fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" stroke-linejoin="round">${sym}</g>`
      : `<path d="M38 74 Q60 94 82 74" fill="none" stroke="${BRAND.ink}" stroke-width="6.5" stroke-linecap="round"/>`;
    return `<svg class="${NS}-frog" viewBox="0 0 120 120" width="${size}" height="${size}" aria-hidden="true">${FROG_TILE}${inner}</svg>`;
  }

  const hubMark = (size) => `<svg class="${NS}-mark" viewBox="0 0 120 120" width="${size}" height="${size}" aria-hidden="true">${FROG_TILE}${HUB_SYMBOL}</svg>`;
  const ICON = hubMark(22);

  // One-colour version for Torn's menu: the brand frog (tile and eyes as one shape) with the
  // pupils and the smile cut out. Drawn inside Torn's own <svg>, so normally it takes Torn's
  // gradient fill and filter exactly like the native buttons. For alerts the hub swaps in its
  // own red (key problem) or blue (update) gradient. Ids are unique per copy.
  let maskSeq = 0;
  function menuGlyph() {
    const id = NS + '-g' + (++maskSeq);
    return `<defs>
      <mask id="${id}-m" maskUnits="userSpaceOnUse" x="0" y="0" width="120" height="120">
        <g fill="#fff"><circle cx="33" cy="30" r="18"/><circle cx="87" cy="30" r="18"/><rect x="6" y="32" width="108" height="82" rx="26"/></g>
        <g fill="#000"><circle cx="35.5" cy="29.5" r="7.5"/><circle cx="89.5" cy="29.5" r="7.5"/></g>
        <path d="M38 74 Q60 94 82 74" fill="none" stroke="#000" stroke-width="9" stroke-linecap="round"/></mask>
      <linearGradient id="${id}-bad" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ff9e9e"/><stop offset="1" stop-color="#d9363e"/></linearGradient>
      <linearGradient id="${id}-update" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#a5d8ff"/><stop offset="1" stop-color="#1c7ed6"/></linearGradient>
      </defs><path data-ffh-glyph="${id}" d="M0 0H120V120H0Z" mask="url(#${id}-m)"/>`;
  }

  // ---------- launcher (menu item) ----------
  const BTN_ID = NS + '-menu-btn';

  // The menu button is built from scratch. Torn's style names are auto-generated and change
  // when Torn updates, so they're read from the page: for each part of a button (wrapper, link,
  // icon holder, label) the hub uses only the classes that EVERY Torn button shares. Alert,
  // badge and current-page styling only ever sits on some buttons, so it can never come along.
  const shared = (els) => {
    const list = els.filter(Boolean);
    return list.length ? [...list[0].classList].filter((c) => list.every((e) => e.classList.contains(c))) : [];
  };
  function mostCommon(vals) {
    const counts = new Map();
    vals.filter((v) => v).forEach((v) => counts.set(v, (counts.get(v) || 0) + 1));
    let best = null, max = 0;
    // On a tie, prefer a value that doesn't look like an alert or current-page state.
    const stateLike = (v) => /green|blue|red|active|alert|notif|hover|selected/i.test(v);
    counts.forEach((c, v) => { if (c > max || (c === max && best && stateLike(best) && !stateLike(v))) { max = c; best = v; } });
    return best;
  }
  // One Torn button split into parts: wrappers from the button down to its link, wrappers from
  // the link down to the icon <svg>, the <svg> and the label (text with letters, so not a badge).
  function partsOf(btn) {
    const a = btn.tagName === 'A' ? btn : btn.querySelector('a');
    if (!a) return null;
    const outer = [];
    for (let n = a; n !== btn; ) { n = n.parentElement; if (!n) return null; outer.unshift(n); }
    const svg = a.querySelector('svg');
    const inner = [];
    if (svg) for (let n = svg.parentElement; n && n !== a; n = n.parentElement) inner.unshift(n);
    const label = a.querySelector('[class*="linkName"]') ||
      [...a.children].reverse().find((c) => c.tagName.toLowerCase() !== 'svg' && !c.querySelector('svg') && /[a-z]/i.test(c.textContent || ''));
    return { a, outer, inner, svg, label };
  }

  function buildMenuItem(buttons) {
    const parts = buttons.map(partsOf).filter(Boolean);
    if (!parts.length) return null;
    const ref = parts.find((p) => p.svg && p.label) || parts[0];
    const same = parts.filter((p) => p.outer.length === ref.outer.length && p.inner.length === ref.inner.length);
    const make = (tag, classes) => { const e = document.createElement(tag); classes.forEach((c) => e.classList.add(c)); return e; };

    let root = null, holder = null;
    ref.outer.forEach((el, i) => {
      const e = make(el.tagName, shared(same.map((p) => p.outer[i])));
      if (!root) root = e; else holder.appendChild(e);
      holder = e;
    });
    const a = make('a', shared(same.map((p) => p.a)));
    if (holder) holder.appendChild(a); else root = a;
    a.setAttribute('href', '#');
    a.setAttribute('aria-label', 'Fat Frog Hub');
    a.style.position = 'relative';

    let iconHolder = a;
    ref.inner.forEach((el, i) => {
      const e = make(el.tagName, shared(same.map((p) => p.inner[i])));
      iconHolder.appendChild(e);
      iconHolder = e;
    });

    // Icon: Torn's normal icon size, gradient and shading, with the frog drawn inside.
    const svgs = same.map((p) => p.svg).filter(Boolean);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    ['width', 'height', 'fill', 'filter'].forEach((k) => { const v = mostCommon(svgs.map((x) => x.getAttribute(k))); if (v) svg.setAttribute(k, v); });
    if (!svg.getAttribute('width')) { svg.setAttribute('width', '20'); svg.setAttribute('height', '20'); }
    shared(svgs).forEach((c) => svg.classList.add(c));
    svg.classList.add(NS + '-icon-menu');
    svg.setAttribute('viewBox', '0 0 120 120');
    svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
    svg.setAttribute('aria-hidden', 'true');
    svg.innerHTML = menuGlyph();
    const glyph = svg.querySelector('path[data-ffh-glyph]');
    const shapes = svgs.map((x) => x.querySelector('[fill],[filter]')).filter(Boolean);
    if (!svg.getAttribute('fill')) glyph.setAttribute('fill', mostCommon(shapes.map((x) => x.getAttribute('fill'))) || 'currentColor');
    if (!svg.getAttribute('filter')) { const f = mostCommon(shapes.map((x) => x.getAttribute('filter'))); if (f) glyph.setAttribute('filter', f); }
    iconHolder.appendChild(svg);

    const label = make(ref.label ? ref.label.tagName : 'span', shared(same.map((p) => p.label)));
    label.textContent = 'Fat Frog';
    a.appendChild(label);

    root.id = BTN_ID;
    root.dataset.fatfrogHub = 'menu'; // marker other scripts (e.g. MMF) can look for
    root.title = 'Fat Frog Hub';
    root.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openModal(); }, true);
    return root;
  }

  function findMenu() {
    // Mobile top bar (Torn app, Torn PDA, mobile browsers): Swiper strip of buttons.
    const wrap = document.querySelector('#sidebar .swiper-wrapper');
    if (wrap && wrap.offsetParent !== null) {
      const all = [...wrap.querySelectorAll('.swiper-slide')].filter((c) => c.id !== BTN_ID);
      const torn = all.filter((c) => c.querySelector(':scope > [id^="nav-"]')); // Torn's own, not other scripts'
      const buttons = torn.length ? torn : all;
      if (buttons.length) return { container: wrap, buttons, mobile: true };
    }
    // Desktop sidebar: list of area links.
    const d = [...document.querySelectorAll('#sidebar [class*="area-desktop___"]')].filter((n) => n.id !== BTN_ID && n.offsetParent !== null);
    if (d.length) return { container: d[0].parentElement, buttons: d, mobile: false };
    // Mobile fly-out sidebar: area links outside the top bar strip.
    const f = [...document.querySelectorAll('#sidebar [class*="area-mobile___"]')].filter((n) => !n.closest('.swiper-wrapper') && n.offsetParent !== null);
    if (f.length) return { container: f[0].parentElement, buttons: f, mobile: false };
    return null;
  }

  function ensureMenuButton() {
    const existing = document.getElementById(BTN_ID);
    // Already on the page: leave it where it is. Another script (e.g. Mobile Menu Folders)
    // may have moved it into a folder, and we must not pull it back out.
    if (existing && existing.isConnected) return true;
    const menu = findMenu();
    if (!menu) return false;
    const el = buildMenuItem(menu.buttons);
    if (!el) return false;
    if (state.menuPosition === 'first') menu.container.insertBefore(el, menu.container.firstChild);
    else menu.container.appendChild(el);
    // Let Swiper re-measure so the new item can be swiped to (local layout event only).
    if (menu.mobile) setTimeout(() => window.dispatchEvent(new Event('resize')), 50);
    log('menu button placed', menu.mobile ? 'mobile bar' : 'desktop sidebar');
    return true;
  }

  // The hub always lives in Torn's menu (no floating button).
  function ensureLauncher() {
    ensureMenuButton();
    markLauncher();
  }

  let lastKind = null;
  function hubStatus() {
    const kind = problems().length ? 'bad' : updatesCount() ? 'update' : '';
    return { alert: kind, colour: kind === 'bad' ? '#ff6b6b' : kind === 'update' ? '#4dabf7' : '', problems: problems().length, updates: updatesCount() };
  }

  // Key problem = red, update available = blue. The menu frog itself changes colour, like
  // Torn's own alert buttons.
  function markLauncher() {
    const kind = problems().length ? 'bad' : updatesCount() ? 'update' : '';
    const btn = document.getElementById(BTN_ID);
    if (btn) {
      btn.querySelectorAll('path[data-ffh-glyph]').forEach((p) => {
        p.style.fill = kind ? `url(#${p.dataset.ffhGlyph}-${kind})` : '';
      });
      btn.title = kind === 'bad' ? 'Fat Frog Hub needs attention' : kind === 'update' ? 'Fat Frog update available' : 'Fat Frog Hub';
      // For other scripts (e.g. Mobile Menu Folders): data-fatfrog-alert="bad" | "update", absent when fine.
      if (kind) btn.setAttribute('data-fatfrog-alert', kind); else btn.removeAttribute('data-fatfrog-alert');
    }
    if (kind !== lastKind) {
      lastKind = kind;
      document.dispatchEvent(new CustomEvent(EV + 'status', { detail: JSON.stringify(hubStatus()) }));
    }
  }

  // ---------- alert bar ----------
  function alertHidden(sig) {
    const a = readJSON(ALERT, {});
    return a.sig === sig && a.until > Date.now();
  }
  function updateAlert() {
    markLauncher();
    const list = problems();
    const sig = list.map((p) => p.text).join('|');
    let bar = document.getElementById(NS + '-alert');
    if (!list.length || alertHidden(sig)) { if (bar) bar.remove(); return; }
    const host = document.querySelector('#mainContainer .content-wrapper') || document.querySelector('.content-wrapper');
    if (!host) return;
    if (bar && bar.dataset.sig === sig && bar.parentElement === host) return;
    if (bar) bar.remove();
    bar = document.createElement('div');
    bar.id = NS + '-alert';
    bar.dataset.sig = sig;
    bar.innerHTML = `${ICON}<div class="msg"><b>Fat Frog Hub:</b> ${list.map((p) => `<div>${esc(p.text)}</div>`).join('')}</div>
      <button class="${NS}-btn primary" data-act="open">Open hub</button>
      <button class="${NS}-btn" data-act="hide">Hide for a day</button>`;
    bar.querySelector('[data-act="open"]').addEventListener('click', openModal);
    bar.querySelector('[data-act="hide"]').addEventListener('click', () => {
      writeJSON(ALERT, { sig, until: Date.now() + 24 * 60 * 60 * 1000 });
      bar.remove();
    });
    host.insertBefore(bar, host.firstChild);
  }

  // ---------- modal ----------
  const isOpen = () => !!document.getElementById(NS + '-overlay');
  let page = null;    // { id, tab } while a script's settings page is showing
  let mountSeq = 0;

  function openModal() {
    if (isOpen()) return;
    const ov = document.createElement('div');
    ov.id = NS + '-overlay';
    ov.innerHTML = `<div id="${NS}-modal" role="dialog" aria-label="Fat Frog Hub"></div>`;
    ov.addEventListener('click', (e) => { if (e.target === ov) closeModal(); });
    document.body.appendChild(ov);
    document.addEventListener('keydown', onKey);
    renderModal();
  }
  function closeModal() {
    page = null;
    const ov = document.getElementById(NS + '-overlay');
    if (ov) ov.remove();
    document.removeEventListener('keydown', onKey);
  }
  function onKey(e) {
    if (e.key !== 'Escape') return;
    if (page) { page = null; renderModal(); } else closeModal();
  }

  function keyStatusText() {
    const src = keySource();
    if (src === 'none') return 'No key set. Scripts that need one will use their own key, if they have one.';
    const info = currentInfo();
    const who = info ? ` · ${esc(info.name)} [${esc(info.id)}] · ${esc(info.access)}` : state.keyError ? ` · not working: ${esc(state.keyError)}` : ' · not checked yet';
    return (src === 'pda' ? 'Using your Torn PDA key' : 'Shared key saved') + who;
  }

  function needBox() {
    const rec = recommendation();
    if (!rec.need) return `<div class="${NS}-need"><div>None of your connected scripts has said what key it needs yet. A <b>Limited</b> key covers most scripts.</div></div>`;
    const info = currentInfo();
    const short = info && !info.custom && info.rank < rec.need;
    return `<div class="${NS}-need${short ? ' warn' : ''}">
      <div>Your connected scripts need a <b>${LEVEL_NAMES[rec.need]}</b> key (${esc(rec.by.join(', '))}).
      ${short ? ` Your key is <b>${esc(info.access)}</b>, so make a new ${LEVEL_NAMES[rec.need]} key and paste it above.` : ''}
      ${info && info.custom ? ' You have a custom key, so each script is checked against the selections it lists.' : ''}</div>
      <div class="${NS}-row"><a class="${NS}-btn sm" href="${NEW_KEY_URL}" target="_blank" rel="noopener">Create a key on Torn</a></div>
    </div>`;
  }

  function hubUpdateHTML() {
    const u = updateFor(HUB_ID, VERSION);
    if (!u) return '';
    return u.install
      ? ` <a class="${NS}-upd" href="${esc(u.install)}" target="_blank" rel="noopener">Update to v${esc(u.version)}</a>`
      : ` <span class="${NS}-upd">v${esc(u.version)} available</span>`;
  }
  function scriptUpdateHTML(s) {
    const u = updateFor(s.id, s.version);
    if (!u) return '';
    return u.install
      ? `<a class="${NS}-upd" href="${esc(u.install)}" target="_blank" rel="noopener" title="${esc(u.notes)}">Update to v${esc(u.version)}</a>`
      : `<span class="${NS}-upd" title="${esc(u.notes)}">v${esc(u.version)} available</span>`;
  }
  function updateStatusText() {
    if (!latest.checked) return state.checkUpdates ? 'Not checked yet.' : 'Update checks are off.';
    const when = new Date(latest.checked).toLocaleString();
    if (latest.error) {
      const why = /failed to fetch|networkerror|load failed/i.test(latest.error) ? "couldn't reach GitHub" : esc(latest.error);
      return `Last check ${esc(when)}: ${why}. The hub will try again tomorrow.`;
    }
    const n = updatesCount();
    return `Last checked ${esc(when)}. ` + (n ? `${n} update${n > 1 ? 's' : ''} available.` : 'Everything is up to date.');
  }

  // A connected script's settings, shown as a page inside the hub. The hub draws the frame
  // (back arrow, name, tabs); the script draws each tab's content into the page.
  function openPage(id, tab) {
    const s = seen[id];
    if (!s) return;
    const tabs = s.tabs && s.tabs.length ? s.tabs : [{ id: 'main', label: 'Settings' }];
    page = { id, tab: (tabs.find((t) => t.id === tab) || tabs[0]).id };
    renderPage();
  }
  function renderPage() {
    const m = document.getElementById(NS + '-modal');
    if (!m || !page) return;
    const s = seen[page.id] || { name: page.id, tabs: [] };
    const tabs = s.tabs && s.tabs.length ? s.tabs : [{ id: 'main', label: 'Settings' }];
    const mount = NS + '-page-' + (++mountSeq);
    m.innerHTML = `
      <div class="${NS}-head"><div class="t"><button class="${NS}-back" data-act="back" aria-label="Back to the hub">‹</button>
        <b>${esc(s.name)}</b><small>${esc(s.version ? 'v' + s.version : '')}</small></div>
        <button class="${NS}-x" data-act="close" aria-label="Close">×</button></div>
      ${tabs.length > 1 ? `<div class="ffs-tabs">${tabs.map((t) => `<button type="button" data-tab="${esc(t.id)}"${t.id === page.tab ? ' class="on"' : ''}>${esc(t.label)}</button>`).join('')}</div>` : ''}
      <div class="${NS}-page" id="${mount}"></div>`;
    m.querySelector('[data-act="back"]').addEventListener('click', () => { page = null; renderModal(); });
    m.querySelector('[data-act="close"]').addEventListener('click', closeModal);
    m.querySelectorAll('.ffs-tabs [data-tab]').forEach((b) => b.addEventListener('click', () => { page.tab = b.dataset.tab; renderPage(); }));
    m.scrollTop = 0;
    if (!live.has(page.id)) {
      m.querySelector('#' + mount).innerHTML = `<div class="${NS}-muted">${esc(s.name)} isn't running on this page, so its settings can't be shown here.</div>`;
      return;
    }
    document.dispatchEvent(new CustomEvent(EV + 'render-settings', { detail: JSON.stringify({ id: page.id, tab: page.tab, mount }) }));
    // Older scripts without settings pages: hand over to their own pop-up.
    const el = document.getElementById(mount);
    if (el && !el.childNodes.length && !(s.tabs && s.tabs.length)) {
      closeModal();
      document.dispatchEvent(new CustomEvent(EV + 'open-settings', { detail: JSON.stringify({ id: s.id || page.id }) }));
    }
  }

  function renderModal() {
    const m = document.getElementById(NS + '-modal');
    if (!m) return;
    if (page) { renderPage(); return; }
    const opt = (v, cur, t) => `<option value="${v}"${v === cur ? ' selected' : ''}>${t}</option>`;
    m.innerHTML = `
      <div class="${NS}-head"><div class="t">${hubMark(30)}<b><span style="color:${BRAND.bright}">Fat Frog</span> Hub</b><small>v${VERSION}</small>${hubUpdateHTML()}</div><button class="${NS}-x" data-act="close" aria-label="Close">×</button></div>

      <div class="${NS}-sec key">
        <div class="${NS}-h">Shared API key</div>
        <div class="${NS}-row">
          <input class="${NS}-in" id="${NS}-key" type="password" autocomplete="off" spellcheck="false" maxlength="16"
            placeholder="${IS_PDA ? 'Optional: leave empty to use your PDA key' : '16-character API key'}" value="${esc(state.apiKey)}">
          <button class="${NS}-btn" data-act="show">Show</button>
        </div>
        <div class="${NS}-row">
          <button class="${NS}-btn primary" data-act="savekey">Save &amp; test</button>
          <button class="${NS}-btn" data-act="clearkey"${state.apiKey ? '' : ' disabled'}>Remove key</button>
        </div>
        <div class="${NS}-keyinfo"><div class="${NS}-status" id="${NS}-keystatus">${keyStatusText()}</div>
        <div class="${NS}-muted">Your key stays on this device and is only shared with your Fat Frog scripts. <a href="#${NS}-terms" data-act="terms">Terms of Service</a></div></div>
        ${needBox()}
      </div>

      <div class="${NS}-sec">
        <div class="${NS}-h">Your scripts</div>
        <div id="${NS}-scripts" class="${NS}-list"></div>
        <div id="${NS}-catalogue"></div>
      </div>

      <div class="${NS}-sec">
        <div class="${NS}-h">Universal settings</div>
        <div class="${NS}-row set"><label for="${NS}-num">Numbers and money</label>
          <div class="ctl"><select class="${NS}-sel" id="${NS}-num" data-set="numberFormat">${opt('full', state.numberFormat, 'Full ($1,234,567)')}${opt('compact', state.numberFormat, 'Short ($1.23m)')}</select></div></div>
        <div class="${NS}-row set"><label for="${NS}-time">Times</label>
          <div class="ctl"><select class="${NS}-sel" id="${NS}-time" data-set="timeFormat">${opt('tct', state.timeFormat, 'Torn City Time (TCT)')}${opt('local', state.timeFormat, 'My local time')}</select></div></div>
        <div class="${NS}-muted">Preview: ${esc(format.money(1234567))} · ${esc(format.dateTime(Date.now() / 1000))}</div>
        <div class="${NS}-row set"><label for="${NS}-pos">Position in menu</label>
          <div class="ctl"><select class="${NS}-sel" id="${NS}-pos" data-set="menuPosition">${opt('first', state.menuPosition, 'First')}${opt('last', state.menuPosition, 'Last')}</select></div></div>
        <div class="${NS}-row set"><label for="${NS}-upd">Check for updates daily</label>
          <div class="ctl"><button class="${NS}-btn sm" data-act="checknow">Check now</button><input type="checkbox" id="${NS}-upd" data-set="checkUpdates"${state.checkUpdates ? ' checked' : ''}></div></div>
        <div class="${NS}-muted" id="${NS}-updstatus">${updateStatusText()}</div>
        <div class="${NS}-row set"><label for="${NS}-dbg">Debug messages in console</label>
          <div class="ctl"><input type="checkbox" id="${NS}-dbg" data-set="debug"${state.debug ? ' checked' : ''}></div></div>
      </div>

      <div class="${NS}-sec">
        <div class="${NS}-h">Backup</div>
        <div class="${NS}-muted">Copy your hub settings to another device (for example from desktop to Torn PDA). Your API key is not included.</div>
        <div class="${NS}-row"><button class="${NS}-btn" data-act="export">Show settings code</button><button class="${NS}-btn" data-act="import">Import</button></div>
        <textarea class="${NS}-ta" id="${NS}-ta" spellcheck="false" placeholder="Paste a settings code here, then tap Import"></textarea>
        <div class="${NS}-status" id="${NS}-bstatus"></div>
      </div>

      <details class="${NS}-sec ${NS}-terms" id="${NS}-terms"${activeKey() ? '' : ' open'}>
        <summary class="${NS}-h">Terms of Service</summary>
        <div class="${NS}-tos">
          <div class="k">Data Storage</div><div class="v">Only locally (this browser's storage for torn.com): your key, name and ID</div>
          <div class="k">Data Sharing</div><div class="v">Nobody. Your other Fat Frog scripts on this device can read the key.</div>
          <div class="k">Purpose of Use</div><div class="v">Public community tools (shared settings for Fat Frog scripts)</div>
          <div class="k">Key Storage &amp; Sharing</div><div class="v">Stored locally / Shared with your installed Fat Frog scripts only</div>
          <div class="k">Key Access Level</div><div class="v">Public for the hub itself. Your scripts list their own needs above.</div>
        </div>
        <div class="${NS}-muted">Update check: once a day the hub downloads a public list of the latest Fat Frog versions from GitHub. Nothing about you or your key is sent. <a href="${GITHUB_PRIVACY}" target="_blank" rel="noopener">GitHub privacy statement</a>. You can turn this off in Universal settings.</div>
      </details>`;
    wireModal(m);
    renderScripts();
  }

  function keyTag(s) {
    const ev = evaluate(s);
    const lvl = LEVEL_NAMES[ev.need];
    switch (ev.status) {
      case 'ok': return ev.need ? `<span class="${NS}-tag ok" title="Your key covers this script">✓ ${lvl} key</span>` : `<span class="${NS}-tag">No key needed</span>`;
      case 'own': return `<span class="${NS}-tag" title="This script uses its own key">Own key · ${lvl}</span>`;
      case 'low': return `<span class="${NS}-tag low" title="${esc(ev.missing ? 'Missing: ' + ev.missing.join(', ') : '')}">Needs ${ev.missing ? 'more selections' : lvl + ' key'}</span>`;
      case 'nokey': return `<span class="${NS}-tag low">Needs ${lvl} key</span>`;
      case 'bad': return `<span class="${NS}-tag low">Key not working</span>`;
      default: return `<span class="${NS}-tag unk" title="Save & test your key to check">Needs ${lvl} · not checked</span>`;
    }
  }

  // Public Fat Frog scripts from the version list that aren't installed here.
  function catalogueHTML() {
    const list = Object.keys(latest.scripts || {})
      .filter((id) => id !== HUB_ID && !seen[id] && latest.scripts[id].install)
      .map((id) => Object.assign({ id }, latest.scripts[id]))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (!list.length) return '';
    return `<details class="${NS}-more"${moreOpen ? ' open' : ''}>
      <summary><b>More Fat Frog scripts</b><span class="${NS}-muted">${list.length} not installed</span></summary>
      <div class="${NS}-list">${list.map((x) => `<div class="${NS}-script dim">
        ${frogIcon(x, 34)}
        <div class="n"><div><b>${esc(x.name)}</b> <span class="${NS}-muted">v${esc(x.version)}</span></div>
          ${x.description ? `<div class="${NS}-muted">${esc(x.description)}</div>` : ''}</div>
        <a class="${NS}-btn sm primary" href="${esc(x.install)}" target="_blank" rel="noopener">Install</a>
      </div>`).join('')}</div>
    </details>`;
  }
  let moreOpen = false;

  function visibilityTag(s) {
    if (s.visibility === 'private') return `<span class="${NS}-tag priv">🔒 Private${s.audience ? ' · ' + esc(s.audience) : ''}</span>`;
    if (s.visibility === 'invite') return `<span class="${NS}-tag inv">🔑 Invite only</span>`;
    return '';
  }

  function renderScripts() {
    const box = document.getElementById(NS + '-scripts');
    if (!box) return;
    const moreBox = document.getElementById(NS + '-catalogue');
    if (moreBox) {
      moreBox.innerHTML = catalogueHTML();
      const d = moreBox.querySelector('details');
      if (d) d.addEventListener('toggle', () => { moreOpen = d.open; });
    }
    // Key problems first, then updates, then the rest, each group by name.
    const rank = (s) => { const st = evaluate(s).status; return ['low', 'nokey', 'bad'].includes(st) ? 0 : updateFor(s.id, s.version) ? 1 : 2; };
    const ids = Object.keys(seen).sort((a, b) => rank(seen[a]) - rank(seen[b]) || String(seen[a].name).localeCompare(String(seen[b].name)));
    if (!ids.length) {
      box.innerHTML = `<div class="${NS}-muted">None of your Fat Frog scripts are installed yet.</div>`;
      return;
    }
    box.innerHTML = ids.map((id) => {
      const s = seen[id];
      const on = live.has(id);
      const when = s.lastSeen ? new Date(s.lastSeen).toLocaleDateString() : '';
      return `<div class="${NS}-script">
        <span class="${NS}-dot${on ? ' on' : ''}" title="${on ? 'Running on this page' : 'Not running on this page'}"></span>
        ${frogIcon(s, 34)}
        <div class="n">
          <div><b>${esc(s.name)}</b> <span class="${NS}-muted">${esc(s.version ? 'v' + s.version : '')}${on ? '' : ' · last seen ' + esc(when)}</span></div>
          ${s.reason ? `<div class="${NS}-muted">${esc(s.reason)}</div>` : ''}
          <div class="tags" style="margin-top:4px">${visibilityTag(s)}${keyTag(s)}${scriptUpdateHTML(s)}</div>
        </div>
        ${on && s.hasSettings ? `<button class="${NS}-btn sm" data-open="${esc(id)}">Settings</button>` : ''}
        ${on ? '' : `<button class="${NS}-btn sm" data-forget="${esc(id)}" title="Remove from this list">Forget</button>`}
      </div>`;
    }).join('');
    box.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openPage(b.dataset.open, '')));
    box.querySelectorAll('[data-forget]').forEach((b) => b.addEventListener('click', () => {
      delete seen[b.dataset.forget]; writeJSON(SEEN, seen); updateAlert(); renderModal();
    }));
  }

  function wireModal(m) {
    const $ = (sel) => m.querySelector(sel);
    const keyIn = $('#' + NS + '-key');
    const status = $('#' + NS + '-keystatus');
    const setStatus = (el, text, cls) => { el.className = `${NS}-status${cls ? ' ' + cls : ''}`; el.innerHTML = text; };

    m.querySelector('[data-act="close"]').addEventListener('click', closeModal);
    m.querySelector('[data-act="terms"]').addEventListener('click', (e) => {
      e.preventDefault();
      const t = m.querySelector('#' + NS + '-terms');
      t.open = true;
      t.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    m.querySelector('[data-act="show"]').addEventListener('click', (e) => {
      const hidden = keyIn.type === 'password';
      keyIn.type = hidden ? 'text' : 'password';
      e.target.textContent = hidden ? 'Hide' : 'Show';
    });

    m.querySelector('[data-act="savekey"]').addEventListener('click', async (e) => {
      const btn = e.target;
      const val = keyIn.value.trim();
      if (!val && !IS_PDA) { setStatus(status, 'Enter a key first.', 'err'); return; }
      if (val && !/^[A-Za-z0-9]{16}$/.test(val)) { setStatus(status, 'A Torn API key is 16 letters and numbers.', 'err'); return; }
      const key = val || PDA_KEY;
      btn.disabled = true;
      setStatus(status, 'Checking key with api.torn.com…');
      try {
        const info = await testKey(key);
        save({ apiKey: val, keyInfo: info, keyError: '' });
        renderModal();
        const s = document.getElementById(NS + '-keystatus');
        if (s) setStatus(s, '✓ ' + keyStatusText(), 'ok');
      } catch (err) {
        setStatus(status, 'Not saved: ' + esc(err.message || err), 'err');
        btn.disabled = false;
      }
    });

    m.querySelector('[data-act="clearkey"]').addEventListener('click', () => {
      save({ apiKey: '', keyInfo: null, keyError: '' });
      renderModal();
      if (IS_PDA) backgroundCheck().then(() => { if (isOpen() && !page) renderModal(); });
    });

    m.querySelectorAll('[data-set]').forEach((el) => el.addEventListener('change', () => {
      const k = el.dataset.set;
      save({ [k]: el.type === 'checkbox' ? el.checked : el.value });
      if (k === 'menuPosition') {
        const b = document.getElementById(BTN_ID); if (b) b.remove();
        ensureLauncher();
      }
      renderModal();
    }));

    m.querySelector('[data-act="checknow"]').addEventListener('click', (e) => {
      e.target.disabled = true;
      const st = document.getElementById(NS + '-updstatus');
      if (st) st.textContent = 'Checking…';
      checkUpdates(true);
    });


    const ta = $('#' + NS + '-ta');
    const bstatus = $('#' + NS + '-bstatus');
    m.querySelector('[data-act="export"]').addEventListener('click', () => {
      const out = {};
      ['numberFormat', 'timeFormat', 'menuPosition', 'checkUpdates', 'debug'].forEach((k) => { out[k] = state[k]; });
      ta.value = JSON.stringify(out);
      ta.select();
      setStatus(bstatus, 'Copy the code above and paste it into the hub on your other device.');
    });
    m.querySelector('[data-act="import"]').addEventListener('click', () => {
      let data;
      try { data = JSON.parse(ta.value); } catch (_) { setStatus(bstatus, 'That code is not valid.', 'err'); return; }
      const patch = {};
      ['numberFormat', 'timeFormat', 'menuPosition', 'checkUpdates', 'debug'].forEach((k) => {
        if (data && k in data && typeof data[k] === typeof DEFAULTS[k]) patch[k] = data[k];
      });
      save(patch);
      ensureLauncher();
      renderModal();
      const s = document.getElementById(NS + '-bstatus');
      if (s) setStatus(s, '✓ Settings imported.', 'ok');
    });
  }

  // ---------- public API for scripts running in the page (@grant none / Torn PDA) ----------
  window.FatFrogHub = Object.freeze({
    isHub: true,
    version: VERSION,
    settings: () => publicView(),
    getKey: () => activeKey(),
    status: () => hubStatus(),
    format,
    open: openModal,
    register: (meta) => document.dispatchEvent(new CustomEvent(EV + 'register', { detail: JSON.stringify(meta || {}) }))
  });

  // ---------- start ----------
  function start() {
    injectCSS();
    injectKit();
    applyAccent();
    ensureLauncher();
    updateAlert();
    let t = null;
    new MutationObserver(() => {
      if (t) return;
      t = setTimeout(() => { t = null; ensureLauncher(); updateAlert(); }, 300);
    }).observe(document.body, { childList: true, subtree: true });
    // Torn draws its menu with React a moment after load; give it time before falling back.
    document.dispatchEvent(new CustomEvent(EV + 'ready', { detail: JSON.stringify({ version: VERSION }) }));
    backgroundCheck();
    checkUpdates(false);
    log('ready', VERSION, IS_PDA ? '(Torn PDA)' : '');
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
