import type { IncomingMessage, ServerResponse } from 'node:http';
import { checkSignedIn } from './_auth.js';

type SerperImage = {
  imageUrl?: string;
  thumbnailUrl?: string;
  title?: string;
  imageWidth?: number;
  imageHeight?: number;
  source?: string;
  link?: string;
};

function httpsUrl(value: unknown) {
  if (typeof value !== 'string' || value.length > 4096) return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch {
    return '';
  }
}

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  const send = (status: number, payload: object) => {
    res.statusCode = status;
    res.end(JSON.stringify(payload));
  };
  const key = process.env.SERPER_API_KEY?.trim();
  if (req.method === 'GET') return send(200, { configured: Boolean(key) });
  if (req.method !== 'POST') return send(405, { code: 'METHOD_NOT_ALLOWED' });
  if (!key) return send(503, { code: 'MISSING_KEY' });
  const auth = await checkSignedIn(req);
  if (auth === 'signed_out') return send(401, { code: 'SIGN_IN_REQUIRED' });
  if (auth !== 'ok') return send(502, { code: 'AUTH_UNAVAILABLE' });

  let query: string;
  let num: number;
  try {
    let body = req.body;
    if (body === undefined) {
      let raw = '';
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 4096) return send(413, { code: 'INVALID_QUERY' });
      }
      body = raw;
    }
    const data = typeof body === 'string' ? JSON.parse(body) : body;
    query = typeof data?.query === 'string' ? data.query.trim() : '';
    // Enforce the one-credit limit here even for older clients and relay fallbacks.
    const requestedNum = Number.isFinite(data?.num) ? Math.trunc(data.num) : 10;
    num = Math.min(Math.max(1, requestedNum), 10);
    if (!query || query.length > 240) return send(400, { code: 'INVALID_QUERY' });
  } catch {
    return send(400, { code: 'INVALID_QUERY' });
  }

  try {
    const upstream = await fetch('https://google.serper.dev/images', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-KEY': key },
      body: JSON.stringify({ q: query, num }),
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    const data = await upstream.json().catch(() => null) as { message?: string; images?: SerperImage[] } | null;
    if ([402, 429].includes(upstream.status) || /credits?|quota|rate limit/i.test(data?.message || '')) {
      return send(429, { code: 'QUOTA_EXCEEDED' });
    }
    if (!upstream.ok || !Array.isArray(data?.images)) return send(502, { code: 'UPSTREAM_ERROR' });
    const seen = new Set<string>();
    const images = [];
    for (const row of data.images) {
      const imageUrl = httpsUrl(row?.imageUrl);
      if (!imageUrl || seen.has(imageUrl)) continue;
      seen.add(imageUrl);
      const link = httpsUrl(row.link) || imageUrl;
      const domain = new URL(link).hostname.replace(/^www\./, '');
      images.push({
        id: `serper-${images.length + 1}`,
        title: String(row.title || domain).slice(0, 200),
        imageUrl, thumbnailUrl: httpsUrl(row.thumbnailUrl) || imageUrl,
        width: Number(row.imageWidth) || 0, height: Number(row.imageHeight) || 0,
        source: String(row.source || domain).slice(0, 100), domain, link,
      });
      if (images.length === num) break;
    }
    return send(200, { images });
  } catch {
    return send(502, { code: 'UPSTREAM_ERROR' });
  }
}
