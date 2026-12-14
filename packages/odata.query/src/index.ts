/**
 * odata.query — the query workbench as a Vue component.
 *
 * Needs `vue` from the host and the `odata.client` service from odata.core;
 * uses `odata.diagram` when it is there. Registers the workbench, bound to
 * those, as `odata.workbench`.
 */
import type { ModuleContext } from '@eclipse-daanse/tsm'
import { defineComponent, h, markRaw, type Component } from 'vue'
import type { ODataClient } from '../../odata.core/src/types'
import ODataWorkbench from './components/ODataWorkbench.vue'
import { ODATA_WORKBENCH, type ODataWorkbenchService } from './types'
import './workbench.css'
import './xdp.css'

export * from './types'

export function activate(context: ModuleContext): void {
  const client = context.services.get<ODataClient>('odata.client')
  if (!client) throw new Error('odata.query: the odata.client service is missing — is odata.core loaded?')

  // The host renders this one; it passes its props and listeners through and
  // adds the client. The diagram is optional and looked up when a workbench
  // is created, not at activation: hosts load it in an order of their own
  // (Gene follows dependencies only, XDP loads everything at once).
  const Bound = defineComponent({
    name: 'ODataWorkbenchBound',
    inheritAttrs: false,
    setup(_props, { attrs }) {
      const diagram = context.services.get<{ component: Component }>('odata.diagram')?.component
      return () => h(ODataWorkbench, { ...attrs, client, diagram })
    },
  })

  const service: ODataWorkbenchService = { component: markRaw(Bound) }
  context.services.register(ODATA_WORKBENCH, service)
}

export function deactivate(context: ModuleContext): void {
  context.services.unregister(ODATA_WORKBENCH)
}
