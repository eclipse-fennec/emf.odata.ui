<script setup lang="ts">
/**
 * The side panel in which one part of a query is edited: its filter, its
 * sorting, its grouping, or the fields taken along from one link.
 *
 * It edits a draft — a copy the builder hands in. "Übernehmen" gives the
 * draft back to be run; closing the panel any other way drops it.
 *
 * Filter and sort name *paths*: a property of the set's type, or one behind
 * its to-one navigation properties (`Category/Name`). The paths come from
 * the client, which knows how far to go and where a cycle starts.
 */
import { computed, onMounted, ref } from 'vue'
import type {
  AggregateMethod,
  EntityTypeModel,
  NavigationModel,
  ODataClient,
  PropertyModel,
  PropertyPath,
  QueryState,
  ServiceModel,
} from '../../../odata.core/src/types'
import { METHOD_LABELS, OPERATORS, needsValue } from '../operators'

export type PanelSection = 'filter' | 'order' | 'group' | 'expand'

const draft = defineModel<QueryState>({ required: true })
const props = defineProps<{
  section: PanelSection
  /** With `expand`: the link whose fields are chosen */
  navigation?: string
  /** Opened to add: starts with a fresh condition or sort key */
  add?: boolean
  /** The type the query ranges over — the set's, or where its links lead */
  type: EntityTypeModel
  /** `Customers('ALFKI')/Orders` — names the own properties in the pickers */
  label: string
  model: ServiceModel
  paths: PropertyPath[]
  client: ODataClient
}>()
const emit = defineEmits<{ apply: []; close: [] }>()

const TITLES: Record<PanelSection, [string, string]> = {
  filter: ['Filter bearbeiten', '$filter'],
  order: ['Sortierung bearbeiten', '$orderby'],
  group: ['Gruppieren', '$apply'],
  expand: ['Verknüpfte Felder', '$expand'],
}
const title = computed(() => TITLES[props.section])

const closeButton = ref<HTMLButtonElement | null>(null)
onMounted(() => {
  if (props.add && props.section === 'filter') addFilter()
  if (props.add && props.section === 'order') addOrder()
  closeButton.value?.focus()
})

/** The paths grouped by the navigation they go through — one <optgroup> each. */
const pathGroups = computed(() => {
  const groups = new Map<string, PropertyPath[]>()
  for (const p of props.paths) {
    const key = p.via.join('/')
    groups.set(key, [...(groups.get(key) ?? []), p])
  }
  return [...groups.entries()].map(([via, paths]) => ({
    label: via ? `über ${via}` : props.label,
    paths,
  }))
})

function propertyOf(path: string): PropertyModel | undefined {
  return props.paths.find((p) => p.path === path)?.property
}

function operatorsFor(path: string) {
  const p = propertyOf(path)
  // Behind a navigation even a non-nullable property can be null: the link may be missing.
  const nullable = p?.nullable !== false || path.includes('/')
  // true > false is valid OData and means nothing to anyone.
  const ordered = p?.type !== 'Edm.Boolean'
  return OPERATORS.filter(
    (o) => (!o.text || p?.type === 'Edm.String') && (!o.ordered || ordered) && (!o.noValue || nullable),
  )
}

/* ------------------------------------------------------------ value fields */

const INTEGER = new Set(['Edm.Byte', 'Edm.SByte', 'Edm.Int16', 'Edm.Int32', 'Edm.Int64'])
const DECIMAL = new Set(['Edm.Decimal', 'Edm.Double', 'Edm.Single'])

/** With `options` a choice, otherwise an <input> of `type`. */
interface Field {
  options?: string[]
  type: string
  step?: string
  placeholder: string
}

/** The input that fits the type: a date picker for a date, a number field for a number. */
function fieldFor(path: string): Field {
  const p = propertyOf(path)
  if (!p) return { type: 'text', placeholder: '' }
  if (p.enumMembers) return { options: [...p.enumMembers], type: 'text', placeholder: '' }
  if (p.type === 'Edm.Boolean') return { options: ['true', 'false'], type: 'text', placeholder: '' }
  if (INTEGER.has(p.type)) return { type: 'number', step: '1', placeholder: 'ganze Zahl' }
  if (DECIMAL.has(p.type)) return { type: 'number', step: 'any', placeholder: 'Zahl' }
  switch (p.type) {
    case 'Edm.Date':
      return { type: 'date', placeholder: 'JJJJ-MM-TT' }
    case 'Edm.DateTimeOffset':
      return { type: 'datetime-local', step: '1', placeholder: 'JJJJ-MM-TTThh:mm' }
    case 'Edm.TimeOfDay':
      return { type: 'time', step: '1', placeholder: 'hh:mm:ss' }
    case 'Edm.Duration':
      return { type: 'text', placeholder: 'PT1H30M' }
    case 'Edm.Guid':
      return { type: 'text', placeholder: '00000000-0000-0000-0000-000000000000' }
    default:
      return { type: 'text', placeholder: p.type.replace(/^Edm\./, '') }
  }
}

