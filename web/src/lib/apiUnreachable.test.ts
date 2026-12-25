import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from './api';
import { onReach } from './serverReach';

const GOOGLE_404 = '<html><head><title>404 Page not found</title></head><body><h1>Error: Page not found</h1></body></html>';

function answer(status: number, body: string | null, contentType?: string) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, { status, headers: contentType ? { 'Content-Type': contentType } : {} })));
}

const failure = () => api.getWorkout('session-1').then(() => null, error => error as ApiError);

afterEach(() => vi.unstubAllGlobals());

describe('an answer the Workout API did not send', () => {
  it('reads a hosting 404 page as an unreachable server, never as a missing workout', async () => {
    answer(404, GOOGLE_404, 'text/html; charset=UTF-8');
    const error = await failure();
    expect(error).toBeInstanceOf(ApiError);
    expect(error!.offline).toBe(true);
    expect(error!.status).toBe(0);
    expect(error!.message).not.toMatch(/could not read/i);
  });

  it.each([500, 502, 503, 504])('reads a %i error page as an unreachable server', async status => {
    answer(status, '<html>Service Unavailable</html>', 'text/html');
    expect((await failure())!.offline).toBe(true);
  });

  it('reads a sign-in page that a public network puts in the way as an unreachable server', async () => {
    answer(200, '<html>Welcome to Airport WiFi</html>', 'text/html');
    expect((await failure())!.offline).toBe(true);
  });

  it('tells the app each time whether the server was there', async () => {
    const heard: boolean[] = [];
    const stop = onReach(reached => heard.push(reached));
    answer(404, GOOGLE_404, 'text/html');
    await failure();
    answer(404, JSON.stringify({ message: 'Workout not found.' }), 'application/json');
    await failure();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await failure();
    stop();
    expect(heard).toEqual([false, true, false]);
  });

  it('keeps what the API itself refuses, with or without a message', async () => {
    answer(404, JSON.stringify({ message: 'Workout not found.' }), 'application/json');
    expect(await failure()).toMatchObject({ status: 404, message: 'Workout not found.', offline: false });
    answer(404, null);
    expect(await failure()).toMatchObject({ status: 404, offline: false });
    answer(503, JSON.stringify({ message: 'Ask AI is not configured.' }), 'application/json');
    expect(await failure()).toMatchObject({ status: 503, message: 'Ask AI is not configured.', offline: false });
  });
});
