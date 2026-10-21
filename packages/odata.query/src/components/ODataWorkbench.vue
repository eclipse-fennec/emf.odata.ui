<script setup lang="ts">
/**
 * The workbench: pick a service, pick an entity set, shape the query, read
 * the result. Everything the host needs to remember is emitted as plain data.
 */
import { computed, onMounted, ref, shallowRef, toRaw, watch } from 'vue'
import type { ODataClient, ODataFailure, QueryResult, QueryState, ServiceModel } from '../../../odata.core/src/types'
import type { ApplySupport } from '../types'
import QueryBuilder from './QueryBuilder.vue'
import ResultTable from './ResultTable.vue'

const props = defineProps<{
  client: ODataClient
  serviceUrl?: string
  query?: QueryState
  lockService?: boolean
}>()

const emit = defineEmits<{
  'update:serviceUrl': [url: string]
  'update:query': [query: QueryState]
}>()

const serviceInput = ref(props.serviceUrl ?? '')
const serviceRoot = ref<string | null>(null)
const model = shallowRef<ServiceModel | null>(null)
const loadingMetadata = ref(false)
const metadataError = ref<ODataFailure | null>(null)

const query = ref<QueryState | null>(null)
const result = shallowRef<QueryResult | null>(null)
const running = ref(false)
const runError = ref<ODataFailure | null>(null)
const setFilter = ref('')

const entitySet = computed(() => model.value?.entitySets.find((s) => s.name === query.value?.entitySet) ?? null)
/**
 * Whether the set can group. `$metadata` rarely says so — Fennec OData can
 * aggregate and does not announce it — so the set is asked once, cheaply,
 * and the answer kept for as long as the service is open.
 */
const applyAnswers = ref(new Map<string, boolean>())
const applySupport = computed<ApplySupport>(() => {
  if (model.value?.applySupported) return 'yes'
  const known = query.value ? applyAnswers.value.get(query.value.entitySet) : undefined
  return known === undefined ? 'checking' : known ? 'yes' : 'no'
})

async function probeApply(set: string) {
  const root = serviceRoot.value
  if (!root || model.value?.applySupported || applyAnswers.value.has(set)) return
  const supported = await props.client.probeApply(root, set)
  // The service may have changed meanwhile; an answer for another one is no answer.
  if (serviceRoot.value === root) applyAnswers.value = new Map(applyAnswers.value).set(set, supported)
}

watch(
  () => query.value?.entitySet,
  (set) => set && void probeApply(set),
)

/** What filter and sort can name: the set's own properties and those behind its to-one links. */
const paths = computed(() =>
  model.value && entitySet.value ? props.client.propertyPaths(model.value, entitySet.value.entityType) : [],
)
const visibleSets = computed(() => {
  const q = setFilter.value.trim().toLowerCase()
  const sets = model.value?.entitySets ?? []
  return q ? sets.filter((s) => s.name.toLowerCase().includes(q)) : sets
})

/** The URL of the current query, or why there is none. */
const built = computed<{ url: string | null; error: string | null }>(() => {
  if (!serviceRoot.value || !model.value || !query.value) return { url: null, error: null }
  try {
    return { url: props.client.buildUrl(serviceRoot.value, model.value, query.value), error: null }
  } catch (err) {
    return { url: null, error: (err as Error).message }
  }
})

async function loadService(initial?: QueryState) {
  const root = props.client.normalizeServiceRoot(serviceInput.value)
  if (!root) return
  loadingMetadata.value = true
  metadataError.value = null
  model.value = null
  query.value = null
  result.value = null
  applyAnswers.value = new Map()
  try {
    model.value = await props.client.loadMetadata(root)
    serviceRoot.value = root
    serviceInput.value = root
    emit('update:serviceUrl', root)
    const wanted = initial && model.value.entitySets.some((s) => s.name === initial.entitySet) ? initial : null
    if (wanted) {
      // A link from before $expand existed lacks it; complete rather than break.
      query.value = props.client.completeQuery(structuredClone(toRaw(wanted)))
      await run()
    }
  } catch (err) {
    metadataError.value = err as ODataFailure
  } finally {
    loadingMetadata.value = false
  }
}

async function selectSet(name: string) {
  query.value = props.client.emptyQuery(name)
  result.value = null
  await run()
}

/**
 * The pages visited since the query last ran, with the row offset each one
 * starts at. Paging walks this stack; the query itself stays as written.
 */
const pages = ref<{ url: string; offset: number }[]>([])
const offset = computed(() => pages.value.at(-1)?.offset ?? 0)

async function fetchPage(url: string): Promise<boolean> {
  running.value = true
  runError.value = null
  try {
    result.value = await props.client.execute(url)
    return true
  } catch (err) {
    runError.value = err as ODataFailure
    return false
  } finally {
    running.value = false
  }
}

async function run() {
  const url = built.value.url
  if (!url || !query.value) return
  pages.value = [{ url, offset: query.value.skip }]
  await fetchPage(url)
}

/**
 * The next page. A server that pages on its own (TripPin cuts at 8 rows
 * whatever `$top` says) sends a next link, and that wins; otherwise `$skip`
 * moves by `$top`.
 */
