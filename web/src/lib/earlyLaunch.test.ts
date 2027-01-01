import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchWithAvailabilityRecovery } from './availabilityRecovery';
import { takeEarlyLaunch } from './earlyLaunch';

const LAUNCH = '/api/bootstrap/launch';
const sent = (answer: Promise<Response>, ago = 200) => ({ sentMs: Date.now() - ago, answer: answer.then(response => ({ response, receivedMs: Date.now() })) });

describe('the launch read sent before the app is here', () => {
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('answers the first launch read only, and nothing else', async () => {
    const fetch = vi.fn(() => Promise.resolve(new Response('"asked"')));
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('window', { earlyLaunch: sent(Promise.resolve(new Response('"early"'))) });
    expect(await (await fetchWithAvailabilityRecovery('/api/exercises', {}, true)).text()).toBe('"asked"');
    expect(await (await fetchWithAvailabilityRecovery(LAUNCH, { method: 'GET' }, true)).text()).toBe('"early"');
    expect(await (await fetchWithAvailabilityRecovery(LAUNCH, { method: 'GET' }, true)).text()).toBe('"asked"');
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('is asked again when the server was busy, and fails as any read does when it never answers', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(() => Promise.resolve(new Response('{}')));
    vi.stubGlobal('fetch', fetch);
    vi.stubGlobal('window', { earlyLaunch: sent(Promise.resolve(new Response('', { status: 429, headers: { 'Retry-After': '1' } }))) });
    const busy = fetchWithAvailabilityRecovery(LAUNCH, { method: 'GET' }, true, 20_000);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await busy).status).toBe(200);

    vi.stubGlobal('window', { earlyLaunch: sent(new Promise(() => undefined)) });
    const silent = expect(fetchWithAvailabilityRecovery(LAUNCH, { method: 'GET' }, true, 20_000)).rejects.toMatchObject({ name: 'TimeoutError' });
    await vi.advanceTimersByTimeAsync(20_000);
    await silent;
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('is dropped once it is old', () => {
    vi.stubGlobal('window', { earlyLaunch: sent(Promise.resolve(new Response('{}')), 60_000) });
    expect(takeEarlyLaunch(LAUNCH, 'GET')).toBeNull();
  });
});
