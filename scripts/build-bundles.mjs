#!/usr/bin/env node
/**
 * Builds every package with a manifest.json into a TSM bundle and lays the
 * results out as a static plugin repository:
 *
 *   dist/bundles/
 *   ├── index.json              repository index, read by PluginRegistry.discoverAll()
 *   └── <id>/
 *       ├── manifest.json       entry rewritten to index.js
 *       └── index.js            one ES module, CSS injected at import
 *
 * Shared libraries are rewritten to `__tsm__.require(…)` by the tsm plugin.
 * Both hosts answer that: Gene registers its libraries into the runtime
 * itself, XDP's platform.vue registers its import-map instances. One bundle,
 * two hosts — as long as it asks for nothing but what both of them share.
 */
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'vite'
import vue from '@vitejs/plugin-vue'
import { tsmPlugin } from '@eclipse-daanse/tsm/vite'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const packagesDir = join(root, 'packages')
const outDir = join(root, 'dist', 'bundles')

/**
 * What a bundle may take from the host. Deliberately only what Gene and XDP
 * both provide in compatible versions: vue-router is 4 in Gene and 5 in XDP,
 * PrimeVue exists only in Gene.
 */
const SHARED_MODULES = ['vue', '@eclipse-daanse/tsm']

const packages = readdirSync(packagesDir)
  .filter((dir) => existsSync(join(packagesDir, dir, 'manifest.json')))
  .map((dir) => ({ dir: join(packagesDir, dir), manifest: JSON.parse(readFileSync(join(packagesDir, dir, 'manifest.json'), 'utf-8')) }))

function isExternal(source) {
  return source.startsWith('tsm:') || SHARED_MODULES.some((m) => source === m || source.startsWith(`${m}/`))
}

/** Puts the extracted CSS into the entry; a reload replaces the block instead of stacking it. */
function inlineCss(id) {
  return {
    name: 'emf-odata-ui:inline-css',
    enforce: 'post',
    generateBundle(_options, bundle) {
      const styles = Object.entries(bundle).filter(([name, file]) => name.endsWith('.css') && file.type === 'asset')
      const entry = Object.values(bundle).find((file) => file.type === 'chunk' && file.isEntry)
      if (!entry || styles.length === 0) return
      const css = styles.map(([, file]) => String(file.source)).join('\n')
      entry.code =
        `(function(){if(typeof document==='undefined')return;var i=${JSON.stringify(id)},` +
        `s=document.querySelector('style[data-tsm-module="'+i+'"]');` +
        `if(!s){s=document.createElement('style');s.setAttribute('data-tsm-module',i);document.head.appendChild(s);}` +
        `s.textContent=${JSON.stringify(css)};})();\n` +
        entry.code
      for (const [name] of styles) delete bundle[name]
    },
  }
}

/**
 * A bundle may take *types* from a sibling package — they vanish — but no
 * code: a copy would outlive the bundle it came from and split its state.
 */
function boundary(pkgDir) {
  return {
    name: 'emf-odata-ui:boundary',
    generateBundle(_options, bundle) {
      for (const file of Object.values(bundle)) {
        if (file.type !== 'chunk') continue
        const foreign = Object.keys(file.modules).filter((m) => {
          if (!m.startsWith(packagesDir + sep)) return false
          return !m.startsWith(pkgDir + sep)
        })
        if (foreign.length > 0) {
          this.error(`code of another bundle was copied in: ${foreign.map((m) => relative(root, m)).join(', ')} — import it as a type, use its service at runtime`)
        }
      }
    },
  }
}

rmSync(outDir, { recursive: true, force: true })
mkdirSync(outDir, { recursive: true })

for (const { dir, manifest } of packages) {
  const id = manifest.id
  const target = join(outDir, id)
  await build({
    root: dir,
    configFile: false,
    logLevel: 'warn',
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    plugins: [vue(), tsmPlugin({ useRenderChunk: true, sharedModules: SHARED_MODULES }), inlineCss(id), boundary(dir)],
    build: {
      target: 'es2022',
      minify: false,
      sourcemap: true,
      outDir: target,
      emptyOutDir: true,
      lib: { entry: join(dir, manifest.entry), formats: ['es'], fileName: () => 'index.js' },
      rollupOptions: {
        external: isExternal,
        output: { exports: 'named', inlineDynamicImports: true },
      },
    },
  })

  writeFileSync(join(target, 'manifest.json'), JSON.stringify({ ...manifest, entry: 'index.js' }, null, 2) + '\n')

  // Externals check: a bundled vue would be a second instance and break reactivity.
  const code = readFileSync(join(target, 'index.js'), 'utf-8')
  if (/function\s+createRenderer\b|const\s+version\s*=\s*["']3\.\d/.test(code)) {
    console.error(`✗ ${id}: vue was bundled`)
    process.exit(1)
  }
  const requires = [...new Set([...code.matchAll(/__tsm__\.require\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]))]
  console.log(`✓ ${id.padEnd(12)} ${(code.length / 1024).toFixed(0).padStart(4)} kB  shared: ${requires.join(', ') || '—'}`)
}

writeFileSync(
  join(outDir, 'index.json'),
  JSON.stringify(
    {
      name: 'emf.odata.ui',
      description: 'OData query workbench — TSM bundles for Gene, XDP and the standalone app',
      version: JSON.parse(readFileSync(join(root, 'package.json'), 'utf-8')).version,
      modules: packages.map((p) => p.manifest.id),
    },
    null,
    2,
  ) + '\n',
)
// For `npm run serve:bundles`: without no-store the browser keeps the old module after a rebuild.
writeFileSync(
  join(outDir, 'serve.json'),
  JSON.stringify({ headers: [{ source: '**', headers: [{ key: 'Cache-Control', value: 'no-store' }] }] }, null, 2) + '\n',
)
cpSync(join(root, 'LICENSE'), join(outDir, 'LICENSE'))
console.log(`→ ${relative(root, outDir)}/index.json (${packages.length} bundles)`)
