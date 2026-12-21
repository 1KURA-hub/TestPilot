import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './specimens',
  testMatch: '*.check.ts',
  outputDir: 'results/artifacts',
  reporter: [['json', { outputFile: 'results/stock.json' }]],
})
