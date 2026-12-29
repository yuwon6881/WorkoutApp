import { useEffect, useState } from 'react';

/// False for a moment after `key` changes, so a tap meant for what was on screen before never answers a question that
/// took its place, or one whose facts have just changed. Buttons that cannot be undone wait for it.
export function useSettled(key: string, ms: number): boolean {
  const [settled, setSettled] = useState<string | null>(null);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(key), ms);
    return () => clearTimeout(timer);
  }, [key, ms]);
  return settled === key;
}
