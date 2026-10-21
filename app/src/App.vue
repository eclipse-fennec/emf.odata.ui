<script setup lang="ts">
/**
 * The page around the workbench, and the keeper of its address.
 *
 *   ?service=<root>                  open a service
 *   ?service=<root>&set=<EntitySet>  and query a set — what the DCAT viewer links to
 *   &query=<json>                    the complete query, written back on every change
 *
 * The address is replaced, not pushed: editing a filter is not a step back.
 */
import { shallowRef, type Component } from 'vue'

defineProps<{ workbench: Component }>()

interface QueryLike {
  entitySet: string
  [key: string]: unknown
}

const params = new URLSearchParams(window.location.search)
const serviceUrl = params.get('service') ?? ''
const initialQuery = shallowRef<QueryLike | undefined>(readQuery())

function readQuery(): QueryLike | undefined {
  const json = params.get('query')
  if (json) {
    try {
      const q = JSON.parse(json) as QueryLike
      if (typeof q?.entitySet === 'string') return q
    } catch {
      /* a mangled link starts empty */
    }
  }
  const set = params.get('set')
  // Only the set: the workbench fills in the rest of an empty query.
  return set
    ? { entitySet: set, select: [], filters: [], join: 'and', rawFilter: '', orderBy: [], top: 50, skip: 0, count: true }
    : undefined
}

function write(change: Record<string, string | null>) {
  const next = new URLSearchParams(window.location.search)
  for (const [k, v] of Object.entries(change)) {
    if (v) next.set(k, v)
    else next.delete(k)
  }
  next.delete('set')
  window.history.replaceState(null, '', `${window.location.pathname}?${next}`)
}
</script>

<template>
  <header class="bar">
    <svg class="bar__logo" viewBox="0 0 24 24" aria-hidden="true">
      <ellipse cx="12" cy="5" rx="8" ry="3" />
      <path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5" />
      <path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
    </svg>
    <h1 class="bar__title">OData-Abfrage</h1>
    <span class="bar__hint">lesend · OData v4</span>
  </header>
  <main class="page">
    <component
      :is="workbench"
      :service-url="serviceUrl"
      :query="initialQuery"
      @update:service-url="(url: string) => write({ service: url })"
      @update:query="(q: QueryLike) => write({ query: JSON.stringify(q) })"
    />
  </main>
</template>
