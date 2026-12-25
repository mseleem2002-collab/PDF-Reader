import { lookup } from 'node:dns/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { get } from 'node:https';
import { BlockList, isIP } from 'node:net';

const LIMIT = 10 * 1024 * 1024;
const blocked = new BlockList();
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24', '192.168.0.0/16',
  '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
]) {
  const [address, bits] = cidr.split('/');
  blocked.addSubnet(address, Number(bits));
}
blocked.addSubnet('2001::', 23, 'ipv6');
blocked.addSubnet('2001:db8::', 32, 'ipv6');
blocked.addSubnet('2002::', 16, 'ipv6');
blocked.addSubnet('3fff::', 20, 'ipv6');

function isPublic(address: string) {
  if (isIP(address) === 4) return !blocked.check(address);
  // Restrict IPv6 to global unicast. This also excludes mapped IPv4 and local translation prefixes.
  return isIP(address) === 6 && /^[23][\da-f]{3}:/i.test(address) && !blocked.check(address, 'ipv6');
}

class InvalidTarget extends Error {}

async function download(url: URL, signal: AbortSignal, redirects = 0): Promise<IncomingMessage> {
  if (url.protocol !== 'https:' || url.port || url.username || url.password || redirects > 4) {
    throw new InvalidTarget();
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = await lookup(host, { all: true });
  if (!addresses.length || addresses.some(({ address }) => !isPublic(address))) throw new InvalidTarget();
  // Pin the validated IP for this connection, keeping Host and TLS verification on the original name.
  const chosen = addresses.find((ip) => ip.family === 4) ?? addresses[0];
  const response = await new Promise<IncomingMessage>((resolve, reject) => {
    get(url, {
      signal, agent: false, family: chosen.family,
      lookup: (_host, _options, callback) => callback(null, chosen.address, chosen.family),
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Referer: url.origin + '/',
        Accept: 'image/avif,image/webp,image/png,image/jpeg,image/gif',
      },
    }, resolve).on('error', reject);
  });
  if ([301, 302, 303, 307, 308].includes(response.statusCode ?? 0) && response.headers.location) {
    response.destroy();
    return download(new URL(response.headers.location, url), signal, redirects + 1);
  }
  return response;
}

export default async function handler(req: IncomingMessage & { body?: unknown }, res: ServerResponse) {
  const fail = (status: number, code: string) => {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ code }));
  };
  if (req.method !== 'GET' && req.method !== 'POST') return fail(405, 'METHOD_NOT_ALLOWED');
  // Pictures are loaded by <img>, which cannot sign in. At least other websites cannot use it.
  if (req.headers['sec-fetch-site'] === 'cross-site') return fail(403, 'NOT_THIS_APP');
  let url: URL;
  try {
    let value = new URL(req.url || '/', 'https://localhost').searchParams.get('url');
    if (req.method === 'POST') {
      let body = req.body;
      if (body === undefined) {
        let raw = '';
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 8192) throw new InvalidTarget();
        }
        body = raw;
      }
      value = (typeof body === 'string' ? JSON.parse(body) : body)?.url;
    }
    if (!value || typeof value !== 'string' || value.length > 4096) throw new InvalidTarget();
    url = new URL(value);
  } catch {
    return fail(400, 'INVALID_URL');
  }

  try {
    const upstream = await download(url, AbortSignal.timeout(15000));
    const type = upstream.headers['content-type']?.split(';')[0].trim().toLowerCase();
    if (upstream.statusCode !== 200 || !type || !/^image\/(png|jpeg|webp|gif|avif|bmp)$/.test(type)) {
      upstream.destroy();
      return fail(upstream.statusCode === 200 ? 415 : 502, 'IMAGE_UNAVAILABLE');
    }
    if (Number(upstream.headers['content-length']) > LIMIT) {
      upstream.destroy();
      return fail(413, 'IMAGE_TOO_LARGE');
    }
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of upstream) {
      size += chunk.length;
      if (size > LIMIT) return fail(413, 'IMAGE_TOO_LARGE');
      chunks.push(chunk);
    }
    if (!size) return fail(502, 'EMPTY_IMAGE');
    res.writeHead(200, {
      'Content-Type': type, 'Cache-Control': 'private, max-age=86400',
      'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox",
    });
    for (const chunk of chunks) res.write(chunk);
    res.end();
  } catch (err) {
    if (err instanceof InvalidTarget) return fail(400, 'INVALID_URL');
    return fail(502, 'IMAGE_UNAVAILABLE');
  }
}
