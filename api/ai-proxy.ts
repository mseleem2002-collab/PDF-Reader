import type { IncomingMessage, ServerResponse } from 'node:http';
import { checkSignedIn } from './_auth.js';

const EXPOSED_HEADERS = [
  'x-ratelimit-limit-requests',
  'x-ratelimit-remaining-requests',
  'x-ratelimit-reset-requests',
  'x-ratelimit-limit-tokens',
  'x-ratelimit-remaining-tokens',
  'x-ratelimit-reset-tokens',
  'x-ratelimit-limit',
  'x-ratelimit-remaining',
  'x-ratelimit-reset',
  'anthropic-ratelimit-requests-limit',
  'anthropic-ratelimit-requests-remaining',
  'anthropic-ratelimit-requests-reset',
  'anthropic-ratelimit-tokens-limit',
  'anthropic-ratelimit-tokens-remaining',
  'anthropic-ratelimit-tokens-reset',
  'anthropic-ratelimit-input-tokens-limit',
  'anthropic-ratelimit-input-tokens-remaining',
  'anthropic-ratelimit-output-tokens-limit',
  'anthropic-ratelimit-output-tokens-remaining',
  'retry-after',
  'content-type',
].join(', ');

const BLOCKED_HOSTS = new Set([
  '169.254.169.254',
  'metadata.google.internal',
  'metadata.goog',
]);

function isSafeTargetUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (BLOCKED_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function readRequestBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : (chunk as Buffer));
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Stateless CORS-safe AI proxy route for Vercel deployments (`/api/ai-proxy`).
 * - Accepts signed-in MarginMD users only. The sign-in token is checked here and never forwarded.
 * - Never stores, caches, or logs API keys or prompts.
 * - Forwards the envelope's Authorization / x-api-key headers per-request directly to the upstream provider.
 * - Streams SSE / NDJSON responses cleanly back to the browser.
 * - Explicitly exposes provider rate-limit headers via `Access-Control-Expose-Headers`.
 */
export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Target-Url');
  res.setHeader('Access-Control-Expose-Headers', EXPOSED_HEADERS);

  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    res.statusCode = 405;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: { message: 'Method not allowed. Use POST.' } }));
    return;
  }

  const auth = await checkSignedIn(req);
  if (auth !== 'ok') {
    // Not 401/403: the app reads those as a rejected provider key and puts the model on a long cooldown.
    res.statusCode = auth === 'signed_out' ? 428 : 502;
    res.setHeader('Content-Type', 'application/json');
    const message = auth === 'signed_out'
      ? 'Sign in to MarginMD to use this model.'
      : 'Could not check your MarginMD sign-in. Try again.';
    res.end(JSON.stringify({ error: { message } }));
    return;
  }

  try {
    const rawBody = await readRequestBody(req);
    const envelope = JSON.parse(rawBody) as {
      url?: string;
      method?: string;
      headers?: Record<string, string>;
      body?: unknown;
    };

    if (!envelope.url || typeof envelope.url !== 'string') {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: { message: 'Missing target url in proxy request.' } }));
      return;
    }

    const parsedUrl = isSafeTargetUrl(envelope.url);
    if (!parsedUrl) {
      res.statusCode = 400;
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ error: { message: 'Invalid or disallowed target URL.' } }));
      return;
    }

    const upstreamMethod = (envelope.method || 'POST').toUpperCase();
    const forwardHeaders: Record<string, string> = {};
    if (envelope.headers && typeof envelope.headers === 'object') {
      for (const [k, v] of Object.entries(envelope.headers)) {
        const lower = k.toLowerCase();
        if (
          lower === 'host' ||
          lower === 'origin' ||
          lower === 'referer' ||
          lower === 'content-length'
        ) {
          continue;
        }
        if (typeof v === 'string') {
          forwardHeaders[k] = v;
        }
      }
    }

    const upstreamRes = await fetch(parsedUrl.toString(), {
      method: upstreamMethod,
      headers: forwardHeaders,
      body:
        upstreamMethod === 'GET' || upstreamMethod === 'HEAD' || envelope.body === undefined
          ? undefined
          : typeof envelope.body === 'string'
            ? envelope.body
            : JSON.stringify(envelope.body),
    });

    res.statusCode = upstreamRes.status;
    const contentType = upstreamRes.headers.get('content-type');
    if (contentType) {
      res.setHeader('Content-Type', contentType);
    }

    // Forward rate-limit and retry headers explicitly
    upstreamRes.headers.forEach((value, key) => {
      const lower = key.toLowerCase();
      if (
        lower.startsWith('x-ratelimit-') ||
        lower.startsWith('anthropic-ratelimit-') ||
        lower === 'retry-after'
      ) {
        res.setHeader(key, value);
      }
    });

    if (!upstreamRes.body) {
      res.end();
      return;
    }

    const reader = upstreamRes.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(Buffer.from(value));
      }
    } finally {
      reader.releaseLock();
      res.end();
    }
  } catch (err) {
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json');
    const message = err instanceof Error ? err.message : 'Upstream proxy error';
    res.end(JSON.stringify({ error: { message } }));
  }
}
