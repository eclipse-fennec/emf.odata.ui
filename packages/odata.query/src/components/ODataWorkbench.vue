<script setup lang="ts">
/**
 * The workbench: pick a service, pick an entity set, shape the query, read
 * the result, follow its links. Everything the host needs to remember is
 * emitted as plain data.
 */
import { computed, onMounted, ref, shallowRef, toRaw, watch, type Component } from 'vue'
import type {
  NavigationModel,
  ODataClient,
  ODataFailure,
  QueryResult,
  QueryState,
  QueryTarget,
  ServiceModel,
} from '../../../odata.core/src/types'
import { columnsFor, type Row } from '../columns'
import { download, toCsv } from '../csv'
import type { ApplySupport } from '../types'
import QueryBuilder from './QueryBuilder.vue'
import ResultTable from './ResultTable.vue'

const props = defineProps<{
  client: ODataClient
  serviceUrl?: string
  query?: QueryState
  lockService?: boolean
  /** The entity diagram of odata.diagram, if that bundle is loaded */
  diagram?: Component
  /**
   * A selector in the host's page — its top bar — where the open service's
   * line goes instead of above the sets. The form for choosing one stays here.
   */
  serviceIn?: string
}>()

const emit = defineEmits<{
  'update:serviceUrl': [url: string]
  'update:query': [query: QueryState]
}>()

/** Stands in for the service root when the metadata came from a file without one. */
const NO_SERVICE = '<Service-URL>'
/** Where "CSV alle" stops — a browser tab holds the rows in memory. */
const MAX_EXPORT_ROWS = 10_000

const serviceInput = ref(props.serviceUrl ?? '')
/** The service line is open for another service */
const editingService = ref(false)
const serviceRoot = ref<string | null>(null)
const model = shallowRef<ServiceModel | null>(null)
const loadingMetadata = ref(false)
const metadataError = ref<ODataFailure | null>(null)
/** The metadata came from a file: queries are built, not sent. */
const offline = ref<string | null>(null)

const query = ref<QueryState | null>(null)
const result = shallowRef<QueryResult | null>(null)
/**
 * The query the result on screen came from. The table takes its columns
 * from it, not from the query being edited — checking a link must not
 * reshape rows that were fetched without it.
 */
const shownQuery = shallowRef<QueryState | null>(null)
const running = ref(false)
const runError = ref<ODataFailure | null>(null)
const setFilter = ref('')

/** Where the query's steps lead; `null` while there is no query or the steps are broken. */
const target = computed<QueryTarget | null>(() => {
  if (!model.value || !query.value) return null
  try {
    return props.client.resolveTarget(model.value, query.value)
  } catch {
    return null
  }
})

/* --------------------------------------------------------------- $apply */

/**
 * Whether the set can group. `$metadata` rarely says so — Fennec OData can
 * aggregate and does not announce it — so the set is asked once, cheaply,
 * and the answer kept for as long as the service is open. Offline nobody can
 * be asked; the query is only built, so grouping is offered.
 */
const applyAnswers = ref(new Map<string, boolean>())
const applySupport = computed<ApplySupport>(() => {
  if (model.value?.applySupported || offline.value) return 'yes'
  const known = query.value ? applyAnswers.value.get(query.value.entitySet) : undefined
  return known === undefined ? 'checking' : known ? 'yes' : 'no'
})

async function probeApply(set: string) {
  const root = serviceRoot.value
  if (!root || offline.value || model.value?.applySupported || applyAnswers.value.has(set)) return
  const supported = await props.client.probeApply(root, set)
  // The service may have changed meanwhile; an answer for another one is no answer.
  if (serviceRoot.value === root) applyAnswers.value = new Map(applyAnswers.value).set(set, supported)
}

watch(
  () => query.value?.entitySet,
  (set) => set && void probeApply(set),
)

/* ------------------------------------------------------------- the query */

