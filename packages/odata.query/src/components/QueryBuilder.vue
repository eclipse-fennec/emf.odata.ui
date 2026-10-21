<script setup lang="ts">
/**
 * Shapes a query: `$select`, `$expand`, `$filter`, `$orderby`, `$top`/`$skip`,
 * `$count`. Edits the `QueryState` in place through `v-model`.
 *
 * Filter and sort name *paths*: a property of the set's type, or one behind
 * its to-one navigation properties (`Category/Name`). The paths come from
 * the client, which knows how far to go and where a cycle starts.
 */
import { computed } from 'vue'
import type {
  AggregateMethod,
  EntityTypeModel,
  FilterOperator,
  NavigationModel,
  ODataClient,
  PropertyModel,
  PropertyPath,
  QueryState,
  ServiceModel,
} from '../../../odata.core/src/types'
import type { ApplySupport } from '../types'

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

const properties = computed(() => props.type.properties)
const keys = computed(() => new Set(props.type.key))
const navigations = computed(() => props.type.navigationProperties)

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

const OPERATORS: { id: FilterOperator; label: string; text?: boolean; ordered?: boolean; noValue?: boolean }[] = [
  { id: 'eq', label: '=' },
  { id: 'ne', label: '≠' },
  { id: 'gt', label: '>', ordered: true },
  { id: 'ge', label: '≥', ordered: true },
  { id: 'lt', label: '<', ordered: true },
  { id: 'le', label: '≤', ordered: true },
  { id: 'contains', label: 'enthält', text: true },
  { id: 'startswith', label: 'beginnt mit', text: true },
  { id: 'endswith', label: 'endet mit', text: true },
  { id: 'null', label: 'ist leer', noValue: true },
  { id: 'notnull', label: 'ist nicht leer', noValue: true },
]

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

