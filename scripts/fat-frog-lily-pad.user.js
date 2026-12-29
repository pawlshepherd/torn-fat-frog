// ==UserScript==
// @name         Fat Frog Lily Pad
// @namespace    fatfrog.torn.hub
// @version      0.14.11
// @description  Lily Pad, the jumping-off point for all Fat Frog scripts on Torn: a shared API key, universal settings, and a check that your key is good enough for every connected script.
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/*
// @run-at       document-end
// @grant        GM_xmlhttpRequest
// @grant        GM.xmlHttpRequest
// @grant        unsafeWindow
// @connect      raw.githubusercontent.com
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-lily-pad.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-lily-pad.user.js
// @fatfrog-id   fat-frog-hub
// @fatfrog-icon hub
// @fatfrog-summary Shared API key and settings for all Fat Frog scripts
// @fatfrog-notes Longer key descriptions and Terms of Service on Details pages are now shown in full.
// ==/UserScript==

/*
 * Lily Pad (formerly Fat Frog Hub): the jumping-off point for all Fat Frog scripts. Only the
 * name people see changed; the file name, script id (fat-frog-hub), events and storage keep
 * their "hub" names so existing installs and scripts carry on working.
 *
 * COMPLIANCE NOTES
 * - Network: only api.torn.com is contacted. The key is checked when you press
 *   "Save & test", and quietly re-checked at most every 12 hours so key-level warnings stay
 *   correct (automated api.torn.com calls are allowed). No Torn pages are fetched, nothing is
 *   clicked for you.
 * - Update check (can be turned off in the hub): every 6 hours the hub downloads (with the script
 *   app's own download tool, GM_xmlhttpRequest, as Torn's page rules block a plain fetch) a public list of
 *   the latest Fat Frog script versions from GitHub (raw.githubusercontent.com). This is a plain
 *   download: nothing about you, your key or your game is sent. FLAG FOR STAFF REVIEW: external
 *   site contact (read-only, no data sent).
 * - Details pages (only when you press Details on a script you haven't installed): its description
 *   file and screenshots are downloaded from the same GitHub repository. The same Details also
 *   show as a tab on each installed script's settings page. Read-only, nothing sent.
 * - Private scripts: if the private "Fat Frog Private Scripts" helper is installed, it checks Greasyfork
 *   for them and leaves what it found in this browser's storage ("fatfrog:hub:private"). Lily Pad only
 *   reads that: it contacts no extra site, and only accepts private or invite-only entries whose
 *   install link is on greasyfork.org.
 * - The menu button and alert bar only change the page locally. A MutationObserver puts
 *   them back if Torn redraws the page (layout only, no requests).
 * - Storage: settings live in this browser's localStorage for www.torn.com, so your other
 *   Fat Frog scripts can read them.
 *
 * HOW SCRIPTS CONNECT (see fat-frog-hub-client.js; all events on `document`, detail = JSON string)
 *   fatfrog:hub:ready          hub -> scripts   {version}
 *   fatfrog:hub:register       script -> hub    {id,name,version,hasSettings,access,selections,reason,hasOwnKey,keyOptional,keyUse,pageUrl,pageName}
 *   fatfrog:hub:changed        hub -> scripts   settings without the key
 *   fatfrog:hub:open           anyone -> hub    opens the pop-up; {id, tab} opens that script's settings page;
 *                                               {page:'this'} opens "This page" (all scripts running here)
 *   fatfrog:hub:render-settings hub -> script  {id, tab, mount}: draw that settings tab into element #mount
 *   fatfrog:hub:open-settings  hub -> script    {id}  (the script opens its own settings)
 *   fatfrog:hub:status         hub -> anyone    {alert:'bad'|'update'|'', colour, problems, updates} on change
 *   Menu button: [data-fatfrog-hub="menu"], plus data-fatfrog-alert="bad"|"update" while alerting.
 *   Storage: localStorage "fatfrog:hub:v1"; <html data-fatfroghub="version"> while running.
 */

