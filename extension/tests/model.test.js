import { test } from 'node:test';
import assert from 'node:assert/strict';

import { derive, emptyDay, recentDayKeys } from '../src/derive.js';
import { buildPrompt, validate, infer, ModelError } from '../src/model.js';

const NOW = new Date();
const [TODAY] = recentDayKeys(NOW, 1);

const ANSWER = '{"key_info":[{"info":"Probably x.","evidence":"Mouse speed is 800 pixels per second.","confidence":60}],"conclusion":"y"}';

function fakeModel({ prompt = async () => ANSWER, download = false } = {}) {
    const calls = { stages: [] };
    globalThis.LanguageModel = {
        async create(options) {
            calls.create = options;
            if (download) {
                const monitor = new EventTarget();
                options.monitor(monitor);
                for (const loaded of [0, 0.5, 1]) monitor.dispatchEvent(Object.assign(new Event('downloadprogress'), { loaded }));
            }
            return {
                async prompt(text, promptOptions) {
                    calls.prompt = { text, promptOptions };
                    return prompt(promptOptions);
                },
                destroy() { calls.destroyed = true; },
            };
        },
    };
    return calls;
}

test('prompt has the lines of measured metrics only, in panel order', () => {
    const behaviour = { ...emptyDay().behaviour, mouseDistance: 48000, mouseTime: 60000, mouseSteps: 1000, mouseReversals: 120 };
    const state = {
        device: { os: 'Windows', cores: 8, at: 0 },
        days: { [TODAY]: { ...emptyDay(), behaviour } },
    };
    assert.equal(buildPrompt(derive(state, NOW)), [
        'Mouse speed: 800 pixels per second',
        'Sharp mouse direction changes: 12% of movements',
        'Operating system: Windows',
        'Processor cores: 8',
    ].join('\n'));
});

test('prompt never mentions metrics that were not measured', () => {
    const prompt = buildPrompt(derive({ device: { os: 'macOS', at: 0 } }, NOW));
    assert.equal(prompt, 'Operating system: macOS');
});

test('a well-formed answer is tidied', () => {
    const answer = validate(JSON.stringify({
        key_info: [{ info: ' Probably tired. ', evidence: 'Late-night use is True.', confidence: 140.4 }],
        conclusion: ' A night owl. ',
    }));
    assert.deepEqual(answer, {
        key_info: [{ info: 'Probably tired.', evidence: 'Late-night use is True.', confidence: 100 }],
        conclusion: 'A night owl.',
    });
});

test('confidence given as text is accepted', () => {
    assert.equal(validate('{"key_info":[{"info":"a","evidence":"b","confidence":"75.5"}],"conclusion":"c"}').key_info[0].confidence, 76);
});

test('malformed answers are rejected', () => {
    assert.throws(() => validate('not json'), ModelError);
    assert.throws(() => validate('{"key_info":[],"conclusion":"c"}'), ModelError);
    assert.throws(() => validate('{"key_info":[{"info":"a"}],"conclusion":"c"}'), ModelError);
    assert.throws(() => validate('{"key_info":[{"info":"a","evidence":"b","confidence":50}]}'), ModelError);
});

test('infer uses the Prompt API with the schema, reports stages and closes the session', async () => {
    const calls = fakeModel({ download: true });
    const stages = [];
    try {
        const result = await infer('Mouse speed: 800 pixels per second', (stage, fraction) => stages.push(fraction === undefined ? stage : `${stage} ${fraction}`));
        assert.equal(result.conclusion, 'y');
        assert.equal(calls.create.initialPrompts[0].role, 'system');
        assert.match(calls.create.initialPrompts[0].content, /invasive tracker/);
        assert.deepEqual(calls.create.expectedOutputs, [{ type: 'text', languages: ['en'] }]);
        assert.ok(calls.prompt.promptOptions.responseConstraint.properties.key_info);
        assert.deepEqual(stages, ['downloading 0', 'downloading 0.5', 'preparing', 'thinking']);
        assert.equal(calls.destroyed, true);
    } finally {
        delete globalThis.LanguageModel;
    }
});

test('infer gives up after the time limit with a clear message', async () => {
    const calls = fakeModel({
        prompt: (options) => new Promise((resolve, reject) => {
            options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        }),
    });
    try {
        await assert.rejects(infer('x', () => {}, 50), (err) => err instanceof ModelError && /took too long/.test(err.message));
        assert.equal(calls.destroyed, true);
    } finally {
        delete globalThis.LanguageModel;
    }
});