const nextPage = computed<string | null>(() => {
  const r = result.value
  const q = query.value
  if (!r || !q || !serviceRoot.value || !model.value) return null
  if (r.nextLink) return r.nextLink
  if (q.top === null || q.top <= 0) return null
  const after = offset.value + r.rows.length
  // $count must ignore $top, but some servers (TripPin) count the page. A
  // count no larger than the page says nothing; then a full page means more.
  const total = r.count !== null && r.count > r.rows.length ? r.count : null
  const more = total !== null ? after < total : r.rows.length === q.top
  return more ? props.client.buildUrl(serviceRoot.value, model.value, { ...toRaw(q), skip: after }) : null
})

async function page(direction: 1 | -1) {
  if (direction === 1) {
    const url = nextPage.value
    if (!url || !result.value) return
    const entry = { url, offset: offset.value + result.value.rows.length }
    if (await fetchPage(url)) pages.value.push(entry)
  } else if (pages.value.length > 1) {
    const previous = pages.value[pages.value.length - 2]
    if (await fetchPage(previous.url)) pages.value.pop()
  }
}

/**
 * The page on screen while the query is unchanged — that may be a later page
 * or a server's next link — and the edited query's URL once it differs.
 */
const shownUrl = computed(() => {
  const url = built.value.url
  return url && pages.value[0]?.url === url && result.value ? result.value.url : url
})

const copied = ref(false)
async function copyUrl() {
  const url = shownUrl.value
  if (!url) return
  await navigator.clipboard.writeText(url)
  copied.value = true
  setTimeout(() => (copied.value = false), 1500)
}

// toRaw: structuredClone cannot clone Vue's proxies.
watch(query, (q) => q && emit('update:query', structuredClone(toRaw(q))), { deep: true })

// A host that changes the service from outside — the DCAT viewer following a link.
watch(
  () => props.serviceUrl,
  (url) => {
    if (url && props.client.normalizeServiceRoot(url) !== serviceRoot.value) {
      serviceInput.value = url
      void loadService(props.query)
    }
  },
)

onMounted(() => {
  if (serviceInput.value) void loadService(props.query)
})
</script>

<template>
  <div class="oq">
    <form v-if="!lockService" class="oq-service" @submit.prevent="loadService()">
      <label class="oq-service__label" for="oq-service-url">OData-Dienst</label>
      <input
        id="oq-service-url"
        v-model="serviceInput"
        class="oq-input oq-service__input"
        type="url"
        placeholder="https://…/odata/ (Service-Root oder $metadata)"
        spellcheck="false"
      />
      <button class="oq-button oq-button--primary" :disabled="loadingMetadata || !serviceInput.trim()">
        {{ loadingMetadata ? 'Lädt…' : 'Laden' }}
      </button>
    </form>

    <div v-if="metadataError" class="oq-error" role="alert">
      <strong>$metadata konnte nicht geladen werden.</strong>
      {{ metadataError.message }}
      <code v-if="metadataError.url" class="oq-error__url">{{ metadataError.url }}</code>
    </div>

    <div v-if="model" class="oq-body">
      <aside class="oq-sets">
        <div class="oq-sets__head">
          Entity-Sets <span class="oq-muted">({{ model.entitySets.length }})</span>
        </div>
        <input
          v-if="model.entitySets.length > 8"
          v-model="setFilter"
          class="oq-input oq-sets__filter"
          type="search"
          placeholder="Filtern…"
        />
        <ul class="oq-sets__list">
          <li v-for="set in visibleSets" :key="set.name">
            <button
              class="oq-sets__item"
              :class="{ 'oq-sets__item--active': set.name === query?.entitySet }"
              :title="set.entityType.name"
              @click="selectSet(set.name)"
            >
              {{ set.name }}
            </button>
          </li>
        </ul>
        <p class="oq-muted oq-sets__version">OData {{ model.version }}</p>
      </aside>

      <section v-if="query && entitySet" class="oq-main">
        <QueryBuilder
          v-model="query"
          :entity-set="entitySet"
          :model="model"
          :paths="paths"
          :client="client"
          :apply="applySupport"
          :running="running"
          @run="run()"
        />

        <div class="oq-url">
          <code class="oq-url__text" :class="{ 'oq-url__text--invalid': built.error }">
            {{ built.error ?? shownUrl }}
          </code>
          <button class="oq-button" :disabled="!shownUrl" @click="copyUrl()">{{ copied ? 'Kopiert' : 'Kopieren' }}</button>
          <a v-if="shownUrl" class="oq-button" :href="shownUrl" target="_blank" rel="noopener">Öffnen</a>
        </div>

        <div v-if="runError" class="oq-error" role="alert">
          <strong>HTTP {{ runError.status || '—' }}:</strong> {{ runError.message }}
        </div>

        <ResultTable
          v-if="result"
          :result="result"
          :entity-set="entitySet"
          :select="query.select"
          :expand="query.expand"
          :group="query.group"
          :model="model"
          :offset="offset"
          :has-previous="pages.length > 1"
          :has-next="nextPage !== null"
          :running="running"
          @page="page"
        />
      </section>

      <p v-else class="oq-main oq-muted oq-hint">Links ein Entity-Set wählen.</p>
    </div>
  </div>
</template>
