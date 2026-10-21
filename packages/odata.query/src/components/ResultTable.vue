<script setup lang="ts">
/**
 * One page of results as a table, with paging and export above it.
 *
 * Each row offers its links: a click follows `Row(key)/Link`, the workbench
 * turns that into the next query. A row whose key the server left out —
 * a `$select` without it — cannot be followed.
 */
import { computed, ref } from 'vue'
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
  hasPrevious: boolean
  hasNext: boolean
  running: boolean
  exporting: boolean
}>()
const emit = defineEmits<{
  page: [direction: 1 | -1]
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

/** Aggregated rows are no entities; there is nothing to follow from them. */
const links = computed(() => (props.group ? [] : props.type.navigationProperties))

function canFollow(row: Row): boolean {
  return props.single || props.client.keyPredicate(props.type, row) !== null
}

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
        <span v-if="chartable && result.rows.length > 0" class="oq-toggle" role="group" aria-label="Ansicht">
          <button class="oq-button" :class="{ 'oq-button--on': view === 'table' }" @click="view = 'table'">Tabelle</button>
          <button class="oq-button" :class="{ 'oq-button--on': view === 'chart' }" @click="view = 'chart'">Diagramm</button>
        </span>
        <template v-if="result.rows.length > 0">
          <button class="oq-button" :disabled="exporting" title="Diese Seite als CSV" @click="emit('export', 'page')">
            CSV
          </button>
          <button
            v-if="hasNext || hasPrevious"
            class="oq-button"
            :disabled="exporting"
            title="Alle Seiten als CSV (höchstens 10 000 Zeilen)"
            @click="emit('export', 'all')"
          >
            {{ exporting ? 'Exportiert…' : 'CSV alle' }}
          </button>
        </template>
        <button class="oq-button" :disabled="running || !hasPrevious" @click="emit('page', -1)">
          ‹ Zurück
        </button>
        <button class="oq-button" :disabled="running || !hasNext" @click="emit('page', 1)">Weiter ›</button>
      </span>
    </div>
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
            <th v-for="c in columns" :key="c.key">{{ c.key }}</th>
            <th v-if="links.length > 0" class="oq-table__links">Verknüpft</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in result.rows" :key="i">
            <td v-for="c in columns" :key="c.key" :title="c.value(row)">{{ c.text(row) }}</td>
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
        </tbody>
      </table>
    </div>
  </div>
</template>
