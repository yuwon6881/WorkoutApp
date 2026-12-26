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

/// Distinct workout count and compact names for the finish choice, e.g. "Push in weeks 3 and 5".
/// More than 4 workout names show the first 3 and "and N more".
export function targetWorkoutsSummary(targets: FinishPlanTarget[]): { count: number; summary: string | null } {
  if (targets.some(target => target.week == null || !target.workout?.trim())) {
    return { count: new Set(targets.map(target => target.id)).size, summary: null };
  }
  const seenWorkouts = new Set<string>();
  const byName = new Map<string, number[]>();
  for (const target of targets) {
    const name = target.workout!.trim();
    const week = target.week!;
    const dayKey = `${week}\u001f${name}`;
    if (!seenWorkouts.has(dayKey)) seenWorkouts.add(dayKey);
    const weeks = byName.get(name) ?? [];
    if (!weeks.includes(week)) weeks.push(week);
    byName.set(name, weeks);
  }
  const formatted = [...byName.entries()].map(([name, weeks]) => {
    const sorted = [...weeks].sort((a, b) => a - b);
    if (sorted.length === 1) return `${name} in week ${sorted[0]}`;
    return `${name} in weeks ${sorted.slice(0, -1).join(', ')} and ${sorted.at(-1)}`;
  });
  const summary = formatted.length > 4
    ? `${formatted.slice(0, 3).join(', ')} and ${formatted.length - 3} more`
    : formatted.join(', ');
  return { count: seenWorkouts.size, summary };
}
