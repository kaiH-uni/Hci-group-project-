// Turns what the extension has recorded into the 9 metrics. Each metric has:
//   source:  'measured' or 'missing'
//   display: the value in a few words, shown in bold in the panel
//   summary: how it was worked out
//   lines:   what the model is told (empty when missing)
// rawData() lists the records behind each metric. Pure functions: no
// chrome.* calls, so Node can test them.
//
// Stored state (chrome.storage.local):
//   days:   { 'YYYY-MM-DD': Day }
//   device: snapshot from device.js readDevice()
// Day:
//   active:    [24 numbers]  seconds Chrome was in front and in use, per hour
//   switches:  number        tab switches
//   loads:     number        pages loaded in the front tab
//   domains:   { host: seconds }
//   behaviour: totals from the page script (see emptyBehaviour)

import {
    WINDOW_DAYS, MIN_MINUTES_FOR_PACE, PACE_STEADY_FROM, PACE_RAPID_FROM, SITE_TYPES,
    MIN_MOUSE_MS, MIN_MOUSE_STEPS, MIN_HESITATIONS, MIN_KEYSTROKES, MIN_SCROLL_PX, MIN_FOCUS_STREAKS,
    categoryOf,
} from './fields.js';
import { deviceLines, deviceSummary } from './device.js';

export function dayKey(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

// Keys of the last `count` days, today first.
export function recentDayKeys(now, count) {
    const keys = [];
    for (let i = 0; i < count; i += 1) {
        keys.push(dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)));
    }
    return keys;
}

// Totals sent by the page script. Times are milliseconds, distances CSS pixels.
export function emptyBehaviour() {
    return {
        mouseDistance: 0, // pixels moved
        mouseTime: 0, // time spent moving
        mouseSteps: 0, // movement samples
        mouseReversals: 0, // samples that turned back on the previous direction
        clicks: 0,
        hesitationSum: 0, // time between the pointer stopping and the click
        hesitationCount: 0,
        keys: 0, // keystrokes (timing only, never which key)
        keyGapSum: 0, // gaps under 2 s between keystrokes
        keyGapCount: 0,
        corrections: 0, // Backspace and Delete
        longPauses: 0, // gaps of 2 to 60 s while typing
        scrollDistance: 0,
        scrollTime: 0,
        scrollBacks: 0, // times the reader scrolled back up
        pages: 0, // page visits that ended
        pageTimeSum: 0, // time each of those pages was visible
        focusStreaks: 0, // stretches a tab stayed visible
        focusSum: 0,
    };
}

export const BEHAVIOUR_KEYS = Object.keys(emptyBehaviour());

export function emptyDay() {
    return { active: new Array(24).fill(0), switches: 0, loads: 0, domains: {}, behaviour: emptyBehaviour() };
}

function sum(numbers) {
    return numbers.reduce((total, n) => total + n, 0);
}

function number(n, digits = 0) {
    return n.toLocaleString('en-GB', { maximumFractionDigits: digits, minimumFractionDigits: digits });
}

