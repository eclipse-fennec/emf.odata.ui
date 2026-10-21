/**
 * odata.diagram — the entity types of a service and their links as a diagram.
 *
 * Its own bundle: it carries Vue Flow (bundled — neither host shares it), and
 * a host that only wants the query need not load it. odata.query picks it up
 * when present and offers a "Modell" view.
 */
import type { ModuleContext } from '@eclipse-daanse/tsm'
import { markRaw } from 'vue'
import EntityDiagram from './EntityDiagram.vue'
import { ODATA_DIAGRAM, type ODataDiagramService } from './types'

export * from './types'

export function activate(context: ModuleContext): void {
  const service: ODataDiagramService = { component: markRaw(EntityDiagram) }
  context.services.register(ODATA_DIAGRAM, service)
}

export function deactivate(context: ModuleContext): void {
  context.services.unregister(ODATA_DIAGRAM)
}
