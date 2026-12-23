import { defineConfig, devices } from '@playwright/test';
import { join } from 'node:path';
import { testServers } from './tests/servers';

const authDirectory = process.env.WORKOUT_TEST_AUTH_DIRECTORY || 'tests/.auth';
const webPort = process.env.WORKOUT_TEST_WEB_PORT || '5182';

export default defineConfig({
  testDir: './tests', fullyParallel: false, workers: 1, timeout: 120000,
  outputDir: process.env.WORKOUT_TEST_RESULTS_DIRECTORY || 'test-results',
  use: { baseURL: process.env.WORKOUT_BASE_URL || `http://localhost:${webPort}`, headless: true, trace: 'retain-on-failure', channel: 'chrome', reducedMotion: 'reduce' },
  projects: [
    { name: 'setup', testMatch: 'auth.setup.ts' },
    { name: 'auth-view', testMatch: 'auth.spec.ts', use: { ...devices['Desktop Chrome'] } },
    { name: 'desktop', testMatch: ['loading-layout.spec.ts', 'dialog-close.spec.ts', 'load-step.spec.ts', 'offline-start.spec.ts', 'app.spec.ts', 'view-read-performance.spec.ts', 'weight-basis.spec.ts', 'overview-uplift.spec.ts', 'import-uplift.spec.ts', 'app-update.spec.ts', 'ask-ai.spec.ts', 'error-feedback.spec.ts', 'workout-slot.spec.ts', 'program-edit-active.spec.ts', 'program-edit-batch.spec.ts', 'program-edit-operations.spec.ts', 'program-day-overview-readonly.spec.ts', 'workout-finish-review.spec.ts', 'swap-finish-program.spec.ts', 'set-type-live.spec.ts', 'workout-live-sync.spec.ts', 'workout-rest-clock.spec.ts', 'exercise-history-clear.spec.ts', 'exercise-detail.spec.ts', 'import-conflict.spec.ts', 'workout-warmups.spec.ts', 'week-reorder.spec.ts', 'workout-menu-stability.spec.ts', 'settings-effects.spec.ts'], dependencies: ['setup'], use: { ...devices['Desktop Chrome'], storageState: join(authDirectory, 'lifter.json'), viewport: { width: 1440, height: 1000 } } },
    { name: 'mobile', testMatch: ['app.spec.ts', 'view-read-performance.spec.ts', 'weight-basis.spec.ts', 'overview-uplift.spec.ts', 'import-uplift.spec.ts', 'app-update.spec.ts', 'error-feedback.spec.ts', 'workout-slot.spec.ts', 'program-edit-active.spec.ts', 'program-edit-batch.spec.ts', 'program-edit-operations.spec.ts', 'program-day-overview-readonly.spec.ts', 'workout-finish-review.spec.ts', 'swap-finish-program.spec.ts', 'set-type-live.spec.ts', 'workout-live-sync.spec.ts', 'workout-rest-clock.spec.ts', 'exercise-history-clear.spec.ts', 'exercise-detail.spec.ts', 'import-conflict.spec.ts', 'workout-warmups.spec.ts'], dependencies: ['setup'], use: { ...devices['iPhone 13'], storageState: join(authDirectory, 'lifter.json'), defaultBrowserType: 'chromium' } },
    // import-conflict.spec.ts stays off this size: a third run would pass the ten uploads the API allows in five minutes.
    { name: 'tablet', testMatch: ['app.spec.ts', 'view-read-performance.spec.ts', 'weight-basis.spec.ts', 'overview-uplift.spec.ts', 'import-uplift.spec.ts', 'app-update.spec.ts', 'error-feedback.spec.ts', 'workout-slot.spec.ts', 'program-edit-active.spec.ts', 'program-edit-batch.spec.ts', 'program-edit-operations.spec.ts', 'program-day-overview-readonly.spec.ts', 'workout-finish-review.spec.ts', 'swap-finish-program.spec.ts', 'set-type-live.spec.ts', 'workout-live-sync.spec.ts', 'workout-rest-clock.spec.ts', 'exercise-history-clear.spec.ts', 'exercise-detail.spec.ts', 'workout-warmups.spec.ts'], dependencies: ['setup'], use: { ...devices['Desktop Chrome'], storageState: join(authDirectory, 'lifter.json'), viewport: { width: 768, height: 1024 } } },
    // The stopped-import screen, served from a mocked import list, at a phone and a desktop size.
    { name: 'import-failure-phone', testMatch: 'import-failure.spec.ts', dependencies: ['setup'], use: { ...devices['iPhone 13'], storageState: join(authDirectory, 'lifter.json'), defaultBrowserType: 'chromium' } },
    { name: 'import-failure-desktop', testMatch: 'import-failure.spec.ts', dependencies: ['setup'], use: { ...devices['Desktop Chrome'], storageState: join(authDirectory, 'lifter.json'), viewport: { width: 1440, height: 1000 } } },
    // Real touch input on an Android phone profile: gestures, sheets, and keyboard behaviour.
    // Pixel baselines at a phone and a desktop size.
    { name: 'baseline-phone', testMatch: 'baseline.spec.ts', use: { ...devices['Pixel 7'] } },
    { name: 'baseline-desktop', testMatch: 'baseline.spec.ts', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } } },
    { name: 'visual-capture', testMatch: 'visual-capture.spec.ts', dependencies: ['setup'], use: { ...devices['Desktop Chrome'], storageState: join(authDirectory, 'lifter.json') } },
    { name: 'touch', testMatch: ['offline-start.spec.ts', 'load-step.spec.ts', 'touch.spec.ts', 'workout-gestures.spec.ts', 'page-scroll-and-preview.spec.ts'], dependencies: ['setup'], use: { ...devices['Pixel 7'], storageState: join(authDirectory, 'lifter.json') } }
  ],
  webServer: process.env.WORKOUT_BASE_URL ? undefined : testServers,
  reporter: 'list'
});
