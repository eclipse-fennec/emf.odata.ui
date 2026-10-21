<script setup lang="ts">
/**
 * Shapes a query: `$select`, `$filter`, `$orderby`, `$top`/`$skip`, `$count`.
 * Edits the `QueryState` in place through `v-model`.
 */
import { computed } from 'vue'
import type { EntitySetModel, FilterOperator, PropertyModel, QueryState } from '../../../odata.core/src/types'

const query = defineModel<QueryState>({ required: true })
const props = defineProps<{ entitySet: EntitySetModel; running: boolean }>()
const emit = defineEmits<{ run: [] }>()

const properties = computed(() => props.entitySet.entityType.properties)
const filterable = computed(() => properties.value.filter((p) => !p.structured))
const keys = computed(() => new Set(props.entitySet.entityType.key))

const OPERATORS: { id: FilterOperator; label: string; text?: boolean; noValue?: boolean }[] = [
  { id: 'eq', label: '=' },
  { id: 'ne', label: '≠' },
  { id: 'gt', label: '>' },
  { id: 'ge', label: '≥' },
  { id: 'lt', label: '<' },
  { id: 'le', label: '≤' },
  { id: 'contains', label: 'enthält', text: true },
  { id: 'startswith', label: 'beginnt mit', text: true },
  { id: 'endswith', label: 'endet mit', text: true },
  { id: 'null', label: 'ist leer', noValue: true },
  { id: 'notnull', label: 'ist nicht leer', noValue: true },
]

function propertyOf(name: string): PropertyModel | undefined {
  return properties.value.find((p) => p.name === name)
}

function operatorsFor(name: string) {
  const p = propertyOf(name)
  return OPERATORS.filter((o) => (!o.text || p?.type === 'Edm.String') && (!o.noValue || p?.nullable !== false))
}

function needsValue(op: FilterOperator) {
  return !OPERATORS.find((o) => o.id === op)?.noValue
}

/** A hint for the value field, from the Edm type. */
function placeholder(name: string): string {
  const p = propertyOf(name)
  if (!p) return ''
  if (p.enumMembers) return p.enumMembers.slice(0, 4).join(' | ')
  return (
    {
      'Edm.Date': 'JJJJ-MM-TT',
      'Edm.DateTimeOffset': 'JJJJ-MM-TTThh:mm:ssZ',
      'Edm.TimeOfDay': 'hh:mm:ss',
      'Edm.Boolean': 'true | false',
      'Edm.Duration': 'PT1H',
      'Edm.Guid': '00000000-0000-…',
    }[p.type] ?? p.type.replace(/^Edm\./, '')
  )
}

function toggleSelect(name: string) {
  const i = query.value.select.indexOf(name)
  if (i >= 0) query.value.select.splice(i, 1)
  else query.value.select.push(name)
}

function addFilter() {
  const first = filterable.value[0]
  if (first) query.value.filters.push({ property: first.name, operator: 'eq', value: first.enumMembers?.[0] ?? '' })
}

function onFilterProperty(index: number) {
  const f = query.value.filters[index]
  // An operator the new property cannot take falls back to equality, and the
  // old value rarely fits the new type.
  if (!operatorsFor(f.property).some((o) => o.id === f.operator)) f.operator = 'eq'
  f.value = propertyOf(f.property)?.enumMembers?.[0] ?? ''
}

function addOrder() {
  const first = filterable.value.find((p) => !query.value.orderBy.some((o) => o.property === p.name))
  if (first) query.value.orderBy.push({ property: first.name, descending: false })
}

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
    <fieldset class="oq-field">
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

    <fieldset class="oq-field">
      <legend>
        Filter <span class="oq-muted">($filter)</span>
        <span v-if="query.filters.length > 1" class="oq-join">
          <label><input v-model="query.join" type="radio" value="and" /> alle</label>
          <label><input v-model="query.join" type="radio" value="or" /> eine</label>
        </span>
      </legend>
      <div v-for="(f, i) in query.filters" :key="i" class="oq-row">
        <select v-model="f.property" class="oq-input" @change="onFilterProperty(i)">
          <option v-for="p in filterable" :key="p.name" :value="p.name">{{ p.name }}</option>
        </select>
        <select v-model="f.operator" class="oq-input oq-input--narrow">
          <option v-for="o in operatorsFor(f.property)" :key="o.id" :value="o.id">{{ o.label }}</option>
        </select>
        <template v-if="needsValue(f.operator)">
          <select v-if="propertyOf(f.property)?.enumMembers" v-model="f.value" class="oq-input">
            <option v-for="m in propertyOf(f.property)!.enumMembers" :key="m" :value="m">{{ m }}</option>
          </select>
          <input v-else v-model="f.value" class="oq-input" :placeholder="placeholder(f.property)" />
        </template>
        <button type="button" class="oq-button oq-button--icon" title="Entfernen" @click="query.filters.splice(i, 1)">
          ×
        </button>
      </div>
      <div class="oq-row">
        <button type="button" class="oq-button" :disabled="filterable.length === 0" @click="addFilter()">
          + Bedingung
        </button>
      </div>
      <textarea
        v-model="query.rawFilter"
        class="oq-input oq-raw"
        rows="1"
        spellcheck="false"
        placeholder="Eigener Ausdruck, z. B. year(Created) eq 2024 — wird mit „und“ angehängt"
      ></textarea>
    </fieldset>

    <fieldset class="oq-field">
      <legend>Sortierung <span class="oq-muted">($orderby)</span></legend>
      <div v-for="(o, i) in query.orderBy" :key="i" class="oq-row">
        <select v-model="o.property" class="oq-input">
          <option v-for="p in filterable" :key="p.name" :value="p.name">{{ p.name }}</option>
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
        <button type="button" class="oq-button" :disabled="filterable.length === 0" @click="addOrder()">
          + Sortierung
        </button>
      </div>
    </fieldset>

    <div class="oq-row oq-paging">
      <label>
        Zeilen <span class="oq-muted">($top)</span>
        <input v-model="topModel" class="oq-input oq-input--number" type="number" min="0" placeholder="Server" />
      </label>
      <label>
        ab <span class="oq-muted">($skip)</span>
        <input v-model.number="query.skip" class="oq-input oq-input--number" type="number" min="0" />
      </label>
      <label class="oq-check"><input v-model="query.count" type="checkbox" /> Anzahl ($count)</label>
      <button class="oq-button oq-button--primary oq-run" :disabled="running">
        {{ running ? 'Läuft…' : 'Abfragen' }}
      </button>
    </div>
  </form>
</template>
