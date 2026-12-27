import { useCallback } from 'react';
import type { ProgramDraft } from '../types';
import type { Week } from '../lib/programDraftWeeks';
import { hasFinePointer } from '../lib/inputModality';
import { scrollBehavior } from '../lib/motion';
import { revealInScroller } from '../lib/revealInList';

/// A control of the draft that something is asked of: a day's name, its first exercise or its links, or
/// an exercise's library link.
export type DraftFieldTarget = { workoutLineId: string; exerciseLineId?: string; field: 'name' | 'add' | 'repeats' | 'library' };

const RETRY_MS = 20;
const MAX_ATTEMPTS = 30;
/// The day dialog takes focus as it opens, so the field asks for it again until that has settled.
const MAX_FOCUS_ATTEMPTS = 15;
const HIGHLIGHT_MS = 1800;

const byData = (attribute: string, value: string) =>
  [...document.querySelectorAll<HTMLElement>(`[${attribute}]`)].find(node => node.getAttribute(attribute) === value);

/// Opens the week, day and exercise a field belongs to, then shows and focuses it.
export function useDraftFieldFocus({ draft, weeks, setSelectedWeek, setExpandedDay }: {
  draft: ProgramDraft;
  weeks: Week[];
  setSelectedWeek: (week: number) => void;
  setExpandedDay: (id: string | null) => void;
}) {
  return useCallback((target: DraftFieldTarget) => {
    const day = draft.workouts.find(candidate => candidate.lineId === target.workoutLineId);
    if (!day) return;
    setSelectedWeek(weeks.find(entry => entry.sourceWeek === day.week)?.week ?? day.week);
    // A rest day has no dialog of its own; its row is shown instead.
    setExpandedDay(day.isRestDay ? null : day.lineId);

    let attempts = 0;
    let scrolled = false;
    const retry = () => {
      if (++attempts >= MAX_ATTEMPTS) return false;
      window.setTimeout(reveal, RETRY_MS);
      return true;
    };
    const reveal = () => {
      const dialogBody = document.querySelector<HTMLElement>(`[data-import-day="${day.lineId}"].day-detail-modal-body`);
      const dayNode = dialogBody ?? byData('data-import-day', day.lineId);
      const exerciseNode = target.exerciseLineId ? byData('data-import-exercise', target.exerciseLineId) : undefined;
      if (!dayNode || (target.exerciseLineId && !exerciseNode)) { retry(); return; }
      // A folded exercise holds none of its fields, so it is opened first.
      const folded = exerciseNode?.querySelector<HTMLElement>('.exercise-fold[aria-expanded="false"]');
      if (folded && retry()) { folded.click(); return; }

      const scope = exerciseNode ?? dayNode;
      const field = [...scope.querySelectorAll<HTMLElement>(`[data-import-field="${target.field}"]`)]
        .find(node => node.getClientRects().length > 0);
      if (!field && retry()) return;
      const destination = field ?? scope;
      const control = !field || field.matches('input,button,textarea,[tabindex]')
        ? destination
        : field.querySelector<HTMLElement>('input,button,textarea,[tabindex]');

      if (!scrolled) {
        revealInScroller(exerciseNode ?? destination, exerciseNode ? 'start' : 'center', scrollBehavior());
        scrolled = true;
      }
      if (!destination.classList.contains('issue-focus')) {
        destination.classList.add('issue-focus');
        window.setTimeout(() => destination.classList.remove('issue-focus'), HIGHLIGHT_MS);
      }
      // On a phone a focused text field raises the keyboard over the field being shown; the
      // highlight already points at it, and a tap starts the edit.
      if (!control || (!hasFinePointer() && control.matches('input, textarea'))) return;
      if (!control.hasAttribute('tabindex') && !control.matches('input,button,textarea,select,a[href]')) {
        control.setAttribute('tabindex', '-1');
      }
      control.focus({ preventScroll: true });
      if (attempts < MAX_FOCUS_ATTEMPTS) retry();
    };
    window.setTimeout(reveal, RETRY_MS);
  }, [draft.workouts, setExpandedDay, setSelectedWeek, weeks]);
}
