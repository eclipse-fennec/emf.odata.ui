/**
 * Where the boxes go. A pure function of the model, so it can be tested and
 * reasoned about without a canvas.
 *
 * Two arrangements:
 * - **overview** — every type as a compact box (name, sets, counts) in a
 *   grid, linked types placed near each other; what a service consists of,
 *   at a glance. The start page once a service is loaded.
 * - **focus** — one type in the middle with all its fields, the types
 *   linking to it on the left, the types it links to on the right. Large
 *   services (hundreds of types, SAP) stay readable this way.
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
  /** Overview box: name, sets and counts only */
  compact: boolean
  propertyCount: number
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

/** Compact boxes are small; past this many even they are no picture any more. */
export const MAX_OVERVIEW = 200
const MAX_PROPERTIES = 10
// Wide enough for a box (up to 300px, more in hosts with larger type) plus the link label between columns.
const COLUMN = 460
const GAP = 36
const HEADER = 52
const ROW = 17
const COMPACT_WIDTH = 250
const COMPACT_HEIGHT = 120
/** A box with fields is up to 300px wide; the rest is room for the lines between columns. */
const FIELDS_WIDTH = 360

export function shortName(qualified: string): string {
  return qualified.slice(qualified.lastIndexOf('.') + 1)
}

/** `Edm.String` → `String`, `NS.Color` → `Color`, `Collection(Edm.Int32)` → `Int32[]`. */
function typeLabel(type: string): string {
  const element = /^Collection\((.+)\)$/.exec(type)?.[1]
  return element ? `${typeLabel(element)}[]` : shortName(type)
}

function nodeData(model: ServiceModel, type: EntityTypeModel, focused: boolean, compact = false): TypeNodeData {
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
    compact,
    propertyCount: type.properties.length,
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

/**
 * Linked types side by side: a breadth-first walk from the best-connected
 * type, each next type taken from the neighbours of those already placed.
 * Unlinked types come last. Cheap, and on a grid it keeps most lines short.
 */
function neighbourOrder(types: EntityTypeModel[]): EntityTypeModel[] {
  const byName = new Map(types.map((t) => [t.name, t]))
  const links = new Map<string, Set<string>>(types.map((t) => [t.name, new Set<string>()]))
  for (const t of types) {
    for (const n of t.navigationProperties) {
      if (!byName.has(n.target) || n.target === t.name) continue
      links.get(t.name)!.add(n.target)
      links.get(n.target)!.add(t.name)
    }
  }
  const degree = (name: string) => links.get(name)!.size
  const remaining = [...types].sort((a, b) => degree(b.name) - degree(a.name) || a.name.localeCompare(b.name))
  const placed = new Set<string>()
  const order: EntityTypeModel[] = []
  while (remaining.some((t) => !placed.has(t.name))) {
    const start = remaining.find((t) => !placed.has(t.name))!
    const queue = [start.name]
    placed.add(start.name)
    while (queue.length > 0) {
      const name = queue.shift()!
      order.push(byName.get(name)!)
      const next = [...links.get(name)!].filter((n) => !placed.has(n)).sort((a, b) => degree(b) - degree(a) || a.localeCompare(b))
      for (const n of next) {
        placed.add(n)
        queue.push(n)
      }
    }
  }
  return order
}

/**
 * Every type, linked ones near each other, without link labels — the boxes
 * list their links themselves. With `fields` the boxes show properties and
 * links as in the focus view, otherwise name, sets and counts only (for
 * models too large to read box by box).
 *
 * Types without any link (views, lookup tables) form a block of their own
 * below — they would only stretch the lines between the others.
 */
export function overviewLayout(
  model: ServiceModel,
  fields = true,
): { nodes: LayoutNode[]; edges: LayoutEdge[]; capped: boolean } {
  const types = neighbourOrder([...model.entityTypes.values()]).slice(0, MAX_OVERVIEW)
  const data = new Map(types.map((t) => [t.name, nodeData(model, t, false, !fields)]))
  const cellHeight = (d: TypeNodeData) => (fields ? height(d) + GAP : COMPACT_HEIGHT)
  const cellWidth = fields ? FIELDS_WIDTH : COMPACT_WIDTH

  // Columns so the grid has the shape of the canvas (about 3:2), measured with the average box.
  const average = types.reduce((sum, t) => sum + cellHeight(data.get(t.name)!), 0) / Math.max(1, types.length)
  const cols = Math.max(1, Math.min(10, Math.ceil(Math.sqrt(types.length * (average / cellWidth) * 1.5))))

  const linked = new Set(edgesBetween(types).flatMap((e) => [e.source, e.target]))
  const blocks = [types.filter((t) => linked.has(t.name)), types.filter((t) => !linked.has(t.name))]
  const nodes: LayoutNode[] = []
  let top = 0
  for (const block of blocks) {
    for (let i = 0; i < block.length; i += cols) {
      // Each row as high as its highest box, so a long one does not run into the next row.
      const row = block.slice(i, i + cols).map((t) => data.get(t.name)!)
      row.forEach((d, c) => nodes.push({ id: d.name, type: 'entityType', position: { x: c * cellWidth, y: top }, data: d }))
      top += Math.max(...row.map(cellHeight))
    }
    if (block.length > 0) top += fields ? GAP * 2 : COMPACT_HEIGHT / 2
  }
  const edges = edgesBetween(types).map((e) => ({ ...e, label: '' }))
  return { nodes, edges, capped: model.entityTypes.size > MAX_OVERVIEW }
}