/** What a fresh condition on `path` starts with: a choice is pre-selected, a field is empty. */
function initialValue(path: string): string {
  return fieldFor(path).options?.[0] ?? ''
}

/** Read as text always — a number field would otherwise put a number into the state. */
function inputValue(event: Event): string {
  return (event.target as HTMLInputElement).value
}

/* ----------------------------------------------------------------- filter */

function addFilter() {
  const first = props.paths[0]
  if (first) draft.value.filters.push({ property: first.path, operator: 'eq', value: initialValue(first.path) })
}

function onFilterProperty(index: number) {
  const f = draft.value.filters[index]
  // An operator the new property cannot take falls back to equality, and the
  // old value rarely fits the new type.
  if (!operatorsFor(f.property).some((o) => o.id === f.operator)) f.operator = 'eq'
  f.value = initialValue(f.property)
}

/** What the conditions come to, as the service will read it — or why they cannot. */
const filterText = computed<{ text: string; error: boolean } | null>(() => {
  try {
    // Only the filter is wanted; the root is a stand-in that is cut off again.
    const bare = { ...draft.value, select: [], expand: [], orderBy: [], top: null, skip: 0, count: false, group: null }
    const url = props.client.buildUrl('http://filter.invalid/', props.model, bare)
    const q = new URL(url).searchParams.get('$filter')
    return q ? { text: `$filter=${q}`, error: false } : null
  } catch (err) {
    return { text: (err as Error).message, error: true }
  }
})

/* ------------------------------------------------------------------ order */

const group = computed(() => draft.value.group)
const aliases = computed(() => (group.value ? props.client.groupAliases(group.value) : []))

/** Sort targets: with a grouping only what survives it — grouped paths and result columns. */
const orderGroups = computed(() =>
  group.value
    ? [
        { label: 'gruppiert', paths: group.value.by.map((path) => ({ path })) },
        { label: 'berechnet', paths: aliases.value.map((path) => ({ path })) },
      ].filter((g) => g.paths.length > 0)
    : pathGroups.value,
)

function addOrder() {
  const candidates = orderGroups.value.flatMap((g) => g.paths.map((p) => p.path))
  const first = candidates.find((path) => !draft.value.orderBy.some((o) => o.property === path))
  if (first) draft.value.orderBy.push({ property: first, descending: false })
}

/* --------------------------------------------------------------- grouping */

function addGroupBy(event: Event) {
  const path = inputValue(event)
  if (path && group.value && !group.value.by.includes(path)) group.value.by.push(path)
  ;(event.target as HTMLSelectElement).value = ''
}

function methodsFor(path: string): AggregateMethod[] {
  const p = propertyOf(path)
  return p ? props.client.aggregateMethods(p) : []
}

/** `sum_price`, `max_Category_Name` — a valid alias the user may overwrite. */
function autoAlias(method: AggregateMethod, path: string): string {
  return `${method}_${path.replace(/\//g, '_')}`
}

function addAggregate() {
  // A number is the likeliest thing to sum up; any property will do otherwise.
  const first = props.paths.find((p) => methodsFor(p.path).includes('sum')) ?? props.paths[0]
  if (!first || !group.value) return
  const method = methodsFor(first.path)[0]
  group.value.aggregates.push({ property: first.path, method, alias: autoAlias(method, first.path) })
}

/** Change property or method; an alias still the automatic one follows along. */
function changeAggregate(index: number, change: { property?: string; method?: AggregateMethod }) {
  const a = group.value?.aggregates[index]
  if (!a) return
  const wasAuto = a.alias === autoAlias(a.method, a.property)
  if (change.property) a.property = change.property
  if (change.method) a.method = change.method
  if (!methodsFor(a.property).includes(a.method)) a.method = methodsFor(a.property)[0]
  if (wasAuto) a.alias = autoAlias(a.method, a.property)
}

/* ----------------------------------------------------------------- expand */

const nav = computed<NavigationModel | undefined>(() =>
  props.type.navigationProperties.find((n) => n.name === props.navigation),
)
const expandItem = computed(() => draft.value.expand.find((e) => e.navigation === props.navigation))
const targetProperties = computed<readonly PropertyModel[]>(() =>
  nav.value ? (props.model.entityTypes.get(nav.value.target)?.properties ?? []) : [],
)

