// ==UserScript==
// @name         Fat Frog Panic
// @namespace    fatfrog.torn.panic
// @version      0.9.5
// @description  One-click cash deposit to Ghost Trade / Faction / Company / Private Island vaults, with an attack-aware full-screen panic catcher (configurable thresholds), a collapsible edge-docked control cluster and an optional desktop keybind. Settings live in Lily Pad (the Fat Frog hub) if installed, or this script's own pop-up. All actions are user-initiated; no non-API network requests are ever made by this script, and it never uses an API key.
// @author       pawl [1821105], with claude.ai
// @match        https://www.torn.com/*
// @run-at       document-start
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-panic.user.js
// @updateURL    https://raw.githubusercontent.com/pawlshepherd/torn-fat-frog/main/scripts/fat-frog-panic.user.js
// @fatfrog-id   panic
// @fatfrog-icon M71 61H55a8 8 0 0 0 0 16H65a8 8 0 0 1 0 16H49M60 54V100
// @fatfrog-summary One-click cash deposits and an attack-aware panic button
// @fatfrog-notes Lily Pad can now switch Panic on and off (and include it in presets). When it's off, Panic does nothing on the page.
// @fatfrog-page Everywhere
// @fatfrog-key none
// @fatfrog-tos-storage Only locally (your settings and Ghost trade ID, in this browser)
// @fatfrog-tos-sharing Nobody
// @fatfrog-tos-purpose Other (personal convenience: one-tap cash deposits)
// @fatfrog-tos-key Not stored / Not shared (no API key used)
// @fatfrog-tos-level None (no API key used)
// ==/UserScript==

/*
 * COMPLIANCE NOTE (please read before modifying):
 * - This script never calls api.torn.com and never issues its own fetch()/XHR
 *   POST to Torn. Every deposit is performed by setting the value of the
 *   REAL input already on the page and clicking the REAL button already on
 *   the page - the same as a human would.
 * - Every network-triggering action (a click, a page navigation) only ever
 *   happens inside a listener for a manual user click. Automatic code paths
 *   (balance updates, the attack watcher, the settings pages) only ever
 *   read the DOM / already-open connections or write to localStorage - they
 *   never click anything or navigate anywhere by themselves.
 */

