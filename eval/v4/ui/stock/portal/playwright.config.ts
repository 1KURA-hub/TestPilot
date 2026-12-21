import {defineConfig} from '@playwright/test'
export default defineConfig({testDir:'specimens',testMatch:'*.check.ts',use:{screenshot:'only-on-failure'}})
