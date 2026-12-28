import imageSearch from './api/image-search.ts'
import imageResolve from './api/image-resolve.ts'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { execSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

async function handleLocalAiProxy(req: IncomingMessage, res: ServerResponse): Promise<void> {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization')
  res.setHeader(
    'Access-Control-Expose-Headers',
    'x-ratelimit-limit-requests, x-ratelimit-remaining-requests, x-ratelimit-reset-requests, x-ratelimit-limit-tokens, x-ratelimit-remaining-tokens, x-ratelimit-reset-tokens, anthropic-ratelimit-requests-limit, anthropic-ratelimit-requests-remaining, anthropic-ratelimit-requests-reset, anthropic-ratelimit-tokens-limit, anthropic-ratelimit-tokens-remaining, retry-after, content-type'
  )
  if (req.method === 'OPTIONS') {
    res.statusCode = 204
    res.end()
    return
  }
  if (req.method !== 'POST') {
    res.statusCode = 405
    res.end(JSON.stringify({ error: { message: 'Method not allowed' } }))
    return
  }
  try {
    const chunks: Buffer[] = []
    for await (const c of req) {
      chunks.push(typeof c === 'string' ? Buffer.from(c) : (c as Buffer))
    }
    const env = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      url?: string
      method?: string
      headers?: Record<string, string>
      body?: unknown
    }
    if (!env.url) {
      res.statusCode = 400
      res.end(JSON.stringify({ error: { message: 'Missing url' } }))
      return
    }
    const method = (env.method || 'POST').toUpperCase()
    const upstream = await fetch(env.url, {
      method,
      headers: env.headers || {},
      body:
        method === 'GET' || method === 'HEAD' || env.body === undefined
          ? undefined
          : typeof env.body === 'string'
            ? env.body
            : JSON.stringify(env.body),
    })
    res.statusCode = upstream.status
    const ct = upstream.headers.get('content-type')
    if (ct) res.setHeader('Content-Type', ct)
    upstream.headers.forEach((v, k) => {
      const l = k.toLowerCase()
      if (l.startsWith('x-ratelimit-') || l.startsWith('anthropic-ratelimit-') || l === 'retry-after') {
        res.setHeader(k, v)
      }
    })
    if (!upstream.body) {
      res.end()
      return
    }
    const reader = upstream.body.getReader()
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        res.write(Buffer.from(value))
      }
    } finally {
      reader.releaseLock()
      res.end()
    }
  } catch (err) {
    res.statusCode = 502
    res.end(JSON.stringify({ error: { message: err instanceof Error ? err.message : 'Proxy error' } }))
  }
}

function localAiProxyPlugin(): Plugin {
  return {
    name: 'local-ai-proxy',
    configureServer(server) {
      server.middlewares.use('/api/image-search', imageSearch)
      server.middlewares.use('/api/image-resolve', imageResolve)
      server.middlewares.use('/api/ai-proxy', (req, res) => {
        void handleLocalAiProxy(req, res)
      })
    },
    configurePreviewServer(server) {
      server.middlewares.use('/api/image-search', imageSearch)
      server.middlewares.use('/api/image-resolve', imageResolve)
      server.middlewares.use('/api/ai-proxy', (req, res) => {
        void handleLocalAiProxy(req, res)
      })
    },
  }
}

const geminiProxyConfig = {
  '/gemini-api': {
    target: 'https://generativelanguage.googleapis.com',
    changeOrigin: true,
    rewrite: (p: string) => p.replace(/^\/gemini-api/, ''),
  },
}

// https://vite.dev/config/
// The local /api routes read these from process.env, as they do on Vercel.
for (const [name, value] of Object.entries(loadEnv('development', __dirname, 'VITE_SUPABASE_'))) {
  process.env[name] ??= value
}

/** Which version answered, for the report under an answer. The commit leads back to the exact prompts. */
function appVersion(): string {
  let commit = process.env.VERCEL_GIT_COMMIT_SHA ?? ''
  try {
    commit ||= execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString()
  } catch {
    // Built without Git
  }
  return [new Date().toISOString().slice(0, 10), commit.trim().slice(0, 7)].filter(Boolean).join(' ')
}

export default defineConfig({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(appVersion()) },
  plugins: [localAiProxyPlugin(), react(), tailwindcss()],
  server: {
    proxy: geminiProxyConfig,
  },
  preview: {
    proxy: geminiProxyConfig,
  },
  optimizeDeps: {
    exclude: ['pdfjs-dist'],
    include: ['tesseract.js'],
  },
})
