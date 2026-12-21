import {defineConfig} from '@playwright/test';
const base = process.env.AITP_TARGET_BASE;
if (!base) throw Error('Set AITP_TARGET_BASE to your sandbox URL');
export default defineConfig({
  testDir:'./tests', retries:2, workers:1, timeout:15000, forbidOnly:true,
  reporter:[['json',{outputFile:'aitp-report.json'}]],
  projects:[{name:'chromium'}],
  use:{baseURL:base.replace(/\/$/,'')+'/', actionTimeout:2500,
       screenshot:process.env.AITP_VERIFY?'on':'only-on-failure',trace:'retain-on-failure'}
});
