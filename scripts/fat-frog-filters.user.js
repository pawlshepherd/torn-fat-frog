// ==UserScript==
// @name         Fat Frog Filters
// @namespace    fatfrog.torn.fat-frog-filters
// @version      0.12.7
// @description  Hide and highlight rows with your own rules: Raceway custom races (with sorting and car suggestions), the hospital list, bounties and the Auction House.
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/page.php?sid=racing*
// @match        https://www.torn.com/loader.php?sid=racing*
// @match        https://www.torn.com/hospitalview.php*
// @match        https://www.torn.com/bounties.php*
// @match        https://www.torn.com/amarket.php*
// @run-at       document-end
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-filters.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-filters.user.js
// @fatfrog-id   fat-frog-filters
// @fatfrog-icon M28 58H92L68 81V98L52 90V81Z
// @fatfrog-summary Hide and highlight races, hospital, bounty and auction rows with your own rules
// @fatfrog-notes Filters can now be switched off in Lily Pad, on its own or as part of a preset. When it's off it does nothing on the page.
// @fatfrog-page            Raceway | https://www.torn.com/page.php?sid=racing
// @fatfrog-page            Hospital | https://www.torn.com/hospitalview.php
// @fatfrog-page            Bounties | https://www.torn.com/bounties.php
// @fatfrog-page            Auction House | https://www.torn.com/amarket.php
// @fatfrog-key             none
// @fatfrog-tos-storage     Only locally (your rules and settings, in this browser)
// @fatfrog-tos-sharing     Nobody
// @fatfrog-tos-purpose     Personal gain (finding races and the right car; sorting the hospital, bounty and auction lists)
// @fatfrog-tos-key         Not stored / Not shared (no API key used)
// @fatfrog-tos-level       None (no API key used)
// ==/UserScript==

/*
 * Compliance notes
 * - Makes no network requests of its own (no Torn page requests, no API, no third-party sites).
 * - It only hides, dims, highlights and reorders rows of the list you are currently viewing (custom races,
 *   hospital, bounties, Auction House), and adds badges to them. It never clicks anything by itself and never submits forms.
 * - Optional "One-tap join" (off by default): when YOU tap a race's "Join this Race", the script cancels that
 *   tap (which would only have opened Torn's local "Are you sure?" box, no request) and clicks that same race's
 *   real Join link instead. One tap = one click on a Torn element = one request. It never clicks both, never
 *   clicks without a tap, and leaves password-protected races alone.
 * - Auction House page links at both ends (off by default): a copy of Torn's page numbers. Tapping a number in
 *   the copy taps that same number in Torn's own bar: one tap = one click on a Torn link = one page change.
 * - Settings are stored in this browser only (localStorage). No API key is used.
 * - Terms of Service: the details block given to FatFrogHubClient (shown on the Areas settings tab when
 *   Lily Pad isn't installed) is copied word for word from the @fatfrog-page / -key / -tos- header lines.
 * - Fat Frog Filters. Works alone, or with Lily Pad installed (settings then open inside Lily Pad).
 */

