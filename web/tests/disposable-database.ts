import type { Reporter } from '@playwright/test/reporter';
import { readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { disposableDatabases } from './servers';

const DAY = 24 * 60 * 60 * 1000;

function remove(path: string) {
  // Windows holds the file for a moment after its server stops, and another run may still be using it.
  try { rmSync(path, { force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* The next day's run tries again. */ }
}

/// A reporter because its exit hook is the one step that runs after the API has stopped and let go of the file.
export default class DisposableDatabase implements Reporter {
  onBegin() {
    // What an interrupted run left behind. A file named by WORKOUT_TEST_DATABASE is never touched.
    for (const name of readdirSync(disposableDatabases, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => entry.name)) {
      const path = join(disposableDatabases, name);
      if (Date.now() - statSync(path).mtimeMs > DAY) remove(path);
    }
  }

  async onExit() {
    const database = process.env.WORKOUT_DISPOSABLE_DATABASE;
    if (database) for (const suffix of ['', '-shm', '-wal']) remove(database + suffix);
  }

  printsToStdio() { return false; }
}