function toggleExpandSelect(name: string) {
  const item = expandItem.value
  if (!item) return
  const i = item.select.indexOf(name)
  if (i >= 0) item.select.splice(i, 1)
  else item.select.push(name)
}
</script>

<template>
  <div class="oq-scrim" @click="emit('close')" />
  <aside
    class="oq-panel"
    role="dialog"
    aria-modal="true"
    :aria-label="title[0]"
    @keydown.esc.stop="emit('close')"
  >
    <header class="oq-panel__head">
      <div class="oq-panel__title">
        <span class="oq-muted">{{ label }} · {{ title[1] }}</span>
        <h2>{{ section === 'expand' && nav ? nav.name : title[0] }}</h2>
      </div>
      <button ref="closeButton" type="button" class="oq-button oq-button--icon" aria-label="Schließen" @click="emit('close')">
        ×
      </button>
    </header>

    <form class="oq-panel__body" @submit.prevent="emit('apply')">
      <!-- ------------------------------------------------------- filter -->
      <template v-if="section === 'filter'">
        <div v-if="draft.filters.length > 1" class="oq-row">
          <span class="oq-label">Verknüpfen mit</span>
          <span class="oq-toggle" role="group" aria-label="Verknüpfung">
            <button type="button" class="oq-button" :class="{ 'oq-button--on': draft.join === 'and' }" @click="draft.join = 'and'">
              und
            </button>
            <button type="button" class="oq-button" :class="{ 'oq-button--on': draft.join === 'or' }" @click="draft.join = 'or'">
              oder
            </button>
          </span>
        </div>
        <div v-for="(f, i) in draft.filters" :key="i" class="oq-block">
          <div class="oq-block__head">
            <span class="oq-label">Bedingung {{ i + 1 }}</span>
            <button type="button" class="oq-chip__remove" aria-label="Bedingung entfernen" @click="draft.filters.splice(i, 1)">
              ×
            </button>
          </div>
          <label class="oq-stack">
            <span class="oq-muted">Feld</span>
            <select v-model="f.property" class="oq-input oq-mono" @change="onFilterProperty(i)">
              <optgroup v-for="g in pathGroups" :key="g.label" :label="g.label">
                <option v-for="p in g.paths" :key="p.path" :value="p.path">{{ p.path }}</option>
              </optgroup>
            </select>
          </label>
          <div class="oq-pair">
            <label class="oq-stack">
              <span class="oq-muted">Vergleich</span>
              <select v-model="f.operator" class="oq-input">
                <option v-for="o in operatorsFor(f.property)" :key="o.id" :value="o.id">{{ o.label }}</option>
              </select>
            </label>
            <label v-if="needsValue(f.operator)" class="oq-stack">
              <span class="oq-muted">Wert</span>
              <select
                v-if="fieldFor(f.property).options"
                :value="f.value"
                class="oq-input"
                @change="f.value = inputValue($event)"
              >
                <option v-for="o in fieldFor(f.property).options" :key="o" :value="o">{{ o }}</option>
              </select>
              <input
                v-else
                :value="f.value"
                class="oq-input oq-mono"
                :type="fieldFor(f.property).type"
                :step="fieldFor(f.property).step"
                :placeholder="fieldFor(f.property).placeholder"
                @input="f.value = inputValue($event)"
              />
            </label>
          </div>
        </div>
        <button type="button" class="oq-button oq-button--add" :disabled="paths.length === 0" @click="addFilter()">
          + Bedingung
        </button>
        <label class="oq-stack">
          <span class="oq-muted">Eigener Ausdruck — wird mit „und“ angehängt</span>
          <textarea
            v-model="draft.rawFilter"
            class="oq-input oq-raw"
            rows="3"
            spellcheck="false"
            placeholder="z. B. Orders/any(o: o/Freight gt 100)"
          ></textarea>
        </label>
        <div v-if="filterText" class="oq-stack">
          <span class="oq-muted">{{ filterText.error ? 'Noch unvollständig' : 'Ergibt' }}</span>
          <code class="oq-url__text" :class="{ 'oq-url__text--invalid': filterText.error }">{{ filterText.text }}</code>
        </div>
      </template>

      <!-- -------------------------------------------------------- order -->
      <template v-else-if="section === 'order'">
        <div v-for="(o, i) in draft.orderBy" :key="i" class="oq-row">
          <select v-model="o.property" class="oq-input oq-mono">
            <optgroup v-for="g in orderGroups" :key="g.label" :label="g.label">
              <option v-for="p in g.paths" :key="p.path" :value="p.path">{{ p.path }}</option>
            </optgroup>
          </select>
          <select v-model="o.descending" class="oq-input oq-input--narrow">
            <option :value="false">aufsteigend</option>
            <option :value="true">absteigend</option>
          </select>
          <button type="button" class="oq-button oq-button--icon" aria-label="Entfernen" @click="draft.orderBy.splice(i, 1)">
            ×
          </button>
        </div>
        <p v-if="draft.orderBy.length === 0" class="oq-muted oq-note">Ohne Sortierung liefert der Dienst in seiner Reihenfolge.</p>
        <button
          type="button"
          class="oq-button oq-button--add"
          :disabled="orderGroups.every((g) => g.paths.length === 0)"
          @click="addOrder()"
        >
          + Sortierung
        </button>
      </template>

      <!-- -------------------------------------------------------- group -->
      <template v-else-if="section === 'group' && group">
        <div class="oq-stack">
          <span class="oq-muted">Gruppieren nach</span>
          <div class="oq-chips">
            <span v-for="(path, i) in group.by" :key="path" class="oq-chip oq-chip--on">
              {{ path }}
              <button type="button" class="oq-chip__remove" aria-label="Entfernen" @click="group.by.splice(i, 1)">×</button>
            </span>
            <select class="oq-input oq-input--narrow" aria-label="Spalte hinzufügen" @change="addGroupBy">
              <option value="">+ Spalte…</option>
              <optgroup v-for="g in pathGroups" :key="g.label" :label="g.label">
                <option v-for="p in g.paths" :key="p.path" :value="p.path" :disabled="group.by.includes(p.path)">
                  {{ p.path }}
                </option>
              </optgroup>
            </select>
          </div>
          <span v-if="group.by.length === 0" class="oq-muted oq-note">Ohne Spalte ist alles eine Gruppe.</span>
        </div>
        <div v-for="(a, i) in group.aggregates" :key="i" class="oq-block">
          <div class="oq-block__head">
            <span class="oq-label">Berechnung {{ i + 1 }}</span>
            <button type="button" class="oq-chip__remove" aria-label="Berechnung entfernen" @click="group.aggregates.splice(i, 1)">
              ×
            </button>
          </div>
          <div class="oq-pair">
            <label class="oq-stack">
              <span class="oq-muted">Rechnung</span>
              <select
                :value="a.method"
                class="oq-input"
                @change="changeAggregate(i, { method: inputValue($event) as AggregateMethod })"
              >
                <option v-for="m in methodsFor(a.property)" :key="m" :value="m">{{ METHOD_LABELS[m] }}</option>
              </select>
            </label>
            <label class="oq-stack">
              <span class="oq-muted">als Spalte</span>
              <input v-model="a.alias" class="oq-input oq-mono" spellcheck="false" />
            </label>
          </div>
          <label class="oq-stack">
            <span class="oq-muted">von</span>
            <select :value="a.property" class="oq-input oq-mono" @change="changeAggregate(i, { property: inputValue($event) })">
              <optgroup v-for="g in pathGroups" :key="g.label" :label="g.label">
                <option v-for="p in g.paths" :key="p.path" :value="p.path">{{ p.path }}</option>
              </optgroup>
            </select>
          </label>
        </div>
        <div class="oq-row">
          <button type="button" class="oq-button oq-button--add" @click="addAggregate()">+ Berechnung</button>
          <label class="oq-check"><input v-model="group.count" type="checkbox" /> Anzahl je Gruppe</label>
        </div>
        <p class="oq-muted oq-note">
          Der Filter wählt die Zeilen vor dem Gruppieren aus. Spalten und verknüpfte Daten entfallen.
        </p>
      </template>

      <!-- ------------------------------------------------------- expand -->
      <template v-else-if="section === 'expand' && expandItem && nav">
        <p class="oq-muted oq-note">
          Welche Felder von {{ nav.target }} mitkommen{{ nav.collection ? ' — je Zeile mehrere Einträge' : '' }}. Keins
          gewählt: alle.
        </p>
        <div class="oq-chips">
          <label
            v-for="p in targetProperties"
            :key="p.name"
            class="oq-chip"
            :class="{ 'oq-chip--on': expandItem.select.includes(p.name) }"
            :title="p.type"
          >
            <input type="checkbox" :checked="expandItem.select.includes(p.name)" @change="toggleExpandSelect(p.name)" />
            {{ p.name }}
          </label>
        </div>
      </template>
    </form>

    <footer class="oq-panel__foot">
      <button type="button" class="oq-button" @click="emit('close')">Abbrechen</button>
      <button type="button" class="oq-button oq-button--primary" @click="emit('apply')">Übernehmen und abfragen</button>
    </footer>
  </aside>
</template>
