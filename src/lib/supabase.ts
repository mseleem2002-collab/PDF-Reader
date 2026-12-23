import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export interface SupabaseConfigStatus {
  hasUrl: boolean;
  hasAnonKey: boolean;
  isConfigured: boolean;
}

const RAW_SUPABASE_URL =
  typeof import.meta.env.VITE_SUPABASE_URL === 'string'
    ? import.meta.env.VITE_SUPABASE_URL.trim()
    : '';

const RAW_SUPABASE_ANON_KEY =
  typeof import.meta.env.VITE_SUPABASE_ANON_KEY === 'string'
    ? import.meta.env.VITE_SUPABASE_ANON_KEY.trim()
    : '';

const CONFIG_STATUS: SupabaseConfigStatus = {
  hasUrl: RAW_SUPABASE_URL.length > 0,
  hasAnonKey: RAW_SUPABASE_ANON_KEY.length > 0,
  isConfigured: RAW_SUPABASE_URL.length > 0 && RAW_SUPABASE_ANON_KEY.length > 0,
};

let cachedClient: SupabaseClient | null = null;

/**
 * Reports whether `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` were present at build time.
 * Never exposes or logs the actual key value.
 */
export function getSupabaseConfigStatus(): SupabaseConfigStatus {
  return CONFIG_STATUS;
}

/**
 * Returns the build-time public Supabase URL and anon key for pairing the
 * MarginMD PC Relay Chrome extension.
 */
export function getSupabasePublicCredentials(): { supabaseUrl: string; supabaseAnonKey: string } {
  return {
    supabaseUrl: RAW_SUPABASE_URL,
    supabaseAnonKey: RAW_SUPABASE_ANON_KEY,
  };
}

/**
 * Lazily returns the shared Supabase client when both build-time env vars are configured,
 * or `null` when running in purely local-only mode.
 */
export function getSupabaseClient(): SupabaseClient | null {
  if (!CONFIG_STATUS.isConfigured) return null;
  if (!cachedClient) {
    cachedClient = createClient(RAW_SUPABASE_URL, RAW_SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return cachedClient;
}

/** `Authorization` header for MarginMD's own `/api` routes, or `null` when signed out. */
export async function getSignInHeader(): Promise<{ Authorization: string } | null> {
  const { data } = (await getSupabaseClient()?.auth.getSession()) ?? {};
  const token = data?.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : null;
}
