// The panel: an on/off switch and the report. The report is made by
// Gemini Nano from the measured values as soon as the panel opens, and kept
// until the values change, so reopening the panel shows it at once.

import { derive, hasData, rawData } from './src/derive.js';
import { readDevice } from './src/device.js';
import { FIELDS } from './src/fields.js';
import { buildPrompt, infer, modelStatus } from './src/model.js';

const power = document.getElementById('power');
const powerText = document.getElementById('powerText');
const offNote = document.getElementById('offNote');
const statusLine = document.getElementById('status');
const reportBody = document.getElementById('reportBody');
const reportMeta = document.getElementById('reportMeta');

let running = false;

function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = String(text);
    return node;
}

function button(text, onClick) {
    const node = el('button', 'action', text);
    node.type = 'button';
    node.addEventListener('click', onClick);
    return node;
}

// --- On / off --------------------------------------------------------------

function showPower(on) {
    power.setAttribute('aria-checked', String(on));
    powerText.textContent = on ? 'On' : 'Off';
    offNote.hidden = on;
}

power.addEventListener('click', async () => {
    const on = power.getAttribute('aria-checked') !== 'true';
    showPower(on);
    await chrome.storage.local.set({ paused: !on });
});

// --- Report ----------------------------------------------------------------

function describeConfidence(pct) {
    if (pct >= 70) return { level: 'high', word: 'very likely' };
    if (pct >= 40) return { level: 'med', word: 'plausible' };
    return { level: 'low', word: 'a long shot' };
}

function makeItem(item) {
    const pct = item.confidence;
    const { level, word } = describeConfidence(pct);
    const li = el('li', 'inference');
    li.dataset.level = level;

    const head = el('div', 'inference-head');
    head.append(el('span', 'inference-title', item.info), el('span', 'inference-pct', `${pct}%`));

    const scale = el('div', 'inference-scale');
    const meter = el('div', 'meter');
    meter.setAttribute('role', 'meter');
    meter.setAttribute('aria-valuemin', '0');
    meter.setAttribute('aria-valuemax', '100');
    meter.setAttribute('aria-valuenow', String(pct));
    meter.setAttribute('aria-label', 'How sure the guess is');
    const fill = el('div', 'meter-fill');
    fill.style.width = `${pct}%`;
    meter.append(fill);
    scale.append(meter, el('span', 'inference-word', word));

    const evidence = el('p', 'inference-evidence');
    evidence.append(el('span', '', 'based on: '), item.evidence);
    li.append(head, scale, evidence);
    return li;
}

function showReport(report) {
    const when = new Date(report.at);
    reportMeta.textContent = when.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
    const list = el('ol', 'inferences');
    list.setAttribute('aria-label', 'What could be guessed');
    list.append(...report.result.key_info.map(makeItem));
    reportBody.replaceChildren(el('p', 'stamp', 'Guesses, not facts'), el('p', 'summary', report.result.conclusion), list);
}

function showMessage(title, detail, ...extra) {
    reportMeta.textContent = '';
    const box = el('div', 'message');
    box.append(el('p', 'message-title', title));
    if (detail) box.append(el('p', 'message-detail', detail));
    box.append(...extra);
    reportBody.replaceChildren(box);
}

function showWorking(text) {
    const line = el('p', 'typing', text);
    line.append(el('span', 'caret'));
    statusLine.replaceChildren(line);
}

const STAGES = {
    downloading: (fraction) => `Downloading Gemini Nano: ${Math.round(fraction * 100)}%`,
    preparing: () => 'Download complete. Preparing Gemini Nano (the first time can take a few minutes)',
    thinking: () => 'Gemini Nano is reading your data',
};

async function generate(prompt, cached) {
    if (running) return;
    running = true;
    showWorking(cached ? 'Updating with the latest data' : 'Starting Gemini Nano');
    try {
        const result = await infer(prompt, (stage, fraction) => showWorking(STAGES[stage](fraction)));
        const report = { prompt, result, at: Date.now() };
        await chrome.storage.local.set({ lastReport: report });
        statusLine.replaceChildren();
        showReport(report);
    } catch (err) {
        console.error(err);
        statusLine.replaceChildren();
        const retry = button('Try again', () => generate(prompt, cached));
        if (cached) {
            statusLine.append(el('span', '', `Could not update the report (${err.message || err}). This is the last one. `), retry);
        } else {
            showMessage('Gemini Nano could not make a report this time.', err.message || String(err), retry);
        }
    } finally {
        running = false;
    }
}