// Minutes and hours, for time in use.
export function duration(seconds) {
    const minutes = Math.round(seconds / 60);
    if (minutes < 1) return 'under 1 min';
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    if (h === 0) return `${m} min`;
    return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

// Seconds and minutes, for short stretches.
export function shortDuration(seconds) {
    const s = Math.round(seconds);
    if (s < 60) return `${s} s`;
    if (s < 3600) return s % 60 === 0 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 60)} min ${s % 60} s`;
    return duration(s);
}

function missing(summary) {
    return { source: 'missing', display: 'Not measured yet', summary, lines: [] };
}

function totals(days) {
    const total = emptyBehaviour();
    for (const day of days) {
        for (const key of BEHAVIOUR_KEYS) total[key] += day.behaviour?.[key] || 0;
    }
    return total;
}

export function derive(state, now = new Date()) {
    const keys = recentDayKeys(now, WINDOW_DAYS);
    const days = keys.map((key) => state.days?.[key]).filter(Boolean);
    const result = {};

    // Hours a day: average over days with any activity.
    const activeDays = days.map((day) => sum(day.active || [])).filter((seconds) => seconds > 0);
    const activeSeconds = sum(activeDays);
    if (activeDays.length === 0) {
        result.hours = missing('Leave the extension on while you browse. Time is counted each minute.');
        result.lateNight = missing('Needs some time in Chrome first.');
    } else {
        const hours = Math.round((activeSeconds / activeDays.length / 3600) * 10) / 10;
        const dayWord = activeDays.length === 1 ? 'day' : 'days';
        result.hours = {
            source: 'measured',
            display: `${hours} hours`,
            summary: `Average over ${activeDays.length} ${dayWord} of use. Counts only time Chrome was in front and in use.`,
            lines: [`Daily time in Chrome: ${hours} hours`],
        };
        const lateDays = days.filter((day) => (day.active || []).slice(0, 5).some((seconds) => seconds > 0)).length;
        result.lateNight = {
            source: 'measured',
            display: lateDays > 0 ? 'Yes' : 'No',
            summary: lateDays > 0
                ? `Active between midnight and 5 am on ${lateDays} of the last ${WINDOW_DAYS} days.`
                : `No activity between midnight and 5 am in the last ${WINDOW_DAYS} days.`,
            lines: [`Late-night use (midnight to 5 am): ${lateDays > 0 ? `True, on ${lateDays} of ${WINDOW_DAYS} days` : 'False'}`],
        };
    }

    // What you mostly do online: the category with the most time.
    const byType = Object.fromEntries(SITE_TYPES.map((type) => [type, 0]));
    for (const day of days) {
        for (const [host, seconds] of Object.entries(day.domains || {})) {
            const type = categoryOf(host);
            if (type) byType[type] += seconds;
        }
    }
    const top = SITE_TYPES.slice().sort((a, b) => byType[b] - byType[a])[0];
    if (byType[top] > 0) {
        const breakdown = SITE_TYPES.map((type) => `${type} ${(byType[type] / 3600).toFixed(1)} h`).join(', ');
        result.siteType = {
            source: 'measured',
            display: top,
            summary: `Time on known sites: ${breakdown}.`,
            lines: [`Main type of site: ${top} (${breakdown})`],
        };
    } else {
        result.siteType = missing('None of the sites visited so far are on the shopping, social or news lists.');
    }

    // How you browse: tab switches and page loads per active minute.
    const minutes = activeSeconds / 60;
    const switches = sum(days.map((day) => day.switches || 0));
    const actions = switches + sum(days.map((day) => day.loads || 0));
    if (minutes < MIN_MINUTES_FOR_PACE) {
        result.pace = missing(`Needs at least ${MIN_MINUTES_FOR_PACE} minutes of browsing (${Math.floor(minutes)} so far).`);
    } else {
        const rate = actions / minutes;
        let pace = 'Deliberate';
        if (rate >= PACE_RAPID_FROM) pace = 'Rapid';
        else if (rate >= PACE_STEADY_FROM) pace = 'Steady';
        result.pace = {
            source: 'measured',
            display: pace,
            summary: `${rate.toFixed(2)} tab switches and page loads per minute of use.`,
            lines: [`Browsing pace: ${pace} (${rate.toFixed(2)} tab switches and page loads per minute)`],
        };
    }

    const b = totals(days);

    // Mouse.
    if (b.mouseTime < MIN_MOUSE_MS || b.mouseSteps < MIN_MOUSE_STEPS) {
        result.mouse = missing('Needs a little more mouse movement on web pages.');
    } else {
        const speed = Math.round(b.mouseDistance / (b.mouseTime / 1000));
        const turns = Math.round((b.mouseReversals / b.mouseSteps) * 100);
        const lines = [`Mouse speed: ${speed} pixels per second`];
        const parts = ['Average speed while moving'];
        if (b.hesitationCount >= MIN_HESITATIONS) {
            const pause = (b.hesitationSum / b.hesitationCount / 1000).toFixed(2);
            lines.push(`Pause before clicking: ${pause} seconds`);
            parts.push(`pauses ${pause} s before clicking`);
        }
        lines.push(`Sharp mouse direction changes: ${turns}% of movements`);
        parts.push(`${turns}% of movements turn back sharply`);
        result.mouse = { source: 'measured', display: `${number(speed)} px/s`, summary: `${parts.join('; ')}.`, lines };
    }

    // Typing.
    if (b.keys < MIN_KEYSTROKES || b.keyGapCount === 0) {
        result.typing = missing(`Needs at least ${MIN_KEYSTROKES} keystrokes in text boxes (${b.keys} so far). Password boxes are never measured.`);
    } else {
        const gap = Math.round(b.keyGapSum / b.keyGapCount);
        const wpm = Math.round(60000 / gap / 5);
        const fixes = Math.round((b.corrections / b.keys) * 100);
        const pauses = ((b.longPauses / b.keys) * 100).toFixed(1);
        result.typing = {
            source: 'measured',
            display: `about ${wpm} words a minute`,
            summary: `${gap} ms between keys; Backspace or Delete on ${fixes}% of keystrokes; ${pauses} long pauses per 100 keystrokes.`,
            lines: [
                `Gap between keystrokes: ${gap} ms`,
                `Typing speed: about ${wpm} words per minute`,
                `Backspace or Delete: ${fixes}% of keystrokes`,
                `Long pauses while typing (2 to 60 s): ${pauses} per 100 keystrokes`,
            ],
        };
    }

    // Scrolling and reading.
    if (b.scrollDistance < MIN_SCROLL_PX || b.scrollTime <= 0) {
        result.scrolling = missing('Needs a little more scrolling on web pages.');
    } else {
        const speed = Math.round(b.scrollDistance / (b.scrollTime / 1000));
        const lines = [`Scroll speed: ${speed} pixels per second`];
        const parts = ['Average speed while scrolling'];
        if (b.pages > 0) {
            const backs = (b.scrollBacks / b.pages).toFixed(1);
            const onPage = shortDuration(b.pageTimeSum / b.pages / 1000);
            lines.push(`Scrolling back up: ${backs} times per page`, `Time on a page before leaving: ${onPage}`);
            parts.push(`scrolls back up ${backs} times per page`, `${onPage} on a page before leaving`);
        }
        result.scrolling = { source: 'measured', display: `${number(speed)} px/s`, summary: `${parts.join('; ')}.`, lines };
    }

    // Attention.
    if (b.focusStreaks < MIN_FOCUS_STREAKS) {
        result.attention = missing('Needs a few more visits to web pages.');
    } else {
        const streak = shortDuration(b.focusSum / b.focusStreaks / 1000);
        const lines = [`Time on a tab before switching away: ${streak}`];
        let summary = `Stays on a tab ${streak} on average before switching away or leaving.`;
        if (activeSeconds > 0) {
            const perHour = Math.round(switches / (activeSeconds / 3600));
            lines.push(`Tab switches: ${perHour} per hour of use`);
            summary += ` ${perHour} tab switches per hour of use.`;
        }
        result.attention = { source: 'measured', display: streak, summary, lines };
    }

    // Device fingerprint.
    const device = deviceLines(state.device);
    result.device = device.length
        ? { source: 'measured', display: state.device.os || 'Read', summary: `${deviceSummary(state.device)}.`, lines: device }
        : missing('Read the next time the panel is opened while the extension is on.');

    return result;
}

// True once anything has been recorded from browsing. The device alone
// does not count, as it is read from the panel rather than from browsing.
export function hasData(derived) {
    return Object.entries(derived).some(([key, entry]) => key !== 'device' && entry.source === 'measured');
}

// --- Raw data ----------------------------------------------------------------

export const MAX_RAW_LINES = 50;

function dayLabel(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
}

function hourLabel(hour) {
    if (hour === 0) return '12 am';
    if (hour < 12) return `${hour} am`;
    if (hour === 12) return '12 pm';
    return `${hour - 12} pm`;
}

function capped(lines) {
    if (lines.length <= MAX_RAW_LINES) return lines;
    return [...lines.slice(0, MAX_RAW_LINES), `…and ${lines.length - MAX_RAW_LINES} more`];
}

export function rawData(state, now = new Date()) {
    const present = recentDayKeys(now, WINDOW_DAYS).filter((key) => state.days?.[key]);
    const days = present.map((key) => state.days[key]);
    const perDay = (line) => present.map((key) => line(state.days[key], dayLabel(key))).filter(Boolean);
    const raw = {};

    raw.hours = perDay((day, label) => {
        const seconds = sum(day.active || []);
        return seconds > 0 ? `${label}: ${duration(seconds)}` : null;
    });

    raw.lateNight = perDay((day, label) => {
        const hours = (day.active || []).slice(0, 5).map((s, h) => [h, s]).filter(([, s]) => s > 0);
        return hours.length ? `${label}: ${hours.map(([h, s]) => `${hourLabel(h)} (${duration(s)})`).join(', ')}` : null;
    });

    const perSite = {};
    for (const day of days) {
        for (const [host, seconds] of Object.entries(day.domains || {})) perSite[host] = (perSite[host] || 0) + seconds;
    }
    raw.siteType = capped(Object.entries(perSite)
        .sort((a, b) => b[1] - a[1])
        .map(([host, seconds]) => `${host}: ${duration(seconds)}, ${categoryOf(host) || 'no category'}`));

    raw.pace = perDay((day, label) => {
        const seconds = sum(day.active || []);
        if (!seconds && !day.switches && !day.loads) return null;
        return `${label}: ${day.switches || 0} tab switches, ${day.loads || 0} page loads, ${duration(seconds)} of use`;
    });

    raw.mouse = perDay((day, label) => {
        const b = day.behaviour || {};
        if (!b.mouseSteps && !b.clicks) return null;
        return `${label}: moved ${number(b.mouseDistance || 0)} px in ${shortDuration((b.mouseTime || 0) / 1000)} of movement, ${number(b.clicks || 0)} clicks`;
    });

    raw.typing = perDay((day, label) => {
        const b = day.behaviour || {};
        if (!b.keys) return null;
        return `${label}: ${number(b.keys)} keystrokes, ${number(b.corrections || 0)} Backspace or Delete, ${number(b.longPauses || 0)} long pauses`;
    });

    raw.scrolling = perDay((day, label) => {
        const b = day.behaviour || {};
        if (!b.scrollDistance && !b.pages) return null;
        return `${label}: scrolled ${number(b.scrollDistance || 0)} px, back up ${number(b.scrollBacks || 0)} times, ${number(b.pages || 0)} pages read`;
    });

    raw.attention = perDay((day, label) => {
        const b = day.behaviour || {};
        if (!b.focusStreaks) return null;
        return `${label}: ${number(b.focusStreaks)} stretches on a tab, average ${shortDuration(b.focusSum / b.focusStreaks / 1000)}, ${day.switches || 0} tab switches`;
    });

    raw.device = state.device
        ? [...deviceLines(state.device), `Read on: ${new Date(state.device.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}`]
        : [];

    return raw;
}
