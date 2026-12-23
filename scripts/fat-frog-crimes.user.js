// ==UserScript==
// @name         Fat Frog Crimes
// @namespace    fatfrog.torn.crimes
// @version      0.4.1
// @description  One button on the crime hub takes you through your daily crimes in order, and gives you one button on Search for Cash, Bootlegging and Disposal that always makes the next sensible choice. An API key is optional (Minimal): it checks your crime honors, medals and uniques.
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/page.php?sid=crimes*
// @match        https://www.torn.com/loader.php?sid=crimes*
// @run-at       document-end
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-crimes.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-crimes.user.js
// @fatfrog-id   crimes
// @fatfrog-icon M42 58H78L94 73L60 98L26 73ZM26 73H94M49 73L60 98L71 73
// @fatfrog-summary Takes you through your daily crimes, with one-button Search for Cash, Bootlegging and Disposal
// @fatfrog-notes First test version: a daily crime list with one button on the hub, and one-button Search for Cash, Bootlegging and Disposal. Other crimes just count your progress so far.
// @fatfrog-page Crimes | https://www.torn.com/page.php?sid=crimes
// @fatfrog-key minimal optional
// @fatfrog-key-why Checks which crime honors, medals and uniques you already have, and whether you own the items they need
// @fatfrog-key-selections user.honors, user.medals, user.crimes, user.inventory, torn.items
// @fatfrog-tos-storage Only locally (your settings, today's crime progress, and your crime honors, medals, uniques and whether you own the items they need, on this device)
// @fatfrog-tos-sharing Nobody
// @fatfrog-tos-purpose Competitive advantage (finishing your daily crimes faster)
// @fatfrog-tos-key Stored / Used only for automation (uses your Lily Pad key; without Lily Pad, your own key is kept on this device)
// @fatfrog-tos-level Minimal (optional; user.honors, user.medals, user.crimes, user.inventory, torn.items)
// ==/UserScript==

/*
 * ─── Compliance ──────────────────────────────────────────────────────────────
 *  • Runs only on the Crimes pages you open yourself, and only reads the page you're viewing.
 *  • This script makes no requests to torn.com itself. Its only request is to the official Torn
 *    API (api.torn.com): your crime honors, medals and uniques at most once a day each (or when
 *    you press Check again or find a unique), Torn's item list once to look up item numbers, and
 *    your own items at most every 15 minutes while going for something that one of them helps with.
 *    Only with a key, and only when an aim, a missing enhancer or the settings need it.
 *    No outside sites, no websockets.
 *  • Each press of its button makes at most ONE request to Torn. It either
 *      - clicks one of Torn's own action buttons (Commit, Search, Copy, Sell, Collect, Add, or
 *        the online store's switch), or one crime on the hub, or
 *      - opens one page: another crime, or the Item Market for one missing item.
 *  • Nothing that makes a request is ever clicked or opened automatically. A press is ignored
 *    while the last one is still being answered, and a held key presses once.
 *  • Choosing a disposal method, or a DVD genre to copy, only changes what's selected on the page,
 *    like ticking a box. The script can do that in advance, because it sends nothing to Torn. It
 *    also checks: the browser's own list of the page's requests is looked at after each choice. If
 *    choosing is ever followed by a crime request twice in a row, choosing in advance stops for that day.
 *  • Looking for a missing enhancer in another crime is a saved reminder: every move and every
 *    attempt is still its own press.
 *  • The page watcher and timer otherwise only redraw this script's bar and count today's attempts.
 *
 * ─── ToS ─────────────────────────────────────────────────────────────────────
 *  The five @fatfrog-tos-* header lines above, copied word for word into `details` below.
 */

