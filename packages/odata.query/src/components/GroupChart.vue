<script setup lang="ts">
/**
 * Grouped rows as horizontal bars: one bar per group, one measure at a time.
 *
 * Horizontal because group labels are text of any length, and one measure
 * because two of different scale on one axis would mislead — the picker
 * switches instead. A single series needs no legend; the picker names it.
 * The bars take the host's accent (a single mark color only has to clear
 * contrast against the surface, which every host's accent does); every text
 * uses ink, never the bar color. The table stays one click away.
 */
import { computed, ref, watch } from 'vue'
import type { Column, Row } from '../columns'

const props = defineProps<{
  rows: readonly Row[]
  /** The grouped paths — together they label a bar */
  labels: Column[]
  /** The numeric result columns — aggregates and the count */
  measures: Column[]
}>()

const measureKey = ref(props.measures[0]?.key ?? '')
watch(
  () => props.measures.map((m) => m.key).join(),
  () => {
    if (!props.measures.some((m) => m.key === measureKey.value)) measureKey.value = props.measures[0]?.key ?? ''
  },
)
const measure = computed(() => props.measures.find((m) => m.key === measureKey.value))

const BAR = 18
const GAP = 10
const LABEL_WIDTH = 200
const VALUE_ROOM = 64
const WIDTH = 760
const PLOT = WIDTH - LABEL_WIDTH - VALUE_ROOM

const bars = computed(() =>
  props.rows.map((row) => {
    const label = props.labels.map((c) => c.text(row) || '—').join(' / ') || 'gesamt'
    const raw = measure.value?.value(row) ?? ''
    const value = Number(raw)
    return { label, value: Number.isFinite(value) ? value : 0, text: raw }
  }),
)

/** The axis starts at zero; negative values grow to the left of it. */
const domain = computed(() => {
  const values = bars.value.map((b) => b.value)
  return { min: Math.min(0, ...values), max: Math.max(0, ...values, 1e-9) }
})

/** Negative bars carry their value label to the left; that needs room beside the group labels. */
function x(v: number): number {
  const { min, max } = domain.value
  const left = LABEL_WIDTH + (min < 0 ? VALUE_ROOM : 0)
  const width = PLOT - (min < 0 ? VALUE_ROOM : 0)
  return left + ((v - min) / (max - min)) * width
}

/** 3–5 clean ticks: 1, 2 or 5 times a power of ten. */
const ticks = computed(() => {
  const { min, max } = domain.value
  const raw = (max - min) / 4
  const pow = 10 ** Math.floor(Math.log10(raw || 1))
  const step = [1, 2, 5, 10].map((m) => m * pow).find((s) => s >= raw) ?? pow * 10
  const out: number[] = []
  for (let t = Math.ceil(min / step) * step; t <= max + step * 1e-6; t += step) out.push(Number(t.toPrecision(12)))
  return out
})

const compact = new Intl.NumberFormat('de-DE', { notation: 'compact', maximumFractionDigits: 1 })
const exact = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 4 })

/** A bar from the zero line to its value, its data end rounded by 4px, the baseline end square. */
function barPath(v: number, y: number): string {
  const x0 = x(0)
  const x1 = x(v)
  const r = Math.min(4, Math.abs(x1 - x0), BAR / 2)
  if (x1 === x0) return ''
  const dir = x1 > x0 ? 1 : -1
  const xe = x1 - dir * r
  return [
    `M${x0},${y}`,
    `H${xe}`,
    `Q${x1},${y} ${x1},${y + r}`,
    `V${y + BAR - r}`,
    `Q${x1},${y + BAR} ${xe},${y + BAR}`,
    `H${x0}`,
    'Z',
  ].join(' ')
}

const height = computed(() => bars.value.length * (BAR + GAP) + 28)
const hovered = ref<number | null>(null)

function short(label: string): string {
  return label.length > 30 ? `${label.slice(0, 29)}…` : label
}
</script>

<template>
  <div class="oq-chart">
    <div class="oq-row">
      <label v-if="measures.length > 1">
        Kennzahl
        <select v-model="measureKey" class="oq-input oq-input--narrow">
          <option v-for="m in measures" :key="m.key" :value="m.key">{{ m.key }}</option>
        </select>
      </label>
      <span v-else class="oq-label">{{ measure?.key }}</span>
      <span class="oq-muted">je Gruppe · {{ bars.length }} Gruppen dieser Seite</span>
    </div>
    <svg
      class="oq-chart__svg"
      :viewBox="`0 0 ${WIDTH} ${height}`"
      role="img"
      :aria-label="`${measure?.key} je Gruppe`"
    >
      <!-- Gridlines: hairline, one step off the surface -->
      <g class="oq-chart__grid">
        <line v-for="t in ticks" :key="t" :x1="x(t)" :x2="x(t)" y1="0" :y2="height - 22" />
      </g>
      <g class="oq-chart__ticks">
        <text v-for="t in ticks" :key="t" :x="x(t)" :y="height - 6" text-anchor="middle">{{ compact.format(t) }}</text>
      </g>
      <g
        v-for="(b, i) in bars"
        :key="i"
        class="oq-chart__bar"
        :class="{ 'oq-chart__bar--dim': hovered !== null && hovered !== i }"
        @mouseenter="hovered = i"
        @mouseleave="hovered = null"
      >
        <!-- The whole row is the hit target, larger than the bar -->
        <rect class="oq-chart__hit" x="0" :y="i * (BAR + GAP)" :width="WIDTH" :height="BAR + GAP" />
        <title>{{ b.label }}: {{ exact.format(b.value) }}</title>
        <text class="oq-chart__label" :x="LABEL_WIDTH - 8" :y="i * (BAR + GAP) + BAR / 2" text-anchor="end" dominant-baseline="central">
          {{ short(b.label) }}
        </text>
        <path class="oq-chart__mark" :d="barPath(b.value, i * (BAR + GAP))" />
        <text
          class="oq-chart__value"
          :x="b.value >= 0 ? x(b.value) + 6 : x(b.value) - 6"
          :y="i * (BAR + GAP) + BAR / 2"
          :text-anchor="b.value >= 0 ? 'start' : 'end'"
          dominant-baseline="central"
        >
          {{ compact.format(b.value) }}
        </text>
      </g>
      <line class="oq-chart__zero" :x1="x(0)" :x2="x(0)" y1="0" :y2="height - 22" />
    </svg>
  </div>
</template>
