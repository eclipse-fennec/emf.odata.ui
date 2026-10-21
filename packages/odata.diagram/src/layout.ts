/**
 * Where the boxes go. A pure function of the model, so it can be tested and
 * reasoned about without a canvas.
 *
 * Two arrangements:
 * - **focus** — one type in the middle, the types linking to it on the left,
 *   the types it links to on the right. Large services (hundreds of types,
 *   SAP, the Fennec example's own metamodel) stay readable this way.
 * - **all** — every type in a grid, as Gene's atlas diagram does; capped,
 *   since a few hundred boxes are no picture any more.
 */
import type { InjectionKey } from 'vue'
import type { EntityTypeModel, ServiceModel } from '../../odata.core/src/types'

export interface TypeNodeData {
  name: string
  /** Without the namespace — what the header shows */
  short: string
  /** The entity sets of this type: a click opens one in the query */
  sets: string[]
  key: string[]
  properties: { name: string; type: string }[]
  /** Properties beyond the shown ones */
  more: number
  navigations: { name: string; target: string; collection: boolean }[]
  focused: boolean
}

export interface LayoutNode {
  id: string
  type: 'entityType'
  position: { x: number; y: number }
  data: TypeNodeData
}

export interface LayoutEdge {
  id: string
  source: string
  target: string
  label: string
  collection: boolean
}

/** How a box tells the diagram that one of its entity sets was clicked. */
export const OPEN_SET: InjectionKey<(set: string) => void> = Symbol('odata.diagram.open')

export const MAX_ALL = 80
const MAX_PROPERTIES = 10
// Wide enough for a box (up to 300px, more in hosts with larger type) plus the link label between columns.
const COLUMN = 460
const GAP = 36
const HEADER = 52
const ROW = 17

export function shortName(qualified: string): string {
  return qualified.slice(qualified.lastIndexOf('.') + 1)
}

/** `Edm.String` → `String`, `NS.Color` → `Color`, `Collection(Edm.Int32)` → `Int32[]`. */
function typeLabel(type: string): string {
  const element = /^Collection\((.+)\)$/.exec(type)?.[1]
  return element ? `${typeLabel(element)}[]` : shortName(type)
}

function nodeData(model: ServiceModel, type: EntityTypeModel, focused: boolean): TypeNodeData {
  const shown = type.properties.slice(0, MAX_PROPERTIES)
  return {
    name: type.name,
    short: shortName(type.name),
    sets: model.entitySets.filter((s) => s.entityType.name === type.name).map((s) => s.name),
    key: [...type.key],
    properties: shown.map((p) => ({ name: p.name, type: typeLabel(p.type) })),
    more: type.properties.length - shown.length,
    navigations: type.navigationProperties.map((n) => ({ name: n.name, target: shortName(n.target), collection: n.collection })),
    focused,
  }
}

/** An estimate good enough to stack boxes without overlap; the canvas measures the real one. */
function height(d: TypeNodeData): number {
  return HEADER + ROW * (d.properties.length + (d.more > 0 ? 1 : 0) + d.navigations.length) + 12
}

function stack(x: number, items: TypeNodeData[]): LayoutNode[] {
  const total = items.reduce((sum, d) => sum + height(d) + GAP, -GAP)
  let y = -total / 2
  return items.map((d) => {
    const node: LayoutNode = { id: d.name, type: 'entityType', position: { x, y }, data: d }
    y += height(d) + GAP
    return node
  })
}

/**
 * The links between the placed types, one line per pair: a link and its
 * partner (`Product.Category` and `Category.Products`) share it, labelled
 * with both — two lines would only loop around the boxes. Links to types not
 * on the canvas are listed in the box only.
 */
function edgesBetween(types: EntityTypeModel[]): LayoutEdge[] {
  const placed = new Set(types.map((t) => t.name))
  const byPair = new Map<string, LayoutEdge>()
  for (const t of types) {
    for (const nav of t.navigationProperties) {
      // A type linking to itself would draw a loop over its own box; its list says enough.
      if (!placed.has(nav.target) || nav.target === t.name) continue
      const label = `${nav.name} ${nav.collection ? '[*]' : '[0..1]'}`
      const pair = [t.name, nav.target].sort().join(' ')
      const known = byPair.get(pair)
      if (known) {
        byPair.set(pair, { ...known, label: `${known.label} · ${label}`, collection: known.collection || nav.collection })
      } else {
        byPair.set(pair, { id: `${t.name}/${nav.name}`, source: t.name, target: nav.target, label, collection: nav.collection })
      }
    }
  }
  return [...byPair.values()]
}

export function focusLayout(model: ServiceModel, focus: string): { nodes: LayoutNode[]; edges: LayoutEdge[] } {
  const center = model.entityTypes.get(focus)
  if (!center) return { nodes: [], edges: [] }
  const outgoing = new Map<string, EntityTypeModel>()
  for (const nav of center.navigationProperties) {
    const t = model.entityTypes.get(nav.target)
    if (t && t.name !== center.name) outgoing.set(t.name, t)
  }
  const incoming = new Map<string, EntityTypeModel>()
  for (const t of model.entityTypes.values()) {
    if (t.name === center.name || outgoing.has(t.name)) continue
    if (t.navigationProperties.some((n) => n.target === center.name)) incoming.set(t.name, t)
  }
  const byName = (a: EntityTypeModel, b: EntityTypeModel) => a.name.localeCompare(b.name)
  const left = [...incoming.values()].sort(byName)
  const right = [...outgoing.values()].sort(byName)
  const nodes = [
    ...stack(-COLUMN, left.map((t) => nodeData(model, t, false))),
    ...stack(0, [nodeData(model, center, true)]),
    ...stack(COLUMN, right.map((t) => nodeData(model, t, false))),
  ]
  return { nodes, edges: edgesBetween([center, ...left, ...right]) }
}

/** Types with an entity set first — those are what can be queried. */
export function allLayout(model: ServiceModel): { nodes: LayoutNode[]; edges: LayoutEdge[]; capped: boolean } {
  const withSet = new Set(model.entitySets.map((s) => s.entityType.name))
  const types = [...model.entityTypes.values()]
    .sort((a, b) => Number(withSet.has(b.name)) - Number(withSet.has(a.name)) || a.name.localeCompare(b.name))
    .slice(0, MAX_ALL)
  const cols = Math.max(1, Math.min(5, Math.ceil(Math.sqrt(types.length))))
  const nodes: LayoutNode[] = []
  let y = 0
  for (let i = 0; i < types.length; i += cols) {
    const row = types.slice(i, i + cols).map((t) => nodeData(model, t, false))
    row.forEach((d, c) => nodes.push({ id: d.name, type: 'entityType', position: { x: c * COLUMN, y }, data: d }))
    y += Math.max(...row.map(height)) + GAP * 2
  }
  return { nodes, edges: edgesBetween(types), capped: model.entityTypes.size > MAX_ALL }
}
