/**
 * odata.xdp — the workbench as a view of the XDP user interface, at `/odata`.
 *
 * XDP's contract (`@xdp/contracts`) is restated structurally: its service id
 * is a plain string and its types vanish at runtime, so a copy is the same
 * contract — the same reasoning XDP itself gives for copying contracts into
 * its bundles.
 */
import type { ModuleContext } from '@eclipse-daanse/tsm'
import { defineComponent, h, markRaw, type Component } from 'vue'
import type { ODataWorkbenchService } from '../../odata.query/src/types'

/** `XdpView` from @xdp/contracts */
interface XdpView {
  readonly title: string
  readonly label?: string
  readonly icon?: string
  readonly component: Component
  readonly wide?: boolean
}

const XDP_VIEW = 'xdp.view'
const TITLE = 'OData-Abfrage'

/** A cylinder, in the stroke style of XDP's menu icons (content of <svg>). */
const ICON =
  '<ellipse cx="12" cy="5" rx="8" ry="3"/><path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5"/><path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3"/>'

let view: XdpView | null = null

/**
 * An XDP view brings its own page head — h1 and .intro, styled by XDP's
 * shared sheet; the shell only gives the frame. `oq--xdp` switches the
 * workbench to XDP's controls (odata.query's xdp.css).
 */
function page(workbench: Component): Component {
  return defineComponent({
    name: 'ODataXdpView',
    setup: () => () =>
      h('section', { class: 'oq-xdp' }, [
        h('h1', TITLE),
        h('p', { class: 'intro' }, [
          'Einen OData-Dienst über sein ',
          h('code', '$metadata'),
          ' öffnen, Abfragen zusammenstellen, Ergebnisse lesen und Verknüpfungen folgen.',
        ]),
        h(workbench, { class: 'oq--xdp' }),
      ]),
  })
}

export function activate(context: ModuleContext): void {
  const workbench = context.services.get<ODataWorkbenchService>('odata.workbench')
  if (!workbench) throw new Error('odata.xdp: the odata.workbench service is missing — is odata.query loaded?')

  view = {
    title: TITLE,
    label: 'OData',
    icon: ICON,
    component: markRaw(page(workbench.component)),
    wide: true,
  }
  context.services.register(XDP_VIEW, view, { properties: { view: 'odata', order: 60 } })
}

/** The registration is module-scoped; tsm withdraws it on deactivation. */
export function deactivate(): void {
  view = null
}
