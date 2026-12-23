import { useCallback, useState } from 'react';
import type { MergeCollision, MergeSide } from '../lib/importDraftMerge';
import type { AskConflict } from '../lib/importConflict';

type Question = { collisions: MergeCollision[]; answer: (side: MergeSide) => void; cancel: () => void };

/// Holds a save open while the lifter chooses between two devices' versions of the same thing.
export function useImportConflict() {
  const [question, setQuestion] = useState<Question | null>(null);
  const ask = useCallback<AskConflict>(collisions => new Promise((resolve, reject) => {
    setQuestion({
      collisions,
      answer: side => { setQuestion(null); resolve(side); },
      // Nothing is decided by closing the question: the edits stay here, unsaved, to be retried.
      cancel: () => { setQuestion(null); reject(new Error('Not saved yet. Another device changed the same thing, so choose which version to keep.')); }
    });
  }), []);
  return { question, ask };
}
