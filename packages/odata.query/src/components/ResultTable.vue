<script setup lang="ts">
/**
 * One page of results as a table, with paging and export above it — and the
 * query's `$top`, `$skip` and `$count`, which belong with the rows they shape.
 *
 * Each row offers its links: a click follows `Row(key)/Link`, the workbench
 * turns that into the next query. A row whose key the server left out —
 * a `$select` without it — cannot be followed.
 */
import { computed, ref, watch } from 'vue'
import type {
  EntityTypeModel,
  ExpandItem,
  Grouping,
  NavigationModel,
  ODataClient,
  QueryResult,
  ServiceModel,
} from '../../../odata.core/src/types'
import { columnsFor, type Row } from '../columns'
import GroupChart from './GroupChart.vue'

const props = defineProps<{
  result: QueryResult
  type: EntityTypeModel
  /** The rows are one entity, not a collection: a key is not needed to go on */
  single: boolean
  select: string[]
  expand: ExpandItem[]
  group: Grouping | null
  model: ServiceModel
  client: ODataClient
  /** Rows before this page */
  offset: number
  /** `$top` of the query; `null` leaves the page size to the server */
  top: number | null
  /** `$count` of the query */
  count: boolean
  /** The page on screen, counted from the query's first */
  pageNumber: number
  /** How many pages there are, when the service counted the rows */
  pageCount: number | null
  hasPrevious: boolean
  hasNext: boolean
  running: boolean
  exporting: boolean
}>()
const emit = defineEmits<{
  page: [direction: 1 | -1]
  paging: [change: { top?: number | null; skip?: number; count?: boolean }]
  follow: [row: Row, navigation: NavigationModel]
  export: [scope: 'page' | 'all']
}>()

const columns = computed(() =>
  columnsFor({
    rows: props.result.rows,
    type: props.type,
    select: props.select,
    expand: props.expand,
    group: props.group,
    model: props.model,
  }),
)

/** Numbers sit right, the key is quieter — per column, from what the rows hold. */
const columnClass = computed(() => {
  const keys = new Set(props.group ? [] : props.type.key)
  const rows = props.result.rows
  return new Map(
    columns.value.map((c) => {
      const values = rows.map((r) => c.value(r)).filter((v) => v !== '')
      const numeric = !c.entries && values.length > 0 && values.every((v) => Number.isFinite(Number(v)))
      return [c.key, { 'oq-num': numeric, 'oq-dim': keys.has(c.key) }]
    }),
  )
})

/**
 * A grouping with something to measure can also be drawn: the grouped paths
 * label the bars, the result columns that hold numbers are the measures.
 */
const chartable = computed(() => {
  const g = props.group
  if (!g || g.by.length === 0) return null
  const labels = columns.value.filter((c) => g.by.includes(c.key))
  const measures = columns.value.filter(
    (c) =>
      !g.by.includes(c.key) &&
      props.result.rows.some((r) => c.value(r) !== '') &&
      props.result.rows.every((r) => c.value(r) === '' || Number.isFinite(Number(c.value(r)))),
  )
  return measures.length > 0 ? { labels, measures } : null
})
const view = ref<'table' | 'chart'>('table')

/** Which expanded to-many cells are unfolded: `row/column`. */
const open = ref(new Set<string>())
const isOpen = (row: number, column: string) => open.value.has(`${row}/${column}`)
function toggle(row: number, column: string) {
  const key = `${row}/${column}`
  const next = new Set(open.value)
  if (next.has(key)) next.delete(key)
  else next.add(key)
  open.value = next
}
const nestedColumns = computed(() => columns.value.filter((c) => c.entries))
const allOpen = computed(
  () =>
    nestedColumns.value.length > 0 &&
    props.result.rows.every((r, i) => nestedColumns.value.every((c) => c.entries!.of(r).length === 0 || isOpen(i, c.key))),
)
function toggleAll() {
  const next = new Set<string>()
  if (!allOpen.value) {
    props.result.rows.forEach((r, i) => nestedColumns.value.forEach((c) => c.entries!.of(r).length > 0 && next.add(`${i}/${c.key}`)))
  }
  open.value = next
}
// A new page or query starts folded.
watch(
  () => props.result,
  () => (open.value = new Set()),
)

/** Aggregated rows are no entities; there is nothing to follow from them. */
const links = computed(() => (props.group ? [] : props.type.navigationProperties))

function canFollow(row: Row): boolean {
  return props.single || props.client.keyPredicate(props.type, row) !== null
}

/** An emptied field hands over '' — for `$top` that is "as the server pages". */
function setTop(event: Event) {
  const v = (event.target as HTMLInputElement).value.trim()
  const top = v === '' ? null : Math.max(0, Math.floor(Number(v)))
  if (top === null || Number.isFinite(top)) emit('paging', { top })
}
function setSkip(event: Event) {
  const skip = Math.max(0, Math.floor(Number((event.target as HTMLInputElement).value) || 0))
  emit('paging', { skip })
}

/** A count that cannot be right — a server counting its page — names no page total. */
const pagesKnown = computed(
  () => props.pageCount !== null && props.pageNumber <= props.pageCount && (!props.hasNext || props.pageNumber < props.pageCount),
)

const from = computed(() => props.offset + 1)
const to = computed(() => props.offset + props.result.rows.length)
/** A count below the rows on screen is a server counting its page, not the total. */
const total = computed(() => (props.result.count !== null && props.result.count >= to.value ? props.result.count : null))
</script>

