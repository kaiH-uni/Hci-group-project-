// Background worker: measures active time, browsing pace and time per site,
// and adds up the behaviour totals sent by the page script. All data stays
// in chrome.storage.local on this computer. Nothing is recorded while the
// extension is switched off.

import { KEEP_DAYS } from './fields.js';
import { BEHAVIOUR_KEYS, dayKey, emptyBehaviour, emptyDay, recentDayKeys } from './derive.js';

const TICK_MINUTES = 1;
const IDLE_SECONDS = 60;

// Every change to `days` goes through this queue, so two updates never
// read the same old copy and overwrite each other.
let queue = Promise.resolve();
function updateDays(change) {
    queue = queue
        .then(async () => {
            const { days = {}, paused = false } = await chrome.storage.local.get(['days', 'paused']);
            if (paused) return;
            const key = dayKey(new Date());
            days[key] = { ...emptyDay(), ...days[key] };
            days[key].behaviour = { ...emptyBehaviour(), ...days[key].behaviour };
            change(days[key], days);
            await chrome.storage.local.set({ days });
        })
        .catch((err) => console.error('Inference Mirror: could not save', err));
    return queue;
}

function webHost(url) {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.hostname : null;
    } catch (err) {
        return null;
    }
}

function prune(days) {
    const keep = new Set(recentDayKeys(new Date(), KEEP_DAYS));
    for (const key of Object.keys(days)) if (!keep.has(key)) delete days[key];
}

// --- Active time -----------------------------------------------------------

async function ensureAlarm() {
    if (!(await chrome.alarms.get('tick'))) {
        await chrome.alarms.create('tick', { periodInMinutes: TICK_MINUTES });
    }
}

chrome.runtime.onInstalled.addListener(async () => {
    await ensureAlarm();
    const { startedAt } = await chrome.storage.local.get('startedAt');
    if (!startedAt) await chrome.storage.local.set({ startedAt: Date.now() });
});
chrome.runtime.onStartup.addListener(ensureAlarm);

chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name !== 'tick') return;
    const state = await chrome.idle.queryState(IDLE_SECONDS);
    if (state !== 'active') return;
    const win = await chrome.windows.getLastFocused().catch(() => null);
    if (!win || !win.focused || win.incognito) return;
    const [tab] = await chrome.tabs.query({ active: true, windowId: win.id });
    const host = tab && webHost(tab.url);
    const hour = new Date().getHours();
    await updateDays((day, days) => {
        day.active[hour] += TICK_MINUTES * 60;
        if (host) day.domains[host] = (day.domains[host] || 0) + TICK_MINUTES * 60;
        prune(days);
    });
});

// --- Browsing pace ---------------------------------------------------------

chrome.tabs.onActivated.addListener(() => {
    updateDays((day) => { day.switches += 1; });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
    if (changeInfo.status === 'complete' && tab.active && !tab.incognito && webHost(tab.url)) {
        updateDays((day) => { day.loads += 1; });
    }
});

// --- Messages --------------------------------------------------------------

// Largest believable totals for one batch; a batch with anything bigger is
// dropped. Time in view can be long, as it is sent when the tab is hidden.
const BATCH_LIMIT_MS = 24 * 60 * 60 * 1000;
const BATCH_LIMIT_OTHER = 10000000;

function recordBehaviour(message, sender) {
    if (!sender.tab || sender.tab.incognito || !webHost(sender.tab.url)) return;
    const totals = message.totals || {};
    const clean = {};
    for (const key of BEHAVIOUR_KEYS) {
        const value = Number(totals[key]);
        const limit = /Time|Sum/.test(key) ? BATCH_LIMIT_MS : BATCH_LIMIT_OTHER;
        if (!Number.isFinite(value) || value < 0 || value > limit) return;
        clean[key] = value;
    }
    updateDays((day) => {
        for (const key of BEHAVIOUR_KEYS) day.behaviour[key] += clean[key];
    });
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message.type !== 'string') return false;

    if (message.type === 'behaviour') {
        recordBehaviour(message, sender);
        return false;
    }

    // The remaining messages are accepted only from the extension's own pages.
    if (sender.id !== chrome.runtime.id || !String(sender.url || '').startsWith(chrome.runtime.getURL(''))) return false;

    if (message.type === 'clear') {
        queue = queue.then(() => chrome.storage.local.remove(['days', 'lastReport', 'device']))
            .then(() => chrome.storage.local.set({ startedAt: Date.now() }));
        queue.then(() => sendResponse({ ok: true }));
        return true;
    }

    return false;
});
