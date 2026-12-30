// ==UserScript==
// @name         Fat Frog Gym
// @namespace    fatfrog.torn.gym
// @version      0.10.7
// @description  One button that takes you through the gym: it trains the stat your chosen ratio needs next, moves you to the best gym for it, and offers new gyms when they open. Hank's Ratio, Baldr's Ratio or your own. Works without an API key; a key adds your gym bonuses.
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/gym.php*
// @run-at       document-end
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-gym.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-gym.user.js
// @fatfrog-id   gym
// @fatfrog-icon M42 78H78M42 62V94M78 62V94M31 69V87M89 69V87
// @fatfrog-summary One button for training: keeps your stat ratio, picks the best gym and offers new ones
// @fatfrog-notes The button now offers to move you to your next gym even when you don't have the energy to train there yet.
// @fatfrog-page Gym | https://www.torn.com/gym.php
// @fatfrog-key minimal optional
// @fatfrog-key-why Reads your perks once when the gym page opens, to show your gym bonuses, including faction steadfast, and for happy jumps, to offer the stat with your best perks and spot the Adult Novelties bonus. Your honors are read to see if you still need the Nice honor, and not again once you have it. If the page doesn't show your happiness, your bars are read, after each train
// @fatfrog-key-selections user.perks, user.honors, user.bars
// @fatfrog-tos-storage Only locally (your settings, whether you have the Nice honor and the last 4 characters of the key it was checked with, any correction to your bonuses, whether you are stacking, going for the Nice honor or in a happy jump and for which stat, and which gym offers you put off and until when)
// @fatfrog-tos-sharing Nobody
// @fatfrog-tos-purpose Personal gain (training your own stats to the ratio you chose)
// @fatfrog-tos-key Not stored / Not shared (uses the Lily Pad key); without Lily Pad: Stored / Used only for automation (its own key, on this device, never shared)
// @fatfrog-tos-level Minimal (optional; user perks, honors and bars)
// ==/UserScript==

/*
 * COMPLIANCE NOTES
 * - One press = one click on one of Torn's own buttons: Train, a gym, or Torn's Activate / Buy Membership. Opening a
 *   gym and joining it are separate requests on Torn, so they're always separate presses. Typing the
 *   number of trains into Torn's box first sends nothing. Nothing is trained, bought or changed by itself,
 *   and a press is ignored until Torn has answered the last one.
 * - Stacking and the stat locks only block clicks on Torn's Train buttons. They never send or press anything.
 * - Buying a gym always takes your own presses, and the price is on the button.
 * - The only automatic request goes to api.torn.com: your perks once when the page opens, and
 *   your honors until you have the Nice honor (and again if you change the key). If the
 *   page doesn't show your happiness, your bars too, after each train. Without a key there are no requests at all.
 * - Everything else is read from the gym page you're looking at. The page watcher only redraws this script's
 *   own bar and panel. No outside sites, no websockets.
 * - The Terms of Service are the @fatfrog-tos-* lines above. They're shown under the key box when Lily Pad
 *   isn't installed, and on Lily Pad's Details tab when it is.
 */

