import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  base: '/webcut/',
  plugins: [react()],
  build: {
    rolldownOptions: {
      // The studio, and pages that can be read without running any script.
      input: [
        'index.html',
        'guide/index.html',
        'faq/index.html',
        'privacy/index.html',
        'terms/index.html',
      ],
    },
  },
  test: {
    // The engine is pure TypeScript, so tests deliberately run without a DOM.
    environment: 'node',
    include: ['src/test/**/*.test.ts'],
  },
})
