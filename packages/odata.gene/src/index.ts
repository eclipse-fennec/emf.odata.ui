/**
 * odata.gene — the workbench inside Gene.
 *
 * Gene's perspectives pick a navigator for the top left (the first `left`
 * panel) and open their `center` panels as tabs; a perspective without a
 * navigator is not switched to at all. So there are two panels: the services
 * navigator on the left and the workbench as a tab, sharing the service on
 * screen through ./services.
 *
 * Gene's registries are reached as services only. Their types are declared
 * structurally here instead of imported, so this bundle does not depend on
 * Gene's sources and nothing of Gene is copied into it.
 */
import type { ModuleContext } from '@eclipse-daanse/tsm'
import { defineComponent, h, markRaw } from 'vue'
import type { ODataWorkbenchService } from '../../odata.query/src/types'
import ODataNavigator from './ODataNavigator.vue'
import { current, remember } from './services'
import './gene.css'

interface Registry {
  register(definition: Record<string, unknown> & { id: string }): void
  unregister(id: string): void
}

interface PerspectiveManagerLike {
  registry: Registry
}

const PERSPECTIVE = 'odata'
const NAVIGATOR = 'odata-services'
const WORKBENCH = 'odata-workbench'

export function activate(context: ModuleContext): void {
  const workbench = context.services.get<ODataWorkbenchService>('odata.workbench')
  const perspectives = context.services.get<PerspectiveManagerLike>('ui.registry.perspectives')
  const panels = context.services.get<Registry>('ui.registry.panels')
  const activities = context.services.get<Registry>('ui.registry.activities')
  if (!workbench || !perspectives || !panels || !activities) {
    context.log.warn('odata.gene: workbench or Gene UI registries missing — nothing registered')
    return
  }

  const WorkbenchTab = defineComponent({
    name: 'ODataGeneWorkbench',
    setup: () => () =>
      h('div', { class: 'oq-gene' }, [
        h(workbench.component, { serviceUrl: current.value, 'onUpdate:serviceUrl': remember }),
      ]),
  })

  perspectives.registry.register({
    id: PERSPECTIVE,
    name: 'OData',
    icon: 'pi pi-database',
    requiresWorkspace: false,
    order: 85,
    defaultLayout: { left: [NAVIGATOR], center: [WORKBENCH], right: [], bottom: [] },
    defaultVisibility: { left: true, right: false, bottom: false },
  })
  panels.register({
    id: NAVIGATOR,
    title: 'OData-Dienste',
    icon: 'pi pi-database',
    component: markRaw(ODataNavigator),
    perspectives: [PERSPECTIVE],
    defaultLocation: 'left',
    defaultOrder: 0,
  })
  panels.register({
    id: WORKBENCH,
    title: 'OData-Abfrage',
    icon: 'pi pi-database',
    component: markRaw(WorkbenchTab),
    perspectives: [PERSPECTIVE],
    defaultLocation: 'center',
  })
  activities.register({
    id: PERSPECTIVE,
    icon: 'pi pi-database',
    label: 'OData',
    tooltip: 'OData-Dienste abfragen',
    panelId: NAVIGATOR,
    perspectiveId: PERSPECTIVE,
    order: 25,
    perspectives: [PERSPECTIVE],
  })
}

export function deactivate(context: ModuleContext): void {
  context.services.get<Registry>('ui.registry.activities')?.unregister(PERSPECTIVE)
  const panels = context.services.get<Registry>('ui.registry.panels')
  panels?.unregister(WORKBENCH)
  panels?.unregister(NAVIGATOR)
  context.services.get<PerspectiveManagerLike>('ui.registry.perspectives')?.registry.unregister(PERSPECTIVE)
}
