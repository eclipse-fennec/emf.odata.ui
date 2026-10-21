<script setup lang="ts">
/** One page of results as a table, with paging above it. */
import { computed } from 'vue'
import type { EntitySetModel, ExpandItem, Grouping, QueryResult, ServiceModel } from '../../../odata.core/src/types'

const props = defineProps<{
  result: QueryResult
  entitySet: EntitySetModel
  select: string[]
  expand: ExpandItem[]
  group: Grouping | null
  model: ServiceModel
  /** Rows before this page */
  offset: number
  hasPrevious: boolean
  hasNext: boolean
  running: boolean
}>()
const emit = defineEmits<{ page: [direction: 1 | -1] }>()

interface Column {
  key: string
  /** The text in the cell */
  text: (row: Record<string, unknown>) => string
  /** The full value on hover — for a list, the list */
  title: (row: Record<string, unknown>) => string
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

/** The rows' own keys, sampled — what a server sends without `$select`. */
function present(rows: readonly Record<string, unknown>[]): Set<string> {
  const keys = new Set<string>()
  for (const row of rows.slice(0, 100)) for (const k of Object.keys(row)) if (!k.includes('@')) keys.add(k)
  return keys
}

/**
 * The selected columns, in the order of the type; without `$select` what the
 * rows carry. Annotations (`@odata.etag`, …) are not data.
 *
 * Expanded links follow. A to-one link spreads into one column per property
 * (`Category/Name`); a to-many link is one column with the number of
 * entries, the entries themselves on hover.
 */
/** `category/name` in a grouped row is `{ category: { name } }`. */
function atPath(row: Record<string, unknown>, path: string): unknown {
  let value: unknown = row
  for (const step of path.split('/')) {
    value = value && typeof value === 'object' ? (value as Record<string, unknown>)[step] : undefined
  }
  return value
}

const columns = computed<Column[]>(() => {
  // Aggregated rows: the grouped paths, then what was computed — and whatever else the server added.
  if (props.group) {
    const group = props.group
    const named = [...group.by, ...group.aggregates.map((a) => a.alias)]
    // 'Anzahl' is GROUP_COUNT_ALIAS of odata.core, restated — a value would copy core code in.
    const keys = [...named, ...(group.count ? ['Anzahl'] : [])]
    const extra = [...present(props.result.rows)].filter((k) => !keys.some((n) => n.split('/')[0] === k))
    return [...keys, ...extra].map((k) => ({ key: k, text: (r) => cell(atPath(r, k)), title: (r) => cell(atPath(r, k)) }))
  }

  const type = props.entitySet.entityType
  const expanded = new Set(props.expand.map((e) => e.navigation))
  const declared = type.properties.map((p) => p.name)
  const keys = present(props.result.rows)

  const isLink = (n: string) => expanded.has(n) || type.navigationProperties.some((nav) => nav.name === n)
  const own =
    props.select.length > 0
      ? declared.filter((n) => props.select.includes(n))
      : [...declared.filter((n) => keys.has(n)), ...[...keys].filter((n) => !declared.includes(n) && !isLink(n))]
  const out: Column[] = own.map((k) => ({ key: k, text: (r) => cell(r[k]), title: (r) => cell(r[k]) }))

  for (const item of props.expand) {
    const nav = type.navigationProperties.find((n) => n.name === item.navigation)
    if (!nav) continue
    if (nav.collection) {
      out.push({
        key: nav.name,
        text: (r) => (Array.isArray(r[nav.name]) ? `${(r[nav.name] as unknown[]).length} Einträge` : ''),
        title: (r) => cell(r[nav.name]),
      })
      continue
    }
    const target = props.model.entityTypes.get(nav.target)
    const linked = props.result.rows
      .map((r) => r[nav.name])
      .filter((v): v is Record<string, unknown> => !!v && typeof v === 'object')
    const linkedKeys = present(linked)
    const names =
      item.select.length > 0
        ? item.select
        : (target?.properties.map((p) => p.name).filter((n) => linkedKeys.has(n)) ?? [...linkedKeys])
    for (const name of names) {
      const value = (r: Record<string, unknown>) => (r[nav.name] as Record<string, unknown> | null | undefined)?.[name]
      out.push({ key: `${nav.name}/${name}`, text: (r) => cell(value(r)), title: (r) => cell(value(r)) })
    }
  }
  return out
})

const from = computed(() => props.offset + 1)
const to = computed(() => props.offset + props.result.rows.length)
/** A count below the rows on screen is a server counting its page, not the total. */
const total = computed(() => (props.result.count !== null && props.result.count >= to.value ? props.result.count : null))
</script>

<template>
  <div class="oq-result" :class="{ 'oq-result--busy': running }">
    <div class="oq-result__meta">
      <span v-if="result.rows.length === 0">Keine Treffer.</span>
      <span v-else>
        Zeilen {{ from }}–{{ to }}<template v-if="total !== null"> von {{ total }}</template>
      </span>
      <span class="oq-result__pager">
        <button class="oq-button" :disabled="running || !hasPrevious" @click="emit('page', -1)">
          ‹ Zurück
        </button>
        <button class="oq-button" :disabled="running || !hasNext" @click="emit('page', 1)">Weiter ›</button>
      </span>
    </div>
    <div v-if="result.rows.length > 0" class="oq-table-wrap">
      <table class="oq-table">
        <thead>
          <tr>
            <th v-for="c in columns" :key="c.key">{{ c.key }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in result.rows" :key="i">
            <td v-for="c in columns" :key="c.key" :title="c.title(row)">{{ c.text(row) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