function needsValue(op: FilterOperator) {
  return !OPERATORS.find((o) => o.id === op)?.noValue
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

/* ---------------------------------------------------------------- editing */

function toggleSelect(name: string) {
  const i = query.value.select.indexOf(name)
  if (i >= 0) query.value.select.splice(i, 1)
  else query.value.select.push(name)
}

function addFilter() {
  const first = props.paths[0]
  if (first) query.value.filters.push({ property: first.path, operator: 'eq', value: initialValue(first.path) })
}

function onFilterProperty(index: number) {
  const f = query.value.filters[index]
  // An operator the new property cannot take falls back to equality, and the
  // old value rarely fits the new type.
  if (!operatorsFor(f.property).some((o) => o.id === f.operator)) f.operator = 'eq'
  f.value = initialValue(f.property)
}

function addOrder() {
  const candidates = orderGroups.value.flatMap((g) => g.paths.map((p) => p.path))
  const first = candidates.find((path) => !query.value.orderBy.some((o) => o.property === path))
  if (first) query.value.orderBy.push({ property: first, descending: false })
}

/* ----------------------------------------------------------------- expand */

function expanded(nav: NavigationModel) {
  return query.value.expand.find((e) => e.navigation === nav.name)
}

function toggleExpand(nav: NavigationModel) {
  const i = query.value.expand.findIndex((e) => e.navigation === nav.name)
  if (i >= 0) query.value.expand.splice(i, 1)
  else query.value.expand.push({ navigation: nav.name, select: [] })
}

function targetProperties(nav: NavigationModel): readonly PropertyModel[] {
  return props.model.entityTypes.get(nav.target)?.properties ?? []
}

function toggleExpandSelect(nav: NavigationModel, name: string) {
  const item = expanded(nav)
  if (!item) return
  const i = item.select.indexOf(name)
  if (i >= 0) item.select.splice(i, 1)
  else item.select.push(name)
}

/* --------------------------------------------------------------- grouping */

const METHOD_LABELS: Record<AggregateMethod, string> = {
  sum: 'Summe',
  average: 'Mittelwert',
  min: 'Minimum',
  max: 'Maximum',
  countdistinct: 'verschiedene',
}

const group = computed(() => query.value.group)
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

function startGrouping() {
  query.value.group = { by: [], aggregates: [], count: true }
  // Sorting by a column that is about to vanish would only fail.
  query.value.orderBy = []
}

function stopGrouping() {
  query.value.group = null
  query.value.orderBy = []
}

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

/* ------------------------------------------------------------------ paging */

const topModel = computed({
  get: () => (query.value.top === null ? '' : String(query.value.top)),
  // A number input hands Vue a number, an emptied one a string.
  set: (v: string | number) => {
    query.value.top = String(v).trim() === '' ? null : Number(v)
  },
})

function submit() {
  // A changed query starts again at the first page.
  query.value.skip = 0
  emit('run')
}
</script>

<template>
  <form class="oq-builder" @submit.prevent="submit()">
    <fieldset v-if="!group" class="oq-field">
      <legend>
        Spalten <span class="oq-muted">($select — leer heißt alle)</span>
      </legend>
      <div class="oq-chips">
        <label
          v-for="p in properties"
          :key="p.name"
          class="oq-chip"
          :class="{ 'oq-chip--on': query.select.includes(p.name) }"
          :title="p.type"
        >
          <input type="checkbox" :checked="query.select.includes(p.name)" @change="toggleSelect(p.name)" />
          {{ p.name }}<span v-if="keys.has(p.name)" class="oq-key" title="Schlüssel">🔑</span>
        </label>
      </div>
    </fieldset>

    <fieldset v-if="navigations.length > 0 && !group" class="oq-field">
      <legend>Verknüpfte Daten <span class="oq-muted">($expand)</span></legend>
      <div class="oq-chips">
        <label
          v-for="nav in navigations"
          :key="nav.name"
          class="oq-chip"
          :class="{ 'oq-chip--on': expanded(nav) }"
          :title="nav.collection ? `mehrere ${nav.target}` : nav.target"
        >
          <input type="checkbox" :checked="!!expanded(nav)" @change="toggleExpand(nav)" />
          {{ nav.name }}<span class="oq-muted">{{ nav.collection ? ' (n)' : ' (1)' }}</span>
        </label>
      </div>
      <template v-for="nav in navigations" :key="nav.name">
        <div v-if="expanded(nav)" class="oq-expand">
          <span class="oq-expand__name">{{ nav.name }}:</span>
          <div class="oq-chips">
            <label
              v-for="p in targetProperties(nav)"
              :key="p.name"
              class="oq-chip oq-chip--small"
              :class="{ 'oq-chip--on': expanded(nav)!.select.includes(p.name) }"
              :title="p.type"
            >
              <input
                type="checkbox"
                :checked="expanded(nav)!.select.includes(p.name)"
                @change="toggleExpandSelect(nav, p.name)"
              />
              {{ p.name }}
            </label>
          </div>
        </div>
      </template>
    </fieldset>

    <fieldset v-if="apply !== 'no' && !single" class="oq-field">
      <legend>
        Gruppieren <span class="oq-muted">($apply)</span>
        <span v-if="apply === 'checking'" class="oq-muted">— wird beim Dienst geprüft…</span>
      </legend>
      <div v-if="!group" class="oq-row">
        <button type="button" class="oq-button" :disabled="apply !== 'yes'" @click="startGrouping()">
          + Gruppierung
        </button>
        <span class="oq-muted">Zählen, summieren, eindeutige Werte — der Dienst rechnet.</span>
      </div>
      <template v-else>
        <div class="oq-row">
          <span class="oq-label">nach</span>
          <span v-for="(path, i) in group.by" :key="path" class="oq-chip oq-chip--on">
            {{ path }}
            <button type="button" class="oq-chip__remove" title="Entfernen" @click="group.by.splice(i, 1)">×</button>
          </span>
          <select class="oq-input oq-input--narrow" @change="addGroupBy">
            <option value="">+ Spalte…</option>
            <optgroup v-for="g in pathGroups" :key="g.label" :label="g.label">
              <option v-for="p in g.paths" :key="p.path" :value="p.path" :disabled="group.by.includes(p.path)">
                {{ p.path }}
              </option>
            </optgroup>
          </select>
          <span v-if="group.by.length === 0" class="oq-muted">ohne: alles ist eine Gruppe</span>
        </div>
        <div v-for="(a, i) in group.aggregates" :key="i" class="oq-row">
          <select
            :value="a.method"
            class="oq-input oq-input--narrow"
            @change="changeAggregate(i, { method: inputValue($event) as AggregateMethod })"
          >
            <option v-for="m in methodsFor(a.property)" :key="m" :value="m">{{ METHOD_LABELS[m] }}</option>
          </select>
          <span class="oq-muted">von</span>
          <select :value="a.property" class="oq-input" @change="changeAggregate(i, { property: inputValue($event) })">
            <optgroup v-for="g in pathGroups" :key="g.label" :label="g.label">
              <option v-for="p in g.paths" :key="p.path" :value="p.path">{{ p.path }}</option>
            </optgroup>
          </select>
          <span class="oq-muted">als</span>
          <input v-model="a.alias" class="oq-input oq-input--alias" spellcheck="false" />
          <button
            type="button"
            class="oq-button oq-button--icon"
            title="Entfernen"
            @click="group.aggregates.splice(i, 1)"
          >
            ×
          </button>
        </div>
        <div class="oq-row">
          <button type="button" class="oq-button" @click="addAggregate()">+ Aggregat</button>
          <label class="oq-check"><input v-model="group.count" type="checkbox" /> Anzahl je Gruppe</label>
          <button type="button" class="oq-button oq-run" @click="stopGrouping()">Gruppierung entfernen</button>
        </div>
        <p class="oq-muted oq-note">
          Die Filter unten wählen die Zeilen vor dem Gruppieren aus. Spalten und verknüpfte Daten entfallen.
        </p>
      </template>
    </fieldset>

    <fieldset v-if="!single" class="oq-field">
      <legend>
        Filter <span class="oq-muted">($filter)</span>
        <span v-if="query.filters.length > 1" class="oq-join">
          <label><input v-model="query.join" type="radio" value="and" /> alle</label>
          <label><input v-model="query.join" type="radio" value="or" /> eine</label>
        </span>
      </legend>
      <div v-for="(f, i) in query.filters" :key="i" class="oq-row">
        <select v-model="f.property" class="oq-input" @change="onFilterProperty(i)">
          <optgroup v-for="g in pathGroups" :key="g.label" :label="g.label">
            <option v-for="p in g.paths" :key="p.path" :value="p.path">{{ p.path }}</option>
          </optgroup>
        </select>
        <select v-model="f.operator" class="oq-input oq-input--narrow">
          <option v-for="o in operatorsFor(f.property)" :key="o.id" :value="o.id">{{ o.label }}</option>
        </select>
        <template v-if="needsValue(f.operator)">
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
            class="oq-input"
            :type="fieldFor(f.property).type"
            :step="fieldFor(f.property).step"
            :placeholder="fieldFor(f.property).placeholder"
            @input="f.value = inputValue($event)"
          />
        </template>
        <button type="button" class="oq-button oq-button--icon" title="Entfernen" @click="query.filters.splice(i, 1)">
          ×
        </button>
      </div>
      <div class="oq-row">
        <button type="button" class="oq-button" :disabled="paths.length === 0" @click="addFilter()">
          + Bedingung
        </button>
      </div>
      <textarea
        v-model="query.rawFilter"
        class="oq-input oq-raw"
        rows="1"
        spellcheck="false"
        placeholder="Eigener Ausdruck, z. B. Orders/any(o: o/Freight gt 100) — wird mit „und“ angehängt"
      ></textarea>
    </fieldset>

    <fieldset v-if="!single" class="oq-field">
      <legend>Sortierung <span class="oq-muted">($orderby)</span></legend>
      <div v-for="(o, i) in query.orderBy" :key="i" class="oq-row">
        <select v-model="o.property" class="oq-input">
          <optgroup v-for="g in orderGroups" :key="g.label" :label="g.label">
            <option v-for="p in g.paths" :key="p.path" :value="p.path">{{ p.path }}</option>
          </optgroup>
        </select>
        <select v-model="o.descending" class="oq-input oq-input--narrow">
          <option :value="false">aufsteigend</option>
          <option :value="true">absteigend</option>
        </select>
        <button type="button" class="oq-button oq-button--icon" title="Entfernen" @click="query.orderBy.splice(i, 1)">
          ×
        </button>
      </div>
      <div class="oq-row">
        <button
          type="button"
          class="oq-button"
          :disabled="orderGroups.every((g) => g.paths.length === 0)"
          @click="addOrder()"
        >
          + Sortierung
        </button>
      </div>
    </fieldset>

    <div class="oq-row oq-paging">
      <template v-if="!single">
        <label>
          Zeilen <span class="oq-muted">($top)</span>
          <input v-model="topModel" class="oq-input oq-input--number" type="number" min="0" placeholder="Server" />
        </label>
        <label>
          ab <span class="oq-muted">($skip)</span>
          <input v-model.number="query.skip" class="oq-input oq-input--number" type="number" min="0" />
        </label>
        <label class="oq-check"><input v-model="query.count" type="checkbox" /> Anzahl ($count)</label>
      </template>
      <span v-else class="oq-muted">Ein einzelner Eintrag — Filter, Sortierung und Paging entfallen.</span>
      <button class="oq-button oq-button--primary oq-run" :disabled="running">
        {{ running ? 'Läuft…' : 'Abfragen' }}
      </button>
    </div>
  </form>
</template>
