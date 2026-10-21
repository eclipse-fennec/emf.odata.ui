import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // The metadata parser uses DOMParser for CSDL XML.
    environment: 'jsdom',
    include: ['packages/*/test/**/*.test.ts'],
  },
})