(function () {
  'use strict';
  if (FatFrogSwitchedOff({ id: 'gym', name: 'Fat Frog Gym', version: '0.10.7' })) return; // switched off in Lily Pad

  const VERSION = '0.10.7'; // keep in step with @version and the version given to FatFrogHubClient
  const root = document.documentElement;
  if (window.top !== window.self || root.dataset.fatfrogGym) return; // one copy per page
  root.dataset.fatfrogGym = VERSION;

  const SETTINGS = 'fatfrog:gym:settings';
  const LATER = 'fatfrog:gym:later';
  const MODE = 'fatfrog:gym:mode';
  const LEARNT = 'fatfrog:gym:learnt'; // corrections to your bonuses, worked out from your own trains
  const HONOR = 'fatfrog:gym:honor'; // { nice: last 4 characters of the key it was found with }
  const OWN_KEY = 'fatfrog:gym:own-key';
  const DAY = 24 * 60 * 60e3;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => [...(el || document).querySelectorAll(s)];
  const obj = (v) => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
  const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
  const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const digits = (t) => { const m = String(t || '').replace(/,/g, '').match(/\d+(\.\d+)?/); return m ? +m[0] : null; };
  const full = (n) => Math.ceil(n).toLocaleString('en-US');

  /* ---------------- stats and gyms ---------------- */

  const STATS = ['strength', 'defense', 'speed', 'dexterity'];
  const NAME = { strength: 'Strength', defense: 'Defense', speed: 'Speed', dexterity: 'Dexterity' };
  const PARTNER = { strength: 'speed', speed: 'strength', defense: 'dexterity', dexterity: 'defense' };
  const others = (s) => STATS.filter((x) => x !== s && x !== PARTNER[s]);
  // Torn's gyms by number: name, then gains for strength, speed, defense, dexterity (0 = can't train it).
  const GYMS = {
    1: ['Premier Fitness', 2, 2, 2, 2], 2: ['Average Joes', 2.4, 2.4, 2.8, 2.4], 3: ["Woody's Workout Club", 2.8, 3.2, 3, 2.8], 4: ['Beach Bods', 3.2, 3.2, 3.2, 0],
    5: ['Silver Gym', 3.4, 3.6, 3.4, 3.2], 6: ['Pour Femme', 3.4, 3.6, 3.6, 3.8], 7: ['Davies Den', 3.7, 0, 3.7, 3.7], 8: ['Global Gym', 4, 4, 4, 4],
    9: ['Knuckle Heads', 4.8, 4.4, 4, 4.2], 10: ['Pioneer Fitness', 4.4, 4.6, 4.8, 4.4], 11: ['Anabolic Anomalies', 5, 4.6, 5.2, 4.6], 12: ['Core', 5, 5.2, 5, 5],
    13: ['Racing Fitness', 5, 5.4, 4.8, 5.2], 14: ['Complete Cardio', 5.5, 5.8, 5.5, 5.2], 15: ['Legs, Bums and Tums', 0, 5.6, 5.6, 5.8], 16: ['Deep Burn', 6, 6, 6, 6],
    17: ['Apollo Gym', 6, 6.2, 6.4, 6.2], 18: ['Gun Shop', 6.6, 6.4, 6.2, 6.2], 19: ['Force Training', 6.4, 6.6, 6.4, 6.8], 20: ["Cha Cha's", 6.4, 6.4, 6.8, 7],
    21: ['Atlas', 7, 6.4, 6.4, 6.6], 22: ['Last Round', 6.8, 6.6, 7, 6.6], 23: ['The Edge', 6.8, 7, 7, 6.8], 24: ["George's", 7.3, 7.3, 7.3, 7.3],
    25: ['Balboas Gym', 0, 0, 7.5, 7.5], 26: ['Frontline Fitness', 7.5, 7.5, 0, 0], 27: ['Gym 3000', 8, 0, 0, 0], 28: ['Mr. Isoyamas', 0, 0, 8, 0],
    29: ['Total Rebound', 0, 8, 0, 0], 30: ['Elites', 0, 0, 0, 8], 31: ['The Sports Science Lab', 9, 9, 9, 9], 32: ['Fight Club', 10, 10, 10, 10]
  };
  const COLUMN = { strength: 1, speed: 2, defense: 3, dexterity: 4 };
  const dots = (id, stat) => (GYMS[id] ? GYMS[id][COLUMN[stat]] : 0); // checked against Torn's API, 28 Dec 2026
  // Gyms that shut when your stats drift: these stats together must be 25% above the rest.
  const GATES = { 25: ['defense', 'dexterity'], 26: ['strength', 'speed'], 27: ['strength'], 28: ['defense'], 29: ['speed'], 30: ['dexterity'] };
  const GATE_IDS = Object.keys(GATES).map(Number);
  const EDGE = 1.25;
  // How much `stat` can still gain before gym `id` shuts. Below zero: too high already.
  function room(id, stat, v) {
    const g = GATES[id];
    if (g.includes(stat)) return Infinity;
    if (g.length === 1) return v[g[0]] / EDGE - v[stat];
    return (v[g[0]] + v[g[1]]) / EDGE - STATS.filter((s) => !g.includes(s)).reduce((n, s) => n + v[s], 0);
  }
  // How much the gym's own stats must gain before it opens (0 = your stats are fine for it).
  function short(id, v) {
    const g = GATES[id], rest = STATS.filter((s) => !g.includes(s));
    const need = g.length === 1 ? Math.max(...rest.map((s) => v[s])) * EDGE : (v[rest[0]] + v[rest[1]]) * EDGE;
    return Math.max(0, need - g.reduce((n, s) => n + v[s], 0));
  }

  /* ---------------- settings and the ratio ---------------- */

  const DEFAULTS = { ratio: '', main: 'defense', custom: { strength: 25, defense: 25, speed: 25, dexterity: 25 }, offer: true, ignore: {}, long: false, jump: false, jumpMax: 0, jumpBy: 'low' };
  let S = {};
  function readSettings() {
    const s = obj(load(SETTINGS, {}));
    S = { ...DEFAULTS, ...s, custom: { ...DEFAULTS.custom, ...obj(s.custom) }, ignore: { ...obj(s.ignore) } };
    if (!(S.jumpMax > 0)) S.jumpMax = 0; // 0 = automatic, see jumpLimit()
    if (!['hank', 'baldr', 'even', 'custom'].includes(S.ratio)) S.ratio = '';
    if (!STATS.includes(S.main)) S.main = DEFAULTS.main;
    STATS.forEach((x) => { const n = Number(S.custom[x]); S.custom[x] = Number.isFinite(n) && n > 0 ? n : 0; });
  }
  function change(patch) {
    store(SETTINGS, Object.assign(obj(load(SETTINGS, {})), patch));
    readSettings();
    refresh();
  }
  readSettings();

  // What the player is doing right now: { stack: true } while saving energy for a war, { jump: when it started }.
  let mode = obj(load(MODE, {}));
  function setMode(patch) { mode = { ...mode, ...patch }; store(MODE, mode); showStack(); }
  const showStack = () => { if (mode.stack) root.dataset.ffgStack = '1'; else delete root.dataset.ffgStack; };

  // Each stat's share of the total, adding up to 1. null until one is chosen.
  function ratio(kind = S.ratio, m = S.main) {
    const r = {};
    if (kind === 'hank') { r[m] = 1.25; others(m).forEach((s) => { r[s] = 1; }); r[PARTNER[m]] = 0.35; }
    else if (kind === 'baldr') { r[m] = 1.25; r[PARTNER[m]] = 1; others(m).forEach((s) => { r[s] = 0.9; }); }
    else if (kind === 'even') STATS.forEach((s) => { r[s] = 1; });
    else if (kind === 'custom') Object.assign(r, S.custom);
    const sum = STATS.reduce((n, s) => n + (r[s] || 0), 0);
    if (!sum) return null;
    STATS.forEach((s) => { r[s] /= sum; });
    return r;
  }
  const PRESET = { hank: "Hank's Ratio", baldr: "Baldr's Ratio" };
  const highest = (v) => STATS.reduce((a, b) => (v[b] > v[a] ? b : a));
  // The two names are easy to mix up. If your stats already match one preset, and are far from the one you picked, say so.
  function fits(v) {
    if (!PRESET[S.ratio] || STATS.some((s) => S.ignore[s])) return null;
    const total = STATS.reduce((n, s) => n + v[s], 0) || 1;
    const off = (r) => STATS.reduce((n, s) => n + Math.abs(v[s] / total - r[s]), 0);
    const best = Object.keys(PRESET).flatMap((kind) => STATS.map((main) => ({ kind, main, off: off(ratio(kind, main)) }))).sort((a, b) => a.off - b.off)[0];
    return best.off < 0.06 && off(ratio()) > 0.15 ? best : null;
  }
  // The specialist gyms that go with this ratio. A ratio that only just misses one still counts: the gym is worth
  // more than the last percent of the ratio.
  const wanted = (r) => GATE_IDS.filter((id) => short(id, r) < 0.02);
  // Stats that never use one of those gyms only take room away from them.
  const spare = (r, s) => { const w = wanted(r); return w.length > 0 && !w.some((id) => GATES[id].includes(s)); };
  // So those are kept 4% under their share. Hank's and Baldr's sit exactly on the limits, and without that little
  // gap every train would shut one gym or another.
  const aim = (r) => { const t = {}; STATS.forEach((s) => { t[s] = r[s] * (spare(r, s) ? 0.96 : 1); }); return t; };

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

  const hub = FatFrogHubClient({
    id: 'gym',
    name: 'Fat Frog Gym',
    version: '0.10.7',
    access: 'minimal',
    selections: { user: ['perks', 'honors', 'bars'] },
    reason: 'Optional: shows your gym bonuses, including faction steadfast, and helps with the Nice honor',
    hasOwnKey: false,
    keyOptional: true,
    keyUse: 'shared',
    iconPath: 'M42 78H78M42 62V94M78 62V94M31 69V87M89 69V87',
    visibility: 'public',
    pageUrl: 'https://www.torn.com/gym.php',
    pageName: 'Gym',
    storage: ['fatfrog:gym:settings'],
    // Word for word the @fatfrog-page / -key / -tos header lines.
    details: {
      pages: [{ name: 'Gym', url: 'https://www.torn.com/gym.php' }],
      key: { level: 'minimal', optional: true, why: 'Reads your perks once when the gym page opens, to show your gym bonuses, including faction steadfast, and for happy jumps, to offer the stat with your best perks and spot the Adult Novelties bonus. Your honors are read to see if you still need the Nice honor, and not again once you have it. If the page doesn\'t show your happiness, your bars are read, after each train', selections: ['user.perks', 'user.honors', 'user.bars'] },
      tos: {
        storage: 'Only locally (your settings, whether you have the Nice honor and the last 4 characters of the key it was checked with, any correction to your bonuses, whether you are stacking, going for the Nice honor or in a happy jump and for which stat, and which gym offers you put off and until when)',
        sharing: 'Nobody',
        purpose: 'Personal gain (training your own stats to the ratio you chose)',
        key: 'Not stored / Not shared (uses the Lily Pad key); without Lily Pad: Stored / Used only for automation (its own key, on this device, never shared)',
        level: 'Minimal (optional; user perks, honors and bars)'
      }
    },
    settings: { tabs: [{ id: 'training', label: 'Training' }], render: (tab, box) => drawSettings(box) }
  });
  const ownKey = () => String(load(OWN_KEY, '') || '');
  // With Lily Pad: always its shared key. Without it: this script's own. Never Torn PDA's.
  const apiKey = () => (hub.installed() ? hub.key('') : ownKey());

  /* ---------------- gym bonuses (api.torn.com, once per page) ---------------- */

  let bonus = null;    // { strength: { all: 1.217, faction: 1.17 }, ... }
  let dvd = false;     // 10-star Adult Novelties: Erotic DVDs give double happiness, so happy jumps pay off for longer
  let asking = false;
  let bonusFor = '';   // the key it was asked with
  let keyError = '';
  // Two wordings are known: "+ 16% speed gym gains" and "Increases defense gym gains by 15%".
  function readPerks(d) {
    const out = { loss: 1 };
    STATS.forEach((s) => { out[s] = { all: 1, faction: 1 }; });
    Object.keys(d).filter((k) => /_perks$/.test(k) && Array.isArray(d[k])).forEach((k) => d[k].forEach((line) => {
      const t = String(line).toLowerCase().replace(/defence/g, 'defense');
      // "happiness loss in gym" is about losing happiness, "gym experience" about unlocking gyms
      const cutBy = /happ/.test(t) && /loss/.test(t) && /gym|train/.test(t) && t.match(/(\d+(?:\.\d+)?)\s*%/);
      if (cutBy) { out.loss *= Math.max(0, 1 - cutBy[1] / 100); return; }
      const m = /\bgains?\b/.test(t) && /\bgym|\btraining/.test(t) && !/experience/.test(t) && t.match(/(\d+(?:\.\d+)?)\s*%/);
      if (!m) return;
      const named = STATS.filter((s) => t.includes(s));
      (named.length ? named : STATS).forEach((s) => {
        out[s].all *= 1 + m[1] / 100; // bonuses multiply, they don't add
        if (k === 'faction_perks') out[s].faction *= 1 + m[1] / 100;
      });
    }));
    return out;
  }
  async function askPerks() {
    const key = apiKey();
    if (key === bonusFor) return;
    bonusFor = key;
    bonus = null;
    dvd = false;
    keyError = '';
    asking = !!key;
    if (key) {
      try {
        const d = await (await fetch('https://api.torn.com/user/?' + new URLSearchParams({ selections: 'perks', key, comment: 'FatFrogGym' }), { credentials: 'omit' })).json();
        if (key !== bonusFor) return;
        if (d && d.error) keyError = d.error.code === 16 ? "your key can't read perks. It needs Minimal access, or a custom key with user perks" : String(d.error.error || 'error ' + d.error.code);
        else {
          bonus = readPerks(d || {});
          dvd = Object.keys(d || {}).some((k) => /_perks$/.test(k) && Array.isArray(d[k]) && d[k].some((x) => /erotic dvd/i.test(x)));
        }
      } catch (e) { keyError = 'the Torn API could not be reached'; }
    }
    if (key === bonusFor) asking = false;
    refresh();
    redrawSettings();
    askNice();
  }

  /*
   * Happiness decides every gain, so it has to be known exactly. It's read from the bar at the top of Torn's page. If the
   * page has no such bar (some apps leave it out), it's asked from the API: after a train, or when it's 5 minutes old.
   */
  let bars = null, barsFor = '', barsAt = 0, barsError = '';
  const barsKey = (v, energy) => JSON.stringify([STATS.map((s) => v[s]), energy]);
  async function askBars(d, tries) {
    const key = apiKey(), now = barsKey(d.v, d.energy);
    if (!key || (!tries && barsFor === now && Date.now() - barsAt < 300e3)) return;
    barsFor = now;
    barsAt = Date.now();
    let again = false;
    try {
      const x = await (await fetch('https://api.torn.com/v2/user/bars?' + new URLSearchParams({ timestamp: Math.floor(Date.now() / 1000), key, comment: 'FatFrogGym' }), { credentials: 'omit' })).json();
      const b = x && x.bars;
      if (x && x.error) barsError = x.error.code === 16 ? "your key can't read your bars" : String(x.error.error || 'error ' + x.error.code);
      else if (!b || !b.happy || !Number.isFinite(b.happy.current)) barsError = "Torn's reply wasn't in the form expected";
      // From before the last train: ask again in a moment.
      else if (b.energy && b.energy.current !== d.energy && (tries || 0) < 4) again = true;
      else { barsError = ''; bars = { for: now, at: Date.now(), now: b.happy.current, max: b.happy.maximum || 0 }; }
    } catch (e) { barsError = 'the Torn API could not be reached'; }
    if (barsFor !== now) return;
    if (again) return setTimeout(() => { if (barsFor === now) askBars(d, (tries || 0) + 1); }, 4000);
    refresh();
  }

  // Do you have the Nice honor? '' = not known yet, 'no', 'yes', 'error' = couldn't be checked.
  // An honor is never taken away, so "yes" is remembered and Torn isn't asked again unless the key changes.
  let honor = '', honorError = '', honorFor = '';
  const NICE = 888; // its number in Torn's API
  const tail = (key) => key.slice(-4);
  async function askNice(again) {
    const key = apiKey();
    if (!again && key === honorFor) return;
    if (!again) { honor = ''; honorError = ''; }
    honorFor = key;
    if (!key) return;
    if (obj(load(HONOR, {})).nice === tail(key)) { honor = 'yes'; if (!again) setMode({ nice: false }); return refresh(); }
    let got = '', why = '';
    try {
      // Torn lists it under "misc", not "gym". Its description is only "Nice".
      const d = await (await fetch('https://api.torn.com/v2/user/honors?' + new URLSearchParams({ cat: 'misc', key, comment: 'FatFrogGym' }), { credentials: 'omit' })).json();
      if (d && d.error) why = d.error.code === 16 ? "your key can't read honors" : String(d.error.error || 'error ' + d.error.code);
      else {
        const h = (Array.isArray(d && d.honors) ? d.honors : []).find((x) => x && +x.id === NICE);
        if (h) got = h.is_unlocked ? 'yes' : 'no';
        else why = "it wasn't in Torn's list";
      }
    } catch (e) { why = 'the Torn API could not be reached'; }
    if (key !== honorFor) return;
    if (!got) { got = 'error'; honorError = why; }
    if (got === 'yes') store(HONOR, { nice: tail(key) });
    if (!(again && got === 'error')) honor = got;
    if (got === 'yes' && !again) setMode({ nice: false });
    refresh();
  }

  /* ---------------- reading the page ---------------- */

  const li = (stat) => $('#gymroot li[class*="' + stat + '___"]');
  const trainBtn = (stat) => { const x = li(stat); return x && $('button.torn-btn[aria-label^="Train"]', x); };
  const inputOf = (stat) => { const x = li(stat); return x && $('input[class*="input___"]', x); };
  const bar_ = (name) => { const x = $('[class*="' + name + '___"] [class*="bar-value___"]'); return x ? x.textContent.split('/').map(digits) : []; };
  let last = null; // what was read last: Torn takes the stats off the page while a gym's details are open
  // Which part of Torn's gym page is showing: 'train' (the stats), 'details' (one gym) or 'loading'.
  function readPage() {
    if (!$('#gymroot')) return null;
    const v = {}, locked = {};
    for (const s of STATS) {
      const x = li(s), n = x && digits(($('[class*="propertyValue___"]', x) || {}).textContent);
      if (n == null) break;
      v[s] = n;
      // Train switched off for this stat by a lock another script added: leave the stat alone.
      if (x.classList.contains('ult-gym-locked')) locked[s] = 1;
    }
    const stats = STATS.every((s) => v[s] != null);
    const sheet = $('#gymroot [class*="gymDetailsWrapper___"]');
    const tiles = {};
    let active = 0, open = 0;
    const title = sheet ? (($('[class*="gymTitle___"]', sheet) || {}).textContent || '').trim() : '';
    for (const b of $$('#gymroot button[class*="gymButton___"]')) {
      const m = String(($('[class*="gymIcon___"]', b) || {}).className || '').match(/gym-(\d+)___/);
      if (!m || !GYMS[m[1]]) continue;
      const id = +m[1], label = b.getAttribute('aria-label') || '';
      // Torn's own classes: none = yours, active, locked, lockedPurchased (yours, but your stats shut it). "selected" only
      // means its details are open. Anything else = for sale.
      const marks = [...b.classList].map((x) => (x.match(/^([a-z]+)___/i) || [])[1]).filter((x) => x && x !== 'gymButton' && x !== 'selected');
      const has = (c) => marks.includes(c);
      const state = has('active') ? 'active' : has('lockedPurchased') ? 'shut' : has('locked') ? 'locked' : marks.length ? 'sale' : 'yours';
      if (state === 'active') active = id;
      if (title && label.startsWith(title + '.')) open = id;
      tiles[id] = { id, b, state, cost: digits((label.match(/cost\D*([\d,]+)/i) || [])[1]), energy: digits((label.match(/usage\D*(\d+)/i) || [])[1]) || 10 };
    }
    const e = ($('#gymroot [class*="notificationText___"] [class*="energy___"]') || { textContent: '' }).textContent.split('/').map(digits);
    const energy = e[0] != null ? e : bar_('energy');
    const view = stats && active ? 'train' : sheet && active ? 'details' : 'loading';
    if (view !== 'train' && !last) return null;
    if (view === 'loading' || energy[0] == null) return last && { ...last, view: 'loading', open: 0 };
    const money = $('#user-money');
    const hb = bar_('happy'), seen = hb[0] > 0, v_ = stats ? v : last.v;
    // `sure`: the happiness is Torn's own, and up to date. A bar that says 0 is checked with the API too.
    const api = !seen && bars && bars.for === barsKey(v_, energy[0]) && Date.now() - bars.at < 300e3;
    const d = { view, open, sure: seen || !!api, v: stats ? v : last.v, locked: stats ? locked : last.locked, tiles, active, energy: energy[0], max: energy[1] || 100, happy: seen ? hb[0] : bars ? bars.now : 0, happyMax: seen ? hb[1] || 0 : bars ? bars.max : 0, cash: money ? digits(money.getAttribute('data-money') || money.textContent) : null };
    // While a stat is counting up after a train, its number isn't final. `busy` waits for that; see press().
    last = d;
    return d;
  }
  // "You gained 57,135.35 dexterity"
  function gained(stat) {
    const m = (($('#gymroot [class*="gained___"]') || {}).textContent || '').match(/gained\s+([\d,.]+)\s+(\w+)/i);
    return m && m[2].toLowerCase().replace('defence', 'defense') === stat ? digits(m[1]) : null;
  }

  /* ---------------- choosing the next step ---------------- */

  // Estimated gain of one train: the community's worked-out formula, with the slower growth above 50 million. Only
  // used to plan trains; never shown. `fix` corrects it with what your last trains really gave.
  const fix = {};
  const PART = { strength: [1600, 1700, 700], defense: [2100, -600, 1500], speed: [1600, 2000, 1350], dexterity: [1800, 1500, 1000] }; // the last is how far a gain can randomly be off
  const r4 = (x) => Math.round(x * 1e4) / 1e4;
  const moods = new Map(); // the part of the formula that only depends on happiness
  function mood(happy) {
    const h = Math.max(0, Math.min(99999, Math.round(happy)));
    let m = moods.get(h);
    if (!m) {
      m = { by: r4(1 + 0.07 * r4(Math.log(1 + h / 250))) };
      STATS.forEach((s) => { m[s] = 8 * Math.pow(h, 1.05) + PART[s][0] * (1 - Math.pow(h / 99999, 2)) + PART[s][1]; });
      if (moods.size > 5000) moods.clear();
      moods.set(h, m);
    }
    return m;
  }
  const slow = (v) => (v <= 5e7 ? v : 5e7 + (v - 5e7) / (8.77635 * Math.log10(v)));
  const unit = (stat, id, energy) => (bonus ? bonus[stat].all : 1) * dots(id, stat) * energy / 200000;
  function gain(stat, value, happy, id, energy) {
    const m = mood(happy);
    return Math.max(0.01, (fix[stat] || 1) * unit(stat, id, energy) * (slow(value) * m.by + m[stat]));
  }
  const drain = (energy) => energy * 0.5 * (bonus ? bonus.loss : 1); // on average: 40-60% of the energy, less with a perk
  function simulate(stat, d, t, n) {
    let g = 0, h = d.happy;
    for (let i = 0; i < n; i++) { g += gain(stat, d.v[stat] + g, h, t.id, t.energy); h = Math.max(0, h - drain(t.energy)); }
    return g;
  }
  const mine = (t) => t.state === 'yours' || t.state === 'active';
  const stuck = {}; // gyms Torn didn't let the button into: left alone until the page is reloaded
  const later = () => { const l = obj(load(LATER, {})); return (id) => l[id] > Date.now(); };
  let peak = 0;

  // Your gyms for a stat, best first.
  const gymsFor = (stat, d) => Object.values(d.tiles).filter((t) => mine(t) && !stuck[t.id] && dots(t.id, stat))
    .sort((a, b) => dots(b.id, stat) - dots(a.id, stat) || (b.id === d.active) - (a.id === d.active) || a.energy - b.energy);
  /*
   * Which stat next. Keeping the ratio's specialist gyms open comes first, the ratio itself second:
   *  1. If one of them is yours but shut, and it's within reach, the stats that open it go first.
   *  2. After that, the stat furthest behind its share.
   *  3. A stat with no room left before a gym shuts is passed over for the next one, even if that takes you a
   *     little off the ratio. Only if every stat would shut a gym is one allowed to.
   * Which gym: always the best one you have for that stat. The one exception is when a single train there would shut
   * a specialist gym, and a smaller train in a regular gym wouldn't.
   * The choice doesn't depend on the energy you have left: with too little for that gym, n is 0 and the button waits.
   */
  // `only`: put everything into this one stat (a happy jump).
  function plan(d, r, only) {
    const w = wanted(r).filter((id) => d.tiles[id] && ['yours', 'active', 'shut', 'sale'].includes(d.tiles[id].state));
    const keep = w.filter((id) => short(id, d.v) === 0);
    const total = STATS.reduce((n, s) => n + d.v[s], 0);
    const reopen = w.filter((id) => short(id, d.v) > 0 && short(id, d.v) < total * 0.05).sort((a, b) => short(a, d.v) - short(b, d.v))[0];
    const first = (s) => (reopen && GATES[reopen].includes(s) ? 1 : 0);
    const t = aim(r);
    const level = (s) => d.v[s] / t[s];
    const list = STATS.filter((s) => r[s] > 0 && !d.locked[s] && !S.ignore[s] && (!only || s === only)).sort((a, b) => first(b) - first(a) || level(a) - level(b) || dots(d.active, b) - dots(d.active, a));
    // Up to a quarter of your energy goes in even if less would do, so a full bar takes about four presses, not twenty.
    // With longer runs on, it's a full bar.
    peak = Math.max(peak, d.energy, d.max);
    const bar = Math.max(d.energy, d.max, 50);
    const can = (p) => ({ ...p, n: Math.min(p.n, Math.floor(d.energy / p.gym.energy)) });
    const tries = [], few = [];
    for (const stat of list) {
      const gyms = gymsFor(stat, d);
      if (!gyms.length) continue;
      const next = list.filter((s) => s !== stat).map(level).sort((a, b) => a - b)[0];
      const goal = only ? Infinity : first(stat) ? Math.max(short(reopen, d.v) * 1.002, next * t[stat] - d.v[stat] || 0) : next ? next * t[stat] - d.v[stat] : Infinity;
      const held = keep.map((id) => {
        // A stat no specialist gym needs must also leave some room for the ones they do.
        const own = GATES[id].reduce((n, s) => n + d.v[s], 0);
        return { id, left: room(id, stat, d.v) - (spare(r, stat) ? own * 0.005 : 0) };
      }).sort((a, b) => a.left - b.left);
      const cap = held.length ? held[0].left : Infinity;
      // The gain is an estimate: leave 5% to spare, or 60% until your bonuses are known (from the key, or your first train).
      const care = bonus || fix[stat] ? 1.05 : 1.6;
      const one = (gym, g, h) => gain(stat, d.v[stat] + g, h, gym.id, gym.energy);
      const gym = [gyms[0], ...gyms.slice(1).filter((x) => x.id <= 24)].find((x) => one(x, 0, d.happy) * care <= cap);
      if (!gym) { tries.push({ stat, gym: gyms[0], n: 1, shuts: held[0].id }); continue; }
      const most = Math.floor(bar / gym.energy);
      const least = Math.max(1, Math.round((S.long ? Math.max(d.max, peak / 4) : peak / 4) / gym.energy));
      let n = 0, g = 0, h = d.happy, stop = 0;
      while (n < most) {
        const x = one(gym, g, h);
        if ((g + x) * care > cap) { stop = held[0].id; break; }
        if (n >= least && g >= goal) break;
        g += x; h = Math.max(0, h - drain(gym.energy)); n++;
      }
      const p = { stat, gym, n, stop, opens: first(stat) ? reopen : 0, best: gym === gyms[0] ? 0 : gyms[0].id, saves: held.length ? held[0].id : 0 };
      if (n >= Math.min(least, most)) return can(p);
      few.push(p); // room for only a train or two: not worth changing gym for if another stat has more
    }
    if (few.length) return can(few.sort((a, b) => b.n * b.gym.energy - a.n * a.gym.energy)[0]);
    // Every stat would shut a gym: one train of the ratio's biggest stat makes room for the others again.
    const p = tries.sort((a, b) => r[b.stat] - r[a.stat])[0];
    return p ? can(p) : null;
  }

  /* ---------------- the Nice honor ---------------- */

  /*
   * The honor: your four stats together show 69 or 420 five times, with at least one of each (decimals don't count).
   * The search looks at what each stat could become with runs in your normal gyms, the last two trains in any of
   * them, and picks the cheapest set of four. It only calculates. Every train is still your own press, and the
   * route is worked out again after each one, because Torn's gains are slightly random.
   */
  const REACH = 300;      // energy per stat the search looks ahead
  const SPREAD = [-1.6, -1, -0.65, -0.3, 0, 0.3, 0.65, 1, 1.6];
  const count = (v) => { let a = 0, b = 0; for (v = Math.floor(v); v > 9; v = Math.floor(v / 10)) { if (v % 100 === 69) a++; if (v % 1000 === 420) b++; } return [a, b]; };
  function niceScore(v) {
    const c = STATS.map((s) => count(v[s])), a = c.reduce((n, x) => n + x[0], 0), b = c.reduce((n, x) => n + x[1], 0);
    // Five of one kind isn't enough, so the missing kind keeps the score at 4.
    return { n: Math.min(5, a + b, (a ? 4 : 0) + b, (b ? 4 : 0) + a), done: a > 0 && b > 0 && a + b >= 5 };
  }
  // Corrections, only once a train was further off than Torn's randomness allows: { stat: { lo, hi, by, all } }. The gyms and
  // your happiness are known, so what's left must be a bonus that isn't listed. Remembered while your listed bonus stays the same.
  const learnt = obj(load(LEARNT, {}));
  const bonusOf = (stat) => (bonus ? Math.round(bonus[stat].all * 1e6) / 1e6 : 0);
  const tuneOf = (stat) => { const x = learnt[stat]; return x && x.all === bonusOf(stat) && x.by > 0.5 && x.by < 2 ? x : null; };
  const tune = (stat) => { const x = tuneOf(stat); return x ? x.by : 1; };
  // `lo` to `hi`: what the correction can be, going by this train.
  function correct(stat, lo, hi) {
    const was = tuneOf(stat);
    if (!was && lo <= 1 && hi >= 1) return; // the numbers were right
    if (was && Math.max(lo, was.lo) <= Math.min(hi, was.hi)) { lo = Math.max(lo, was.lo); hi = Math.min(hi, was.hi); }
    // A bonus is nearly always a whole percent, so if just one fits, that's the one.
    const whole = [];
    for (let p = 50; p <= 200; p++) if (p / 100 >= lo && p / 100 <= hi) whole.push(p / 100);
    learnt[stat] = { lo, hi, by: whole.length === 1 ? whole[0] : (lo + hi) / 2, all: bonusOf(stat) };
    store(LEARNT, learnt);
  }
  const decimals = {};    // what is known of the decimals Torn doesn't show: { v, lo, hi }
  const partOf = (stat, v) => { const f = decimals[stat]; return f && f.v === v ? f : { lo: 0, hi: 1 }; };
  // Every useful end point for one stat: 'x,y' = x times 69 and y times 420.
  function* reach(stat, d, gyms) {
    const v0 = d.v[stat], part = partOf(stat, v0), out = {};
    const [a0, b0] = count(v0);
    for (let x = 0; x <= Math.min(3, a0); x++) for (let y = 0; y <= Math.min(3, b0) && x + y < 4; y++) out[x + ',' + y] = { x, y, cost: 0, end: v0 };
    if (!gyms.length) return out;
    const tally = new Uint8Array(16), found = {};
    const test = (v, sd, energy, first, left) => {
      tally.fill(0);
      let any = 0, was = -1, a = 0, b = 0;
      for (let i = 0; i < 9; i++) {
        const f = Math.floor(v + SPREAD[i] * sd);
        if (f !== was) { [a, b] = count(f); was = f; if (a > 3) a = 3; if (b > 3) b = 3; }
        if (!a && !b) continue;
        any = 1;
        for (let x = 0; x <= a; x++) for (let y = 0; y <= b; y++) tally[x * 4 + y]++;
      }
      if (!any) return;
      for (let x = 0; x < 4; x++) for (let y = 0; x + y < 4; y++) {
        const t = tally[x * 4 + y];
        if (t < 2 || (!x && !y)) continue;
        // a small preference for staying where you are
        (found[x + ',' + y] = found[x + ',' + y] || []).push({ x, y, v, sd, p: t / 9, e: energy + (first.id === d.active ? 0 : 2), gym: first, left });
      }
    };
    const g = gyms.map((t) => { const u = unit(stat, t.id, t.energy) * tune(stat); return { t, u, r: Math.pow(u * PART[stat][2], 2) / 3 }; });
    const step = (x, v, h) => { const m = mood(h); return x.u * (slow(v) * m.by + m[stat]); };
    // Happiness lost is 40-60% of the energy, so what's left is a guess too: `hv` is how sure that is.
    const feel = (x, v, h) => x.u * (slow(v) * 0.07 / (h + 250) + 9 * Math.pow(Math.max(1, h), 0.05));
    const runs = [g[g.length - 1], g.filter((x) => x.t.energy === 5).pop(), g[0]].filter((x, i, l) => x && l.indexOf(x) === i);
    for (const run of runs) {
      let v = v0 + (part.lo + part.hi) / 2, h = d.happy, sv = Math.pow(part.hi - part.lo, 2) / 12, hv = 0, e = 0;
      for (let n = 0; e < REACH; n++) {
        for (let i = 0; i < g.length; i++) {
          const p = g[i], v1 = v + step(p, v, h), s1 = sv + p.r + Math.pow(feel(p, v, h), 2) * hv, e1 = e + p.t.energy;
          const first = n ? run.t : p.t;
          test(v1, Math.sqrt(s1), e1, first, n);
          const h1 = Math.max(0, h - drain(p.t.energy)), hv1 = hv + Math.pow(drain(p.t.energy) * 0.2, 2) / 3;
          for (let j = i; j < g.length; j++) {
            const q = g[j];
            test(v1 + step(q, v1, h1), Math.sqrt(s1 + q.r + Math.pow(feel(q, v1, h1), 2) * hv1), e1 + q.t.energy, first, n + 1);
          }
        }
        sv += run.r + Math.pow(feel(run, v, h), 2) * hv;
        hv += Math.pow(drain(run.t.energy) * 0.2, 2) / 3;
        v += step(run, v, h);
        h = Math.max(0, h - drain(run.t.energy));
        e += run.t.energy;
        yield;
      }
    }
    // What a target really costs: a miss means going on to a later one, so near targets with more behind them are best.
    for (const k of Object.keys(found)) {
      if (out[k]) continue;
      const list = found[k].sort((a, b) => b.v - a.v), least = [];
      let from = 0, best = null;
      list.forEach((c, i) => {
        while (from < i && list[from].v > c.v + 3 * c.sd) from++;
        c.cost = c.p * c.e + (1 - c.p) * (from ? least[from - 1] : REACH + 200);
        least.push(i ? Math.min(least[i - 1], c.cost) : c.cost);
        if (!best || c.cost < best.cost) best = c;
      });
      const hit = SPREAD.map((z) => best.v + z * best.sd).sort((p, q) => Math.abs(p - best.v) - Math.abs(q - best.v)).find((p) => { const c = count(p); return c[0] >= best.x && c[1] >= best.y; });
      out[k] = { x: best.x, y: best.y, cost: best.cost, end: Math.floor(hit), gym: best.gym, left: best.left };
      yield;
    }
    return out;
  }
  // The cheapest set of four end points. Sets that keep your ratio's specialist gyms open always come first.
  function* findRoute(d, r) {
    const list = [];
    for (const s of STATS) {
      const gyms = d.locked[s] || S.ignore[s] ? [] : Object.values(d.tiles).filter((t) => mine(t) && t.id <= 24 && !stuck[t.id] && dots(t.id, s)).sort((a, b) => a.id - b.id);
      list.push(Object.values(yield* reach(s, d, gyms)));
    }
    const keep = r ? wanted(r).filter((id) => short(id, d.v) === 0) : [];
    const shuts = (v) => keep.find((id) => short(id, v) > 0) || 0;
    let best = null, spare = null;
    for (const a of list[0]) for (const b of list[1]) for (const c of list[2]) for (const e of list[3]) {
      const x = a.x + b.x + c.x + e.x, y = a.y + b.y + c.y + e.y, cost = a.cost + b.cost + c.cost + e.cost;
      if (!x || !y || x + y < 5 || (best && cost >= best.cost)) continue;
      const to = [a, b, c, e];
      const shut = shuts({ strength: a.end, defense: b.end, speed: c.end, dexterity: e.end });
      if (!shut) best = { cost, to, shut };
      else if (!spare || cost < spare.cost) spare = { cost, to, shut };
    }
    const f = best || spare;
    if (!f) return null;
    const todo = f.to.map((x, i) => ({ ...x, stat: STATS[i] })).filter((x) => x.gym).sort((a, b) => a.cost - b.cost);
    const go = todo.find((x) => !shuts({ ...d.v, [x.stat]: x.end })) || todo[0] || null;
    // Far from the end of a run the exact numbers don't matter yet, so several trains can go in one press.
    return { cost: Math.max(0, Math.round(f.cost / 5) * 5), shut: f.shut, go: go && { ...go, n: go.left > 3 ? go.left - 2 : 1, last: !go.left }, end: Object.fromEntries(f.to.map((x, i) => [STATS[i], x.gym ? x.end : 0])) };
  }
  /*
   * Happiness goes up by 5 every quarter of an hour (or drops back to your maximum, if it's above that). That changes the size
   * of every step, so there may be a much shorter route after it. `waited` = the best one from there, to compare.
   */
  const QUARTER = 900e3;
  let waited = null;       // { cost, at }
  const nextHappy = (d) => (!d.happyMax || d.happy === d.happyMax ? d.happy : d.happy > d.happyMax ? d.happyMax : Math.min(d.happyMax, d.happy + 5));
  const quarterAt = () => hub.time(waited.at / 1000).replace(/:00(?=\D*$)/, ''); // without the seconds
  const worthWaiting = () => !!waited && Date.now() < waited.at && (!route || waited.cost + 15 <= route.cost);
  let route = null;       // the best route from your stats as they are, or null
  let routeFor = '', routeAt = 0, planning = false;
  let aimed = null;       // { stat, x, y }: what the last train was meant to land on
  let missed = '';        // told in amber
  // Offered with a key, unless you have the honor. Happy jumps come first: training after Nice would change the digits.
  const niceOffer = (d, r) => !!r && !!bonus && (honor === 'no' || honor === 'error') && !(S.jump && (lowStats(d, r) || mode.jump > Date.now() - HOUR));
  function checkNice(d) {
    const r = ratio();
    if (busy || d.view !== 'train') return;
    if (mode.stack || !niceOffer(d, r)) { routeFor = ''; route = null; planning = false; return; }
    if (!d.sure) { routeAt++; routeFor = ''; route = null; planning = !barsError; return; }
    const now = JSON.stringify([d.v, d.happy, d.active, d.locked, S.ignore, S.ratio, S.main, S.custom, bonusFor, Object.values(d.tiles).filter(mine).map((t) => t.id), Object.keys(stuck)]);
    if (now === routeFor) return;
    routeFor = now;
    planning = true;
    waited = null;
    const me = ++routeAt;
    // Shortly after the numbers stop moving, and in small slices so the page stays smooth.
    setTimeout(() => {
      if (me !== routeAt) return;
      const work = findRoute(d, r);
      const slice = () => {
        if (me !== routeAt) return;
        const until = performance.now() + 12;
        let x = work.next();
        while (!x.done && performance.now() < until) x = work.next();
        if (!x.done) return setTimeout(slice, 0);
        planning = false;
        route = x.value;
        if (mode.nice) landed(d);
        aimed = null;
        refresh();
        if (!niceScore(d.v).done && nextHappy(d) !== d.happy) lookAhead();
      };
      const lookAhead = () => {
        const at = (Math.floor(Date.now() / QUARTER) + 1) * QUARTER, next = findRoute({ ...d, happy: nextHappy(d) }, r);
        const go = () => {
          if (me !== routeAt) return;
          const until = performance.now() + 12;
          let x = next.next();
          while (!x.done && performance.now() < until) x = next.next();
          if (!x.done) return setTimeout(go, 0);
          waited = x.value && !x.value.shut ? { cost: x.value.cost, at } : null;
          if (worthWaiting()) refresh();
        };
        setTimeout(go, 0);
      };
      slice();
    }, 250);
  }
  // A Nice run, after its last train has landed: finished, missed, or on its way.
  let celebrated = false;
  function landed(d) {
    if (niceScore(d.v).done) {
      missed = '';
      if (!celebrated) { celebrated = true; [35e3, 150e3].forEach((ms) => setTimeout(() => { if (honor !== 'yes') askNice(true); }, ms)); } // Torn's API runs up to half a minute behind
      return;
    }
    const c = aimed && count(d.v[aimed.stat]);
    const off = c && (c[0] < aimed.x || c[1] < aimed.y) ? 'Just missed: ' + NAME[aimed.stat] + ' landed on ' + full(d.v[aimed.stat]) + '. ' : '';
    if (route) { if (off) missed = off + 'New route worked out.'; return; }
    missed = off + 'No route to Nice from here right now, so back to your ratio. The Nice button lights up when there is one.' + niceLimits(d);
    setMode({ nice: false });
  }
  function nextNice(d) {
    const score = niceScore(d.v);
    if (score.done) return { kind: 'nice', tone: 'blue', head: 'Nice! 5 of 5', sub: 'Press to go back to training your ratio', info: honor === 'yes' ? 'Torn has given you the Nice honor.' : "Checking with Torn for the honor. This can take a few minutes. Training before then changes your stats." };
    if (!d.sure && barsError) return { kind: 'wait', tone: 'grey', off: true, head: "Can't see your happiness", sub: 'Nice honor: ' + score.n + ' of 5', tell: "It isn't on this page, and asking Torn failed: " + barsError + '. Without it, Nice would only be a guess.' };
    if (planning || !route || !route.go) return { kind: 'wait', tone: 'grey', off: true, head: 'Working out the route', sub: 'Nice honor: ' + score.n + ' of 5' };
    const g = route.go, gym = GYMS[g.gym.id][0], at = ' · Nice ' + score.n + ' of 5';
    const tell = route.shut ? 'This route shuts ' + GYMS[route.shut][0] + ' for now. There was none that keeps it open.' : '';
    const info = 'About ' + full(route.cost) + ' energy to go, or around ' + full(Math.ceil(route.cost * 0.17) * 10) + ' if trains miss.' + (worthWaiting() ? ' Shorter if you wait: your happiness changes at ' + quarterAt() + ', and from there it\'s about ' + full(waited.cost) + '.' : '') + niceLimits(d);
    if (g.gym.id !== d.active) return { kind: 'gym', id: g.gym.id, tone: 'green', head: 'Move to ' + gym, sub: 'For the right size of ' + NAME[g.stat] + ' train', stat: g.stat, tell, info };
    const n = Math.min(g.n, Math.floor(d.energy / g.gym.energy));
    if (!n) return { kind: 'rest', off: true, tone: 'grey', head: 'Not enough energy', sub: 'Next: ' + NAME[g.stat] + ' in ' + gym + ', from ' + g.gym.energy + ' energy', stat: g.stat, tell, info };
    return { kind: 'train', stat: g.stat, n, gym: g.gym, aim: g.last ? { stat: g.stat, x: g.x, y: g.y } : null, tone: 'green', head: 'Train ' + NAME[g.stat], sub: n + (n === 1 ? ' train' : ' trains') + ' · ' + n * g.gym.energy + ' energy' + at, tell, info };
  }
  // What leaves the search with less to work with: gyms you haven't joined, and locked stats.
  function niceLimits(d) {
    const left = [], out = [];
    for (let i = 1; i <= 24; i++) if (d.tiles[i] && !mine(d.tiles[i])) left.push(i);
    const shut = STATS.filter((s) => d.locked[s] || S.ignore[s]);
    if (left.length) out.push(left.length + (left.length === 1 ? ' normal gym' : ' normal gyms') + " you haven't joined");
    if (shut.length) out.push(shut.map((s) => NAME[s]).join(' and ') + ' locked');
    return out.length ? ' Fewer routes: ' + out.join(', ') + '.' : '';
  }
  // The small button: plain, lit when a route fits in the energy you have, or on.
  function niceButton(d, r) {
    if (mode.stack || !(niceOffer(d, r) || (mode.nice && r))) return null;
    const fits_ = !planning && !!route && !route.shut && route.cost <= d.energy;
    return { on: !!mode.nice, lit: !mode.nice && (fits_ || niceScore(d.v).done), wait: planning };
  }
  function flipNice() {
    missed = '';
    if (mode.nice) { opened = null; return setMode({ nice: false }); }
    if (!route && planning) { note = 'Still working out a route. Try again in a moment.'; return; }
    if (!route && last && !last.sure) { note = "Your happiness isn't on this page, and asking Torn failed: " + (barsError || 'no answer yet') + '.'; return; }
    if (!route && worthWaiting()) { note = 'No route to Nice right now, but there is one from ' + quarterAt() + ', when your happiness changes: about ' + full(waited.cost) + ' energy.'; return; }
    if (!route) { note = 'No route to Nice from your stats right now. Keep training: the button lights up when there is one.' + (last ? niceLimits(last) : ''); return; }
    opened = null;
    celebrated = false;
    setMode({ nice: true });
    if (last && last.view === 'train') landed(last);
  }

  // Torn's own Activate / Buy Membership button, in the details of the gym that's open.
  function confirmBtn() {
    return $$('#gymroot [class*="gymDetailsWrapper___"] button').find((b) => !b.disabled && /\b(activate|buy|purchase|join|confirm|yes)\b/i.test(b.textContent + ' ' + (b.getAttribute('aria-label') || '')));
  }

  let opened = null;  // { id, at }: the gym this script's last press opened
  let busy = null;    // { until, done, late }: waiting for Torn to answer a press
  let note = '';
  let lastPress = 0;
  const STACK = 1000; // the most energy Torn lets you hold
  // Happy jumps are for lower stats. They go on until every stat you train is past the limit, whatever the ratio says.
  const LIMIT = { normal: 300000, dvd: 800000 };
  const jumpLimit = () => S.jumpMax || (dvd ? LIMIT.dvd : LIMIT.normal);
  const lowStats = (d, r, limit = jumpLimit()) => { return STATS.some((s) => r[s] > 0 && !S.ignore[s] && !d.locked[s] && d.v[s] < limit); };
  const HOUR = 60 * 60e3;
  // Happiness above your maximum drops back at every quarter hour.
  const happyEnds = () => hub.time(Math.ceil(Date.now() / 900e3) * 900);
  // What a happy jump can go into, out of the stats still under the limit: the lowest, or the one with the highest total perks.
  function jumpPicks(d, r) {
    const list = STATS.filter((s) => r[s] > 0 && !d.locked[s] && !S.ignore[s] && d.v[s] < jumpLimit() && gymsFor(s, d).length).sort((a, b) => d.v[a] - d.v[b]);
    const top = bonus && list.length ? list.reduce((a, b) => (bonus[b].all > bonus[a].all + 1e-9 ? b : a)) : '';
    return { low: list[0] || '', perk: top, both: !!top && top !== list[0] };
  }
  function decide(d) {
    if (mode.stack) return { kind: 'rest', tone: 'grey', off: true, head: 'Stacking', sub: d.energy.toLocaleString('en-US') + ' of 1,000 energy · training is locked' };
    const r = ratio();
    if (!r) return { kind: 'choose', tone: 'blue', head: 'Choose your ratio', sub: "Hank's, Baldr's, balanced or your own" };
    const name = (id) => GYMS[id][0];
    if (d.view === 'loading') return { kind: 'wait', tone: 'grey', off: true, head: 'Loading', sub: 'Waiting for Torn' };
    if (opened && d.open !== opened.id) {
      if (Date.now() - opened.at < 4000) return { kind: 'wait', tone: 'grey', off: true, head: 'Opening ' + name(opened.id), sub: 'Waiting for Torn' };
      if (d.active !== opened.id) { stuck[opened.id] = 1; note = name(opened.id) + " didn't open from here. Tap it in the gym list to join it yourself."; }
      opened = null;
    }
    const want = opened ? { kind: 'gym', id: opened.id } : mode.nice && (bonus || asking) && (niceOffer(d, r) || !honor || niceScore(d.v).done) ? nextNice(d) : next(d, r);
    if (d.view !== 'details') return want;
    // One gym's details are open, so the Train buttons are gone.
    if (want.kind === 'gym' && want.id === d.open) {
      const b = confirmBtn(), t = d.tiles[d.open];
      if (b) {
        const words = b.textContent + ' ' + (b.getAttribute('aria-label') || '');
        const buy = !/activate/i.test(words) && (/buy|purchase|\$/i.test(words) || t.state === 'sale');
        const poor = buy && t.cost != null && d.cash != null && d.cash < t.cost;
        return { kind: 'confirm', id: t.id, off: poor, tone: buy ? 'blue' : 'green', head: (buy ? 'Buy ' : 'Move to ') + name(t.id), sub: buy ? (poor ? 'You need $' + full(t.cost) + ' on you' : 'Costs $' + full(t.cost || 0)) : 'Press to confirm', later: buy };
      }
      if (opened && Date.now() - opened.at < 4000) return { kind: 'wait', tone: 'grey', off: true, head: 'Opening ' + name(t.id), sub: 'Waiting for Torn' };
      stuck[t.id] = 1;
      note = "Torn won't let you into " + name(t.id) + ' right now.';
      opened = null;
      return decide(d);
    }
    return want.kind === 'gym' ? want : { kind: 'back', tone: 'green', head: 'Back to training', sub: 'Reloads the gym page', stat: want.stat };
  }
  // What to do when nothing is half done.
  function next(d, r) {
    // A gym you can join now
    const off = later();
    const w = wanted(r);
    const sale = Object.values(d.tiles).filter((t) => t.state === 'sale' && !stuck[t.id] && !off(t.id) && t.id !== 32 && (t.id <= 24 || (S.offer && (t.id === 31 || w.includes(t.id))))).sort((a, b) => a.id - b.id);
    const can = sale.find((t) => d.cash == null || t.cost == null || d.cash >= t.cost);
    const tell = sale.length && !can ? GYMS[sale[0].id][0] + ' is open to you. It costs $' + full(sale[0].cost) + ', so bring the cash.' : '';
    if (can) {
      const g = GATES[can.id] || (can.id === 31 ? STATS : null);
      return { kind: 'gym', id: can.id, tone: 'blue', head: 'Join ' + GYMS[can.id][0], sub: '$' + full(can.cost || 0) + (g ? ' · better gains for ' + (g.length === 4 ? 'every stat' : g.map((s) => NAME[s]).join(' and ')) : ' · your next gym'), later: true };
    }
    const low = lowStats(d, r), on = mode.jump > Date.now() - HOUR;
    const jumping = S.jump && (low || on); // a jump that has started is finished, even once the last stat is past the limit
    const picks = jumping && !on ? jumpPicks(d, r) : null;
    const target = !jumping ? '' : on ? mode.jumpStat : (S.jumpBy === 'perk' && picks.perk) || picks.low;
    let p = target ? plan(d, r, target) : null;
    if (!p || p.shuts) p = plan(d, r); // no jump, or the stat would shut a gym you need
    if (!p) return { kind: 'rest', off: true, tone: 'grey', head: 'Nothing to train', sub: 'Every stat in your ratio is locked or set to 0', tell };
    let warn = '';
    // Your perks decide the automatic limit, so don't offer a train before they're in.
    if (S.jump && !S.jumpMax && asking && !lowStats(d, r) && lowStats(d, r, LIMIT.dvd)) return { kind: 'wait', tone: 'grey', off: true, head: 'Checking your perks', sub: 'To see if a happy jump is worth it', tell };
    if (jumping) {
      const high = d.happyMax > 0 && d.happy > d.happyMax;
      if (on && !p.n && !high) { setMode({ jump: 0 }); if (!low) return next(d, r); }
      if (!(mode.jump > Date.now() - HOUR)) {
        if (d.energy < STACK) return { kind: 'rest', tone: 'grey', off: true, head: 'Saving for a happy jump', sub: d.energy.toLocaleString('en-US') + ' of 1,000 energy · all for ' + NAME[p.stat], tell, picks };
        if (asking && S.jumpBy === 'perk') return { kind: 'wait', tone: 'grey', off: true, head: 'Checking your perks', sub: 'To find your best stat', tell };
        // Get to the right gym first, so no time is lost once your happiness is up.
        if (p.gym.id === d.active) return { kind: 'jump', stat: p.stat, picks, tone: high ? 'green' : 'blue', head: 'Start happy jump', sub: 'All for ' + NAME[p.stat] + (high ? ' · happy is ' + d.happy.toLocaleString('en-US') : ' · use your happy items first'), tell: high ? 'Your extra happiness ends at ' + happyEnds() + '.' : 'Extra happiness ends every quarter hour. Next: ' + happyEnds() + '.' };
      } else if (high) warn = p.n ? 'Extra happiness ends at ' + happyEnds() + '.' : 'You still have extra happiness until ' + happyEnds() + ', so an energy refill now would count.';
      else warn = "Your happiness isn't above its maximum, so gains are normal.";
    }
    const gym = GYMS[p.gym.id][0];
    if (!p.n && p.gym.id === d.active) return { kind: 'rest', off: true, tone: 'grey', head: 'Not enough energy', sub: 'Next: ' + NAME[p.stat] + ' in ' + gym + ', from ' + p.gym.energy + ' energy', stat: p.stat, tell: tell || warn };
    const why = p.best ? 'One train in ' + GYMS[p.best][0] + ' would shut ' + GYMS[p.saves][0] + ', so this uses a smaller one.'
      : p.shuts ? 'This shuts ' + GYMS[p.shuts][0] + ' for now. The next trains open it again.' : p.opens ? 'Next to open: ' + GYMS[p.opens][0] + '.' : p.stop ? 'Stops there to keep ' + GYMS[p.stop][0] + ' open.' : '';
    if (p.gym.id !== d.active) return { kind: 'gym', id: p.gym.id, tone: 'green', head: 'Move to ' + gym, sub: (p.best ? 'For a small amount of ' : 'Your best gym for ') + NAME[p.stat], stat: p.stat, picks, tell: tell || warn || (p.best ? why : ''),
      info: p.n ? '' : 'Moving is free. Training there needs ' + p.gym.energy + ' energy, and you have ' + d.energy + '.' };
    return { kind: 'train', stat: p.stat, n: p.n, gym: p.gym, tone: 'green', head: 'Train ' + NAME[p.stat], sub: p.n + (p.n === 1 ? ' train' : ' trains') + ' · ' + p.n * p.gym.energy + ' energy', tell: tell || warn || why };
  }

  /* ---------------- pressing ---------------- */

  function fill(input, n) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(n));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  const pause = (ms) => new Promise((ok) => setTimeout(ok, ms));
  async function press(e) {
    if (!e.isTrusted || busy || Date.now() - lastPress < 700) return;
    const d = readPage(), a = d && decide(d);
    // The page changed since the button was drawn: show what it says now instead of doing something else.
    if (!a || a.off || a.head + a.sub !== shown) return refresh();
    lastPress = Date.now();
    note = '';
    if (a.kind === 'choose') return hub.openSettings('training');
    if (a.kind === 'nice') { setMode({ nice: false }); return refresh(); } // nothing is sent
    missed = '';
    if (a.kind === 'jump') { setMode({ jump: Date.now(), jumpStat: a.stat }); return refresh(); } // nothing is sent
    if (a.kind === 'gym') {
      opened = { id: a.id, at: Date.now() };
      d.tiles[a.id].b.click();
      setTimeout(refresh, 4100);
    } else if (a.kind === 'confirm') {
      const b = confirmBtn();
      if (!b) return refresh();
      busy = { until: Date.now() + 6000, done: (x) => x.view === 'train' && x.active === a.id, late: "Torn didn't move you to " + GYMS[a.id][0] + '. Check the page.' };
      opened = null;
      b.click();
      setTimeout(refresh, 6100);
    } else if (a.kind === 'back') {
      location.reload();
    } else if (a.kind === 'train') {
      const input = inputOf(a.stat), before = d.v[a.stat];
      if (!input || !trainBtn(a.stat)) { note = 'The Train button for ' + NAME[a.stat] + " isn't on the page."; return refresh(); }
      // Finished when the energy has gone and the stat has counted all the way up to what Torn says you gained.
      busy = { until: Date.now() + 6000, late: "Torn didn't answer. Check the page before pressing again.",
        done: (x) => {
          const got = gained(a.stat);
          if (x.view !== 'train' || x.energy >= d.energy || got == null || x.v[a.stat] < before + got - 1.5) return false;
          learn(a, d, x, got);
          aimed = a.aim || null;
          return true;
        } };
      refresh();
      fill(input, a.n);
      // Torn may only switch its button on once there's a number in the box.
      for (let i = 0; i < 10 && trainBtn(a.stat) && trainBtn(a.stat).disabled; i++) await pause(50);
      const b = trainBtn(a.stat), box = inputOf(a.stat);
      if (!b || b.disabled || !box || digits(box.value) !== a.n) { busy = null; note = "Torn's Train button isn't ready. Nothing was trained."; return refresh(); }
      b.click(); // the only request this press makes
      setTimeout(refresh, 6100);
    }
    refresh();
  }
  // Stacking, or a locked stat: Torn's Train button doesn't work, whoever or whatever presses it.
  window.addEventListener('click', (e) => {
    if (!e.target.closest) return;
    const b = e.target.closest('#gymroot button.torn-btn');
    if (b && (mode.stack || STATS.some((s) => S.ignore[s] && li(s) && li(s).contains(b))) && /^train/i.test(b.getAttribute('aria-label') || b.textContent.trim())) { e.preventDefault(); e.stopImmediatePropagation(); }
  }, true);
  showStack();
  function learn(a, d, x, got) {
    if (d.energy - x.energy === a.n * a.gym.energy) {
      // For Nice: were Torn's numbers inside the random range? If not, a bonus or gym number is a little off, so correct it.
      const u = unit(a.stat, a.gym.id, a.gym.energy), by = tune(a.stat);
      let sum = 0, h = d.happy, m = null;
      for (let i = 0; i < a.n; i++) { m = mood(h); sum += u * (slow(d.v[a.stat] + by * sum) * m.by + m[a.stat]); h = Math.max(0, h - drain(a.gym.energy)); }
      const slack = a.n * u * PART[a.stat][2] + u * slow(d.v[a.stat]) * 0.07 / (h + 250) * drain(a.gym.energy) * 0.1 * a.n * (a.n - 1) + 0.02;
      if (bonus && d.sure) correct(a.stat, (got - by * slack) / sum, (got + by * slack) / sum);
      const part = partOf(a.stat, d.v[a.stat]), off = d.v[a.stat] + got - x.v[a.stat];
      const lo = Math.max(0, part.lo + off - 0.005), hi = Math.min(1, part.hi + off + 0.005);
      decimals[a.stat] = hi > lo ? { v: x.v[a.stat], lo, hi } : null;
      const guess = simulate(a.stat, d, a.gym, a.n);
      if (guess > 0) fix[a.stat] = Math.min(3, Math.max(0.3, (fix[a.stat] || 1) * got / guess));
    }
    note = 'Last: ' + NAME[a.stat] + ' +' + Math.round(got).toLocaleString('en-US');
  }

  /* ---------------- the bar and the panel ---------------- */

  const style = el('style');
  style.id = 'fatfrog-gym-css';
  style.textContent = `
    .ffg{margin:8px 0;padding:10px 12px;clear:both;border:1px solid #4a4a4a;border-radius:6px;background:#262626;color:#e6e6e6;font:12px/1.35 Arial,sans-serif;display:flex;flex-direction:column;gap:8px}
    .ffg,.ffg *{box-sizing:border-box}
    .ffg button{margin:0;font:12px Arial,sans-serif;letter-spacing:normal;text-transform:none;text-shadow:none;cursor:pointer}
    .ffg button:disabled{cursor:default}
    .ffg b{font-weight:700}
    .ffg-row{display:flex;gap:8px}
    .ffg-go{flex:1 1 0;min-width:0;min-height:48px;display:flex;align-items:center;padding:6px 12px;border:1px solid transparent;border-radius:6px;text-align:left}
    .ffg-txt{display:flex;flex-direction:column;min-width:0}
    .ffg-txt b{font-size:16px;letter-spacing:.03em}
    .ffg-sub{font-size:11px}
    .ffg-green{background:#4CC261;color:#10241A}
    .ffg-blue{background:#7fb6ff;color:#0b1a2c}
    .ffg-grey{background:#3a3a3a;color:#ddd;border-color:#555}
    .ffg-later{flex:none;padding:0 12px;border:1px solid #555;border-radius:6px;background:#3a3a3a;color:#eee}
    .ffg-foot{align-items:center}
    .ffg-say{flex:1 1 0;min-width:0}
    .ffg-mode{flex:none;white-space:nowrap;min-height:30px;padding:4px 10px;border:1px solid #555;border-radius:6px;background:#333;color:#ddd}
    .ffg-mode.on{background:#f0b44c;border-color:#f0b44c;color:#2a1c00;font-weight:700}
    .ffg-mode.lit{background:#4CC261;border-color:#4CC261;color:#10241A;font-weight:700}
    .ffg-hit{background:#4CC261;color:#10241A;border-radius:3px;padding:0 2px}
    .ffg-aim{border-bottom:2px solid #f0b44c;color:#f0b44c}
    .ffg-by{flex-wrap:wrap}
    .ffg-by .ffg-mode{flex:1 1 auto}
    .ffg-mode.pick{border-color:#4CC261;background:#203022;color:#fff}
    html[data-ffg-stack] #gymroot button.torn-btn[aria-label^="Train"],#gymroot li[data-ffg-lock] button.torn-btn[aria-label^="Train"]{opacity:.35;pointer-events:none}
    #gymroot .ffg-lock{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;width:32px;height:32px;margin:-10px 0 -10px 2px;padding:0;border:0;background:none;color:inherit;opacity:.6;cursor:pointer;vertical-align:middle;line-height:0}
    #gymroot .ffg-lock[aria-pressed="true"]{color:#f0b44c;opacity:1}
    #gymroot .ffg-lock svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
    .ffg-warn{color:#f0b44c}
    .ffg-dim{color:#a6a6a6}
    .ffg-good{color:#7fd38e}
    .ffg-bad{color:#ffb3b5}
    .ffg-h{color:#4CC261;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em}
    .ffg-line{display:flex;justify-content:space-between;align-items:baseline;gap:10px;padding:5px 0;border-top:1px solid #3a3a3a}
    .ffg-line>span{min-width:0}
    .ffg-line>span:last-child{text-align:right}
    .ffg-line b,.ffg-line.ffg-s>span:last-child{white-space:nowrap}
    .ffg-line.ffg-s>span:last-child{flex:none}
    .ffg-line small{display:block;font-size:11px;color:#a6a6a6}
    #gymroot li[data-ffg-next],#gymroot button[data-ffg-next]{position:relative}
    #gymroot li[data-ffg-next]::after,#gymroot button[data-ffg-next]::after{content:"" !important;display:block !important;position:absolute !important;inset:0 !important;width:auto !important;height:auto !important;margin:0 !important;box-sizing:border-box !important;border:2px solid #4CC261 !important;border-radius:0 !important;background:none !important;transform:none !important;opacity:1 !important;z-index:5 !important;pointer-events:none !important}
    @media (max-width:700px){.ffg{padding:8px 10px}.ffg-go{padding:6px 8px}.ffg-txt b{font-size:15px}}
  `;
  (document.head || root).appendChild(style);

  let bar = null, panel = null, drawnBar = '', drawnPanel = '', shown = '';
  const mark = (x, on) => { if (x && x.hasAttribute('data-ffg-next') !== on) { if (on) x.setAttribute('data-ffg-next', '1'); else x.removeAttribute('data-ffg-next'); } };
  // A lock next to each stat's name, in Torn's own stat boxes. It only changes this script's setting.
  const LOCK = (on) => '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="9" rx="2"' + (on ? ' fill="currentColor"' : '') + '/><path d="' + (on ? 'M8 11V8a4 4 0 0 1 8 0V11' : 'M8 11V7a4 4 0 0 1 7.6-1.7') + '"/></svg>';
  function drawLocks() {
    STATS.forEach((s) => {
      const x = li(s), on = !!S.ignore[s], spot = x && ($('[class*="title___"]', x) || $('[class*="propertyTitle___"]', x));
      if (!spot) return;
      if (x.hasAttribute('data-ffg-lock') !== on) x.toggleAttribute('data-ffg-lock', on);
      let b = $('.ffg-lock', x);
      if (!b) {
        b = el('button', 'ffg-lock');
        b.type = 'button';
        b.setAttribute('aria-label', 'Lock ' + NAME[s]);
        b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (busy) return; note = ''; change({ ignore: { ...S.ignore, [s]: !S.ignore[s] } }); redrawSettings(); });
        spot.append(b);
      }
      if (b.getAttribute('aria-pressed') !== String(on)) { b.setAttribute('aria-pressed', String(on)); b.innerHTML = LOCK(on); }
    });
  }
  function drawBar(a, jumps, nice) {
    const say = [missed && ['ffg-warn', missed], a.tell && ['ffg-warn', a.tell], a.info && ['ffg-dim', a.info], note && ['ffg-dim', note]].filter(Boolean);
    const sig = JSON.stringify([a.head, a.sub, a.tone, a.off, a.later, a.id, say, jumps, S.jump, S.jumpBy, a.picks, mode.stack, nice]);
    if (sig === drawnBar) return;
    drawnBar = sig;
    shown = a.head + a.sub;
    const btn = el('button', 'ffg-go ffg-' + a.tone);
    btn.type = 'button';
    btn.disabled = !!a.off;
    const txt = el('span', 'ffg-txt');
    txt.append(el('b', '', a.head), el('span', 'ffg-sub', a.sub));
    btn.append(txt);
    btn.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); press(e); });
    btn.addEventListener('keydown', (e) => { if (e.repeat) e.preventDefault(); }); // a held key presses once
    const row = el('div', 'ffg-row');
    row.append(btn);
    if (a.later) {
      const x = el('button', 'ffg-later', 'Not now');
      x.type = 'button';
      x.setAttribute('aria-label', 'Not now: ask about ' + GYMS[a.id][0] + ' again tomorrow');
      x.addEventListener('click', () => { const l = obj(load(LATER, {})); l[a.id] = Date.now() + DAY; store(LATER, l); opened = null; refresh(); });
      row.append(x);
    }
    // One line: what there is to say on the left, the small switches on the right.
    const modes = el('div', 'ffg-row ffg-foot'), words = el('div', 'ffg-say');
    words.append(...say.map(([c, t]) => el('div', c, t)));
    modes.append(words);
    const flip = (text, label, on, go) => {
      const b = el('button', 'ffg-mode' + (on ? ' on' : ''), text + (on ? ': on' : ''));
      b.type = 'button';
      b.setAttribute('aria-pressed', String(!!on));
      b.setAttribute('aria-label', label);
      b.addEventListener('click', () => { note = ''; go(); refresh(); redrawSettings(); });
      modes.append(b);
    };
    if (nice) {
      flip(nice.lit ? 'Nice: ready' : 'Nice', nice.on ? 'Nice honor: on. Press to stop' : nice.lit ? 'Nice honor: a route fits in your energy. Press to start' : 'Nice honor: no route fits in your energy yet', nice.on, flipNice);
      if (nice.lit) modes.lastChild.classList.add('lit');
    }
    flip('Stacking', 'Stacking: save energy and lock all training', mode.stack, () => { opened = null; setMode({ stack: !mode.stack }); });
    if (jumps) flip('Happy jumps', 'Happy jumps: save 1,000 energy before training', S.jump, () => change({ jump: !S.jump }));
    bar.replaceChildren(row);
    // Before a happy jump starts: which stat gets it.
    if (a.picks && a.picks.both) {
      const by = el('div', 'ffg-row ffg-by');
      [['low', NAME[a.picks.low] + ' · lowest'], ['perk', NAME[a.picks.perk] + ' · best perks, +' + ((bonus[a.picks.perk].all - 1) * 100).toFixed(1) + '%']].forEach(([k, t]) => {
        const b = el('button', 'ffg-mode' + (S.jumpBy === k ? ' pick' : ''), t);
        b.type = 'button';
        b.setAttribute('aria-pressed', String(S.jumpBy === k));
        b.addEventListener('click', () => { change({ jumpBy: k }); redrawSettings(); });
        by.append(b);
      });
      bar.append(by);
    }
    bar.append(modes);
  }
  function drawPanel(d) {
    const r = ratio();
    const total = STATS.reduce((n, s) => n + d.v[s], 0) || 1;
    const pc = (x) => (x * 100).toFixed(1) + '%';
    // With a stat locked, the others' targets share what it leaves.
    const live = STATS.filter((s) => !S.ignore[s]);
    const jumps = r && S.jump && lowStats(d, r); // happy jumps aim for the limit, not the ratio
    const scale = r ? live.reduce((n, s) => n + d.v[s], 0) / total / (live.reduce((n, s) => n + r[s], 0) || 1) : 1;
    const stats = STATS.map((s) => {
      const b = bonus && bonus[s], best = gymsFor(s, d)[0];
      return [NAME[s], [b && 'Gains +' + pc(b.all - 1) + (b.faction > 1 ? ' (faction ' + +((b.faction - 1) * 100).toFixed(1) + '%)' : ''), S.ignore[s] ? 'Locked' : d.locked[s] ? 'Locked by another script' : best && 'Best gym: ' + GYMS[best.id][0]].filter(Boolean).join(' · '),
        full(d.v[s]), pc(d.v[s] / total) + (!r || S.ignore[s] ? '' : !jumps ? ', aim ' + pc(r[s] * scale) : d.v[s] < jumpLimit() ? ', aim ' + full(jumpLimit()) : ''), ''];
    });
    const keep = r ? wanted(r) : [];
    const gyms = keep.map((id) => {
      const g = GATES[id], need = short(id, d.v), rest = STATS.filter((s) => !g.includes(s)), t = d.tiles[id];
      const own = !t || t.state === 'locked' ? (need ? '' : 'Your stats are ready, but the gym is still locked') : t.state === 'sale' ? 'Not bought yet' : '';
      if (need > 0) return [GYMS[id][0], own, 'Shut', 'Needs ' + full(need) + ' more ' + g.map((s) => NAME[s]).join(' or '), 'ffg-bad'];
      const left = g.length === 2 ? [[rest.map((s) => NAME[s]).join(' and ') + ' together', room(id, rest[0], d.v)]] : rest.map((s) => [NAME[s], room(id, s, d.v)]);
      const low = left.sort((a, b) => a[1] - b[1])[0];
      return [GYMS[id][0], own, own ? 'Ready' : 'Open', 'Shuts after ' + Math.floor(low[1]).toLocaleString('en-US') + ' more ' + low[0], 'ffg-good'];
    });
    const fit = fits(d.v);
    const hint = fit ? 'Your stats match ' + PRESET[fit.kind] + ' with ' + NAME[fit.main] + ' highest, not the ratio you picked. You can change it in the settings.' : '';
    const foot = !keyError && apiKey() && honor === 'error' ? "Couldn't check whether you have the Nice honor: " + honorError + '.' : keyError ? 'Gym bonuses: ' + keyError + '.' : !apiKey() ? 'Add an API key in the settings to see your gym bonuses, including faction steadfast.' : '';
    const nice = r && mode.nice && !mode.stack ? { happy: d.sure ? d.happy : null, n: niceScore(d.v).n, end: route && !planning ? route.end : {} } : null;
    const sig = JSON.stringify([stats, gyms, foot, hint, !!r, nice, d.v]);
    if (sig === drawnPanel) return;
    drawnPanel = sig;
    const line = ([a, b, c, e, cls]) => {
      const x = el('div', 'ffg-line'), l = el('span'), q = el('span');
      l.append(el('b', '', a)); if (b) l.append(el('small', '', b));
      q.append(el('b', cls, c)); if (e) q.append(el('small', '', e));
      x.append(l, q);
      return x;
    };
    const box = (title, rows) => { const x = el('div'); x.append(el('div', 'ffg-h', title), ...rows); x.firstChild.style.marginBottom = '6px'; return x; };
    panel.replaceChildren(box('Your stats', stats.map((x) => { const y = line(x); y.classList.add('ffg-s'); return y; })));
    if (nice) {
      // The 69s and 420s in a number, marked.
      const show = (v, cls) => {
        const text = String(Math.floor(v)), on = [...text].map((c, i) => ['69', '420'].some((p) => { for (let j = Math.max(0, i - p.length + 1); j <= i; j++) if (text.startsWith(p, j)) return true; return false; }));
        const out = el('b');
        for (let i = 0; i < text.length;) {
          let j = i, part = '';
          for (; j < text.length && on[j] === on[i]; j++) part += text[j] + ((text.length - j - 1) % 3 === 0 && j < text.length - 1 && on[j + 1] === on[i] ? ',' : '');
          out.append(on[i] ? el('span', cls, part) : part);
          if (j < text.length && (text.length - j) % 3 === 0) out.append(',');
          i = j;
        }
        return out;
      };
      const rows = STATS.map((s) => {
        const [x, y] = count(d.v[s]), row = line([NAME[s], [x && x + ' × 69', y && y + ' × 420'].filter(Boolean).join(', ') || 'None yet', '', '']), q = row.lastChild;
        q.replaceChildren(show(d.v[s], 'ffg-hit'));
        if (nice.end[s]) { const t = el('small', '', 'Aiming for about '); t.append(show(nice.end[s], 'ffg-aim')); q.append(t); }
        row.classList.add('ffg-s');
        return row;
      });
      rows.push(line(['Happiness', 'Every gain depends on it', nice.happy == null ? 'Not known' : full(nice.happy), bonus && bonus.loss < 1 ? 'You lose ' + Math.round((1 - bonus.loss) * 100) + '% less per train' : '']));
      panel.prepend(box('Nice honor: ' + nice.n + ' of 5', rows));
    }
    if (gyms.length) panel.append(box('Specialist gyms for your ratio', gyms.map(line)));
    if (hint) panel.prepend(el('div', 'ffg-warn', hint));
    if (foot) panel.append(el('div', 'ffg-dim', foot));
  }
  function refresh() {
    const host = $('#gymroot');
    if (!host || !host.parentElement) return;
    const d = readPage();
    if (!d) return; // Torn is still drawing the page
    if (busy) {
      if (busy.done(d)) busy = null;
      else if (Date.now() > busy.until) { note = busy.late; busy = null; }
    }
    // Only when it's missing from the page, and something needs it.
    if (!busy && d.view === 'train' && !d.sure && !mode.stack && (S.jump || niceOffer(d, ratio()))) askBars(d);
    checkNice(d);
    const a = busy ? { tone: 'grey', off: true, head: 'Working', sub: 'Waiting for Torn' } : decide(d);
    if (!bar) { bar = el('div', 'ffg'); bar.id = 'fatfrog-gym'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Fat Frog Gym'); }
    if (!panel) { panel = el('div', 'ffg'); panel.id = 'fatfrog-gym-info'; panel.setAttribute('role', 'region'); panel.setAttribute('aria-label', 'Fat Frog Gym: your stats'); }
    const r = ratio();
    drawBar(a, !!r && lowStats(d, r), niceButton(d, r));
    drawPanel(d);
    drawLocks();
    if (bar.nextElementSibling !== host) host.before(bar);
    if (panel.previousElementSibling !== host) host.after(panel);
    if (!busy) {
      STATS.forEach((s) => mark(li(s), a.stat === s));
      Object.values(d.tiles).forEach((t) => mark(t.b, a.kind === 'gym' && a.id === t.id));
    }
  }

  /* ---------------- settings ---------------- */

  let mounted = null;
  const redrawSettings = () => { if (mounted && mounted.isConnected && !(mounted.contains(document.activeElement) && /^(INPUT|SELECT)$/.test(document.activeElement.tagName))) drawSettings(mounted); };
  function drawSettings(box) {
    mounted = box;
    box.textContent = '';
    const ui = hub.ui;
    const save = (p) => { change(p); drawSettings(box); };
    box.append(ui.group('Ratio'), ui.select({ label: 'Train towards', options: [...(S.ratio ? [] : [['', 'Choose…']]), ['hank', PRESET.hank + ' (3 stats in specialist gyms)'], ['baldr', PRESET.baldr + ' (2 stats in specialist gyms)'], ['even', 'Balanced (all equal)'], ['custom', 'My own']], value: S.ratio, onChange: (v) => save(obj(load(SETTINGS, {})).main || !last ? { ratio: v } : { ratio: v, main: highest(last.v) }) }));
    const fit = last && fits(last.v);
    if (fit) box.append(ui.button({ label: 'Your stats match ' + PRESET[fit.kind] + ' with ' + NAME[fit.main] + ' highest', text: 'Use that', primary: true, onClick: () => save({ ratio: fit.kind, main: fit.main }) }));
    if (S.ratio === 'hank' || S.ratio === 'baldr') box.append(ui.select({ label: 'Highest stat', options: STATS.map((s) => [s, NAME[s]]), value: S.main, onChange: (v) => save({ main: v }) }));
    if (S.ratio === 'hank') box.append(ui.note('Three strong stats in two specialist gyms. ' + NAME[PARTNER[S.main]] + ' is left low.'));
    if (S.ratio === 'baldr') box.append(ui.note('Two strong stats in specialist gyms, and no very low stat.'));
    if (S.ratio === 'custom') {
      box.append(ui.note('Any numbers work: 5, 4, 4, 1 is the same as 50, 40, 40, 10. To leave a stat out, lock it below.'));
      STATS.forEach((s) => box.append(ui.number({ label: NAME[s], min: 0, step: 'any', value: S.custom[s], onChange: (v) => save({ custom: { ...S.custom, [s]: Number.isFinite(v) && v > 0 ? v : 0 } }) })));
    }
    const r = ratio();
    if (r) {
      const w = wanted(r);
      // Where each stat ends up being trained, highest first.
      [...STATS].sort((a, b) => r[b] - r[a]).forEach((s) => {
        const id = w.filter((x) => GATES[x].includes(s)).sort((a, b) => dots(b, s) - dots(a, s))[0];
        const x = el('div', 'ffs-row');
        x.append(el('span', '', NAME[s] + ' ' + (r[s] * 100).toFixed(1) + '%'), el('span', 'ffs-hint', S.ignore[s] ? 'Locked' : id ? GYMS[id][0] : 'Best normal gym'));
        box.append(x);
      });
      box.append(ui.note(w.length ? 'Keeping those specialist gyms open comes before matching the ratio exactly.' : "It doesn't open any specialist gym that depends on your stats. One stat, or a pair, has to be 25% above the rest."));
    } else if (S.ratio === 'custom') box.append(ui.note('Give at least one stat a number above 0.'));
    box.append(ui.group('Locked stats'), ui.note('The same as the lock next to each stat on the gym page. A locked stat is never trained, but still counts towards which gyms stay open.'));
    STATS.forEach((s) => box.append(ui.toggle({ label: 'Lock ' + NAME[s], value: !!S.ignore[s], onChange: (v) => save({ ignore: { ...S.ignore, [s]: v } }) })));
    box.append(ui.group('Happy jumps'), ui.toggle({ label: 'Save up for happy jumps', hint: 'Brings your stats up evenly until all of them are past the limit below, then your ratio takes over. Waits for 1,000 energy and your happiness boost before training.', value: S.jump, onChange: (v) => save({ jump: v }) }),
      ui.select({ label: 'Put it all into', hint: 'Lowest keeps your stats even. Best perks needs an API key. Locked stats are left out.', options: [['low', 'Lowest stat'], ['perk', 'Best perks']], value: S.jumpBy === 'perk' ? 'perk' : 'low', onChange: (v) => save({ jumpBy: v }) }),
      ui.number({ label: 'Until every stat reaches', hint: 'Leave empty for automatic: ' + (dvd ? '800,000, because your company doubles the happiness from Erotic DVDs.' : '300,000, or 800,000 in a 10-star Adult Novelties.'), min: 1, value: S.jumpMax || null, onChange: (v) => save({ jumpMax: v > 0 ? v : 0 }) }));
    box.append(ui.group('Gyms'), ui.toggle({ label: 'Longer runs in one gym', hint: 'Fewer gym changes: up to a full energy bar at a time, so you drift a little further from your ratio in between.', value: S.long, onChange: (v) => save({ long: v }) }), ui.toggle({ label: 'Offer specialist gyms', hint: 'When one that suits your ratio can be bought. The price is always shown first.', value: S.offer, onChange: (v) => save({ offer: v }) }));
    if (!hub.installed()) keySection(box);
    else if (keyError) box.append(ui.note('Gym bonuses: ' + keyError + '.'));
  }
  // Without Lily Pad only: this script's own key, with the Terms of Service right under it.
  function keySection(box) {
    const ui = hub.ui;
    let bad = '';
    box.append(ui.group('API key (optional)'), ui.text({ label: 'Your key', hint: 'Shows your gym bonuses and helps with the Nice honor. Kept in this browser and only sent to api.torn.com.', value: ownKey(), placeholder: '16 characters', password: true, onChange: (v) => {
      v = v.trim();
      if (document.activeElement) document.activeElement.blur();
      if (v && !/^[A-Za-z0-9]{16}$/.test(v)) { bad = 'not saved: an API key is 16 letters and numbers'; keyError = bad; refresh(); return drawSettings(box); }
      store(OWN_KEY, v);
      bonusFor = null;
      askPerks();
    } }));
    if (keyError) box.append(ui.note('API key: ' + keyError));
    const n = ui.note('');
    const link = (t, href) => { const a = el('a', '', t); a.href = href; a.target = '_blank'; a.rel = 'noopener'; a.style.color = '#4CC261'; return a; };
    n.append(link('Create a key on Torn', 'https://www.torn.com/preferences.php#tab=api?step=addNewKey&title=FatFrogGym&user=perks,honors,bars'), ' · ', link('Torn API terms', 'https://www.torn.com/api.html'));
    box.append(n);
    hub.renderDetails(box);
  }

  /* ---------------- start ---------------- */

  let t = 0;
  // Redraws this script's own bar and panel when Torn changes the page. Never clicks or sends anything.
  new MutationObserver((list) => {
    if (list.every((m) => (bar && bar.contains(m.target)) || (panel && panel.contains(m.target)))) return;
    if (!t) t = setTimeout(() => { t = 0; refresh(); }, 120);
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['class', 'disabled', 'aria-label', 'data-money'] });
  window.addEventListener('storage', (e) => { if ([SETTINGS, LATER, MODE].includes(e.key)) { mode = obj(load(MODE, {})); showStack(); readSettings(); refresh(); redrawSettings(); } });
  const wake = () => { askPerks(); refresh(); };
  document.addEventListener('fatfrog:hub:ready', wake); // Lily Pad started after this script
  hub.onChange(() => { wake(); redrawSettings(); });
  wake();
})();
