import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  base: '/webcut/',
  plugins: [react()],
  test: {
    // The engine is pure TypeScript, so tests deliberately run without a DOM.
    environment: 'node',
    include: ['src/test/**/*.test.ts'],
  },
})
