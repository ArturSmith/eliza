import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  use: {
    baseURL: 'http://localhost:5174',
    permissions: ['geolocation'],
    geolocation: { latitude: 59.9139, longitude: 10.7522, accuracy: 5 },
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  webServer: [
    {
      command: 'node scripts/e2e-server.mjs',
      url: 'http://127.0.0.1:3002/api/health',
      reuseExistingServer: false,
      timeout: 30000,
    },
    {
      command: '../../node_modules/.bin/vite --host 127.0.0.1 --port 5174',
      cwd: './apps/web',
      url: 'http://localhost:5174',
      env: { ELIZA_API_TARGET: 'http://127.0.0.1:3002' },
      reuseExistingServer: false,
      timeout: 30000,
    },
  ],
});
