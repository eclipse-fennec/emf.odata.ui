import type { Component } from 'vue'

/**
 * Registered by odata.diagram as `odata.diagram`.
 *
 * Props of the component: `model: ServiceModel`, `focus?: string` (qualified
 * entity type). Event: `open(entitySet)` — the user wants to query that set.
 */
export interface ODataDiagramService {
  readonly component: Component
}

export const ODATA_DIAGRAM = 'odata.diagram'
