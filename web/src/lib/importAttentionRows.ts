import type { DraftExercise, DraftWorkout, ImportDraft, ImportView } from '../types';
import { longestWeek, type AttentionFix } from './importAttentionFixes';
import { importIssueTitle } from './importIssueCopy';
import { groupWeeks } from './importDraftWeeks';
import { recurrenceProblems } from './recurrenceIssues';
import { formatWeeks } from './weekRanges';

/// Where in the draft an issue points, so the outline can scroll to and open it.
export type ImportIssueTarget = {
  sourcePage?: number | null;
  workoutLineId?: string | null;
  exerciseLineId?: string | null;
  setIndex?: number | null;
  targetField?: string | null;
};

/// One thing the lifter must settle before the program can be created.
export type AttentionRow = {
  key: string;
  title: string;
  /// Where it is: the exercise, and every week it comes up in.
  place: string | null;
  message: string | null;
  action: string;
  ariaLabel: string;
  target: ImportIssueTarget;
  /// How to settle it without opening anything, where that is possible.
  fix?: AttentionFix;
};

type Issue = NonNullable<ImportView['reviewIssues']>[number];
/// `week` is the number on the week strip; the file's own numbers can skip.
type Located = { day: DraftWorkout; week: number; exercise?: DraftExercise };

const GAPS = new Set(['program_week_gap', 'phase_week_gap']);

function locator(draft: ImportDraft | null) {
  const days = new Map<string, Located>();
  const exercises = new Map<string, Located>();
  for (const { week, days: own } of draft ? groupWeeks(draft) : []) for (const day of own) {
    days.set(day.lineId, { day, week });
    for (const exercise of day.exercises) exercises.set(exercise.lineId, { day, week, exercise });
  }
  return (issue: { workoutLineId?: string | null; exerciseLineId?: string | null }): Located | undefined => {
    const found = issue.exerciseLineId ? exercises.get(issue.exerciseLineId) : undefined;
    return found ?? (issue.workoutLineId ? days.get(issue.workoutLineId) : undefined);
  };
}

/// "Barbell bench press · Weeks 1, 2 and 5", or the day itself when it comes up once.
function describePlace(places: readonly Located[], pages: readonly (number | null | undefined)[]): string | null {
  const first = places[0];
  const parts: string[] = [];
  if (first) {
    if (first.exercise) parts.push(first.exercise.sourceName);
    parts.push(formatWeeks(places.map(place => place.week)));
    if (places.length === 1 && first.day.name) parts.push(first.day.name);
  }
  const page = pages.find(value => value != null);
  if (page != null) parts.push(`p.${page}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}

/// Where an exercise without a library match is, and how many workouts one choice settles.
function unresolvedPlace(place: Located | undefined, block: string | null | undefined, occurrences: number): string | null {
  const day = place ? [`Week ${place.week}`, place.day.name].filter(Boolean).join(' · ') : block || null;
  if (occurrences < 2) return day;
  return day ? `${occurrences} workouts, first in ${day}` : `${occurrences} workouts`;
}

/// The strip numbers weeks in a row, so a gap is told in the file's own numbers.
function gapMessage(place: Located | undefined, draft: ImportDraft | null): string | null {
  if (!place || !draft) return null;
  const before = Math.max(0, ...draft.workouts.map(day => day.week).filter(week => week < place.day.week));
  return before > 0 && place.day.week > before + 1
    ? `The file calls this week ${place.day.week}, right after week ${before}. Close the gap if nothing is missing, or add the missing ${place.day.week - before > 2 ? 'weeks' : 'week'}.`
    : null;
}

function issueFix(issues: readonly Issue[], draft: ImportDraft | null): AttentionFix | undefined {
  const { code } = issues[0];
  if (GAPS.has(code)) return { kind: 'close-gap' };
  if (code === 'week_day_overflow') {
    const days = longestWeek(draft?.workouts ?? []);
    return days ? { kind: 'keep-days', days } : undefined;
  }
  const keys = issues.flatMap(issue => issue.keepKey ? [issue.keepKey] : []);
  return keys.length === issues.length ? { kind: 'keep-written', keys } : undefined;
}

/// Exercises to link first, then every review item that is more than a note, then ambiguous repeat
/// links. The same contradiction printed week after week is one item, not one for every week.
export function buildAttentionRows(view: ImportView, draft: ImportDraft | null): AttentionRow[] {
  const locate = locator(draft);
  const groups = new Map<string, { issues: Issue[]; places: Located[] }>();
  for (const issue of view.reviewIssues ?? []) {
    if (issue.severity === 'info') continue;
    const place = locate(issue);
    const key = [issue.code, issue.message, issue.setIndex ?? '', place?.exercise?.sourceName.trim().toLocaleLowerCase()
      ?? issue.exerciseLineId ?? issue.workoutLineId ?? issue.sourcePage ?? ''].join('\u001f');
    const group = groups.get(key) ?? { issues: [], places: [] };
    group.issues.push(issue);
    if (place) group.places.push(place);
    groups.set(key, group);
  }
  return [
    ...view.unresolved.map((item): AttentionRow => {
      const place = locate({ exerciseLineId: item.lineId });
      return {
        key: `unresolved-${item.lineId}`,
        title: `Map ${item.sourceName}`,
        place: unresolvedPlace(place, item.block, item.occurrences ?? 1),
        message: 'Choose the library exercise this is, or create a custom one.',
        action: 'Map',
        ariaLabel: `Fix unmapped exercise ${item.sourceName}`,
        target: { workoutLineId: place?.day.lineId, exerciseLineId: item.lineId, targetField: 'library' }
      };
    }),
    ...[...groups.entries()].map(([key, { issues, places }]): AttentionRow => {
      const [issue] = issues;
      const title = importIssueTitle(issue.code, issue.message);
      return {
        key,
        title,
        place: describePlace(places, issues.map(item => item.sourcePage)),
        message: (GAPS.has(issue.code) ? gapMessage(places[0], draft) : null)
          ?? (issue.message.replace(/\.$/, '') === title ? null : issue.message),
        action: GAPS.has(issue.code) || issue.code === 'week_day_overflow' ? 'Show' : 'Fix',
        ariaLabel: `Fix issue: ${issue.message}`,
        fix: issueFix(issues, draft),
        target: {
          sourcePage: issue.sourcePage, workoutLineId: issue.workoutLineId, exerciseLineId: issue.exerciseLineId, setIndex: issue.setIndex,
          targetField: issue.code === 'week_day_overflow' ? 'day' : issue.targetField
        }
      };
    }),
    ...(draft ? recurrenceProblems(draft) : []).map((problem): AttentionRow => ({
      key: `repeat-${problem.message}`,
      title: 'Repeating exercises are linked wrongly',
      place: null,
      message: problem.message,
      action: 'Fix',
      ariaLabel: `Fix issue: ${problem.message}`,
      fix: { kind: 'unlink', role: problem.role, dayIds: problem.dayIds },
      target: { workoutLineId: problem.dayIds[0], targetField: 'repeats' }
    }))
  ];
}
