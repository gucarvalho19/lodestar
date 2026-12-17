import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// Same policy as renderer/src/index.html, without remote images: the new UI loads nothing from outside.
const CSP_BUILD =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; media-src 'self' blob:; script-src 'self'; connect-src 'self'"
// Dev only: React Refresh injects an inline module script and HMR talks over a websocket to the Vite server.
const CSP_DEV =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; media-src 'self' blob:; script-src 'self' 'unsafe-inline'; connect-src 'self' ws://localhost:4310"

function csp(): Plugin {
  let dev = false
  return {
    name: 'lodestar-csp',
    configResolved(config) {
      dev = config.command === 'serve'
    },
    transformIndexHtml(html) {
      return html.replace('%LODESTAR_CSP%', dev ? CSP_DEV : CSP_BUILD)
    },
  }
}

export default defineConfig({
  // Relative paths: the packaged app opens index.html from disk (file://).
  base: './',
  plugins: [react(), tailwindcss(), csp()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, 'src'),
      '@ipc': path.resolve(import.meta.dirname, '../ipc'),
    },
  },
  server: { port: 4310, strictPort: true, host: 'localhost' },
  preview: { port: 4310, strictPort: true, host: 'localhost' },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 900 },
})
