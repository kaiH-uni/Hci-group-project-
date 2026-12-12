import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    derive, dayKey, duration, shortDuration, emptyDay, emptyBehaviour, hasData, rawData, recentDayKeys,
} from '../src/derive.js';
import { categoryOf, FIELDS } from '../src/fields.js';

const NOW = new Date(2026, 11, 11, 15, 0);
const [TODAY, YESTERDAY] = recentDayKeys(NOW, 2);

function day(overrides = {}) {
    const base = emptyDay();
    return { ...base, ...overrides, behaviour: { ...base.behaviour, ...overrides.behaviour } };
}

function activeHours(map) {
    const active = new Array(24).fill(0);
    for (const [hour, seconds] of Object.entries(map)) active[hour] = seconds;
    return active;
}

const DEVICE = {
    os: 'Windows', screen: '1920×1080', pixelRatio: 1.25, cores: 8, memoryGB: 8,
    gpu: 'ANGLE (NVIDIA GeForce RTX 3060)', battery: { level: 45, charging: false },
    timeZone: 'Europe/London', language: 'en-GB', at: NOW.getTime(),
};

test('dayKey uses the local date', () => {
    assert.equal(dayKey(new Date(2026, 0, 5, 23, 59)), '2026-01-05');
});

test('every metric is present, and nothing recorded means nothing measured', () => {
    const d = derive({}, NOW);
    assert.deepEqual(Object.keys(d), FIELDS.map((field) => field.key));
    for (const entry of Object.values(d)) {
        assert.equal(entry.source, 'missing');
        assert.equal(entry.display, 'Not measured yet');
        assert.deepEqual(entry.lines, []);
    }
    assert.equal(hasData(d), false);
});

test('the device alone does not count as browsing data', () => {
    const d = derive({ device: DEVICE }, NOW);
    assert.equal(d.device.source, 'measured');
    assert.equal(hasData(d), false);
});

test('hours and late night', () => {
    const d = derive({
        days: {
            [TODAY]: day({ active: activeHours({ 10: 3600, 11: 3600 }) }),
            [YESTERDAY]: day({ active: activeHours({ 2: 1800, 20: 5400 }) }),
        },
    }, NOW);
    assert.equal(d.hours.display, '2 hours');
    assert.deepEqual(d.hours.lines, ['Daily time in Chrome: 2 hours']);
    assert.equal(d.lateNight.display, 'Yes');
    assert.deepEqual(d.lateNight.lines, ['Late-night use (midnight to 5 am): True, on 1 of 7 days']);
    assert.equal(hasData(d), true);
});

test('days outside the 7-day window are ignored', () => {
    const old = recentDayKeys(NOW, 10)[9];
    const d = derive({ days: { [old]: day({ active: activeHours({ 1: 3600 }) }) } }, NOW);
    assert.equal(d.hours.source, 'missing');
});

test('site type picks the category with most time', () => {
    const d = derive({ days: { [TODAY]: day({ domains: { 'www.amazon.co.uk': 600, 'www.reddit.com': 1200, 'example.org': 9000 } }) } }, NOW);
    assert.equal(d.siteType.display, 'Social');
});

test('pace needs enough minutes, then grades it', () => {
    const base = { active: activeHours({ 10: 3600 }) };
    assert.equal(derive({ days: { [TODAY]: day({ ...base, switches: 10, loads: 10 }) } }, NOW).pace.display, 'Deliberate');
    assert.equal(derive({ days: { [TODAY]: day({ ...base, switches: 40, loads: 10 }) } }, NOW).pace.display, 'Steady');
    assert.equal(derive({ days: { [TODAY]: day({ ...base, switches: 60, loads: 40 }) } }, NOW).pace.display, 'Rapid');
    assert.equal(derive({ days: { [TODAY]: day({ active: activeHours({ 10: 600 }), switches: 99 }) } }, NOW).pace.source, 'missing');
});

test('mouse: speed, pause before clicking and sharp turns', () => {
    const behaviour = { mouseDistance: 48000, mouseTime: 60000, mouseSteps: 1000, mouseReversals: 120, clicks: 40, hesitationSum: 24000, hesitationCount: 40 };
    const d = derive({ days: { [TODAY]: day({ behaviour }) } }, NOW);
    assert.equal(d.mouse.display, '800 px/s');
    assert.deepEqual(d.mouse.lines, [
        'Mouse speed: 800 pixels per second',
        'Pause before clicking: 0.60 seconds',
        'Sharp mouse direction changes: 12% of movements',
    ]);
    const few = derive({ days: { [TODAY]: day({ behaviour: { ...behaviour, hesitationCount: 2 } }) } }, NOW);
    assert.equal(few.mouse.lines.some((line) => line.startsWith('Pause')), false);
    assert.equal(derive({ days: { [TODAY]: day({ behaviour: { mouseTime: 1000, mouseSteps: 10 } }) } }, NOW).mouse.source, 'missing');
});

