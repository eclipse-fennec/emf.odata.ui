<script setup lang="ts">
/**
 * One entity type as a box — the look of Gene's atlas class node: a header
 * with the name, the properties as `name : type`, the links below.
 * Its entity sets are buttons; a click opens one in the query.
 */
import { inject } from 'vue'
import { Handle, Position, type NodeProps } from '@vue-flow/core'
import { OPEN_SET, type TypeNodeData } from './layout'

defineProps<NodeProps<TypeNodeData>>()
// Vue Flow does not pass a custom node's events on; the diagram provides the handler.
const open = inject(OPEN_SET, () => {})
</script>

<template>
  <div
    class="oqd-node"
    :class="{ 'oqd-node--focused': data.focused, 'oqd-node--compact': data.compact }"
    :title="data.compact ? `${data.name} — Klick zeigt Felder und Nachbarn` : data.name"
  >
    <Handle type="target" :position="Position.Left" />
    <div class="oqd-node__header">
      <span class="oqd-node__name">{{ data.short }}</span>
      <span v-if="data.sets.length > 0" class="oqd-node__sets">
        <button v-for="set in data.sets" :key="set" class="oqd-node__set nodrag" title="In der Abfrage öffnen" @click.stop="open(set)">
          {{ set }} ›
        </button>
      </span>
    </div>
    <div v-if="data.compact" class="oqd-node__section oqd-node__counts">
      {{ data.propertyCount }} {{ data.propertyCount === 1 ? 'Feld' : 'Felder' }} ·
      {{ data.navigations.length }} {{ data.navigations.length === 1 ? 'Verknüpfung' : 'Verknüpfungen' }}
    </div>
    <template v-else>
      <div v-if="data.properties.length > 0" class="oqd-node__section">
        <div v-for="p in data.properties" :key="p.name" class="oqd-node__field">
          <span class="oqd-node__field-name">{{ p.name }}</span>
          <span v-if="data.key.includes(p.name)" class="oqd-node__key" title="Schlüssel">🔑</span>
          <span class="oqd-node__field-type">: {{ p.type }}</span>
        </div>
        <div v-if="data.more > 0" class="oqd-node__field oqd-node__more">… {{ data.more }} weitere</div>
      </div>
      <div v-if="data.navigations.length > 0" class="oqd-node__section oqd-node__section--links">
        <div v-for="n in data.navigations" :key="n.name" class="oqd-node__field">
          <span class="oqd-node__link-icon">◇</span>
          <span class="oqd-node__field-name">{{ n.name }}</span>
          <span class="oqd-node__field-type">: {{ n.target }} {{ n.collection ? '[*]' : '[0..1]' }}</span>
        </div>
      </div>
    </template>
    <Handle type="source" :position="Position.Right" />
  </div>
</template>
