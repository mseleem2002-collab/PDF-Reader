// Bound the encoded payload as well as the pixel dimensions. Legacy workers
// can return large PNGs. Process once before the reply is copied to versions,
// IndexedDB, or either of the cloud JSON records.
const MAX_IMAGE_CHARS = 350 * 1024;

async function shrinkImage(url: string): Promise<string> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement('canvas');
  const edge = Math.max(image.naturalWidth, image.naturalHeight);
  for (const limit of [1400, 1050, 800, 560, 360]) {
    const scale = Math.min(1, limit / edge);
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) break;
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    let encoded = canvas.toDataURL('image/webp', 0.82);
    if (!encoded.startsWith('data:image/webp;')) encoded = canvas.toDataURL('image/jpeg', 0.8);
    if (encoded.length <= MAX_IMAGE_CHARS && encoded.startsWith('data:image/')) return encoded;
  }
  throw new Error('Image exceeds relay storage limit');
}

export async function compactRelayImages(markdown: string) {
  if (markdown.length <= MAX_IMAGE_CHARS) return markdown;
  const pattern = /data:image\/(?:png|jpe?g|webp|gif|svg\+xml);base64,[a-z0-9+/=]+/gi;
  const replacements = new Map<string, string>();
  for (const [url] of markdown.matchAll(pattern)) {
    if (url.length <= MAX_IMAGE_CHARS || replacements.has(url)) continue;
    try {
      replacements.set(url, await shrinkImage(url));
    } catch {
      // A broken visual must not prevent saving the rest of the reply.
      replacements.set(url, '');
    }
  }
  return markdown.replace(pattern, (url) => replacements.get(url) ?? url)
    .replace(/!\[([^\]]*)\]\(\)/g, '*Image unavailable ($1)*');
}
