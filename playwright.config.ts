import { defineConfig, devices } from '@playwright/test';
import path from 'path';

/**
 * E2E runs the renderer at http://localhost:5173 and talks to the desktop API
 * through the HTTP bridge (127.0.0.1:17865) started by Electron.
 *
 * `e2e/global-setup.ts` spawns Vite + Electron with a temp PBM_DATA_DIR unless
 * the bridge is already up (e.g. `npm run dev`) or PBM_E2E_SKIP_SPAWN=1.
 */
export default defineConfig({
  testDir: path.join(__dirname, 'e2e'),
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list']],
  globalSetup: path.join(__dirname, 'e2e', 'global-setup.ts'),
  globalTeardown: path.join(__dirname, 'e2e', 'global-teardown.ts'),
  use: {
    baseURL: process.env.PBM_E2E_BASE_URL || 'http://localhost:5173',
    viewport: { width: 1280, height: 820 },
    trace: 'on-first-retry',
    // Prefer PBM_E2E_CHANNEL; on Windows default to msedge when Playwright's
    // bundled Chromium isn't installed (common in offline/sandbox setups).
    ...(process.env.PBM_E2E_CHANNEL
      ? { channel: process.env.PBM_E2E_CHANNEL as 'chrome' | 'msedge' }
      : process.platform === 'win32'
        ? { channel: 'msedge' as const }
        : devices['Desktop Chrome']),
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...(process.env.PBM_E2E_CHANNEL
          ? { channel: process.env.PBM_E2E_CHANNEL as 'chrome' | 'msedge' }
          : process.platform === 'win32'
            ? { channel: 'msedge' as const }
            : devices['Desktop Chrome']),
      },
    },
  ],
});