(function () {
    'use strict';

    // Lily Pad's on/off switch (and presets): when this script is switched off, do nothing else on the page.
    if (FatFrogSwitchedOff({ id: 'panic', name: 'Fat Frog Panic', version: '0.9.5' })) return;

    // Run once per page: if this script is loaded twice, the second copy stands down.
    if (document.documentElement.dataset.fatfrogPanicLoaded) return;
    document.documentElement.dataset.fatfrogPanicLoaded = '1';

    // ------------------------------------------------------------------
    // SETTINGS (persisted, user-editable via the gear icon)
    // ------------------------------------------------------------------
    const SETTINGS_KEY = 'tpd_settings';
    const GHOST_KEY = 'tpd_ghost_id';
    const GHOST_SET_AT_KEY = 'tpd_ghost_set_at';
    const GHOST_TTL_MS = 6 * 60 * 60 * 1000; // Torn trades expire after 6h - no point holding a ghost ID past that

    const DEFAULT_SETTINGS = {
        panicThreshold: 20000000,
        attackThreshold: 1, // minimum cash-on-hand to force the override while under attack
        panicMasterEnabled: true,
        order: ['GHOST', 'FACTION', 'COMPANY', 'PROPERTY'],
        strictGhostMatch: false,
        ghostKeyword: 'ghost', // word/phrase strict matching looks for
        keybindEnabled: false,
        keybindKey: '', // stores a KeyboardEvent.code value, e.g. "KeyQ"
        clusterSide: 'left', // 'left' | 'right'
        clusterLocked: false, // true disables dragging
        clusterCenterFraction: 0.65, // vertical center, as a fraction of viewport height
    };

    function loadSettings() {
        try {
            const raw = localStorage.getItem(SETTINGS_KEY);
            if (!raw) return { ...DEFAULT_SETTINGS };
            const parsed = JSON.parse(raw);
            return { ...DEFAULT_SETTINGS, ...parsed };
        } catch (e) {
            return { ...DEFAULT_SETTINGS };
        }
    }

    function saveSettings(next) {
        SETTINGS = { ...SETTINGS, ...next };
        localStorage.setItem(SETTINGS_KEY, JSON.stringify(SETTINGS));
    }

    let SETTINGS = loadSettings();

    // ------------------------------------------------------------------
    // RUNTIME STATE
    // ------------------------------------------------------------------
    // Stems, not full words: confirmed live that Torn renders "Trade was
    // canceled." (single-L, American spelling) - a plain 'cancelled' check
    // never matches that. Stems catch canceled/cancelled and
    // accepted/accepting, declined/declining alike. Scoped to the "trade
    // was " prefix (rather than a bare 'cancel') to avoid collateral
    // matches with unrelated text containing those stems.
    // "trade is currently locked" is the exact confirmed wording for a
    // locked trade (present tense, not "was locked") - included as its own
    // dead-trade signal since a trade can apparently end up stuck locked
    // without ever showing one of the other terminal messages.
    const DEAD_TRADE_SIGNALS = ['no trade was found', 'trade was cancel', 'trade was declin', 'trade was accept', 'trade is currently locked'];
    const ATTACK_EFFECT_PATH = '/images/attacking-effects/';
    const ATTACK_WINDOW_MS = 12000; // how long "under attack" stays true after the last hit is seen

    function loadStoredGhostId() {
        // A ghost ID left over from a trade that's since timed out (Torn
        // trades expire after 6h) is worse than useless - a tap would jump
        // to a dead trade page and silently do nothing. Checked here so a
        // stale ID never even loads on a fresh page open, not just cleared
        // later once something happens to notice it.
        const id = localStorage.getItem(GHOST_KEY);
        if (!id) return null;
        const setAt = parseInt(localStorage.getItem(GHOST_SET_AT_KEY), 10);
        if (!setAt || Date.now() - setAt > GHOST_TTL_MS) {
            localStorage.removeItem(GHOST_KEY);
            localStorage.removeItem(GHOST_SET_AT_KEY);
            return null;
        }
        return id;
    }

    const RUNTIME = {
        cash: 0,
        ghostId: loadStoredGhostId(),
        underAttackUntil: 0,
        attackTimer: null,
        busy: { deposit: false, navigating: false, timeout: null },
        panicVisible: false,
        els: {}, // filled in as UI is built
    };

    // ------------------------------------------------------------------
    // TINY DOM HELPERS
    // ------------------------------------------------------------------
    const $ = (sel, root = document) => root.querySelector(sel);
    const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
    const money = (n) => '$' + Math.max(0, Math.trunc(Number(n) || 0)).toLocaleString('en-US');

    function isDesktopPointer() {
        // Keybind support only makes sense where a physical keyboard is the
        // norm; this also naturally keeps it out of Torn's touch/mobile view.
        return window.matchMedia && window.matchMedia('(pointer: fine)').matches;
    }

    function isTypingTarget(el) {
        if (!el) return false;
        if (el.isContentEditable) return true;
        return ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
    }

    function isFocused() {
        // "Currently viewing" = this tab is both the visible tab AND has
        // OS/browser focus. Everything that reads page/response/socket data
        // below checks this first and skips entirely when it's false.
        return document.hasFocus() && document.visibilityState === 'visible';
    }

    function isVisibleTab() {
        // Looser than isFocused(): true whenever this is the foreground tab,
        // regardless of the transient address-bar-vs-document focus quirk
        // browsers show right after navigation. Used only to decide whether
        // to build the UI / do the one-off initial sync on load - the
        // stricter isFocused() still gates every ongoing automatic read.
        return document.visibilityState === 'visible';
    }

    function setNativeValue(input, value) {
        const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
        setter ? setter.call(input, value) : (input.value = value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
        input.dispatchEvent(new Event('change', { bubbles: true }));
        input.dispatchEvent(new Event('blur', { bubbles: true }));
    }

    // ------------------------------------------------------------------
    // PASSIVE READS ONLY: fetch / XHR / WebSocket
    // These never issue new requests - they only inspect responses/messages
    // belonging to requests the page itself already made. Every branch is
    // also gated on isFocused(): if this tab isn't the one you're actively
    // viewing, none of this data is read at all - not just ignored after
    // the fact, but never inspected in the first place.
    // ------------------------------------------------------------------
    const nativeFetch = window.fetch;
    window.fetch = async function (...args) {
        const response = await nativeFetch(...args);
        try {
            if (isFocused()) {
                const url = String(args[0] ?? '');
                if (/sidebar|user/.test(url) && response.headers.get('content-type')?.includes('json')) {
                    response
                        .clone()
                        .json()
                        .then((data) => {
                            if (!isFocused()) return; // re-check: focus may have changed while awaiting
                            const val = data?.user?.money ?? data?.sidebarData?.user?.money;
                            if (val != null) applyBalance(val);
                        })
                        .catch(() => {});
                }
            }
        } catch (e) {}
        return response;
    };

    (function patchXHR() {
        const openOrig = XMLHttpRequest.prototype.open;
        const sendOrig = XMLHttpRequest.prototype.send;

        XMLHttpRequest.prototype.open = function (method, url, ...rest) {
            this._tpdUrl = url;
            return openOrig.call(this, method, url, ...rest);
        };

        XMLHttpRequest.prototype.send = function (...args) {
            this.addEventListener('load', () => {
                if (!isFocused()) return;
                if (this._tpdUrl && String(this._tpdUrl).includes('trade.php')) {
                    checkForDeadTrade(this.responseText, this._tpdUrl);
                }
            });
            return sendOrig.apply(this, args);
        };
    })();

    (function patchWebSocket() {
        const NativeWS = window.WebSocket;
        function PatchedWS(url, protocols) {
            const socket = protocols === undefined ? new NativeWS(url) : new NativeWS(url, protocols);
            socket.addEventListener('message', (evt) => {
                if (!isFocused()) return;
                if (typeof evt.data !== 'string') return;

                // Secondary/backup signal alongside the DOM-based watcher below.
                if (evt.data.includes('attack-effects')) markUnderAttack();

                const m = evt.data.match(/"money"\s*:\s*(\d+)/);
                if (m) applyBalance(m[1]);
            });
            return socket;
        }
        PatchedWS.prototype = NativeWS.prototype;
        window.WebSocket = PatchedWS;
    })();

    // ------------------------------------------------------------------
    // ATTACK DETECTION (DOM-based, primary signal)
    // Torn renders a hit-outcome overlay (damaging hit / miss / dodge /
    // critical / etc.) as a div whose inline background-image points at
    // the shared "/images/attacking-effects/" folder. The wrapping CSS
    // class is a build-hashed CSS-module name that changes between Torn
    // deploys, so we match on the stable image path instead of the class.
    // ------------------------------------------------------------------
    function elementLooksLikeAttackEffect(el) {
        const style = el.getAttribute && el.getAttribute('style');
        return !!style && style.includes(ATTACK_EFFECT_PATH);
    }

    function scanAddedNodesForAttack(addedNodes) {
        for (const node of addedNodes) {
            if (node.nodeType !== 1) continue;
            if (elementLooksLikeAttackEffect(node)) return true;
            if (node.querySelector && node.querySelector(`[style*="${ATTACK_EFFECT_PATH}"]`)) return true;
        }
        return false;
    }

    function markUnderAttack() {
        if (!isFocused()) return;
        RUNTIME.underAttackUntil = Date.now() + ATTACK_WINDOW_MS;
        clearTimeout(RUNTIME.attackTimer);
        RUNTIME.attackTimer = setTimeout(evaluatePanic, ATTACK_WINDOW_MS + 50);
        evaluatePanic();
    }

    function isUnderAttack() {
        return Date.now() < RUNTIME.underAttackUntil;
    }

    // ------------------------------------------------------------------
    // TRADE / GHOST-ID TRACKING (unchanged behaviour, rewritten)
    // ------------------------------------------------------------------
    function checkForDeadTrade(text, url) {
        if (!text || text.length < 20) return;
        const lower = text.toLowerCase();
        if (!DEAD_TRADE_SIGNALS.some((s) => lower.includes(s))) return;

        let id = null;
        const urlMatch = url && url.match(/ID=(\d+)/);
        if (urlMatch) {
            id = urlMatch[1];
        } else {
            const params = new URLSearchParams(location.hash.slice(1) || location.search);
            id = params.get('ID');
        }

        if (RUNTIME.ghostId && id === RUNTIME.ghostId) clearGhostId();
    }

    function setGhostId(id) {
        RUNTIME.ghostId = id;
        localStorage.setItem(GHOST_KEY, id);
        localStorage.setItem(GHOST_SET_AT_KEY, String(Date.now()));
        renderCluster();
    }

    function clearGhostId() {
        RUNTIME.ghostId = null;
        localStorage.removeItem(GHOST_KEY);
        localStorage.removeItem(GHOST_SET_AT_KEY);
        renderCluster();
    }

    function checkGhostExpiry() {
        // Same 6h TTL as loadStoredGhostId(), but re-checked while a tab
        // stays open/focused for a long stretch rather than only at page
        // load - a trade can time out while you're sitting on the page.
        // Pure local read + localStorage write, no network involved.
        if (!RUNTIME.ghostId) return;
        const setAt = parseInt(localStorage.getItem(GHOST_SET_AT_KEY), 10);
        if (!setAt || Date.now() - setAt > GHOST_TTL_MS) clearGhostId();
    }

    function scanTradePage() {
        if (!location.href.includes('trade.php')) return;

        const params = new URLSearchParams(location.hash.slice(1) || location.search);
        const currentId = params.get('ID');
        const statusEls = $$('.info-msg.border-round .msg, .error-msg');
        const pageText = statusEls.length ? statusEls.map((el) => el.innerText).join(' ') : (document.body?.innerText || '');
        const isDead = DEAD_TRADE_SIGNALS.some((s) => pageText.toLowerCase().includes(s));

        if (isDead) {
            if (RUNTIME.ghostId && currentId === RUNTIME.ghostId) clearGhostId();
            return;
        }

        if (currentId && !RUNTIME.ghostId) {
            let isGhost = !SETTINGS.strictGhostMatch;
            if (SETTINGS.strictGhostMatch) {
                const keyword = SETTINGS.ghostKeyword.toLowerCase();
                isGhost = $$('ul.log .msg').some((msg) => {
                    const clone = msg.cloneNode(true);
                    clone.querySelector('a')?.remove();
                    return clone.innerText.toLowerCase().includes(keyword);
                });
            }
            if (isGhost) setGhostId(currentId);
        }

        if (!currentId && !RUNTIME.ghostId) {
            const keyword = SETTINGS.ghostKeyword.toLowerCase();
            for (const li of $$('ul.trade-list-container > li')) {
                const clone = li.cloneNode(true);
                clone.querySelector('.user.name')?.remove();
                const matches = !SETTINGS.strictGhostMatch || clone.innerText.toLowerCase().includes(keyword);
                if (!matches) continue;
                const idMatch = li.querySelector('a.btn-wrap')?.href.match(/ID=(\d+)/);
                if (idMatch) {
                    setGhostId(idMatch[1]);
                    break;
                }
            }
        }
    }

    // ------------------------------------------------------------------
    // STATUS (where can we actually deposit right now?)
    // ------------------------------------------------------------------
    function readStatus() {
        let icons = $$('ul[class*="status-icons"] > li, ul[class*="statusIcons"] > li');
        // The desktop sidebar can lay its icons out differently from the phone one, so if the
        // usual list isn't there, look for any list item carrying one of Torn's icon classes
        // (icon3___xxxx etc.) anywhere on the page.
        if (!icons.length) icons = $$('li').filter((li) => /(^|\s)icon\d+(_|\s|$)/.test(li.className || ''));
        if (!icons.length) return { faction: true, company: false, loading: true };

        const status = { faction: true, company: false, loading: false };
        let hosp = false, travel = false;

        icons.forEach((li) => {
            if (/icon1[56]/.test(li.className)) hosp = true;
            if (li.className.includes('icon71')) travel = true;
            if (li.className.includes('icon73')) status.company = true;
        });

        if (hosp) status.faction = status.company = false;
        if (travel) status.faction = status.company = false;
        if (!$('a[href^="/factions.php"]')) status.faction = false;

        return status;
    }

    // ------------------------------------------------------------------
    // BALANCE + PANIC EVALUATION
    // ------------------------------------------------------------------
    function markDepositBusy(ms = 500) {
        // A deposit only ever gets marked NOT busy again when cash visibly
        // hits $0, when the panic overlay hides, or - the safety net added
        // here - after a short window regardless. Without this, a deposit
        // that doesn't actually go through leaves busy.deposit stuck true
        // forever, and every future tap silently no-ops.
        // This was originally 4000ms, sized for the staleness-driven
        // failures that existed before the max-figure clamp (v2.16). Every
        // recorder log since shows the real page transition confirming
        // within 15-50ms, and two separate sessions showed ~4 continuous
        // seconds of legitimate rapid-fire taps silently swallowed by this
        // same window after a successful attempt - directly working
        // against fast, deliberate re-tapping. 500ms keeps the same
        // protection (never double-submit while a click is still
        // resolving) with far less dead time. A longer ms is passed for
        // flows (Faction's collapsed confirm) that need busy held for
        // longer than the default while they wait on something themselves.
        RUNTIME.busy.deposit = true;
        clearTimeout(RUNTIME.busy.timeout);
        RUNTIME.busy.timeout = setTimeout(() => {
            RUNTIME.busy.deposit = false;
            evaluatePanic(); // refresh the label so it doesn't sit on stale text
        }, ms);
    }

    function clearDepositBusy() {
        RUNTIME.busy.deposit = false;
        clearTimeout(RUNTIME.busy.timeout);
    }

    function depositAmountValue() {
        // Deliberately NOT RUNTIME.cash. This field means "target TOTAL to
        // leave staked here" (Trade in the trade offer, Faction/Company/
        // Property in the vault) - not "amount to add on top" - so it must
        // always be at or above cash + whatever's already staked, or it
        // shrinks the existing stake instead of topping it up. An
        // oversized figure always clamps to that true ceiling, which is
        // exactly the desired "empty your pockets" end state. RUNTIME.cash
        // (tried in v2.28.0) is cash-on-hand, a different quantity - using
        // it as the target total could submit a figure BELOW what's
        // already staked, shrinking it, and since RUNTIME.cash is itself
        // updated by the WS push that submission triggers, two attempts
        // could feed off each other's result and oscillate indefinitely
        // rather than ever reaching the true total.
        return '999999999999';
    }

    function clickAfterCommit(fn) {
        // setNativeValue's dispatched input/change events are synchronous,
        // but that doesn't guarantee Torn's own form handling has finished
        // committing the new value into whatever state it reads when the
        // submit button's click handler builds the request - clicking in
        // the same tick can occasionally race that and submit against the
        // old value (seen live as a "No change was made" no-op that then
        // needed a second tap to actually land). Two animation frames is
        // one full paint cycle - enough for that commit to have happened -
        // and is still the same single user tap continuing, not a new one.
        requestAnimationFrame(() => requestAnimationFrame(fn));
    }

    function applyBalance(raw) {
        const num = parseInt(typeof raw === 'object' ? raw.value : raw, 10);
        if (Number.isNaN(num)) return;
        RUNTIME.cash = num;
        if (num <= 0) clearDepositBusy();
        evaluatePanic();
    }

    function evaluatePanic() {
        if (isOnAttackPage()) {
            // Never show anything here - a full-screen catcher would swallow
            // taps meant for the fight itself, and the toggle flipping to
            // "UNDER ATTACK" from your own attack's hit-effect images would
            // just be noise while you're mid-fight.
            syncPanicToggleLabel(false);
            hidePanicOverlay();
            return;
        }

        const attackOverride = isUnderAttack() && RUNTIME.cash >= SETTINGS.attackThreshold;
        const thresholdHit = SETTINGS.panicMasterEnabled && RUNTIME.cash >= SETTINGS.panicThreshold;

        syncPanicToggleLabel(attackOverride);

        const shouldShow = attackOverride || thresholdHit;

        if (!shouldShow) {
            hidePanicOverlay();
            return;
        }
        showPanicOverlay(attackOverride);
    }

    function syncPanicToggleLabel(attackOverride) {
        const toggle = RUNTIME.els.panicToggle;
        if (!toggle) return; // cluster not built yet
        const text = attackOverride ? 'UNDER ATTACK' : 'PANIC';
        if (toggle.textContent !== text) toggle.textContent = text;
        toggle.style.color = attackOverride ? '#ff4d4d' : (SETTINGS.panicMasterEnabled ? '#4dff4d' : '#888');
    }

    // ------------------------------------------------------------------
    // DEPOSIT TARGET RESOLUTION + EXECUTION
    // Every branch here is only ever invoked from a click handler.
    // ------------------------------------------------------------------
    function pickTarget(force) {
        const status = readStatus();
        // A deliberate click goes ahead even if the icons can't be read (assumes Faction is
        // available, Company isn't); Torn itself refuses a deposit that isn't allowed.
        if (status.loading && !force) return null;

        for (const type of SETTINGS.order) {
            if (type === 'GHOST' && RUNTIME.ghostId) return 'GHOST';
            if (type === 'FACTION' && status.faction) return 'FACTION';
            if (type === 'COMPANY' && status.company) return 'COMPANY';
            if (type === 'PROPERTY') return 'PROPERTY';
        }
        return null;
    }

    function isOnAttackPage() {
        return location.pathname.endsWith('page.php') && new URLSearchParams(location.search).get('sid') === 'attack';
    }

    function navigateTo(url, overlayMsg) {
        if (isOnAttackPage()) {
            showToast('On an attack page \u2014 navigation blocked to avoid interrupting it.');
            return;
        }
        if (RUNTIME.busy.navigating) return;
        RUNTIME.busy.navigating = true;
        if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = overlayMsg;
        setTimeout(() => (RUNTIME.busy.navigating = false), 1500);
        location.href = url; // single navigation, only reachable from a click
    }

    function runDeposit() {
        if (isOnAttackPage()) return; // nothing should fire here, from any trigger

        // A pending "confirm this trade?" dialog takes priority - clicking it
        // is still a single action resulting from the user's original click.
        const confirmBox = $$('.cash-confirm').find((b) => b.offsetParent && b.style.display !== 'none');
        if (confirmBox?.querySelector('.yes')) {
            if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'DEPOSITING&hellip;';
            confirmBox.querySelector('.yes').click();
            clearDepositBusy();
            return;
        }

        const target = pickTarget(true);
        if (!target) {
            // Nothing to act on. This used to be completely silent, which looks exactly like a
            // broken button, so say why.
            const why = readStatus().loading
                ? 'Waiting for Torn\u2019s sidebar status icons to load, so I can\u2019t tell where you can deposit yet. Try again in a moment.'
                : 'No deposit target is available. Check the Deposit tab in settings (order, Ghost trade ID) and that you\u2019re not in hospital or travelling.';
            showToast(why);
            if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'NO TARGET<br><span style="font-size:10px">see message</span>';
            return;
        }

        if (target === 'GHOST') return depositToGhost();
        if (target === 'FACTION') return depositToFaction();
        if (target === 'COMPANY') return depositToCompany();
        if (target === 'PROPERTY') return depositToProperty();
    }

    function depositToGhost() {
        // Torn's own router passes through a "step=view&...&inserter=..."
        // state after every change, before returning to "step=addmoney" -
        // both contain trade.php + the ghost ID, so checking only those two
        // used to pass on the view step too, where the input doesn't exist.
        // A tap landing there is common (the recorder log showed multi-
        // second view windows) and used to just silently no-op. Requiring
        // "addmoney" specifically means a tap here now correctly jumps back
        // to the right step instead of doing nothing.
        const onPage = location.href.includes('trade.php') && location.href.includes(RUNTIME.ghostId) && location.href.includes('addmoney');
        if (!onPage) {
            return navigateTo(`https://www.torn.com/trade.php#step=addmoney&ID=${RUNTIME.ghostId}`, 'JUMPING TO<br>GHOST TRADE');
        }

        const input = $('.input-money[type="text"]');
        if (!input) { if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'WAITING FOR<br>PAGE\u2026'; return; } // right page, field hasn't rendered yet

        if (RUNTIME.busy.deposit) { if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'PROCESSING<br>PREVIOUS TAP\u2026'; return; } // only guards against re-submitting while already on the right screen

        markDepositBusy();
        if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'DEPOSITING&hellip;';
        // Torn's own submit handler sends its own tracked balance regardless
        // of what's typed here (confirmed against live request bodies), so
        // this only needs to be a plausible non-empty figure - see
        // depositAmountValue().
        setNativeValue(input, depositAmountValue());

        const btn = input.form?.querySelector('input[type="submit"], button[type="submit"]');
        if (btn) {
            btn.disabled = false;
            btn.classList.remove('disabled');
            clickAfterCommit(() => btn.click());
        } else {
            clearDepositBusy();
        }
    }

    function depositToFaction() {
        const onPage = location.href.includes('factions.php') && location.href.includes('tab=armoury');
        if (!onPage) {
            return navigateTo('https://www.torn.com/factions.php?step=your&type=1#/tab=armoury', 'JUMPING TO<br>FACTION');
        }

        const form = $('form[data-action="donateCash"]') || $('.give-money-form') || $('.input-money')?.closest('form');
        if (!form) {
            $('a[href*="tab=armoury"]')?.click(); // single sub-navigation click within an already-loaded SPA tab
            return;
        }

        const input = form.querySelector('.input-money[type="text"]');
        if (!input) { if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'WAITING FOR<br>PAGE\u2026'; return; } // right page, field hasn't rendered yet

        if (RUNTIME.busy.deposit) { if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'PROCESSING<br>PREVIOUS TAP\u2026'; return; }

        // Faction's donate flow, unlike Ghost/Company/Property, shows a
        // "Are you sure?" dialog before actually submitting. Confirmed via
        // the network monitor tool against a live account: revealing that
        // dialog costs no request at all (pure client-side), and exactly
        // one request fires - on clicking its own "Yes". So completing
        // both steps here is still exactly one request resulting from this
        // one tap, not two - waiting on a same-tap reveal and finishing it
        // is different from synthesizing a second, independent action.
        markDepositBusy(4500); // held through the wait below, not just the initial click
        if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'DEPOSITING&hellip;';
        setNativeValue(input, depositAmountValue());

        const btn = form.querySelector('button.torn-btn');
        if (btn) {
            btn.disabled = false;
            clickAfterCommit(() => {
                btn.click();
                waitForFactionConfirm();
            });
        } else {
            clearDepositBusy();
        }
    }

    function waitForFactionConfirm(attempt = 0) {
        const confirmBox = $$('.cash-confirm').find((b) => b.offsetParent && b.style.display !== 'none');
        const yes = confirmBox?.querySelector('.yes');
        if (yes) {
            if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'CONFIRMING&hellip;';
            yes.click();
            clearDepositBusy();
            return;
        }
        if (attempt >= 40) { // ~4s at 100ms - well past what's ever been observed; give up cleanly
            clearDepositBusy();
            return;
        }
        setTimeout(() => waitForFactionConfirm(attempt + 1), 100);
    }

    function depositToCompany() {
        const onPage = location.href.includes('companies.php') && location.href.includes('option=funds');
        if (!onPage) {
            return navigateTo('https://www.torn.com/companies.php?step=your&type=1#/option=funds', 'JUMPING TO<br>COMPANY');
        }

        const input = $('input[aria-labelledby="deposit-label"][type="text"]');
        if (!input) { if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'WAITING FOR<br>PAGE\u2026'; return; } // right page, field hasn't rendered yet

        if (RUNTIME.busy.deposit) { if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'PROCESSING<br>PREVIOUS TAP\u2026'; return; }

        markDepositBusy();
        if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'DEPOSITING&hellip;';
        setNativeValue(input, depositAmountValue());

        const container = input.closest('.funds-cont');
        const btn = container?.querySelector('.deposit.btn-wrap button');
        if (btn) {
            btn.disabled = false;
            clickAfterCommit(() => btn.click());
        } else {
            clearDepositBusy();
        }
    }

    function depositToProperty() {
        const onPage = location.href.includes('properties.php') && location.href.includes('tab=vault');
        if (!onPage) {
            return navigateTo('https://www.torn.com/properties.php#/p=options&tab=vault', 'JUMPING TO<br>P.I. VAULT');
        }

        const input = $('input.input-money[data-deposit]');
        if (!input) { if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'WAITING FOR<br>PAGE\u2026'; return; } // right page, field just hasn't rendered yet

        if (RUNTIME.busy.deposit) { if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'PROCESSING<br>PREVIOUS TAP\u2026'; return; }

        markDepositBusy();
        if (RUNTIME.els.overlay) RUNTIME.els.overlay.innerHTML = 'DEPOSITING&hellip;';
        setNativeValue(input, depositAmountValue());

        const container = input.closest('.vault-cont') || document;
        const btn = $$('input.torn-btn[value="DEPOSIT"]', container)[0];
        if (btn) {
            btn.disabled = false;
            clickAfterCommit(() => btn.click());
        } else {
            clearDepositBusy();
        }
    }

    // ------------------------------------------------------------------
    // UI: toast
    // ------------------------------------------------------------------
    function showToast(html) {
        const t = document.createElement('div');
        t.innerHTML = `<div style="font-size:11px;color:#aaa;margin-bottom:4px;text-transform:uppercase;">Panic Deposit</div>${html}`;
        Object.assign(t.style, {
            position: 'fixed', top: '15%', left: '50%', transform: 'translate(-50%, -50%)',
            zIndex: 2147483647, background: 'rgba(0,0,0,0.85)', color: '#fff',
            padding: '12px 24px', borderRadius: '8px', pointerEvents: 'none',
            opacity: 0, transition: 'opacity .3s', textAlign: 'center', border: '1px solid #ffffff33',
        });
        const append = () => {
            if (!document.body) return setTimeout(append, 50);
            document.body.appendChild(t);
            requestAnimationFrame(() => (t.style.opacity = '1'));
            setTimeout(() => { t.style.opacity = '0'; setTimeout(() => t.remove(), 300); }, 2000);
        };
        append();
    }

    // ------------------------------------------------------------------
    // UI: panic overlay
    // Two pieces, both created together:
    //   - catcher: a full-viewport fixed layer, ABOVE the page, that takes
    //     every click/tap itself. Because the browser only ever delivers a
    //     click to the single topmost element under the pointer, the page
    //     underneath physically cannot receive that same click - there is
    //     no code path where one input fires two actions.
    //   - label: a small purely-visual pill (pointer-events: none) that
    //     tracks the pointer so it looks like a floating button under your
    //     mouse/finger. It never receives clicks itself; the catcher does.
    // The button cluster uses a higher z-index than the catcher, so that
    // small area keeps working normally - it's the only "hole" in the
    // catcher, achieved by stacking order rather than a clip-path cutout.
    // Both sit just BELOW Lily Pad / the settings pop-up (z-index
    // 2147483000), so settings can still be opened and used while the panic
    // overlay is showing.
    // ------------------------------------------------------------------
    const CATCHER_Z = 2147482000;
    const CLUSTER_Z = 2147482999; // above the catcher, below the Lily Pad pop-up

    function buildPanicOverlay() {
        const catcher = document.createElement('div');
        catcher.id = 'tpd-panic-catcher';
        catcher.style.cssText = `
            position: fixed; inset: 0; z-index: ${CATCHER_Z};
            background: rgba(255,0,0,0.08); cursor: pointer;
        `;
        catcher.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            positionLabel(e.clientX, e.clientY);
            runDeposit();
        });

        const label = document.createElement('div');
        label.id = 'tpd-panic-label';
        label.style.cssText = `
            position: fixed; z-index: ${CATCHER_Z + 1}; top: -999px; left: -999px;
            transform: translate(-50%, -50%); pointer-events: none;
            background: rgba(255,0,0,0.9); color: #fff; font-family: 'Arial Black', sans-serif;
            font-size: 14px; text-align: center; padding: 10px 20px; border-radius: 30px;
            border: 3px solid #fff; box-shadow: 0 0 20px red; white-space: nowrap; user-select: none;
        `;

        function positionLabel(x, y) {
            label.style.left = x + 'px';
            label.style.top = y + 'px';
        }

        document.addEventListener('mousemove', (e) => {
            if (RUNTIME.panicVisible) positionLabel(e.clientX, e.clientY);
        });

        document.body.append(catcher, label);
        RUNTIME.els.catcher = catcher;
        RUNTIME.els.overlay = label; // kept as "overlay" - this is the text-bearing element
    }

    function showPanicOverlay(isAttackOverride) {
        RUNTIME.panicVisible = true;
        syncClusterOpacity();
        if (!RUNTIME.els.overlay) buildPanicOverlay();
        RUNTIME.els.catcher.style.display = 'block';
        RUNTIME.els.overlay.style.display = 'block';

        if (RUNTIME.busy.deposit || RUNTIME.busy.navigating) return;

        const target = pickTarget();
        let label = 'JUMP TO<br>FACTION';

        if ($('.cash-confirm')) {
            label = 'CONFIRM<br>DEPOSIT';
        } else if (target === 'GHOST') {
            const onPage = location.href.includes('trade.php') && location.href.includes(RUNTIME.ghostId || '\u0000');
            label = onPage ? `DEPOSIT<br>${money(RUNTIME.cash)}<br><span style="font-size:10px">GHOST</span>` : 'JUMP TO<br>GHOST';
        } else if (target === 'FACTION') {
            const onPage = $('.give-money-form') || (location.href.includes('factions.php') && location.href.includes('tab=armoury'));
            label = onPage ? `DEPOSIT<br>${money(RUNTIME.cash)}` : 'JUMP TO<br>FACTION';
        } else if (target === 'COMPANY') {
            const onPage = location.href.includes('companies.php') && location.href.includes('option=funds');
            label = onPage ? `DEPOSIT<br>${money(RUNTIME.cash)}<br><span style="font-size:10px">COMPANY</span>` : 'JUMP TO<br>COMPANY';
        } else if (target === 'PROPERTY') {
            const onPage = location.href.includes('properties.php') && location.href.includes('tab=vault');
            label = onPage ? `DEPOSIT<br>${money(RUNTIME.cash)}<br><span style="font-size:10px">P.I. VAULT</span>` : 'JUMP TO<br>P.I. VAULT';
        }

        if (isAttackOverride) label = `\u26A0\uFE0F UNDER ATTACK<br>${label}`;
        if (RUNTIME.els.overlay.innerHTML !== label) RUNTIME.els.overlay.innerHTML = label;
    }

    function hidePanicOverlay() {
        RUNTIME.panicVisible = false;
        clearDepositBusy();
        syncClusterOpacity();
        if (RUNTIME.els.catcher) RUNTIME.els.catcher.style.display = 'none';
        if (RUNTIME.els.overlay) RUNTIME.els.overlay.style.display = 'none';
    }

    // ------------------------------------------------------------------
    // UI: consolidated cluster (panic toggle + deposit + clear-ghost + settings)
    // Fixed to the left edge, replacing the old header-injected buttons.
    // ------------------------------------------------------------------
    function clusterButtonStyle() {
        const radius = SETTINGS.clusterSide === 'right' ? '8px 0 0 8px' : '0 8px 8px 0';
        return `
            display: flex; align-items: center; justify-content: center;
            width: 34px; height: 34px; border-radius: ${radius}; cursor: pointer;
            background: rgba(0,0,0,0.65); border: 1px solid rgba(255,255,255,0.25);
            color: #fff; font-size: 15px; user-select: none;
            box-shadow: 0 2px 8px rgba(0,0,0,0.35);
        `;
    }

    function applyClusterSide() {
        const wrap = RUNTIME.els.cluster;
        if (!wrap) return;
        const radius = SETTINGS.clusterSide === 'right' ? '8px 0 0 8px' : '0 8px 8px 0';
        if (SETTINGS.clusterSide === 'right') {
            wrap.style.left = 'auto';
            wrap.style.right = '0';
        } else {
            wrap.style.left = '0';
            wrap.style.right = 'auto';
        }
        [RUNTIME.els.gearBtn, RUNTIME.els.depositBtn, RUNTIME.els.clearGhostBtn, RUNTIME.els.reloadBtn, RUNTIME.els.expandArrow, RUNTIME.els.panicToggle]
            .forEach((el) => { if (el) el.style.borderRadius = radius; });
    }

    function applyClusterPosition() {
        const wrap = RUNTIME.els.cluster;
        if (!wrap) return;
        const h = wrap.offsetHeight || 220;
        const half = h / 2;
        const margin = 4;
        let centerPx = SETTINGS.clusterCenterFraction * window.innerHeight;
        centerPx = Math.min(Math.max(centerPx, half + margin), Math.max(half + margin, window.innerHeight - half - margin));
        wrap.style.top = (centerPx - half) + 'px';
        wrap.style.transform = 'none';
    }

    function initClusterDrag(wrap, dragState) {
        let pointerId = null;
        let startClientY = 0;
        let startTopPx = 0;

        function clampTop(top) {
            const h = wrap.offsetHeight || 220;
            const margin = 4;
            return Math.min(Math.max(top, margin), Math.max(margin, window.innerHeight - h - margin));
        }

        wrap.style.touchAction = 'none';

        wrap.addEventListener('pointerdown', (e) => {
            dragState.downTarget = e.target; // accurate now; the click event's own target won't be, once capture is set below
            if (SETTINGS.clusterLocked) return;
            if (e.button !== undefined && e.button !== 0) return;
            pointerId = e.pointerId;
            startClientY = e.clientY;
            startTopPx = wrap.getBoundingClientRect().top;
            dragState.dragged = false;
            wrap.setPointerCapture(pointerId);
        });

        wrap.addEventListener('pointermove', (e) => {
            if (e.pointerId !== pointerId) return;
            const dy = e.clientY - startClientY;
            if (Math.abs(dy) > 4) {
                dragState.dragged = true;
                wrap.style.cursor = 'grabbing';
            }
            if (!dragState.dragged) return;
            wrap.style.top = clampTop(startTopPx + dy) + 'px';
            wrap.style.transform = 'none';
        });

        wrap.addEventListener('pointerup', (e) => {
            if (e.pointerId !== pointerId) return;
            wrap.releasePointerCapture(pointerId);
            wrap.style.cursor = '';
            pointerId = null;
            if (dragState.dragged) {
                const rect = wrap.getBoundingClientRect();
                const fraction = (rect.top + rect.height / 2) / window.innerHeight;
                saveSettings({ clusterCenterFraction: Math.min(1, Math.max(0, fraction)) });
            }
            // Don't rely solely on the click handler to clear this. A real
            // mouse-drag (press, move, release) commonly suppresses the
            // native click event entirely once there's been enough
            // movement - meaning that reset would never run, leaving
            // "dragged" stuck true and silently swallowing every future
            // click anywhere in the cluster. Deferred so a click event
            // that DOES fire (touch, or a mouse click with no real
            // movement) still sees the correct value first.
            setTimeout(() => { dragState.dragged = false; }, 0);
        });

        window.addEventListener('resize', () => applyClusterPosition());
    }

    function syncClusterOpacity() {
        if (!RUNTIME.els.cluster) return;
        // Dim out of the way when panic mode is off - unless it's actively
        // showing anyway (attack override can fire even with the toggle off),
        // or the menu is expanded (you're actively using it, so show it clearly).
        const expanded = RUNTIME.els.extraGroup && RUNTIME.els.extraGroup.style.display === 'flex';
        const dim = !SETTINGS.panicMasterEnabled && !RUNTIME.panicVisible && !expanded;
        RUNTIME.els.cluster.style.opacity = dim ? '0.35' : '1';
    }

    function buildCluster() {
        const wrap = document.createElement('div');
        wrap.id = 'tpd-cluster';
        wrap.style.cssText = `
            position: fixed; top: 65%; transform: translateY(-50%);
            z-index: ${CLUSTER_Z}; display: flex; flex-direction: column; gap: 6px;
            align-items: flex-start; font-family: Arial, sans-serif;
            transition: opacity .2s ease; cursor: grab;
        `;
        wrap.addEventListener('mouseenter', () => (wrap.style.opacity = '1'));
        wrap.addEventListener('mouseleave', syncClusterOpacity);

        const gear = document.createElement('div');
        gear.id = 'tpd-settings-btn';
        gear.textContent = '\u2699\uFE0F';
        gear.setAttribute('aria-label', 'Fat Frog Panic settings');
        gear.style.cssText = clusterButtonStyle();

        const depositBtn = document.createElement('div');
        depositBtn.id = 'tpd-deposit-btn';
        depositBtn.style.cssText = clusterButtonStyle();

        const clearGhostBtn = document.createElement('div');
        clearGhostBtn.id = 'tpd-clear-ghost-btn';
        clearGhostBtn.textContent = '\u274C';
        clearGhostBtn.setAttribute('aria-label', 'Forget saved Ghost Trade ID');
        clearGhostBtn.style.cssText = clusterButtonStyle();
        clearGhostBtn.style.fontSize = '13px';

        // A stale figure cached on Torn's own page (not ours) can silently
        // cap a deposit below your real balance - only a genuine reload
        // clears that. Always a direct, single tap; never triggered by us.
        const reloadBtn = document.createElement('div');
        reloadBtn.id = 'tpd-reload-btn';
        reloadBtn.textContent = '\u21BB';
        reloadBtn.setAttribute('aria-label', 'Reload the page (fixes a stuck/stale deposit max)');
        reloadBtn.style.cssText = clusterButtonStyle();

        // Everything except the arrow + panic toggle lives in here, hidden
        // by default. This is a pure show/hide - no network involvement.
        const extraGroup = document.createElement('div');
        extraGroup.id = 'tpd-extra-group';
        extraGroup.style.cssText = 'display:none; flex-direction:column; gap:6px; align-items:flex-start;';
        extraGroup.append(gear, depositBtn, clearGhostBtn, reloadBtn);

        const expandArrow = document.createElement('div');
        expandArrow.id = 'tpd-expand-arrow';
        expandArrow.textContent = '\u25B2';
        expandArrow.setAttribute('aria-label', 'Show more options');
        expandArrow.style.cssText = clusterButtonStyle();
        expandArrow.style.height = '20px';

        const panicToggle = document.createElement('div');
        panicToggle.id = 'tpd-panic-toggle';
        panicToggle.textContent = 'PANIC';
        panicToggle.style.cssText = `
            ${clusterButtonStyle()}
            width: 34px; height: 64px; writing-mode: vertical-rl; text-orientation: mixed;
            font-weight: 800; letter-spacing: 1px; font-size: 12px;
        `;

        function toggleExpand() {
            const expanded = extraGroup.style.display === 'flex';
            extraGroup.style.display = expanded ? 'none' : 'flex';
            expandArrow.textContent = expanded ? '\u25B2' : '\u25BC';
            expandArrow.setAttribute('aria-label', expanded ? 'Show more options' : 'Hide options');
            syncClusterOpacity();
            applyClusterPosition();
        }

        function togglePanicMaster() {
            saveSettings({ panicMasterEnabled: !SETTINGS.panicMasterEnabled });
            showToast(`PANIC MODE <span style="color:${SETTINGS.panicMasterEnabled ? '#4dff4d' : '#ff4d4d'}">${SETTINGS.panicMasterEnabled ? 'ON' : 'OFF'}</span>`);
            evaluatePanic();
            renderCluster();
        }

        // Arrow sits above the group (so above the cog when expanded), which
        // in turn sits above the panic toggle.
        wrap.append(expandArrow, extraGroup, panicToggle);
        document.body.appendChild(wrap);

        RUNTIME.els.cluster = wrap;
        RUNTIME.els.extraGroup = extraGroup;
        RUNTIME.els.gearBtn = gear;
        RUNTIME.els.expandArrow = expandArrow;
        RUNTIME.els.depositBtn = depositBtn;
        RUNTIME.els.clearGhostBtn = clearGhostBtn;
        RUNTIME.els.reloadBtn = reloadBtn;
        RUNTIME.els.panicToggle = panicToggle;
        applyClusterSide();
        applyClusterPosition();

        // Every button's own click listener is unreliable here: wrap calls
        // setPointerCapture() to track drags outside its bounds, and per
        // the Pointer Events spec this retargets the resulting synthetic
        // "click" event to the CAPTURING element (wrap) rather than
        // whichever child was actually pressed - confirmed live via
        // console logging, where e.target on click read "tpd-cluster" even
        // though the same interaction's pointerdown correctly read
        // "tpd-panic-toggle". So every action is dispatched from this one
        // listener instead, using the target captured at pointerdown time
        // (before any retargeting happens), not the click event's own.
        const dragState = { dragged: false, downTarget: null };
        initClusterDrag(wrap, dragState);

        wrap.addEventListener('click', (e) => {
            if (dragState.dragged) {
                e.preventDefault();
                e.stopImmediatePropagation();
                dragState.dragged = false;
                return;
            }
            const target = dragState.downTarget || e.target;
            if (!target || !target.closest) return;

            if (target.closest('#tpd-settings-btn')) hub.openSettings();
            else if (target.closest('#tpd-deposit-btn')) runDeposit();
            else if (target.closest('#tpd-clear-ghost-btn')) { clearGhostId(); showToast('GHOST ID FORGOTTEN'); }
            else if (target.closest('#tpd-reload-btn')) location.reload();
            else if (target.closest('#tpd-expand-arrow')) toggleExpand();
            else if (target.closest('#tpd-panic-toggle')) togglePanicMaster();
        }, true);

        syncClusterOpacity();
    }

    function renderCluster() {
        if (!document.body) return;
        if (!RUNTIME.els.cluster) buildCluster();

        if (isOnAttackPage()) {
            RUNTIME.els.cluster.style.display = 'none';
            return;
        }
        RUNTIME.els.cluster.style.display = 'flex';

        const target = pickTarget();
        let icon = '$', title = 'Deposit';

        if (target === 'GHOST') { icon = '\uD83D\uDD04'; title = `Ghost Trade: ${RUNTIME.ghostId}`; }
        else if (target === 'FACTION') { icon = '\uD83D\uDCB0'; title = 'Faction Vault'; }
        else if (target === 'COMPANY') { icon = '\uD83C\uDFE2'; title = 'Company Vault'; }
        else if (target === 'PROPERTY') { icon = '\uD83C\uDFDD\uFE0F'; title = 'Private Island Vault'; }

        // Only write what actually differs: replacing a button's text counts as a page change, which
        // wakes every other script's page watcher even when nothing is different.
        if (RUNTIME.els.depositBtn.textContent !== icon) RUNTIME.els.depositBtn.textContent = icon;
        if (RUNTIME.els.depositBtn.getAttribute('aria-label') !== title) RUNTIME.els.depositBtn.setAttribute('aria-label', title);
        RUNTIME.els.clearGhostBtn.style.display = RUNTIME.ghostId ? 'flex' : 'none';
        syncPanicToggleLabel(isUnderAttack() && RUNTIME.cash >= SETTINGS.attackThreshold);
        const toggleLabel = `Panic mode (threshold-based): ${SETTINGS.panicMasterEnabled ? 'ON' : 'OFF'}. Attack override is always active regardless of this toggle.`;
        if (RUNTIME.els.panicToggle.getAttribute('aria-label') !== toggleLabel) RUNTIME.els.panicToggle.setAttribute('aria-label', toggleLabel);
        applyClusterPosition();
        syncClusterOpacity();
    }

    // ------------------------------------------------------------------
    // SETTINGS PAGES (drawn by Lily Pad, or by the shared pop-up without it)
    // ------------------------------------------------------------------
    const TARGET_LABELS = { GHOST: 'Ghost Trade', FACTION: 'Faction Vault', COMPANY: 'Company Vault', PROPERTY: 'Private Island Vault' };

    const mk = (tag, cls, text) => {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text;
        return e;
    };
    const smallBtn = (text, label, onClick, disabled) => {
        const b = mk('button', 'ffs-btn', text);
        b.type = 'button';
        b.setAttribute('aria-label', label);
        b.style.cssText = 'height:28px;padding:0 9px';
        if (disabled) { b.disabled = true; b.style.opacity = '0.35'; b.style.cursor = 'default'; }
        else b.addEventListener('click', onClick);
        return b;
    };

    function renderDepositTab(el) {
        el.append(hub.ui.group('Deposit priority'));
        el.append(hub.ui.note('The top one that is available is used first. Remove any you cannot use.'));
        const list = mk('div');
        list.style.cssText = 'display:flex;flex-direction:column;gap:6px';
        const pool = mk('div');
        pool.style.cssText = 'display:flex;flex-wrap:wrap;gap:6px';
        el.append(list, pool);

        const change = (order) => { saveSettings({ order }); drawOrder(); renderCluster(); };
        function drawOrder() {
            list.innerHTML = '';
            pool.innerHTML = '';
            SETTINGS.order.forEach((type, i) => {
                const row = mk('div', 'ffs-row');
                row.append(mk('div', 'ffs-label', `${i + 1}. ${TARGET_LABELS[type]}`));
                const ctl = mk('div', 'ffs-ctl');
                ctl.append(
                    smallBtn('▲', `Move ${TARGET_LABELS[type]} up`, () => {
                        const next = [...SETTINGS.order];
                        [next[i - 1], next[i]] = [next[i], next[i - 1]];
                        change(next);
                    }, i === 0),
                    smallBtn('▼', `Move ${TARGET_LABELS[type]} down`, () => {
                        const next = [...SETTINGS.order];
                        [next[i + 1], next[i]] = [next[i], next[i + 1]];
                        change(next);
                    }, i === SETTINGS.order.length - 1),
                    smallBtn('✕', `Remove ${TARGET_LABELS[type]} from rotation`, () => change(SETTINGS.order.filter((t) => t !== type)))
                );
                row.append(ctl);
                list.append(row);
            });
            const removed = Object.keys(TARGET_LABELS).filter((t) => !SETTINGS.order.includes(t));
            if (removed.length) {
                const lead = mk('div', 'ffs-note', 'Not in rotation (tap to add back):');
                lead.style.width = '100%';
                pool.append(lead);
            }
            removed.forEach((type) => pool.append(
                smallBtn(`+ ${TARGET_LABELS[type]}`, `Add ${TARGET_LABELS[type]} back to the rotation`, () => change([...SETTINGS.order, type]))
            ));
        }
        drawOrder();

        el.append(hub.ui.group('Ghost trades'));
        el.append(hub.ui.toggle({
            label: 'Only capture trades mentioning a keyword',
            hint: 'Off = any trade you open can become the Ghost Trade',
            value: SETTINGS.strictGhostMatch,
            onChange: (v) => saveSettings({ strictGhostMatch: v })
        }));
        el.append(hub.ui.text({
            label: 'Keyword', value: SETTINGS.ghostKeyword, placeholder: 'ghost',
            onChange: (v) => { v = String(v || '').trim(); if (v) saveSettings({ ghostKeyword: v }); }
        }));
    }

    function renderPanicTab(el) {
        const whole = (key) => (v) => { if (v != null && Number.isFinite(v) && v >= 0) { saveSettings({ [key]: Math.floor(v) }); evaluatePanic(); } };
        el.append(hub.ui.group('Panic overlay'));
        el.append(hub.ui.toggle({
            label: 'Panic mode (threshold-based)',
            hint: 'The attack override below is always active, whatever this says',
            value: SETTINGS.panicMasterEnabled,
            onChange: (v) => { saveSettings({ panicMasterEnabled: v }); evaluatePanic(); renderCluster(); }
        }));
        el.append(hub.ui.number({
            label: 'Panic threshold', hint: 'Cash on hand at which the overlay appears',
            suffix: '$', min: 0, step: 1000000, value: SETTINGS.panicThreshold, onChange: whole('panicThreshold')
        }));
        el.append(hub.ui.number({
            label: 'Attack override threshold', hint: 'Minimum cash needed, while under attack, to force the overlay',
            suffix: '$', min: 0, value: SETTINGS.attackThreshold, onChange: whole('attackThreshold')
        }));
    }

    function renderControlsTab(el) {
        if (isDesktopPointer()) {
            el.append(hub.ui.group('Keyboard (desktop only)'));
            el.append(hub.ui.toggle({
                label: 'Enable deposit keybind',
                value: SETTINGS.keybindEnabled,
                onChange: (v) => saveSettings({ keybindEnabled: v })
            }));
            const keyRow = hub.ui.button({
                label: 'Deposit key', hint: SETTINGS.keybindKey || 'Not set', text: 'Set key',
                onClick: () => {
                    const hint = keyRow.querySelector('.ffs-hint');
                    hint.textContent = 'Press a key… (Esc to cancel)';
                    const capture = (ev) => {
                        ev.preventDefault();
                        ev.stopPropagation();
                        document.removeEventListener('keydown', capture, true);
                        if (ev.code === 'Escape') { hint.textContent = SETTINGS.keybindKey || 'Not set'; return; }
                        saveSettings({ keybindKey: ev.code });
                        hint.textContent = ev.code;
                    };
                    document.addEventListener('keydown', capture, true);
                }
            });
            el.append(keyRow);
        }
        el.append(hub.ui.group('Button position'));
        el.append(hub.ui.toggle({
            label: 'Dock on right side',
            value: SETTINGS.clusterSide === 'right',
            onChange: (v) => { saveSettings({ clusterSide: v ? 'right' : 'left' }); applyClusterSide(); }
        }));
        el.append(hub.ui.toggle({
            label: 'Lock position (disable dragging)',
            value: SETTINGS.clusterLocked,
            onChange: (v) => saveSettings({ clusterLocked: v })
        }));
        // Without Lily Pad there is no Details tab, so show the same facts here. With it, Lily Pad's own
        // Details tab already does, and showing them twice would be a duplicate.
        if (!hub.installed()) hub.renderDetails(el);
    }

    // ------------------------------------------------------------------
    // LILY PAD, THE FAT FROG HUB (optional: everything works the same without it)
    // ------------------------------------------------------------------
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

    // This script is site-wide: it is listed in Lily Pad's main list with a full Settings page, never
    // in a page's picker, and it never draws the shared frog button. Its own gear in the side-menu
    // cluster opens these settings (Lily Pad page if installed, otherwise the shared pop-up). No API key.
    const hub = FatFrogHubClient({
        id: 'panic',
        name: 'Fat Frog Panic',
        version: '0.9.5',
        access: '',
        reason: "Doesn't use an API key; deposits cash with the buttons already on the page you're viewing",
        hasOwnKey: false,
        iconPath: 'M71 61H55a8 8 0 0 0 0 16H65a8 8 0 0 1 0 16H49M60 54V100',
        visibility: 'public',
        // Saved settings Lily Pad can back up and restore (no keys or caches).
        storage: ['tpd_settings'],
        siteWide: true,
        details: {
            pages: [{ name: 'Everywhere' }],
            key: { level: 'none', optional: false },
            tos: {
                storage: 'Only locally (your settings and Ghost trade ID, in this browser)',
                sharing: 'Nobody',
                purpose: 'Other (personal convenience: one-tap cash deposits)',
                key: 'Not stored / Not shared (no API key used)',
                level: 'None (no API key used)'
            }
        },
        settings: {
            tabs: [{ id: 'deposit', label: 'Deposit' }, { id: 'panic', label: 'Panic' }, { id: 'controls', label: 'Controls' }],
            render(tab, el) {
                if (tab === 'deposit') renderDepositTab(el);
                else if (tab === 'panic') renderPanicTab(el);
                else renderControlsTab(el);
            }
        }
    });

    // ------------------------------------------------------------------
    // BOOTSTRAP
    // ------------------------------------------------------------------
    window.addEventListener('hashchange', () => {
        if (!isFocused()) return;
        if (RUNTIME.busy.navigating && RUNTIME.ghostId && location.href.includes(RUNTIME.ghostId)) {
            RUNTIME.busy.navigating = false;
        }
        if (RUNTIME.panicVisible) showPanicOverlay(isUnderAttack());
        renderCluster();
    });

    // Desktop keybind: fires the same deposit flow as the cluster button.
    // Rapid-fire prevention is a plain keydown/keyup pair: a key is only
    // "actionable" the moment it goes from up to down. The browser repeats
    // keydown while a key is held, but since we never clear it from
    // heldKeys until the matching keyup, every repeat after the first is
    // just ignored - no separate repeat-detection needed.
    // isTypingTarget() bails out whenever focus is in any text field.
    const heldKeys = new Set();
    window.addEventListener('blur', () => heldKeys.clear());

    document.addEventListener('keydown', (e) => {
        if (!e.isTrusted) return; // ignore synthetic/scripted events - only real key presses count
        if (!SETTINGS.keybindEnabled || !SETTINGS.keybindKey) return;
        if (!isDesktopPointer()) return;
        if (isTypingTarget(document.activeElement)) return;
        if (e.code !== SETTINGS.keybindKey) return;
        if (heldKeys.has(e.code)) return; // already down - ignore the browser's auto-repeat

        heldKeys.add(e.code);
        e.preventDefault();
        runDeposit();
    });

    document.addEventListener('keyup', (e) => heldKeys.delete(e.code));

    let mutationDebounce = null;
    function isOwnElement(node) {
        if (node.nodeType !== 1) return false;
        return !!node.closest?.('#tpd-cluster, #tpd-panic-catcher, #tpd-panic-label');
    }

    const observer = new MutationObserver((mutations) => {
        if (!isFocused()) return; // belt-and-suspenders: should already be disconnected while unfocused
        let sawForeignChange = false;
        for (const m of mutations) {
            // Attack detection runs on every batch, immediately, regardless of origin.
            if (m.addedNodes.length && scanAddedNodesForAttack(m.addedNodes)) markUnderAttack();
            if (!isOwnElement(m.target)) sawForeignChange = true;
        }
        if (!sawForeignChange) return;

        clearTimeout(mutationDebounce);
        mutationDebounce = setTimeout(() => {
            // Re-read the on-screen money figure on every foreign DOM change,
            // not just after a matching fetch/XHR/WS message. Torn's sidebar
            // can re-render #user-money from a response shape or endpoint the
            // network patches above don't happen to match; without this, cash
            // tracking (and anything gated on it) goes stale until the next
            // focus/blur cycle even though the number on screen already moved.
            checkGhostExpiry();
            resyncMoneyFromDom();
            renderCluster();
            scanTradePage();
        }, 50);
    });

    let observerActive = false;

    function resyncMoneyFromDom() {
        // A fresh, immediate read of what's already rendered - not a new
        // request, just looking at the page you're now actively viewing.
        const moneyEl = document.getElementById('user-money');
        if (moneyEl) {
            const raw = moneyEl.getAttribute('data-money') || moneyEl.innerText.replace(/[^\d]/g, '');
            if (raw) applyBalance(raw);
        }
    }

    function resyncFromDom() {
        checkGhostExpiry();
        resyncMoneyFromDom();
        renderCluster();
        scanTradePage();
        evaluatePanic();
    }

    function activate() {
        if (!observerActive) {
            observer.observe(document, { childList: true, subtree: true });
            observerActive = true;
        }
        resyncFromDom();
    }

    function deactivate() {
        if (observerActive) {
            observer.disconnect();
            observerActive = false;
        }
        clearTimeout(mutationDebounce);
    }

    // The only place focus/visibility is acted on: regain -> activate and
    // instantly re-check every deposit/panic criterion against what's
    // already on screen; lose -> stop watching entirely.
    function handleFocusChange() {
        if (isFocused()) activate(); else deactivate();
    }
    window.addEventListener('focus', handleFocusChange);
    window.addEventListener('blur', handleFocusChange);
    document.addEventListener('visibilitychange', handleFocusChange);

    function start() {
        if (isVisibleTab()) activate();
        // If the tab loads in the background (e.g. opened without being
        // switched to), we simply wait for the focus/visibilitychange
        // listeners above to activate everything the moment it's viewed.
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', start);
    } else {
        start();
    }
})();
