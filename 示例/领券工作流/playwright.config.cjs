'use strict';
const { defineConfig } = require('playwright/test');
const channel = process.env.DEMO_BROWSER || 'chrome';
const fault = process.env.DEMO_FAULT === 'admin';
module.exports = defineConfig({
  testDir: __dirname,
  testMatch: /coupon\.spec\.cjs$/,
  timeout: 20000,
  expect: { timeout: 3500 },
  retries: 0,
  fullyParallel: true,
  workers: 2,
  outputDir: fault ? 'results/fault' : 'results/normal',
  reporter: [
    ['list', { printSteps: true }],
    ['html', { outputFolder: fault ? 'report/fault' : 'report/normal', open: 'never' }]
  ],
  use: {
    browserName: 'chromium',
    ...(channel === 'chromium' ? {} : { channel }),
    headless: true,
    locale: 'zh-CN',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure'
  }
});
