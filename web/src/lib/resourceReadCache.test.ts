import { afterEach, describe, expect, it } from 'vitest';
import type { Bootstrap, Exercise, ProgramSummary, Template } from '../types';
import { viewReadCache } from './viewReadCache';
import { applyCachedResources, saveCachedResource } from './resourceReadCache';

function bootstrap(overrides: Partial<Bootstrap> = {}): Bootstrap {
  return {
    account: { id: 'acc-1', displayName: 'Lifter' },
    preferences: { unit: 'kg', theme: 'dark', restAlerts: true },
    exercises: [],
    templates: [],
    programs: [],
    activeProgram: null,
    activeWorkout: null,
    imports: [],
    history: { total: 0, page: 0, size: 20, sessions: [] },
    resources: {},
    loadedResources: {},
    resourceVersions: { catalog: 'c1', programs: 'p1', templates: 't1', history: 'h1' },
    ...overrides
  };
}

afterEach(() => viewReadCache.reset());

describe('resourceReadCache', () => {
  it('hydrates cached resources for immediate offline/cold-start rendering and confirms matching versions', () => {
    const catalog = [{ id: 'ex-1', name: 'Bench Press' }] as Exercise[];
    const programs = [{ id: 'pr-1', name: 'PPL' }] as ProgramSummary[];
    const templates = [{ id: 'tp-1', name: 'Push' }] as Template[];

    saveCachedResource('acc-1', 'catalog', 'c1', catalog);
    saveCachedResource('acc-1', 'programs', 'p1', programs);
    saveCachedResource('acc-1', 'templates', 't1', templates);

    // Unconfirmed cold start: data is usable immediately (loadedResources) but awaits server confirmation (resources).
    const unconfirmed = applyCachedResources(bootstrap(), false);
    expect(unconfirmed.exercises).toEqual(catalog);
    expect(unconfirmed.programs).toEqual(programs);
    expect(unconfirmed.templates).toEqual(templates);
    expect(unconfirmed.loadedResources).toEqual({ catalog: true, programs: true, templates: true });
    expect(unconfirmed.resources).toEqual({});

    // Confirmed launch with matching versions skips redundant fetches for matching resources,
    // while stale versions keep cached data rendered and stay unconfirmed so they refresh silently.
    const confirmed = applyCachedResources(
      bootstrap({ resourceVersions: { catalog: 'c1', programs: 'p2', templates: 't1', history: 'h1' } }),
      true
    );
    expect(confirmed.resources).toEqual({ catalog: true, templates: true });
    expect(confirmed.loadedResources).toEqual({ catalog: true, programs: true, templates: true });
    expect(confirmed.programs).toEqual(programs);
  });
});