/** What filter and sort can name: the target's own properties and those behind its to-one links. */
const paths = computed(() =>
  model.value && target.value ? props.client.propertyPaths(model.value, target.value.type) : [],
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

function reset() {
  metadataError.value = null
  model.value = null
  query.value = null
  result.value = null
  runError.value = null
  trail.value = []
  applyAnswers.value = new Map()
}

async function loadService(initial?: QueryState) {
  const root = props.client.normalizeServiceRoot(serviceInput.value)
  if (!root) return
  loadingMetadata.value = true
  reset()
  offline.value = null
  try {
    model.value = await props.client.loadMetadata(root)
    serviceRoot.value = root
    serviceInput.value = root
    editingService.value = false
    emit('update:serviceUrl', root)
    const wanted = initial && model.value.entitySets.some((s) => s.name === initial.entitySet) ? initial : null
    if (wanted) {
      // A link from an older version lacks newer fields; complete rather than break.
      query.value = props.client.completeQuery(structuredClone(toRaw(wanted)))
      view.value = 'query'
      await run()
    } else if (props.diagram) {
      // Nothing asked for yet: what the service consists of, at a glance.
      view.value = 'model'
    }
  } catch (err) {
    metadataError.value = err as ODataFailure
  } finally {
    loadingMetadata.value = false
  }
}

/**
 * `$metadata` from a file — for a service that blocks the browser (CORS) or
 * is out of reach. Queries are built and can be opened in a new tab, which
 * no CORS policy stops; a service URL in the field becomes their root.
 */
async function loadFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  reset()
  try {
    model.value = props.client.parseMetadata(await file.text())
    offline.value = file.name
    editingService.value = false
    if (props.diagram) view.value = 'model'
    serviceRoot.value = props.client.normalizeServiceRoot(serviceInput.value) || NO_SERVICE
  } catch (err) {
    metadataError.value = { status: 0, message: (err as Error).message, url: file.name }
  }
}

/** Query or model diagram — the latter only when odata.diagram is loaded. */
const view = ref<'query' | 'model'>('query')

async function selectSet(name: string) {
  view.value = 'query'
  trail.value = []
  query.value = props.client.emptyQuery(name)
  result.value = null
  await run()
}

/* ---------------------------------------------------------------- links */

/** The queries left behind by following links — the breadcrumbs back. */
const trail = ref<QueryState[]>([])

/**
 * One crumb per step, showing only what that step added — `('ALFKI')/Orders`;
 * the whole path stands in the URL line already.
 */
const crumbs = computed(() =>
  [...trail.value, ...(query.value ? [query.value] : [])].map((q) => {
    const last = q.steps.at(-1)
    if (!last) return q.entitySet
    return `${last.key !== null ? `(${last.key})` : ''}/${last.navigation}`
  }),
)

/** `Customers('ALFKI')` + `Orders` → a fresh query on `Customers('ALFKI')/Orders`. */
async function follow(row: Row, nav: NavigationModel) {
  const q = query.value
  const t = target.value
  if (!q || !t) return
  const key = t.collection ? props.client.keyPredicate(t.type, row) : null
  if (t.collection && key === null) return
  trail.value = [...trail.value, structuredClone(toRaw(q))]
  query.value = props.client.completeQuery({
    entitySet: q.entitySet,
    steps: [...structuredClone(toRaw(q.steps)), { key, navigation: nav.name }],
  })
  await run()
}

async function back(index: number) {
  const q = trail.value[index]
  if (!q) return
  trail.value = trail.value.slice(0, index)
  query.value = q
  await run()
}

/* --------------------------------------------------------------- paging */

/**
 * The pages visited since the query last ran, with the row offset each one
 * starts at. Paging walks this stack; the query itself stays as written.
 */
const pages = ref<{ url: string; offset: number }[]>([])
const offset = computed(() => pages.value.at(-1)?.offset ?? 0)
const offlineHint = ref(false)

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
  // Without a service there is nothing to send to; the URL is the result.
  if (offline.value && serviceRoot.value === NO_SERVICE) {
    offlineHint.value = true
    return
  }
  offlineHint.value = false
  const ran = structuredClone(toRaw(query.value))
  pages.value = [{ url, offset: ran.skip }]
  if (await fetchPage(url)) {
    shownQuery.value = ran
    firstPageRows.value = result.value?.rows.length ?? 0
  }
}

