<script setup lang="ts">
/**
 * One page of results as a table, with paging and export above it.
 *
 * Each row offers its links: a click follows `Row(key)/Link`, the workbench
 * turns that into the next query. A row whose key the server left out —
 * a `$select` without it — cannot be followed.
 */
import { computed } from 'vue'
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
    <div v-if="result.rows.length > 0" class="oq-table-wrap">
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
