import { defineConfig, devices } from '@playwright/test';
import { join } from 'node:path';
import { shared } from './tests/shared-config';

const authDirectory = process.env.WORKOUT_TEST_AUTH_DIRECTORY || 'tests/.auth';
const storageState = join(authDirectory, 'lifter.json');

// Everything not listed here runs on desktop, so a new spec is never silently left out.
const TOUCH_ONLY = ['touch.spec.ts', 'workout-gestures.spec.ts', 'page-scroll-and-preview.spec.ts', 'one-handed.spec.ts', 'motion.spec.ts'];
const OTHER_SUITES = ['opening-times.spec.ts', 'auth.spec.ts', 'baseline.spec.ts', 'performance.spec.ts', 'responsive.spec.ts', 'program-editor-layout.spec.ts'];

export default defineConfig({
  ...shared,
  fullyParallel: false, timeout: 120000,
  use: { ...shared.use, reducedMotion: 'reduce' },
  projects: [
    { name: 'setup', testMatch: 'auth.setup.ts' },
    { name: 'auth-view', testMatch: 'auth.spec.ts', use: { ...devices['Desktop Chrome'] } },
    { name: 'desktop', testMatch: '*.spec.ts', testIgnore: [...TOUCH_ONLY, ...OTHER_SUITES], dependencies: ['setup'], use: { ...devices['Desktop Chrome'], storageState, viewport: { width: 1440, height: 1000 } } },
    // Only what a phone does differently (its own layout, sheets, keypad or touch) is tagged to run here too.
    { name: 'mobile', testMatch: '*.spec.ts', testIgnore: [...TOUCH_ONLY, ...OTHER_SUITES], grep: /@phone/, dependencies: ['setup'], use: { ...devices['iPhone 13'], storageState, defaultBrowserType: 'chromium' } },
    // Pixel baselines at a phone and a desktop size.
    { name: 'baseline-phone', testMatch: 'baseline.spec.ts', use: { ...devices['Pixel 7'] } },
    { name: 'baseline-desktop', testMatch: 'baseline.spec.ts', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 1000 } } },
    // Real touch input on an Android phone profile: gestures, sheets, and keyboard behaviour.
    { name: 'touch', testMatch: [...TOUCH_ONLY, 'offline-start.spec.ts', 'load-step.spec.ts'], dependencies: ['setup'], use: { ...devices['Pixel 7'], storageState } }
  ]
});
