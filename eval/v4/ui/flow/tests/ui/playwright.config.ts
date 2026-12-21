import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './cases', retries: 1,
  webServer: {command:'node ../../server.cjs', port:3888, timeout:5000},
  use: {baseURL:'http://127.0.0.1:3888', screenshot:'only-on-failure'}
})