/**
 * How long a page really is: what the first one brought, not what `$top`
 * asked — a server that pages on its own cuts shorter.
 */
const firstPageRows = ref(0)
const pageCount = computed(() => {
  const c = result.value?.count ?? null
  const start = pages.value[0]?.offset ?? 0
  if (c === null || firstPageRows.value <= 0 || c < start) return null
  return Math.max(1, Math.ceil((c - start) / firstPageRows.value))
})

/**
 * The page after `r`, which started at `start`. A server that pages on its
 * own (TripPin cuts at 8 rows whatever `$top` says) sends a next link, and
 * that wins; otherwise `$skip` moves by `$top`.
 */
function pageAfter(r: QueryResult, start: number): string | null {
  // The pages belong to the query that ran, even while the next one is being edited.
  const q = shownQuery.value ?? query.value
  if (!q || !serviceRoot.value || !model.value || !target.value?.collection) return null
  if (r.nextLink) return r.nextLink
  if (q.top === null || q.top <= 0) return null
  const after = start + r.rows.length
  // $count must ignore $top, but some servers (TripPin) count the page. A
  // count no larger than the page says nothing; then a full page means more.
  const total = r.count !== null && r.count > r.rows.length ? r.count : null
  const more = total !== null ? after < total : r.rows.length === q.top
  return more ? props.client.buildUrl(serviceRoot.value, model.value, { ...toRaw(q), skip: after }) : null
}

const nextPage = computed(() => (result.value ? pageAfter(result.value, offset.value) : null))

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
 * Rows per page, where to start, whether to count — set at the result and
 * run at once. `skip` is the row the page on screen starts at, so editing
 * it after paging goes on from there.
 */
async function setPaging(change: Partial<Pick<QueryState, 'top' | 'skip' | 'count'>>) {
  if (!query.value) return
  Object.assign(query.value, change)
  await run()
}

/* --------------------------------------------------------------- export */

const exporting = ref(false)

/** This page, or every page from the query's first one on — fetched again, up to MAX_EXPORT_ROWS. */
async function exportCsv(scope: 'page' | 'all') {
  const q = query.value
  const t = target.value
  const first = pages.value[0]
  if (!q || !t || !model.value || !result.value) return
  let rows: Row[] = [...result.value.rows]
  if (scope === 'all' && first) {
    exporting.value = true
    try {
      rows = []
      let url: string | null = first.url
      let start = first.offset
      while (url && rows.length < MAX_EXPORT_ROWS) {
        const r: QueryResult = await props.client.execute(url)
        rows.push(...r.rows)
        url = r.rows.length > 0 ? pageAfter(r, start) : null
        start += r.rows.length
      }
      rows = rows.slice(0, MAX_EXPORT_ROWS)
    } catch (err) {
      runError.value = err as ODataFailure
      return
    } finally {
      exporting.value = false
    }
  }
  const shown = shownQuery.value ?? q
  const columns = columnsFor({
    rows,
    type: t.type,
    select: shown.select,
    expand: shown.expand,
    group: shown.group,
    model: model.value,
  })
  download(`${t.path.replace(/[^\w.-]+/g, '_')}.csv`, toCsv(columns, rows))
}

/* ------------------------------------------------------------------ URL */

/**
 * The page on screen while the query is unchanged — that may be a later page
 * or a server's next link — and the edited query's URL once it differs.
 */
const shownUrl = computed(() => {
  const url = built.value.url
  return url && pages.value[0]?.url === url && result.value ? result.value.url : url
})
/** A placeholder root cannot be opened; the URL is for copying then. */
const openable = computed(() => !!shownUrl.value && !shownUrl.value.startsWith(NO_SERVICE))

/** `NorthwindModel.Product` → `Product`: the namespace says nothing within one service. */
function shortName(qualified: string): string {
  return qualified.slice(qualified.lastIndexOf('.') + 1)
}

