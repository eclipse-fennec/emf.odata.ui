import type { Component } from 'vue'

/**
 * Registered by odata.query as `odata.workbench`: the query workbench as a
 * ready-bound component. A host only renders it — the client is wired in.
 *
 * Props of the component:
 * - `serviceUrl?: string` — loaded on mount
 * - `query?: QueryState` — applied once the service's metadata is in
 * - `lockService?: boolean` — hides the service field (a host that already
 *   knows which service it shows, the DCAT viewer for one)
 * - `serviceIn?: string` — a selector in the host's page (its top bar) where
 *   the open service's line goes; the form for choosing one stays in place
 *
 * Events: `update:serviceUrl`, `update:query` — for a host that keeps the
 * state in its own URL.
 */
export interface ODataWorkbenchService {
  readonly component: Component
}

export const ODATA_WORKBENCH = 'odata.workbench'

/** Whether an entity set can group: announced or probed yes, probed no, or still asking. */
export type ApplySupport = 'yes' | 'no' | 'checking'
