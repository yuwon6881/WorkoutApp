import type { AppResource, Bootstrap, Exercise, ProgramSummary, Template } from '../types';
import { viewReadCache } from './viewReadCache';

type ResourcePayload = {
  catalog: Exercise[];
  programs: ProgramSummary[];
  templates: Template[];
};

const ALL_RESOURCES: readonly AppResource[] = ['catalog', 'programs', 'templates'];

function resourceKey(accountId: string, resource: AppResource): string {
  return `${accountId}:resource:${resource}`;
}

export function saveCachedResource<K extends AppResource>(
  accountId: string,
  resource: K,
  version: string | undefined,
  value: ResourcePayload[K]
): void {
  viewReadCache.set(resourceKey(accountId, resource), version ?? '', value);
}

/**
 * Hydrates account-scoped resources from the read cache into bootstrap state.
 * Cached items mark `loadedResources` so tabs open immediately without skeletons;
 * `resources` is marked confirmed only when confirmed launch versions match.
 */
export function applyCachedResources(current: Bootstrap, confirmed: boolean): Bootstrap {
  const accountId = current.account.id;
  let changed = false;
  let exercises = current.exercises;
  let programs = current.programs;
  let templates = current.templates;
  const resources = { ...current.resources };
  const loadedResources = { ...current.loadedResources };

  for (const resource of ALL_RESOURCES) {
    if (resources[resource]) continue;
    const entry = viewReadCache.getEntry<Exercise[] | ProgramSummary[] | Template[]>(resourceKey(accountId, resource));
    if (!entry || !Array.isArray(entry.value)) continue;

    const serverVersion = current.resourceVersions?.[resource];
    const versionMatches = confirmed && Boolean(serverVersion) && entry.version === serverVersion;

    if (!loadedResources[resource] || versionMatches) {
      if (resource === 'catalog') exercises = entry.value as Exercise[];
      else if (resource === 'programs') programs = entry.value as ProgramSummary[];
      else templates = entry.value as Template[];
      loadedResources[resource] = true;
      if (versionMatches) resources[resource] = true;
      changed = true;
    }
  }

  return changed ? { ...current, exercises, programs, templates, resources, loadedResources } : current;
}
