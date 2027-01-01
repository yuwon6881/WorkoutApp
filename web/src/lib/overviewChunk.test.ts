import { describe, expect, it } from 'vitest';
import { overviewModules } from '../../scripts/overview-chunk';

const app = '/app/web/src';
const graph: Record<string, { isEntry?: boolean; importedIds: string[] }> = {
  '/app/web/index.html': { isEntry: true, importedIds: [`${app}/App.tsx`] },
  [`${app}/App.tsx`]: { importedIds: [`${app}/lib/api.ts`] },
  [`${app}/lib/api.ts`]: { importedIds: [] },
  [`${app}/components/Dashboard.tsx`]: { importedIds: [`${app}/lib/api.ts`, `${app}/components/MuscleThumb.tsx`] },
  [`${app}/components/TrainingCalendar.tsx`]: { importedIds: [] },
  [`${app}/components/WorkoutHistory.tsx`]: { importedIds: [`${app}/components/MuscleThumb.tsx`] },
  [`${app}/components/MuscleThumb.tsx`]: { importedIds: [`${app}/components/Dashboard.tsx`] },
  [`${app}/components/Programs.tsx`]: { importedIds: [`${app}/components/MuscleThumb.tsx`] }
};

describe('the one file Overview comes in', () => {
  it('holds all it needs and nothing the app or another page brings', () => {
    const modules = overviewModules({ getModuleIds: () => Object.keys(graph)[Symbol.iterator](),
      getModuleInfo: id => graph[id] ? { isEntry: false, ...graph[id] } : null });
    expect([...modules].map(id => id.split('/').pop()).sort()).toEqual(['Dashboard.tsx', 'MuscleThumb.tsx', 'TrainingCalendar.tsx', 'WorkoutHistory.tsx']);
  });
});
