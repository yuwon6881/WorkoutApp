import type { PlaywrightTestConfig } from '@playwright/test';
import { testServers } from './servers';

const webPort = process.env.WORKOUT_TEST_WEB_PORT || '5182';

/// What the main and responsive suites have in common. CI retries a failure once so a single slow
/// moment does not stop a push, but reports the test as flaky and keeps the failed try's trace:
/// a test that needs its retry is still a fault to look into, sometimes the app's own.
export const shared = {
  testDir: './tests',
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  outputDir: process.env.WORKOUT_TEST_RESULTS_DIRECTORY || 'test-results',
  use: {
    baseURL: process.env.WORKOUT_BASE_URL || `http://localhost:${webPort}`,
    channel: 'chrome',
    headless: true,
    trace: 'retain-on-failure',
    // Without a limit, an action on something that never appears waits for the whole test's timeout.
    actionTimeout: 15000
  },
  webServer: process.env.WORKOUT_BASE_URL ? undefined : testServers,
  reporter: [['list'], ...(process.env.CI ? [['github'] as const] : []), ['./tests/disposable-database.ts']]
} satisfies PlaywrightTestConfig;
