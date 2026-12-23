import { defineConfig } from '@playwright/test';
import { join } from 'node:path';
import { shared } from './tests/shared-config';

const authDirectory = process.env.WORKOUT_TEST_AUTH_DIRECTORY || 'tests/.auth';
// A theme changes colours, not geometry, so light runs once in a phone layout and once in a wide one.
const LIGHT_WIDTHS = [320, 1024];

export default defineConfig({
  ...shared,
  timeout: 180000,
  // The app registers its PWA worker after load and claims the page, and page.route() cannot
  // intercept requests a service worker sees, so a fixture route could lose the race mid-test.
  // Nothing in this suite exercises the worker; app-update.spec.ts covers it in the main config.
  use: { ...shared.use, serviceWorkers: 'block' },
  projects: [
    { name: 'setup', testMatch: 'auth.setup.ts' },
    // One width for each layout tier and each edge between them; the main suite runs at 390 and 1440.
    ...[320, 640, 768, 1024, 1440].map(width => ({
      name: `${width}px`, testMatch: ['responsive.spec.ts', 'program-editor-layout.spec.ts'], dependencies: ['setup'],
      grepInvert: LIGHT_WIDTHS.includes(width) ? undefined : /@light/,
      use: { storageState: join(authDirectory, 'responsive.json'), viewport: { width, height: width < 640 ? 844 : 1000 }, isMobile: width < 640, hasTouch: width < 1024 }
    }))
  ]
});
