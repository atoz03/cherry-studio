import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  test: {
    globals: true,
    setupFiles: [path.resolve(__dirname, './test_utils/setup.ts')]
  },
  resolve: {
    alias: [
      { find: '@', replacement: path.resolve(__dirname, './src') },
      { find: '@test-utils', replacement: path.resolve(__dirname, './test_utils') },
      // Mock external packages that may not be available in test environment; subpaths share the mock.
      {
        find: /^@cherrystudio\/ai-sdk-provider(\/.*)?$/,
        replacement: path.resolve(__dirname, './test_utils/mocks/ai-sdk-provider.ts')
      }
    ]
  },
  oxc: {
    target: 'node18'
  }
})
