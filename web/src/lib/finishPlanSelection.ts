import type { FinishPlanOption, FinishPlanPreview, FinishPlanTarget, FinishPlanUpdateInput } from './finishPlanContract';

/// The future workouts a change can cleanly apply to. Linked programs use confirmed repeats only;
/// unlinked programs use matching future workouts on non-conflicting days. Skipped rows never count.
export function applicableTargets(option: FinishPlanOption): FinishPlanTarget[] {
  const eligible = option.targets.filter(target => !target.skipped);
  const repeats = eligible.filter(target => target.repeat);
  if (repeats.length > 0) return repeats;
  if (option.targets.some(target => target.repeat)) return [];
  return eligible.filter(target => !target.label.includes('· different workout day'));
}

export function applicableOptions(options?: FinishPlanOption[]): Array<{ option: FinishPlanOption; targets: FinishPlanTarget[] }> {
  if (!options?.length) return [];
  return options
    .map(option => ({ option, targets: applicableTargets(option) }))
    .filter(item => item.targets.length > 0);
}

/// An option's key is `<source exercise row>/<change>`; superset pairings use `pairs/<n>` (or legacy `pairs`).
const isPairsKey = (key: string) => key === 'pairs' || key.startsWith('pairs/');
const sourceOf = (key: string) => isPairsKey(key) ? key : key.split('/')[0];

/// Targets that two changed exercises would both rewrite. The server refuses such a selection, so
/// the review names them first and the lifter picks which exercise wins for that day.
export function selectionConflicts(options: FinishPlanOption[], selected: Record<string, string[]>): string[] {
  const owners = new Map<string, Set<string>>();
  for (const [key, ids] of Object.entries(selected)) {
    if (isPairsKey(key)) continue;
    for (const id of ids) owners.set(id, (owners.get(id) ?? new Set()).add(sourceOf(key)));
  }
  const labels = new Map(options.flatMap(option => option.targets.map(target => [target.id, target.label] as const)));
  return [...owners].filter(([, sources]) => sources.size > 1).map(([id]) => labels.get(id) ?? 'A selected workout');
}

/// The update to send with the finish, or undefined when only this workout changes.
export function selectionInput(summary: FinishPlanPreview | null, selected: Record<string, string[]>): FinishPlanUpdateInput | undefined {
  if (!summary?.options || !Object.values(selected).some(ids => ids.length)) return undefined;
  return { scope: 'selected', selected, changesHash: summary.changesHash, programRevision: summary.programRevision, dayRevisions: summary.dayRevisions };
}

/// Every selected row, with the change it gets, grouped by workout, so one list shows what confirming does.
export function selectionPreview(options: FinishPlanOption[], selected: Record<string, string[]>): { label: string; changes: string[] }[] {
  const byTarget = new Map<string, { label: string; changes: string[] }>();
  for (const option of options) {
    for (const id of selected[option.key] ?? []) {
      const target = option.targets.find(item => item.id === id);
      if (!target) continue;
      const entry = byTarget.get(id) ?? { label: target.label, changes: [] };
      entry.changes.push(target.change ?? option.label);
      byTarget.set(id, entry);
    }
  }
  return [...byTarget.values()];
}
