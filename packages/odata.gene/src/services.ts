/**
 * What the navigator and the workbench tab share: the service on screen and
 * the services used before. Module state — both panels come from this bundle.
 */
import { ref } from 'vue'

const STORAGE_KEY = 'odata.gene.recent'
const MAX_RECENT = 12

function load(): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]') as unknown
    return Array.isArray(list) ? list.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

function save(list: string[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list))
  } catch {
    /* private mode: the list lives for the session only */
  }
}

/** The service the workbench shows; the navigator sets it. */
export const current = ref('')
export const recent = ref<string[]>(load())

export function open(url: string) {
  current.value = url.trim()
}

/** Called once the workbench has read a service's metadata — only working services are kept. */
export function remember(url: string) {
  recent.value = [url, ...recent.value.filter((u) => u !== url)].slice(0, MAX_RECENT)
  save(recent.value)
}

export function forget(url: string) {
  recent.value = recent.value.filter((u) => u !== url)
  save(recent.value)
}