<template>
  <div class="oq-result" :class="{ 'oq-result--busy': running }">
    <div class="oq-result__meta">
      <span class="oq-result__range">
        <span v-if="result.rows.length === 0">Keine Treffer.</span>
        <strong v-else>
          Zeilen {{ from }}–{{ to }}<template v-if="total !== null"> von {{ total }}</template>
        </strong>
        <template v-if="!single">
          <label title="$top — leer: wie der Server seitenweise liefert">
            je Seite
            <input
              class="oq-input oq-input--number"
              type="number"
              min="0"
              placeholder="Server"
              :value="top ?? ''"
              :disabled="running"
              @change="setTop"
            />
          </label>
          <label title="$skip — so viele Zeilen werden übersprungen">
            ab
            <input class="oq-input oq-input--number" type="number" min="0" :value="offset" :disabled="running" @change="setSkip" />
          </label>
          <label class="oq-check" title="$count — die Gesamtzahl mitliefern">
            <input type="checkbox" :checked="count" :disabled="running" @change="emit('paging', { count: !count })" />
            Gesamtzahl
          </label>
        </template>
      </span>
      <span class="oq-result__pager">
        <span v-if="chartable && result.rows.length > 0" class="oq-toggle" role="group" aria-label="Ansicht">
          <button class="oq-button oq-button--small" :class="{ 'oq-button--on': view === 'table' }" @click="view = 'table'">Tabelle</button>
          <button class="oq-button oq-button--small" :class="{ 'oq-button--on': view === 'chart' }" @click="view = 'chart'">Diagramm</button>
        </span>
        <button
          v-if="nestedColumns.length > 0 && result.rows.length > 0 && view === 'table'"
          class="oq-button oq-button--small"
          @click="toggleAll()"
        >
          {{ allOpen ? 'alle zuklappen' : 'alle aufklappen' }}
        </button>
        <template v-if="result.rows.length > 0">
          <button class="oq-button oq-button--small" :disabled="exporting" title="Diese Seite als CSV" @click="emit('export', 'page')">
            CSV
          </button>
          <button
            v-if="hasNext || hasPrevious"
            class="oq-button oq-button--small"
            :disabled="exporting"
            title="Alle Seiten als CSV (höchstens 10 000 Zeilen)"
            @click="emit('export', 'all')"
          >
            {{ exporting ? 'Exportiert…' : 'CSV alle' }}
          </button>
        </template>
        <slot name="tools" />
        <span v-if="hasPrevious || hasNext" class="oq-pager">
          <button class="oq-button oq-button--small" aria-label="Vorige Seite" :disabled="running || !hasPrevious" @click="emit('page', -1)">
            ‹
          </button>
          <span class="oq-muted oq-pager__text">Seite {{ pageNumber }}<template v-if="pagesKnown"> von {{ pageCount }}</template></span>
          <button class="oq-button oq-button--small" aria-label="Nächste Seite" :disabled="running || !hasNext" @click="emit('page', 1)">
            ›
          </button>
        </span>
      </span>
    </div>
    <slot name="url" />
    <GroupChart
      v-if="chartable && view === 'chart' && result.rows.length > 0"
      :rows="result.rows"
      :labels="chartable.labels"
      :measures="chartable.measures"
    />
    <div v-else-if="result.rows.length > 0" class="oq-table-wrap">
      <table class="oq-table">
        <thead>
          <tr>
            <th v-for="c in columns" :key="c.key" :class="{ 'oq-num': columnClass.get(c.key)?.['oq-num'] }">{{ c.key }}</th>
            <th v-if="links.length > 0" class="oq-table__links">Weiter zu</th>
          </tr>
        </thead>
        <tbody>
          <template v-for="(row, i) in result.rows" :key="i">
            <tr>
              <td v-for="c in columns" :key="c.key" :class="columnClass.get(c.key)" :title="c.entries ? undefined : c.value(row)">
                <button
                  v-if="c.entries && c.entries.of(row).length > 0"
                  class="oq-link"
                  :aria-expanded="isOpen(i, c.key)"
                  @click="toggle(i, c.key)"
                >
                  {{ c.text(row) }} {{ isOpen(i, c.key) ? '▾' : '▸' }}
                </button>
                <template v-else>{{ c.text(row) }}</template>
              </td>
              <td v-if="links.length > 0" class="oq-table__links">
                <button
                  v-for="nav in links"
                  :key="nav.name"
                  class="oq-link"
                  :disabled="!canFollow(row)"
                  :title="canFollow(row) ? `${nav.name} öffnen (${nav.collection ? 'mehrere' : 'einer'})` : 'Der Schlüssel fehlt in der Antwort'"
                  @click="emit('follow', row, nav)"
                >
                  {{ nav.name }} ›
                </button>
              </td>
            </tr>
            <!-- The entries of an expanded to-many link, unfolded beneath their row -->
            <template v-for="c in columns" :key="`${i}/${c.key}`">
              <tr v-if="c.entries && isOpen(i, c.key)" class="oq-table__nested">
                <td :colspan="columns.length + (links.length > 0 ? 1 : 0)">
                  <div class="oq-nested">
                    <div class="oq-nested__title">{{ c.key }}</div>
                    <table class="oq-table oq-table--nested">
                      <thead>
                        <tr>
                          <th v-for="n in c.entries.columns" :key="n.key">{{ n.key }}</th>
                        </tr>
                      </thead>
                      <tbody>
                        <tr v-for="(e, j) in c.entries.of(row)" :key="j">
                          <td v-for="n in c.entries.columns" :key="n.key" :title="n.value(e)">{{ n.text(e) }}</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </td>
              </tr>
            </template>
          </template>
        </tbody>
      </table>
    </div>
  </div>
</template>
