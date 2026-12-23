import type { IncomingMessage } from 'node:http';

export type AuthResult = 'ok' | 'signed_out' | 'unavailable';

/**
 * Asks Supabase whether the request carries a valid MarginMD sign-in
 * (`Authorization: Bearer <access token>`). Anything uncertain is refused.
 * The leading underscore keeps Vercel from publishing this file as a route.
 */
export async function checkSignedIn(req: IncomingMessage): Promise<AuthResult> {
  const token = /^Bearer ([\w.-]+)$/i.exec(req.headers.authorization ?? '')?.[1];
  if (!token) return 'signed_out';
  const base = process.env.VITE_SUPABASE_URL?.trim().replace(/\/+$/, '');
  const apikey = process.env.VITE_SUPABASE_ANON_KEY?.trim();
  if (!base || !apikey) return 'unavailable';
  try {
    const res = await fetch(`${base}/auth/v1/user`, {
      headers: { apikey, Authorization: `Bearer ${token}` },
      redirect: 'error',
      signal: AbortSignal.timeout(6000),
    });
    if (res.status >= 500 || res.status === 429) return 'unavailable';
    if (!res.ok) return 'signed_out';
    const user = await res.json() as { id?: unknown } | null;
    return typeof user?.id === 'string' && user.id ? 'ok' : 'signed_out';
  } catch {
    return 'unavailable';
  }
}
