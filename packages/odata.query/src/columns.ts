/**
 * Which columns a result has, and what each shows — shared by the table and
 * the CSV export, so the file holds what the screen shows.
 */
import type { EntityTypeModel, ExpandItem, Grouping, ServiceModel } from '../../odata.core/src/types'

export type Row = Record<string, unknown>

export interface Column {
  key: string
  /** The text in the cell */
  text: (row: Row) => string
  /** The full value — on hover in the table, as is in the CSV */
  value: (row: Row) => string
  /**
   * An expanded to-many link: its entries per row and the columns to show
   * them with — the table unfolds them beneath the row.
   */
  entries?: { of: (row: Row) => Row[]; columns: Column[] }
}

export interface ColumnInput {
  rows: readonly Row[]
  type: EntityTypeModel
  select: string[]
  expand: ExpandItem[]
  group: Grouping | null
  model: ServiceModel
}

/** The full value, structured ones as JSON — on hover and in the CSV. */
export function cell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

/** Fields that name a structured value — the first one filled stands for it. */
const LABELS = ['name', 'title', 'label', 'fn', 'about', 'id', 'identifier']

/**
 * A value as a person reads it, for the cell. A collection lists its items;
 * a literal (`{ value, lang }`, `{ value, datatype }`) is its value; another
 * structure is its name, else its filled fields. The full value stays on hover.
 */
export function readable(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (Array.isArray(value)) return value.map(readable).filter((t) => t !== '').join(', ')
  if (typeof value !== 'object') return String(value)
  const o = value as Row
  const fields = Object.keys(o).filter((k) => !k.includes('@'))
  if ('value' in o && fields.every((k) => k === 'value' || k === 'lang' || k === 'language' || k === 'datatype')) {
    return readable(o.value)
  }
  for (const k of LABELS) {
    const t = readable(o[k])
    if (t !== '') return t
  }
  return fields
    .map((k) => [k, readable(o[k])])
    .filter(([, t]) => t !== '')
    .map(([k, t]) => `${k}: ${t}`)
    .join('; ')
}

/** The rows' own keys, sampled — what a server sends without `$select`. */
function present(rows: readonly Row[]): Set<string> {
  const keys = new Set<string>()
  for (const row of rows.slice(0, 100)) for (const k of Object.keys(row)) if (!k.includes('@')) keys.add(k)
  return keys
}

/** `category/name` in a grouped row is `{ category: { name } }`. */
function atPath(row: Row, path: string): unknown {
  let value: unknown = row
  for (const step of path.split('/')) {
    value = value && typeof value === 'object' ? (value as Row)[step] : undefined
  }
  return value
}

/**
 * The selected columns, in the order of the type; without `$select` what the
 * rows carry. Annotations (`@odata.etag`, …) are not data.
 *
 * Expanded links follow. A to-one link spreads into one column per property
 * (`Category/Name`); a to-many link is one column with the number of
 * entries, the entries themselves as its value.
 */
export function columnsFor({ rows, type, select, expand, group, model }: ColumnInput): Column[] {
  const plain = (k: string, get: (r: Row) => unknown): Column => ({
    key: k,
    text: (r) => readable(get(r)),
    value: (r) => cell(get(r)),
  })

  // Aggregated rows: the grouped paths, then what was computed — and whatever else the server added.
  if (group) {
    const named = [...group.by, ...group.aggregates.map((a) => a.alias)]
    // 'Anzahl' is GROUP_COUNT_ALIAS of odata.core, restated — a value would copy core code in.
    const keys = [...named, ...(group.count ? ['Anzahl'] : [])]
    const extra = [...present(rows)].filter((k) => !keys.some((n) => n.split('/')[0] === k))
    return [...keys, ...extra].map((k) => plain(k, (r) => atPath(r, k)))
  }

  const expanded = new Set(expand.map((e) => e.navigation))
  const declared = type.properties.map((p) => p.name)
  const keys = present(rows)
  const isLink = (n: string) => expanded.has(n) || type.navigationProperties.some((nav) => nav.name === n)
  const own =
    select.length > 0
      ? declared.filter((n) => select.includes(n) || type.key.includes(n))
      : [...declared.filter((n) => keys.has(n)), ...[...keys].filter((n) => !declared.includes(n) && !isLink(n))]
  const out = own.map((k) => plain(k, (r) => r[k]))

  for (const item of expand) {
    const nav = type.navigationProperties.find((n) => n.name === item.navigation)
    if (!nav) continue
    if (nav.collection) {
      const of = (r: Row): Row[] => (Array.isArray(r[nav.name]) ? (r[nav.name] as Row[]) : [])
      const entries = rows.flatMap(of)
      const target = model.entityTypes.get(nav.target)
      const entryKeys = present(entries)
      // The nested $select if there is one, else what the entries carry, in the order of their type.
      const names =
        item.select.length > 0
          ? item.select
          : [
              ...(target?.properties.map((p) => p.name).filter((n) => entryKeys.has(n)) ?? []),
              ...[...entryKeys].filter(
                (n) => !target?.properties.some((p) => p.name === n) && !target?.navigationProperties.some((x) => x.name === n),
              ),
            ]
      out.push({
        key: nav.name,
        text: (r) => {
          const n = of(r).length
          return Array.isArray(r[nav.name]) ? `${n} ${n === 1 ? 'Eintrag' : 'Einträge'}` : ''
        },
        value: (r) => cell(r[nav.name]),
        entries: { of, columns: names.map((k) => plain(k, (e) => e[k])) },
      })
      continue
    }
    const target = model.entityTypes.get(nav.target)
    const linked = rows.map((r) => r[nav.name]).filter((v): v is Row => !!v && typeof v === 'object')
    const linkedKeys = present(linked)
    const names =
      item.select.length > 0
        ? item.select
        : (target?.properties.map((p) => p.name).filter((n) => linkedKeys.has(n)) ?? [...linkedKeys])
    for (const name of names) {
      out.push(plain(`${nav.name}/${name}`, (r) => (r[nav.name] as Row | null | undefined)?.[name]))
    }
  }
  return out
}
