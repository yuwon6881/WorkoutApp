import {afterEach, expect, it, vi} from 'vitest';
import {coordinateLaunchRequest} from './launchRequests';

afterEach(() => vi.useRealTimers());

it('lets a Google Health follow-up read run before lower priority integrations', async () => {
  vi.useFakeTimers();
  const calls: string[] = [];
  const cached = coordinateLaunchRequest('/api/integrations/google-health', 'GET', undefined, async () => {calls.push('cache');});
  const connected = coordinateLaunchRequest('/api/integrations/connected', 'GET', undefined, async () => {calls.push('connected');});
  void cached.then(() => {setTimeout(() => {
    void coordinateLaunchRequest('/api/integrations/google-health', 'GET', undefined, async () => {calls.push('refresh');});
  }, 0);});
  await vi.runAllTimersAsync();
  await connected;
  expect(calls).toEqual(['cache', 'refresh', 'connected']);
});

it('prioritizes launch and Google Health over optional reads without blocking writes', async () => {
  vi.useFakeTimers();
  const calls: string[] = [];
  let finish!: () => void;
  const launch = coordinateLaunchRequest('/api/bootstrap/launch', 'GET', undefined, () => {
    calls.push('launch');
    return new Promise<void>(resolve => { finish = resolve; });
  });
  const connected = coordinateLaunchRequest('/api/integrations/connected', 'GET', undefined, async () => { calls.push('connected'); });
  const health = coordinateLaunchRequest('/api/integrations/google-health', 'GET', undefined, async () => { calls.push('health'); });
  await coordinateLaunchRequest('/api/sync', 'POST', undefined, async () => { calls.push('write'); });
  await vi.advanceTimersByTimeAsync(1);
  expect(calls).toEqual(['launch', 'write']);
  finish();
  await launch;
  await vi.runAllTimersAsync();
  await Promise.all([health, connected]);
  expect(calls).toEqual(['launch', 'write', 'health', 'connected']);
});

it('removes canceled queued reads before they contact the server', async () => {
  vi.useFakeTimers();
  const controller = new AbortController();
  const run = vi.fn();
  const pending = coordinateLaunchRequest('/api/integrations/connected', 'GET', controller.signal, run);
  const rejected = expect(pending).rejects.toMatchObject({name: 'AbortError'});
  controller.abort();
  await rejected;
  await vi.runAllTimersAsync();
  expect(run).not.toHaveBeenCalled();
});