/** How many entries the shown query has, when the service counted them. */
const total = computed(() => {
  const c = result.value?.count ?? null
  return c !== null && result.value && c >= result.value.rows.length ? c : null
})

/** The URL is there on demand — the query's shape stands in the builder already. */
const showUrl = ref(false)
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
    <!-- The service: a form until one is open, then a single line -->
    <!-- In the host's bar it stands outside .oq: its own frame carries the tokens and the host's classes -->
    <Teleport defer :to="serviceIn ?? 'body'" :disabled="!serviceIn">
      <div
        v-if="!lockService && model && !editingService"
        :class="serviceIn ? ['oq', 'oq-service-host', $attrs.class] : undefined"
        class="oq-service oq-service--open"
      >
        <span class="oq-muted">Dienst</span>
        <code class="oq-service__root" :title="offline ? undefined : (serviceRoot ?? undefined)">{{ offline ?? serviceRoot }}</code>
        <span class="oq-badge">OData {{ model.version }}</span>
        <button type="button" class="oq-button oq-button--ghost oq-button--small" @click="editingService = true">Wechseln</button>
      </div>
    </Teleport>
    <form v-if="!lockService && (!model || editingService)" class="oq-service" @submit.prevent="loadService()">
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
      <label class="oq-button oq-file" title="$metadata als Datei — wenn der Dienst den Browser nicht lässt">
        Datei…
        <input type="file" accept=".xml,.edmx,.json,application/xml,application/json" @change="loadFile" />
      </label>
      <button v-if="model" type="button" class="oq-button oq-button--ghost" @click="editingService = false">Abbrechen</button>
    </form>

    <div v-if="metadataError" class="oq-error" role="alert">
      <strong>$metadata konnte nicht geladen werden.</strong>
      {{ metadataError.message }}
      <code v-if="metadataError.url" class="oq-error__url">{{ metadataError.url }}</code>
      <span v-if="metadataError.status === 0 && !offline" class="oq-error__hint">
        Blockiert der Dienst den Browser, lässt sich sein $metadata als Datei laden.
      </span>
    </div>

    <div v-if="offline" class="oq-note-box">
      Modell aus <strong>{{ offline }}</strong>. Abfragen werden gebaut, nicht gesendet — „Öffnen“ zeigt sie in
      einem neuen Tab.<template v-if="serviceRoot === NO_SERVICE"> Für eine echte URL unter „Wechseln“ die Service-URL eintragen und die Datei erneut laden.</template>
    </div>

    <div v-if="model" class="oq-body">
      <nav class="oq-sets" aria-label="Entity-Sets">
        <div class="oq-sets__head">
          <span>Entity-Sets</span>
          <span class="oq-muted">{{ model.entitySets.length }}</span>
        </div>
        <input
          v-if="model.entitySets.length > 8"
          v-model="setFilter"
          class="oq-input oq-sets__filter"
          type="search"
          placeholder="Set suchen …"
          aria-label="Set suchen"
        />
        <ul class="oq-sets__list">
          <li v-for="set in visibleSets" :key="set.name">
            <button
              class="oq-sets__item"
              :class="{ 'oq-sets__item--active': set.name === query?.entitySet }"
              :aria-current="set.name === query?.entitySet ? 'true' : undefined"
              :title="`${set.name} — ${set.entityType.name}`"
              @click="selectSet(set.name)"
            >
              <span class="oq-sets__name">{{ set.name }}</span>
              <span v-if="shortName(set.entityType.name) !== set.name" class="oq-sets__type">{{ shortName(set.entityType.name) }}</span>
            </button>
          </li>
        </ul>
      </nav>

      <section class="oq-main">
        <!-- What is open, and the two ways of looking at it -->
        <div class="oq-head">
          <div class="oq-head__title">
            <template v-if="query && target">
              <span class="oq-muted oq-head__eyebrow">{{ target.collection ? 'Entity-Set' : 'Eintrag' }}</span>
              <h2>
                {{ target.path }}
                <span class="oq-head__meta">{{ shortName(target.type.name) }}<template v-if="total !== null"> · {{ total }} Einträge</template></span>
              </h2>
            </template>
            <h2 v-else-if="view === 'model'">Modell</h2>
          </div>
          <div v-if="diagram" class="oq-tabs" role="tablist" aria-label="Ansicht">
            <button role="tab" class="oq-tab" :class="{ 'oq-tab--on': view === 'query' }" :aria-selected="view === 'query'" @click="view = 'query'">
              Abfrage
            </button>
            <button role="tab" class="oq-tab" :class="{ 'oq-tab--on': view === 'model' }" :aria-selected="view === 'model'" @click="view = 'model'">
              Modell
            </button>
          </div>
        </div>

        <component v-if="diagram && view === 'model'" :is="diagram" :model="model" :focus="target?.type.name ?? null" @open="selectSet" />

        <template v-else-if="query && target">
          <nav v-if="trail.length > 0" class="oq-crumbs" aria-label="Weg über Verknüpfungen">
            <template v-for="(c, i) in crumbs" :key="i">
              <button v-if="i < crumbs.length - 1" class="oq-link" @click="back(i)">{{ c }}</button>
              <strong v-else>{{ c }}</strong>
              <span v-if="i < crumbs.length - 1" class="oq-muted"> › </span>
            </template>
          </nav>

          <QueryBuilder
            v-model="query"
            :type="target.type"
            :label="target.path"
            :single="!target.collection"
            :model="model"
            :paths="paths"
            :client="client"
            :apply="applySupport"
            :running="running"
            @run="run()"
          />

          <!-- A query that cannot be built says so at once -->
          <code v-if="built.error" class="oq-url__text oq-url__text--invalid">{{ built.error }}</code>

          <div v-if="offlineHint" class="oq-note-box">
            Ohne Service-URL wird nichts gesendet. Die Abfrage steht unter „URL“ zum Kopieren.
            <code class="oq-url__text">{{ shownUrl }}</code>
          </div>

          <div v-if="runError" class="oq-error" role="alert">
            <strong>HTTP {{ runError.status || '—' }}:</strong> {{ runError.message }}
            <code v-if="runError.url" class="oq-error__url">{{ runError.url }}</code>
          </div>

          <ResultTable
            v-if="result"
            :result="result"
            :type="target.type"
            :single="!target.collection"
            :select="(shownQuery ?? query).select"
            :expand="(shownQuery ?? query).expand"
            :group="(shownQuery ?? query).group"
            :model="model"
            :client="client"
            :offset="offset"
            :top="query.top"
            :count="query.count"
            :page-number="pages.length"
            :page-count="pageCount"
            :has-previous="pages.length > 1"
            :has-next="nextPage !== null"
            :running="running"
            :exporting="exporting"
            @page="page"
            @paging="setPaging"
            @follow="follow"
            @export="exportCsv"
          >
            <template #tools>
              <button
                class="oq-button oq-button--small"
                :class="{ 'oq-button--on': showUrl }"
                :aria-expanded="showUrl"
                :disabled="!shownUrl"
                @click="showUrl = !showUrl"
              >
                URL {{ showUrl ? '▾' : '▸' }}
              </button>
            </template>
            <template v-if="showUrl && shownUrl" #url>
              <div class="oq-url">
                <code class="oq-url__text">{{ shownUrl }}</code>
                <button class="oq-button oq-button--small" @click="copyUrl()">{{ copied ? 'Kopiert' : 'Kopieren' }}</button>
                <a v-if="openable" class="oq-button oq-button--small" :href="shownUrl" target="_blank" rel="noopener">Öffnen</a>
              </div>
            </template>
          </ResultTable>
        </template>

        <p v-else-if="query && built.error" class="oq-error">{{ built.error }}</p>
        <p v-else class="oq-muted oq-hint">
          Links ein Entity-Set wählen<template v-if="diagram">
            — oder <button class="oq-link" @click="view = 'model'">das Modell als Diagramm</button> ansehen</template>.
        </p>
      </section>
    </div>
  </div>
</template>
