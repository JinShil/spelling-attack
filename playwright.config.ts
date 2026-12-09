import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  timeout: 40_000,
  workers: 3,
  use: { baseURL: 'http://127.0.0.1:4180/spelling-attack/', screenshot: 'only-on-failure' },
  webServer: {
    command: 'npm run preview -- --host 127.0.0.1 --port 4180 --strictPort',
    url: 'http://127.0.0.1:4180/spelling-attack/',
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: 'Desktop Chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'Android Chrome layout', grepInvert: /@campaign/, use: { ...devices['Pixel 7'] } },
    { name: 'iPhone WebKit layout', grepInvert: /@campaign/, use: { ...devices['iPhone 13'] } },
  ],
});
