# Inference Mirror: Browser Lens (Chrome extension)

A Chrome extension for the Inference Mirror project. It **acts like an invasive tracker**: it measures how you use Chrome, including how you move the mouse, type and scroll, and reads details of your device. Then it asks Gemini Nano, the AI model built into Chrome, what it could guess about you from those measurements alone.

The point is to show what a real invasive tracker could learn, while keeping everything on your own computer.

The panel has an **on/off switch** and the **report**, which appears as soon as the panel opens. Below it, a small **Show collected data** link lists everything that was measured.

The extension does not need the web app, Ollama, or any online service.

## Requirements

- Chrome 138 or newer on a computer (Windows, macOS, Linux or Chromebook Plus). It does not work on phones.
- A computer that can run Gemini Nano. Chrome lists the hardware it needs, including at least 22 GB of free disk space. `chrome://on-device-internals` shows whether Chrome can run it.
- The first time, Chrome downloads Gemini Nano. The panel shows a **Download Gemini Nano** button for this, because Chrome only starts the download after a click. After the download, preparing the model can take a few more minutes, and the panel says so.

Gemini Nano belongs to Chrome, not to the extension, so reinstalling the extension does not download it again.

## Install (developer mode)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this `extension` folder.
4. Pin the extension and click its icon.

## What it measures

All metrics cover the last 7 days. A metric is left out of the report until there is enough data for it.

| Metric | What is measured |
| --- | --- |
| Hours a day in Chrome | Each minute, whether a Chrome window is in front and the computer is in use. Averaged over days with any use. |
| Online between midnight and 5 am | Any use in those hours. |
| What you mostly do online | Time per site, sorted into Shopping, Social or News with a built-in list (`src/fields.js`). |
| How you browse | Tab switches plus page loads per minute of use: under 0.5 is Deliberate, 0.5 to 1.5 is Steady, above that is Rapid. |
| How you move the mouse | Speed while moving, the pause between stopping the pointer and clicking (hesitation), and how often movements turn back sharply. |
| How you type | Time between keystrokes, typing speed, how often Backspace or Delete is used, and pauses of 2 to 60 seconds. **Timing only**: which keys were pressed is never kept, and password boxes are never measured. |
| How you scroll and read | Scroll speed, how often you scroll back up a page, and how long a page stays in view before you leave. |
| How long you stay focused | How long a tab stays in view before you switch away or leave, and tab switches per hour. |
| Your device | Read by the extension, as any website script could: operating system, screen, processor cores, memory, graphics card, battery, time zone and language. |

How these are turned into guesses is up to Gemini Nano, and the guesses are not facts. That is part of what the project shows: a tracker does not need to be right to act on what it guesses.

## How it works

1. **On each web page**, `src/behaviour.js` listens to mouse, keyboard and scroll events and to the page being shown or hidden. It keeps only running totals, such as total pixels moved and the number of keystrokes, never single movements or keys. Every 30 seconds, and when the page is hidden or closed, it sends the totals to the background worker and starts again from zero.
2. **The background worker** (`src/background.js`) adds those totals to the day's record. It also counts active time each minute, tab switches, page loads, and time per site.
3. **When the panel opens**, the device is read (`src/device.js`), and `src/derive.js` turns the last 7 days into the 9 metrics.
4. **Gemini Nano** (`src/model.js`) receives only the metric lines, never site names, and returns 3 to 5 guesses in a fixed JSON format, each with a confidence and the measurements it was based on. If it takes more than 3 minutes after the download, the panel stops and offers to try again.
5. The report is kept, and a new one is made only when the measurements change.

While the switch is **Off**, nothing is measured: the page script stops counting and the background worker stops recording. What was measured before is kept until **Delete collected data** is clicked.

## What is stored

Everything is in `chrome.storage.local` on this computer:

- **Per day, for 30 days:** active seconds per hour, tab switches, page loads, seconds per site (site names only, for example `www.amazon.com`), and the behaviour totals (pixels moved, time moving, clicks, keystroke counts and gaps, Backspace count, scroll distance, page visits, time in view).
- **The device snapshot** from the last time the panel was opened while on.
- **The last report.**
- **The on/off setting** and when collection started.

Never stored: which keys were pressed, anything from password boxes, page text, full web addresses, or anything from incognito windows. Nothing is sent anywhere.

Because this measures real typing and mouse behaviour, check whether your course needs ethics approval before you test it with participants, and tell participants plainly what it measures.

## Files

| File | Purpose |
| --- | --- |
| `manifest.json` | Extension setup (Manifest V3). |
| `popup.html`, `popup.css`, `popup.js` | The panel: on/off switch, report, and collected data. |
| `src/behaviour.js` | Runs in each page and measures mouse, typing, scrolling and time in view. |
| `src/background.js` | Counts active time, pace and time per site, and stores the behaviour totals. |
| `src/device.js` | Reads the device, and words it for the model. |
| `src/derive.js` | Turns what was recorded into the 9 metrics, and lists the raw data behind each. |
| `src/model.js` | The prompt for Gemini Nano, the answer format, and the Prompt API calls. |
| `src/fields.js` | The metrics, thresholds and site categories. |
| `tests/` | Unit tests. |

## Tests

Needs Node.js 22 or newer:

```
cd extension
npm test
```

## Permissions, and why

| Permission | Why |
| --- | --- |
| `<all_urls>` | The behaviour script runs on every site, and the worker needs each tab's site name. |
| `storage` | Keep the measurements on this computer. |
| `alarms`, `idle` | Count active time once a minute, only while the computer is in use. |

Chrome shows a strong warning for `<all_urls>`. Loading the extension unpacked, as above, is enough for the project.
