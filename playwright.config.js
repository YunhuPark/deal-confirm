import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  workers: 2,
  retries: 0,
  use: { browserName: 'chromium' },
});
