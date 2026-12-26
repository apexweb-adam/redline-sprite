import { defineConfig } from '@playwright/test';

// LIVE_URL points the page checks at a deployed copy instead of the local build.
const live = process.env.LIVE_URL;

export default defineConfig({
  testDir: 'e2e',
  timeout: 40_000,
  workers: 3,
  fullyParallel: true,
  reporter: 'list',
  use: { baseURL: live ?? 'http://127.0.0.1:4817/' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 860 } } },
    { name: 'phone', use: { viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true } },
  ],
  ...(live ? {} : { webServer: { command: 'npx vite preview --port 4817 --strictPort', url: 'http://127.0.0.1:4817/', reuseExistingServer: false } }),
});
