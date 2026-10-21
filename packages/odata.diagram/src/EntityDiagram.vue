<script setup lang="ts">
/**
 * The entity types of a service and their links, drawn with Vue Flow — the
 * library Gene's atlas diagram uses, in the same version.
 *
 * Without a type to start on it shows the overview: every type as a compact
 * box, linked ones near each other. A click on a box shows that type with
 * its fields and neighbours; a click on one of its sets asks the host to open
 * that set in the query.
 */
import { computed, markRaw, nextTick, provide, ref, watch } from 'vue'
import { VueFlow, useVueFlow, MarkerType, type Edge, type Node, type NodeMouseEvent } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import { MiniMap } from '@vue-flow/minimap'
import type { ServiceModel } from '../../odata.core/src/types'
import EntityTypeNode from './EntityTypeNode.vue'
import { focusLayout, MAX_OVERVIEW, OPEN_SET, overviewLayout, shortName } from './layout'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/controls/dist/style.css'
import '@vue-flow/minimap/dist/style.css'
import './diagram.css'

const props = defineProps<{
  model: ServiceModel
  /** Qualified entity type to start on; without one, the overview */
  focus?: string | null
}>()
const emit = defineEmits<{
  /** The user picked an entity set to query */
  open: [entitySet: string]
}>()

provide(OPEN_SET, (set) => emit('open', set))

/** Each diagram its own Vue Flow store — several may live in one page. */
const flowId = `odata-diagram-${Math.random().toString(36).slice(2)}`
const { fitView, getViewport, setViewport } = useVueFlow(flowId)
/** Below this the field lines are no longer readable; rather pan than squint. */
const READABLE_ZOOM = 0.75
/** The picture is larger than the canvas at a readable size — then the minimap helps. */
const overflowing = ref(false)
const nodeTypes = { entityType: markRaw(EntityTypeNode) }

const types = computed(() => [...props.model.entityTypes.keys()].sort((a, b) => shortName(a).localeCompare(shortName(b))))
/** Where "Typ mit Nachbarn" starts without a given type: the best-connected one, first in the overview. */
const central = computed(() => overviewLayout(props.model, false).nodes[0]?.id ?? types.value[0] ?? null)

const mode = ref<'focus' | 'overview'>(props.focus ? 'focus' : 'overview')
/** Fields in the overview boxes; off gives names only, for models too large to read box by box. */
const fields = ref(true)
const current = ref<string | null>(props.focus ?? central.value)
watch(
  () => props.focus,
  (f) => {
    if (f) current.value = f
  },
)

const layout = computed(() => {
  if (mode.value === 'overview') return overviewLayout(props.model, fields.value)
  return current.value ? { ...focusLayout(props.model, current.value), capped: false } : { nodes: [], edges: [], capped: false }
})

const nodes = computed<Node[]>(() => layout.value.nodes)
const edges = computed<Edge[]>(() =>
  layout.value.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    label: e.label,
    type: 'smoothstep',
    class: e.collection ? 'oqd-edge oqd-edge--many' : 'oqd-edge',
    markerEnd: { type: MarkerType.ArrowClosed },
  })),
)

/**
 * A new arrangement is framed anew; the timeout lets Vue Flow measure the
 * boxes first. If the whole of it only fits at an unreadable size, it starts
 * readable at the top left instead — the first types are the best-connected.
 */
async function frame() {
  await nextTick()
  setTimeout(async () => {
    await fitView({ padding: 0.15 })
    overflowing.value = getViewport().zoom < READABLE_ZOOM
    if (overflowing.value) await setViewport({ x: 24, y: 24, zoom: READABLE_ZOOM })
  }, 50)
}
watch(layout, frame)

function onNodeClick(event: NodeMouseEvent) {
  current.value = event.node.id
  mode.value = 'focus'
}
</script>

<template>
  <div class="oqd">
    <div class="oqd__toolbar">
      <label>
        Typ
        <select v-model="current" class="oqd__select" @change="mode = 'focus'">
          <option v-for="t in types" :key="t" :value="t">{{ shortName(t) }}</option>
        </select>
      </label>
      <span class="oqd__toggle" role="group" aria-label="Ausschnitt">
        <button :class="{ 'oqd__on': mode === 'overview' }" @click="mode = 'overview'">Überblick ({{ model.entityTypes.size }})</button>
        <button :class="{ 'oqd__on': mode === 'focus' }" @click="mode = 'focus'">Typ mit Nachbarn</button>
      </span>
      <label v-if="mode === 'overview'" class="oqd__check">
        <input v-model="fields" type="checkbox" /> Felder
      </label>
      <span class="oqd__hint">
        <template v-if="layout.capped">Die ersten {{ MAX_OVERVIEW }} Typen — mehr wird kein Bild. </template>
        Klick auf einen Typ: Felder und Nachbarn. Klick auf ein Entity-Set: abfragen.<template v-if="overflowing">
          Ziehen verschiebt, das Mausrad zoomt.</template>
      </span>
    </div>
    <div class="oqd__canvas">
      <VueFlow
        :id="flowId"
        :nodes="nodes"
        :edges="edges"
        :node-types="nodeTypes"
        :nodes-connectable="false"
        :edges-updatable="false"
        :min-zoom="0.1"
        :max-zoom="2"
        @nodes-initialized="frame"
        @node-click="onNodeClick"
      >
        <Background :gap="20" />
        <Controls :show-interactive="false" />
        <!-- Only when the picture is larger than the canvas; otherwise it would just cover a box. -->
        <MiniMap v-if="overflowing" pannable zoomable />
      </VueFlow>
    </div>
  </div>
</template>
