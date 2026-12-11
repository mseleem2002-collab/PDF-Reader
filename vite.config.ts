import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const pdfEngineStubPath = path.resolve(__dirname, 'src/lib/pdfEngine.js')
const installedLegacyWorkerPath = path.resolve(
  __dirname,
  'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs'
)

/**
 * Serves and bundles the installed pdfjs-dist legacy WorkerMessageHandler directly
 * through a static app module (src/lib/pdfEngine.js) so PDF.js runs completely in-memory
 * with zero dynamic import(), zero external pdf.worker URLs, and zero CDN requests.
 */
function pdfInMemoryEnginePlugin(): Plugin {
  return {
    name: 'pdf-in-memory-engine',
    enforce: 'pre',
    load(id) {
      const cleanId = id.split('?')[0]
      if (path.resolve(cleanId) === pdfEngineStubPath) {
        return {
          code: fs.readFileSync(installedLegacyWorkerPath, 'utf8'),
          map: null,
        }
      }
      return null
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
export default defineConfig({
  base: './',
  plugins: [pdfInMemoryEnginePlugin(), react(), tailwindcss()],
  server: {
    proxy: geminiProxyConfig,
  },
  preview: {
    proxy: geminiProxyConfig,
  },
  optimizeDeps: {
    exclude: ['pdfjs-dist'],
  },
})
