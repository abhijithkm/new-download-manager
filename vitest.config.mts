import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'main',
          environment: 'node',
          globals: true,
          include: ['tests/main/**/*.test.ts', 'tests/integration/**/*.test.ts'],
          testTimeout: 30000
        }
      },
      {
        plugins: [react()],
        test: {
          name: 'renderer',
          environment: 'jsdom',
          globals: true,
          include: ['tests/renderer/**/*.test.tsx'],
          setupFiles: ['tests/renderer/setup.ts']
        }
      },
      {
        test: {
          name: 'page',
          environment: 'jsdom',
          globals: true,
          include: ['tests/page/**/*.test.ts']
        }
      }
    ]
  }
})
