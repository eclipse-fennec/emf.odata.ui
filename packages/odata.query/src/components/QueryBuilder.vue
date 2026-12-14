<script setup lang="ts">
/**
 * The query in one card: a line per part — columns, links, filter, sorting,
 * grouping — whose chips say what is set. Columns and links are switched
 * right on the chips; filter, sorting, grouping and a link's fields open the
 * side panel (QueryPanel), which edits a copy and runs it when applied.
 * Paging and `$count` are set at the result.
 */
import { computed, ref, toRaw } from 'vue'
import type {
  EntityTypeModel,
  NavigationModel,
  ODataClient,
  PropertyPath,
  QueryState,
  ServiceModel,
} from '../../../odata.core/src/types'
import { METHOD_LABELS, needsValue, operatorLabel } from '../operators'
import type { ApplySupport } from '../types'
import QueryPanel, { type PanelSection } from './QueryPanel.vue'

const query = defineModel<QueryState>({ required: true })
const props = defineProps<{
  /** The type the query ranges over — the set's, or where its links lead */
  type: EntityTypeModel
  /** `Customers('ALFKI')/Orders` — names the own properties in the pickers */
  label: string
  /** One entity, not a collection: only columns and links apply */
  single: boolean
  model: ServiceModel
  /** Comparable paths from the set's type, see `ODataClient.propertyPaths` */
  paths: PropertyPath[]
  client: ODataClient
  apply: ApplySupport
  running: boolean
}>()
const emit = defineEmits<{ run: [] }>()

const keys = computed(() => new Set(props.type.key))
const navigations = computed(() => props.type.navigationProperties)
const group = computed(() => query.value.group)

/* ---------------------------------------------------------------- columns */

/** Beyond this many the column chips fold, the chosen ones always in view. */
const FOLDED = 12
const allColumns = ref(false)
const columns = computed(() => {
  const all = props.type.properties
  if (allColumns.value || all.length <= FOLDED) return all
  const first = all.slice(0, FOLDED)
  return [...first, ...all.filter((p) => !first.includes(p) && query.value.select.includes(p.name))]
})
const hiddenColumns = computed(() => props.type.properties.length - columns.value.length)

/** No `$select` shows every column, so then every chip is on. */
function shown(name: string): boolean {
  return query.value.select.length === 0 || query.value.select.includes(name)
}

/** Switching one off from "all" keeps the others; all chosen again is "all" again. */
function toggleSelect(name: string) {
  const all = props.type.properties.map((p) => p.name)
  const selected = query.value.select.length === 0 ? all : [...query.value.select]
  const next = selected.includes(name) ? selected.filter((n) => n !== name) : [...selected, name]
  query.value.select = next.length === all.length ? [] : all.filter((n) => next.includes(n))
}

/* ------------------------------------------------------------------ links */

function expanded(nav: NavigationModel) {
  return query.value.expand.find((e) => e.navigation === nav.name)
}

function addExpand(nav: NavigationModel) {
  if (!expanded(nav)) query.value.expand.push({ navigation: nav.name, select: [] })
}

function removeExpand(nav: NavigationModel) {
  query.value.expand = query.value.expand.filter((e) => e.navigation !== nav.name)
}

/* ------------------------------------------------------------------ chips */

function filterChip(i: number): string {
  const f = query.value.filters[i]
  return needsValue(f.operator) ? `${f.property} ${operatorLabel(f.operator)} ${f.value || '…'}` : `${f.property} ${operatorLabel(f.operator)}`
}

const groupChip = computed(() => {
  const g = group.value
  if (!g) return ''
  const parts = [g.by.length ? `nach ${g.by.join(', ')}` : 'alles eine Gruppe']
  if (g.count) parts.push('Anzahl')
  for (const a of g.aggregates) parts.push(`${METHOD_LABELS[a.method]} von ${a.property}`)
  return parts.join(' · ')
})

function stopGrouping() {
  query.value.group = null
  // Sorting by a column that vanished with the grouping would only fail.
  query.value.orderBy = []
}

/* ------------------------------------------------------------------ panel */

const panel = ref<{ section: PanelSection; navigation?: string; add?: boolean } | null>(null)
const draft = ref<QueryState | null>(null)

/**
 * Opens the panel on a copy of the query. `add`: start with a fresh
 * condition or sort key — the panel knows what one starts with.
 */
function open(section: PanelSection, options: { navigation?: string; add?: boolean } = {}, prepare?: (q: QueryState) => void) {
  const copy = structuredClone(toRaw(query.value))
  prepare?.(copy)
  draft.value = copy
  panel.value = { section, ...options }
}

function close() {
  panel.value = null
  draft.value = null
}

function applyPanel() {
  if (draft.value) query.value = draft.value
  close()
  submit()
}

function openGroup() {
  open('group', {}, (q) => {
    if (q.group) return
    q.group = { by: [], aggregates: [], count: true }
    q.orderBy = []
  })
}

/* -------------------------------------------------------------------- run */

function submit() {
  // A changed query starts again at the first page.
  query.value.skip = 0
  emit('run')
}
</script>