(function () {
    'use strict';

    const SETTINGS_KEY = 'fatfrog:crimes:settings';
    const DAY_KEY = 'fatfrog:crimes:day';
    const COSTS_KEY = 'fatfrog:crimes:costs';
    const PICK_KEY = 'fatfrog:crimes:pick'; // the day choosing seemed to send something, if it ever does
    const PICK_KEYS = { disposal: PICK_KEY + '-method2', bootlegging: PICK_KEY + '-genre2' };
    const ICON = 'M42 58H78L94 73L60 98L26 73ZM26 73H94M49 73L60 98L71 73'; // cut gem

    // ─── Crimes ──────────────────────────────────────────────────────────────
    // Used if Torn's own list on the page can't be read.
    const CRIMES = [
        ['searchforcash', 'Search for Cash'], ['bootlegging', 'Bootlegging'], ['graffiti', 'Graffiti'],
        ['shoplifting', 'Shoplifting'], ['pickpocketing', 'Pickpocketing'], ['cardskimming', 'Card Skimming'],
        ['burglary', 'Burglary'], ['hustling', 'Hustling'], ['disposal', 'Disposal'], ['cracking', 'Cracking'],
        ['forgery', 'Forgery'], ['scamming', 'Scamming'], ['arson', 'Arson'],
    ];
    // What "done for today" can mean. Disposal is always "no jobs left".
    const COLLECT = ['bootlegging', 'arson'];

    // ─── Disposal ────────────────────────────────────────────────────────────
    const NERVE = { Abandon: 6, Bury: 8, Burn: 10, Sink: 12, Dissolve: 14 };
    // Methods for each job, safest first; the rest are only used when an item is missing.
    // Job types run from best paid to worst paid.
    const JOBS = {
        'Dead Body': ['Dissolve', 'Sink', 'Burn', 'Bury', 'Abandon'],
        'Body Part': ['Dissolve', 'Sink', 'Burn', 'Bury', 'Abandon'],
        'Firearm': ['Sink', 'Bury', 'Abandon'],
        'Murder Weapon': ['Sink', 'Bury', 'Abandon'],
        'Biological Waste': ['Sink', 'Abandon', 'Burn', 'Bury'],
        'Industrial Waste': ['Sink', 'Bury', 'Abandon'],
        'Vehicle': ['Sink', 'Burn', 'Abandon'],
        'Building Debris': ['Sink', 'Abandon', 'Bury'],
        'Documents': ['Burn', 'Bury', 'Abandon'],
        'Broken Appliance': ['Sink', 'Abandon', 'Bury'],
        'Old Furniture': ['Burn', 'Abandon', 'Bury', 'Sink'],
        'General Waste': ['Bury', 'Burn', 'Abandon', 'Sink'],
    };
    const TYPES = Object.keys(JOBS);

    // ─── Uniques: one-time finds ─────────────────────────────────────────────
    // items: what it gives (used to recognise it in your own list); cash / ammo likewise.
    // Search for Cash: min / max = the spot's percentage it needs, need = an item you must own.
    const SPOTS = ['Trash', 'Subway', 'Junkyard', 'Beach', 'Cemetery', 'Fountain'];
    const can = c => 'Spray Paint : ' + c;
    const SFC_UNIQUES = [
        { spot: 'Trash', lvl: 1, name: '4 Bags of Candy Kisses', items: ['Bag of Candy Kisses'] },
        { spot: 'Trash', lvl: 25, name: '10 Morphine', items: ['Morphine'] },
        { spot: 'Subway', lvl: 1, min: 75, name: 'Glasses', items: ['Glasses'] },
        { spot: 'Subway', lvl: 1, need: 'Lost and Found Office Key', name: 'Empty Box, 10 Card Skimmers', items: ['Empty Box', 'Card Skimmer'] },
        { spot: 'Subway', lvl: 1, max: 23, name: 'Torn City Times, Zip Wallet', items: ['Torn City Times', 'Zip Wallet'] },
        { spot: 'Subway', lvl: 30, min: 75, name: '3 Ecstasy, 2 LSD', items: ['Ecstasy', 'LSD'] },
        { spot: 'Subway', lvl: 50, min: 50, name: 'Laptop', items: ['Laptop'] },
        { spot: 'Subway', lvl: 60, max: 23, name: '3 Vicodin, Xanax', items: ['Vicodin', 'Xanax'] },
        { spot: 'Subway', lvl: 85, name: 'Lost and Found Office Key', items: ['Lost and Found Office Key'] },
        { spot: 'Junkyard', lvl: 5, max: 49, name: 'Mountain Bike', items: ['Mountain Bike'] },
        { spot: 'Junkyard', lvl: 30, name: 'Metal Detector', items: ['Metal Detector'] },
        { spot: 'Junkyard', lvl: 30, max: 75, name: '10 spray cans (black, red, white)', items: [can('Black'), can('Red'), can('White')] },
        { spot: 'Junkyard', lvl: 40, min: 50, name: 'Kevlar Gloves', items: ['Kevlar Gloves'] },
        { spot: 'Junkyard', lvl: 40, min: 75, name: 'Stash Box', items: ['Stash Box'] },
        { spot: 'Junkyard', lvl: 60, max: 23, name: 'High-Speed Drive', items: ['High-Speed Drive'] },
        { spot: 'Junkyard', lvl: 80, min: 50, max: 75, name: 'About $50,000 to $80,000', cash: [50000, 80000] },
        { spot: 'Beach', lvl: 10, min: 60, name: 'Fishing Rod, Trout', items: ['Fishing Rod', 'Trout'] },
        { spot: 'Beach', lvl: 10, min: 60, name: 'Beer, shades, sunglasses, Blanket', items: ['Bottle of Beer', 'Sports Shades', 'Proda Sunglasses', 'Blanket'] },
        { spot: 'Beach', lvl: 20, min: 60, name: '2 First Aid Kits', items: ['First Aid Kit'] },
        { spot: 'Beach', lvl: 50, name: 'Cemetery Key', items: ['Cemetery Key'] },
        { spot: 'Beach', lvl: 50, max: 40, name: 'Coconut Bra', items: ['Coconut Bra'] },
        { spot: 'Beach', lvl: 50, name: 'Cork Hat', items: ['Cork Hat'] },
        { spot: 'Beach', lvl: 66, max: 40, name: 'Snorkel, Flippers, Wetsuit, Diving Gloves', items: ['Snorkel', 'Flippers', 'Wetsuit', 'Diving Gloves'] },
        { spot: 'Beach', lvl: 90, min: 40, name: 'Sextant', items: ['Sextant'] },
        { spot: 'Beach', lvl: 95, max: 40, name: 'Silver Bead', items: ['Silver Bead'] },
        { spot: 'Cemetery', lvl: 80, min: 50, name: '3 Speed', items: ['Speed'] },
        { spot: 'Cemetery', lvl: 80, max: 49, name: 'Golden Wreath', items: ['Golden Wreath'] },
        { spot: 'Cemetery', lvl: 90, min: 50, name: 'WWII Helmet', items: ['WWII Helmet'] },
        { spot: 'Cemetery', lvl: 100, name: 'About $100,000 to $200,000', cash: [100000, 200000] },
        { spot: 'Fountain', lvl: 75, name: '4 Cannabis', items: ['Cannabis'] },
        { spot: 'Fountain', lvl: 80, name: 'Lucky Quarter', items: ['Lucky Quarter'] },
        { spot: 'Fountain', lvl: 85, min: 25, name: 'PCP', items: ['PCP'] },
        { spot: 'Fountain', lvl: 90, name: '13 spray cans (pink, purple, blue, orange)', items: [can('Pink'), can('Purple'), can('Blue'), can('Orange')] },
        { spot: 'Fountain', lvl: 100, min: 50, name: '2 Ecstasy', items: ['Ecstasy'] },
    ];
    const JOB_UNIQUES = {
        'Building Debris': { method: 'Abandon', name: 'LSD, Vicodin, Xanax, Permanent Markers', items: ['LSD', 'Vicodin', 'Xanax', 'Permanent Marker'] },
        'Old Furniture': { method: 'Bury', name: 'Hard Drive, eCPU, CPU, HPCPU', items: ['Hard Drive', 'eCPU', 'CPU', 'HPCPU'] },
        'Documents': { method: 'Burn', name: '2 Boxes of Medical Supplies', items: ['Box of Medical Supplies'] },
        'Broken Appliance': { method: 'Sink', name: 'Stash Box', items: ['Stash Box'] },
        'Firearm': { method: 'Bury', name: 'M249 SAW', items: ['M249 SAW'] },
        'Murder Weapon': { method: 'Sink', name: 'Diamond Bladed Knife', items: ['Diamond Bladed Knife'] },
        'Industrial Waste': { method: 'Bury', name: '250 special ammo', ammo: true },
        'General Waste': { method: 'Abandon', name: 'Bags of candy', items: ['Bag of Bon Bons', 'Pixie Sticks', 'Bag of Candy Kisses', 'Bag of Tootsie Rolls'] },
        'Body Part': { method: 'Dissolve', name: 'Combat Gloves', items: ['Combat Gloves'] },
        'Dead Body': { method: 'Abandon', name: 'Epinephrine, Melatonin, Serotonin, Tyrosine', items: ['Epinephrine', 'Melatonin', 'Serotonin', 'Tyrosine'] },
        'Vehicle': { method: 'Abandon', name: 'About $150,000', cash: [140000, 170000] },
    };

    // ─── Bootlegging ─────────────────────────────────────────────────────────
    // How many of each genre to keep, against each other. The faster sellers need more.
    const MIX = { Action: 10, Comedy: 7, Drama: 5.5, Fantasy: 7, Horror: 3, Romance: 3, Thriller: 4, 'Sci-Fi': 2 };
    const MIX_ALL = Object.values(MIX).reduce((a, b) => a + b, 0);
    const GENRES = Object.keys(MIX);
    const CINEPHILE = 10000; // DVDs sold of each genre
    const CUSTOMERS = 10000; // online store customers, for Online Entrepreneur
    const BOOT_UNIQUES = [ // all from selling
        { lvl: 55, name: '500 Special Ammo', ammo: true },
        { lvl: 70, name: 'Lottery Voucher', items: ['Lottery Voucher'] },
        { lvl: 85, name: 'Rosary Beads', items: ['Rosary Beads'] },
        { lvl: 100, name: 'Erotic DVD', items: ['Erotic DVD'] },
    ];

    // ─── Enhancers: 5% more skill and experience while you own one ───────────
    // Item number, name, and where each can be found as a unique: crime, place, skill, what it needs.
    const SHOPS = 'shoplifting';
    const ENHANCERS = {
        searchforcash: [564, 'Glasses', ['searchforcash', 'Search the Subway', 1, 'rush hour', { spot: 'Subway', min: 75 }], ['pickpocketing', 'Businesswoman', 1, '']],
        bootlegging: [565, 'High-Speed Drive', ['searchforcash', 'Search the Junkyard', 60, 'while crushing', { spot: 'Junkyard', max: 23 }], [SHOPS, 'Super Store', 80, ''], ['burglary', 'Apartment', 14, 'needs a Credit Card'], ['graffiti', 'City Center', 1, 'reputation 1']],
        graffiti: [979, 'Paint Mask', ['graffiti', 'East Side', 35, '']],
        shoplifting: [566, 'Mountain Bike', ['searchforcash', 'Search the Junkyard', 5, '49% or less', { spot: 'Junkyard', max: 49 }], [SHOPS, 'Bits \'n\' Bobs', 90, ''], ['pickpocketing', 'Cyclist', 100, 'cycling, needs a Cut-Throat Razor']],
        pickpocketing: [567, 'Cut-Throat Razor', [SHOPS, 'Bits \'n\' Bobs', 1, ''], ['pickpocketing', 'Thug', 1, 'male, loitering']],
        cardskimming: [578, 'Duct Tape', [SHOPS, 'Bits \'n\' Bobs', 30, 'camera disabled']],
        burglary: [1351, 'Flashlight', [SHOPS, 'Bits \'n\' Bobs', 20, '']],
        hustling: [1353, 'Megaphone', ['pickpocketing', 'Laborer', 1, 'walking']],
        disposal: [633, 'Latex Gloves', [SHOPS, 'Jewelry Store', 40, 'guard on duty']],
        cracking: [1354, 'Office Chair', [SHOPS, 'Cyber Force', 60, 'guard off duty']],
        forgery: [1346, 'Magnifying Glass', [SHOPS, 'Jewelry Store', 1, '']],
        scamming: [571, 'Ergonomic Keyboard', [SHOPS, 'Super Store', 60, 'checkpoint disabled']],
        arson: [544, 'Windproof Lighter', ['burglary', 'Secluded Cabin', 30, 'needs a Jemmy']],
    };
    // Skill and Merits use the safest method.
    // Uniques uses the method that can give a unique you don't have yet, whatever its odds.
    const prefs = type => (S.aim === 'uniques' && uniqueFor(type) ? [uniqueFor(type).method, ...JOBS[type].filter(m => m !== uniqueFor(type).method)] : JOBS[type]);
    // Items that belong to a method. Anything else missing (e.g. a Wheelbarrow) rules out the whole job.
    const METHOD_ITEMS = /shovel|gasoline|hydrochloric|bone saw|paper towel/i;
    const SHARED_ITEMS = /shovel|gasoline|hydrochloric/i; // needed for that method on every job
    const MEDALS = [100, 200, 300, 500, 750, 1000, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 7500, 10000];
    const NERVE_TICK_MIN = 5;

    // ─── Settings (this browser only) ────────────────────────────────────────
    const DEFAULTS = { list: [], badges: true, skipPoor: true, nextBtn: true, missing: 'market', aim: 'skill', low: 50 };
    const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } };
    const store = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } };
    const mine = load(SETTINGS_KEY, {});
    const S = { ...DEFAULTS, ...mine };
    if (!['skill', 'merits', 'uniques'].includes(S.aim)) S.aim = DEFAULTS.aim; // older versions offered another choice
    function save(patch) {
        Object.assign(S, patch);
        for (const [k, v] of Object.entries(patch)) mine[k] = v;
        store(SETTINGS_KEY, mine);
        refresh();
    }

    // ─── Today (Torn days start at 00:00 TCT, which is UTC) ──────────────────
    const today = () => new Date().toISOString().slice(0, 10);
    const freshDay = () => ({ date: today(), crimes: {}, skipped: {}, hub: {}, jobs: null });
    let day = load(DAY_KEY, null);
    if (!day || day.date !== today()) day = freshDay();
    const saveDay = () => store(DAY_KEY, day);
    // Cheapest nerve seen on each crime's page, so the hub can tell what you can afford.
    const costs = load(COSTS_KEY, {});
    delete costs.disposal; // worked out from the aim instead
    const costOf = slug => (slug === 'disposal' ? Math.min(...TYPES.map(t => NERVE[prefs(t)[0]])) : costs[slug]);

    // ─── Fat Frog Hub (Lily Pad) ─────────────────────────────────────────────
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
      const CLIENT_STAMP = '2026-12-22a';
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

    const hub = FatFrogHubClient({
        id: 'crimes',
        name: 'Fat Frog Crimes',
        version: '0.4.1',
        access: 'minimal',
        selections: { user: ['honors', 'medals', 'crimes', 'inventory'], torn: ['items'] },
        reason: 'Checks which crime honors, medals and uniques you already have, and whether you own the items they need',
        hasOwnKey: false, // with Lily Pad, only its shared key is used
        keyOptional: true,
        keyUse: 'shared',
        iconPath: ICON,
        visibility: 'public',
        pageUrl: 'https://www.torn.com/page.php?sid=crimes',
        pageName: 'Crimes',
        details: {
            pages: [{ name: 'Crimes', url: 'https://www.torn.com/page.php?sid=crimes' }],
            key: { level: 'minimal', optional: true, why: 'Checks which crime honors, medals and uniques you already have, and whether you own the items they need', selections: ['user.honors', 'user.medals', 'user.crimes', 'user.inventory', 'torn.items'] },
            tos: {
                storage: 'Only locally (your settings, today\'s crime progress, and your crime honors, medals, uniques and whether you own the items they need, on this device)',
                sharing: 'Nobody',
                purpose: 'Competitive advantage (finishing your daily crimes faster)',
                key: 'Stored / Used only for automation (uses your Lily Pad key; without Lily Pad, your own key is kept on this device)',
                level: 'Minimal (optional; user.honors, user.medals, user.crimes, user.inventory, torn.items)',
            },
        },
        settings: { tabs: [{ id: 'main', label: 'My list' }, { id: 'crime', label: 'Crimes' }], render: renderSettings },
    });

    // ─── Honors (official Torn API; optional) ────────────────────────────────
    const OWN_KEY = 'fatfrog:crimes:own-key';
    const HONORS_KEY = 'fatfrog:crimes:honors';
    const DISSOLVE = 1106;
    // With Lily Pad: its shared key only (or Torn PDA's). Without it: this script's own key (or PDA's).
    const apiKey = () => hub.key(hub.installed() ? '' : load(OWN_KEY, '') || '');
    let honors = load(HONORS_KEY, null); // { ids, date, tail }
    let honorsError = '';
    let honorsBusy = false;
    let triedKey = '';
    const honorsKnown = () => !!honors && !!apiKey() && honors.tail === apiKey().slice(-4);
    const hasHonor = id => (honorsKnown() ? honors.ids.includes(id) : null); // true, false, or null when not known
    async function fetchHonors(force) {
        const key = apiKey();
        if (!key || honorsBusy || (!force && (triedKey === key || (honorsKnown() && honors.date === today())))) return;
        honorsBusy = true;
        triedKey = key;
        try {
            const res = await fetch(`https://api.torn.com/v2/user/honors?key=${encodeURIComponent(key)}&comment=FatFrogCrimes`, { credentials: 'omit' });
            const d = await res.json();
            if (d.error) throw new Error(d.error.code === 16 ? 'this key can\'t read your honors. It needs Minimal access or higher.' : `Torn says: ${d.error.error}`);
            const list = Array.isArray(d.honors) ? d.honors : null;
            // Anything not marked as earned (no date) doesn't count.
            const ids = list && list.filter(h => h && typeof h === 'object' ? h.timestamp !== null && h.timestamp !== 0 && h.awarded !== false : h)
                .map(h => (h && typeof h === 'object' ? +h.id : +h)).filter(Boolean);
            if (!ids || (list.length && !ids.length)) throw new Error('Torn\'s list of honors wasn\'t in the form expected.');
            honors = { ids, date: today(), tail: key.slice(-4) };
            honorsError = '';
            store(HONORS_KEY, honors);
        } catch (e) { honorsError = (e && e.message) || 'the Torn API could not be reached.'; }
        honorsBusy = false;
        refresh();
    }

    // ─── Medals, honor progress and uniques (official Torn API; optional) ────
    const FACTS_KEY = 'fatfrog:crimes:facts';
    let facts = load(FACTS_KEY, null) || {}; // { tail, got: { what: date }, awards, uniq: { slug }, ids }
    let factsError = '';
    const asked = {}; // what -> the key it was last asked with, so a failed request isn't repeated until you reload
    const known = () => !!apiKey() && facts.tail === apiKey().slice(-4);
    const fresh = what => known() && !!facts.got && facts.got[what] === today();
    async function ask(what, paths, take, force) {
        const key = apiKey();
        if (!key || asked[what] === 'busy' || (!force && (fresh(what) || asked[what] === key))) return;
        asked[what] = 'busy';
        try {
            const out = [];
            for (const p of paths) {
                const res = await fetch(`https://api.torn.com/v2${p}${p.includes('?') ? '&' : '?'}key=${encodeURIComponent(key)}&comment=FatFrogCrimes`, { credentials: 'omit' });
                const d = await res.json();
                if (d.error) throw new Error(d.error.code === 16 ? 'this key needs Minimal access or higher.' : `Torn says: ${d.error.error}`);
                out.push(d);
            }
            if (!known()) facts = { tail: key.slice(-4), ids: facts.ids };
            take(...out);
            (facts.got = facts.got || {})[what] = today();
            store(FACTS_KEY, facts);
            factsError = '';
        } catch (e) { factsError = (e && e.message) || 'the Torn API could not be reached.'; }
        asked[what] = key;
        refresh();
    }
    const listed = (d, k) => { if (!Array.isArray(d[k])) throw new Error('Torn\'s reply wasn\'t in the form expected.'); return d[k]; };
    const askAwards = force => ask('awards', ['/user/honors?cat=crimes', '/user/medals?cat=crimes'], (h, m) => {
        const slim = x => ({ id: x.id, name: x.name, about: x.description || '', have: !!x.is_unlocked, at: x.progress ? [x.progress.current, x.progress.target] : null });
        facts.awards = { honors: listed(h, 'honors').map(slim), medals: listed(m, 'medals').map(slim) };
    }, force);
    const honorNamed = name => (known() && facts.awards ? facts.awards.honors.find(h => h.name === name) || null : null);
    // All of Torn's medals for one type of crime: { have, total, next }, or null when not known
    function medalsOf(kind) {
        const list = known() && facts.awards ? facts.awards.medals.filter(m => new RegExp(kind, 'i').test(m.name + ' ' + m.about)) : [];
        if (!list.length) return null;
        return { have: list.filter(m => m.have).length, total: list.length, next: list.filter(m => !m.have && m.at).sort((a, b) => a.at[1] - b.at[1])[0] || null };
    }
    const nextMedal = kind => (medalsOf(kind) || {}).next || null;
    // Your uniques come back as item numbers, so Torn's item list is read once to match them to names.
    const WANTED = [...new Set([...SFC_UNIQUES, ...Object.values(JOB_UNIQUES), ...BOOT_UNIQUES].flatMap(u => u.items || []))];
    const askIds = () => (facts.ids && WANTED.every(n => n in facts.ids) ? null : ask('ids', ['/torn/items'], d => {
        const by = new Map(listed(d, 'items').map(i => [i.name, i.id]));
        facts.ids = Object.fromEntries(WANTED.map(n => [n, by.get(n) || 0]));
    }));
    const askUniques = (slug, force) => {
        if (['searchforcash', 'bootlegging', 'disposal'].includes(slug)) askIds();
        return ask('u:' + slug, [`/user/${crimeId(slug)}/crimes`], d => {
            const c = d.crimes || {};
            (facts.uniq = facts.uniq || {})[slug] = { skill: +c.skill || 0, list: listed(c, 'uniques').map(u => {
                const w = u.rewards || {};
                return { i: (w.items || []).map(x => x.id), m: w.money ? [w.money.min, w.money.max] : null, a: !!w.ammo };
            }) };
        }, force);
    };
    // Items you own, from Torn's list, which it refreshes every 15 minutes. Only what's needed is kept.
    const HELPERS = { Bucket: 1261, 'Lost and Found Office Key': 893 }; // name -> item number
    let itemsAsked = 0;
    function askItems() {
        const at = known() && facts.items && Object.keys(HELPERS).every(n => n in facts.items.own) ? facts.items.at : 0;
        if (Date.now() - at < 15 * 60e3 || Date.now() - itemsAsked < 60e3) return null;
        itemsAsked = Date.now();
        // Torn has moved some of these between the two groups before, so both are read.
        return ask('items', ['Material', 'Tool'].map(c => `/user/inventory?cat=${c}&limit=250`), (...lists) => {
            const ids = new Set(lists.flatMap(d => listed(d.inventory || {}, 'items')).map(i => i.id));
            facts.items = { at: Date.now(), own: Object.fromEntries(Object.entries(HELPERS).map(([n, id]) => [n, ids.has(id)])) };
        }, true);
    }
    const owns = name => (known() && facts.items && name in facts.items.own ? facts.items.own[name] : null); // true, false, or null when not known
    const mineOf = slug => (known() && facts.uniq && facts.uniq[slug]) || null;
    // true / false, or null when it can't be told
    function had(slug, u) {
        const got = mineOf(slug);
        if (!got) return null;
        if (u.cash) return got.list.some(x => x.m && !x.i.length && x.m[1] >= u.cash[0] && x.m[0] <= u.cash[1]);
        if (u.ammo) return got.list.some(x => x.a);
        if (!facts.ids) return null;
        const ids = u.items.map(n => facts.ids[n]).filter(Boolean);
        return ids.length ? got.list.some(x => new Set(x.i).size === u.items.length && ids.every(i => x.i.includes(i))) : null;
    }
    function uniqueFor(type) { const u = JOB_UNIQUES[type]; return u && had('disposal', u) === false ? u : null; }

    // ─── Small helpers ───────────────────────────────────────────────────────
    function el(tag, cls, text) {
        const n = document.createElement(tag);
        if (cls) n.className = cls;
        if (text != null) n.textContent = text;
        return n;
    }
    const $ = (sel, root) => (root || document).querySelector(sel);
    const $$ = (sel, root) => [...(root || document).querySelectorAll(sel)];
    const num = t => +String(t || '').replace(/[^\d]/g, '') || 0;
    const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    const dur = m => (m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${Math.max(1, m)}m`);
    const minsToReset = () => Math.ceil((86400e3 - (Date.now() % 86400e3)) / 60e3);

    // ─── Reading the page ────────────────────────────────────────────────────
    let crimeNames = null;
    function names() {
        if (crimeNames) return crimeNames;
        const map = new Map(CRIMES);
        try {
            const raw = $('#react-root[data-available-crimes]');
            if (raw) {
                for (const c of JSON.parse(raw.getAttribute('data-available-crimes'))) if (/^\w+$/.test(c.slug)) map.set(c.slug, String(c.name));
                crimeNames = map;
            }
        } catch (e) { /* keep the built-in list */ }
        return map;
    }
    const nameOf = slug => names().get(slug) || slug;
    const crimeId = slug => 1 + CRIMES.findIndex(c => c[0] === slug); // Torn numbers the crimes in this order
    const slugNow = () => (location.hash.match(/^#\/(\w+)/) || [])[1] || '';
    function readNerve() {
        const m = (($('[class*="nerve___"] [class*="bar-value"]') || {}).textContent || '').match(/(\d+)\s*\/\s*(\d+)/);
        return m ? { cur: +m[1], max: +m[2] } : null;
    }
    // "Jail" / "Hospital" from Torn's status icons
    function stuck() {
        for (const a of $$('[class*="status-icons"] a[aria-label]')) {
            const m = a.getAttribute('aria-label').match(/^\s*(?:in\s+)?(jail|hospital)\b/i);
            if (m) return m[1].toLowerCase();
        }
        return '';
    }
    // The open crime's own area. Torn keeps grey placeholders for the previous and next crime beside it.
    function crimeArea(slug) {
        const area = $('[class*="currentCrime___"]');
        const title = area && $('[class*="title___"]', area);
        return title && title.textContent.trim() === nameOf(slug) ? area : null;
    }
    // Torn's own statistics panel is in the page even while it's closed.
    function stat(area, label) {
        const b = $$('#crime-stats-panel button[aria-label]', area).find(x => x.getAttribute('aria-label').startsWith(label + ':'));
        return b ? b.getAttribute('aria-label').slice(label.length + 1).trim() : null;
    }

    // Count today's attempts and nerve on whichever crime is open.
    let lastCommitNerve = 0;
    let lastCommitSlug = '';
    document.addEventListener('click', e => { // only takes note of the nerve shown on the Commit button you used
        const b = e.target.closest && e.target.closest('.commit-button');
        if (b && b.getAttribute('aria-disabled') !== 'true') { lastCommitNerve = commitNerve(b); lastCommitSlug = slugNow(); }
    }, true);
    const commitNerve = b => num((($('[class*="nerve___"]', b) || {}).textContent)) || num((b.getAttribute('aria-label') || '').match(/(\d+)\s*nerve/i)?.[1]);
    function track(slug, area) {
        const v = stat(area, 'Total attempts');
        if (v == null) return;
        const total = num(v);
        const c = day.crimes[slug] || (day.crimes[slug] = { base: total, last: total, nerve: 0 });
        if (total < c.base) Object.assign(c, { base: total, last: total });
        const d = total - c.last;
        if (d > 0) {
            c.last = total;
            if (lastCommitSlug === slug) c.nerve += d * lastCommitNerve;
            if (slug === 'disposal' && day.jobs) day.jobs.left = Math.max(0, day.jobs.left - d);
        }
        const cheapest = $$('.commit-button', area).map(commitNerve).filter(Boolean).reduce((a, b) => Math.min(a, b), 99);
        if (slug !== 'disposal' && cheapest < 99 && cheapest < (costs[slug] || 99)) { costs[slug] = cheapest; store(COSTS_KEY, costs); }
        saveDay();
    }

    // The hub page: each crime's status badges, e.g. "Building Debris: 3"
    let hubSeenAt = 0;
    function readHub() {
        const cards = $$('a.crimes-hub-crime[href^="#/"]');
        if (!cards.length) { hubSeenAt = 0; return false; }
        if (!hubSeenAt) hubSeenAt = Date.now();
        const badges = card => $$('[class*="statusCirclePosition"][aria-label]', card).map(b => b.getAttribute('aria-label'));
        const all = cards.map(c => [c.getAttribute('href').slice(2), badges(c)]);
        // Don't take "no badges" as "nothing left" until the badges have had time to appear.
        if (!all.some(([, b]) => b.length) && Date.now() - hubSeenAt < 3000) return true;
        day.hub = Object.fromEntries(all);
        delete day.funds; // the hub is newer than what the Bootlegging page said
        const jobs = {};
        let left = 0;
        for (const b of day.hub.disposal || []) {
            const m = b.match(/^(.+?):\s*(\d+)$/);
            if (m) { jobs[m[1]] = +m[2]; left += +m[2]; }
        }
        if (day.hub.disposal) {
            const c = day.crimes.disposal;
            const did = c ? c.last - c.base : 0;
            day.jobs = { left, total: Math.max(day.jobs ? day.jobs.total : 0, left + did), types: jobs };
        }
        saveDay();
        return true;
    }
    const jobNerve = types => Object.entries(types || {}).reduce((a, [t, n]) => a + n * (JOBS[t] ? NERVE[prefs(t)[0]] : 0), 0);

    // ─── The daily list ──────────────────────────────────────────────────────
    const defaultGoal = slug => (slug === 'disposal' ? { slug, kind: 'clear' } : COLLECT.includes(slug) ? { slug, kind: 'collect', n: 10 } : { slug, kind: 'attempts', n: 10 });
    function progress(g) {
        const c = day.crimes[g.slug];
        const tries = c ? c.last - c.base : 0;
        const badges = g.slug === 'bootlegging' && day.funds ? [day.funds] : day.hub[g.slug];
        if (g.kind === 'clear') {
            if (!day.jobs) return { done: false, text: 'jobs not counted yet', started: tries > 0 };
            const { left, total, types } = day.jobs;
            const nerve = tries || left < total ? 0 : jobNerve(types);
            return { done: left === 0, started: left < total, text: left === 0 ? 'no jobs left' : `${left < total ? `${left} of ${plural(total, 'job')}` : plural(left, 'job')} left${nerve ? ` · about ${nerve} nerve` : ''}` };
        }
        if (g.kind === 'collect') {
            const ready = (badges || []).filter(b => /ready for collection/i.test(b) || /collect:\s*\$\s*[1-9]/i.test(b));
            return { done: !!badges && !ready.length, started: false, text: ready.length ? ready[0] : badges ? 'nothing to collect' : 'not checked yet' };
        }
        const have = g.kind === 'nerve' ? (c ? c.nerve : 0) : tries;
        const n = Math.max(1, g.n || 1);
        return { done: have >= n, started: have > 0, have, n, text: g.kind === 'nerve' ? `${have} of ${n} nerve` : `${have} of ${plural(n, 'attempt')}` };
    }
    // Crimes on your list that this account hasn't unlocked have no card on the hub.
    const locked = slug => Object.keys(day.hub).length > 0 && !(slug in day.hub);
    function route(exclude) {
        const items = S.list.map(g => ({ g, p: progress(g), skipped: !!day.skipped[g.slug], locked: locked(g.slug) }));
        const live = items.filter(i => !i.locked);
        const open = live.filter(i => !i.p.done && !i.skipped && i.g.slug !== exclude);
        const nerve = readNerve();
        const can = i => i.g.kind === 'collect' || !nerve || !costOf(i.g.slug) || nerve.cur >= costOf(i.g.slug);
        const next = (S.skipPoor ? open.find(can) : open[0]) || null;
        return { items, live, open, next, can, nerve, done: live.filter(i => i.p.done).length };
    }

    // ─── Disposal: reading the jobs ──────────────────────────────────────────
    let blocked = {}; // "type|method", "*|method" or "type": ruled out until the page is reloaded, because an item is missing
    function readJobs(area) {
        return $$('.virtual-item', area).map(item => {
            const opt = $('.crime-option', item);
            if (!opt) return null;
            const type = TYPES.find(t => opt.textContent.includes(t));
            const commit = $('.commit-button', opt);
            if (!type || !commit) return null;
            const label = commit.getAttribute('aria-label') || '';
            const picker = $('[class*="methodPicker"]', opt) || opt;
            const buttons = $$('button[class*="methodButton___"][aria-label]', picker);
            const usable = buttons.filter(b => !b.disabled && b.getAttribute('aria-disabled') !== 'true');
            const done = /already disposed|was lost/i.test(label) || (buttons.length > 0 && !usable.length);
            const sel = buttons.find(b => /(^|\s)selected___/.test(b.className));
            return { item, opt, type, commit, label, usable, done, method: sel ? sel.getAttribute('aria-label') : '', ready: commit.getAttribute('aria-disabled') !== 'true' && !commit.disabled };
        }).filter(Boolean);
    }
    // Rows Torn has taken out of the page because they're scrolled out of view, worked out from the list's height.
    function hiddenRows(area) {
        const list = $('[class*="virtualList___"]', area);
        const items = $$('.virtual-item', area);
        const h = n => parseFloat(n.style.height) || 0;
        const row = items.filter(i => $('.crime-option', i) && !i.classList.contains('outcome-expanded')).map(h).filter(Boolean)[0] || 51;
        return list ? Math.max(0, Math.round((h(list) - items.reduce((a, i) => a + h(i), 0)) / row)) : 0;
    }
    const ruledOut = (type, method) => blocked[type] || blocked['*|' + method] || blocked[type + '|' + method] || '';
    function bestMethod(job) {
        if (blocked[job.type]) return null;
        const have = job.usable.map(b => b.getAttribute('aria-label'));
        return prefs(job.type).find(m => have.includes(m) && !ruledOut(job.type, m)) || null;
    }
    const chasing = jobs => S.aim === 'merits' && !hasHonor(DISSOLVE) && jobs.some(j => j.type === 'Dead Body' && bestMethod(j) === 'Dissolve');
    function order(jobs) {
        const pay = j => TYPES.indexOf(j.type);
        const cost = j => NERVE[j.use];
        const merit = chasing(jobs);
        return jobs.slice().sort((a, b) => {
            if (merit && (a.type === 'Dead Body') !== (b.type === 'Dead Body')) return a.type === 'Dead Body' ? -1 : 1;
            // Jobs that can still use their safest method come before those on a second choice.
            const second = j => (j.use === prefs(j.type)[0] ? 0 : 1);
            if (second(a) !== second(b)) return second(a) - second(b);
            const uq = j => (S.aim === 'uniques' && uniqueFor(j.type) && j.use === uniqueFor(j.type).method ? 0 : 1);
            if (uq(a) !== uq(b)) return uq(a) - uq(b);
            return cost(a) - cost(b) || pay(a) - pay(b);
        });
    }
    // The item Torn says is missing for the chosen method
    function missingItem(job) {
        const items = $$('[class*="requirementsSection"] img[alt]', job.opt).map(i => ({
            name: i.getAttribute('alt').replace(/^\s*requires:\s*/i, '').trim(),
            id: ((i.getAttribute('src') || '').match(/\/items\/(\d+)\//) || [])[1],
        })).filter(i => i.name && i.id);
        return items.find(i => job.label.toLowerCase().includes(i.name.toLowerCase())) || (items.length === 1 ? items[0] : null);
    }

    // ─── Disposal: what the button does now ──────────────────────────────────
    let notReady = { key: '', since: 0 };
    let emptySince = 0;
    function planDisposal(area) {
        const rows = readJobs(area);
        const pending = rows.filter(j => !j.done);
        const nerve = readNerve();
        const base = { rows, pending, nerve };
        const jail = stuck();
        if (jail) return { ...base, kind: 'stuck', where: jail };
        if (busy) return { ...base, kind: 'busy' };
        // Torn's own notice once the day's jobs are finished
        if (!pending.length && $$('[class*="noticeRow"]', area).some(n => /no more jobs remaining/i.test(n.textContent))) {
            if (!day.jobs || day.jobs.left) { day.jobs = { left: 0, total: day.jobs ? day.jobs.total : 0, types: {} }; saveDay(); }
            return { ...base, kind: 'done' };
        }
        const hidden = hiddenRows(area);
        if (!pending.length) {
            if (stat(area, 'Total attempts') == null) return { ...base, kind: 'wait' };
            if (hidden) return { ...base, kind: 'scroll' };
            if (!emptySince) emptySince = Date.now();
            if (Date.now() - emptySince < 1200) { later(1300); return { ...base, kind: 'wait' }; }
            if (!day.jobs || day.jobs.left) { day.jobs = { left: 0, total: day.jobs ? day.jobs.total : 0, types: {} }; saveDay(); }
            return { ...base, kind: 'done' };
        }
        emptySince = 0;
        if (!day.jobs) day.jobs = { left: pending.length + hidden, total: pending.length + hidden, types: {} };
        if (day.jobs.left < pending.length) day.jobs.left = pending.length;
        if (day.jobs.total < day.jobs.left) day.jobs.total = day.jobs.left;

        for (const j of pending) {
            j.best = bestMethod(j);
            j.chosen = !!j.method && !ruledOut(j.type, j.method);
            j.use = j.chosen ? j.method : j.best;
        }
        const todo = order(pending.filter(j => j.use));
        if (!todo.length) return { ...base, kind: 'items' };
        const target = nerve ? todo.find(j => NERVE[j.use] <= nerve.cur) : todo[0];
        if (!target) return { ...base, kind: 'nerve', need: Math.min(...todo.map(j => NERVE[j.use])), target: todo[0] };
        const first = prefs(target.type)[0];
        const why = target.use !== first ? ruledOut(target.type, first) : '';
        if (!target.chosen) return { ...base, kind: 'select', target, method: target.best, why };
        const need = commitNerve(target.commit) || NERVE[target.method] || 0;
        if (target.ready) return { ...base, kind: 'commit', target, need, why, own: target.best && target.best !== target.method ? target.best : '' };
        // Chosen, enough nerve, but Torn won't allow it: something is missing. Give Torn a moment first.
        const key = target.type + '|' + target.method + '|' + target.label;
        if (notReady.key !== key) notReady = { key, since: Date.now() };
        if (Date.now() - notReady.since < 700) { later(800); return { ...base, kind: 'wait' }; }
        const item = missingItem(target);
        if (item && S.missing === 'market') return { ...base, kind: 'item', target, item };
        if (item || /item|need|require|don't have|missing/i.test(target.label)) {
            blocked[item && !METHOD_ITEMS.test(item.name) ? target.type : (item && SHARED_ITEMS.test(item.name) ? '*' : target.type) + '|' + target.method] = item ? item.name : 'an item';
            return planDisposal(area);
        }
        return { ...base, kind: 'torn', target };
    }

    // ─── Disposal: choosing methods in advance ───────────────────────────────
    // Choosing must never send anything to Torn. The browser lists every request the page makes, so
    // after a choice the script looks for one of Torn's crime requests. Only the addresses and times
    // are looked at, never what was sent or received.
    const pickState = Object.fromEntries(Object.entries(PICK_KEYS).map(([s, k]) => [s, load(k, '') === today() ? 'sends' : '']));
    let picks = [];        // when and where something was chosen, waiting to be checked
    let lastCommit = -1e9; // a crime request just after a commit is that commit's own
    const crimeCalls = [];
    try {
        new PerformanceObserver(list => {
            for (const e of list.getEntries()) if (/[?&]sid=crimesData/i.test(e.name)) crimeCalls.push(e.startTime);
            checkPicks();
        }).observe({ type: 'resource' });
    } catch (e) { /* this browser can't list requests, so there's nothing to check */ }
    const stopPicking = slug => { pickState[slug] = 'sends'; store(PICK_KEYS[slug], today()); soon(); }; // tries again tomorrow
    document.addEventListener('click', e => { // notes the time of any choice or commit, yours or this script's
        const slug = slugNow();
        if (!PICK_KEYS[slug] || !e.target.closest) return;
        const genre = e.target.closest('button[class*="genreStock___"]');
        if (genre && e.isTrusted) ownGenre = (($('[class*="genreName___"]', genre) || {}).textContent || '').trim(); // your own choice is left alone
        if (e.target.closest('.commit-button, button[aria-label^="Add:"], input[aria-label*="online store"]')) lastCommit = performance.now();
        else if (genre || e.target.closest('button[class*="methodButton___"]')) { picks.push({ at: performance.now(), slug }); setTimeout(checkPicks, 3100); }
    }, true);
    function checkPicks() {
        const now = performance.now();
        picks = picks.filter(({ at, slug }) => {
            const clean = lastCommit < at - 3000 || lastCommit > at + 700; // too close to a commit to tell them apart
            const call = clean && crimeCalls.find(c => c >= at && c - at < 600);
            if (call) { // several choices can sit just before the same request, which counts once
                const h = hits[slug] || (hits[slug] = new Set());
                h.add(call);
                if (h.size > 1) stopPicking(slug);
                return false;
            }
            if (now - at < 3000) return true;
            if (clean) delete hits[slug];
            return false;
        });
    }
    const tried = new WeakMap(); // each row: the methods already chosen for it, so a choice Torn drops isn't repeated
    let byScript = new WeakMap(); // each row: the method this script chose (your own choices are left alone)
    // Choosing sends nothing to Torn, so it's done ahead of your press. It stops if a crime request is
    // ever seen right after two choices in a row (one could be the page's own update).
    const prefilling = slug => pickState[slug] !== 'sends';
    const hits = {};
    let ownGenre = '';
    // Choose one method and draw again; returns true while there are more to do.
    function prefill(area) {
        if (!prefilling('disposal') || busy || stuck()) return false;
        for (const j of readJobs(area)) {
            if (j.done) continue;
            const want = bestMethod(j);
            if (!want || j.method === want) continue;
            if (j.method && byScript.get(j.item) !== j.method && !ruledOut(j.type, j.method)) continue; // your own choice
            const key = S.aim + '|' + j.type + '|' + want;
            const seen = tried.get(j.item) || new Set();
            if (seen.has(key)) continue;
            seen.add(key);
            tried.set(j.item, seen);
            byScript.set(j.item, want);
            j.usable.find(b => b.getAttribute('aria-label') === want).click();
            later(60);
            return true;
        }
        return false;
    }

    // ─── Search for Cash ─────────────────────────────────────────────────────
    const SEARCH_NERVE = 2;
    function readSpots(area) {
        return $$('.crime-option', area).map(opt => {
            const spot = (opt.textContent.match(/Search the (\w+)/) || [])[1];
            const commit = $('.commit-button', opt);
            const tip = $('[class*="densityTooltipTrigger"][aria-label]', opt);
            const m = tip && tip.getAttribute('aria-label').match(/\((\d{1,3})%\)\s*$/);
            const name = SPOTS.find(s => spot && spot.startsWith(s));
            if (!name || !commit || !m) return null;
            const star = $('[class*="uniqueStars___"]', commit);
            return { item: opt.closest('.virtual-item') || opt, opt, spot: name, commit, pct: +m[1], star: !!star && star.childElementCount > 0, ready: commit.getAttribute('aria-disabled') !== 'true' && !commit.disabled };
        }).filter(Boolean);
    }
    const inRange = (u, pct) => pct >= (u.min || 0) && pct <= (u.max == null ? 100 : u.max);
    // The item counts in Torn's statistics panel show what you've ever found.
    const found = (area, item) => num(stat(area, item));
    // Uniques you could get at this spot right now. null = Torn shows a star but the script can't say which.
    function uniquesAt(area, r) {
        const skill = parseFloat(stat(area, 'Skill')) || 0;
        const here = SFC_UNIQUES.filter(u => u.spot === r.spot && skill >= u.lvl && inRange(u, r.pct));
        // Having found an item once doesn't mean you still have it, so your items are checked.
        if (here.some(u => u.need && had('searchforcash', u) === false)) askItems();
        // Some need a low percentage. For the rest, wait for better odds.
        const ok = here.filter(u => !u.need || owns(u.need)).filter(u => r.pct >= S.low || (u.max != null && u.max < 100));
        const left = ok.filter(u => had('searchforcash', u) === false);
        if (left.length) return left;
        return r.star && ok.length ? null : [];
    }
    function meritAt(area, r) {
        if (r.pct < S.low) return '';
        const rotten = (stat(area, 'Rotten items discovered') || '').match(/(\d+)\s*\/\s*(\d+)/);
        const have = n => (honorNamed(n) || {}).have;
        if (r.spot === 'Trash' && rotten && +rotten[1] < +rotten[2] && !have('Spoiled Rotten')) return `Merit: Spoiled Rotten, ${rotten[1]} of ${rotten[2]} found`;
        if (r.spot === 'Beach' && r.pct >= 70 && (have('Shore Thing') === false || (have('Shore Thing') == null && !found(area, 'Sand')))) return 'Merit: Shore Thing, find Sand';
        return '';
    }
    let stuckSince = 0;
    function planSearch(area, only) {
        const rows = readSpots(area);
        const nerve = readNerve();
        const base = { rows, nerve };
        const jail = stuck();
        if (jail) return { ...base, kind: 'stuck', where: jail };
        if (busy) return { ...base, kind: 'busy' };
        if (!rows.length || stat(area, 'Total attempts') == null) return { ...base, kind: 'wait' };
        day.sfc = { at: Date.now(), pct: Object.fromEntries(rows.map(r => [r.spot, r.pct])) };
        if (nerve && nerve.cur < SEARCH_NERVE) return { ...base, kind: 'nerve', need: SEARCH_NERVE };
        const open = rows.filter(r => r.ready); // spots you haven't unlocked can't be pressed
        if (!open.length) {
            if (!stuckSince) stuckSince = Date.now();
            if (Date.now() - stuckSince < 1500) { later(1600); return { ...base, kind: 'wait' }; }
            return { ...base, kind: 'torn', label: rows[0].commit.getAttribute('aria-label') || '' };
        }
        stuckSince = 0;
        const top = list => list.slice().sort((a, b) => b.pct - a.pct)[0];
        if (only) {
            const r = open.find(x => x.spot === only.spot);
            if (!r) return { ...base, kind: 'torn', label: `The ${only.spot} isn't open to you yet` };
            if (!inRange(only, r.pct)) return { ...base, kind: 'range', target: r, only };
            return { ...base, kind: 'search', target: r, why: `Looking for ${only.item}` };
        }
        if (S.aim === 'uniques') {
            const t = top(open.filter(r => { r.uniques = uniquesAt(area, r); return !r.uniques || r.uniques.length; }));
            if (t) return { ...base, kind: 'search', target: t, why: 'Unique here now' + (t.uniques ? ': ' + t.uniques[0].name : ''), aimed: true };
        }
        if (S.aim === 'merits') {
            const t = top(open.filter(r => { r.merit = meritAt(area, r); return r.merit; }));
            if (t) return { ...base, kind: 'search', target: t, why: t.merit, aimed: true };
        }
        const t = top(open);
        return { ...base, kind: t.pct < S.low ? 'low' : 'search', target: t, why: 'Best odds now' };
    }
    function searchView(area, only) {
        const g = S.list.find(x => x.slug === 'searchforcash');
        const pr = g && progress(g);
        const p = planSearch(area, only);
        const c = day.crimes.searchforcash;
        const uq = stat(area, 'Unique outcomes');
        const uqLeft = (uq || '').match(/(\d+)\s*\/\s*(\d+)/);
        const left = uqLeft ? uqLeft[2] - uqLeft[1] : null;
        const t = p.target;
        const v = { aim: only ? null : ['skill', 'merits', 'uniques'], soft: false, note, links: [], stats: [
            ['Today', pr ? (pr.n ? `${pr.have} of ${pr.n}` : pr.text) : plural(c ? c.last - c.base : 0, 'attempt')], ['Nerve', nerveText(p.nerve)],
            ['To finish', !pr || !pr.n ? '–' : pr.done ? 'Done' : `${(pr.n - pr.have) * (g.kind === 'nerve' ? 1 : SEARCH_NERVE)} nerve`], ['Uniques', uq || '–']] };
        const b = { ...p, tone: 'grey', off: true };
        if (p.kind === 'search') Object.assign(b, { tone: t.pct >= 70 || p.aimed || only ? 'green' : 'yellow', off: false, head: `Search the ${t.spot}`, sub: `${p.why} · ${SEARCH_NERVE} nerve`, pill: t.pct + '%' });
        else if (p.kind === 'low') {
            Object.assign(b, { tone: 'stop', head: 'Odds are low', sub: `Best is the ${t.spot} · pauses under ${S.low}%`, pill: t.pct + '%' });
            v.links.push(['Search once anyway', () => press({ ...p, kind: 'search', uq })]);
            const n = g && S.nextBtn && route('searchforcash').next;
            if (n) v.links.push(['Next crime', () => press({ kind: 'go', slug: n.g.slug })]);
        }
        else if (p.kind === 'range') Object.assign(b, { head: `Wait for the ${t.spot}`, sub: `${p.only.item} needs it at ${p.only.min ? p.only.min + '% or more' : p.only.max + '% or less'}`, pill: t.pct + '%' });
        else if (p.kind === 'busy') Object.assign(b, { head: 'Searching…', sub: 'the ' + busy.type });
        else if (p.kind === 'nerve') Object.assign(b, { head: 'Not enough nerve', sub: wait(p.need, p.nerve) });
        else if (p.kind === 'stuck') Object.assign(b, { tone: 'stop', head: p.where === 'jail' ? 'You\'re in jail' : 'You\'re in hospital', sub: 'Search for Cash has to wait' });
        else if (p.kind === 'torn') Object.assign(b, { tone: 'stop', head: 'Torn won\'t allow this', sub: p.label });
        else Object.assign(b, { head: 'Loading', sub: 'reading the spots' });
        if (!only && pr && pr.done && S.nextBtn && !(day.more || {}).searchforcash && !['busy', 'stuck'].includes(p.kind)) {
            Object.assign(b, { target: null, pill: '' }, nextView('searchforcash', `Search for Cash done · ${pr.text}`));
            v.links = [['Keep searching', () => { (day.more = day.more || {}).searchforcash = 1; saveDay(); refresh(); }]];
        }
        v.button = b;
        if (b.kind === 'search' && t.merit && /Sand/.test(t.merit)) {
            askItems();
            const has = owns('Bucket');
            if (!has && !(has == null && apiKey() && asked.items === 'busy')) v.helper = { text: has === false ? 'No Bucket: Sand is much harder to find without one.' : 'Sand is much easier to find with a Bucket in your items.', id: HELPERS.Bucket, name: 'Bucket' };
        }
        v.target = b.kind === 'search' ? { opt: t.opt } : null;
        if (!only && ['search', 'low'].includes(p.kind) && !p.aimed && S.aim !== 'skill') {
            v.soft = true;
            const say = S.aim === 'merits' ? 'No merits to get now, so using Skill'
                    : left === 0 ? 'You have every unique, so using Skill'
                        : !apiKey() ? 'Add an API key to see which uniques you need' : 'No uniques available now, so using Skill';
            if (!v.note) v.note = say;
        }
        return v;
    }

    // ─── Bootlegging: reading the page ───────────────────────────────────────
    const usable = b => !!b && !b.disabled && b.getAttribute('aria-disabled') !== 'true';
    function readBoot(area) {
        const opts = $$('.crime-option', area).map(opt => ({ opt, item: opt.closest('.virtual-item') || opt, commit: $('.commit-button', opt), text: opt.textContent }));
        const copy = opts.find(o => $('[class*="selectedGenreName___"]', o.opt));
        const sell = opts.find(o => /^\s*Sell/i.test(o.text));
        const store = opts.find(o => /Online Store/i.test(o.text));
        const genres = $$('button[class*="genreStock___"]', area).map(btn => {
            const name = (($('[class*="genreName___"]', btn) || {}).textContent || '').trim();
            const at = c => num(($(`[class*="${c}"]`, btn) || {}).textContent);
            return { btn, name, stock: at('currentStock___'), queued: at('statusText___') };
        }).filter(g => MIX[g.name]);
        if (!copy || !copy.commit || !sell || genres.length !== GENRES.length) return null;
        const add = $('button[aria-label^="Add:"]', copy.opt);
        const loaded = add && add.getAttribute('aria-label').match(/([\d,]+)\s+DVDs unpacked/i);
        const sw = store && $('input[aria-label*="online store"]', store.opt);
        return {
            copy, sell, store, genres, add, sw,
            blanks: loaded ? num(loaded[1]) : null,
            chosen: $('[class*="selectedGenreName___"]', copy.opt).textContent.trim(),
            built: !!sw, open: !!sw && /is open/i.test(sw.getAttribute('aria-label')),
            cash: store ? num(($('[class*="moneyToCollect"]', store.opt) || {}).textContent) : 0,
        };
    }

    // ─── Bootlegging: what the button does now ───────────────────────────────
    // A good sale takes about 100 DVDs at skill 100, and fewer at lower skill.
    const goodSale = skill => Math.round(20 + 0.8 * Math.min(100, skill));
    let anyway = false; // "Copy anyway" was pressed
    let noBlanks = false; // Torn's Add button gave nothing
    function planBoot(area) {
        const b = readBoot(area);
        const nerve = readNerve();
        const base = { ...(b || {}), nerve };
        const jail = stuck();
        if (jail) return { ...base, kind: 'stuck', where: jail };
        if (busy) return { ...base, kind: 'busy' };
        if (!b || stat(area, 'Total attempts') == null) return { ...base, kind: 'wait' };
        const skill = parseFloat(stat(area, 'Skill')) || 0;
        const full = goodSale(skill);
        const have = g => g.stock + g.queued;
        const sum = f => b.genres.reduce((a, g) => a + f(g), 0);
        const stock = sum(g => g.stock);
        const total = sum(have);
        const all = b.genres.every(g => g.stock > 0);
        const sold = g => num(stat(area, `${g.name} DVDs sold`));
        const behind = list => list.slice().sort((x, y) => have(x) / MIX[x.name] - have(y) / MIX[y.name])[0];
        Object.assign(base, { skill, full, stock, total, all });
        const afford = n => !nerve || nerve.cur >= n;
        const act = (kind, why, row, need, extra) => (!afford(need) ? { ...base, kind: 'nerve', need, soft: extra && extra.soft }
            : usable(row.commit) ? { ...base, kind, why, row, need, ...extra } : { ...base, kind: 'torn', label: row.commit ? row.commit.getAttribute('aria-label') || '' : '', soft: extra && extra.soft });
        const copyIt = (genre, why, extra) => {
            const own = ownGenre && ownGenre !== genre.name && b.chosen === ownGenre ? genre.name : '';
            const pick = own ? b.genres.find(g => g.name === ownGenre) : genre;
            const label = b.copy.commit.getAttribute('aria-label') || '';
            if (!usable(b.copy.commit) && afford(2)) {
                if (/computer|laptop/i.test(label)) return { ...base, kind: 'item', item: { id: 61, name: 'Personal Computer' }, why: 'Needed to copy', ...extra };
                if (b.blanks === 0 || /blank/i.test(label)) {
                    if (noBlanks || !usable(b.add)) return { ...base, kind: 'item', item: { id: 956, name: 'Blank DVDs' }, why: 'Needed to copy', ...extra };
                    return { ...base, kind: 'add', ...extra };
                }
            }
            if (b.chosen !== pick.name && afford(2)) return { ...base, kind: 'genre', genre: pick, why, ...extra };
            return act('copy', own ? `Your choice · ${own} is the one you need` : why, b.copy, 2, { genre: pick, own, ...extra });
        };
        const mixCopy = extra => copyIt(behind(b.genres), 'Furthest behind your mix', extra);
        // Selling by hand: the most skill for your nerve.
        const byHand = extra => {
            if (all && stock >= full) return act('sell', `${stock} in stock, all 8 genres`, b.sell, 5, extra);
            if (total >= full * 3 && !anyway) return { ...base, kind: 'queue', ...extra };
            return mixCopy(extra);
        };

        if (S.aim === 'merits') {
            const held = n => (honorNamed(n) || {}).have;
            const cine = !held('Cinephile') && b.genres.some(g => sold(g) < CINEPHILE);
            const shop = !held('Online Entrepreneur') && num(stat(area, 'Online store customers')) < CUSTOMERS;
            // DVDs in stock or on the way count, so a genre stops once enough are coming.
            const left = b.genres.filter(g => sold(g) + have(g) < CINEPHILE);
            if (!cine && !shop) {
                const medals = medalsOf('counterfeit');
                if (!medals && apiKey() && asked.awards === 'busy') return { ...base, kind: 'wait' };
                // Nothing left here but medals, and those only if some are known to be missing: otherwise use Skill, which counts towards them too.
                if (!medals || medals.have === medals.total) return { ...byHand({ soft: true }), soft: true, storeWarn: b.open, meritsDone: medals ? 'all' : 'honors' };
            }
            const goal = g => `Cinephile: ${sold(g).toLocaleString('en-US')} of 10,000 ${g.name} sold`;
            if (!b.built) {
                const tip = skill >= 50 ? 'The online store works towards both honors for no nerve. It needs CMT1520 and CMT2230.' : '';
                if (cine && left.length && !(all && stock >= full)) { const g = behind(left); return copyIt(g, goal(g), { tip }); }
                return { ...byHand({ tip }), aimed: true };
            }
            if (!b.open) return { ...base, kind: 'switch', on: true, aimed: true, why: cine || shop ? 'It works towards your honors for no nerve' : 'Each collect counts towards your medals · 1 nerve' };
            // Customers only grow while every genre is in stock, so finished genres still get a small top-up.
            const low = shop ? b.genres.filter(g => have(g) < MIX[g.name] * 5) : [];
            if (low.length) { const g = behind(low); return { ...copyIt(g, 'Online Entrepreneur: keep every genre in stock'), aimed: true }; }
            if (cine && left.length) { const g = behind(left); return { ...copyIt(g, goal(g)), aimed: true }; }
            const m = nextMedal('counterfeit');
            const togo = m ? `Next Counterfeiting medal: ${Math.max(0, m.at[1] - m.at[0]).toLocaleString('en-US')} to go` : 'Counts towards your Counterfeiting medals';
            if (b.cash > 0) return { ...act('collect', togo, b.store, 1), aimed: true };
            if (total >= full * 3 && !anyway) return { ...base, kind: 'shop', aimed: true };
            return { ...mixCopy(), aimed: true };
        }
        if (S.aim === 'uniques') {
            const left = BOOT_UNIQUES.filter(u => skill >= u.lvl && had('bootlegging', u) === false);
            const star = $('[class*="uniqueStars___"]', b.sell.opt);
            if (left.length || (star && star.childElementCount)) {
                const why = 'Can give: ' + (left.length ? left[0].name : 'a unique');
                return { ...(stock ? act('sell', why, b.sell, 5) : total && !anyway ? { ...base, kind: 'queue' } : mixCopy()), aimed: true };
            }
        }
        const v = byHand({ soft: S.aim !== 'skill' });
        // The store sells DVDs you could sell yourself.
        return { ...v, storeWarn: b.open };
    }
    // Choose the genre ahead of the press, once choosing has been seen to send nothing.
    let genreTry = { key: '', n: 0, at: 0 };
    function prefillGenre(area) {
        if (!prefilling('bootlegging') || busy || stuck()) return;
        const p = planBoot(area);
        if (p.kind !== 'genre') return;
        const key = S.aim + p.genre.name;
        if (genreTry.key !== key) genreTry = { key, n: 0, at: 0 };
        if (Date.now() - genreTry.at < 1500) return later(1600 - (Date.now() - genreTry.at)); // look again, in case Torn missed it
        if (genreTry.n >= 2) return;
        genreTry.n++;
        genreTry.at = Date.now();
        p.genre.btn.click();
        later(150);
    }
    function bootView(area) {
        const g = S.list.find(x => x.slug === 'bootlegging');
        const p = planBoot(area);
        // The hub shows this too, but the page is newer.
        if (p.built) { const funds = `Store funds to collect: $${p.cash}`; if (day.funds !== funds) { day.funds = funds; saveDay(); } }
        const pr = g && progress(g);
        const c = day.crimes.bootlegging;
        const queued = (p.total || 0) - (p.stock || 0);
        const v = { aim: ['skill', 'merits', 'uniques'], soft: !!p.soft, note, links: [], stats: [
            ['Today', pr ? (pr.n && g.kind !== 'collect' ? `${pr.have} of ${pr.n}` : pr.done ? 'Done' : 'To collect') : plural(c ? c.last - c.base : 0, 'attempt')], ['Nerve', nerveText(p.nerve)],
            ['DVDs', p.total == null ? '–' : p.stock.toLocaleString('en-US') + (queued ? ` + ${queued.toLocaleString('en-US')} copying` : '')], ['Blank DVDs', p.blanks == null ? '–' : p.blanks.toLocaleString('en-US')]] };
        const b = { ...p, tone: 'grey', off: true };
        const go = (head, sub, tone) => Object.assign(b, { tone: tone || 'green', off: false, head, sub });
        const copyAnyway = ['Copy anyway', () => { anyway = true; refresh(); }];
        if (p.kind === 'copy') go(`Copy ${p.genre.name}`, `${p.why} · 2 nerve`, p.own ? 'yellow' : '');
        else if (p.kind === 'genre' && prefilling('bootlegging') && Date.now() - genreTry.at < 1500) Object.assign(b, { head: `Copy ${p.genre.name}`, sub: 'switching genre' });
        else if (p.kind === 'genre') go(`Choose ${p.genre.name}`, `${p.why} · then copy`);
        else if (p.kind === 'sell') go('Sell DVDs', `${p.why} · 5 nerve`);
        else if (p.kind === 'collect') go(`Collect $${p.cash.toLocaleString('en-US')}`, `${p.why} · 1 nerve`);
        else if (p.kind === 'switch') go(p.on ? 'Open your online store' : 'Close your online store', p.why);
        else if (p.kind === 'add') go('Add Blank DVDs', 'From your items · needed to copy', 'yellow');
        else if (p.kind === 'item') go('Get ' + p.item.name, `${p.why} · opens Item Market`, 'yellow');
        else if (p.kind === 'queue') { Object.assign(b, { head: 'Copies on the way', sub: `${queued.toLocaleString('en-US')} still copying · sells when they're ready` }); v.links.push(copyAnyway); }
        else if (p.kind === 'shop') { Object.assign(b, { head: 'Waiting for the store', sub: 'Collect as soon as it sells something' }); v.links.push(copyAnyway); }
        else if (p.kind === 'busy') Object.assign(b, { head: busy.doing || 'Working…', sub: 'waiting for Torn' });
        else if (p.kind === 'nerve') Object.assign(b, { head: 'Not enough nerve', sub: wait(p.need, p.nerve) });
        else if (p.kind === 'stuck') Object.assign(b, { tone: 'stop', head: p.where === 'jail' ? 'You\'re in jail' : 'You\'re in hospital', sub: 'Bootlegging has to wait' });
        else if (p.kind === 'torn') Object.assign(b, { tone: 'stop', head: 'Torn won\'t allow this', sub: p.label });
        else Object.assign(b, { head: 'Loading', sub: 'reading your DVDs' });
        // A "nothing to collect" target: collect first, whatever the aim.
        if (g && g.kind === 'collect' && p.cash > 0 && usable(p.store && p.store.commit) && !['busy', 'stuck', 'wait'].includes(p.kind)) Object.assign(b, { kind: 'collect', row: p.store, tone: 'green', off: false, head: `Collect $${p.cash.toLocaleString('en-US')}`, sub: 'On your daily list · 1 nerve' });
        else if (pr && pr.done && S.nextBtn && !(day.more || {}).bootlegging && !['busy', 'stuck'].includes(p.kind)) {
            Object.assign(b, nextView('bootlegging', `Bootlegging done · ${pr.text}`));
            v.links = [['Keep going', () => { (day.more = day.more || {}).bootlegging = 1; saveDay(); refresh(); }]];
        }
        v.button = b;
        v.target = b.row && b.kind !== 'go' ? { opt: b.row.opt } : null;
        v.genre = ['copy', 'genre'].includes(b.kind) ? b.genre.btn : null;
        if (p.tip) v.warn = p.tip;
        if (p.storeWarn && !['busy', 'stuck'].includes(p.kind)) {
            v.warn = 'Your online store is selling DVDs you could sell for more skill.';
            v.links.push(['Close store', () => press({ kind: 'switch', sw: p.sw, on: false })]);
        }
        if (p.soft && !v.note) {
            const m = (stat(area, 'Unique outcomes') || '').match(/(\d+)\s*\/\s*(\d+)/);
            v.note = S.aim === 'merits' ? (p.meritsDone === 'all' ? 'You have every merit here, so using Skill' : !apiKey() ? 'Honors done. Add an API key to check your medals' : 'Honors done, medals not known, so using Skill')
                    : m && +m[1] >= +m[2] ? 'You have every unique, so using Skill' : !apiKey() ? 'Add an API key to see which uniques you need' : 'No uniques unlocked yet, so using Skill';
        }
        return v;
    }

    // ─── Enhancers, and going to find a missing one ──────────────────────────
    const DETOUR_KEY = 'fatfrog:crimes:detour';
    let detour = load(DETOUR_KEY, null); // { date, from, item, slug, place, needs, only, base }
    if (detour && detour.date !== today()) detour = null;
    const setDetour = d => { detour = d; store(DETOUR_KEY, d); };
    function enhancer(slug, area) {
        const e = ENHANCERS[slug];
        const s = stat(area, 'Enhancer');
        if (!e || !s || /,\s*owned$/i.test(s)) return null;
        const [id, name, ...places] = e;
        let from = null;
        if (apiKey()) {
            for (const [crime, place, lvl, needs, only] of places) {
                askUniques(crime);
                const m = mineOf(crime);
                if (!from && m && m.skill >= lvl && !m.list.some(u => u.i.includes(id))) from = { crime, place, needs, only };
            }
        }
        return { text: `No ${name}: 5% less skill and experience from ${nameOf(slug)}.`, id, name, slug, from };
    }
    function detourView(slug, area) {
        const d = detour;
        const back = ['Give up and go back', () => { setDetour(null); if (d.from !== slug) press({ kind: 'go', slug: d.from }); else refresh(); }];
        if (slug !== d.slug) return { stats: [], note: '', links: [['Cancel', () => { setDetour(null); refresh(); }]], button: { kind: 'go', slug: d.slug, tone: 'blue', off: false, head: 'Go to ' + nameOf(d.slug), sub: `Detour for: ${d.item}${d.from !== d.slug ? ` · back to ${nameOf(d.from)} after` : ''}` } };
        if (stat(area, 'Total attempts') != null && !busy) {
            const n = found(area, d.item);
            if (d.base == null) setDetour({ ...d, base: n });
            else if (n > d.base) {
                if (d.from === slug) { setDetour(null); note = `Found: ${d.item}`; return null; }
                return { stats: [], note, links: [], button: { kind: 'back', slug: d.from, tone: 'blue', off: false, head: 'Back to ' + nameOf(d.from), sub: `${d.item} found` } };
            }
        }
        const v = slug === 'searchforcash' && d.only ? searchView(area, { ...d.only, item: d.item })
            : { stats: [], note, links: [], button: { kind: 'none', tone: 'grey', off: true, head: `Find: ${d.item}`, sub: `${d.place}${d.needs ? ' · ' + d.needs : ''}` } };
        v.links = [d.from === slug ? ['Stop looking', back[1]] : back];
        return v;
    }

    // ─── Pressing the button: one press, one action ──────────────────────────
    let busy = null;   // waiting for Torn after a press: { kind, until, ... }
    let note = '';
    let lastPress = 0;
    let timer2 = null;
    const soon = () => { if (!timer) timer = setTimeout(() => { timer = null; refresh(); }, 120); };
    const later = ms => { clearTimeout(timer2); timer2 = setTimeout(refresh, ms); };

    function go(slug) {
        const card = !slugNow() && $(`a.crimes-hub-crime[href="#/${slug}"]`);
        if (card) card.click(); else location.hash = '#/' + slug;
    }
    function press(p) {
        if (busy || Date.now() - lastPress < 350) return;
        lastPress = Date.now();
        note = '';
        if (p.kind === 'setup') return hub.openSettings('main');
        if (p.kind === 'go') return go(p.slug);
        if (p.kind === 'back') { setDetour(null); return go(p.slug); }
        if (p.kind === 'hub') { location.hash = '#/'; return; }
        if (p.kind === 'scroll') return window.scrollTo({ top: 0 }); // moves the view only
        if (p.kind === 'item') { location.href = 'https://www.torn.com/page.php?sid=ItemMarket#/market/view=search&itemID=' + encodeURIComponent(p.item.id); return; }
        if (p.kind === 'select') {
            const b = p.target.usable.find(x => x.getAttribute('aria-label') === p.method);
            if (!b) return;
            byScript.set(p.target.item, p.method);
            busy = { kind: 'select', item: p.target.item, type: p.target.type, method: p.method, until: Date.now() + 2500 };
            b.click();
        } else if (p.kind === 'commit') {
            const c = day.crimes.disposal;
            busy = { kind: 'commit', was: was(p.target.item), slug: 'disposal', uq: p.uq, item: p.target.item, type: p.target.type, method: p.target.method, from: c ? c.last : null, until: Date.now() + 10000 };
            p.target.commit.click();
        } else if (p.kind === 'genre') {
            busy = { kind: 'genre', name: p.genre.name, doing: `Choosing ${p.genre.name}…`, until: Date.now() + 2500 };
            ownGenre = '';
            p.genre.btn.click();
        } else if (p.kind === 'add') {
            busy = { kind: 'add', from: p.blanks, doing: 'Adding Blank DVDs…', until: Date.now() + 5000 };
            p.add.click();
        } else if (p.kind === 'switch') {
            busy = { kind: 'switch', on: p.on, doing: p.on ? 'Opening the store…' : 'Closing the store…', until: Date.now() + 6000 };
            p.sw.click();
        } else if (['copy', 'sell', 'collect'].includes(p.kind)) {
            const c = day.crimes.bootlegging;
            anyway = false;
            if (p.kind === 'copy') ownGenre = '';
            busy = { kind: p.kind, was: was(p.row.item), slug: 'bootlegging', uq: p.uq, item: p.row.item, type: p.kind === 'copy' ? `Copy ${p.genre.name}` : p.kind === 'sell' ? 'Sale' : 'Collect', doing: { copy: 'Copying…', sell: 'Selling…', collect: 'Collecting…' }[p.kind], from: c ? c.last : null, until: Date.now() + 10000 };
            p.row.commit.click();
        } else if (p.kind === 'search') {
            const c = day.crimes.searchforcash;
            busy = { kind: 'search', was: was(p.target.item), slug: 'searchforcash', uq: p.uq, item: p.target.item, type: p.target.spot, from: c ? c.last : null, until: Date.now() + 10000 };
            p.target.commit.click();
        } else return;
        refresh();
    }
    // Torn keeps the old result on the page for a moment beside the new one, which always comes last.
    const lastResult = item => { const all = $$('.outcome-content', item); return all[all.length - 1] || null; };
    const was = item => { const o = lastResult(item); return { el: o, text: o ? o.textContent : '' }; };
    // The colour class is always success, failure or criticalFailure. On a critical fail the big title says what happened (JAIL, ...).
    function readResult(out) {
        const kind = (out.className.match(/crimes-outcome-(\w+)/) || [])[1] || '';
        const got = $$('[class*="reward___"]', out).map(x => $$('img[alt]', x).map(i => i.getAttribute('alt')).filter(Boolean).join(', ') || x.textContent.trim()).filter(Boolean).join(', ');
        const title = (($('[class*="title___"]', out) || {}).textContent || '').trim().toLowerCase();
        const crit = /crit/i.test(kind);
        return { ok: kind === 'success', got, text: (kind === 'success' ? 'success' : crit ? 'critical fail' + (title && !/fail/.test(title) ? `, ${title}` : '') : 'failed') + (got ? ` (${got})` : '') };
    }
    // Has Torn answered the last press?
    function settle(area) {
        if (!busy) return;
        if (busy.kind === 'select') {
            if (readJobs(area).some(j => !j.done && j.type === busy.type && j.method === busy.method)) busy = null;
            else if (Date.now() > busy.until) { note = `Torn didn't take the choice. Pick ${busy.method} on the job yourself, then press here.`; busy = null; }
        } else if (['genre', 'add', 'switch'].includes(busy.kind)) {
            const b = readBoot(area);
            if (b && (busy.kind === 'genre' ? b.chosen === busy.name : busy.kind === 'switch' ? b.open === busy.on : b.blanks > busy.from)) busy = null;
            else if (Date.now() > busy.until) { if (busy.kind === 'add') noBlanks = true; note = busy.kind === 'genre' ? `Torn didn't take the choice. Pick ${busy.name} yourself, then press here.` : 'No change on Torn\'s side yet. Check the page before pressing again.'; busy = null; }
        } else {
            const last = lastResult(busy.item);
            const out = last && (last !== busy.was.el || last.textContent !== busy.was.text) ? last : null;
            const c = day.crimes[busy.slug];
            const job = busy.type + (busy.method ? ', ' + busy.method : '');
            const { slug, uq } = busy;
            const counted = c && busy.from != null && c.last > busy.from;
            if (out && (counted || busy.from == null)) {
                const res = readResult(out);
                if (res.ok && busy.type === 'Dead Body' && busy.method === 'Dissolve' && hasHonor(DISSOLVE) === false) setTimeout(() => fetchHonors(true), 40e3); // after Torn's 30 s API cache
                note = busy.kind === 'copy' && res.ok && res.got ? `Last: ${res.got}` : `Last: ${job}: ${res.text}`;
                busy = null;
            } else if (counted) { // give the result a moment to appear
                if (!busy.counted) busy.counted = Date.now();
                if (Date.now() - busy.counted > 1500) { note = `Last: ${job}: done`; busy = null; }
            }
            else if (Date.now() > busy.until) { note = 'No answer from Torn yet. Check the page before pressing again.'; busy = null; }
            const now = stat(area, 'Unique outcomes');
            if (!busy && uq && now && uq !== now) { note += ' · new unique!'; if (mineOf(slug)) setTimeout(() => askUniques(slug, true), 40e3); }
        }
        if (busy) later(300);
    }

    // ─── What to show ────────────────────────────────────────────────────────
    const nerveText = n => (n ? `${n.cur}/${n.max}` : '–');
    const wait = (need, n) => `${n.cur} nerve · needs ${need} · about ${dur((need - n.cur) * NERVE_TICK_MIN)}`;
    // The button for moving on: the next crime on the list, or all done
    function nextView(exclude, lead) {
        const r = route(exclude);
        const count = `${r.done} of ${r.live.length}`;
        if (!S.list.length) return { kind: 'setup', tone: 'green', off: false, head: 'Choose your crimes', sub: 'Opens settings' };
        if (r.next) return { kind: 'go', slug: r.next.g.slug, tone: 'blue', off: false, head: 'Next: ' + nameOf(r.next.g.slug), sub: lead || r.next.p.text, pill: count };
        if (r.open.length) return { kind: 'none', tone: 'grey', off: true, head: 'Not enough nerve', sub: `for ${r.open.map(i => nameOf(i.g.slug)).join(', ')}`, pill: count };
        const skipped = r.live.filter(i => i.skipped && !i.p.done).length;
        return { kind: 'none', tone: 'blue', off: true, head: 'All done for today', sub: `${skipped ? skipped + ' skipped · ' : ''}new Torn day in ${dur(minsToReset())}`, pill: count };
    }
    function hubView() {
        if (detour) return detourView('', null);
        const r = route();
        const v = { button: null, stats: [['Done today', `${r.done} of ${r.live.length}`], ['Nerve', nerveText(r.nerve)], ['Resets in', dur(minsToReset())]], links: [] };
        const jail = stuck();
        if (jail && S.list.length) v.button = { kind: 'none', tone: 'stop', off: true, head: jail === 'jail' ? 'You\'re in jail' : 'You\'re in hospital', sub: 'Crimes have to wait' };
        else {
            v.button = nextView();
            if (r.next) {
                const { g, p } = r.next;
                const short = r.nerve && g.kind === 'nerve' && r.nerve.cur < p.n - p.have;
                Object.assign(v.button, { tone: short ? 'yellow' : 'green', head: (p.started ? 'Back to ' : 'Go to ') + nameOf(g.slug), sub: short ? `${r.nerve.cur} nerve now · ${p.n - p.have} to finish` : p.text });
                v.skip = g.slug;
                const then = r.open.filter(i => i !== r.next).map(i => nameOf(i.g.slug));
                v.note = then.length ? 'Then: ' + then.join(', ') : 'Last one on your list';
            } else if (r.open.length) {
                const need = Math.min(...r.open.map(i => costOf(i.g.slug) || 99));
                if (r.nerve && need < 99) v.button.sub = wait(need, r.nerve);
            }
        }
        if (Object.keys(day.skipped).length) v.links.push(['Undo skips', () => { day.skipped = {}; saveDay(); refresh(); }]);
        return v;
    }
    function disposalView(area, choosing) {
        const p = planDisposal(area);
        const success = num(stat(area, 'Successes'));
        const medal = MEDALS.find(m => m > success);
        const jobs = day.jobs || { left: 0, total: 0 };
        const toDo = p.pending.reduce((a, j) => a + (NERVE[bestMethod(j) || j.method] || 0), 0);
        const v = { aim: ['skill', 'merits', 'uniques'], soft: false, note, links: [], stats: [
            ['Jobs left', jobs.total > jobs.left ? `${jobs.left} of ${jobs.total}` : String(jobs.left)],
            ['Nerve', nerveText(p.nerve)], ['To finish', p.pending.length ? `${toDo}${p.pending.length < jobs.left ? '+' : ''} nerve` : '–'],
            ['Next medal', stat(area, 'Successes') == null ? '–' : medal ? `${(medal - success).toLocaleString('en-US')} to go` : 'All earned']] };
        const t = p.target;
        const b = { ...p, tone: 'grey', off: true };
        const u = S.aim === 'uniques' && t && uniqueFor(t.type);
        const uq = u && (p.method || t.method) === u.method ? u : null;
        if (p.kind === 'select' && choosing) Object.assign(b, { head: 'Choosing methods', sub: 'one moment' });
        else if (p.kind === 'select') Object.assign(b, { tone: 'green', off: false, head: 'Select ' + p.method, sub: `${t.type}${p.why ? ` · no ${p.why}` : ''} · ${uq ? 'can give: ' + uq.name : 'chooses the method'}` });
        else if (p.kind === 'commit') Object.assign(b, { tone: p.own ? 'yellow' : 'green', off: false, head: `Commit · ${p.need} nerve`, sub: `${t.type} · ${t.method} · ${p.own ? `your choice, ${p.own} is ${u ? 'for the unique' : 'safest'}` : uq ? 'can give: ' + uq.name : p.why ? `no ${p.why}` : plural(jobs.left, 'job') + ' left'}` });
        else if (p.kind === 'item') Object.assign(b, { tone: 'yellow', off: false, head: 'Get ' + p.item.name, sub: `${t.type} needs it · opens Item Market` });
        else if (p.kind === 'busy') Object.assign(b, { head: busy.kind === 'commit' ? 'Disposing…' : 'Selecting…', sub: `${busy.type} · ${busy.method}` });
        else if (p.kind === 'nerve') Object.assign(b, { head: 'Not enough nerve', sub: wait(p.need, p.nerve) });
        else if (p.kind === 'stuck') Object.assign(b, { tone: 'stop', head: p.where === 'jail' ? 'You\'re in jail' : 'You\'re in hospital', sub: 'Disposal has to wait' });
        else if (p.kind === 'items') Object.assign(b, { tone: 'yellow', head: 'Items missing', sub: `for the ${plural(p.pending.length, 'job')} left: ${[...new Set(Object.values(blocked))].join(', ')}` });
        else if (p.kind === 'torn') Object.assign(b, { tone: 'stop', head: 'Torn won\'t allow this', sub: t.label || `${t.type} · ${t.method}` });
        else if (p.kind === 'scroll') Object.assign(b, { off: false, head: 'Back to the top', sub: 'The jobs left are out of view' });
        else if (p.kind === 'done') Object.assign(b, S.nextBtn ? nextView('disposal', `Disposal done${jobs.total ? ` · ${jobs.total} of ${jobs.total}` : ''}`) : { head: 'Disposal done', sub: `new jobs in ${dur(minsToReset())}` });
        else Object.assign(b, { head: 'Loading', sub: 'reading your jobs' });
        v.button = b;
        v.target = p.kind === 'select' || p.kind === 'commit' || p.kind === 'item' ? { opt: t.opt, method: p.method || t.method } : null;
        if (S.aim === 'merits' && p.pending.length && !chasing(p.pending)) { v.soft = true; if (!v.note) v.note = 'No merits available today, so using Skill'; }
        if (S.aim === 'merits' && p.pending.length && !apiKey()) { v.note = 'Add an API key to check which honors you have'; }
        if (S.aim === 'uniques' && p.pending.length) {
            const some = p.pending.some(j => uniqueFor(j.type));
            const m = (stat(area, 'Unique outcomes') || '').match(/(\d+)\s*\/\s*(\d+)/);
            if (!some) {
                v.soft = true;
                const say = m && +m[1] >= +m[2] ? 'You have every unique, so using Skill' : !apiKey() ? 'Add an API key to see which uniques you need' : !mineOf('disposal') || !facts.ids ? (factsError ? 'Couldn\'t check your uniques, so using Skill' : 'Checking your uniques…') : 'No uniques in today\'s jobs, so using Skill';
                if (!v.note || !apiKey()) v.note = say;
            } else if (uq && uq.method !== JOBS[t.type][0]) v.warn = `This unique needs ${uq.method}, which fails more often than ${JOBS[t.type][0]}.`;
        }
        return v;
    }
    // Other crimes on your list, until they have buttons of their own: progress, then on to the next.
    function otherView(slug) {
        const g = S.list.find(x => x.slug === slug);
        if (!g || !S.nextBtn) return null;
        const p = progress(g);
        const v = { stats: [], links: [], note: '' };
        if (g.kind === 'collect') v.button = { kind: 'hub', tone: 'blue', head: 'Back to the crime hub', sub: 'Checks whether there\'s anything left to collect' };
        else if (p.done) v.button = nextView(slug, `${nameOf(slug)} done · ${p.text}`);
        else v.button = { kind: 'none', tone: 'grey', off: true, head: p.text, sub: `${nameOf(slug)} · today's target` };
        return v;
    }

    // ─── The bar ─────────────────────────────────────────────────────────────
    let timer = null;
    let bar = null;
    let drawn = '';
    let current = null;
    function place() {
        const head = $('.crimes-app-header');
        if (!head) return false;
        const hr = head.nextElementSibling && head.nextElementSibling.matches('hr') ? head.nextElementSibling : head;
        if (!bar) bar = el('div', 'ffc');
        if (hr.nextElementSibling !== bar) hr.after(bar);
        return true;
    }
    function drawEnhancer(e) {
        const box = el('div', 'ffc-enh');
        box.append(el('span', '', e.text));
        const b = (cls, text, fn) => { const x = el('button', 'ffc-mini ' + cls, text); x.type = 'button'; x.addEventListener('click', fn); box.append(x); };
        b('ffc-blue', 'Buy one', () => press({ kind: 'item', item: { id: e.id } }));
        if (e.from) b('ffc-green', e.from.crime === e.slug ? 'Find one here' : `Find it in ${nameOf(e.from.crime)}`, () => {
            setDetour({ date: today(), from: e.slug, item: e.name, slug: e.from.crime, place: e.from.place, needs: e.from.needs, only: e.from.only || null, base: null });
            refresh();
        });
        bar.append(box);
    }
    function draw(v) {
        if (!v) { if (bar && bar.isConnected) bar.remove(); drawn = ''; return; }
        if (!place()) return;
        const b = v.button || {};
        current = v.button;
        const sig = JSON.stringify([b.kind, b.tone, b.off, b.head, b.sub, b.pill, v.skip, v.stats, v.note, v.aim && S.aim, v.soft, v.warn, v.links.map(l => l[0]), (v.enh || []).map(e => [e.text, e.from])]);
        if (sig === drawn && bar.childElementCount) return;
        drawn = sig;
        bar.textContent = '';
        for (const e of v.enh || []) drawEnhancer(e);
        if (!v.button) return;
        const row = el('div', 'ffc-row');
        const btn = el('button', 'ffc-go ffc-' + b.tone);
        btn.type = 'button';
        btn.disabled = !!b.off;
        const txt = el('span', 'ffc-txt');
        txt.append(el('b', '', b.head), el('span', 'ffc-sub', b.sub || ''));
        btn.append(txt);
        if (b.pill) btn.append(el('span', 'ffc-pill', b.pill));
        btn.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); press(current); });
        btn.addEventListener('keydown', e => { if (e.repeat) e.preventDefault(); }); // a held key presses once
        row.append(btn);
        if (v.skip) {
            const s = el('button', 'ffc-skip', 'Skip');
            s.type = 'button';
            s.setAttribute('aria-label', `Skip ${nameOf(v.skip)} for today`);
            s.addEventListener('click', () => { day.skipped[v.skip] = 1; saveDay(); refresh(); });
            row.append(s);
        }
        bar.append(row);
        if (v.stats.length) {
            const st = el('div', 'ffc-stats');
            for (const [l, t] of v.stats) { const d = el('div'); d.append(el('span', '', l), el('b', '', t)); st.append(d); }
            bar.append(st);
        }
        if (v.warn) bar.append(el('div', 'ffc-warn', v.warn));
        const foot = el('div', 'ffc-foot');
        foot.append(el('span', 'ffc-note', v.note || ''));
        const link = (t, fn) => { const x = el('button', 'ffc-link', t); x.type = 'button'; x.addEventListener('click', fn); foot.append(x); };
        for (const [t, fn] of v.links) link(t, fn);
        // Settings open from the Fat Frog button beside the page title.
        if (v.aim) {
            const seg = el('div', 'ffc-seg');
            seg.setAttribute('role', 'group');
            seg.setAttribute('aria-label', 'Aim');
            for (const id of v.aim) {
                const label = id[0].toUpperCase() + id.slice(1);
                const x = el('button', S.aim === id ? 'on' : v.soft && id === 'skill' ? 'soft' : '', label);
                x.type = 'button';
                x.setAttribute('aria-pressed', String(S.aim === id));
                x.addEventListener('click', () => save({ aim: id }));
                seg.append(x);
            }
            foot.append(seg);
        }
        if (v.note || foot.childElementCount > 1) bar.append(foot);
    }

    // Marks on Torn's page: data attributes only, so Torn's own classes are never touched.
    const mark = (n, k, v) => { if (v == null) { if (n.hasAttribute(k)) n.removeAttribute(k); } else if (n.getAttribute(k) !== v) n.setAttribute(k, v); };
    function markJobs(target) {
        for (const o of $$('[data-ffc-target]')) if (!target || o !== target.opt) mark(o, 'data-ffc-target', null);
        for (const m of $$('[data-ffc-method]')) if (!target || !target.opt.contains(m) || m.getAttribute('aria-label') !== target.method) mark(m, 'data-ffc-method', null);
        if (!target) return;
        mark(target.opt, 'data-ffc-target', '1');
        for (const m of $$('button[class*="methodButton___"]', target.opt)) if (m.getAttribute('aria-label') === target.method) mark(m, 'data-ffc-method', '1');
    }
    function markHub() {
        const r = route();
        const byslug = new Map(r.items.map((i, n) => [i.g.slug, { ...i, n: n + 1 }]));
        for (const card of $$('a.crimes-hub-crime[href^="#/"]')) {
            const i = byslug.get(card.getAttribute('href').slice(2));
            const show = S.badges && i;
            mark(card, 'data-ffc-n', show ? (i.p.done ? '✓' : i.skipped ? 'Skip' : String(i.n)) : null);
            mark(card, 'data-ffc-state', show ? (i.p.done ? 'done' : r.next && r.next.g.slug === i.g.slug ? 'next' : 'todo') : null);
        }
    }

    function refresh() {
        if (day.date !== today()) { day = freshDay(); saveDay(); }
        const slug = slugNow();
        if (!slug) {
            busy = null;
            if (!readHub()) return;
            markHub();
            return draw(hubView());
        }
        hubSeenAt = 0;
        const area = crimeArea(slug);
        if (!area) return;
        track(slug, area);
        const sfc = slug === 'searchforcash';
        const boot = slug === 'bootlegging';
        if (S.aim === 'uniques' && (sfc || boot || slug === 'disposal')) askUniques(slug);
        if (S.aim === 'merits') { if (sfc || boot) askAwards(); else if (slug === 'disposal') fetchHonors(); }
        if (sfc || boot || slug === 'disposal') settle(area); else busy = null;
        let v = detour && (slug === detour.slug || slug === detour.from) ? detourView(slug, area) : null;
        if (!v) {
            if (slug === 'disposal') { const more = prefill(area); v = disposalView(area, more); } else if (boot) { prefillGenre(area); v = bootView(area); } else v = sfc ? searchView(area) : otherView(slug);
            const enh = enhancer(slug, area);
            const extra = [enh, v && v.helper].filter(Boolean);
            if (extra.length) { v = v || { stats: [], links: [], note: '', button: null }; v.enh = extra; }
        }
        if (v && v.button) v.button.uq = stat(area, 'Unique outcomes');
        markJobs(v && v.target);
        for (const n of $$('[data-ffc-genre]')) if (!v || n !== v.genre) mark(n, 'data-ffc-genre', null);
        if (v && v.genre) mark(v.genre, 'data-ffc-genre', '1');
        draw(v);
    }

    // ─── Settings ────────────────────────────────────────────────────────────
    function renderSettings(tab, box) {
        const ui = hub.ui;
        const redraw = () => { box.textContent = ''; if (tab === 'crime') return crimePage(); crimesTab(); if (!hub.installed()) hub.renderDetails(box); };
        const redrawIfOpen = () => { if (box.isConnected) redraw(); };
        const setList = list => { save({ list }); redraw(); };
        const small = (text, label, fn, off) => {
            const b = el('button', 'ffs-btn', text);
            b.type = 'button';
            b.style.cssText = 'width:32px;padding:0';
            b.disabled = !!off;
            if (off) b.style.opacity = '.4';
            b.setAttribute('aria-label', label);
            b.addEventListener('click', fn);
            return b;
        };
        function crimesTab() {
            box.append(ui.group('Daily list'), ui.note('The button on the crime hub takes you through these in order. You decide when each one counts as done.'));
            S.list.forEach((g, i) => {
                const name = nameOf(g.slug);
                const swap = to => { const l = S.list.slice(); [l[i], l[to]] = [l[to], l[i]]; setList(l); };
                const row = el('div');
                row.style.cssText = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:6px 8px;background:#2b2b2b;border-radius:5px';
                const title = el('b', '', name);
                title.style.cssText = 'flex:1 1 90px;color:#eee';
                row.append(small('↑', `Move ${name} up`, () => swap(i - 1), i === 0), small('↓', `Move ${name} down`, () => swap(i + 1), i === S.list.length - 1), title);
                if (g.kind === 'clear') row.append(el('span', 'ffs-hint', 'No jobs left'));
                else {
                    const patch = p => setList(S.list.map(x => (x === g ? { ...g, ...p } : x)));
                    if (g.kind !== 'collect') {
                        const n = el('input', 'ffs-input');
                        n.type = 'number';
                        n.min = 1;
                        n.value = g.n || 10;
                        n.style.width = '58px';
                        n.setAttribute('aria-label', `${name} target`);
                        n.addEventListener('change', () => patch({ n: Math.max(1, Math.floor(+n.value) || 1) }));
                        row.append(n);
                    }
                    const s = el('select', 'ffs-select');
                    s.setAttribute('aria-label', `When ${name} counts as done`);
                    for (const [v, t] of [['attempts', 'attempts'], ['nerve', 'nerve spent'], ...(COLLECT.includes(g.slug) ? [['collect', 'Nothing to collect']] : [])]) {
                        const o = el('option', '', t);
                        o.value = v;
                        o.selected = v === g.kind;
                        s.append(o);
                    }
                    s.addEventListener('change', () => patch({ kind: s.value }));
                    row.append(s);
                }
                row.append(small('×', `Remove ${name} from my list`, () => setList(S.list.filter(x => x !== g))));
                box.append(row);
            });
            const rest = [...names()].filter(([slug]) => !S.list.some(g => g.slug === slug));
            if (rest.length) {
                box.append(ui.group(S.list.length ? 'Not on my list' : 'Add your crimes'));
                const chips = el('div');
                chips.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px';
                for (const [slug, name] of rest) {
                    const b = el('button', 'ffs-btn', '+ ' + name);
                    b.type = 'button';
                    b.addEventListener('click', () => setList([...S.list, defaultGoal(slug)]));
                    chips.append(b);
                }
                box.append(chips);
            }
            box.append(ui.group('Buttons'),
                ui.toggle({ label: 'Number the crimes on the hub page', hint: 'Shows your order, and a tick when finished', value: S.badges, onChange: v => save({ badges: v }) }),
                ui.toggle({ label: 'Skip crimes I can\'t afford', hint: 'Goes to the next one you have the nerve for', value: S.skipPoor, onChange: v => save({ skipPoor: v }) }),
                ui.toggle({ label: 'Next crime button on crime pages', hint: 'Once that crime is done for the day', value: S.nextBtn, onChange: v => save({ nextBtn: v }) }),
                ui.note('Attempts and nerve are counted on this device, from the first time you open each crime that day.'));
            keyBox();
        }
        const fact = (l, h, v, tone) => { const r = el('div', 'ffs-row'); const a = el('div', 'ffs-label'); a.append(el('span', '', l), el('span', 'ffs-hint', h)); const b = el('b', '', v); b.style.cssText = `white-space:nowrap;color:${tone === true ? '#7fd38e' : tone || '#ddd'}`; r.append(a, b); box.append(r); };
        function keyBox() {
            if (hub.installed() && apiKey()) return;
            box.append(ui.group('API key'));
            if (!hub.installed()) box.append(ui.text({ label: 'API key (optional, Minimal)', value: load(OWN_KEY, ''), placeholder: '16-character key', password: true, onChange: v => {
                v = v.trim();
                if (v && !/^[A-Za-z0-9]{16}$/.test(v)) { factsError = 'not saved: an API key is 16 letters and numbers.'; return redraw(); }
                store(OWN_KEY, v);
                factsError = triedKey = '';
                for (const k of Object.keys(asked)) delete asked[k];
                redraw();
            } }));
            if (factsError) box.append(ui.note('API key: ' + factsError));
            else if (!apiKey()) box.append(ui.note(hub.installed() ? 'Add an API key in Lily Pad and this script will check which honors, medals and uniques you have.' : 'With a key, the script checks which honors, medals and uniques you have.'));
        }

        // ── Crimes tab ──────────────────────────────────────────────────────
        // One layout for every crime. A crime only supplies its own details here, and all of
        // aims, honors, medal and uniques are needed, so no section can be left out:
        //   aims     [[id, what it does]]            options  () => [rows]  (optional)
        //   honors   [[name, how, honor id?]]        medal    [Torn's type, name, which crimes]
        //   uniques  { list, sub: u => text, now: (u, skill) => [text, color] }
        //   picks    () => [[thing, choice]], picksNote  (optional, for choices that don't change)
        const GREY = '#b0b0b0';
        const AMBER = '#f0b44c';
        const n = x => x.toLocaleString('en-US');
        const PAGES = {
            searchforcash: {
                aims: [['skill', 'the spot with the best odds now'], ['merits', 'a spot that helps an honor you need'], ['uniques', 'a spot that can give one you need']],
                options: () => [ui.number({ label: 'Pause when the best odds are under', hint: 'You can still search anyway', suffix: '%', min: 0, max: 100, value: S.low, onChange: v => save({ low: Math.min(100, Math.max(0, Math.round(+v) || 0)) }) })],
                honors: [['Pay Dirt', 'Reach skill 100'], ['Spoiled Rotten', 'Find all 7 rotten items in the Trash'], ['Shore Thing', 'Find Sand on the Beach at low tide (70% or more). A Bucket helps a lot']],
                medal: ['theft', 'Theft', 'Search for Cash, Shoplifting, Pickpocketing and Burglary'],
                uniques: {
                    list: SFC_UNIQUES,
                    sub: u => [u.spot, 'skill ' + u.lvl, u.min && u.max ? `${u.min}% to ${u.max}%` : u.min ? `${u.min}% or more` : u.max ? `${u.max}% or less` : '', u.need && 'needs ' + u.need].filter(Boolean).join(' · '),
                    now: u => {
                        const seen = day.sfc && Date.now() - day.sfc.at < 15 * 60e3 ? day.sfc.pct[u.spot] : null;
                        if (seen == null) return null;
                        if (!inRange(u, seen)) return [`Now ${seen}%`, GREY];
                        if (!u.need || owns(u.need)) return ['Available now', true];
                        return owns(u.need) === false ? ['Not owned', AMBER] : ['Item not checked', GREY];
                    },
                },
            },
            bootlegging: {
                aims: [['skill', 'a balanced mix of DVDs, sold by hand'], ['merits', 'what your honors and medals still need, sold by your online store'], ['uniques', 'sells once your skill unlocks one']],
                honors: [['Box Office', 'Reach skill 100'], ['Cinephile', 'Sell 10,000 DVDs of each genre'], ['Online Entrepreneur', '10,000 online store customers. Keep every genre in stock']],
                medal: ['counterfeit', 'Counterfeiting', 'Bootlegging and Forgery'],
                uniques: { list: BOOT_UNIQUES, sub: u => 'Selling · skill ' + u.lvl, now: () => ['Available now', true] },
                picks: () => GENRES.slice().sort((a, b) => MIX[b] - MIX[a]).map(g => [g, Math.round(100 * MIX[g] / MIX_ALL) + '%']),
                picksNote: 'Some genres sell faster, so it copies more of those. You can still choose a genre yourself.',
            },
            disposal: {
                aims: [['skill', 'the method most likely to succeed'], ['merits', 'a Dead Body to dissolve first, if you need it'], ['uniques', 'the method that can give one you need, even if it fails more often']],
                options: () => [ui.select({ label: 'When I don\'t have the item', hint: 'Shovel, Gasoline and so on', options: [['market', 'Open the Item Market'], ['next', 'Try the next option']], value: S.missing, onChange: v => { blocked = {}; save({ missing: v }); } })],
                honors: [['Trash Bandit', 'Reach skill 100', 1104], ['Dissolving Agent', 'Dissolve a Dead Body', DISSOLVE], ['Clean Slate', 'Succeed at all of a day\'s jobs', 1360]],
                medal: ['illicit', 'Illicit Services', 'Includes Disposal'],
                uniques: {
                    list: Object.entries(JOB_UNIQUES).map(([type, u]) => ({ ...u, type })),
                    sub: u => `${u.type} · ${u.method}`,
                    now: u => { const j = day.jobs && Object.keys(day.jobs.types || {}).length ? day.jobs.types : null; return j ? (j[u.type] ? ['In today\'s jobs', true] : ['Not today', GREY]) : null; },
                },
                picks: () => TYPES.map(x => [x, prefs(x)[0]]),
                picksNote: 'You can still pick a different method on any job.',
            },
        };
        let crime = PAGES[slugNow()] ? slugNow() : (S.list.find(g => PAGES[g.slug]) || { slug: 'searchforcash' }).slug;
        let showAll = false;
        function crimePage() {
            const pg = PAGES[crime];
            const key = apiKey();
            const cap = s => s[0].toUpperCase() + s.slice(1);
            const unknown = !key ? '' : facts.awards || factsError ? 'Not known' : 'Checking…';
            box.append(ui.select({ label: 'Crime', options: CRIMES.filter(c => PAGES[c[0]]).map(c => [c[0], nameOf(c[0])]), value: crime, onChange: v => { crime = v; showAll = false; redraw(); } }));

            const aim = ui.choice({ label: 'Aim for', options: pg.aims.map(([id]) => [id, cap(id)]), value: pg.aims.some(a => a[0] === S.aim) ? S.aim : 'skill', onChange: v => { save({ aim: v }); redraw(); } });
            aim.firstChild.style.flexBasis = '60px'; // four choices still fit beside the label on a phone
            box.append(ui.group('Aim'), aim);
            const what = el('div', 'ffs-note');
            for (const [id, text] of pg.aims) { const d = el('div'); const b = el('b', '', cap(id) + ': '); b.style.color = '#ccc'; d.append(b, text); what.append(d); }
            box.append(what);

            if (pg.options) box.append(ui.group('Options'), ...pg.options());

            const honorsNow = pg.honors.map(([name, , id]) => honorNamed(name) || (known() && facts.awards && id && facts.awards.honors.find(h => h.id === id)) || null);
            box.append(ui.group('Honors' + (honorsNow.every(Boolean) ? `: ${honorsNow.filter(h => h.have).length} of ${honorsNow.length}` : '')));
            if (!key) box.append(ui.note(hub.installed() ? 'Add an API key in Lily Pad to see which honors, medals and uniques you have.' : 'Add an API key on My list to see which honors, medals and uniques you have.'));
            pg.honors.forEach(([name, how], i) => {
                const h = honorsNow[i];
                fact(name, how, !h ? unknown : h.have ? '✓ Done' : h.at && h.at[1] > 1 ? `${n(h.at[0])} of ${n(h.at[1])}` : 'Not yet', h ? h.have || AMBER : GREY);
            });

            const [kind, medalName, medalCrimes] = pg.medal;
            const m = medalsOf(kind);
            const next = m && m.next;
            box.append(ui.group('Medals' + (m ? `: ${m.have} of ${m.total}` : '')));
            fact(medalName, medalCrimes + (next ? ` · next at ${n(next.at[1])}` : ''), !m ? unknown : m.have === m.total ? '✓ Done' : next ? `${n(Math.max(0, next.at[1] - next.at[0]))} to go` : 'Not yet', m ? m.have === m.total || AMBER : GREY);

            const { list, sub, now } = pg.uniques;
            const mineNow = mineOf(crime);
            const has = list.map(u => had(crime, u));
            const got = has.filter(x => x === true).length;
            box.append(ui.group(has.some(x => x !== null) ? `Uniques: ${got} of ${list.length}` : `Uniques: ${list.length} to find`));
            list.forEach((u, i) => {
                if (has[i] && !showAll) return;
                const [text, tone] = has[i] ? ['✓ Done', true] : has[i] === null ? [key && !factsError && !mineNow ? 'Checking…' : key ? 'Not known' : '', GREY] : u.lvl > mineNow.skill ? ['Skill ' + u.lvl, GREY] : now(u) || ['Not yet', GREY];
                fact(u.name, sub(u), text, tone);
            });
            if (got) {
                const b = el('button', 'ffs-btn', showAll ? 'Hide the ones you have' : `Show the ${got} you have`);
                b.type = 'button';
                b.style.alignSelf = 'flex-start';
                b.addEventListener('click', () => { showAll = !showAll; redraw(); });
                box.append(b);
            }

            if (pg.picks) {
                const grid = el('div');
                grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(145px,1fr));gap:6px 18px';
                for (const [a, b] of pg.picks()) { const d = el('div'); d.style.cssText = 'display:flex;justify-content:space-between;gap:6px;color:#ccc'; d.append(el('span', '', a), el('b', '', b)); grid.append(d); }
                box.append(ui.group('What it picks'), grid);
                if (pg.picksNote) box.append(ui.note(pg.picksNote));
            }

            if (!key) return;
            const foot = ui.button({ label: factsError ? 'Couldn\'t check: ' + factsError : 'Checked once a day', text: 'Check again', onClick: () => Promise.all([askAwards(true), askUniques(crime, true), crime === 'disposal' ? fetchHonors(true) : null]).then(redrawIfOpen) });
            foot.style.cssText = 'margin-top:6px;padding-top:10px;border-top:1px solid #3a3a3a';
            box.append(foot);
            // Ask for anything not checked today. If it's already being asked for, look again shortly.
            const ask1 = (what, fn) => {
                if (fresh(what) || asked[what] === key) return;
                if (asked[what] === 'busy') return void setTimeout(redrawIfOpen, 700);
                const p = fn();
                if (p) p.then(redrawIfOpen);
            };
            ask1('awards', askAwards);
            ask1('u:' + crime, () => askUniques(crime));
            if (!facts.ids) ask1('ids', askIds);
            if (list.some((u, i) => u.need && has[i] === false)) { const p = askItems(); if (p) p.then(redrawIfOpen); }
        }
        redraw();
    }

    // ─── Styles ──────────────────────────────────────────────────────────────
    const style = el('style');
    style.textContent = `
        .ffc { margin: 8px 0; padding: 10px 12px; clear: both; border: 1px solid #4a4a4a; border-radius: 6px; background: #262626; color: #e6e6e6; font: 12px/1.35 Arial, sans-serif; display: flex; flex-direction: column; gap: 8px; }
        .ffc, .ffc * { box-sizing: border-box; }
        .ffc button { margin: 0; font: 12px Arial, sans-serif; letter-spacing: normal; text-transform: none; text-shadow: none; cursor: pointer; }
        .ffc b { font-weight: 700; }
        .ffc button:disabled { cursor: default; }
        .ffc-row { display: flex; gap: 8px; }
        .ffc-go { flex: 1 1 0; min-width: 0; min-height: 48px; display: flex; align-items: center; gap: 10px; padding: 6px 12px; border: 1px solid transparent; border-radius: 6px; text-align: left; }
        .ffc-txt { display: flex; flex-direction: column; min-width: 0; }
        .ffc-txt b { font-size: 16px; letter-spacing: .03em; }
        .ffc-sub { font-size: 11px; }
        .ffc-pill { margin-left: auto; flex: none; padding: 3px 8px; border-radius: 10px; background: rgba(0,0,0,.75); color: #fff; font-size: 12px; font-weight: 700; }
        .ffc-green { background: #4CC261; color: #10241A; }
        .ffc-green .ffc-pill { color: #a6e6b2; }
        .ffc-yellow { background: #f0b44c; color: #2a1c00; }
        .ffc-yellow .ffc-pill { color: #f6cf85; }
        .ffc-blue { background: #7fb6ff; color: #0b1a2c; }
        .ffc-grey { background: #3a3a3a; color: #ddd; border-color: #555; }
        .ffc-grey:disabled { color: #aaa; }
        .ffc-stop { background: #3a3a3a; color: #ffb3b5; border-color: #8a3a3d; }
        .ffc-skip { flex: none; width: 56px; border: 1px solid #555; border-radius: 6px; background: #3a3a3a; color: #eee; font-size: 12px; }
        .ffc-seg { flex: none; display: inline-flex; border: 1px solid #555; border-radius: 5px; overflow: hidden; }
        .ffc-seg button { height: 26px; padding: 0 10px; border: 0; border-left: 1px solid #555; background: #1b1b1b; color: #bbb; font-size: 11px; }
        .ffc-seg button:first-child { border-left: 0; }
        .ffc-seg button.on { background: #4CC261; color: #10241A; font-weight: bold; }
        .ffc-seg button.soft { background: #2f5a38; color: #dff5e3; }
        .ffc-stats { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 6px 16px; max-width: 460px; }
        .ffc-stats div { display: flex; flex-direction: column; gap: 2px; white-space: nowrap; }
        .ffc-stats span { color: #9a9a9a; font-size: 11px; }
        .ffc-enh { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 8px; color: #f0b44c; }
        .ffc-enh span { flex: 1 1 100%; }
        .ffc .ffc-mini { flex: 1 1 0; max-width: 220px; min-height: 34px; padding: 0 12px; border: 0; border-radius: 5px; font-size: 12px; font-weight: 700; }
        .ffc-foot { display: flex; flex-wrap: wrap; justify-content: flex-end; align-items: center; gap: 6px 12px; color: #b8b8b8; }
        .ffc-warn { color: #f0b44c; }
        .ffc-note { flex: 1 1 110px; min-width: 0; }
        .ffc-link { flex: none; padding: 5px 10px; border: 1px solid #555; border-radius: 4px; background: #3a3a3a; color: #eee; }
        .ffc-link:hover { background: #454545; }
        .crime-option[data-ffc-target] { box-shadow: inset 0 0 0 2px #4CC261; }
        button[data-ffc-genre] { box-shadow: inset 0 0 0 2px #4CC261 !important; }
        button[data-ffc-method] { outline: 2px solid #4CC261 !important; outline-offset: 1px; border-radius: 50%; }
        @media (max-width: 700px) {
            .ffc { padding: 8px 10px; }
            .ffc-go { gap: 6px; padding: 6px 8px; }
            .ffc-txt b { font-size: 15px; }
            .ffc-pill { padding: 2px 6px; font-size: 11px; }
            .ffc-foot { gap: 6px 8px; }
            .ffc-note { flex-basis: 90px; }
            .ffc-link { padding: 5px 8px; }
            .ffc-seg button { padding: 0 8px; }
        }
        a.crimes-hub-crime[data-ffc-n] { position: relative; }
        a.crimes-hub-crime[data-ffc-n]::before { content: attr(data-ffc-n); position: absolute; top: 6px; left: 6px; z-index: 5; display: flex; align-items: center; justify-content: center; min-width: 22px; height: 22px; padding: 0 5px; box-sizing: border-box; border-radius: 11px; background: #333; color: #fff; font: 700 12px/1 Arial, sans-serif; }
        a.crimes-hub-crime[data-ffc-state="next"] { outline: 2px solid #4CC261; outline-offset: -2px; }
        a.crimes-hub-crime[data-ffc-state="next"]::before { background: #4CC261; color: #10241A; }
        a.crimes-hub-crime[data-ffc-state="done"]::before { content: ''; background: #4CC261 url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 22 22'%3E%3Cpath d='M6.5 11.3l3 3 6-6.6' fill='none' stroke='%2310241A' stroke-width='2.6' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E") center / 22px 22px no-repeat; }
    `;
    document.head.appendChild(style);

    // ─── Start ───────────────────────────────────────────────────────────────
    // The page watcher only redraws this script's bar and marks; it never clicks or sends anything.
    new MutationObserver(muts => {
        if (muts.every(m => bar && (m.target === bar || bar.contains(m.target)))) return;
        soon();
    }).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'aria-disabled', 'aria-label', 'disabled'] });
    window.addEventListener('hashchange', () => { note = ''; busy = null; emptySince = 0; ownGenre = ''; anyway = noBlanks = false; soon(); });
    setInterval(() => { if (!document.hidden) refresh(); }, 20e3); // nerve, reset time and the new day
    refresh();
})();
