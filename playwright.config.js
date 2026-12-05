import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  timeout: 75_000,
  workers: 1,
  projects: [
    { name: 'studio', testMatch: '**/studio.spec.js' },
    { name: 'omr', testMatch: '**/recognition.spec.js', timeout: 270_000 },
  ],
});
