/**
 * The standalone OData query app — a TSM host of its own.
 *
 * It does what Gene and XDP do with these bundles: offer the shared libraries
 * to the runtime, discover the repository, load what it needs, take the
 * workbench from the service registry. Nothing of the bundles is imported, so
 * the app proves the bundles the same way the other hosts use them.
 */
import * as Vue from 'vue'
import * as tsmLibrary from '@eclipse-daanse/tsm'
import { ModuleLoader, PluginRegistry, initTsmRuntime } from '@eclipse-daanse/tsm'
import App from './App.vue'
import './app.css'

declare const __TSM_VERSION__: string

/** What the app shows, in load order. */
const MODULES = ['odata.core', 'odata.query']
/** Loaded first when the repository has it; the workbench then offers a model view. */
const OPTIONAL = ['odata.diagram']

async function start() {
  const runtime = initTsmRuntime()
  runtime.register('vue', Vue, Vue.version, 'app')
  runtime.register('@eclipse-daanse/tsm', tsmLibrary, __TSM_VERSION__, 'app')

  const registry = new PluginRegistry()
  registry.addRepository({ id: 'emf.odata.ui', name: 'emf.odata.ui', url: new URL('bundles', document.baseURI).href })
  await registry.discoverAll()

  const manifests = registry.getManifests().filter((m) => MODULES.includes(m.id) || OPTIONAL.includes(m.id))
  const missing = MODULES.filter((id) => !manifests.some((m) => m.id === id))
  if (missing.length > 0) throw new Error(`Bundles fehlen im Repository: ${missing.join(', ')} — \`npm run bundles\``)

  const loader = new ModuleLoader({ continueOnError: false })
  loader.register(manifests)
  const order = [...OPTIONAL, ...MODULES].filter((id) => manifests.some((m) => m.id === id))
  for (const id of order) {
    await loader.loadModule(manifests.find((m) => m.id === id)!, { awaitCascade: true })
  }

  const workbench = loader.getServiceRegistry().get<{ component: Vue.Component }>('odata.workbench')
  if (!workbench) throw new Error('odata.query hat keine Workbench registriert')

  Vue.createApp(App, { workbench: workbench.component }).mount('#app')
}

start().catch((err: unknown) => {
  console.error(err)
  document.getElementById('app')!.innerHTML =
    `<pre class="boot-error">Start fehlgeschlagen:\n${String(err instanceof Error ? err.message : err)}</pre>`
})
