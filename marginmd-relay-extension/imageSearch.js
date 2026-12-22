// Injected only in our temporary, inactive Google Images tab. All helpers must be self-contained.
export function readGoogleImages(num) {
  const images = new Map();
  function https(value) {
    if (typeof value !== 'string' || value.length > 4096) return '';
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
    } catch {
      return '';
    }
  }
  function add(url, thumb, title, page, width, height, source) {
    const imageUrl = https(url);
    if (!imageUrl || /^https:\/\/encrypted-tbn\d*\.gstatic\.com\//.test(imageUrl)) return;
    const old = images.get(imageUrl);
    const link = https(page) || old?.link || imageUrl;
    const domain = new URL(link).hostname.replace(/^www\./, '');
    images.set(imageUrl, {
      id: old?.id || `pc-${images.size + 1}`, title: (title || old?.title || domain).slice(0, 200),
      imageUrl, thumbnailUrl: https(thumb) || old?.thumbnailUrl || imageUrl,
      width: Number(width) || old?.width || 0, height: Number(height) || old?.height || 0,
      source: (source || old?.source || domain).slice(0, 100), domain, link,
    });
  }

  // Some layouts expose full-size URLs directly on result links and tiles.
  for (const tile of document.querySelectorAll('a[href*="imgurl="], [data-iurl], [data-ou]')) {
    const params = new URL(tile.href || location.href).searchParams;
    const img = tile.querySelector('img') || tile;
    const data = tile.dataset;
    add(params.get('imgurl') || data.iurl || data.ou, img.dataset.src || img.src,
      img.alt || data.title, params.get('imgrefurl') || data.refurl || data.ru,
      params.get('w') || data.ow, params.get('h') || data.oh, data.source);
  }

  // Modern grids often use inline thumbnails. Their bootstrap data pairs
  // [thumbnail, height, width] with [original, height, width] and source metadata.
  // Decode JSON strings only, never execute page scripts.
  for (const script of document.scripts) {
    const raw = script.textContent;
    if (!raw.includes('encrypted-tbn')) continue;
    const text = raw.includes('\\"https://encrypted-tbn') ? raw.replace(/\\"/g, '"').replace(/\\\\/g, '\\') : raw;
    const pairs = /\[\s*"(https:\/\/encrypted-tbn\d*\.gstatic\.com\/[^"]+)",\s*\d+,\s*\d+\s*\],\s*\[\s*"(https:\/\/[^"]+)",\s*(\d+),\s*(\d+)\s*\]/g;
    const decode = (value) => JSON.parse('"' + value.replace(/\\x([0-9a-f]{2})/gi, '\\u00$1') + '"');
    for (const match of text.matchAll(pairs)) {
      const tail = text.slice(match.index + match[0].length, match.index + match[0].length + 3000)
        .split('["https://encrypted-tbn')[0];
      const info = /"2003":\s*\[[^\]]{0,600}?"(https:\/\/[^"]+)",\s*"((?:[^"\\]|\\.)*)"/.exec(tail);
      try {
        add(decode(match[2]), decode(match[1]), info && decode(info[2]), info && decode(info[1]), match[4], match[3]);
      } catch {
        // An unfamiliar result should not prevent the remaining tiles from loading.
      }
    }
  }
  return [...images.values()].slice(0, num);
}

export async function searchGoogleImages(query, num, windowId) {
  if (typeof query !== 'string' || !query.trim() || query.length > 240) throw new Error('Invalid image search.');
  if (![8, 12, 16].includes(num)) num = 12;
  const url = new URL('https://www.google.com/search');
  url.search = new URLSearchParams({ q: query, udm: '2', hl: 'en' }).toString();
  const tab = await chrome.tabs.create({ url: url.href, active: false, ...(windowId ? { windowId } : {}) });
  try {
    let results = [];
    for (let i = 0; i < 30; i++) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      const current = await chrome.tabs.get(tab.id);
      if (current.status !== 'complete' && i < 12) continue;
      const page = new URL(current.url || 'about:blank');
      if (page.origin !== url.origin || page.pathname !== '/search') break;
      const [frame] = await chrome.scripting.executeScript({
        target: { tabId: tab.id }, func: readGoogleImages, args: [num],
      });
      if (frame?.result?.length > results.length) results = frame.result;
      if (results.length >= num || (results.length && i >= 5)) return results;
      if (i >= 12) break;
    }
    throw new Error('Google Images returned no usable results. Check Google consent or verification on the PC.');
  } finally {
    await chrome.tabs.remove(tab.id).catch(() => {});
  }
}