test('typing: rhythm, speed, corrections and pauses', () => {
    const behaviour = { keys: 200, keyGapSum: 36000, keyGapCount: 180, corrections: 16, longPauses: 3 };
    const d = derive({ days: { [TODAY]: day({ behaviour }) } }, NOW);
    assert.equal(d.typing.display, 'about 60 words a minute');
    assert.deepEqual(d.typing.lines, [
        'Gap between keystrokes: 200 ms',
        'Typing speed: about 60 words per minute',
        'Backspace or Delete: 8% of keystrokes',
        'Long pauses while typing (2 to 60 s): 1.5 per 100 keystrokes',
    ]);
    assert.equal(derive({ days: { [TODAY]: day({ behaviour: { keys: 20, keyGapCount: 19, keyGapSum: 3800 } }) } }, NOW).typing.source, 'missing');
});

test('scrolling: speed, scrolling back and time on a page', () => {
    const behaviour = { scrollDistance: 60000, scrollTime: 40000, scrollBacks: 10, pages: 5, pageTimeSum: 500000 };
    const d = derive({ days: { [TODAY]: day({ behaviour }) } }, NOW);
    assert.deepEqual(d.scrolling.lines, [
        'Scroll speed: 1500 pixels per second',
        'Scrolling back up: 2.0 times per page',
        'Time on a page before leaving: 1 min 40 s',
    ]);
});

test('attention: time on a tab and switches per hour', () => {
    const behaviour = { focusStreaks: 10, focusSum: 1300000 };
    const d = derive({ days: { [TODAY]: day({ behaviour, active: activeHours({ 10: 3600, 11: 3600 }), switches: 28 }) } }, NOW);
    assert.equal(d.attention.display, '2 min 10 s');
    assert.deepEqual(d.attention.lines, ['Time on a tab before switching away: 2 min 10 s', 'Tab switches: 14 per hour of use']);
});

test('behaviour totals add up across days', () => {
    const half = { keys: 100, keyGapSum: 18000, keyGapCount: 90 };
    const d = derive({ days: { [TODAY]: day({ behaviour: half }), [YESTERDAY]: day({ behaviour: half }) } }, NOW);
    assert.equal(d.typing.lines[0], 'Gap between keystrokes: 200 ms');
});

test('device lines', () => {
    const d = derive({ device: DEVICE }, NOW);
    assert.equal(d.device.display, 'Windows');
    assert.deepEqual(d.device.lines, [
        'Operating system: Windows',
        'Screen: 1920×1080 at 1.25x scaling',
        'Processor cores: 8',
        'Memory: 8 GB or more',
        'Graphics card: ANGLE (NVIDIA GeForce RTX 3060)',
        'Battery: 45%, not charging',
        'Time zone: Europe/London',
        'Language: en-GB',
    ]);
});

test('raw data lists the records behind each metric', () => {
    const state = {
        device: DEVICE,
        days: {
            [TODAY]: day({
                active: activeHours({ 1: 1200, 14: 3600 }),
                switches: 5,
                loads: 7,
                domains: { 'www.amazon.com': 3000, 'docs.example': 600 },
                behaviour: {
                    mouseDistance: 48000, mouseTime: 80000, mouseSteps: 900, clicks: 132,
                    keys: 1240, corrections: 96, longPauses: 5,
                    scrollDistance: 182000, scrollBacks: 22, pages: 41,
                    focusStreaks: 38, focusSum: 4940000,
                },
            }),
        },
    };
    const raw = rawData(state, NOW);
    assert.deepEqual(raw.hours, ['Fri 11 Dec: 1 h 20 min']);
    assert.deepEqual(raw.lateNight, ['Fri 11 Dec: 1 am (20 min)']);
    assert.deepEqual(raw.siteType, ['www.amazon.com: 50 min, Shopping', 'docs.example: 10 min, no category']);
    assert.deepEqual(raw.pace, ['Fri 11 Dec: 5 tab switches, 7 page loads, 1 h 20 min of use']);
    assert.deepEqual(raw.mouse, ['Fri 11 Dec: moved 48,000 px in 1 min 20 s of movement, 132 clicks']);
    assert.deepEqual(raw.typing, ['Fri 11 Dec: 1,240 keystrokes, 96 Backspace or Delete, 5 long pauses']);
    assert.deepEqual(raw.scrolling, ['Fri 11 Dec: scrolled 182,000 px, back up 22 times, 41 pages read']);
    assert.deepEqual(raw.attention, ['Fri 11 Dec: 38 stretches on a tab, average 2 min 10 s, 5 tab switches']);
    assert.equal(raw.device[0], 'Operating system: Windows');
    assert.match(raw.device.at(-1), /^Read on: 11 Dec/);
});

test('raw data is empty when nothing was recorded', () => {
    const raw = rawData({}, NOW);
    for (const field of FIELDS) assert.deepEqual(raw[field.key], [], field.key);
});

test('durations read naturally', () => {
    assert.equal(duration(20), 'under 1 min');
    assert.equal(duration(2700), '45 min');
    assert.equal(duration(12600), '3 h 30 min');
    assert.equal(shortDuration(38), '38 s');
    assert.equal(shortDuration(130), '2 min 10 s');
    assert.equal(shortDuration(120), '2 min');
});

test('emptyBehaviour has only zeros', () => {
    assert.ok(Object.values(emptyBehaviour()).every((value) => value === 0));
});

test('site categories', () => {
    assert.equal(categoryOf('www.amazon.de'), 'Shopping');
    assert.equal(categoryOf('x.com'), 'Social');
    assert.equal(categoryOf('netflix.com'), null);
    assert.equal(categoryOf('en.wikipedia.org'), 'News');
});
