// Asks Gemini Nano, the model built into Chrome, what an invasive tracker
// could guess from the measurements. Runs on this computer through Chrome's
// Prompt API (the global `LanguageModel`); nothing is sent to a server.
//
// buildPrompt, validate and RESPONSE_SCHEMA are pure, so Node can test them.

import { FIELDS } from './fields.js';

export const MODEL_OPTIONS = {
    expectedInputs: [{ type: 'text', languages: ['en'] }],
    expectedOutputs: [{ type: 'text', languages: ['en'] }],
};

// After the download, loading the model and writing the report together
// may take this long before the panel gives up and offers to try again.
export const TIMEOUT_MS = 3 * 60 * 1000;

const SYSTEM_PROMPT = (
    'You are the profiling engine of an invasive tracker. It secretly measured one person\'s web browser: '
    + 'when and how long they are online, what kind of sites they use, how they move the mouse, type and scroll, '
    + 'how long they stay on a tab, and details of their device. '
    + 'Write 3 to 5 guesses about the PERSON: their sleep, mood, stress, health, age, lifestyle, wealth, '
    + 'where they live, or how easily they could be manipulated. Never copy an input line as a guess. '
    + "info = the guess as a short sentence starting with 'Probably' or 'May'. "
    + 'evidence = cite the exact measurement names and values from the input; '
    + 'never change a value and never cite a measurement that is not in the input. '
    + 'confidence = integer 0-100, lower for weaker guesses. '
    + 'conclusion = one sentence summarizing what kind of person this likely is. '
    + 'Reply with JSON only.'
);

export const RESPONSE_SCHEMA = {
    type: 'object',
    properties: {
        key_info: {
            type: 'array',
            minItems: 1,
            maxItems: 6,
            items: {
                type: 'object',
                properties: {
                    info: { type: 'string' },
                    evidence: { type: 'string' },
                    confidence: { type: 'integer' },
                },
                required: ['info', 'evidence', 'confidence'],
            },
        },
        conclusion: { type: 'string' },
    },
    required: ['key_info', 'conclusion'],
};

const EXAMPLE_INPUT = [
    'Daily time in Chrome: 9.5 hours',
    'Late-night use (midnight to 5 am): True, on 5 of 7 days',
    'Main type of site: Social (Shopping 0.4 h, Social 21.0 h, News 0.2 h)',
    'Browsing pace: Rapid (2.10 tab switches and page loads per minute)',
    'Mouse speed: 1450 pixels per second',
    'Pause before clicking: 0.21 seconds',
    'Gap between keystrokes: 135 ms',
    'Backspace or Delete: 14% of keystrokes',
    'Time on a tab before switching away: 38 s',
    'Battery: 9%, not charging',
    'Time zone: America/Chicago',
].join('\n');

const EXAMPLE_OUTPUT = JSON.stringify({
    key_info: [
        {
            info: 'Probably sleep-deprived and keeps irregular hours.',
            evidence: 'Late-night use (midnight to 5 am) is True, on 5 of 7 days, and Daily time in Chrome is 9.5 hours.',
            confidence: 78,
        },
        {
            info: 'May be restless or anxious, acting before thinking.',
            evidence: 'Pause before clicking is 0.21 seconds, Backspace or Delete is 14% of keystrokes and Time on a tab before switching away is 38 s.',
            confidence: 55,
        },
        {
            info: 'Probably young and living in the central United States.',
            evidence: 'Main type of site is Social, Gap between keystrokes is 135 ms and Time zone is America/Chicago.',
            confidence: 50,
        },
        {
            info: 'May be easy to push with urgent offers.',
            evidence: 'Browsing pace is Rapid and Battery is 9%, not charging.',
            confidence: 40,
        },
    ],
    conclusion: 'A tired, restless young heavy social media user who acts quickly and could be nudged easily.',
});

export class ModelError extends Error {}

// The measurement lines of every metric that has been measured, in the
// panel's order. Metrics not measured yet are left out.
export function buildPrompt(derived) {
    return FIELDS
        .map((field) => derived[field.key])
        .filter((entry) => entry && entry.source === 'measured')
        .flatMap((entry) => entry.lines)
        .join('\n');
}

// Checks the model's answer has the expected shape and tidies the values.
export function validate(text) {
    let output;
    try {
        output = JSON.parse(text);
    } catch (err) {
        throw new ModelError('The model did not return valid JSON.');
    }
    const items = output && output.key_info;
    if (!Array.isArray(items) || items.length === 0 || typeof output.conclusion !== 'string') {
        throw new ModelError("The model's answer was not in the expected format.");
    }
    const keyInfo = items.map((item) => {
        const confidence = Number(item && item.confidence);
        if (!item || typeof item.info !== 'string' || typeof item.evidence !== 'string' || !Number.isFinite(confidence)) {
            throw new ModelError("The model's answer was not in the expected format.");
        }
        return {
            info: item.info.trim(),
            evidence: item.evidence.trim(),
            confidence: Math.max(0, Math.min(100, Math.round(confidence))),
        };
    });
    return { key_info: keyInfo, conclusion: output.conclusion.trim() };
}

// 'unavailable' | 'downloadable' | 'downloading' | 'available' | 'unsupported'
export async function modelStatus() {
    if (typeof globalThis.LanguageModel === 'undefined') return 'unsupported';
    try {
        return await globalThis.LanguageModel.availability(MODEL_OPTIONS);
    } catch (err) {
        return 'unavailable';
    }
}

// Writes the report. If the model has to be downloaded first, Chrome only
// allows this right after a click.
//   onStage('downloading', fraction) while downloading,
//   onStage('preparing') once the download is complete and the model loads,
//   onStage('thinking') while the model writes the report.
// The download itself has no time limit; everything after it has TIMEOUT_MS.
export async function infer(promptText, onStage = () => {}, timeoutMs = TIMEOUT_MS) {
    const controller = new AbortController();
    let timer = null;
    const startClock = () => {
        clearTimeout(timer);
        timer = setTimeout(() => controller.abort(), timeoutMs);
    };
    let session = null;
    startClock();
    try {
        session = await globalThis.LanguageModel.create({
            ...MODEL_OPTIONS,
            signal: controller.signal,
            initialPrompts: [
                { role: 'system', content: SYSTEM_PROMPT },
                { role: 'user', content: EXAMPLE_INPUT },
                { role: 'assistant', content: EXAMPLE_OUTPUT },
            ],
            monitor(monitor) {
                monitor.addEventListener('downloadprogress', (event) => {
                    if (event.loaded >= 1) {
                        onStage('preparing');
                        startClock();
                    } else {
                        // Downloading: no time limit until it completes.
                        clearTimeout(timer);
                        onStage('downloading', event.loaded);
                    }
                });
            },
        });
        onStage('thinking');
        startClock();
        const text = await session.prompt(promptText, { responseConstraint: RESPONSE_SCHEMA, signal: controller.signal });
        return validate(text);
    } catch (err) {
        if (controller.signal.aborted) {
            throw new ModelError('Gemini Nano took too long. Chrome may still be setting it up, which can take a few minutes the first time.');
        }
        throw err;
    } finally {
        clearTimeout(timer);
        if (session) session.destroy();
    }
}
