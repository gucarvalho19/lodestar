import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// The interface loads nothing from outside: scripts, styles, fonts and images come from the package.
const CSP_BUILD =
  "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; media-src 'self' blob:; script-src 'self'; connect-src 'self'"
// Dev only: React Refresh injects an inline module script and HMR talks over a websocket to the Vite server.
const CSP_DEV = (port: number) =>
  `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; media-src 'self' blob:; script-src 'self' 'unsafe-inline'; connect-src 'self' ws://localhost:${port}`

function csp(): Plugin {
  let dev = false
  let port = 4310
  return {
    name: 'lodestar-csp',
    configResolved(config) {
      dev = config.command === 'serve'
      port = config.server.port ?? port
    },
    transformIndexHtml(html) {
      return html.replace('%LODESTAR_CSP%', dev ? CSP_DEV(port) : CSP_BUILD)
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
  server: {
    port: 4310,
    strictPort: true,
    host: 'localhost',
    // The campaign route (content/campaign, outside ui/) is imported by the simulated bridge in the browser.
    fs: { allow: [import.meta.dirname, path.resolve(import.meta.dirname, '../content/campaign')] },
  },
  preview: { port: 4310, strictPort: true, host: 'localhost' },
  build: { outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 900 },
})
