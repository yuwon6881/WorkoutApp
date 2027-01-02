import { useEffect, useRef, useState } from 'react';
import type { Session } from '../types';
import { api } from '../lib/api';
import type { FinishPlanPreview, FinishPlanUpdateInput } from '../lib/finishPlanContract';
import { applicableOptions, selectionConflicts, selectionInput } from '../lib/finishPlanSelection';
import { planUntouched } from '../lib/workoutRecoveryComparison';

export type FinishPlanUpdate = {
  status: 'idle' | 'loading' | 'ready'; summary: FinishPlanPreview | null;
  selected: Record<string, string[]>; select: (key: string, ids: string[]) => void;
  /// Workouts two changed exercises would both rewrite; finishing waits until none remain.
  conflicts: string[];
  error: string; retry: () => void; input: FinishPlanUpdateInput | undefined;
  apply: () => Promise<boolean>;
};

/// Which changes go to which later workouts. Nothing is selected at first, so confirming without a choice
/// changes only the workout itself.
export function useFinishPlanSelection(summary: FinishPlanPreview | null) {
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  return {
    selected,
    select: (key: string, ids: string[]) => setSelected(old => ({ ...old, [key]: ids })),
    clear: () => setSelected({}),
    conflicts: summary?.options ? selectionConflicts(summary.options, selected) : [],
    input: selectionInput(summary, selected)
  };
}

// Flush the durable workout before previewing. The server owns the changed-field deltas,
// affected days and revisions, and applies them in the finish transaction. Offline there is no
// review, and an offline finish never changes the program. Most workouts change nothing in their plan, and
// those can be saved the moment the dialog opens: the last answer said so, and nothing here has changed since.
export function useFinishPlanUpdate(draft: Session, open: boolean, online: boolean, ensureSaved: () => Promise<void>,
  lastAnswer?: Session): FinishPlanUpdate {
  const [summary, setSummary] = useState<FinishPlanPreview | null>(null);
  const [status, setStatus] = useState<FinishPlanUpdate['status']>('idle');
  const { selected, select, clear, conflicts, input } = useFinishPlanSelection(summary);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const save = useRef(ensureSaved);
  save.current = ensureSaved;
  // The restore flag belongs to the last server response and can still be false while a
  // changed plan is saving. Always settle those saves before deciding whether to offer review.
  const worthChecking = open && online && Boolean(draft.programId) && !planUntouched(draft, lastAnswer);
  useEffect(() => {
    clear(); setError(''); setSummary(null);
    if (!worthChecking) { setStatus('idle'); return; }
    let current = true;
    setStatus('loading');
    save.current().then(() => api.previewFinishPlan(draft.id)).then(preview => {
      if (!current) return;
      setSummary(applicableOptions(preview.options).length > 0 ? preview : null);
      setStatus('ready');
    }).catch(failure => {
      if (!current) return;
      setError(failure instanceof Error ? failure.message : 'Could not review program changes.');
      setStatus('ready');
    });
    return () => { current = false; };
  }, [worthChecking, draft.id, attempt]);
  return {
    status, summary, selected, conflicts, error, input, select,
    retry: () => setAttempt(value => value + 1),
    apply: async () => status !== 'loading' && conflicts.length === 0
  };
}
