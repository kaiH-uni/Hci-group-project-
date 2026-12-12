// Runs in each page (top frame only) and measures how the person behaves:
// mouse movement, typing rhythm, scrolling, and how long the tab stays in
// view. It keeps only running totals, never single movements, never which
// keys were pressed, and nothing from password boxes. Every 30 seconds, and
// when the page is hidden or closed, the totals go to the background worker
// and start again from zero. While the extension is off, nothing is counted.
(() => {
    if (window !== window.top) return;

    const FLUSH_MS = 30000;
    const MOVE_GAP_MS = 100; // mouse samples further apart start a new movement
    const MAX_HESITATION_MS = 5000;
    const KEY_GAP_MS = 2000; // longer gaps are pauses, not typing rhythm
    const LONG_PAUSE_MS = 60000; // longer gaps mean the person stopped typing
    const SCROLL_GAP_MS = 150;
    const SCROLL_BACK_PX = 150; // scrolling up this far counts as going back
    const MIN_STREAK_MS = 1000;
    const IGNORED_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Tab', 'Escape', 'Fn', 'AltGraph']);
    const TEXT_INPUTS = new Set(['text', 'search', 'email', 'url', 'tel', 'number', '']);

    let paused = false;
    try {
        chrome.storage.local.get('paused').then((stored) => { paused = Boolean(stored.paused); }).catch(() => {});
        chrome.storage.onChanged.addListener((changes, area) => {
            if (area === 'local' && changes.paused) paused = Boolean(changes.paused.newValue);
        });
    } catch (err) {
        return; // The extension was reloaded; this copy is orphaned.
    }

    function fresh() {
        return {
            mouseDistance: 0, mouseTime: 0, mouseSteps: 0, mouseReversals: 0, clicks: 0,
            hesitationSum: 0, hesitationCount: 0,
            keys: 0, keyGapSum: 0, keyGapCount: 0, corrections: 0, longPauses: 0,
            scrollDistance: 0, scrollTime: 0, scrollBacks: 0,
            pages: 0, pageTimeSum: 0, focusStreaks: 0, focusSum: 0,
        };
    }
    let totals = fresh();
    const now = () => performance.now();

    // --- Mouse ---------------------------------------------------------------
    let lastMove = null;
    let lastVector = null;
    let lastMoveAt = 0;

    document.addEventListener('mousemove', (event) => {
        if (paused) return;
        const t = now();
        if (lastMove && t - lastMove.t < MOVE_GAP_MS) {
            const dx = event.clientX - lastMove.x;
            const dy = event.clientY - lastMove.y;
            const distance = Math.hypot(dx, dy);
            totals.mouseDistance += distance;
            totals.mouseTime += t - lastMove.t;
            totals.mouseSteps += 1;
            if (distance > 2) {
                if (lastVector && dx * lastVector.dx + dy * lastVector.dy < 0) totals.mouseReversals += 1;
                lastVector = { dx, dy };
            }
        } else {
            lastVector = null;
        }
        lastMove = { x: event.clientX, y: event.clientY, t };
        lastMoveAt = t;
    }, { capture: true, passive: true });

    document.addEventListener('mousedown', (event) => {
        if (paused || event.button !== 0) return;
        totals.clicks += 1;
        const waited = now() - lastMoveAt;
        if (lastMoveAt && waited <= MAX_HESITATION_MS) {
            totals.hesitationSum += waited;
            totals.hesitationCount += 1;
        }
    }, { capture: true, passive: true });

    // --- Typing (timing only) --------------------------------------------------
    let lastKeyAt = 0;

    function isTextBox(target) {
        if (!target || target.nodeType !== 1) return false;
        if (target.isContentEditable) return true;
        if (target.tagName === 'TEXTAREA') return true;
        if (target.tagName === 'INPUT') return TEXT_INPUTS.has((target.getAttribute('type') || '').toLowerCase());
        return false;
    }

    document.addEventListener('keydown', (event) => {
        if (paused || event.repeat || IGNORED_KEYS.has(event.key)) return;
        const target = event.composedPath ? event.composedPath()[0] : event.target;
        // Password boxes have type="password", which isTextBox already rejects.
        if (!isTextBox(target)) return;
        const t = now();
        totals.keys += 1;
        if (event.key === 'Backspace' || event.key === 'Delete') totals.corrections += 1;
        if (lastKeyAt) {
            const gap = t - lastKeyAt;
            if (gap < KEY_GAP_MS) {
                totals.keyGapSum += gap;
                totals.keyGapCount += 1;
            } else if (gap < LONG_PAUSE_MS) {
                totals.longPauses += 1;
            }
        }
        lastKeyAt = t;
    }, { capture: true, passive: true });

    // --- Scrolling ---------------------------------------------------------------
    const positions = new WeakMap();
    let lastScrollAt = 0;
    let upRun = 0;
    let countedRun = false;

    document.addEventListener('scroll', (event) => {
        if (paused) return;
        const element = event.target === document ? document.scrollingElement || document.documentElement : event.target;
        if (!element || typeof element.scrollTop !== 'number') return;
        const position = element.scrollTop;
        const previous = positions.has(element) ? positions.get(element) : position;
        positions.set(element, position);
        const delta = position - previous;
        if (Math.abs(delta) < 1) return;
        const t = now();
        totals.scrollDistance += Math.abs(delta);
        if (t - lastScrollAt < SCROLL_GAP_MS) totals.scrollTime += t - lastScrollAt;
        lastScrollAt = t;
        if (delta < 0) {
            upRun += -delta;
            if (upRun >= SCROLL_BACK_PX && !countedRun) {
                totals.scrollBacks += 1;
                countedRun = true;
            }
        } else {
            upRun = 0;
            countedRun = false;
        }
    }, { capture: true, passive: true });

    // --- Attention: how long the page stays in view --------------------------------
    let visibleSince = document.visibilityState === 'visible' ? now() : null;
    let pageVisible = 0;

    function endStreak() {
        if (visibleSince === null) return;
        const length = now() - visibleSince;
        visibleSince = null;
        if (paused || length < MIN_STREAK_MS) return;
        totals.focusStreaks += 1;
        totals.focusSum += length;
        pageVisible += length;
    }

    function flush() {
        const batch = totals;
        totals = fresh();
        if (paused || !Object.values(batch).some((value) => value > 0)) return;
        try {
            chrome.runtime.sendMessage({ type: 'behaviour', totals: batch }).catch(() => {});
        } catch (err) {
            // The extension was reloaded; this copy is orphaned.
        }
    }

    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') {
            visibleSince = now();
        } else {
            endStreak();
            flush();
        }
    });

    window.addEventListener('pagehide', () => {
        endStreak();
        if (!paused && pageVisible >= MIN_STREAK_MS) {
            totals.pages += 1;
            totals.pageTimeSum += pageVisible;
        }
        pageVisible = 0;
        flush();
    });

    // Coming back from the back/forward cache counts as a new visit.
    window.addEventListener('pageshow', (event) => {
        if (event.persisted && document.visibilityState === 'visible') visibleSince = now();
    });

    setInterval(flush, FLUSH_MS);
})();
