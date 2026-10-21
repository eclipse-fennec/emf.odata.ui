<script setup lang="ts">
/** Gene's navigator for the OData perspective: open a service, or one used before. */
import { ref } from 'vue'
import { current, forget, open, recent } from './services'

const input = ref('')

function submit() {
  if (!input.value.trim()) return
  open(input.value)
  input.value = ''
}

/** The host without scheme, the path below it — the root alone says little. */
function label(url: string): { host: string; path: string } {
  try {
    const u = new URL(url)
    return { host: u.host, path: u.pathname.replace(/^\/|\/$/g, '') || '/' }
  } catch {
    return { host: url, path: '' }
  }
}
</script>

<template>
  <div class="oq-nav">
    <form class="oq-nav__open" @submit.prevent="submit()">
      <input v-model="input" type="url" placeholder="Service-URL…" spellcheck="false" />
      <button :disabled="!input.trim()" title="Öffnen"><i class="pi pi-arrow-right" /></button>
    </form>
    <div class="oq-nav__head">Zuletzt verwendet</div>
    <ul v-if="recent.length > 0" class="oq-nav__list">
      <li v-for="url in recent" :key="url" :class="{ 'oq-nav__item--active': url === current }" :title="url">
        <button class="oq-nav__item" @click="open(url)">
          <i class="pi pi-database" />
          <span class="oq-nav__text">
            <span class="oq-nav__path">{{ label(url).path }}</span>
            <span class="oq-nav__host">{{ label(url).host }}</span>
          </span>
        </button>
        <button class="oq-nav__forget" title="Aus der Liste entfernen" @click="forget(url)">
          <i class="pi pi-times" />
        </button>
      </li>
    </ul>
    <p v-else class="oq-nav__empty">Noch keine Dienste. Eine Service-URL oben eingeben — sie erscheint hier, sobald ihre Metadaten gelesen sind.</p>
  </div>
</template>