(function () {
    'use strict';
    // Lily Pad can switch Filters off (on its own or in a preset): then it does nothing at all on this page.
    if (FatFrogSwitchedOff({ id: 'fat-frog-filters', name: 'Fat Frog Filters', version: '0.12.7' })) return;

    const VERSION = '0.12.7'; // keep in step with @version and the version given to FatFrogHubClient below
    const KEY = 'fatfrog:filters:v1';
    const TRACKS = ['Uptown', 'Withdrawal', 'Underdog', 'Parkland', 'Docks', 'Commerce', 'Two Islands', 'Industrial',
        'Vector', 'Mudpit', 'Hammerhead', 'Sewage', 'Meltdown', 'Speedway', 'Stone Park', 'Convict'];

    // ─── Storage ────────────────────────────────────────────────────────────
    const store = {
        get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
        set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* storage full or blocked */ } },
    };

    const uid = () => Math.random().toString(36).slice(2, 9);
    const W = window;

    // Built-in racing rules. Each is added once; deleting one keeps it deleted.
    const SEEDS = {
        competitions: () => ({ id: uid(), seed: 'competitions', on: true, action: 'always', style: 'none',
            conds: [{ field: 'competition', op: 'is', value: true }], exceptions: [] }),
    };
    const clone = (o) => JSON.parse(JSON.stringify(o));

    // Which areas Fat Frog Filters works on (Areas tab). Switching one off removes everything the script added there.
    const AREAS = [
        ['racing', 'Raceway', 'Custom race filters, sorting, badges, car suggestions and one-tap join'],
        ['hospital', 'Hospital', 'Hospital list filters'],
        ['bounties', 'Bounties', 'Bounty list filters'],
        ['auctions', 'Auction House', 'Auction House filters'],
    ];

    const DEFAULTS = () => ({
        areas: Object.fromEntries(AREAS.map(([k]) => [k, true])),
        enabled: true,
        mode: 'hide',           // what Hide rules do: 'hide' | 'dim'
        collapsed: true,
        sort: 'start',          // 'start' (start time, then most joined) | 'joined' (most joined, then start time) | 'off' (Torn order)
        waiting: 'top',         // where "Waiting" races go when sorting: 'top' | 'bottom'
        badges: { drivers: true, tct: true },
        suggestCars: true,      // highlight + move up cars whose name matches the race's track
        oneTapJoin: false,      // tapping "Join this Race" goes straight to the real Join link (see oneTapJoin below)
        seeded: Object.keys(SEEDS),
        rules: Object.values(SEEDS).map(f => f()),
        // Two named sets of racing rules (e.g. day and night); `rules` is always the active set's list.
        racingSet: 0,
        racingSets: null,       // filled in by linkSets()
        hospital: { enabled: true, mode: 'hide', collapsed: true, rules: [] },
        bounties: { enabled: true, mode: 'hide', collapsed: true, rules: [] },
        auctions: { enabled: true, mode: 'hide', collapsed: true, rules: [], pagination: false, keepMine: true },
    });

    function loadSettings() {
        const d = linkSets(DEFAULTS());
        // One-off: pick up settings saved in this page by v0.1–0.2 (Torn PDA / no Tampermonkey storage).
        const s = store.get(KEY, null) || store.get('fatfrog:racing-rules:v1', null) || store.get('rr_settings_v1', null);
        if (!s || typeof s !== 'object') return d;
        const out = {
            ...d, ...s,
            areas: { ...d.areas, ...(s.areas || {}) },
            badges: { ...d.badges, ...(s.badges || {}) },
            rules: Array.isArray(s.rules) ? s.rules : d.rules,
            seeded: Array.isArray(s.seeded) ? s.seeded : ['competitions'],
            hospital: { ...d.hospital, ...(s.hospital || {}) },
            bounties: { ...d.bounties, ...(s.bounties || {}) },
            auctions: { ...d.auctions, ...(s.auctions || {}) },
            racingSets: Array.isArray(s.racingSets) ? s.racingSets : null,   // none saved yet: built from `rules`
        };
        if (!Array.isArray(out.hospital.rules)) out.hospital.rules = [];
        if (!Array.isArray(out.bounties.rules)) out.bounties.rules = [];
        if (!Array.isArray(out.auctions.rules)) out.auctions.rules = [];
        // Auction fields that were tried and removed (0.10.0 "Your bid", 0.10.2 "Time left"): drop rules and
        // exceptions that used them.
        const gone = (conds) => (conds || []).some(c => c.field === 'yourBid' || c.field === 'timeLeft');
        out.auctions.rules = out.auctions.rules.filter(r => !gone(r.conds))
            .map(r => ({ ...r, exceptions: (r.exceptions || []).filter(ex => !gone(ex.conds)) }));
        // Older saves: entries had no highlight style (Torn already highlights competitions).
        // v0.6 and earlier kept "Always show" as a separate racing list: turn each entry into an
        // Always show rule at the top of the racing rules.
        if (Array.isArray(s.always)) {
            const moved = s.always.map(a => ({ id: a.id || uid(), seed: a.seed, on: a.on !== false, action: 'always',
                style: a.style || 'none', conds: a.conds || [], exceptions: [] }));
            out.rules = moved.concat(out.rules);
            delete out.always;
        }
        for (const [k, make] of Object.entries(SEEDS)) {
            if (!out.seeded.includes(k)) {
                out.rules.unshift(make());
                if (Array.isArray(out.racingSets)) out.racingSets.forEach((st, i) => { if (i !== out.racingSet && Array.isArray(st.rules)) st.rules.unshift(make()); });
                out.seeded.push(k);
            }
        }
        return linkSets(out);
    }
    // Racing filter sets. Before 0.12.3 there was one list of racing rules: it becomes the first set, and the
    // second starts as a copy of it. Afterwards `rules` is the very same list as the active set's, so the rules
    // panel and the rules engine work on it as before.
    const SET_NAMES = [['Day', '☀️'], ['Night', '🌙']];
    function linkSets(o) {
        const old = Array.isArray(o.racingSets) ? o.racingSets : [];
        o.racingSet = o.racingSet === 1 ? 1 : 0;
        o.racingSets = SET_NAMES.map(([name, short], i) => {
            const st = old[i] && typeof old[i] === 'object' ? old[i] : {};
            return {
                name: typeof st.name === 'string' && st.name.trim() ? st.name.trim().slice(0, 20) : name,
                short: typeof st.short === 'string' && st.short.trim() ? st.short.trim() : short,
                rules: Array.isArray(st.rules) ? st.rules : (i === o.racingSet ? o.rules : clone(o.rules)),
            };
        });
        o.rules = o.racingSets[o.racingSet].rules;
        return o;
    }
    function useSet(i) {
        if (i !== 0 && i !== 1 || i === settings.racingSet) return;
        settings.racingSet = i;
        settings.rules = settings.racingSets[i].rules;
        save();
        if (panel && PG === PAGES.racing) { renderRules(); renderSetButtons(); }
    }
    // Short names: up to 3 characters, or one emoji (an emoji can be several characters underneath).
    const shortOk = (t) => { const a = Array.from(t.trim()); return a.length >= 1 && a.length <= 3; };
    let settings = loadSettings();
    const areaOn = (k) => !settings.areas || settings.areas[k] !== false;
    function save() { store.set(KEY, settings); schedule(); }

    // ─── Fields / operators ────────────────────────────────────────────────
    const FIELDS = {
        track:       { label: 'Track', type: 'enum', options: TRACKS },
        name:        { label: 'Name', type: 'text' },
        car:         { label: 'Car required', type: 'text' },
        carClass:    { label: 'Car class', type: 'enum', options: ['Any', 'A', 'B', 'C', 'D', 'E', 'Specific car'] },
        stock:       { label: 'Stock cars only', type: 'bool' },
        restricted:  { label: 'Car restricted (class or car)', type: 'bool' },
        laps:        { label: 'Laps', type: 'num' },
        joined:      { label: 'Drivers joined', type: 'num' },
        maxDrivers:  { label: 'Max drivers', type: 'num' },
        spaces:      { label: 'Spaces left', type: 'num' },
        startsIn:    { label: 'Starts in', type: 'time' },
        fee:         { label: 'Fee', type: 'money' },
        hasFee:      { label: 'Has a join fee', type: 'bool' },
        full:        { label: 'Full', type: 'bool' },
        waiting:     { label: 'Waiting', type: 'bool' },
        protected:   { label: 'Password protected', type: 'bool' },
        compatible:  { label: 'One of my cars fits', type: 'bool' },
        competition: { label: 'Competition', type: 'bool' },
        anyCar:      { label: 'Any car allowed', type: 'bool' },
    };
    const NUM_OPS = [['eq', '='], ['ne', '≠'], ['lt', '<'], ['le', '≤'], ['gt', '>'], ['ge', '≥'], ['between', 'between']];
    const OPS = {
        enum: [['is', 'is any of'], ['not', 'is none of']],
        text: [['contains', 'contains'], ['notcontains', "doesn't contain"], ['is', 'is exactly']],
        num: NUM_OPS, time: NUM_OPS, money: NUM_OPS,
        bool: [['is', 'is']],
    };

    // Hospital list fields (read from the rows of hospitalview.php you are viewing).
    const HOSP_FIELDS = {
        name:       { label: 'Name', type: 'text' },
        level:      { label: 'Level', type: 'num' },
        timeLeft:   { label: 'Time left', type: 'time' },
        activity:   { label: 'Activity', type: 'enum', options: ['Online', 'Idle', 'Offline'] },
        inFaction:  { label: 'In a faction', type: 'bool' },
        faction:    { label: 'Faction', type: 'text' },
        revivable:  { label: 'Revives on', type: 'bool' },
    };

    // Bounty list fields (bounties.php main list).
    const BOUNTY_FIELDS = {
        name:      { label: 'Target name', type: 'text' },
        level:     { label: 'Level', type: 'num' },
        reward:    { label: 'Reward', type: 'money' },
        quantity:  { label: 'Quantity', type: 'num' },
        status:    { label: 'Status', type: 'enum', options: ['Okay', 'Hospital / jail', 'Travelling'] },
        available: { label: 'Available', type: 'bool' },
    };

    // Auction House fields (amarket.php rows on the tab you're viewing).
    const AUCTION_FIELDS = {
        name:       { label: 'Item', type: 'text' },
        type:       { label: 'Type', type: 'enum', options: ['Weapon', 'Armour', 'Item'] },
        rarity:     { label: 'Rarity', type: 'enum', options: ['None', 'Yellow', 'Orange', 'Red'] },
        bonus:      { label: 'Bonus', type: 'text' },
        bonusPct:   { label: 'Bonus %', type: 'num' },
        bonusCount: { label: 'Number of bonuses', type: 'num' },
        damage:     { label: 'Damage', type: 'num' },
        accuracy:   { label: 'Accuracy', type: 'num' },
        armour:     { label: 'Armour', type: 'num' },
        topBidder:  { label: 'Current top bidder', type: 'text' },
        seller:     { label: 'Seller', type: 'text' },
        bid:        { label: 'Current bid', type: 'money' },
        bids:       { label: 'Number of bids', type: 'num' },
    };

    function parseMoney(s) {
        const m = String(s).toLowerCase().replace(/[$,\s]/g, '').match(/^(\d*\.?\d+)([kmb]?)$/);
        if (!m) return NaN;
        return Math.round(parseFloat(m[1]) * ({ k: 1e3, m: 1e6, b: 1e9 }[m[2]] || 1));
    }
    // "2h", "45m", "1h30m", "1d 2h" → minutes. A bare number means hours.
    function parseTime(s) {
        const t = String(s).toLowerCase().trim();
        if (/^\d*\.?\d+$/.test(t)) return Math.round(parseFloat(t) * 60);
        const d = t.match(/(\d+)\s*d/), h = t.match(/(\d+)\s*h/), m = t.match(/(\d+)\s*m/);
        if (!d && !h && !m) return NaN;
        return (d ? +d[1] * 1440 : 0) + (h ? +h[1] * 60 : 0) + (m ? +m[1] : 0);
    }
    function fmtMoney(n) {
        if (n >= 1e9) return '$' + +(n / 1e9).toFixed(2) + 'b';
        if (n >= 1e6) return '$' + +(n / 1e6).toFixed(2) + 'm';
        if (n >= 1e3) return '$' + +(n / 1e3).toFixed(2) + 'k';
        return '$' + n;
    }
    function fmtTime(min) {
        const h = Math.floor(min / 60), m = min % 60;
        return (h ? h + 'h' : '') + (m || !h ? (h ? ' ' : '') + m + 'm' : '');
    }
    function fmtVal(type, v) {
        if (type === 'money') return fmtMoney(v);
        if (type === 'time') return fmtTime(v);
        return String(v);
    }
    function parseVal(type, s) {
        if (type === 'money') return parseMoney(s);
        if (type === 'time') return parseTime(s);
        return parseFloat(s);
    }

    function condLabel(c, fields = FIELDS) {
        const f = fields[c.field];
        if (!f) return '?';
        if (f.type === 'bool') return (c.value ? '' : 'not ') + f.label;
        const op = (OPS[f.type].find(o => o[0] === c.op) || ['', c.op])[1];
        if (f.type === 'enum') return `${f.label} ${op} ${(c.value || []).join(' / ') || '—'}`;
        if (f.type === 'text') {
            const parts = String(c.value || '').split(',').map(x => x.trim()).filter(Boolean);
            return parts.length > 1 ? `${f.label} ${op} ${parts.map(x => '"' + x + '"').join(c.op === 'notcontains' ? ' / ' : ' or ')}` : `${f.label} ${op} "${c.value || ''}"`;
        }
        if (c.op === 'between') return `${f.label} ${fmtVal(f.type, c.value)}–${fmtVal(f.type, c.value2)}`;
        return `${f.label} ${op} ${fmtVal(f.type, c.value)}`;
    }

    // ─── Reading rows ──────────────────────────────────────────────────────
    const ROW_SEL = '.events-list > li:not(.clear)';

    // Text of an element without anything this script added.
    function txt(el) {
        if (!el) return '';
        const c = el.cloneNode(true);
        c.querySelectorAll('.rr-ui').forEach(n => n.remove());
        return c.textContent.replace(/\s+/g, ' ').trim();
    }

    function parseRow(li) {
        const d = {};
        const drv = txt(li.querySelector('li.drivers')).replace(/\s+/g, '').match(/(\d+)\/(\d+)/);
        d.joined = drv ? +drv[1] : null;
        d.maxDrivers = drv ? +drv[2] : null;
        d.spaces = drv ? Math.max(0, d.maxDrivers - d.joined) : null;
        d.full = drv ? d.joined >= d.maxDrivers : false;

        const st = txt(li.querySelector('.event-wrap .startTime') || li.querySelector('.startTime')).toLowerCase();
        d.startText = st;
        d.waiting = !st || st.includes('waiting');
        d.startsIn = null;
        if (!d.waiting) {
            const v = parseTime(st);
            d.startsIn = Number.isNaN(v) ? null : v;
        }

        const trackEl = li.querySelector('.event-header li.track') || li.querySelector('li.track');
        let track = '';
        if (trackEl) {
            track = Array.from(trackEl.childNodes).filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join(' ').trim();
            if (!TRACKS.includes(track)) {
                const all = txt(trackEl);
                track = TRACKS.find(t => all.includes(t)) || track || all;
            }
        }
        d.track = track;

        const lapsM = txt(li.querySelector('.event-header .laps') || li.querySelector('.laps')).match(/\d+/);
        d.laps = lapsM ? +lapsM[0] : null;
        // Fees look like "$0", "$7.5k", "$100k", "$1m".
        const feeM = txt(li.querySelector('li.fee')).replace(/fee:?/i, '').match(/\$?\s*([\d.,]+\s*[kmb]?)/i);
        const fee = feeM ? parseMoney(feeM[1]) : 0;
        d.fee = Number.isNaN(fee) ? 0 : fee;
        d.hasFee = d.fee > 0;
        // The header's car cell: "Any car", "Any stock class E car", "Edomondo NSX"...
        const carEl = li.querySelector('.event-header li.car') || li.querySelector('li.car') || li.querySelector('.car');
        d.car = txt(carEl && (carEl.querySelector('.t-hide') || carEl));
        d.anyCar = /^any car$/i.test(d.car) || /any class$/i.test(txt(carEl && carEl.querySelector('.d-hide')));
        const clsName = carEl ? Array.from(carEl.classList).find(c => /^class-[a-e]$/i.test(c)) : null;
        const clsTxt = d.car.match(/class ([A-E])\b/i);
        d.carClass = d.anyCar ? 'Any' : clsName ? clsName.slice(6).toUpperCase() : clsTxt ? clsTxt[1].toUpperCase() : 'Specific car';
        d.stock = /\bstock\b/i.test(d.car);
        d.restricted = !d.anyCar;
        d.name = txt(li.querySelector('.event-wrap .name') || li.querySelector('.name'));
        d.protected = li.classList.contains('protected');
        d.compatible = !li.classList.contains('no-suitable');
        d.competition = li.classList.contains('gold');
        return d;
    }

    // ─── Rule evaluation ───────────────────────────────────────────────────
    function testCond(c, d, fields = FIELDS) {
        const f = fields[c.field];
        if (!f) return false;
        const v = d[c.field];
        switch (f.type) {
            case 'bool': return !!v === !!c.value;
            case 'enum': {
                const hit = (c.value || []).includes(v);
                return c.op === 'not' ? !hit : hit;
            }
            case 'text': {
                // Several words separated by commas mean "any of them": "Enfield, ArmaLite" matches either.
                // "doesn't contain" then means none of them.
                const s = String(v || '').toLowerCase();
                const raw = String(c.value || '').toLowerCase();
                const qs = raw.includes(',') ? raw.split(',').map(x => x.trim()).filter(Boolean) : [raw];
                if (c.op === 'is') return qs.some(q => s === q);
                const hit = qs.some(q => s.includes(q));
                return c.op === 'notcontains' ? !hit : hit;
            }
            default: {
                if (v === null || v === undefined) return false;
                const a = +c.value, b = +c.value2;
                switch (c.op) {
                    case 'eq': return v === a;
                    case 'ne': return v !== a;
                    case 'lt': return v < a;
                    case 'le': return v <= a;
                    case 'gt': return v > a;
                    case 'ge': return v >= a;
                    case 'between': return v >= Math.min(a, b) && v <= Math.max(a, b);
                }
                return false;
            }
        }
    }
    const groupMatch = (conds, d, fields = FIELDS) => conds && conds.length > 0 && conds.every(c => testCond(c, d, fields));

    // One page's rules. "Always show" rules win over Hide rules and still apply when the page's
    // rules are switched off; Hide and Highlight rules only apply when they're on.
    function evaluateRules(cfg, d, fields) {
        const fires = r => r.on && groupMatch(r.conds, d, fields) && !(r.exceptions || []).some(ex => groupMatch(ex.conds, d, fields));
        const pin = cfg.rules.find(r => r.action === 'always' && fires(r));
        if (pin) return { always: true, style: pin.style || 'none', hide: false, hl: false };
        let hide = false, hl = false;
        if (cfg.enabled) {
            for (const r of cfg.rules) {
                if (r.action === 'always' || !fires(r)) continue;
                if (r.action === 'hide') hide = true; else hl = true;
            }
        }
        return { always: false, hide, hl };
    }

    function evaluate(d) { return evaluateRules(settings, d, FIELDS); }

    // ─── Applying to the page ──────────────────────────────────────────────
    let lastCount = { shown: 0, total: 0, hidden: 0, hl: 0 };
    let nextIdx = 0;

    function setBadges(li, d, res) {
        // Badges sit on the right of the header row's Start Time / Class cell, where there is spare room.
        const host = li.querySelector('.event-header li.car') || li.querySelector('.event-header') || li;
        host.classList.add('rr-host');
        let box = host.querySelector(':scope > .rr-badges');
        // Line 1 (next to "Start Time"): marker + drivers. Line 2 (next to the class): start time in TCT.
        const top = [], bottom = [];
        if (res.always) top.push('<span class="rr-b rr-b-always" aria-label="Always shown by a rule">📌</span>');
        else if (res.hl) top.push('<span class="rr-b rr-b-hl" aria-label="Highlighted by a rule">★</span>');
        if (settings.badges.drivers && d.joined !== null) {
            const cls = d.full ? 'rr-b-full' : (d.joined / d.maxDrivers >= 0.75 ? 'rr-b-near' : '');
            top.push(`<span class="rr-b ${cls}" aria-label="Drivers joined / max">${d.joined}/${d.maxDrivers}</span>`);
        }
        if (settings.badges.tct && d.startsIn !== null) {
            const t = new Date(Date.now() + d.startsIn * 60000);
            const local = hub.settings().timeFormat === 'local';
            const hh = String(local ? t.getHours() : t.getUTCHours()).padStart(2, '0');
            const mm = String(local ? t.getMinutes() : t.getUTCMinutes()).padStart(2, '0');
            bottom.push(`<span class="rr-b rr-b-tct" aria-label="Approximate start time">${hh}:${mm}${local ? '' : ' TCT'}</span>`);
        }
        const html = (top.length ? `<span class="rr-line">${top.join('')}</span>` : '')
            + (bottom.length ? `<span class="rr-line">${bottom.join('')}</span>` : '');
        if (!html) { if (box) box.remove(); return; }
        if (!box) {
            box = document.createElement('span');
            box.className = 'rr-ui rr-badges';
            host.appendChild(box);
        }
        if (box.innerHTML !== html) box.innerHTML = html;
    }

    function sortKey(row) {
        const d = row.d;
        const start = d.waiting ? (settings.waiting === 'top' ? -1 : Number.MAX_SAFE_INTEGER)
            : (d.startsIn === null ? Number.MAX_SAFE_INTEGER - 1 : d.startsIn);
        // "# joined": most drivers first; races with the same number keep start-time order.
        if (settings.sort === 'joined') return [-(d.joined || 0), start, row.idx];
        return [start, -(d.joined || 0), row.idx];
    }

    function applySort(ul, rows) {
        let ordered;
        if (settings.sort === 'start' || settings.sort === 'joined') {
            ordered = rows.slice().sort((a, b) => {
                const ka = sortKey(a), kb = sortKey(b);
                for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i];
                return 0;
            });
        } else {
            ordered = rows.slice().sort((a, b) => a.idx - b.idx);
        }
        const same = ordered.every((r, i) => r.li === rows[i].li);
        if (same) return;
        const tail = ul.querySelector(':scope > li.clear');
        ordered.forEach(r => ul.insertBefore(r.li, tail));
        // Torn's list is a jQuery UI accordion that remembers rows by position. Tell it the new order
        // so opening a race only affects that race. (Local only — no request is made.)
        try {
            const $ = W.jQuery;
            if ($ && $.fn && $.fn.accordion && ul.classList.contains('ui-accordion')) $(ul).accordion('refresh');
        } catch (e) { console.warn('[Fat Frog Filters] accordion refresh', e); }
    }

    function applyAll() {
        const lis = Array.from(document.querySelectorAll(ROW_SEL));
        const ul = lis[0] && lis[0].parentElement;
        const rows = [];
        let hidden = 0, hl = 0;
        for (const li of lis) {
            if (li.dataset.rrIdx === undefined) li.dataset.rrIdx = String(nextIdx++);
            let d;
            try { d = parseRow(li); } catch (e) { console.warn('[Fat Frog Filters] parse', e); continue; }
            let res;
            try { res = evaluate(d); } catch (e) { console.warn('[Fat Frog Filters] rules', e); res = { always: false, hide: false, hl: false }; }
            li.classList.toggle('rr-always', res.always);
            li.classList.toggle('rr-green', res.always && res.style === 'green');
            li.classList.toggle('rr-hl', res.hl);
            const isHidden = res.hide && settings.mode === 'hide';
            li.classList.toggle('rr-hidden', isHidden);
            li.classList.toggle('rr-dim', res.hide && settings.mode === 'dim');
            if (res.hide) hidden++;
            if (res.hl || res.always) hl++;
            try { setBadges(li, d, res); } catch (e) { console.warn('[Fat Frog Filters] badges', e); }
            rows.push({ li, d, idx: +li.dataset.rrIdx });
            try { rememberRace(li, d); } catch (e) { console.warn('[Fat Frog Filters] remember race', e); }
        }
        if (ul) applySort(ul, rows);
        try { saveRaceTracks(); } catch (e) { console.warn('[Fat Frog Filters] save races', e); }
        lastCount = { total: rows.length, hidden, shown: rows.length - hidden, hl };
        updateCount();
    }

    // ─── Small DOM helpers ─────────────────────────────────────────────────
    function h(tag, attrs, ...kids) {
        const el = document.createElement(tag);
        for (const [k, v] of Object.entries(attrs || {})) {
            if (v === undefined || v === null || v === false) continue;
            if (k === 'class') el.className = v;
            else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
            else if (k === 'checked' || k === 'value' || k === 'selected') el[k] = v;
            // No title attributes: on mobile they become tooltips that don't go away. Keep the text for screen readers.
            else if (k === 'title') el.setAttribute('aria-label', v);
            else el.setAttribute(k, v === true ? '' : v);
        }
        for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) el.append(k.nodeType ? k : String(k));
        return el;
    }
    function select(options, value, onchange, cls) {
        return h('select', { class: 'rr-sel ' + (cls || ''), onchange: e => onchange(e.target.value) },
            options.map(([v, l]) => h('option', { value: v, selected: v === value }, l)));
    }
    function modal(title, body, buttons) {
        const ov = h('div', { class: 'rr-ui rr-ov', onclick: e => { if (e.target === ov) close(); } });
        const close = () => ov.remove();
        const box = h('div', { class: 'rr-modal' },
            h('div', { class: 'rr-modal-hd' }, h('span', {}, title), h('button', { class: 'rr-x', onclick: close, title: 'Close' }, '×')),
            h('div', { class: 'rr-modal-bd' }, body),
            buttons && buttons.length ? h('div', { class: 'rr-modal-ft' }, buttons.map(b => h('button', {
                class: 'rr-btn ' + (b.cls || ''), onclick: () => { if (b.fn() !== false) close(); },
            }, b.label))) : null);
        ov.append(box);
        document.body.append(ov);
        return { close, ov };
    }

    // ─── Condition editor ──────────────────────────────────────────────────
    function defaultCond(field, fields = FIELDS) {
        const t = fields[field].type;
        if (t === 'enum') return { field, op: 'is', value: [] };
        if (t === 'text') return { field, op: 'contains', value: '' };
        if (t === 'bool') return { field, op: 'is', value: true };
        return { field, op: 'le', value: t === 'time' ? 60 : 0 };
    }

    function editCond(existing, onSave, onDelete, fields = FIELDS) {
        let c = existing ? clone(existing) : defaultCond(Object.keys(fields)[0], fields);
        const body = h('div', { class: 'rr-ed' });
        let err;
        function render() {
            body.innerHTML = '';
            const f = fields[c.field];
            body.append(h('label', { class: 'rr-row' }, h('span', {}, 'Field'),
                select(Object.entries(fields).map(([k, v]) => [k, v.label]), c.field, v => { c = defaultCond(v, fields); render(); })));
            if (f.type !== 'bool') {
                body.append(h('label', { class: 'rr-row' }, h('span', {}, 'Is'),
                    select(OPS[f.type], c.op, v => { c.op = v; render(); })));
            }
            if (f.type === 'bool') {
                body.append(h('label', { class: 'rr-row' }, h('span', {}, 'Is'),
                    select([['yes', 'yes'], ['no', 'no']], c.value ? 'yes' : 'no', v => { c.value = v === 'yes'; })));
            } else if (f.type === 'enum') {
                const grid = h('div', { class: 'rr-ticks' });
                f.options.forEach(o => {
                    grid.append(h('label', {}, h('input', {
                        type: 'checkbox', checked: (c.value || []).includes(o),
                        onchange: e => {
                            const set = new Set(c.value || []);
                            if (e.target.checked) set.add(o); else set.delete(o);
                            c.value = f.options.filter(x => set.has(x));
                        },
                    }), ' ', o));
                });
                body.append(grid);
            } else if (f.type === 'text') {
                body.append(h('input', { class: 'rr-in', type: 'text', value: c.value || '', placeholder: 'e.g. Enfield, ArmaLite', oninput: e => { c.value = e.target.value; } }),
                    h('div', { class: 'rr-hint' }, 'Separate words with commas to match any of them (OR). To need two things at once (AND), add another condition to the same rule.'));
            } else {
                const ph = f.type === 'money' ? 'e.g. 500k, 1.5m' : f.type === 'time' ? 'e.g. 2h, 45m, 1h30m' : 'number';
                const mk = (key) => h('input', {
                    class: 'rr-in', type: 'text', placeholder: ph,
                    value: c[key] !== undefined && c[key] !== null && !Number.isNaN(c[key]) ? fmtVal(f.type, c[key]).replace(/^\$/, '') : '',
                    oninput: e => { c[key] = parseVal(f.type, e.target.value); },
                });
                body.append(mk('value'));
                if (c.op === 'between') body.append(h('div', { class: 'rr-and' }, 'and'), mk('value2'));
                if (f.type === 'time') body.append(h('div', { class: 'rr-hint' }, fields === FIELDS
                    ? 'A plain number means hours. Waiting races never match "Starts in" — use the Waiting field for those.'
                    : 'A plain number means hours.'));
            }
            err = h('div', { class: 'rr-err' });
            body.append(err);
        }
        render();
        const buttons = [{ label: 'Save', cls: 'rr-btn-primary', fn: () => {
            const f = fields[c.field];
            if (['num', 'time', 'money'].includes(f.type)) {
                if (Number.isNaN(+c.value) || c.value === '' || c.value === undefined || (c.op === 'between' && Number.isNaN(+c.value2))) {
                    err.textContent = 'Enter a valid value.'; return false;
                }
            }
            if (f.type === 'enum' && !(c.value || []).length) { err.textContent = 'Tick at least one.'; return false; }
            onSave(c);
        } }];
        if (onDelete) buttons.push({ label: 'Delete', cls: 'rr-btn-danger', fn: () => { onDelete(); } });
        buttons.push({ label: 'Cancel', fn: () => {} });
        modal(existing ? 'Edit condition' : 'Add condition', body, buttons);
    }

    function chipRow(conds, rerender, fields = FIELDS) {
        const out = [];
        conds.forEach((c, i) => {
            out.push(h('span', { class: 'rr-chip' },
                h('span', { class: 'rr-chip-t', onclick: () => editCond(c, nc => { conds[i] = nc; save(); rerender(); }, () => { conds.splice(i, 1); save(); rerender(); }, fields) }, condLabel(c, fields)),
                h('span', { class: 'rr-chip-x', title: 'Remove', onclick: () => { conds.splice(i, 1); save(); rerender(); } }, '×')));
            if (i < conds.length - 1) out.push(h('span', { class: 'rr-and-s' }, 'and'));
        });
        out.push(h('button', { class: 'rr-add', onclick: () => editCond(null, nc => { conds.push(nc); save(); rerender(); }, null, fields) }, '+ condition'));
        return out;
    }

    // ─── Hospital list ─────────────────────────────────────────────────────
    const HOSP_ROW_SEL = '.users-list > li';

    function parseHospRow(li) {
        const d = {};
        const nameEl = li.querySelector('.user.name');
        let name = txt(nameEl);
        if (!name && nameEl) {
            // Honor-bar names are an image; the name is in its title/alt, e.g. "pawl [1821105]".
            const img = nameEl.querySelector('img[title], img[alt]');
            name = ((img && (img.getAttribute('title') || img.getAttribute('alt'))) || nameEl.getAttribute('title') || '').replace(/\s*\[\d+\]\s*$/, '').trim();
        }
        d.name = name;
        const lvl = txt(li.querySelector('.info-wrap .level') || li.querySelector('.level')).match(/\d+/);
        d.level = lvl ? +lvl[0] : null;
        // Time left, e.g. "2h 15m 03s" (the last text in the .time cell).
        const timeEl = li.querySelector('.info-wrap .time') || li.querySelector('.time');
        const tt = timeEl ? ((timeEl.lastChild && timeEl.lastChild.textContent) || timeEl.textContent || '').toLowerCase() : '';
        const th = tt.match(/(\d+)\s*h/), tm = tt.match(/(\d+)\s*m/), td = tt.match(/(\d+)\s*d/);
        d.timeLeft = (th || tm || td) ? (td ? +td[1] * 1440 : 0) + (th ? +th[1] * 60 : 0) + (tm ? +tm[1] : 0) : null;
        // Activity: newer icon (alt / aria-label) or the older icon tray title.
        let act = '';
        const icon = li.querySelector("[class*='userOnlineStatusIcon___']");
        if (icon) {
            const lab = (icon.getAttribute('alt') || (icon.closest('[aria-label]') || { getAttribute: () => '' }).getAttribute('aria-label') || '').match(/\b(online|idle|offline)\b/i);
            if (lab) act = lab[1];
        }
        if (!act) {
            const tray = li.querySelector('#iconTray li');
            const m = tray && (tray.getAttribute('title') || '').match(/Online|Idle|Offline/i);
            if (m) act = m[0];
        }
        d.activity = act ? act[0].toUpperCase() + act.slice(1).toLowerCase() : '';
        // Faction: a link with an image (tag in its title) or text.
        const fac = li.querySelector('.user.faction');
        d.inFaction = !!(fac && fac.getAttribute('href'));
        const facImg = fac && fac.querySelector('img');
        d.faction = d.inFaction ? ((facImg && (facImg.getAttribute('title') || '').trim()) || txt(fac)) : '';
        const rev = li.querySelector('.revive');
        d.revivable = !!rev && !rev.classList.contains('reviveNotAvailable');
        return d;
    }

    // ─── Bounties ──────────────────────────────────────────────────────────
    const BOUNTY_ROW_SEL = '.bounties-list > li[data-id]';

    function parseBountyRow(li) {
        const d = {};
        const nameEl = li.querySelector('.target a[href*="profiles.php"]') || li.querySelector('a[href*="profiles.php"]');
        d.name = txt(nameEl) || ((nameEl && (nameEl.querySelector('img[title]') || {}).getAttribute) ? nameEl.querySelector('img[title]').getAttribute('title').replace(/\s*\[\d+\]\s*$/, '') : '');
        const lvlEl = li.querySelector('.level');
        const lvl = lvlEl && ((lvlEl.lastChild && lvlEl.lastChild.textContent) || lvlEl.textContent).match(/\d+/);
        d.level = lvl ? +lvl[0] : null;
        const rw = txt(li.querySelector('.reward')).match(/\$?\s*([\d,.]+\s*[kmb]?)/i);
        const reward = rw ? parseMoney(rw[1]) : NaN;
        d.reward = Number.isNaN(reward) ? null : reward;
        const q = txt(li.querySelector('.quantity')).match(/\d+/);
        d.quantity = q ? +q[0] : 1;
        // Torn colours the status red (hospital or jail) or blue (travelling).
        d.status = li.querySelector('.user-red-status') ? 'Hospital / jail' : li.querySelector('.user-blue-status') ? 'Travelling' : 'Okay';
        d.available = d.status === 'Okay';
        return d;
    }

    // ─── Auction House ─────────────────────────────────────────────────────
    const AUCTION_ROW_SEL = 'ul.items-list > li:not(.last):not(.clear)';

    // Text of a row without anything added by this or other scripts (their elements carry data-rwp /
    // data-cx-owned), so a bid figure another script shows can't be mistaken for Torn's.
    function rowText(el) {
        const c = el.cloneNode(true);
        c.querySelectorAll('.rr-ui, [data-rwp], [data-cx-owned]').forEach(n => n.remove());
        return c.textContent.replace(/\s+/g, ' ').trim();
    }
    const labelNum = (li, icon) => {
        const n = li.querySelector('.' + icon + ' + .label-value');
        const v = n ? parseFloat(n.textContent) : NaN;
        return Number.isFinite(v) ? v : null;
    };
    // A bonus icon's tooltip, e.g. "<b>Execute</b><br/>Instantly kills target when below 19% life".
    // Torn's tooltip code can move the title after a hover, so the first reading of each icon is kept.
    const bonusSeen = new WeakMap();
    function readBonus(icon) {
        if (bonusSeen.has(icon)) return bonusSeen.get(icon);
        const t = icon.getAttribute('title') || icon.getAttribute('data-title') || '';
        const m = t.match(/<b>\s*([^<]+?)\s*<\/b>(.*)$/i);
        if (!m) return null;
        const v = m[2].replace(/<[^>]*>/g, ' ').match(/(\d+(?:\.\d+)?)/);
        const b = { name: m[1], value: v ? +v[1] : null };
        bonusSeen.set(icon, b);
        return b;
    }

    function parseAuctionRow(li) {
        if (!li.querySelector('.item-cont-wrap')) return null;
        const d = {};
        d.name = txt(li.querySelector('.item-name') || li.querySelector('span.title'));
        const tab = (li.closest('[data-itemtype]') || { dataset: {} }).dataset.itemtype || '';
        d.damage = labelNum(li, 'bonus-attachment-item-damage-bonus');
        d.accuracy = labelNum(li, 'bonus-attachment-item-accuracy-bonus');
        d.armour = labelNum(li, 'bonus-attachment-item-defence-bonus');
        d.type = /armo/i.test(tab) || d.armour !== null ? 'Armour' : /weapon/i.test(tab) || d.damage !== null ? 'Weapon' : 'Item';
        const plate = li.querySelector('.item-plate[class*="glow-"]') || li.querySelector('[class*="glow-"]');
        const glow = plate && (String(plate.className).match(/glow-(yellow|orange|red)\b/i) || [])[1];
        d.rarity = glow ? glow[0].toUpperCase() + glow.slice(1).toLowerCase() : 'None';
        const bonuses = [];
        li.querySelectorAll('span.bonus-attachment-icons').forEach(i => {
            const b = readBonus(i);
            if (b && !bonuses.some(x => x.name === b.name)) bonuses.push(b);
        });
        d.bonus = bonuses.map(b => b.name).join(', ');
        d.bonusCount = bonuses.length;
        const vals = bonuses.map(b => b.value).filter(v => v !== null);
        d.bonusPct = vals.length ? Math.max(...vals) : null;
        // Current bid: the "Bid: $85,000,000" text (phone layout), else Torn's bid cell.
        const bm = rowText(li).match(/\bbid:\s*\$\s*([\d,]+)/i)
            || rowText(li.querySelector('.c-bid-wrap') || document.createElement('i')).match(/\$\s*([\d,]+)/);
        d.bid = bm ? +bm[1].replace(/,/g, '') : null;
        const who = (a) => a ? txt(a) || ((a.querySelector('img[title]') || { getAttribute: () => '' }).getAttribute('title') || '').replace(/\s*\[\d+\]\s*$/, '') : '';
        // "High bidder: <a>name</a>" and "Item seller: <a>name</a>" (desktop), "Top bidder:" / "Seller:" (phone layout).
        d.topBidder = who(li.querySelector('.namehight a[href*="XID="], .top-seller-mob-wrap a[href*="XID="]'));
        d.seller = who(li.querySelector('.seller-wrap .name a[href*="XID="], .seller-mob-wrap a[href*="XID="]'));
        // "7 bids" (other scripts' badges in the same cell are ignored).
        const bc = rowText(li.querySelector('.bids-wrap') || document.createElement('i')).match(/(\d+)\s*bids?/i);
        d.bids = bc ? +bc[1] : null;
        return d;
    }

    // Shared by the hospital and bounty pages: parse each row, apply that page's rules.
    function applyList(pg) {
        const cfg = pg.cfg();
        const lis = Array.from(document.querySelectorAll(pg.rowSel));
        let hidden = 0, hl = 0, total = 0;
        for (const li of lis) {
            let d, res;
            try { d = pg.parse(li); } catch (e) { console.warn('[Fat Frog Filters] ' + pg.key + ' parse', e); continue; }
            if (!d) continue;
            try { res = evaluateRules(cfg, d, pg.fields); } catch (e) { console.warn('[Fat Frog Filters] ' + pg.key + ' rules', e); res = { always: false, hide: false, hl: false }; }
            // Rows you mustn't lose sight of (e.g. auctions you've bid on) are never hidden or dimmed.
            if (res.hide && pg.keep && pg.keep(li)) res = { ...res, hide: false };
            li.classList.toggle('rr-always', res.always);
            li.classList.toggle('rr-green', res.always && res.style === 'green');
            li.classList.toggle('rr-hl', res.hl);
            li.classList.toggle('rr-hidden', res.hide && cfg.mode === 'hide');
            li.classList.toggle('rr-dim', res.hide && cfg.mode === 'dim');
            // Count only rows you can see (the Auction House keeps its other tabs on the page, hidden).
            if (li.closest('[aria-hidden="true"]')) continue;
            total++;
            if (res.hide) hidden++;
            else if (res.hl || res.always) hl++;    // a hidden row isn't counted as highlighted
        }
        lastCount = { total, hidden, shown: total - hidden, hl };
        updateCount();
    }

    // ─── Pages ─────────────────────────────────────────────────────────────
    // Each page has its own fields, rows and settings; the rules engine, panel and editor are shared.
    const PAGES = {
        racing: {
            key: 'racing', title: 'Racing filters', noun: 'races', fields: FIELDS, sort: true,
            cfg: () => settings,
            present: () => !!document.querySelector('.events-list'),
            anchor: () => document.querySelector('.custom-events-wrap') || (document.querySelector('.events-list') || {}).parentElement,
            empty: 'No rules yet. Rules can hide, highlight or always show races; exceptions stop a rule applying. Always show rules win over Hide rules.',
        },
        hospital: {
            key: 'hospital', title: 'Hospital filters', noun: 'players', fields: HOSP_FIELDS, sort: false,
            rowSel: HOSP_ROW_SEL, parse: (li) => parseHospRow(li),
            cfg: () => settings.hospital,
            present: () => /hospitalview\.php/.test(location.pathname) && !!document.querySelector(HOSP_ROW_SEL),
            anchor: () => document.querySelector('.users-list-title') || (document.querySelector('.users-list') || {}),
            empty: 'No rules yet. Rules can hide, highlight or always show players, e.g. Hide if Revives on is no, or Always show if Faction contains "39th".',
        },
        bounties: {
            key: 'bounties', title: 'Bounty filters', noun: 'bounties', fields: BOUNTY_FIELDS, sort: false, after: true,
            rowSel: BOUNTY_ROW_SEL, parse: (li) => parseBountyRow(li),
            cfg: () => settings.bounties,
            present: () => /bounties\.php/.test(location.pathname) && !!document.querySelector(BOUNTY_ROW_SEL),
            anchor: () => document.querySelector('.bounties-wrap .bounties-total') || document.querySelector('.bounties-total')
                || (document.querySelector('.bounties-list') || {}).previousElementSibling,
            empty: 'No rules yet. Rules can hide, highlight or always show bounties, e.g. Hide if Available is no, or Highlight if Reward ≥ 1m.',
        },
        auctions: {
            key: 'auctions', title: 'Auction filters', noun: 'auctions', fields: AUCTION_FIELDS, sort: false,
            rowSel: AUCTION_ROW_SEL, parse: (li) => parseAuctionRow(li),
            // Torn colours auctions you've bid on: bg-green = you're the top bidder, bg-red = you've been outbid.
            keep: (li) => settings.auctions.keepMine !== false && (li.classList.contains('bg-green') || li.classList.contains('bg-red')),
            cfg: () => settings.auctions,
            present: () => /amarket\.php/.test(location.pathname) && !!document.querySelector(AUCTION_ROW_SEL),
            anchor: () => document.getElementById('auction-house-tabs') || document.querySelector('ul.items-list'),
            empty: 'No rules yet. Rules can hide, highlight or always show auctions, e.g. Hide if Rarity is None, Highlight if Bonus contains "Execute" and Bonus % ≥ 20, or Hide if Current top bidder is exactly "pawl".',
        },
    };
    let PG = PAGES.racing;      // the page the panel is showing

    // ─── Rules panel ───────────────────────────────────────────────────────
    let panel = null;

    // Just "Showing x of y": the rest is implied (the difference is hidden).
    function updateCount() {
        if (!panel) return;
        const el = panel.querySelector('.rr-count');
        const c = lastCount;
        const t = `Showing ${c.shown} of ${c.total}`;
        if (el.textContent !== t) el.textContent = t;
    }

    function renderRules() {
        const body = panel.querySelector('.rr-body');
        const cfg = PG.cfg(), fields = PG.fields, rules = cfg.rules;
        body.innerHTML = '';
        if (!rules.length) body.append(h('div', { class: 'rr-empty' }, PG.empty));
        rules.forEach((r, i) => {
            r.exceptions = r.exceptions || [];
            const card = h('div', { class: 'rr-rule' + (r.on ? '' : ' rr-off') });
            card.append(h('div', { class: 'rr-rule-hd' },
                h('input', { type: 'checkbox', checked: r.on, title: 'Rule on/off', onchange: e => { r.on = e.target.checked; save(); renderRules(); } }),
                select([['hide', 'Hide'], ['highlight', 'Highlight'], ['always', 'Always show']], r.action, v => { r.action = v; if (v === 'always' && !r.style) r.style = 'none'; save(); renderRules(); }, 'rr-act-' + r.action),
                r.action === 'always' ? select([['none', 'No colour'], ['green', 'Green']], r.style || 'none', v => { r.style = v; save(); }, 'rr-style') : null,
                h('span', { class: 'rr-if' }, 'if'),
                chipRow(r.conds, renderRules, fields),
                h('span', { class: 'rr-spacer' }),
                i > 0 ? h('button', { class: 'rr-ib', title: 'Move up', onclick: () => { rules.splice(i - 1, 0, rules.splice(i, 1)[0]); save(); renderRules(); } }, '↑') : null,
                h('button', { class: 'rr-ib', title: 'Delete rule', onclick: () => { rules.splice(i, 1); save(); renderRules(); } }, '×')));
            r.exceptions.forEach((ex, j) => {
                card.append(h('div', { class: 'rr-rule-ex' },
                    h('span', { class: 'rr-except' }, 'except'),
                    chipRow(ex.conds, renderRules, fields),
                    h('span', { class: 'rr-spacer' }),
                    h('button', { class: 'rr-ib', title: 'Delete exception', onclick: () => { r.exceptions.splice(j, 1); save(); renderRules(); } }, '×')));
            });
            card.append(h('div', { class: 'rr-rule-ft' },
                h('button', { class: 'rr-add', onclick: () => editCond(null, nc => { r.exceptions.push({ conds: [nc] }); save(); renderRules(); }, null, fields) }, '+ exception')));
            body.append(card);
        });
        body.append(h('button', { class: 'rr-btn', onclick: () => editCond(null, nc => {
            rules.push({ id: uid(), on: true, action: 'hide', conds: [nc], exceptions: [] });
            save(); renderRules();
        }, null, fields) }, '+ Add rule'));
    }

    function buildPanel(anchor) {
        const cfg = PG.cfg();
        const label = () => (cfg.collapsed ? '▸ ' : '▾ ') + PG.title;
        panel = h('div', { class: 'rr-ui rr-panel' + (cfg.collapsed ? ' rr-collapsed' : '') });
        panel.dataset.page = PG.key;
        const toggle = () => { cfg.collapsed = !cfg.collapsed; panel.classList.toggle('rr-collapsed', cfg.collapsed); panel.querySelector('.rr-title').textContent = label(); save(); };
        panel.append(
            h('div', { class: 'rr-hd' },
                h('span', { class: 'rr-title', onclick: toggle }, label()),
                h('span', { class: 'rr-count' }),
                h('span', { class: 'rr-ctl' },
                    PG === PAGES.racing ? h('span', { class: 'rr-sets', role: 'group', 'aria-label': 'Filter set' }) : null,
                    PG.sort ? select([['start', 'Sort: start time'], ['joined', 'Sort: # joined'], ['off', 'Sort: Torn order']], settings.sort, v => { settings.sort = v; save(); }, 'rr-sort') : null,
                    select([['hide', 'Hide'], ['dim', 'Dim']], cfg.mode, v => { cfg.mode = v; save(); }, 'rr-mode'),
                    h('label', { title: 'All rules on/off' },
                        h('input', { type: 'checkbox', class: 'rr-on', checked: cfg.enabled, onchange: e => { cfg.enabled = e.target.checked; save(); } }), ' On'),
                    h('span', { class: 'rr-cog', title: 'Fat Frog Filters settings', onclick: openSettings }, '⚙️'))),
            h('div', { class: 'rr-body' }));
        if (PG.after) anchor.after(panel); else anchor.parentElement.insertBefore(panel, anchor);
        renderRules();
        renderSetButtons();
    }

    // The two filter-set buttons on the racing filter bar: the active one is lit; tapping the other switches
    // to it. Only changes which rules apply on this page (no request). Phones show the short name.
    function renderSetButtons() {
        const box = panel && panel.querySelector('.rr-sets');
        if (!box) return;
        box.innerHTML = '';
        settings.racingSets.forEach((st, i) => box.append(h('button', {
            type: 'button', class: 'rr-set' + (i === settings.racingSet ? ' rr-set-on' : ''),
            'aria-pressed': String(i === settings.racingSet), 'aria-label': 'Use the ' + st.name + ' filter set',
            onclick: () => useSet(i),
        }, h('span', { class: 'rr-set-long' }, st.name), h('span', { class: 'rr-set-short' }, st.short))));
    }

    function ensurePanel() {
        const anchor = PG.anchor();
        if (!anchor || !anchor.parentElement) return;
        const placed = PG.after ? panel && panel.previousElementSibling === anchor : panel && panel.nextElementSibling === anchor;
        if (panel && panel.isConnected && placed && panel.dataset.page === PG.key) return;
        if (panel) panel.remove();
        buildPanel(anchor);
    }

    // ─── Fat Frog Hub ──────────────────────────────────────────────────────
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

    // Settings are drawn once and shown either inside Lily Pad or in this script's own pop-up.
    const hub = FatFrogHubClient({
        id: 'fat-frog-filters',
        name: 'Fat Frog Filters',
        version: '0.12.7',
        access: '',                     // no API key needed (Lily Pad shows its own "No key needed" tag)
        iconPath: 'M28 58H92L68 81V98L52 90V81Z',   // funnel (our own drawing; not in FROG_SYMBOLS)
        visibility: 'public',
        // Saved settings Lily Pad can back up and restore (no keys or caches).
        storage: ['fatfrog:filters:v1'],
        pageUrl: 'https://www.torn.com/page.php?sid=racing',   // Lily Pad's "Go to" button when settings are opened elsewhere
        pageName: 'Raceway',
        // Word for word the @fatfrog-page / @fatfrog-key / @fatfrog-tos- header lines. Shown on the Areas tab
        // only without Lily Pad (Lily Pad has its own Details tab, built from the header).
        details: {
            pages: [
                { name: 'Raceway', url: 'https://www.torn.com/page.php?sid=racing' },
                { name: 'Hospital', url: 'https://www.torn.com/hospitalview.php' },
                { name: 'Bounties', url: 'https://www.torn.com/bounties.php' },
                { name: 'Auction House', url: 'https://www.torn.com/amarket.php' },
            ],
            key: { level: 'none', optional: false },
            tos: {
                storage: 'Only locally (your rules and settings, in this browser)',
                sharing: 'Nobody',
                purpose: 'Personal gain (finding races and the right car; sorting the hospital, bounty and auction lists)',
                key: 'Not stored / Not shared (no API key used)',
                level: 'None (no API key used)',
            },
        },
        settings: {
            // Areas first, then A–Z. Lily Pad adds its own Details tab after these.
            tabs: [{ id: 'areas', label: 'Areas' }, { id: 'auctions', label: 'Auctions' }, { id: 'bounties', label: 'Bounties' }, { id: 'hospital', label: 'Hospital' }, { id: 'general', label: 'Racing' }],
            render(tab, el) { renderSettingsTab(tab, el); },
        },
    });
    // The shared Fat Frog button in the page title comes from the client. The ⚙️ on the filter panel
    // opens this script's settings directly.
    function openSettings() { hub.openSettings(); }
    hub.onChange(() => schedule());     // hub's time format (TCT / local) affects the start time badge

    function renderSettingsTab(tab, el) {
        const ui = hub.ui;
        if (tab === 'areas') {
            el.append(ui.group('Areas'), ui.note('Choose where Fat Frog Filters works. Switching an area off removes its panel, badges, highlights and sorting there.'));
            AREAS.forEach(([k, label, hint]) => el.append(ui.toggle({ label, hint, value: areaOn(k), onChange: v => { settings.areas[k] = v; save(); } })));
            // Pages, key and Terms of Service: Lily Pad shows these on its own Details tab, so only draw them here
            // in this script's own pop-up (no Lily Pad).
            if (!hub.installed()) hub.renderDetails(el);
        } else if (tab === 'general') {
            el.append(
                ui.group('Rules'),
                ui.toggle({ label: 'Racing rules on', hint: 'Always show rules still apply when this is off.', value: settings.enabled, onChange: v => { settings.enabled = v; save(); } }),
                ui.choice({ label: 'Hide rules', options: [['hide', 'Hide'], ['dim', 'Dim']], value: settings.mode, onChange: v => { settings.mode = v; save(); } }),
                ui.note('Rules are edited in the Racing filters panel above the Custom Events list.'),
                ui.group('Filter sets'),
                ui.note('Two sets of racing rules, e.g. one for when you\'re online and one for going offline. Switch between them with the two buttons on the Racing filters bar. Everything else on this tab is shared.'),
                ...settings.racingSets.flatMap((st, i) => {
                    const other = settings.racingSets[1 - i];
                    const msg = ui.note('');
                    return [
                        ui.text({ label: 'Set ' + (i + 1) + ' name', hint: 'Shown on wider screens.', value: st.name, onChange: v => {
                            if (v.trim()) { st.name = v.trim().slice(0, 20); save(); if (panel) renderSetButtons(); }
                        } }),
                        ui.text({ label: 'Set ' + (i + 1) + ' short name', hint: 'Shown on phones: up to 3 letters, or an emoji.', value: st.short, onChange: v => {
                            if (shortOk(v)) { st.short = v.trim(); save(); if (panel) renderSetButtons(); msg.textContent = ''; }
                            else msg.textContent = 'Use 1 to 3 letters, or one emoji.';
                        } }),
                        ui.button({ label: 'Copy ' + st.name + '\'s rules to ' + other.name, hint: other.name + '\'s own rules are replaced.', text: 'Copy', onClick: () => {
                            if (!confirm('Replace ' + other.name + '\'s racing rules with a copy of ' + st.name + '\'s?')) return;
                            other.rules.splice(0, other.rules.length, ...clone(st.rules).map(r => ({ ...r, id: uid() })));
                            save(); if (panel && PG === PAGES.racing) renderRules();
                            msg.textContent = 'Copied to ' + other.name + '.';
                        } }),
                        msg,
                    ];
                }),
                ui.group('Sorting'),
                ui.select({ label: 'Sort races', options: [['start', 'Start time, then most joined'], ['joined', 'Most joined first, then start time'], ['off', "Torn's order"]], value: settings.sort, onChange: v => { settings.sort = v; save(); } }),
                ui.choice({ label: '"Waiting" races', hint: 'Where they go when sorting by start time, and among races with the same number joined.', options: [['top', 'Top'], ['bottom', 'Bottom']], value: settings.waiting, onChange: v => { settings.waiting = v; save(); } }),
                ui.group('Badges'),
                ui.toggle({ label: 'Drivers joined', hint: 'e.g. 83/100', value: settings.badges.drivers, onChange: v => { settings.badges.drivers = v; save(); } }),
                ui.toggle({ label: 'Start time', hint: 'Uses Lily Pad\'s time setting (TCT or local) when installed.', value: settings.badges.tct, onChange: v => { settings.badges.tct = v; save(); } }),
                ui.group('Joining'),
                ui.toggle({ label: 'One-tap join', hint: 'Tapping "Join this Race" goes straight to choosing your car, skipping Torn\'s "Are you sure?" / long-race box. Password races work as normal.', value: settings.oneTapJoin, onChange: v => { settings.oneTapJoin = v; save(); } }),
                ui.group('Cars'),
                ui.toggle({ label: 'Suggest cars', hint: 'Highlight and move up cars named for the race\'s track, e.g. "Indu, Vect, Melt".', value: settings.suggestCars, onChange: v => { settings.suggestCars = v; save(); } }));
        } else if (tab === 'hospital') {
            const hc = settings.hospital;
            el.append(
                ui.group('Hospital list'),
                ui.toggle({ label: 'Rules on', hint: 'Always show rules still apply when this is off.', value: hc.enabled, onChange: v => { hc.enabled = v; save(); } }),
                ui.choice({ label: 'Hide rules', options: [['hide', 'Hide'], ['dim', 'Dim']], value: hc.mode, onChange: v => { hc.mode = v; save(); } }),
                ui.note('Rules are edited in the Hospital filters panel above the hospital list. You can filter on name, level, time left, activity, faction and whether revives are on.'));
        } else if (tab === 'bounties') {
            const bc = settings.bounties;
            el.append(
                ui.group('Bounty list'),
                ui.toggle({ label: 'Rules on', hint: 'Always show rules still apply when this is off.', value: bc.enabled, onChange: v => { bc.enabled = v; save(); } }),
                ui.choice({ label: 'Hide rules', options: [['hide', 'Hide'], ['dim', 'Dim']], value: bc.mode, onChange: v => { bc.mode = v; save(); } }),
                ui.note('Rules are edited in the Bounty filters panel above the bounty list. You can filter on target name, level, reward, quantity and status (okay, hospital or jail, travelling).'));
        } else if (tab === 'auctions') {
            const ac = settings.auctions;
            el.append(
                ui.group('Auction House'),
                ui.toggle({ label: 'Rules on', hint: 'Always show rules still apply when this is off.', value: ac.enabled, onChange: v => { ac.enabled = v; save(); } }),
                ui.choice({ label: 'Hide rules', options: [['hide', 'Hide'], ['dim', 'Dim']], value: ac.mode, onChange: v => { ac.mode = v; save(); } }),
                ui.toggle({ label: 'Never hide auctions you\'ve bid on', hint: 'Torn\'s green (you\'re the top bidder) and red (you\'ve been outbid) auctions stay visible whatever your Hide rules say. Highlight rules still apply.', value: ac.keepMine !== false, onChange: v => { ac.keepMine = v; save(); } }),
                ui.toggle({ label: 'Page links at both ends', hint: 'Shows the page numbers above the list too. Tapping one taps Torn\'s own page number.', value: ac.pagination === true, onChange: v => { ac.pagination = v; save(); } }),
                ui.note('Rules are edited in the Auction filters panel above the Auction House tabs. You can filter on item, type, rarity, bonus and bonus %, damage, accuracy, armour, current top bidder, seller, current bid and number of bids.'));
        }
    }

    function syncPanelControls() {
        if (!panel) return;
        const cfg = PG.cfg();
        const sort = panel.querySelector('select.rr-sort'), mode = panel.querySelector('select.rr-mode'), on = panel.querySelector('input.rr-on');
        if (sort) sort.value = settings.sort;
        if (mode) mode.value = cfg.mode;
        if (on) on.checked = cfg.enabled;
    }

    // ─── Styles ────────────────────────────────────────────────────────────
    const css = `
    .events-list > li.rr-hidden, .users-list > li.rr-hidden, .bounties-list > li.rr-hidden, ul.items-list > li.rr-hidden { display: none !important; }
    .users-list > li.rr-dim, .bounties-list > li.rr-dim, ul.items-list > li.rr-dim { opacity: .3; }
    .users-list > li.rr-dim:hover, .bounties-list > li.rr-dim:hover, ul.items-list > li.rr-dim:hover { opacity: .85; }
    ul.items-list > li.rr-hl { outline: 3px solid #f5c518 !important; outline-offset: -3px; }
    ul.items-list > li.rr-green { outline: 3px solid #3fbf6a !important; outline-offset: -3px; }
    .users-list > li.rr-green, .bounties-list > li.rr-green { box-shadow: inset 5px 0 0 #3fbf6a; background-image: linear-gradient(rgba(46, 170, 80, .14), rgba(46, 170, 80, .14)) !important; }
    .users-list > li.rr-hl, .bounties-list > li.rr-hl { box-shadow: inset 5px 0 0 #f5c518; background-image: linear-gradient(rgba(245, 197, 24, .12), rgba(245, 197, 24, .12)) !important; }
    .events-list > li.rr-dim { opacity: .3; }
    .events-list > li.rr-dim:hover { opacity: .85; }
    .events-list > li.rr-hl > .event-header, .events-list > li.rr-green > .event-header { position: relative; }
    .events-list > li.rr-hl > .event-header::after {
        content: ''; position: absolute; inset: 0; border: 2px solid #f5c518; pointer-events: none; z-index: 3; }
    /* Green version of Torn's own competition (gold) highlight. */
    .events-list > li.rr-green > .event-header::before {
        content: ''; position: absolute; inset: 0; background: rgba(46, 170, 80, .16);
        border-left: 7px solid #3fbf6a; pointer-events: none; z-index: 1; }
    .events-list > li.rr-green > .event-header li.track, .events-list > li.rr-green > .event-header li.car,
    .events-list > li.rr-green > .event-header .laps, .events-list > li.rr-green > .event-header .hf-race-name,
    .events-list > li.rr-green > .event-header .hf-start-time, .events-list > li.rr-green > .event-header li.car span { color: #7be08f !important; }
    .events-list .event-header li.rr-host { position: relative; }
    .enlist-list > li.rr-car-match { position: relative; }
    .enlist-list > li.rr-car-match::before { content: ''; position: absolute; top: 0; left: 0; right: 0; bottom: var(--rr-sep, 0); background: rgba(46, 170, 80, .16);
        border-left: 7px solid #3fbf6a; pointer-events: none; z-index: 1; }
    .enlist-list > li.rr-car-match [class^="model-car-name-"], .enlist-list > li.rr-car-match .model .bold { color: #7be08f !important; }
    .rr-badges { position: absolute; right: 6px; top: 50%; transform: translateY(-50%); z-index: 2;
        display: flex; flex-direction: column; align-items: flex-end; gap: 2px; }
    .rr-line { display: flex; gap: 3px; }
    .rr-b { display: inline-block; padding: 0 5px; border-radius: 8px; font: 700 10px/14px Arial, sans-serif; background: #4a4a4a; color: #fff; white-space: nowrap; }
    .rr-b-near { background: #b9770e; } .rr-b-full { background: #a33; }
    .rr-b-tct { background: #34495e; font-weight: 400; } .rr-b-hl { background: #f5c518; color: #222; } .rr-b-always { background: #2e7d4a; }
    .rr-cog { cursor: pointer; font-size: 14px; }
    .rr-panel { margin: 8px 0; border: 1px solid #555; border-radius: 6px; background: #262626; color: #ececec; font: 12px/1.35 Arial, sans-serif; }
    .rr-hd { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; padding: 7px 9px; background: #2f2f2f; border-radius: 6px; }
    .rr-title { font-weight: 700; color: #fff; cursor: pointer; user-select: none; }
    .rr-count { flex: 1; color: #c9c9c9; min-width: 120px; }
    .rr-ctl { display: inline-flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .rr-ctl label { display: inline-flex; align-items: center; gap: 3px; cursor: pointer; }
    .rr-collapsed .rr-body { display: none; }
    .rr-body { padding: 6px 8px 8px; }
    .rr-empty { color: #aaa; padding: 4px 2px 8px; }
    .rr-sel { background: #1d1d1d; color: #eee; border: 1px solid #555; border-radius: 4px; padding: 2px 4px; font-size: 12px; max-width: 100%; }
    .rr-act-hide { color: #ff8a8d; } .rr-act-highlight { color: #f5c518; } .rr-act-always { color: #6fdc8c; }
    .rr-rule { border: 1px solid #4a4a4a; border-radius: 6px; margin: 6px 0; background: #222; }
    .rr-off { opacity: .5; }
    .rr-rule-hd, .rr-rule-ex, .rr-rule-ft { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; padding: 5px 8px; }
    .rr-rule-ex { padding-left: 18px; border-top: 1px solid #333; }
    .rr-rule-ft { padding-top: 0; padding-left: 18px; }
    .rr-if { color: #aaa; } .rr-except { color: #4fd477; font-weight: 700; } .rr-and-s { color: #888; font-size: 11px; }
    .rr-spacer { flex: 1; }
    .rr-chip { display: inline-flex; align-items: center; background: #34495e; border-radius: 10px; overflow: hidden; }
    .rr-chip-t { padding: 2px 7px; cursor: pointer; }
    .rr-chip-x { padding: 2px 6px; cursor: pointer; background: #2a3a4a; }
    .rr-chip-x:hover { background: #a33; }
    .rr-add { background: none; border: 1px dashed #666; color: #bbb; border-radius: 10px; padding: 1px 8px; cursor: pointer; font-size: 11px; }
    .rr-ib { background: #333; border: 1px solid #555; color: #ddd; border-radius: 4px; width: 22px; height: 20px; cursor: pointer; padding: 0; }
    .rr-btn { background: #3a3a3a; border: 1px solid #666; color: #eee; border-radius: 5px; padding: 4px 10px; cursor: pointer; font-size: 12px; margin: 4px 4px 0 0; }
    .rr-btn-primary { background: #2e6b3f; border-color: #3d8a52; }
    .rr-btn-danger { background: #6b2e2e; border-color: #8a3d3d; }
    .rr-ov { position: fixed; inset: 0; background: rgba(0,0,0,.55); z-index: 2147483500; display: flex; align-items: center; justify-content: center; padding: 10px; }
    .rr-modal { background: #262626; color: #ececec; border: 1px solid #555; border-radius: 8px; width: 460px; max-width: 100%; max-height: 90vh; display: flex; flex-direction: column; font: 12px/1.4 Arial, sans-serif; }
    .rr-modal-hd { display: flex; justify-content: space-between; align-items: center; padding: 8px 10px; background: #2f2f2f; border-radius: 8px 8px 0 0; font-weight: 700; font-size: 13px; }
    .rr-x { background: none; border: none; color: #ccc; font-size: 20px; cursor: pointer; line-height: 1; }
    .rr-modal-bd { padding: 10px; overflow: auto; }
    .rr-modal-ft { padding: 6px 10px 10px; display: flex; flex-wrap: wrap; }
    .rr-row { display: flex; align-items: center; gap: 8px; margin: 5px 0; cursor: pointer; }
    .rr-row > span:first-child { min-width: 90px; color: #bbb; }
    .rr-in { background: #1d1d1d; color: #eee; border: 1px solid #555; border-radius: 4px; padding: 4px 6px; font-size: 12px; width: 100%; box-sizing: border-box; margin: 4px 0; }
    .rr-label { width: auto; flex: 1; margin: 0; }
    .rr-and { color: #aaa; margin: 2px 0; }
    .rr-ticks { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 3px 8px; margin: 6px 0; }
    .rr-ticks label { display: flex; align-items: center; gap: 4px; cursor: pointer; }
    .rr-hint { color: #9a9a9a; font-size: 11px; margin: 3px 0; }
    .rr-err { color: #ff8a8d; min-height: 14px; }
    .rr-btns { display: flex; flex-wrap: wrap; }
    .rr-sets { display: inline-flex; border: 1px solid #555; border-radius: 4px; overflow: hidden; }
    .rr-set { background: #1d1d1d; color: #bbb; border: 0; border-left: 1px solid #555; padding: 2px 8px; font-size: 12px; cursor: pointer; min-height: 22px; }
    .rr-set:first-child { border-left: 0; }
    .rr-set-on { background: #2e6b3f; color: #fff; font-weight: 700; }
    .rr-set-short { display: none; }
    `;
    // Phones: short set names on the filter bar (kept out of the #ffh-modal copy below, which can't hold @media).
    const cssNarrow = `@media (max-width: 600px) { .rr-set .rr-set-long { display: none; } .rr-set .rr-set-short { display: inline; } }`;
    // Inside Fat Frog Hub, the hub resets margins and padding on everything in its window. Repeat our own
    // component styles scoped to the hub window (#ffh-modal) so our controls keep their spacing.
    const hubScoped = css.split('}').map(r => {
        const k = r.indexOf('{');
        if (k < 0) return '';
        const sel = r.slice(0, k).trim();
        if (!sel.startsWith('.rr-')) return '';
        return sel.split(',').map(x => '#ffh-modal ' + x.trim()).join(', ') + ' {' + r.slice(k + 1) + '}';
    }).join('\n');
    const style = document.createElement('style');
    style.textContent = css + '\n' + hubScoped + '\n' + cssNarrow;
    document.head.append(style);


    // ─── Suggested cars ────────────────────────────────────────────────────
    // Race ID → track, remembered from the Custom Events list you viewed. Stored locally, pruned after 3 days.
    const RT_KEY = 'fatfrog:filters:race-tracks';
    let raceTracks = store.get(RT_KEY, null) || store.get('fatfrog:racing-rules:tracks', null) || store.get('rr_race_tracks_v1', {}) || {};
    let raceTracksDirty = false;
    function rememberRace(li, d) {
        const a = li.querySelector('a[section-value="chooseRacingCar"][id-value]') || li.querySelector('a[href*="chooseRacingCar"]');
        // Password-protected races have a passcode form (joinPasswordForm<raceID>) instead of a join link.
        const form = li.querySelector('form[id^="joinPasswordForm"], form[name^="joinPasswordForm"]');
        if (!d.track || (!a && !form)) return;
        const id = a ? (a.getAttribute('id-value') || ((a.getAttribute('href') || '').match(/[?&]id=(\d+)/) || [])[1])
            // Use getAttribute: the form has a hidden <input name="id">, so form.id returns that input, not the text.
            : ((form.getAttribute('id') || form.getAttribute('name') || '').match(/(\d+)$/) || [])[1];
        if (!id) return;
        const cur = raceTracks[id];
        if (cur && cur.t === d.track && Date.now() - cur.at < 3600e3) return;
        raceTracks[id] = { t: d.track, at: Date.now() };
        raceTracksDirty = true;
    }
    function saveRaceTracks() {
        if (!raceTracksDirty) return;
        const cutoff = Date.now() - 3 * 86400e3;
        const entries = Object.entries(raceTracks).filter(([, v]) => v.at > cutoff).sort((a, b) => b[1].at - a[1].at).slice(0, 500);
        raceTracks = Object.fromEntries(entries);
        store.set(RT_KEY, raceTracks);
        raceTracksDirty = false;
    }

    // Torn's track numbers (the Create race form's track list): used to read which track a race you're
    // creating is on.
    const TRACK_IDS = { 6: 'Uptown', 7: 'Withdrawal', 8: 'Underdog', 9: 'Parkland', 10: 'Docks', 11: 'Commerce',
        12: 'Two Islands', 15: 'Industrial', 16: 'Vector', 17: 'Mudpit', 18: 'Hammerhead', 19: 'Sewage', 20: 'Meltdown',
        21: 'Speedway', 23: 'Stone Park', 24: 'Convict' };
    // Creating a race: the car list Torn shows next carries the new race's settings in its own links
    // ("Select this car to join" and the page numbers), including trackID. Read from the page only.
    function createdRaceTrack() {
        const links = document.querySelectorAll('.enlist-list a.btn-action-joinRace[racecreate-value], #racingAdditionalContainer a[href*="createRace=true"], #racingAdditionalContainer a[href*="step=create&"]');
        for (const a of links) {
            const m = ((a.getAttribute('racecreate-value') || '') + ' ' + (a.getAttribute('href') || '')).match(/[?&]trackID=(\d+)/);
            if (m && TRACK_IDS[m[1]]) return TRACK_IDS[m[1]];
        }
        return null;
    }

    // Which track is this car page for? 1) the "Current race" box, 2) a race you're creating, 3) a remembered race ID.
    function carPageTrack() {
        for (const t of document.querySelectorAll('.enlist-wrap .title-black')) {
            if (!/current race/i.test(t.textContent)) continue;
            const box = t.nextElementSibling;
            const txtv = box ? box.textContent.replace(/\s+/g, ' ').trim() : '';
            const name = txtv.split(' - ')[0].trim();
            const hit = TRACKS.find(tr => tr.toLowerCase() === name.toLowerCase()) || TRACKS.find(tr => txtv.toLowerCase().includes(tr.toLowerCase()));
            if (hit) return { track: hit, source: 'current race' };
        }
        const created = createdRaceTrack();
        if (created) return { track: created, source: 'new race' };
        const ids = new Set();
        document.querySelectorAll('.enlist-list a.btn-action-joinRace[id-value]').forEach(a => ids.add(a.getAttribute('id-value')));
        const urlId = new URLSearchParams(location.search).get('raceID') || new URLSearchParams(location.search).get('id');
        if (urlId) ids.add(urlId);
        for (const id of ids) if (raceTracks[id]) return { track: raceTracks[id].t, source: 'race ' + id };
        return null;
    }

    // "Indu, Vect, Melt" → matches Industrial, Vector, Meltdown. Each comma/slash-separated part must be
    // the start of a track name (3+ letters) or the full name.
    function carMatchesTrack(carName, track) {
        const tl = track.toLowerCase();
        return carName.split(/[,/|&+]/).map(p => p.trim().toLowerCase()).filter(Boolean)
            .some(p => p === tl || (p.length >= 3 && tl.startsWith(p)));
    }

    function applyCars() {
        const ul = document.querySelector('.enlist-list');
        // No message box above the cars: it pushed the list down as it appeared and caused mis-taps.
        document.querySelectorAll('.rr-car-banner').forEach(b => b.remove());
        if (!ul || !settings.suggestCars || !areaOn('racing')) {
            document.querySelectorAll('.rr-car-match').forEach(li => li.classList.remove('rr-car-match'));
            return;
        }
        const info = carPageTrack();
        const lis = Array.from(ul.querySelectorAll(':scope > li'));
        const matches = [];
        lis.forEach(li => {
            const nameEl = li.querySelector('[class^="model-car-name-"], [class*=" model-car-name-"]');
            const ok = !!(info && nameEl && carMatchesTrack(nameEl.textContent, info.track));
            li.classList.toggle('rr-car-match', ok);
            if (ok) {
                matches.push(li);
                // Stop the highlight above Torn's divider strip at the bottom of each car.
                const sep = li.querySelector(':scope > .black-separator');
                let gap = 0;
                if (sep) {
                    const lr = li.getBoundingClientRect(), sr = sep.getBoundingClientRect();
                    gap = Math.max(0, Math.round(lr.bottom - sr.top));
                }
                const v = gap + 'px';
                if (li.style.getPropertyValue('--rr-sep') !== v) li.style.setProperty('--rr-sep', v);
            } else if (li.style.getPropertyValue('--rr-sep')) li.style.removeProperty('--rr-sep');
        });
        // Move matching cars to the top, keeping their order.
        if (matches.length && !matches.every((li, i) => lis[i] === li)) {
            matches.slice().reverse().forEach(li => ul.insertBefore(li, ul.firstElementChild));
        }
    }

    // ─── Auction House: page links at both ends (optional) ─────────────────
    // Torn shows the page numbers under each Auction House tab only. A copy is shown at the other end of
    // the list; a tap on a number in the copy taps the matching number in Torn's own bar (one tap, one
    // click on a Torn link, one page change). The copy carries none of Torn's class names, because Torn's
    // pagination code finds its bars by class and would count the copy; it's styled by copying the
    // original's computed look instead. Torn first draws every page link and then hides some to fit the
    // screen (attribute changes, which the page watcher ignores), so each bar gets its own watcher.
    // Adapted from pawl's RW Auction Profit. Off by default; it doesn't look for that script's copy, so with both
    // switched on you'd see two (switch one off).
    const pagWatched = new WeakSet();
    let pagTimer = null, pagResizeHooked = false;
    const PAG_PROPS = ['display', 'position', 'float', 'clear', 'box-sizing', 'min-width', 'min-height', 'max-width',
        'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
        'border-top', 'border-right', 'border-bottom', 'border-left', 'border-radius', 'background-color', 'background-image',
        'background-position', 'background-size', 'background-repeat', 'color', 'font-family', 'font-size', 'font-weight',
        'font-style', 'line-height', 'text-align', 'text-decoration-line', 'text-transform', 'letter-spacing', 'vertical-align',
        'white-space', 'overflow', 'opacity', 'cursor', 'top', 'right', 'bottom', 'left', 'z-index', 'flex-grow', 'flex-shrink',
        'flex-basis', 'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'gap', 'box-shadow', 'text-shadow', 'visibility',
        'transform', 'fill', 'stroke', 'mask-image', 'mask-size', 'mask-position', 'mask-repeat', '-webkit-mask-image', '-webkit-mask-size',
        '-webkit-mask-position', '-webkit-mask-repeat', 'border-color', 'border-width', 'border-style'];
    const pagOn = () => /amarket\.php/.test(location.pathname) && areaOn('auctions') && settings.auctions.pagination === true;
    function pagSchedule(force) { clearTimeout(pagTimer); pagTimer = setTimeout(() => { try { syncPagination(force); } catch (e) { console.warn('[Fat Frog Filters] page links', e); } }, 50); }
    function pagCss(cs, keepSize) {
        const parts = [];
        for (const p of PAG_PROPS) { const v = cs.getPropertyValue(p); if (v) parts.push(p + ':' + v); }
        if (keepSize) parts.push('width:' + cs.width, 'height:' + cs.height);
        return parts.join(';');
    }
    // Arrows are often drawn by Torn's CSS as ::before / ::after; those become real elements on the copy.
    function pagPseudo(src, which) {
        let cs;
        try { cs = getComputedStyle(src, which); } catch (e) { return null; }
        const content = cs && cs.getPropertyValue('content');
        if (!content || content === 'none' || content === 'normal') return null;
        const n = document.createElement('span');
        n.setAttribute('style', pagCss(cs, true) + (cs.display === 'inline' ? ';display:inline-block' : ''));
        const m = content.match(/^["'](.*)["']$/);
        if (m) n.textContent = m[1].replace(/\\([0-9a-f]{1,6}) ?/gi, (x, hx) => String.fromCodePoint(parseInt(hx, 16)));
        return n;
    }
    function pagStyleLike(src, dst) {
        const cs = getComputedStyle(src);
        // block boxes keep their natural width; small, empty or picture-only boxes keep their size
        const keepSize = (cs.display !== 'block' && cs.display !== 'flex') || cs.backgroundImage !== 'none' || !src.textContent.trim();
        dst.setAttribute('style', pagCss(cs, keepSize && cs.display !== 'none'));
        const before = pagPseudo(src, '::before'), after = pagPseudo(src, '::after');
        if (before) dst.prepend(before);
        if (after) dst.append(after);
        for (const a of ['class', 'id', 'page', 'href']) dst.removeAttribute(a);
    }
    function syncPagination(force) {
        if (!pagOn()) { document.querySelectorAll('.rr-pag-clone').forEach(n => n.remove()); return; }
        if (!pagResizeHooked) { pagResizeHooked = true; window.addEventListener('resize', () => { clearTimeout(pagTimer); pagTimer = setTimeout(() => syncPagination(true), 200); }); }
        for (const orig of document.querySelectorAll('.tab-menu-cont .pagination-wrap')) {
            if (!pagWatched.has(orig)) {
                pagWatched.add(orig);
                new MutationObserver(() => pagSchedule()).observe(orig, { childList: true, subtree: true, attributes: true, characterData: true });
            }
            const tabPanel = orig.parentElement;
            const list = tabPanel && tabPanel.querySelector(':scope > .items-list-wrap');
            if (!list) continue;
            const copy = tabPanel.querySelector(':scope > .rr-pag-clone');
            if (!orig.querySelector('a')) { if (copy) copy.remove(); continue; }
            if (!tabPanel.offsetParent) continue;                  // hidden tab: its sizes can't be read yet
            const sig = orig.innerHTML + '|' + (orig.getAttribute('style') || '');
            if (copy && copy.dataset.sig === sig && force !== true) continue;
            const fresh = orig.cloneNode(true);
            const from = [orig, ...orig.querySelectorAll('*')], to = [fresh, ...fresh.querySelectorAll('*')];
            for (let i = 0; i < from.length; i++) pagStyleLike(from[i], to[i]);
            fresh.className = 'rr-ui rr-pag-clone';
            fresh.dataset.sig = sig;
            fresh.addEventListener('click', (e) => {
                const a = e.target.closest('a');
                if (!a) return;
                e.preventDefault(); e.stopPropagation();
                if (!e.isTrusted) return;                          // only your own taps
                const theirs = Array.from(orig.querySelectorAll('a'))[Array.from(fresh.querySelectorAll('a')).indexOf(a)];
                if (theirs) theirs.click();
            });
            if (copy) copy.replaceWith(fresh);
            // at the other end of the list from Torn's bar
            else if (orig.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING) list.after(fresh);
            else list.before(fresh);
        }
    }

    // ─── Area switched off: undo what the script added on that page ────────
    function clearPage(pg) {
        const lis = Array.from(document.querySelectorAll(pg === PAGES.racing ? ROW_SEL : pg.rowSel));
        for (const li of lis) {
            for (const c of ['rr-always', 'rr-green', 'rr-hl', 'rr-hidden', 'rr-dim']) if (li.classList.contains(c)) li.classList.remove(c);
            li.querySelectorAll('.rr-badges').forEach(b => b.remove());
        }
        // Put races back in Torn's own order.
        if (pg === PAGES.racing && lis.length && lis.every(li => li.dataset.rrIdx !== undefined)) {
            const rows = lis.map(li => ({ li, idx: +li.dataset.rrIdx }));
            const ordered = rows.slice().sort((a, b) => a.idx - b.idx);
            if (!ordered.every((r, i) => r.li === rows[i].li)) {
                const ul = lis[0].parentElement, tail = ul.querySelector(':scope > li.clear');
                ordered.forEach(r => ul.insertBefore(r.li, tail));
            }
        }
    }

    // ─── One-tap join (optional) ───────────────────────────────────────────
    // Torn's "Join this Race" link (href="#") only opens a local box under the race ("Are you sure you want to
    // join this race?" or the long-race warning) holding the real Join link. With One-tap join on, your tap on
    // "Join this Race" is cancelled before Torn sees it and that race's real Join link is clicked instead, so a
    // single tap makes a single click and a single request. Password races (a form instead of a link) and
    // anything unexpected are left to Torn's normal behaviour.
    document.addEventListener('click', (e) => {
        if (!settings.oneTapJoin || !areaOn('racing') || e.button || !e.isTrusted) return;
        const first = e.target && e.target.closest && e.target.closest('.events-list li.join > a');
        if (!first) return;
        const race = first.closest('.events-list > li');
        const real = race && race.querySelector('.notification-wrap .join-wrap a[section-value="chooseRacingCar"]');
        if (!real) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        real.click();
    }, true);

    // ─── Scheduling / observers ────────────────────────────────────────────
    let timer = null;
    let applying = false;
    function run() {
        applying = true;
        try {
            const found = Object.values(PAGES).find(pg => pg.present()) || null;
            const page = found && areaOn(found.key) ? found : null;
            if (found && !page) clearPage(found);
            if (page) {
                if (PG !== page && panel) { panel.remove(); panel = null; }
                PG = page;
                ensurePanel();
                syncPanelControls();
                if (page === PAGES.racing) applyAll(); else applyList(page);
            } else if (panel) {
                panel.remove();
                panel = null;
            }
            applyCars();
            try { syncPagination(); } catch (e) { console.warn('[Fat Frog Filters] page links', e); }
        } catch (e) {
            console.warn('[Fat Frog Filters]', e);
        } finally {
            mo.takeRecords();
            applying = false;
        }
    }
    function schedule() { clearTimeout(timer); timer = setTimeout(run, 150); }
    const mo = new MutationObserver(() => { if (!applying) schedule(); });
    mo.observe(document.body, { childList: true, subtree: true });

    // Expose for testing only.
    if (typeof window !== 'undefined' && window.__RR_TEST__) window.__RR = { parseAuctionRow, syncPagination, parseHospRow, parseBountyRow, applyList, get PG() { return PG; }, carMatchesTrack, carPageTrack, applyCars, get raceTracks() { return raceTracks; }, parseRow, evaluate, run, get settings() { return settings; }, set settings(v) { settings = v; }, parseTime, parseMoney };

    run();
})();
