import { useCallback, useRef } from 'react';

/// Each exercise's rep spans by set, kept while its editor is open, so switching Range off and on
/// again brings back what was there.
export function useRepRangeMemory() {
  const memories = useRef(new Map<string, Map<number, number>>());
  return useCallback((exerciseLineId: string) => {
    let memory = memories.current.get(exerciseLineId);
    if (!memory) {
      memory = new Map<number, number>();
      memories.current.set(exerciseLineId, memory);
    }
    return memory;
  }, []);
}
