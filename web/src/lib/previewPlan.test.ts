import { describe, expect, it } from 'vitest';
import { previewPlan } from './previewPlan';

const nothing = { failed: false, ready: false, saved: false, outdated: false, held: false, known: false, drawable: false, rest: false };
const copy = { ...nothing, saved: true, held: true };

describe('the workout a preview shows and starts', () => {
  it('starts the saved copy at once while the server is still waking up', () => {
    expect(previewPlan({ ...copy, connection: 'waking' })).toEqual({ shows: 'saved', starts: 'saved', notice: null, checking: true });
  });

  it('does the same when the app was connected and its server has gone back to sleep', () => {
    expect(previewPlan({ ...copy, connection: 'live', known: true, drawable: true })).toMatchObject({ shows: 'saved', starts: 'saved', checking: true });
  });

  it('says so when the copy is old, so waiting for new targets is a choice', () => {
    expect(previewPlan({ ...copy, outdated: true, connection: 'waking' })).toMatchObject({ starts: 'saved', notice: 'outdated' });
  });

  it('gives way to the server’s own plan once it is here', () => {
    const read = { ...copy, known: true, drawable: true, ready: true };
    expect(previewPlan({ ...read, connection: 'live' })).toEqual({ shows: 'plan', starts: 'server', notice: null, checking: false });
    expect(previewPlan({ ...read, rest: true, connection: 'live' }).starts).toBeNull();
  });

  it('keeps a copy the server has outdated on screen until the new plan is here, and starts the new one', () => {
    expect(previewPlan({ ...nothing, held: true, connection: 'live' })).toMatchObject({ shows: 'saved', starts: 'server', checking: true });
  });

  it('shows the plan as it was last read when there is no copy, and never without its weights', () => {
    expect(previewPlan({ ...nothing, known: true, drawable: true, connection: 'live' })).toMatchObject({ shows: 'plan', starts: 'server' });
    expect(previewPlan({ ...nothing, known: true, connection: 'live' })).toMatchObject({ shows: 'loading', starts: 'server' });
    expect(previewPlan({ ...nothing, connection: 'live' })).toMatchObject({ shows: 'loading', starts: null, checking: true });
  });

  it('without a server starts only what is saved here, and says which it is', () => {
    expect(previewPlan({ ...copy, connection: 'offline' })).toEqual({ shows: 'saved', starts: 'saved', notice: 'saved', checking: false });
    expect(previewPlan({ ...nothing, known: true, connection: 'offline' })).toMatchObject({ shows: 'plan', starts: null, notice: 'connect' });
    expect(previewPlan({ ...nothing, connection: 'offline' })).toMatchObject({ shows: 'nothing', starts: null });
  });

  it('falls back the same way when the plan cannot be read', () => {
    expect(previewPlan({ ...copy, failed: true, connection: 'live' })).toMatchObject({ shows: 'saved', starts: 'saved', notice: 'saved' });
    expect(previewPlan({ ...nothing, failed: true, connection: 'live' })).toMatchObject({ shows: 'error', starts: null, checking: false });
  });
});
