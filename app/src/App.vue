<script setup lang="ts">
/**
 * The page around the workbench, and the keeper of its address.
 *
 *   ?service=<root>                  open a service
 *   ?service=<root>&set=<EntitySet>  and query a set — what the DCAT viewer links to
 *   &query=<json>                    the complete query, written back on every change
 *
 * The address is replaced, not pushed: editing a filter is not a step back.
 *
 * The frame is XDP's — its top bar, the workbench in `oq--xdp` — so the app
 * looks like the XDP view it also is. The open service sits in the bar; the
 * open set names the page.
 */
import { ref, shallowRef, watchEffect, type Component } from 'vue'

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
  // Only the set: the workbench completes the rest of the query.
  return set ? { entitySet: set } : undefined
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

/* As in XDP: dark unless light is chosen; the choice outlives the tab. */
const THEME_KEY = 'odata.theme'
const theme = ref<'dark' | 'light'>(readTheme())

function readTheme(): 'dark' | 'light' {
  try {
    const stored = localStorage.getItem(THEME_KEY)
    if (stored === 'dark' || stored === 'light') return stored
  } catch {
    /* storage blocked: follow the system */
  }
  return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
}

function toggleTheme() {
  theme.value = theme.value === 'dark' ? 'light' : 'dark'
  try {
    localStorage.setItem(THEME_KEY, theme.value)
  } catch {
    /* only remembered for this tab then */
  }
}

watchEffect(() => {
  document.documentElement.dataset.theme = theme.value
})
</script>

<template>
  <header class="top">
    <svg class="top__logo" viewBox="0 0 24 24" aria-hidden="true">
      <ellipse cx="12" cy="5" rx="8" ry="3" />
      <path d="M4 5v14c0 1.7 3.6 3 8 3s8-1.3 8-3V5" />
      <path d="M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3" />
    </svg>
    <span class="top__brand">OData <span>Workbench</span></span>
    <!-- The workbench puts the open service here (serviceIn) -->
    <div id="top-service" class="top__service"></div>
    <button
      class="top__btn"
      :title="theme === 'dark' ? 'Helle Ansicht' : 'Dunkle Ansicht'"
      :aria-label="theme === 'dark' ? 'Helle Ansicht' : 'Dunkle Ansicht'"
      @click="toggleTheme"
    >
      <svg v-if="theme === 'dark'" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
      </svg>
      <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" /></svg>
    </button>
  </header>
  <main class="view">
    <h1 class="visually-hidden">OData Workbench</h1>
    <component
      :is="workbench"
      class="oq--xdp oq--fill"
      service-in="#top-service"
      :service-url="serviceUrl"
      :query="initialQuery"
      @update:service-url="(url: string) => write({ service: url })"
      @update:query="(q: QueryLike) => write({ query: JSON.stringify(q) })"
    />
  </main>
</template>
