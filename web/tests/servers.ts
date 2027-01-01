import type { PlaywrightTestConfig } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/// Every run gets a new database file here, and disposable-database.ts deletes it afterwards.
export const disposableDatabases = join(tmpdir(), 'workout-e2e');
if (!process.env.WORKOUT_TEST_DATABASE) {
  mkdirSync(disposableDatabases, { recursive: true });
  // The first process to load this names the file and hands it on in the environment, so the reporter
  // and every worker agree with the API that is already running.
  process.env.WORKOUT_DISPOSABLE_DATABASE ??= join(disposableDatabases, `${randomUUID()}.db`);
}
const database = resolve(process.env.WORKOUT_TEST_DATABASE || process.env.WORKOUT_DISPOSABLE_DATABASE!);
const webPort = process.env.WORKOUT_TEST_WEB_PORT || '5182';
const apiPort = process.env.WORKOUT_TEST_API_PORT || '5183';
const identityPort = process.env.WORKOUT_TEST_IDP_PORT || '5185';
const apiArtifacts = process.env.WORKOUT_TEST_API_ARTIFACTS || resolve('..', 'artifacts', 'workout-e2e-api');
const runApi = `dotnet run --project ../api/Workout.Api.csproj --artifacts-path "${apiArtifacts}" --no-launch-profile`;

/// The end-to-end suite runs the real API against a disposable database; the AI provider is never
/// called, because the specs that touch Ask AI intercept its requests in the browser.
export const testServers: PlaywrightTestConfig['webServer'] = [
  { command: `node tests/mock-idp.mjs ${identityPort}`, url: `http://127.0.0.1:${identityPort}/.well-known/openid-configuration`, reuseExistingServer: true, timeout: 30000 },
  {
    // The seed command exits when it finishes, so it runs first and the server follows. This
    // exercises the real seeding path rather than inserting catalog rows behind its back.
    command: `${runApi} -- --seed-exercises=${resolve(process.env.WORKOUT_TEST_CATALOG || 'tests/fixtures/exercises.json')}`
      + ` && ${runApi} -- --urls http://127.0.0.1:${apiPort}`,
    url: `http://127.0.0.1:${apiPort}/health`,
    reuseExistingServer: true,
    timeout: 180000,
    env: {
      WORKOUT_API: `http://127.0.0.1:${apiPort}`,
      ASPNETCORE_ENVIRONMENT: 'Development',
      Database__SqlitePath: database,
      Auth__MaxUsers: '2',
      Identity__Authority: `http://127.0.0.1:${identityPort}`,
      Identity__Issuer: `http://127.0.0.1:${identityPort}`,
      Identity__RequireHttpsMetadata: 'false',
      Identity__ClientId: 'workout-api',
      Identity__ClientSecret: 'workout-secret',
      Identity__RedirectUri: `http://localhost:${webPort}/api/auth/central/callback`,
      Identity__ReturnUrl: '/',
      OpenAi__ApiKey: 'e2e-test-key',
      OpenAi__Model: 'gpt-5.4',
    }
  },
  {
    command: `node node_modules/vite/bin/vite.js preview --host 0.0.0.0 --port ${webPort} --strictPort`,
    url: `http://localhost:${webPort}`,
    reuseExistingServer: true,
    timeout: 120000,
    env: { WORKOUT_API: `http://127.0.0.1:${apiPort}` }
  }
];
