<script setup lang="ts">
/** One page of results as a table, with paging below it. */
import { computed } from 'vue'
import type { EntitySetModel, QueryResult } from '../../../odata.core/src/types'

const props = defineProps<{
  result: QueryResult
  entitySet: EntitySetModel
  select: string[]
  /** Rows before this page */
  offset: number
  hasPrevious: boolean
  hasNext: boolean
  running: boolean
}>()
const emit = defineEmits<{ page: [direction: 1 | -1] }>()

/**
 * The selected columns, in the order of the type; without `$select` what the
 * rows carry, key first. Annotations (`@odata.etag`, …) are not data.
 */
const columns = computed(() => {
  const declared = props.entitySet.entityType.properties.map((p) => p.name)
  if (props.select.length > 0) return declared.filter((n) => props.select.includes(n))
  const present = new Set<string>()
  for (const row of props.result.rows.slice(0, 100)) {
    for (const k of Object.keys(row)) if (!k.includes('@')) present.add(k)
  }
  const ordered = declared.filter((n) => present.has(n))
  return [...ordered, ...[...present].filter((n) => !declared.includes(n))]
})

function cell(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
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
            <th v-for="c in columns" :key="c">{{ c }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(row, i) in result.rows" :key="i">
            <td v-for="c in columns" :key="c" :title="cell(row[c])">{{ cell(row[c]) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </div>
</template>
