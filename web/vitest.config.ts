import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig } from 'vitest/config';

// Starting a fresh module registry for every file costs far more than the tests themselves. Files that
// replace modules, globals or timers still get one; the rest are plain functions and share theirs.
const REPLACES_SHARED_STATE = /\bvi\.(mock|doMock|hoisted|stubGlobal|stubEnv|resetModules|useFakeTimers|setSystemTime)\b|\bglobalThis\b/;
const testFiles = readdirSync('src', { recursive: true, encoding: 'utf8' })
  .filter(name => name.endsWith('.test.ts')).map(name => join('src', name).replaceAll('\\', '/'));
const isolated = testFiles.filter(path => REPLACES_SHARED_STATE.test(readFileSync(path, 'utf8')));

export default defineConfig({
  test: {
    projects: [
      { test: { name: 'shared', pool: 'threads', isolate: false, include: ['src/**/*.test.ts'], exclude: isolated } },
      { test: { name: 'isolated', pool: 'threads', include: isolated } }
    ]
  }
});
