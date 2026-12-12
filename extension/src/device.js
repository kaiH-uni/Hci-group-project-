// Device fingerprint: what any page script could read about this computer,
// read here by the extension itself. readDevice() needs a browser page (the
// panel); deviceLines() is pure, so Node can test it.

function operatingSystem(nav) {
    const platform = nav.userAgentData?.platform || nav.platform || '';
    if (/win/i.test(platform)) return 'Windows';
    if (/mac/i.test(platform)) return 'macOS';
    if (/cros|chrome os/i.test(platform)) return 'ChromeOS';
    if (/linux/i.test(platform)) return 'Linux';
    return platform || null;
}

function graphicsCard() {
    try {
        const gl = document.createElement('canvas').getContext('webgl');
        if (!gl) return null;
        const info = gl.getExtension('WEBGL_debug_renderer_info');
        return String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER)) || null;
    } catch (err) {
        return null;
    }
}

export async function readDevice() {
    let battery = null;
    try {
        if (navigator.getBattery) {
            const b = await navigator.getBattery();
            battery = { level: Math.round(b.level * 100), charging: b.charging };
        }
    } catch (err) {
        battery = null;
    }
    return {
        os: operatingSystem(navigator),
        screen: `${screen.width}×${screen.height}`,
        pixelRatio: Math.round(window.devicePixelRatio * 100) / 100,
        cores: navigator.hardwareConcurrency || null,
        memoryGB: navigator.deviceMemory || null,
        gpu: graphicsCard(),
        battery,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || null,
        language: navigator.language || null,
        at: Date.now(),
    };
}

// One line per item that could be read, worded for the model and the panel.
export function deviceLines(device) {
    if (!device) return [];
    const lines = [];
    if (device.os) lines.push(`Operating system: ${device.os}`);
    if (device.screen) lines.push(`Screen: ${device.screen}${device.pixelRatio && device.pixelRatio !== 1 ? ` at ${device.pixelRatio}x scaling` : ''}`);
    if (device.cores) lines.push(`Processor cores: ${device.cores}`);
    // Chrome rounds device memory and reports at most 8.
    if (device.memoryGB) lines.push(`Memory: ${device.memoryGB >= 8 ? '8 GB or more' : `about ${device.memoryGB} GB`}`);
    if (device.gpu) lines.push(`Graphics card: ${device.gpu}`);
    if (device.battery) lines.push(`Battery: ${device.battery.level}%, ${device.battery.charging ? 'charging' : 'not charging'}`);
    if (device.timeZone) lines.push(`Time zone: ${device.timeZone}`);
    if (device.language) lines.push(`Language: ${device.language}`);
    return lines;
}

export function deviceSummary(device) {
    const parts = [];
    if (device.os) parts.push(device.os);
    if (device.cores) parts.push(`${device.cores} cores`);
    if (device.memoryGB) parts.push(device.memoryGB >= 8 ? '8 GB+ memory' : `${device.memoryGB} GB memory`);
    if (device.screen) parts.push(`${device.screen} screen`);
    if (device.battery) parts.push(`battery ${device.battery.level}%`);
    if (device.timeZone) parts.push(device.timeZone);
    return parts.join(', ');
}