(function () {
  'use strict';

  if (document.documentElement.dataset.fatfroghub) return; // already running on this page

  const VERSION = '0.14.11';
  document.documentElement.dataset.fatfroghub = VERSION;

  const NS = 'ffh';
  const EV = 'fatfrog:hub:';
  const STORE = 'fatfrog:hub:v1';
  const SEEN = 'fatfrog:hub:scripts';
  const ALERT = 'fatfrog:hub:alert';
  // Fat Frog never uses the key Torn PDA fills in (pawl, 23 Dec 2026, for security): only the key you paste
  // here. So Lily Pad and the other scripts carry no PDA key placeholder, and PDA never asks for one.
  const RECHECK_MS = 12 * 60 * 60 * 1000;
  const LATEST = 'fatfrog:hub:latest';
  const KNOWN = 'fatfrog:hub:known';     // { ids: [...] } public scripts you've already been shown
  const PENDING = 'fatfrog:hub:pending'; // { id: time } scripts whose Install button was pressed, until they first run
  const HUB_ID = 'fat-frog-hub';
  const MANIFEST_URL = 'https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/versions.json';
  const UPDATE_MS = 6 * 60 * 60 * 1000;
  const PRIV = 'fatfrog:hub:private';       // private scripts' versions, left by the Fat Frog Private Scripts helper
  const SWITCH = 'fatfrog:hub:switch';    // { off: [ids], presets: [{ name, off: [ids] }], seen: time } scripts switched off in Lily Pad
  const UPDATING = 'fatfrog:hub:updating'; // { id: { v: version, t: time } } Update pressed, new version not seen running yet
  const REPO_RAW = 'https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/';
  const GITHUB_PRIVACY = 'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement';
  const NEW_KEY_URL = 'https://www.torn.com/preferences.php#tab=api?step=addNewKey&title=Fat%20Frog%20Lily%20Pad';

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
    newScriptDot: true,     // green dot on the menu button when a new public script is released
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
    catch (e) { console.warn('[Lily Pad] could not save', e); return false; }
  }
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
  delete state.debug;  // debug messages removed in 0.13.0
  let seen = readJSON(SEEN, {});
  let latest = readJSON(LATEST, { checked: 0, scripts: {}, error: '' });
  // Private scripts (never in the public version list): the Fat Frog Private Scripts helper downloads their
  // headers from Greasyfork and leaves them here. Only private or invite-only entries with a greasyfork.org
  // install link are accepted; anything else is ignored. A public script of the same id always wins.
  const GF_INSTALL = /^https:\/\/(update\.)?greasyfork\.org\/(?:[a-z-]+\/)?scripts\/\d{1,9}[^\s"'<>]{0,200}$/;
  function cleanPriv(raw) {
    const out = {};
    const src = (raw && raw.scripts) || {};
    Object.keys(src).slice(0, 40).forEach((id) => {
      const e = src[id] || {};
      if (!['private', 'invite'].includes(e.visibility) || typeof e.version !== 'string' || !GF_INSTALL.test(e.install || '')) return;
      const about = cleanAbout(e);
      if (about) about.details = ''; // no long description for private scripts: they aren't on GitHub
      out[String(id).slice(0, 60)] = {
        version: e.version.slice(0, 20), name: String(e.name || id).slice(0, 80), install: e.install,
        notes: str(e.notes, 1000).trim(), description: String(e.description || '').slice(0, 140),
        icon: String(e.icon || '').slice(0, 20), iconPath: safePath(e.iconPath), about,
        visibility: e.visibility, audience: String(e.audience || '').slice(0, 40)
      };
    });
    return out;
  }
  let priv = {};
  const allScripts = () => Object.assign({}, priv, latest.scripts || {});
  // A script only tells Lily Pad it exists when it runs, on one of its own pages. So a script you've just
  // installed is remembered here, from its Install button, and shown as "Installing" until it first runs.
  // Dropped after 7 days, or when you tap Install cancelled.
  // New scripts: the public scripts Lily Pad has already shown you. The first check records everything
  // already released, so only scripts released after that count as new. Opening the More Fat Frog scripts
  // list marks everything in it as seen.
  let known = readJSON(KNOWN, null);
  const catalogueIds = () => { const all = allScripts(); return Object.keys(all).filter((id) => id !== HUB_ID && !seen[id] && !pending[id] && all[id].install); };
  const newIds = () => (known && Array.isArray(known.ids) ? catalogueIds().filter((id) => !known.ids.includes(id)) : []);
  function markKnown() {
    const ids = Object.keys(allScripts());
    if (known && ids.every((id) => known.ids.includes(id))) return;
    known = { ids: Array.from(new Set(((known && known.ids) || []).concat(ids))) };
    writeJSON(KNOWN, known);
  }
  let pending = readJSON(PENDING, {});
  Object.keys(pending).forEach((id) => { if (!(Date.now() - pending[id] < 7 * 864e5)) delete pending[id]; });
  // Updating: a script's Update button was pressed, but a script only reports its version when it runs, so
  // until it runs on one of its pages it would still look out of date. Remembered here and shown as
  // "Updating" with a Go to button, until the script reports that version (or 7 days pass, or Update cancelled).
  let updating = readJSON(UPDATING, {});
  Object.keys(updating).forEach((id) => { const u = updating[id]; if (!u || !(Date.now() - u.t < 7 * 864e5)) delete updating[id]; });
  const updatingTo = (s) => { const u = updating[s.id]; return u && cmpVer(u.v, s.version) > 0 ? u.v : ''; };
  function markUpdating(id) {
    const s = id === HUB_ID ? { version: VERSION } : seen[id]; const u = s && updateFor(id, s.version);
    if (!u) return;
    updating[id] = { v: u.version, t: Date.now() }; writeJSON(UPDATING, updating); updateAlert();
  }
  function unmarkUpdating(id) { delete updating[id]; writeJSON(UPDATING, updating); updateAlert(); }
  const markPending = (id) => { if (id && !seen[id]) { pending[id] = Date.now(); writeJSON(PENDING, pending); } };
  const live = new Map();

  // ---------- switching scripts on and off ----------
  // Lily Pad can't use Tampermonkey's own switches, so it keeps a list of scripts you switched off. Each
  // script checks the list first thing as a page loads (FatFrogSwitchedOff in the shared client) and does
  // nothing else when it's on it, apart from telling Lily Pad its version so updates still show. Changes
  // take effect on the next page load. "seen" is refreshed by Lily Pad every 6 hours while something is off:
  // if Lily Pad is removed, the scripts stop seeing it and come back on by themselves within 7 days.
  // Presets: a name and the scripts it switches off; every other script is on, including ones installed
  // after the preset was made. "All on" is built in. Tapping a preset's pill above Your scripts uses it;
  // presets are made, renamed, changed and deleted on the Presets page.
  const SEEN_MS = 6 * 60 * 60 * 1000;
  function cleanSwitch(r) {
    const ids = (a) => Array.from(new Set((Array.isArray(a) ? a : []).filter((x) => typeof x === 'string' && x && x !== HUB_ID).map((x) => x.slice(0, 60)))).slice(0, 60);
    const presets = (r && Array.isArray(r.presets) ? r.presets : []).slice(0, 12)
      .map((p) => ({ name: String((p && p.name) || '').replace(/\s+/g, ' ').trim().slice(0, 30), off: ids(p && p.off) }))
      .filter((p) => p.name);
    return { off: ids(r && r.off), presets, seen: Number(r && r.seen) || 0 };
  }
  let sw = cleanSwitch(readJSON(SWITCH, {}));
  const isOff = (id) => sw.off.includes(id);
  const stopped = new Set(); // scripts that loaded switched off on this page
  function saveSwitch() { sw.seen = Date.now(); writeJSON(SWITCH, sw); }
  function setOff(id, off) {
    sw.off = sw.off.filter((x) => x !== id);
    if (off) sw.off.push(id);
    saveSwitch();
  }
  // Waiting for a reload: switched off but running here, or switched on but stopped here.
  const switchWaiting = () => Object.keys(seen).some((id) => (isOff(id) && live.has(id)) || (!isOff(id) && stopped.has(id)));
  // Scripts on an older shared client can't stop themselves, so a preset leaves them on.
  const canSwitch = (id) => !seen[id] || !!seen[id].switchable;
  const offFor = (p) => p.off.filter(canSwitch);
  const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  // The preset in use: the first whose switched-off scripts are exactly the ones off now (-1 = All on, -2 = none).
  const presetInUse = () => { if (!sw.off.length) return -1; const i = sw.presets.findIndex((p) => sameSet(offFor(p), sw.off)); return i < 0 ? -2 : i; };
  function usePreset(i) { sw.off = i < 0 ? [] : offFor(sw.presets[i]); saveSwitch(); }

  const activeKey = () => state.apiKey || '';
  const keySource = () => (state.apiKey ? 'manual' : 'none');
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
    const q = 'key=' + encodeURIComponent(key) + '&comment=FatFrogLilyPad';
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
    } catch (e) {
      save({ keyError: String(e.message || e) });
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
  const safeTornUrl = (u) => (typeof u === 'string' && /^https:\/\/www\.torn\.com\/[^\s"'<>]{0,300}$/.test(u) ? u : '');
  const safeLink = (u) => (typeof u === 'string' && /^https:\/\/[^\s"'<>]{1,300}$/.test(u) ? u : '');
  const str = (v, n) => String(v == null ? '' : v).slice(0, n);
  // Key reasons and Terms of Service lines: up to 500 characters (tools/build.js warns above that), then cut at a word with …
  const LONG = 500;
  const long = (v) => { const t = String(v == null ? '' : v).trim(); return t.length <= LONG ? t : t.slice(0, LONG - 1).replace(/\s+\S*$/, '') + '…'; };
  const KEY_LEVELS = ['none', 'public', 'minimal', 'limited', 'full', 'custom'];
  // The Details page's facts for a script that isn't installed, copied by tools/build.js from the
  // script's header into versions.json. Everything is checked and trimmed here; the long description
  // and screenshots live in a separate file (details/<id>.md), downloaded only when Details is opened.
  function cleanAbout(e) {
    const a = e && typeof e.about === 'object' && e.about ? e.about : null;
    if (!a) return null;
    const key = a.key && typeof a.key === 'object' ? a.key : {};
    const tos = a.tos && typeof a.tos === 'object' ? a.tos : {};
    return {
      pages: (Array.isArray(a.pages) ? a.pages : []).slice(0, 4).map((x) => ({ name: str(x && x.name, 40), url: safeTornUrl(x && x.url) })).filter((x) => x.name),
      key: {
        level: KEY_LEVELS.includes(key.level) ? key.level : 'none',
        optional: !!key.optional,
        why: long(key.why),
        selections: (Array.isArray(key.selections) ? key.selections : []).slice(0, 30).map((x) => str(x, 40))
      },
      tos: { storage: long(tos.storage), sharing: long(tos.sharing), purpose: long(tos.purpose), key: long(tos.key), level: long(tos.level) },
      sites: (Array.isArray(a.sites) ? a.sites : []).slice(0, 8).map((x) => ({ host: str(x && x.host, 60).replace(/[^a-z0-9.-]/gi, ''), why: long(x && x.why), tos: safeLink(x && x.tos) })).filter((x) => x.host),
      details: typeof a.details === 'string' && /^details\/[a-z0-9-]{1,60}\.md$/.test(a.details) ? a.details : ''
    };
  }
  // What's new: kept in full (up to 1,000 characters), and cut at a word (with …) for the update strips
  // when it's longer than about two lines. Read more shows the rest.
  const shortNotes = (t) => { t = String(t || '').trim(); return t.length <= 200 ? t : t.slice(0, 200).replace(/\s+\S*$/, '') + '…'; };
  const safeInstall = (u) => (typeof u === 'string' && /^https:\/\/(greasyfork\.org|update\.greasyfork\.org|github\.com|raw\.githubusercontent\.com)\//.test(u) ? u : '');

  // Download the version list. Torn's own page rules (its Content Security Policy) only let the page
  // contact Torn and a few ad and analytics sites, so a plain fetch() to GitHub is always blocked.
  // The script app's own download tool isn't bound by those rules, so use it when there is one:
  // GM.xmlHttpRequest (Tampermonkey, Violentmonkey, Greasemonkey 4), GM_xmlhttpRequest (Tampermonkey,
  // Ultimata and others), PDA_httpGet (Torn PDA). fetch() is only the last resort.
  function download(url) {
    const gmNew = typeof GM !== 'undefined' && GM && typeof GM.xmlHttpRequest === 'function' ? GM.xmlHttpRequest : null;
    const gmOld = typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null;
    const gm = gmNew || gmOld;
    if (gm) {
      return new Promise((resolve, reject) => {
        try {
          gm({
            method: 'GET', url, timeout: 20000, headers: { 'Cache-Control': 'no-cache' },
            onload: (r) => (r.status >= 200 && r.status < 300 ? resolve({ text: r.responseText, via: gmNew ? 'GM.xmlHttpRequest' : 'GM_xmlhttpRequest' })
              : reject(new Error('version list not found (' + r.status + ')'))),
            onerror: () => reject(new Error('the download failed')),
            ontimeout: () => reject(new Error('the download timed out'))
          });
        } catch (e) { reject(e); }
      });
    }
    if (typeof PDA_httpGet === 'function') {
      return Promise.resolve(PDA_httpGet(url)).then((r) => {
        const status = r && (r.status || r.statusCode);
        if (status && (status < 200 || status >= 300)) throw new Error('version list not found (' + status + ')');
        return { text: r && (r.responseText != null ? r.responseText : r.body != null ? r.body : String(r)), via: 'PDA_httpGet' };
      });
    }
    return fetch(url, { cache: 'no-store' }).then((r) => {
      if (!r.ok) throw new Error('version list not found (' + r.status + ')');
      return r.text().then((text) => ({ text, via: 'fetch' }));
    }).catch((e) => {
      if (e instanceof TypeError) throw new Error('blocked by Torn\'s page rules, and your script app offers no download tool (GM_xmlhttpRequest)');
      throw e;
    });
  }

  async function checkUpdates(force) {
    // A new Lily Pad fetches the list again straight away: the saved copy was trimmed by the version before.
    if (!force && (!state.checkUpdates || (latest.by === VERSION && Date.now() - (latest.checked || 0) < UPDATE_MS))) return;
    if (force) document.dispatchEvent(new CustomEvent(EV + 'check')); // the private helper checks too, if installed
    try {
      const got = await download(MANIFEST_URL);
      const data = JSON.parse(got.text);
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
          notes: str(e.notes, 1000).trim(),
          description: String(e.description || '').slice(0, 140),
          icon: String(e.icon || '').slice(0, 20),
          iconPath: safePath(e.iconPath),
          about: cleanAbout(e)
        };
      });
      latest = { checked: Date.now(), by: VERSION, scripts, error: '', via: got.via };
      if (!known) { known = { ids: Object.keys(scripts) }; writeJSON(KNOWN, known); } // first check: nothing is new
    } catch (e) {
      latest = Object.assign({}, latest, { checked: Date.now(), by: VERSION, error: String(e.message || e) });
    }
    writeJSON(LATEST, latest);
    updateAlert();
    if (isOpen() && !page) renderModal();
  }

  function loadPriv() {
    priv = cleanPriv(readJSON(PRIV, {}));
    updateAlert();
    if (isOpen() && !page) renderModal();
  }
  document.addEventListener(EV + 'private', loadPriv); // the helper has new results
  // Newer version listed (on GitHub, or by the private helper) for this script id, or null.
  function updateFor(id, current) {
    const l = allScripts()[id];
    return l && current && cmpVer(l.version, current) > 0 ? l : null;
  }
  function updatesCount() {
    let n = updateFor(HUB_ID, VERSION) && !updatingTo({ id: HUB_ID, version: VERSION }) ? 1 : 0;
    Object.values(seen).forEach((s) => { if (updateFor(s.id, s.version) && !updatingTo(s)) n++; });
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

  // A script's saved settings, for Back up settings: localStorage keys, each with fields inside it that are
  // never exported or overwritten (e.g. an own API key). Lily Pad's own keys can't be claimed by a script.
  const STORAGE_KEY_RE = /^[A-Za-z0-9:_.-]{1,80}$/;
  function cleanStorage(list) {
    return (Array.isArray(list) ? list : []).slice(0, 10).map((x) => {
      const key = String(typeof x === 'string' ? x : (x && x.key) || '');
      if (!STORAGE_KEY_RE.test(key) || key.startsWith('fatfrog:hub:')) return null;
      const omit = (x && Array.isArray(x.omit) ? x.omit : []).slice(0, 20).map((f) => String(f).slice(0, 40));
      return { key, omit };
    }).filter(Boolean);
  }

  document.addEventListener(EV + 'register', (e) => {
    const m = parseDetail(e);
    if (!m || typeof m.id !== 'string' || !m.id) return;
    const id = m.id.slice(0, 60);
    // Switched off in Lily Pad: the script only tells us its name and version, so keep everything else.
    if (m.off === true) {
      const old = seen[id] || { id, tabs: [], storage: [] };
      seen[id] = Object.assign({}, old, { id, name: String(m.name || old.name || id).slice(0, 80), version: String(m.version || '').slice(0, 20), switchable: true, lastSeen: Date.now() });
      stopped.add(id);
      if (pending[id]) { delete pending[id]; writeJSON(PENDING, pending); }
      if (updating[id] && cmpVer(seen[id].version, updating[id].v) >= 0) { delete updating[id]; writeJSON(UPDATING, updating); }
      writeJSON(SEEN, seen);
      updateAlert();
      if (isOpen() && !page) renderModal();
      return;
    }
    const access = String(m.access || '').toLowerCase();
    const entry = {
      id,
      name: String(m.name || id).slice(0, 80),
      version: String(m.version || '').slice(0, 20),
      hasSettings: !!m.hasSettings,
      // Runs on every page (e.g. Folders): kept out of "This page", listed in the main hub only.
      siteWide: !!m.siteWide,
      access: LEVELS[access] ? access : '',
      selections: cleanSelections(m.selections),
      reason: String(m.reason || '').slice(0, 140),
      hasOwnKey: !!m.hasOwnKey,
      // Optional key: the script works without one. keyUse is the user's choice in that script.
      keyOptional: !!m.keyOptional,
      keyUse: ['shared', 'own', 'none'].includes(m.keyUse) ? m.keyUse : '',
      // Sent by the script itself, so private scripts are only known where they're installed.
      visibility: ['private', 'invite'].includes(m.visibility) ? m.visibility : 'public',
      audience: String(m.audience || '').slice(0, 40),
      // A Torn page where the script runs, for the "Go to" button on its settings page when it
      // isn't running here. Only www.torn.com addresses are accepted.
      pageUrl: safeTornUrl(m.pageUrl),
      pageName: String(m.pageName || '').slice(0, 40),
      icon: String(m.icon || '').slice(0, 20),
      iconPath: safePath(m.iconPath),
      storage: cleanStorage(m.storage),
      // Its client checks Lily Pad's on/off list as the page loads (client 2026-12-27a or later).
      switchable: !!m.switchable,
      tabs: (Array.isArray(m.tabs) ? m.tabs : []).slice(0, 8)
        .filter((t) => t && t.id != null)
        .map((t) => ({ id: String(t.id).slice(0, 30), label: String(t.label || t.id).slice(0, 30) }))
    };
    live.set(id, entry);
    seen[id] = Object.assign({}, entry, { lastSeen: Date.now() });
    if (pending[id]) { delete pending[id]; writeJSON(PENDING, pending); }
    if (updating[id] && cmpVer(entry.version, updating[id].v) >= 0) { delete updating[id]; writeJSON(UPDATING, updating); }
    writeJSON(SEEN, seen);
    updateAlert();
    if (isOpen() && !page) renderModal();
  });
  // Open the hub; scripts can ask for their own settings page: detail {id, tab}.
  document.addEventListener(EV + 'open', (e) => {
    const d = parseDetail(e) || {};
    openModal();
    if (d.page === 'this') openThisPage();
    else if (d.id && seen[d.id]) openPage(String(d.id), d.tab ? String(d.tab) : '');
  });

  // What does this script need, and does the hub key cover it?
  function evaluate(s) {
    const need = LEVELS[s.access] || 0;
    // Optional key: never a problem, only a tag that says what the user chose.
    if (s.keyOptional) {
      if (s.keyUse === 'own') return { status: 'optown', need };
      if (s.keyUse !== 'shared') return { status: 'optoff', need };
      const r = evaluate(Object.assign({}, s, { keyOptional: false, hasOwnKey: false }));
      const map = { ok: 'optok', nokey: 'optnokey', low: 'optlow', bad: 'optbad' };
      return { status: map[r.status] || 'optunk', need, missing: r.missing };
    }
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
      if (!n || s.hasOwnKey || s.keyOptional || isOff(s.id)) return;
      if (n > need) { need = n; by.length = 0; }
      if (n === need) by.push(s.name);
    });
    return { need, by };
  }

  function problems() {
    const out = [];
    if (activeKey() && state.keyError && !currentInfo()) out.push({ name: '', text: 'Your shared API key is not working: ' + state.keyError });
    Object.values(seen).forEach((s) => {
      if (isOff(s.id)) return; // switched off: its key needs don't count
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
    if (e.key === KNOWN) { known = readJSON(KNOWN, null); markLauncher(); if (isOpen() && !page) renderModal(); }
    if (e.key === PRIV) { loadPriv(); }
    if (e.key === UPDATING) { updating = readJSON(UPDATING, {}); updateAlert(); if (isOpen() && !page) renderModal(); }
    if (e.key === PENDING) { pending = readJSON(PENDING, {}); if (isOpen() && !page) renderModal(); }
    if (e.key === SEEN) { seen = readJSON(SEEN, {}); updateAlert(); if (isOpen() && !page) renderModal(); }
    if (e.key === SWITCH) { sw = cleanSwitch(readJSON(SWITCH, {})); updateAlert(); if (isOpen()) renderModal(); }
  });

  // ---------- styles ----------
  // Fat Frog bright green, the brand colour on dark backgrounds (fixed, not a setting).
  function applyAccent() { document.documentElement.style.setProperty('--ffh-accent', '#4CC261'); }
  // Fat Frog settings style kit, the same rules as in the client code, but scoped to the hub
  // so they win over the hub's own style shield. A script's settings look the same in the
  // hub and in its own pop-up. (Keep in step with KIT_CSS in fat-frog-hub-client.js.)
  // >>> fatfrog-kit (generated by tools/build.js from the client's KIT_CSS; don't edit here) >>>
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
#${NS}-modal .ffs-pick{display:flex;flex-wrap:nowrap;gap:6px;padding:10px 12px;background:#252525;border-bottom:1px solid #333;overflow-x:auto;overscroll-behavior-x:contain;scroll-snap-type:x proximity;scrollbar-width:none;-webkit-overflow-scrolling:touch;font:13px Arial,sans-serif}
#${NS}-modal .ffs-pick::-webkit-scrollbar{display:none}
#${NS}-modal .ffs-pick.fade-r{-webkit-mask-image:linear-gradient(to right,#000 calc(100% - 32px),transparent);mask-image:linear-gradient(to right,#000 calc(100% - 32px),transparent)}
#${NS}-modal .ffs-pick.fade-l{-webkit-mask-image:linear-gradient(to left,#000 calc(100% - 32px),transparent);mask-image:linear-gradient(to left,#000 calc(100% - 32px),transparent)}
#${NS}-modal .ffs-pick.fade-l.fade-r{-webkit-mask-image:linear-gradient(to right,transparent,#000 32px,#000 calc(100% - 32px),transparent);mask-image:linear-gradient(to right,transparent,#000 32px,#000 calc(100% - 32px),transparent)}
#${NS}-modal .ffs-pick button{flex:none;white-space:nowrap;scroll-snap-align:start;display:flex;align-items:center;gap:6px;height:34px;margin:0;padding:0 12px 0 6px;border-radius:17px;border:1px solid #3a3a3a;background:#1d1d1d;color:#bbb;cursor:pointer;font:inherit}
#${NS}-modal .ffs-pick button.on{border-color:#4CC261;color:#fff;background:#203022}
#${NS}-modal .ffs-pick svg{flex:none}
`;
  // <<< fatfrog-kit <<<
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
      #${NS}-modal .${NS}-head{display:flex;align-items:center;justify-content:space-between;gap:10px;padding:12px 14px;background:#2c2c2c;border-bottom:1px solid #3a3a3a;position:sticky;top:0;z-index:2}
      #${NS}-modal .${NS}-head .t{display:flex;align-items:center;gap:10px;flex-wrap:wrap;min-width:0}
      #${NS}-modal .${NS}-head .t svg{flex:none}
      #${NS}-modal .${NS}-head b{font-size:17px;color:#fff;line-height:1.2}
      #${NS}-modal .${NS}-head small{color:#888;font-size:12px}
      #${NS}-modal .${NS}-back{background:none;border:0;color:#ccc;font-size:26px;line-height:1;cursor:pointer;padding:0 6px 2px 0;flex:none}
      #${NS}-modal .${NS}-page{padding:14px}
      #${NS}-modal .${NS}-pagefoot{display:flex;flex-direction:column;gap:8px;padding:12px 14px 14px;border-top:1px solid #333;background:#1f1f1f}
      #${NS}-modal .${NS}-pagefoot .tags{display:flex;gap:6px;flex-wrap:wrap}
      #${NS}-modal .${NS}-pagefoot .tags:empty{display:none}
      #${NS}-modal .ffs-tabs{position:sticky;top:56px;z-index:1}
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
      #${NS}-modal .${NS}-ta{width:100%;box-sizing:border-box;min-height:70px;background:#111;color:#eee;border:1px solid #555;border-radius:5px;padding:6px 8px;font:11px monospace;resize:vertical}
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
      #${NS}-modal .${NS}-pills{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:4px}
      #${NS}-modal .${NS}-pill{height:30px;padding:0 14px;border-radius:15px;border:1px solid #3a3a3a;background:#1d1d1d;color:#bbb;cursor:pointer;font-size:12px;white-space:nowrap}
      #${NS}-modal .${NS}-pill.on{border-color:var(--ffh-accent);background:#203022;color:#fff;font-weight:bold}
      #${NS}-modal .${NS}-pill.edit{border-style:dashed;color:#999;background:none}
      #${NS}-modal .${NS}-pname{display:inline-flex;align-items:center;gap:8px}
      #${NS}-modal .${NS}-pname svg{flex:none}
      #${NS}-modal .ffs .ffs-switch:disabled{opacity:.45;cursor:default}
      #${NS}-modal .${NS}-del{margin-left:auto}
      #${NS}-modal .${NS}-del .${NS}-confirm{gap:6px}
      #${NS}-modal .${NS}-confirm{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;color:#ccc;font-size:12px}
      #${NS}-modal .${NS}-btn.danger{background:#4a1f1f;border-color:#7a2e2e;color:#ffb3b3}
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
      #${NS}-modal details.${NS}-keysec>summary .${NS}-muted{margin-left:auto;text-align:right;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #${NS}-modal a{color:var(--ffh-accent)}
      .${NS}-newdot{position:absolute;top:2px;left:50%;margin-left:7px;width:8px;height:8px;border-radius:50%;background:#4CC261;box-shadow:0 0 0 2px #222;pointer-events:none;z-index:2}
      .${NS}-alertdot{position:absolute;top:2px;right:2px;width:8px;height:8px;border-radius:50%;background:#ff6b6b;box-shadow:0 0 0 2px #222}
      .${NS}-alertdot.upd{background:#4dabf7}
      .${NS}-upd{display:inline-block;font-size:11px;line-height:18px;padding:0 8px;border-radius:9px;background:#1c3550;color:#a5d8ff;text-decoration:none;white-space:nowrap}
      #${NS}-alert{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:6px 0 10px;padding:8px 10px;border-radius:5px;background:#3b2a12;border:1px solid #f59f00;color:#ffe8b3;font:12px Arial,sans-serif}
      #${NS}-alert .msg{flex:1 1 200px;min-width:0}
      #${NS}-alert .msg div+div{margin-top:2px}
      #${NS}-alert svg{color:var(--ffh-accent);flex:none}
      #${NS}-modal .${NS}-hubupd{display:flex;align-items:center;gap:10px;padding:10px 14px;background:#1c3550;border-bottom:1px solid #2b5480}
      #${NS}-modal .${NS}-hubupd .txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;font-size:12px;color:#a5d8ff}
      #${NS}-modal .${NS}-hubupd .txt b{font-size:13px;color:#fff}
      #${NS}-modal .${NS}-hubupd.wait{background:#2e2717;border-bottom-color:#5c4a1c}
      #${NS}-modal .${NS}-hubupd.wait .txt{color:#ffe8b3}
      #${NS}-modal .${NS}-hubupd>.${NS}-row{flex-direction:column;align-items:stretch;flex:none}
      #${NS}-modal .${NS}-btn.primary.blue{background:#1c7ed6;border-color:#1c7ed6;color:#fff;flex:none}
      #${NS}-modal .${NS}-supd{flex:1 0 100%;display:flex;align-items:center;gap:10px;margin:2px -10px -10px;padding:8px 10px;background:#1c3550;border-top:1px solid #2b5480;border-radius:0 0 5px 5px}
      #${NS}-modal .${NS}-supd.foot{margin:0;border:1px solid #2b5480;border-radius:6px}
      #${NS}-modal .${NS}-supd.wait{background:#2e2717;border-top-color:#5c4a1c}
      #${NS}-modal .${NS}-supd.foot.wait{border-color:#5c4a1c}
      #${NS}-modal .${NS}-supd.wait .txt{color:#ffe8b3}
      #${NS}-modal .${NS}-more-link{background:none;border:0;padding:0;color:#fff;text-decoration:underline;cursor:pointer;font:inherit;white-space:nowrap}
      /* Two buttons (Go to + Install/Update cancelled): stacked on the right of the message, the same width. */
      #${NS}-modal .${NS}-script.pend{flex-wrap:nowrap}
      #${NS}-modal .${NS}-supd>.${NS}-row,#${NS}-modal .${NS}-script.pend>.${NS}-row{flex-direction:column;align-items:stretch;flex:none;margin-left:auto}
      #${NS}-modal .${NS}-supd .txt{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px;font-size:12px;color:#a5d8ff}
      #${NS}-modal .${NS}-supd .txt b{font-size:12px;color:#fff}
      #${NS}-modal .${NS}-about{display:flex;flex-direction:column;gap:8px}
      #${NS}-modal .${NS}-about>.${NS}-h{margin-top:8px}
      #${NS}-modal .${NS}-lead{color:#eee;font-size:14px}
      #${NS}-modal .${NS}-md{display:flex;flex-direction:column;gap:8px;color:#ccc}
      #${NS}-modal .${NS}-md:empty{display:none}
      #${NS}-modal .${NS}-md h4{color:#fff;font-size:14px;font-weight:bold;margin-top:4px}
      #${NS}-modal .${NS}-md ul,#${NS}-modal .${NS}-sites{padding-left:18px;display:flex;flex-direction:column;gap:3px;list-style:disc}
      #${NS}-modal .${NS}-md figure{display:flex;flex-direction:column;gap:4px}
      #${NS}-modal .${NS}-md img{max-width:100%;height:auto;border-radius:6px;border:1px solid #3a3a3a;align-self:flex-start}
      #${NS}-modal .${NS}-md figcaption{color:#888;font-size:12px}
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

  // Script frog icons. Each script sends its own symbol drawing as `iconPath` (SVG path data:
  // white line drawing, 120 x 120 grid, stroke 7), and versions.json carries the same for
  // scripts that aren't installed, so a new script never needs a hub update. Only path data
  // is accepted (letters for path commands, numbers, spaces, commas, dots and minus signs).
  const safePath = (d) => (typeof d === 'string' && /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]{1,1500}$/.test(d) ? d : '');
  // Older scripts may name a symbol with `icon` instead; these names are kept for them only.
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

  // Lily Pad mark (the hub's own icon): a lily pad on its own, no frog tile. A round leaf seen
  // from above, in the brand greens, with the notch cut out towards the top right (45°) and
  // three veins.
  let padSeq = 0;
  const hubMark = (size) => {
    const id = NS + '-pad' + (++padSeq);
    return `<svg class="${NS}-mark" viewBox="0 0 120 120" width="${size}" height="${size}" aria-hidden="true">
      <mask id="${id}" maskUnits="userSpaceOnUse" x="0" y="0" width="120" height="120"><rect width="120" height="120" fill="#fff"/><path d="M60 60L99 -10L130 21Z" fill="#000"/></mask>
      <g mask="url(#${id})"><circle cx="60" cy="60" r="54" fill="${BRAND.frog}"/>
      <path d="M60 60V98M60 60L33 87M60 60H22" fill="none" stroke="${BRAND.deep}" stroke-width="6" stroke-linecap="round"/></g></svg>`;
  };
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
    a.setAttribute('aria-label', 'Lily Pad');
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
    // Paint: copy what Torn actually draws its icons with. Torn sets some of it in attributes and some
    // in its style sheets (often a gradient and a shading filter, e.g. url(#...)), so read the
    // computed fill and filter of each icon's drawing and use the most common (the current page's
    // icon is coloured differently, so it's outvoted). Attributes are the fallback.
    const drawn = svgs.map((x) => x.querySelector('path, circle, rect, polygon, ellipse')).filter(Boolean);
    const computed = (prop) => mostCommon(drawn.map((x) => { try { const v = getComputedStyle(x)[prop]; return v && v !== 'none' ? v : ''; } catch (e) { return ''; } }));
    const shapes = svgs.map((x) => x.querySelector('[fill],[filter]')).filter(Boolean);
    const fill = computed('fill') || svg.getAttribute('fill') || mostCommon(shapes.map((x) => x.getAttribute('fill'))) || 'currentColor';
    const filter = computed('filter') || svg.getAttribute('filter') || mostCommon(shapes.map((x) => x.getAttribute('filter')));
    glyph.setAttribute('fill', fill);
    if (filter) glyph.setAttribute('filter', filter);
    iconHolder.appendChild(svg);

    const label = make(ref.label ? ref.label.tagName : 'span', shared(same.map((p) => p.label)));
    label.textContent = 'Fat Frog';
    a.appendChild(label);

    root.id = BTN_ID;
    root.dataset.fatfrogHub = 'menu'; // marker other scripts (e.g. MMF) can look for
    // No title attribute: on phones it becomes a tooltip that can get stuck. The link carries an aria-label.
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
  // Called after any change on the page, so it only writes what is actually different: an unchanged write
  // still counts as a page change and would wake every other script's page watcher.
  const setAttr = (el, k, v) => { if (v == null) { if (el.hasAttribute(k)) el.removeAttribute(k); } else if (el.getAttribute(k) !== v) el.setAttribute(k, v); };
  function markLauncher() {
    const kind = problems().length ? 'bad' : updatesCount() ? 'update' : '';
    const btn = document.getElementById(BTN_ID);
    if (btn) {
      btn.querySelectorAll('path[data-ffh-glyph]').forEach((p) => {
        const fill = kind ? `url("#${p.dataset.ffhGlyph}-${kind}")` : '';
        if (p.style.fill !== fill) p.style.fill = fill;
      });
      const a = btn.querySelector('a');
      if (a) setAttr(a, 'aria-label', kind === 'bad' ? 'Lily Pad needs attention' : kind === 'update' ? 'Fat Frog update available' : 'Lily Pad');
      // For other scripts (e.g. Mobile Menu Folders): data-fatfrog-alert="bad" | "update", absent when fine.
      setAttr(btn, 'data-fatfrog-alert', kind || null);
      // New script released: a small green dot on the frog, alongside any red or blue colouring.
      const n = state.newScriptDot !== false ? newIds().length : 0;
      let dot = btn.querySelector('.' + NS + '-newdot');
      if (n && !dot && a) { dot = document.createElement('span'); dot.className = NS + '-newdot'; dot.setAttribute('aria-hidden', 'true'); a.appendChild(dot); }
      if (!n && dot) dot.remove();
      setAttr(btn, 'data-fatfrog-new', n ? String(n) : null);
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
    bar.innerHTML = `${ICON}<div class="msg"><b>Lily Pad:</b> ${list.map((p) => `<div>${esc(p.text)}</div>`).join('')}</div>
      <button class="${NS}-btn primary" data-act="open">Open Lily Pad</button>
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
  let pickLeft = 0;   // scroll position of the "This page" frog row
  let mountSeq = 0;

  function openModal() {
    if (isOpen()) return;
    const ov = document.createElement('div');
    ov.id = NS + '-overlay';
    ov.innerHTML = `<div id="${NS}-modal" role="dialog" aria-label="Lily Pad"></div>`;
    ov.addEventListener('click', (e) => {
      if (e.target === ov) { closeModal(); return; }
      const t = e.target.closest ? e.target.closest('[data-upd],[data-upd-later],[data-notes-tab],[data-notes-unfold],[data-reload]') : null;
      if (!t) return;
      if (t.hasAttribute('data-reload')) { location.reload(); return; } // your tap: one page load
      if (t.hasAttribute('data-notes-unfold')) { const box = t.closest('.' + NS + '-notes'); box.querySelector('.s').hidden = true; box.querySelector('.f').hidden = false; return; }
      if (t.dataset.notesTab) { openPage(t.dataset.notesTab, DETAILS_TAB); return; }
      const redraw = () => { if (page) renderPage(); else renderModal(); };
      if (t.dataset.upd) setTimeout(() => { markUpdating(t.dataset.upd); redraw(); }, 0); // the link still opens the install page
      else { unmarkUpdating(t.dataset.updLater); redraw(); }
    });
    document.body.appendChild(ov);
    document.addEventListener('keydown', onKey);
    renderModal();
  }
  function closeModal() {
    page = null;
    keyOpen = null;
    const ov = document.getElementById(NS + '-overlay');
    if (ov) ov.remove();
    document.removeEventListener('keydown', onKey);
  }
  function onKey(e) {
    if (e.key !== 'Escape') return;
    if (page) { page = null; renderModal(); } else closeModal();
  }

  // The Shared API key section folds away. It starts open when something needs doing (no key, a key that
  // doesn't work, a script it doesn't cover) and closed otherwise; your own open/close is kept while the
  // window is open.
  let keyOpen = null;
  const keyOpenNow = () => (keyOpen !== null ? keyOpen : !activeKey() || !currentInfo() || problems().length > 0);
  function keySummary() {
    if (!activeKey()) return 'not set';
    const info = currentInfo();
    if (!info) return state.keyError ? 'not working' : 'not checked yet';
    return (problems().length ? '⚠ ' : '✓ ') + esc(info.name) + ' · ' + esc(info.access);
  }
  function keyStatusText() {
    const src = keySource();
    if (src === 'none') return 'No key set. Scripts that need one will use their own key, if they have one.';
    const info = currentInfo();
    const who = info ? ` · ${esc(info.name)} [${esc(info.id)}] · ${esc(info.access)}` : state.keyError ? ` · not working: ${esc(state.keyError)}` : ' · not checked yet';
    return 'Shared key saved' + who;
  }

  // Only shown when a script isn't covered: no key while one is needed, a key below the level a
  // script needs, or a custom key missing a selection. When everything is covered there's nothing
  // to say, so nothing is shown.
  function needBox() {
    if (!problems().some((p) => p.name)) return '';
    const rec = recommendation();
    const info = currentInfo();
    const short = info && !info.custom && info.rank < rec.need;
    return `<div class="${NS}-need warn">
      <div>Your connected scripts need a <b>${LEVEL_NAMES[rec.need]}</b> key (${esc(rec.by.join(', '))}).
      ${!activeKey() ? ' No key is set: paste one above.' : ''}
      ${short ? ` Your key is <b>${esc(info.access)}</b>, so make a new ${LEVEL_NAMES[rec.need]} key and paste it above.` : ''}
      ${info && info.custom ? ' You have a custom key, and at least one script needs a selection it doesn\'t include (see the script list).' : ''}</div>
      <div class="${NS}-row"><a class="${NS}-btn sm" href="${NEW_KEY_URL}" target="_blank" rel="noopener">Create a key on Torn</a></div>
    </div>`;
  }

  // Update notes for a strip: short, with Read more when cut. Read more opens the script's Details tab
  // (full notes under Latest changes) when it has one, or unfolds the full text in place.
  function notesHTML(notes, id) {
    if (!notes) return '';
    const cut = shortNotes(notes);
    if (cut === notes) return `<div>${esc(notes)}</div>`;
    if (id && aboutOf(id) && seen[id]) return `<div>${esc(cut)} <button type="button" class="${NS}-more-link" data-notes-tab="${esc(id)}">Read more</button></div>`;
    return `<div class="${NS}-notes"><span class="s">${esc(cut)} <button type="button" class="${NS}-more-link" data-notes-unfold>Read more</button></span><span class="f" hidden>${esc(notes)}</span></div>`;
  }
  // A newer Lily Pad: a blue bar under the title, with what's new (the new version's @fatfrog-notes).
  function hubUpdateHTML() {
    const u = updateFor(HUB_ID, VERSION);
    if (!u) return '';
    // After Update is pressed: yellow "Updating" with Reload (Lily Pad runs on every page) and Update cancelled,
    // until the new version runs.
    const to = updatingTo({ id: HUB_ID, version: VERSION });
    if (to) return `<div class="${NS}-hubupd wait"><div class="txt"><b>Updating Lily Pad to v${esc(to)}</b><div>Reload this page to finish. The bar goes once the new version runs.</div></div>
      <span class="${NS}-row"><button class="${NS}-btn sm primary" data-reload>Reload</button><button class="${NS}-btn sm" data-upd-later="${HUB_ID}">Update cancelled</button></span></div>`;
    return `<div class="${NS}-hubupd"><div class="txt"><b>Lily Pad v${esc(u.version)} is ready</b>${notesHTML(u.notes)}</div>
      ${u.install ? `<a class="${NS}-btn primary blue" data-upd="${HUB_ID}" href="${esc(u.install)}" target="_blank" rel="noopener">Update</a>` : ''}</div>`;
  }
  // A script with a newer version: a blue strip across the bottom of its row in Your scripts, like Lily Pad's
  // own update bar, with what's new (the new version's @fatfrog-notes) and an Update button.
  // After Update is pressed: a yellow "Updating" strip with a button to a page where the script runs (where
  // it reports its new version), and Update cancelled to bring the blue strip back.
  function scriptUpdateStrip(s, where) {
    const u = updateFor(s.id, s.version);
    if (!u) return '';
    const cls = `${NS}-supd${where ? ' ' + where : ''}`;
    const to = updatingTo(s);
    if (to) {
      // Running here, site-wide, or no page to visit: a Reload button (one tap, one page load). Otherwise Go to.
      const reload = live.has(s.id) || s.siteWide || !s.pageUrl;
      const go = reload ? `<button class="${NS}-btn sm primary" data-reload>Reload</button>`
        : `<a class="${NS}-btn sm primary" href="${esc(s.pageUrl)}">Go to ${esc(s.pageName || 'its page')}</a>`;
      const how = reload ? 'Reload this page to finish.' : `Visit ${esc(s.pageName || 'its page')} to finish.`;
      return `<div class="${cls} wait"><div class="txt"><b>Updating to v${esc(to)}</b><div>${how} Lily Pad sees the new version once it runs.</div></div>
        <span class="${NS}-row">${go}<button class="${NS}-btn sm" data-upd-later="${esc(s.id)}">Update cancelled</button></span></div>`;
    }
    return `<div class="${cls}"><div class="txt"><b>v${esc(u.version)} is ready</b>${notesHTML(u.notes, s.id)}</div>
      ${u.install ? `<a class="${NS}-btn sm primary blue" data-upd="${esc(s.id)}" href="${esc(u.install)}" target="_blank" rel="noopener">Update</a>` : ''}</div>`;
  }
  function updateStatusText() {
    if (!latest.checked) return state.checkUpdates ? 'Not checked yet.' : 'Update checks are off.';
    const when = new Date(latest.checked).toLocaleString();
    if (latest.error) {
      const why = /failed to fetch|networkerror|load failed/i.test(latest.error) ? "blocked by Torn's page rules" : esc(latest.error);
      return `Last check ${esc(when)}: ${why}. Lily Pad will try again in 6 hours.`;
    }
    const n = updatesCount();
    return `Last checked ${esc(when)}${latest.via ? ' (via ' + esc(latest.via) + ')' : ''}. ` + (n ? `${n} update${n > 1 ? 's' : ''} available.` : 'Everything is up to date.');
  }

  // A connected script's settings, shown as a page inside the hub. The hub draws the frame
  // (back arrow, name, tabs); the script draws each tab's content into the page.
  // A script's tabs: its own (or one "Settings" tab), plus "Details" when the version list has a
  // Details page for it. Lily Pad draws the Details tab itself, so scripts don't need to.
  function tabsFor(s) {
    const own = s.tabs && s.tabs.length ? s.tabs : [{ id: 'main', label: 'Settings' }];
    return aboutOf(s.id) ? own.concat([{ id: DETAILS_TAB, label: 'Details' }]) : own;
  }
  function openPage(id, tab, multi) {
    const s = seen[id];
    if (!s) return;
    const tabs = tabsFor(s);
    page = { id, tab: (tabs.find((t) => t.id === tab) || tabs[0]).id, multi: !!multi };
    renderPage();
  }
  // The name of the Torn page you're on (e.g. "Hospital"), from the page title the shared Fat
  // Frog button sits in. Empty if the page has no readable title.
  function pageTitle() {
    const host = document.querySelector('div[class^="titleContainer"], div[class*=" titleContainer"], .content-title');
    if (!host) return '';
    const el = (host.querySelector('h4, h1, h2') || host).cloneNode(true);
    el.querySelectorAll('#fatfrog-cog, button, svg, script, style').forEach((n) => n.remove());
    return (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 40);
  }
  // Scripts running on this page that have settings (for the shared Fat Frog button).
  const pageScripts = () => [...live.values()].filter((s) => !s.siteWide && (s.hasSettings || (s.tabs && s.tabs.length)))
    .sort((a, b) => a.name.localeCompare(b.name));
  // "This page": opened by the shared Fat Frog button. One script goes straight to its page;
  // several show a picker row above the chosen script's tabs.
  function openThisPage() {
    pickLeft = 0;
    const list = pageScripts();
    if (!list.length) return;
    openPage(list[0].id, '', list.length > 1);
  }
  // Bottom of every script's page: what the hub knows about it, and (when it isn't running on
  // this page) Remove from this list. A running script would only reappear, so it isn't offered.
  function pageFootHTML(s) {
    if (!s || !s.id) return '';
    const on = live.has(s.id);
    const when = s.lastSeen ? new Date(s.lastSeen).toLocaleString() : '';
    return `<div class="${NS}-h">In Lily Pad</div>
      <div class="${NS}-muted">${esc(s.name)}${s.version ? ' v' + esc(s.version) : ''} · ${on ? 'running on this page' : 'last seen ' + esc(when)}</div>
      <div class="tags">${visibilityTag(s)}${keyTag(s)}</div>
      ${scriptUpdateStrip(s, 'foot')}
      ${on ? '' : `<div class="${NS}-forget"><button class="${NS}-btn sm" data-forget>Remove from this list</button></div>`}`;
  }
  function wirePageFoot(m, s) {
    const btn = m.querySelector('.' + NS + '-pagefoot [data-forget]');
    if (!btn) return;
    btn.addEventListener('click', () => {
      const box = btn.parentElement;
      box.innerHTML = `<div class="${NS}-confirm"><span>Remove ${esc(s.name)} from this list? It comes back if the script runs again. Its own settings aren't touched.</span>
        <span class="${NS}-row"><button class="${NS}-btn sm danger" data-yes>Remove</button><button class="${NS}-btn sm" data-no>Cancel</button></span></div>`;
      box.querySelector('[data-yes]').addEventListener('click', () => {
        delete seen[s.id]; writeJSON(SEEN, seen); updateAlert(); page = null; renderModal();
      });
      box.querySelector('[data-no]').addEventListener('click', () => { renderPage(); });
    });
  }

  // The tab row sticks just under the title bar while a settings page scrolls. The title bar's height
  // depends on the phone (font size, screen scale), so it's measured rather than guessed: a guess that's
  // too big leaves a thin gap where the settings show through. Rounded down, so the tabs tuck a fraction
  // of a pixel under the title bar (which sits on top) instead of leaving a gap.
  function fitTabs() {
    const m = document.getElementById(NS + '-modal');
    const head = m && m.querySelector('.' + NS + '-head');
    const tabs = m && m.querySelector('.ffs-tabs');
    if (head && tabs) tabs.style.top = Math.floor(head.getBoundingClientRect().height) + 'px';
  }
  window.addEventListener('resize', () => { if (page) fitTabs(); }, { passive: true });

  function renderPage() {
    const m = document.getElementById(NS + '-modal');
    if (!m || !page) return;
    if (page.about) { renderAbout(m, page.about); return; }
    if (page.presets) { renderPresets(m); return; }
    const s = seen[page.id] || { id: page.id, name: page.id, tabs: [] };
    const tabs = tabsFor(s);
    const mount = NS + '-page-' + (++mountSeq);
    const others = page.multi ? pageScripts() : [];
    const multi = others.length > 1;
    m.innerHTML = `
      <div class="${NS}-head"><div class="t"><button class="${NS}-back" data-act="back" aria-label="Back to Lily Pad">‹</button>
        ${multi ? `<b>${esc(pageTitle() || 'This page')}</b><small>${others.length} Fat Frog scripts</small>` : `<b>${esc(s.name)}</b><small>${esc(s.version ? 'v' + s.version : '')}</small>`}</div>
        <button class="${NS}-x" data-act="close" aria-label="Close">×</button></div>
      ${multi ? `<div class="ffs-pick">${others.map((o) => `<button type="button" data-pick="${esc(o.id)}"${o.id === page.id ? ' class="on"' : ''}>${frogIcon(o, 24)}<span>${esc(o.name)}</span></button>`).join('')}</div>` : ''}
      ${tabs.length > 1 ? `<div class="ffs-tabs">${tabs.map((t) => `<button type="button" data-tab="${esc(t.id)}"${t.id === page.tab ? ' class="on"' : ''}>${esc(t.label)}</button>`).join('')}</div>` : ''}
      <div class="${NS}-page" id="${mount}"></div>
      <div class="${NS}-pagefoot">${pageFootHTML(s)}</div>`;
    m.querySelector('[data-act="back"]').addEventListener('click', () => { page = null; renderModal(); });
    m.querySelector('[data-act="close"]').addEventListener('click', closeModal);
    m.querySelectorAll('.ffs-tabs [data-tab]').forEach((b) => b.addEventListener('click', () => { page.tab = b.dataset.tab; renderPage(); }));
    m.querySelectorAll('.ffs-pick [data-pick]').forEach((b) => b.addEventListener('click', () => { pickLeft = m.querySelector('.ffs-pick').scrollLeft; openPage(b.dataset.pick, '', true); }));
    // Frog row: one line that scrolls sideways on phones. Keep its scroll position when switching
    // script, keep the selected script in view, and fade the edge that has more to scroll to.
    const row = m.querySelector('.ffs-pick');
    if (row) {
      const edges = () => {
        const max = row.scrollWidth - row.clientWidth;
        row.classList.toggle('fade-l', row.scrollLeft > 2);
        row.classList.toggle('fade-r', max > 2 && row.scrollLeft < max - 2);
      };
      row.addEventListener('scroll', edges, { passive: true });
      row.scrollLeft = pickLeft;
      const on = row.querySelector('button.on');
      if (on && (on.offsetLeft - row.offsetLeft < row.scrollLeft || on.offsetLeft - row.offsetLeft + on.offsetWidth > row.scrollLeft + row.clientWidth)) {
        row.scrollLeft = Math.max(0, on.offsetLeft - row.offsetLeft - (row.clientWidth - on.offsetWidth) / 2);
      }
      edges();
    }
    fitTabs();
    wirePageFoot(m, s);
    m.scrollTop = 0;
    if (page.tab === DETAILS_TAB) {
      const x = aboutOf(page.id);
      m.querySelector('#' + mount).innerHTML = aboutBodyHTML(x);
      loadAboutMd(m, x);
      return;
    }
    if (isOff(page.id) || (stopped.has(page.id) && !live.has(page.id))) {
      const off = isOff(page.id);
      m.querySelector('#' + mount).innerHTML = `<div class="${NS}-list"><div class="${NS}-muted">${esc(s.name)} is ${off ? 'switched off' : 'switched on, from the next page load'}, so its settings can't be shown here.${off ? ' Switch it on, then reload.' : ''}</div>
        <div class="${NS}-row">${off ? `<button class="${NS}-btn primary" data-sw-on>Switch on</button>` : `<button class="${NS}-btn primary" data-reload>Reload</button>`}</div></div>`;
      const b = m.querySelector('[data-sw-on]');
      if (b) b.addEventListener('click', () => { setOff(page.id, false); renderPage(); });
      return;
    }
    if (!live.has(page.id)) {
      const go = s.pageUrl
        ? `<div class="${NS}-muted">Use the button below to go to a page where it runs.</div>
          <div class="${NS}-row"><a class="${NS}-btn primary" href="${esc(s.pageUrl)}">Go to ${esc(s.pageName || 'its page')}</a></div>`
        : `<div class="${NS}-muted">Open a Torn page where it runs to change them.</div>`;
      m.querySelector('#' + mount).innerHTML = `<div class="${NS}-list"><div class="${NS}-muted">${esc(s.name)} isn't running on this page, so its settings can't be shown here.</div>${go}</div>`;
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

  // ---------- Back up settings (export / import) ----------
  // Everything stays on this device: export copies text (or saves a file), import reads pasted text (or a
  // file you pick). Only keys an installed script declared are ever written, and API keys are never included.
  const BACKUP_TAG = 'fatfrog-lily-pad-settings';
  const HUB_STORAGE = [{ key: STORE, omit: ['apiKey', 'keyInfo', 'keyError', 'updated'] }, { key: SWITCH, omit: ['seen'] }];
  const storageOf = (id) => (id === HUB_ID ? HUB_STORAGE : (seen[id] && seen[id].storage) || []);
  const parseObj = (t) => { try { const v = JSON.parse(t); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch (e) { return null; } };
  function makeBackup() {
    const out = { [BACKUP_TAG]: 1, made: new Date().toISOString(), scripts: {} };
    let n = 0;
    [HUB_ID].concat(Object.keys(seen).filter((id) => id !== HUB_ID)).forEach((id) => {
      const values = {};
      storageOf(id).forEach(({ key, omit }) => {
        let raw = localStorage.getItem(key);
        if (raw == null) return;
        if (omit.length) {
          const o = parseObj(raw);
          if (!o) return;
          omit.forEach((f) => delete o[f]);
          raw = JSON.stringify(o);
        }
        values[key] = raw;
      });
      if (!Object.keys(values).length) return;
      out.scripts[id] = { name: id === HUB_ID ? 'Lily Pad' : seen[id].name, version: id === HUB_ID ? VERSION : seen[id].version, values };
      n++;
    });
    return { text: JSON.stringify(out), count: n };
  }
  // What an import would change: scripts installed here with something to restore, and the rest (skipped).
  function readBackup(text) {
    if (!text || text.length > 2e6) return { error: 'That isn\u2019t a Lily Pad settings backup.' };
    const b = parseObj(text.trim());
    if (!b || b[BACKUP_TAG] !== 1 || !b.scripts || typeof b.scripts !== 'object') return { error: 'That isn\u2019t a Lily Pad settings backup.' };
    const use = [], skip = [];
    Object.keys(b.scripts).slice(0, 100).forEach((id) => {
      const e = b.scripts[id] || {};
      const name = id === HUB_ID ? 'Lily Pad' : (seen[id] && seen[id].name) || String(e.name || id).slice(0, 80);
      const decl = id === HUB_ID || seen[id] ? storageOf(id) : [];
      const values = {};
      decl.forEach(({ key, omit }) => {
        const v = e.values && e.values[key];
        if (typeof v !== 'string' || v.length > 5e5) return;
        if (omit.length) {
          const o = parseObj(v);
          if (!o) return;
          omit.forEach((f) => delete o[f]);
          values[key] = { obj: o, omit };
        } else values[key] = { raw: v };
      });
      if (Object.keys(values).length) use.push({ id, name, values });
      else skip.push(name);
    });
    return { use, skip, made: String(b.made || '').slice(0, 10) };
  }
  function restoreBackup(plan) {
    plan.use.forEach(({ values }) => Object.keys(values).forEach((key) => {
      const v = values[key];
      if (v.raw != null) { localStorage.setItem(key, v.raw); return; }
      // Fields that are never restored (e.g. an own API key) keep their current value on this device.
      const cur = parseObj(localStorage.getItem(key)) || {};
      v.omit.forEach((f) => { if (f in cur) v.obj[f] = cur[f]; });
      localStorage.setItem(key, JSON.stringify(v.obj));
    }));
    state = Object.assign({}, DEFAULTS, readJSON(STORE, {}));
    sw = cleanSwitch(readJSON(SWITCH, {}));
    if (sw.off.length) saveSwitch(); // fresh "seen", so scripts switched off in the backup stay off from the first load
  }
  // In-app browsers (Ultimata, Torn PDA and other apps' built-in web views) can crash on a file made in the
  // page, so Save as file is only offered in ordinary browsers. Copy works everywhere.
  const inAppBrowser = () => {
    const ua = navigator.userAgent || '';
    return /; wv\)/.test(ua) || (/iPhone|iPad|iPod/.test(ua) && !/Safari\//.test(ua)) || typeof window.flutter_inappwebview !== 'undefined';
  };
  let bkOpen = false, bkText = ''; // kept when the window redraws (e.g. a script starts up)
  function backupHTML() {
    return `<details class="${NS}-sec ${NS}-terms" id="${NS}-backup"${bkOpen ? ' open' : ''}>
        <summary class="${NS}-h">Back up settings</summary>
        <div class="${NS}-muted">Copy the settings of Lily Pad and every Fat Frog script installed here, to paste on another device or keep safe. API keys are never included.</div>
        <div class="${NS}-row"><button class="${NS}-btn primary" data-act="bk-copy">Copy settings</button>${inAppBrowser() ? '' : `<button class="${NS}-btn" data-act="bk-save">Save as file</button>`}</div>
        <textarea class="${NS}-ta" id="${NS}-bk-text" rows="4" spellcheck="false" placeholder="Paste a settings backup here to restore it">${esc(bkText)}</textarea>
        <div class="${NS}-row"><button class="${NS}-btn" data-act="bk-check">Restore pasted settings</button>${inAppBrowser() ? '' : `<button class="${NS}-btn" data-act="bk-file">Restore from file</button>`}<input type="file" id="${NS}-bk-file" accept=".json,.txt,application/json,text/plain" hidden></div>
        <div class="${NS}-status" id="${NS}-bk-status"></div>
        <div id="${NS}-bk-plan"></div>
      </details>`;
  }
  function wireBackup(m) {
    const ta = m.querySelector('#' + NS + '-bk-text');
    const st = m.querySelector('#' + NS + '-bk-status');
    const planBox = m.querySelector('#' + NS + '-bk-plan');
    const sec = m.querySelector('#' + NS + '-backup');
    sec.addEventListener('toggle', () => { bkOpen = sec.open; });
    ta.addEventListener('input', () => { bkText = ta.value; });
    const say = (t, cls) => { st.className = `${NS}-status${cls ? ' ' + cls : ''}`; st.textContent = t; };
    m.querySelector('[data-act="bk-copy"]').addEventListener('click', () => {
      const { text, count } = makeBackup();
      ta.value = bkText = text;
      planBox.innerHTML = '';
      const done = () => say(`Copied the settings of ${count} script${count === 1 ? '' : 's'}. Paste them into Lily Pad on your other device.`, 'ok');
      const manual = () => { ta.focus(); ta.select(); say('Copy the text in the box (it\u2019s selected).'); };
      try { navigator.clipboard.writeText(text).then(done, manual); } catch (e) { manual(); }
    });
    const saveBtn = m.querySelector('[data-act="bk-save"]');
    if (saveBtn) saveBtn.addEventListener('click', () => {
      const { text, count } = makeBackup();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      a.download = 'fat-frog-settings-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
      say(`Saved the settings of ${count} script${count === 1 ? '' : 's'}.`, 'ok');
    });
    const check = (text) => {
      const plan = readBackup(text);
      if (plan.error) { planBox.innerHTML = ''; say(plan.error, 'err'); return; }
      if (!plan.use.length) { planBox.innerHTML = ''; say('None of the scripts in this backup are installed here.', 'err'); return; }
      say('');
      planBox.innerHTML = `<div class="${NS}-need warn"><div><b>Replace the settings of:</b> ${plan.use.map((x) => esc(x.name)).join(', ')}</div>
        ${plan.skip.length ? `<div class="${NS}-muted">Not installed here, skipped: ${plan.skip.map(esc).join(', ')}</div>` : ''}
        <div class="${NS}-muted">${plan.made ? 'Backup from ' + esc(plan.made) + '. ' : ''}Your API keys here are kept.</div>
        <div class="${NS}-row"><button class="${NS}-btn primary" data-act="bk-go">Replace settings</button><button class="${NS}-btn" data-act="bk-cancel">Cancel</button></div></div>`;
      planBox.querySelector('[data-act="bk-cancel"]').addEventListener('click', () => { planBox.innerHTML = ''; });
      planBox.querySelector('[data-act="bk-go"]').addEventListener('click', () => {
        restoreBackup(plan);
        bkText = ''; ta.value = '';
        planBox.innerHTML = `<div class="${NS}-need"><div><b>Settings restored.</b> Reload so your scripts use them.</div>
          <div class="${NS}-row"><button class="${NS}-btn primary" data-reload>Reload</button></div></div>`;
      });
    };
    m.querySelector('[data-act="bk-check"]').addEventListener('click', () => check(ta.value));
    const file = m.querySelector('#' + NS + '-bk-file');
    const fileBtn = m.querySelector('[data-act="bk-file"]');
    if (fileBtn) fileBtn.addEventListener('click', () => file.click());
    file.addEventListener('change', () => {
      const f = file.files && file.files[0];
      file.value = '';
      if (!f) return;
      if (f.size > 2e6) { say('That file is too big to be a settings backup.', 'err'); return; }
      f.text().then((t) => { ta.value = bkText = t; check(t); }, () => say('That file couldn\u2019t be read.', 'err'));
    });
  }

  function renderModal() {
    const m = document.getElementById(NS + '-modal');
    if (!m) return;
    if (page) { renderPage(); return; }
    const opt = (v, cur, t) => `<option value="${v}"${v === cur ? ' selected' : ''}>${t}</option>`;
    m.innerHTML = `
      <div class="${NS}-head"><div class="t">${hubMark(30)}<b><span style="color:${BRAND.bright}">Fat Frog</span> Lily Pad</b><small>v${VERSION}</small></div><button class="${NS}-x" data-act="close" aria-label="Close">×</button></div>
      ${hubUpdateHTML()}

      <details class="${NS}-sec key ${NS}-terms ${NS}-keysec"${keyOpenNow() ? ' open' : ''}>
        <summary><span class="${NS}-h">Shared API key</span><span class="${NS}-muted">${keySummary()}</span></summary>
        <div class="${NS}-row">
          <input class="${NS}-in" id="${NS}-key" type="password" autocomplete="off" spellcheck="false" maxlength="16"
            placeholder="16-character API key" value="${esc(state.apiKey)}">
          <button class="${NS}-btn" data-act="show">Show</button>
        </div>
        <div class="${NS}-row">
          <button class="${NS}-btn primary" data-act="savekey">Save &amp; test</button>
          <button class="${NS}-btn" data-act="clearkey"${state.apiKey ? '' : ' disabled'}>Remove key</button>
        </div>
        <div class="${NS}-keyinfo"><div class="${NS}-status" id="${NS}-keystatus">${keyStatusText()}</div>
        <div class="${NS}-muted">Your key stays on this device and is only shared with your Fat Frog scripts. <a href="#${NS}-terms" data-act="terms">Terms of Service</a></div></div>
        ${needBox()}
      </details>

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
        <div class="${NS}-row set"><label for="${NS}-upd">Check for updates automatically</label>
          <div class="ctl"><button class="${NS}-btn sm" data-act="checknow">Check now</button><input type="checkbox" id="${NS}-upd" data-set="checkUpdates"${state.checkUpdates ? ' checked' : ''}></div></div>
        <div class="${NS}-row set"><label for="${NS}-newdot">Show an alert dot in the menu when a new script is released</label>
          <div class="ctl"><input type="checkbox" id="${NS}-newdot" data-set="newScriptDot"${state.newScriptDot !== false ? ' checked' : ''}></div></div>
        <div class="${NS}-muted" id="${NS}-updstatus">${updateStatusText()}</div>
      </div>

      ${backupHTML()}

      <details class="${NS}-sec ${NS}-terms" id="${NS}-terms"${activeKey() ? '' : ' open'}>
        <summary class="${NS}-h">Terms of Service</summary>
        <div class="${NS}-tos">
          <div class="k">Data Storage</div><div class="v">Only locally (this browser's storage for torn.com): your key, name and ID</div>
          <div class="k">Data Sharing</div><div class="v">Nobody. Your other Fat Frog scripts on this device can read the key.</div>
          <div class="k">Purpose of Use</div><div class="v">Public community tools (shared settings for Fat Frog scripts)</div>
          <div class="k">Key Storage &amp; Sharing</div><div class="v">Stored locally / Shared with your installed Fat Frog scripts only</div>
          <div class="k">Key Access Level</div><div class="v">Public for Lily Pad itself. Your scripts list their own needs above.</div>
        </div>
        <div class="${NS}-muted">Update check: every 6 hours Lily Pad downloads a public list of the latest Fat Frog versions from GitHub, and a script's description and screenshots when you open its Details page. Nothing about you or your key is sent. <a href="${GITHUB_PRIVACY}" target="_blank" rel="noopener">GitHub privacy statement</a>. Private scripts' updates come from the separate Fat Frog Private Scripts helper, if you have it; Lily Pad itself never contacts Greasyfork. You can turn this off in Universal settings.</div>
      </details>`;
    wireModal(m);
    wireBackup(m);
    renderScripts();
  }

  function keyTag(s) {
    const ev = evaluate(s);
    const lvl = LEVEL_NAMES[ev.need];
    // Optional keys say which level they'd use, e.g. "Optional Public key · off".
    const opt = ev.need ? `Optional ${lvl} key` : 'Optional key';
    switch (ev.status) {
      case 'ok': return ev.need ? `<span class="${NS}-tag ok" aria-label="Your key covers this script">✓ ${lvl} key</span>` : `<span class="${NS}-tag">No key needed</span>`;
      case 'optok': return `<span class="${NS}-tag ok" aria-label="Optional: your shared key covers this script">${opt} · ✓</span>`;
      case 'optown': return `<span class="${NS}-tag" aria-label="Optional: this script uses its own key">${opt} · own key</span>`;
      case 'optoff': return `<span class="${NS}-tag" aria-label="Optional: this script is not using a key">${opt} · off</span>`;
      case 'optnokey': return `<span class="${NS}-tag" aria-label="Optional: shared key chosen but none is set">${opt} · no shared key set</span>`;
      case 'optlow': return `<span class="${NS}-tag unk" aria-label="Optional: your shared key does not cover this script">${opt} · yours is too low</span>`;
      case 'optbad': return `<span class="${NS}-tag unk" aria-label="Optional: your shared key isn't working">${opt} · key not working</span>`;
      case 'optunk': return `<span class="${NS}-tag" aria-label="Optional: Save & test your key to check">${opt} · not checked</span>`;
      case 'own': return `<span class="${NS}-tag" aria-label="This script uses its own key">Own key · ${lvl}</span>`;
      case 'low': return `<span class="${NS}-tag low" aria-label="${esc(ev.missing ? 'Missing: ' + ev.missing.join(', ') : '')}">Needs ${ev.missing ? 'more selections' : lvl + ' key'}</span>`;
      case 'nokey': return `<span class="${NS}-tag low">Needs ${lvl} key</span>`;
      case 'bad': return `<span class="${NS}-tag low">Key not working</span>`;
      default: return `<span class="${NS}-tag unk" aria-label="Save & test your key to check">Needs ${lvl} · not checked</span>`;
    }
  }

  // ---------- Details page (scripts that aren't installed) ----------
  // The long description is a small Markdown file in the repo (details/<id>.md), downloaded from
  // GitHub when Details is opened, with the same download tool as the update check. Only a few
  // simple formats are understood and everything else shows as plain text, so nothing in the file
  // can run code on the page: paragraphs, "## " headings, "- " lists, **bold**, and screenshots
  // written as ![caption](img/<file>.png) on their own line, which must be in the repo's
  // details/img folder.
  const aboutCache = {};
  function inlineMd(t) {
    return esc(t).replace(/\*\*([^*]{1,200})\*\*/g, '<b>$1</b>');
  }
  function renderMd(text) {
    const out = [];
    let para = [], list = [];
    const flush = () => {
      if (para.length) out.push(`<p>${inlineMd(para.join(' '))}</p>`);
      if (list.length) out.push(`<ul>${list.map((l) => `<li>${inlineMd(l)}</li>`).join('')}</ul>`);
      para = []; list = [];
    };
    String(text || '').slice(0, 20000).replace(/\r/g, '').split('\n').forEach((raw) => {
      const l = raw.trim();
      const img = l.match(/^!\[([^\]]{0,200})\]\((img\/[a-z0-9-]{1,80}\.(?:png|jpe?g|webp))\)$/i);
      if (!l) flush();
      else if (img) { flush(); out.push(`<figure><img src="${esc(REPO_RAW + 'details/' + img[2])}" alt="${esc(img[1])}" loading="lazy">${img[1] ? `<figcaption>${esc(img[1])}</figcaption>` : ''}</figure>`); }
      else if (/^#{1,3}\s/.test(l)) { flush(); out.push(`<h4>${inlineMd(l.replace(/^#+\s*/, ''))}</h4>`); }
      else if (/^[-*]\s/.test(l)) { if (para.length) flush(); list.push(l.replace(/^[-*]\s+/, '')); }
      else { if (list.length) flush(); para.push(l); }
    });
    flush();
    return out.join('');
  }
  function aboutKeyHTML(a) {
    const k = a.key;
    if (k.level === 'none') return `<div>No API key needed.</div>`;
    const lvl = k.level === 'custom' ? 'Custom' : LEVEL_NAMES[LEVELS[k.level]];
    let cover = '';
    if (k.level !== 'custom' && activeKey() && currentInfo()) {
      const ev = evaluate({ access: k.level, selections: {} });
      cover = ev.status === 'ok' ? `<span class="${NS}-tag ok">✓ your shared key covers this</span>` : `<span class="${NS}-tag ${k.optional ? 'unk' : 'low'}">your shared key is ${esc(currentInfo().access)}</span>`;
    }
    return `<div><b>${k.optional ? 'Optional' : 'Needs a'} ${esc(lvl)} key</b> ${cover}</div>
      ${k.why ? `<div class="${NS}-muted">${esc(k.why)}</div>` : ''}
      ${k.selections.length ? `<div class="${NS}-muted">Selections: ${esc(k.selections.join(', '))}</div>` : ''}`;
  }
  // The Details content for a script: shared by the Details page of a script that isn't installed and
  // the Details tab on an installed script's settings page.
  const DETAILS_TAB = 'fatfrog-details';
  const aboutOf = (id) => { const x = allScripts()[id]; return x && x.about ? Object.assign({ id }, x) : null; };
  function aboutBodyHTML(x) {
    const a = x.about;
    const row = (k, v) => (v ? `<div class="k">${k}</div><div class="v">${esc(v)}</div>` : '');
    return `<div class="${NS}-about">
        ${x.description ? `<div class="${NS}-lead">${esc(x.description)}</div>` : ''}
        <div class="${NS}-md" data-md="${esc(x.id)}">${a.details ? `<p class="${NS}-muted">Loading the description…</p>` : ''}</div>
        <div class="${NS}-h">Where it works</div>
        <div>${a.pages.length ? a.pages.map((p) => (p.url ? `<a href="${esc(p.url)}">${esc(p.name)}</a>` : esc(p.name))).join(' · ') : 'Not stated'}</div>
        <div class="${NS}-h">API key</div>
        ${aboutKeyHTML(a)}
        <div class="${NS}-h">Outside sites</div>
        ${a.sites.length ? `<ul class="${NS}-sites">${a.sites.map((s) => `<li><b>${esc(s.host)}</b>${s.why ? ': ' + esc(s.why) : ''}${s.tos ? ` · <a href="${esc(s.tos)}" target="_blank" rel="noopener">their terms</a>` : ''}</li>`).join('')}</ul>` : `<div>None. It only talks to Torn${a.key.level !== 'none' ? ' and api.torn.com' : ''}.</div>`}
        <div class="${NS}-h">Terms of Service</div>
        <div class="${NS}-tos">${row('Data Storage', a.tos.storage)}${row('Data Sharing', a.tos.sharing)}${row('Purpose of Use', a.tos.purpose)}${row('Key Storage &amp; Sharing', a.tos.key)}${row('Key Access Level', a.tos.level)}</div>
        ${x.notes ? `<div class="${NS}-h">Latest changes${x.version ? ' (v' + esc(x.version) + ')' : ''}</div><div class="${NS}-muted">${esc(x.notes)}</div>` : ''}
      </div>`;
  }
  // Fill in the downloaded description, if that part of the page is still showing.
  function loadAboutMd(m, x) {
    if (!x.about.details) return;
    const show = (html) => { const el = m.querySelector(`[data-md="${CSS.escape(x.id)}"]`); if (el) el.innerHTML = html; };
    const key = x.id + '@' + x.version;
    if (aboutCache[key]) { show(aboutCache[key]); return; }
    download(REPO_RAW + x.about.details).then((got) => {
      aboutCache[key] = renderMd(got.text);
      show(aboutCache[key]);
    }).catch((e) => show(`<p class="${NS}-muted">Couldn't load the description (${esc(e.message || e)}).</p>`));
  }
  function renderAbout(m, id) {
    const x = aboutOf(id);
    if (!x) { page = null; renderModal(); return; }
    m.innerHTML = `
      <div class="${NS}-head"><div class="t"><button class="${NS}-back" data-act="back" aria-label="Back to Lily Pad">‹</button>
        ${frogIcon(x, 30)}<b>${esc(x.name)}</b><small>v${esc(x.version)}</small></div>
        <button class="${NS}-x" data-act="close" aria-label="Close">×</button></div>
      <div class="${NS}-page">${aboutBodyHTML(x)}</div>
      <div class="${NS}-pagefoot"><div class="${NS}-row">${x.install ? `<a class="${NS}-btn primary" data-install="${esc(x.id)}" href="${esc(x.install)}" target="_blank" rel="noopener">Install ${esc(x.name)}</a>` : ''}</div>
        <div class="${NS}-muted">Opens your script app's install page. It shows in Your scripts as "Installing" until you visit a page where it runs.</div></div>`;
    m.querySelectorAll('[data-install]').forEach((a) => a.addEventListener('click', () => markPending(a.dataset.install)));
    m.querySelector('[data-act="back"]').addEventListener('click', () => { page = null; renderModal(); });
    m.querySelector('[data-act="close"]').addEventListener('click', closeModal);
    m.scrollTop = 0;
    loadAboutMd(m, x);
  }

  // Public Fat Frog scripts from the version list that aren't installed here.
  function catalogueHTML() {
    const fresh = newIds();
    const all = allScripts();
    const list = Object.keys(all)
      .filter((id) => id !== HUB_ID && !seen[id] && !pending[id] && all[id].install)
      .map((id) => Object.assign({ id }, all[id]))
      .sort((a, b) => (fresh.includes(b.id) - fresh.includes(a.id)) || a.name.localeCompare(b.name));
    if (!list.length) return '';
    return `<details class="${NS}-more"${moreOpen ? ' open' : ''}>
      <summary><b>More Fat Frog scripts</b><span class="${NS}-muted">${list.length} not installed</span>${fresh.length && !moreOpen ? `<span class="${NS}-tag ok">${fresh.length} new</span>` : ''}</summary>
      <div class="${NS}-list">${list.map((x) => `<div class="${NS}-script dim">
        ${frogIcon(x, 34)}
        <div class="n"><div><b>${esc(x.name)}</b> <span class="${NS}-muted">v${esc(x.version)}</span>${fresh.includes(x.id) ? ` <span class="${NS}-tag ok">New</span>` : ''}${x.visibility && x.visibility !== 'public' ? ' ' + visibilityTag(x) : ''}</div>
          ${x.description ? `<div class="${NS}-muted">${esc(x.description)}</div>` : ''}</div>
        ${x.about ? `<button class="${NS}-btn sm" data-about="${esc(x.id)}">Details</button>`
          : `<a class="${NS}-btn sm primary" data-install="${esc(x.id)}" href="${esc(x.install)}" target="_blank" rel="noopener">Install</a>`}
      </div>`).join('')}</div>
    </details>`;
  }
  let moreOpen = false;

  function visibilityTag(s) {
    if (s.visibility === 'private') return `<span class="${NS}-tag priv">🔒 Private${s.audience ? ' · ' + esc(s.audience) : ''}</span>`;
    if (s.visibility === 'invite') return `<span class="${NS}-tag inv">🔑 Invite only</span>`;
    return '';
  }

  // Preset pills above Your scripts: tap one to use it. The last pill opens the Presets page.
  function pillsHTML() {
    if (!Object.keys(seen).length) return '';
    const cur = presetInUse();
    const pill = (label, i) => `<button type="button" class="${NS}-pill${cur === i ? ' on' : ''}" data-preset="${i}" aria-pressed="${cur === i}">${esc(label)}</button>`;
    return `<div class="${NS}-pills" role="group" aria-label="Presets">${pill('All on', -1)}${sw.presets.map((p, i) => pill(p.name, i)).join('')}
      <button type="button" class="${NS}-pill edit" data-act="presets">${sw.presets.length ? 'Edit presets' : '+ New preset'}</button></div>`;
  }

  // ---------- Presets page ----------
  // One tab per preset (plus "+ New"). Each tab: the preset's name, a switch for every installed script,
  // Use and Delete. Changes are saved as you make them; if the preset is the one in use, they apply too.
  let presetTab = 0;
  function newPreset() {
    if (sw.presets.length >= 12) return false;
    let n = sw.presets.length + 1;
    while (sw.presets.some((p) => p.name.toLowerCase() === ('preset ' + n))) n++;
    sw.presets.push({ name: 'Preset ' + n, off: [] });
    presetTab = sw.presets.length - 1;
    saveSwitch();
    return true;
  }
  function renderPresets(m, focusName) {
    if (!sw.presets.length) newPreset();
    presetTab = Math.min(Math.max(presetTab, 0), sw.presets.length - 1);
    const p = sw.presets[presetTab];
    const inUse = presetInUse() === presetTab;
    const ids = Object.keys(seen).sort((a, b) => String(seen[a].name).localeCompare(String(seen[b].name)));
    const anyOld = ids.some((id) => !canSwitch(id));
    m.innerHTML = `
      <div class="${NS}-head"><div class="t"><button class="${NS}-back" data-act="back" aria-label="Back to Lily Pad">‹</button><b>Presets</b><small>${sw.presets.length} of 12</small></div>
        <button class="${NS}-x" data-act="close" aria-label="Close">×</button></div>
      <div class="ffs-tabs">${sw.presets.map((x, i) => `<button type="button" data-ptab="${i}"${i === presetTab ? ' class="on"' : ''}>${esc(x.name)}</button>`).join('')}${sw.presets.length < 12 ? '<button type="button" data-act="pnew">+ New</button>' : ''}</div>
      <div class="${NS}-page ffs">
        <div class="ffs-group">Name</div>
        <input class="ffs-input" style="width:100%" id="${NS}-pname" maxlength="30" value="${esc(p.name)}" aria-label="Preset name">
        <div class="${NS}-status" id="${NS}-pstatus"></div>
        <div class="ffs-group">Scripts in this preset</div>
        ${ids.map((id) => {
          const x = seen[id];
          const ok = canSwitch(id);
          const on = !p.off.includes(id) || !ok;
          return `<div class="ffs-row ${NS}-prow"><div class="ffs-label"><span class="${NS}-pname">${frogIcon(x, 24)}${esc(x.name)}</span>${ok ? '' : '<span class="ffs-hint">Can be switched off after its next update</span>'}</div>
            <div class="ffs-ctl"><button type="button" class="ffs-switch${on ? ' on' : ''}" role="switch" aria-checked="${on}" aria-label="${esc(x.name)}" data-pid="${esc(id)}"${ok ? '' : ' disabled'}></button></div></div>`;
        }).join('')}
        <div class="ffs-note">Lily Pad itself always stays on. Scripts installed later start on in every preset.${anyOld ? ' Scripts that can\u2019t be switched off yet stay on.' : ''}</div>
        <div class="${NS}-row" style="margin-top:6px">${inUse ? `<span class="${NS}-tag ok">In use</span>` : `<button class="${NS}-btn primary" data-act="puse">Use this preset</button>`}
          <span class="${NS}-del"><button class="${NS}-btn" data-act="pdel">Delete preset</button></span></div>
        ${switchWaiting() ? `<div class="${NS}-need"><div><b>Reload to finish switching.</b> Scripts switch on or off when a page loads.</div><div class="${NS}-row"><button class="${NS}-btn primary" data-reload>Reload</button></div></div>` : ''}
      </div>`;
    const redraw = () => renderPresets(m);
    m.querySelector('[data-act="back"]').addEventListener('click', () => { page = null; renderModal(); });
    m.querySelector('[data-act="close"]').addEventListener('click', closeModal);
    m.querySelectorAll('[data-ptab]').forEach((b) => b.addEventListener('click', () => { presetTab = Number(b.dataset.ptab); redraw(); }));
    const nb = m.querySelector('[data-act="pnew"]');
    if (nb) nb.addEventListener('click', () => { if (newPreset()) renderPresets(m, true); });
    const nameIn = m.querySelector('#' + NS + '-pname');
    const st = m.querySelector('#' + NS + '-pstatus');
    nameIn.addEventListener('change', () => {
      const name = nameIn.value.replace(/\s+/g, ' ').trim().slice(0, 30);
      const say = (t) => { st.className = `${NS}-status err`; st.textContent = t; };
      if (!name) { say('A preset needs a name.'); nameIn.value = p.name; return; }
      if (name.toLowerCase() === 'all on' || sw.presets.some((x, i) => i !== presetTab && x.name.toLowerCase() === name.toLowerCase())) { say('There\u2019s already a preset called that.'); nameIn.value = p.name; return; }
      p.name = name;
      saveSwitch();
      redraw();
    });
    m.querySelectorAll('[data-pid]').forEach((b) => b.addEventListener('click', () => {
      const id = b.dataset.pid;
      const was = presetInUse() === presetTab;
      p.off = b.getAttribute('aria-checked') === 'true' ? p.off.concat(id) : p.off.filter((x) => x !== id);
      if (was) sw.off = offFor(p); // editing the preset in use: the change applies straight away
      saveSwitch();
      redraw();
    }));
    const ub = m.querySelector('[data-act="puse"]');
    if (ub) ub.addEventListener('click', () => { usePreset(presetTab); redraw(); });
    m.querySelector('[data-act="pdel"]').addEventListener('click', () => {
      const box = m.querySelector('.' + NS + '-del');
      box.innerHTML = `<span class="${NS}-confirm"><span>Delete ${esc(p.name)}?</span><button class="${NS}-btn sm danger" data-yes>Delete</button><button class="${NS}-btn sm" data-no>Cancel</button></span>`;
      box.querySelector('[data-no]').addEventListener('click', redraw);
      box.querySelector('[data-yes]').addEventListener('click', () => {
        if (presetInUse() === presetTab) sw.off = []; // deleting the preset in use: back to All on
        sw.presets.splice(presetTab, 1);
        presetTab = Math.max(0, presetTab - 1);
        saveSwitch();
        if (sw.presets.length) redraw(); else { page = null; renderModal(); }
      });
    });
    if (focusName) { nameIn.focus(); nameIn.select(); }
  }

  function renderScripts() {
    const box = document.getElementById(NS + '-scripts');
    if (!box) return;
    const moreBox = document.getElementById(NS + '-catalogue');
    if (moreBox) {
      moreBox.innerHTML = catalogueHTML();
      const d = moreBox.querySelector('details');
      // Opening the list counts as seeing every script in it: the New tags stay until Lily Pad is redrawn,
      // and the badge and menu dot go.
      if (d) d.addEventListener('toggle', () => { moreOpen = d.open; if (d.open) { markKnown(); markLauncher(); const b = d.querySelector('summary .' + NS + '-tag'); if (b) b.remove(); } });
      moreBox.querySelectorAll('[data-about]').forEach((b) => b.addEventListener('click', () => { page = { about: b.dataset.about }; renderPage(); }));
      moreBox.querySelectorAll('[data-install]').forEach((a) => a.addEventListener('click', () => { markPending(a.dataset.install); setTimeout(renderScripts, 0); }));
    }
    // Started installing, not yet seen running: "Installing", with a Go to button for its first page.
    const all = allScripts();
    const waiting = Object.keys(pending).filter((id) => !seen[id] && all[id])
      .map((id) => Object.assign({ id }, all[id])).sort((a, b) => a.name.localeCompare(b.name));
    const pendingHTML = waiting.map((x) => {
      const pg = ((x.about && x.about.pages) || []).find((p) => p.url);
      return `<div class="${NS}-script dim pend">
        <span class="${NS}-dot" aria-label="Not running yet"></span>
        ${frogIcon(x, 34)}
        <div class="n"><div><b>${esc(x.name)}</b> <span class="${NS}-muted">v${esc(x.version)}</span></div>
          <div class="tags" style="margin-top:4px"><span class="${NS}-tag unk">Installing</span></div>
          <div class="${NS}-muted">${pg ? `Visit ${esc(pg.name)} to finish: it appears here once it runs.` : 'Reload this page to finish: it appears here once it runs.'}</div></div>
        <span class="${NS}-row">${pg ? `<a class="${NS}-btn sm primary" href="${esc(pg.url)}">Go to ${esc(pg.name)}</a>` : `<button class="${NS}-btn sm primary" data-reload>Reload</button>`}<button class="${NS}-btn sm" data-unpend="${esc(x.id)}">Install cancelled</button></span>
      </div>`;
    }).join('');
    // Key problems first, then updates (ready, or part-way: Updating with Go to / Reload), then the rest, each group by name.
    const rank = (s) => { if (isOff(s.id)) return 3; const st = evaluate(s).status; return ['low', 'nokey', 'bad'].includes(st) ? 0 : updateFor(s.id, s.version) ? 1 : 2; };
    const ids = Object.keys(seen).sort((a, b) => rank(seen[a]) - rank(seen[b]) || String(seen[a].name).localeCompare(String(seen[b].name)));
    const wire = () => {
      box.querySelectorAll('[data-open]').forEach((b) => b.addEventListener('click', () => openPage(b.dataset.open, '')));
      box.querySelectorAll('[data-unpend]').forEach((b) => b.addEventListener('click', () => { delete pending[b.dataset.unpend]; writeJSON(PENDING, pending); renderScripts(); }));
    };
    if (!ids.length) {
      box.innerHTML = pendingHTML || `<div class="${NS}-muted">None of your Fat Frog scripts are installed yet.</div>`;
      wire();
      return;
    }
    const reloadNote = switchWaiting() ? `<div class="${NS}-need"><div><b>Reload to finish switching.</b> Scripts switch on or off when a page loads.</div>
      <div class="${NS}-row"><button class="${NS}-btn primary" data-reload>Reload</button></div></div>` : '';
    box.innerHTML = pillsHTML() + reloadNote + pendingHTML + ids.map((id) => {
      const s = seen[id];
      const on = live.has(id);
      const off = isOff(id);
      // Off, or about to change at the next page load.
      const swTag = off ? (on ? `<span class="${NS}-tag unk">Off after reload</span>` : `<span class="${NS}-tag">Off</span>`)
        : stopped.has(id) ? `<span class="${NS}-tag unk">On after reload</span>` : '';
      return `<div class="${NS}-script${off ? ' dim' : ''}">
        <span class="${NS}-dot${on ? ' on' : ''}" aria-label="${on ? 'Running on this page' : 'Not running on this page'}"></span>
        ${frogIcon(s, 34)}
        <div class="n">
          <div><b>${esc(s.name)}</b> <span class="${NS}-muted">${esc(s.version ? 'v' + s.version : '')}</span></div>
          <div class="tags" style="margin-top:4px">${visibilityTag(s)}${swTag}${off ? '' : keyTag(s)}</div>
        </div>
        <button class="${NS}-btn sm" data-open="${esc(id)}">Settings</button>
        ${off ? '' : scriptUpdateStrip(s)}
      </div>`;
    }).join('');
    wire();
    box.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => { usePreset(Number(b.dataset.preset)); renderScripts(); }));
    const ed = box.querySelector('[data-act="presets"]');
    if (ed) ed.addEventListener('click', () => { const fresh = !sw.presets.length; page = { presets: true }; presetTab = Math.max(0, presetInUse()); renderPage(); if (fresh) { const n = document.getElementById(NS + '-pname'); if (n) { n.focus(); n.select(); } } });
  }

  function wireModal(m) {
    const $ = (sel) => m.querySelector(sel);
    const keyIn = $('#' + NS + '-key');
    const status = $('#' + NS + '-keystatus');
    const setStatus = (el, text, cls) => { el.className = `${NS}-status${cls ? ' ' + cls : ''}`; el.innerHTML = text; };

    m.querySelector('[data-act="close"]').addEventListener('click', closeModal);
    const ks = m.querySelector('.' + NS + '-keysec');
    if (ks) ks.addEventListener('toggle', () => { keyOpen = ks.open; });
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
      if (!val) { setStatus(status, 'Enter a key first.', 'err'); return; }
      if (val && !/^[A-Za-z0-9]{16}$/.test(val)) { setStatus(status, 'A Torn API key is 16 letters and numbers.', 'err'); return; }
      const key = val;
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


  }

  // ---------- public API for scripts running in the page (@grant none / Torn PDA) ----------
  // With @grant set, Tampermonkey runs the hub slightly apart from the page, so the shortcut is put on
  // the page's own window (unsafeWindow). Firefox needs the object copied across (cloneInto).
  const pageWin = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
  const hubApi = Object.freeze({
    isHub: true,
    version: VERSION,
    settings: () => publicView(),
    getKey: () => activeKey(),
    status: () => hubStatus(),
    format,
    open: openModal,
    register: (meta) => document.dispatchEvent(new CustomEvent(EV + 'register', { detail: JSON.stringify(meta || {}) }))
  });
  try { pageWin.FatFrogHub = typeof cloneInto === 'function' ? cloneInto(hubApi, pageWin, { cloneFunctions: true }) : hubApi; }
  catch (e) { window.FatFrogHub = hubApi; }
  if (pageWin !== window) window.FatFrogHub = hubApi;

  // ---------- start ----------
  function start() {
    priv = cleanPriv(readJSON(PRIV, {}));
    if (sw.off.length && !(Date.now() - sw.seen < SEEN_MS)) saveSwitch(); // tell switched-off scripts Lily Pad is still here
    injectCSS();
    injectKit();
    applyAccent();
    ensureLauncher();
    updateAlert();
    // Two speeds: the menu button is put back on the very next frame after Torn (re)draws its
    // menu, so it appears together with the other buttons. The alert colours and alert bar are
    // heavier and not urgent, so they wait until the page has been still for 0.3 s.
    let frame = 0, t = null;
    new MutationObserver(() => {
      if (!frame && !document.getElementById(BTN_ID)) {
        frame = requestAnimationFrame(() => { frame = 0; ensureLauncher(); });
      }
      if (t) return;
      t = setTimeout(() => { t = null; ensureLauncher(); updateAlert(); }, 300);
    }).observe(document.body, { childList: true, subtree: true });
    // Torn draws its menu with React a moment after load; give it time before falling back.
    document.dispatchEvent(new CustomEvent(EV + 'ready', { detail: JSON.stringify({ version: VERSION }) }));
    backgroundCheck();
    checkUpdates(false);
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
