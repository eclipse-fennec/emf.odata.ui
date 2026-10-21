<script setup lang="ts">
/**
 * The entity types of a service and their links, drawn with Vue Flow — the
 * library Gene's atlas diagram uses, in the same version.
 *
 * Starts on one type (the host's current one) with its neighbours; a click on
 * a box moves the focus there, a click on one of its sets asks the host to
 * open that set in the query. "Ganzes Modell" shows everything at once.
 */
import { computed, markRaw, nextTick, provide, ref, watch } from 'vue'
import { VueFlow, useVueFlow, MarkerType, type Edge, type Node, type NodeMouseEvent } from '@vue-flow/core'
import { Background } from '@vue-flow/background'
import { Controls } from '@vue-flow/controls'
import { MiniMap } from '@vue-flow/minimap'
import type { ServiceModel } from '../../odata.core/src/types'
import EntityTypeNode from './EntityTypeNode.vue'
import { allLayout, focusLayout, MAX_ALL, OPEN_SET, shortName } from './layout'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/controls/dist/style.css'
import '@vue-flow/minimap/dist/style.css'
import './diagram.css'

const props = defineProps<{
  model: ServiceModel
  /** Qualified entity type to start on */
  focus?: string | null
}>()
const emit = defineEmits<{
  /** The user picked an entity set to query */
  open: [entitySet: string]
}>()

provide(OPEN_SET, (set) => emit('open', set))

/** Each diagram its own Vue Flow store — several may live in one page. */
const flowId = `odata-diagram-${Math.random().toString(36).slice(2)}`
const { fitView } = useVueFlow(flowId)
const nodeTypes = { entityType: markRaw(EntityTypeNode) }

const types = computed(() => [...props.model.entityTypes.keys()].sort((a, b) => shortName(a).localeCompare(shortName(b))))
const firstWithSet = computed(() => props.model.entitySets[0]?.entityType.name ?? types.value[0] ?? null)

const mode = ref<'focus' | 'all'>('focus')
const current = ref<string | null>(props.focus ?? firstWithSet.value)
watch(
  () => props.focus,
  (f) => {
    if (f) current.value = f
  },
)

const layout = computed(() => {
  if (mode.value === 'all') return allLayout(props.model)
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

// A new arrangement is framed anew; the timeout lets Vue Flow measure the boxes first.
watch(layout, async () => {
  await nextTick()
  setTimeout(() => fitView({ padding: 0.15 }), 50)
})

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
        <button :class="{ 'oqd__on': mode === 'focus' }" @click="mode = 'focus'">mit Nachbarn</button>
        <button :class="{ 'oqd__on': mode === 'all' }" @click="mode = 'all'">ganzes Modell ({{ model.entityTypes.size }})</button>
      </span>
      <span class="oqd__hint">
        <template v-if="layout.capped">Die ersten {{ MAX_ALL }} Typen — mehr wird kein Bild. </template>
        Klick auf einen Typ: seine Nachbarn. Klick auf ein Entity-Set: abfragen.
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
        fit-view-on-init
        @node-click="onNodeClick"
      >
        <Background :gap="20" />
        <Controls :show-interactive="false" />
        <!-- A handful of boxes needs no overview; it would only cover one of them. -->
        <MiniMap v-if="mode === 'all'" pannable zoomable />
      </VueFlow>
    </div>
  </div>
</template>
