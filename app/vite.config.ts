import { cpSync, existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'

const bundles = resolve(__dirname, '../dist/bundles')
const tsmVersion = JSON.parse(
  readFileSync(resolve(__dirname, '../node_modules/@eclipse-daanse/tsm/package.json'), 'utf-8'),
).version as string

/**
 * The app is a TSM host like Gene and XDP: it loads the bundles at runtime
 * from /bundles instead of importing them. In dev that is ../dist/bundles,
 * served as is (no transform — they are built output); the build copies them
 * next to the app.
 */
function bundleRepository(): Plugin {
  return {
    name: 'emf-odata-ui:bundles',
    configureServer(server) {
      server.middlewares.use('/bundles', (req, res, next) => {
        const file = resolve(bundles, `.${decodeURIComponent((req.url ?? '/').split('?')[0])}`)
        if (!file.startsWith(bundles) || !existsSync(file)) return next()
        res.setHeader('Content-Type', file.endsWith('.json') ? 'application/json' : 'text/javascript')
        res.setHeader('Cache-Control', 'no-store')
        res.end(readFileSync(file))
      })
    },
    closeBundle() {
      if (!existsSync(bundles)) throw new Error('dist/bundles is missing — run `npm run bundles` first')
      cpSync(bundles, resolve(__dirname, 'dist/bundles'), { recursive: true })
    },
  }
}

export default defineConfig({
  plugins: [vue(), bundleRepository()],
  define: { __TSM_VERSION__: JSON.stringify(tsmVersion) },
  server: { port: 5174 },
  build: { target: 'es2022' },
})
