import { useEffect, useRef, useState } from 'react';
import type { FinishPlanUpdateInput } from '../lib/finishPlanContract';
import type { PlanReview } from '../lib/planReview';
import { FinishPlanChoice } from './FinishPlanChoice';
import { useFinishPlanSelection } from './useFinishPlanUpdate';
import { Button } from './ui/Button';
import { InlineError } from './ui/InlineError';
import { Modal } from './ui/Modal';

const dayOf = (startedAt: string) => new Date(startedAt).toLocaleDateString('en', { weekday: 'short', month: 'short', day: 'numeric' });

/// The finish screen's question for a workout that was finished on the watch, which cannot ask it. Closing the
/// dialog answers it like leaving every change on this workout only.
export function PlanReviewDialog({ review, onClose, onUpdate }: {
  review: PlanReview;
  onClose: () => void;
  onUpdate: (input: FinishPlanUpdateInput, mutationId: string) => Promise<string | null>;
}) {
  const { selected, select, clear, conflicts, input } = useFinishPlanSelection(review.preview);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // A program changed meanwhile brings a new offer, whose rows the old choice may not name.
  useEffect(() => { clear(); }, [review.preview.changesHash, review.preview.programRevision]);
  // One identity per choice, so sending it again after a lost answer cannot apply it twice.
  const sent = useRef({ choice: '', mutationId: '' });

  async function save() {
    if (!input) { onClose(); return; }
    const choice = JSON.stringify(input);
    if (sent.current.choice !== choice) sent.current = { choice, mutationId: crypto.randomUUID() };
    setBusy(true); setError('');
    const problem = await onUpdate(input, sent.current.mutationId);
    if (problem === null) return;
    setBusy(false); setError(problem);
  }

  return <Modal title="Update future workouts?" onClose={busy ? () => undefined : onClose}>
    <div className="modal-body workout-confirm-body">
      <p>You finished {review.workout.name} on your watch on {dayOf(review.workout.startedAt)}. Choose what later workouts should take over from it.</p>
      <FinishPlanChoice disabled={busy} titled={false} update={{
        status: 'ready', summary: review.preview, selected, select, conflicts, error: '', retry: () => undefined
      }} />
      {error && <InlineError>{error}</InlineError>}
    </div>
    <div className="modal-actions">
      <Button variant="primary" disabled={busy || conflicts.length > 0} onClick={() => void save()}>
        {busy ? 'Updating…' : input ? 'Update future workouts' : 'Keep this workout only'}
      </Button>
    </div>
  </Modal>;
}