<template>
  <form class="oq-builder" aria-label="Abfrage" @submit.prevent="submit()">
    <div v-if="!group" class="oq-line">
      <span class="oq-line__label" title="$select — keine gewählt: alle">Spalten</span>
      <div class="oq-chips">
        <label
          v-for="p in columns"
          :key="p.name"
          class="oq-chip"
          :class="{ 'oq-chip--on': shown(p.name) }"
          :title="p.type"
        >
          <input type="checkbox" :checked="shown(p.name)" @change="toggleSelect(p.name)" />
          {{ p.name }}<span v-if="keys.has(p.name)" class="oq-key" title="Schlüssel">🔑</span>
        </label>
        <button v-if="hiddenColumns > 0" type="button" class="oq-chip oq-chip--add" @click="allColumns = true">
          + {{ hiddenColumns }} weitere
        </button>
      </div>
    </div>

    <div v-if="navigations.length > 0 && !group" class="oq-line">
      <span class="oq-line__label" title="$expand">Verknüpft</span>
      <div class="oq-chips">
        <template v-for="nav in navigations" :key="nav.name">
          <span v-if="expanded(nav)" class="oq-chip oq-chip--on">
            <button
              type="button"
              class="oq-chip__body"
              :title="`Felder von ${nav.target} wählen`"
              @click="open('expand', { navigation: nav.name })"
            >
              {{ nav.name }}<span v-if="expanded(nav)!.select.length" class="oq-chip__detail"> · {{ expanded(nav)!.select.join(', ') }}</span>
            </button>
            <button type="button" class="oq-chip__remove" :aria-label="`${nav.name} entfernen`" @click="removeExpand(nav)">×</button>
          </span>
          <button
            v-else
            type="button"
            class="oq-chip oq-chip--add"
            :title="nav.collection ? `mehrere ${nav.target}` : nav.target"
            @click="addExpand(nav)"
          >
            + {{ nav.name }}
          </button>
        </template>
      </div>
    </div>

    <div v-if="group" class="oq-line">
      <span class="oq-line__label" title="$apply">Gruppiert</span>
      <div class="oq-chips">
        <span class="oq-chip oq-chip--on">
          <button type="button" class="oq-chip__body" @click="openGroup()">{{ groupChip }}</button>
          <button type="button" class="oq-chip__remove" aria-label="Gruppierung entfernen" @click="stopGrouping()">×</button>
        </span>
      </div>
    </div>

    <div v-if="!single" class="oq-line">
      <span class="oq-line__label" title="$filter">Filter</span>
      <div class="oq-chips">
        <template v-for="(_, i) in query.filters" :key="i">
          <span v-if="i > 0" class="oq-muted oq-chips__join">{{ query.join === 'and' ? 'und' : 'oder' }}</span>
          <span class="oq-chip oq-chip--on">
            <button type="button" class="oq-chip__body oq-mono" @click="open('filter')">{{ filterChip(i) }}</button>
            <button type="button" class="oq-chip__remove" aria-label="Bedingung entfernen" @click="query.filters.splice(i, 1)">×</button>
          </span>
        </template>
        <span v-if="query.rawFilter.trim()" class="oq-chip oq-chip--on">
          <button type="button" class="oq-chip__body oq-mono" :title="query.rawFilter" @click="open('filter')">
            {{ query.rawFilter.length > 40 ? `${query.rawFilter.slice(0, 40)}…` : query.rawFilter }}
          </button>
          <button type="button" class="oq-chip__remove" aria-label="Ausdruck entfernen" @click="query.rawFilter = ''">×</button>
        </span>
        <button type="button" class="oq-chip oq-chip--add" :disabled="paths.length === 0" @click="open('filter', { add: true })">
          + Bedingung
        </button>
      </div>
    </div>

    <div v-if="!single" class="oq-line">
      <span class="oq-line__label" title="$orderby">Sortierung</span>
      <div class="oq-chips">
        <span v-for="(o, i) in query.orderBy" :key="i" class="oq-chip oq-chip--on">
          <button type="button" class="oq-chip__body oq-mono" @click="open('order')">
            {{ o.property }} {{ o.descending ? '↓' : '↑' }}
          </button>
          <button type="button" class="oq-chip__remove" aria-label="Sortierung entfernen" @click="query.orderBy.splice(i, 1)">×</button>
        </span>
        <button type="button" class="oq-chip oq-chip--add" @click="open('order', { add: true })">+ Sortierung</button>
        <span class="oq-actions">
          <button
            v-if="!group && apply !== 'no'"
            type="button"
            class="oq-button oq-button--ghost"
            :disabled="apply !== 'yes'"
            :title="apply === 'checking' ? 'Wird beim Dienst geprüft …' : 'Zählen, summieren, eindeutige Werte — der Dienst rechnet ($apply)'"
            @click="openGroup()"
          >
            Gruppieren …
          </button>
          <button class="oq-button oq-button--primary" :disabled="running">{{ running ? 'Läuft…' : 'Abfragen' }}</button>
        </span>
      </div>
    </div>

    <div v-if="single" class="oq-line oq-line--actions">
      <span class="oq-muted">Ein einzelner Eintrag — Filter, Sortierung und Paging entfallen.</span>
      <button class="oq-button oq-button--primary" :disabled="running">{{ running ? 'Läuft…' : 'Abfragen' }}</button>
    </div>
  </form>

  <QueryPanel
    v-if="panel && draft"
    v-model="draft"
    :section="panel.section"
    :navigation="panel.navigation"
    :add="panel.add"
    :type="type"
    :label="label"
    :model="model"
    :paths="paths"
    :client="client"
    @apply="applyPanel()"
    @close="close()"
  />
</template>