// The tracker reads the device each time the panel opens while it is on.
async function recordDevice() {
    try {
        await chrome.storage.local.set({ device: await readDevice() });
    } catch (err) {
        console.error('Inference Mirror: could not read the device', err);
    }
}

async function refresh() {
    let state = await chrome.storage.local.get(['days', 'paused', 'lastReport', 'device']);
    showPower(!state.paused);
    if (!state.paused) {
        await recordDevice();
        state = await chrome.storage.local.get(['days', 'paused', 'lastReport', 'device']);
    }

    const derived = derive(state);
    const cached = state.lastReport && state.lastReport.result ? state.lastReport : null;
    if (cached) showReport(cached);

    if (!hasData(derived)) {
        if (!cached) {
            showMessage(
                'Nothing observed yet.',
                'Leave the extension on and browse as usual. It counts your time in Chrome each minute and measures how you move the mouse, type and scroll on web pages.',
            );
        }
        return;
    }

    const prompt = buildPrompt(derived);
    if (cached && cached.prompt === prompt) return;

    const status = await modelStatus();
    if (status === 'available') {
        generate(prompt, cached);
    } else if (status === 'downloadable' || status === 'downloading') {
        // Chrome only starts or joins the download right after a click.
        const start = button('Download Gemini Nano', () => generate(prompt, cached));
        showMessage(
            'Chrome\'s built-in AI needs a one-time download.',
            'Gemini Nano is downloaded by Chrome and runs on this computer. It needs an unmetered connection and plenty of free disk space.',
            start,
        );
    } else if (!cached) {
        showMessage(
            'Chrome\'s built-in AI is not available here.',
            'This needs Chrome 138 or newer on Windows, macOS, Linux or a Chromebook Plus, with enough free disk space and memory for Gemini Nano. chrome://on-device-internals shows what Chrome thinks of this computer.',
        );
    }
}

// --- Collected data --------------------------------------------------------

const dataToggle = document.getElementById('dataToggle');
const dataSection = document.getElementById('dataSection');
const metricsList = document.getElementById('metrics');

async function renderCollected() {
    const state = await chrome.storage.local.get(['days', 'device']);
    const derived = derive(state);
    const raw = rawData(state);
    metricsList.replaceChildren(...FIELDS.map((field) => {
        const entry = derived[field.key];
        const li = el('li', 'metric');
        li.append(el('h3', 'metric-title', field.label));

        const summary = el('p', 'metric-summary');
        summary.append(el('strong', '', entry.display), `. ${entry.summary}`);
        li.append(summary);

        const details = el('details', 'metric-raw');
        details.append(el('summary', '', 'Raw data'));
        const lines = raw[field.key] || [];
        if (lines.length) {
            const list = el('ul');
            list.append(...lines.map((line) => el('li', '', line)));
            details.append(list);
        } else {
            details.append(el('p', 'metric-empty', 'Nothing recorded yet.'));
        }
        li.append(details);
        return li;
    }));
}

dataToggle.addEventListener('click', async () => {
    const open = dataSection.hidden;
    if (open) await renderCollected();
    dataSection.hidden = !open;
    dataToggle.setAttribute('aria-expanded', String(open));
    dataToggle.textContent = open ? 'Hide collected data' : 'Show collected data';
});

chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && (changes.days || changes.device) && !dataSection.hidden) renderCollected();
});

document.getElementById('clearButton').addEventListener('click', async () => {
    if (!window.confirm('Delete everything the extension has collected?')) return;
    await chrome.runtime.sendMessage({ type: 'clear' });
    reportBody.replaceChildren();
    if (!dataSection.hidden) renderCollected();
    refresh();
});

refresh();
