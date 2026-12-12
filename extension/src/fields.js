// The 9 metrics the extension measures, the thresholds it uses, and the site
// categories. The extension plays the part of an invasive tracker: it
// measures everything itself, on this computer, and keeps only totals.

// How far back the measurements look.
export const WINDOW_DAYS = 7;
// Data older than this is deleted.
export const KEEP_DAYS = 30;

// Below these amounts a metric counts as not measured yet.
export const MIN_MINUTES_FOR_PACE = 30;
export const MIN_MOUSE_MS = 5000;          // 5 s of mouse movement
export const MIN_MOUSE_STEPS = 50;
export const MIN_HESITATIONS = 5;          // clicks needed to report the pause before clicking
export const MIN_KEYSTROKES = 50;
export const MIN_SCROLL_PX = 3000;
export const MIN_FOCUS_STREAKS = 3;

// Tab switches plus page loads per active minute.
export const PACE_STEADY_FROM = 0.5;
export const PACE_RAPID_FROM = 1.5;

export const SITE_TYPES = ['Shopping', 'Social', 'News'];

// Shown in the panel, in this order. The model receives the same order.
export const FIELDS = [
    { key: 'hours', label: 'Hours a day in Chrome' },
    { key: 'lateNight', label: 'Online between midnight and 5 am' },
    { key: 'siteType', label: 'What you mostly do online' },
    { key: 'pace', label: 'How you browse' },
    { key: 'mouse', label: 'How you move the mouse' },
    { key: 'typing', label: 'How you type' },
    { key: 'scrolling', label: 'How you scroll and read' },
    { key: 'attention', label: 'How long you stay focused' },
    { key: 'device', label: 'Your device' },
];

// Site categories for "what you mostly do online". `names` match one part of
// the host name (amazon.co.uk, smile.amazon.com); `hosts` match the host or
// its subdomains.
export const CATEGORIES = {
    Shopping: {
        names: ['amazon', 'ebay', 'etsy', 'aliexpress', 'temu', 'shein', 'walmart', 'bestbuy', 'ikea',
            'zalando', 'asos', 'argos', 'tesco', 'shopee', 'lazada', 'mercadolibre', 'rakuten', 'wish',
            'target', 'costco', 'wayfair', 'zara', 'hm', 'uniqlo', 'nike', 'adidas', 'sephora', 'alibaba'],
        hosts: ['shopify.com', 'myshopify.com'],
    },
    Social: {
        names: ['facebook', 'instagram', 'tiktok', 'twitter', 'reddit', 'snapchat', 'linkedin', 'pinterest',
            'tumblr', 'discord', 'youtube', 'twitch', 'whatsapp', 'telegram', 'weibo', 'vk', 'threads'],
        hosts: ['x.com', 'bsky.app', 'mastodon.social', 'messenger.com'],
    },
    News: {
        names: ['bbc', 'cnn', 'nytimes', 'theguardian', 'reuters', 'apnews', 'washingtonpost', 'wsj',
            'bloomberg', 'aljazeera', 'npr', 'foxnews', 'nbcnews', 'cbsnews', 'independent', 'telegraph',
            'dailymail', 'economist', 'politico', 'axios', 'wikipedia', 'webmd', 'healthline', 'mayoclinic',
            'scmp', 'straitstimes', 'channelnewsasia', 'lemonde', 'spiegel', 'abcnews'],
        hosts: ['news.google.com', 'news.yahoo.com', 'ft.com', 'nhs.uk', 'abc.net.au'],
    },
};

export function categoryOf(host) {
    const lower = host.toLowerCase();
    const labels = lower.split('.');
    for (const [category, { names, hosts }] of Object.entries(CATEGORIES)) {
        if (hosts.some((h) => lower === h || lower.endsWith(`.${h}`))) return category;
        // The last label is the top-level domain, so it is never a brand name.
        if (labels.slice(0, -1).some((label) => names.includes(label))) return category;
    }
    return null;
}
