import { startTransition, useEffect, useRef, useState } from 'react';

/// How long nothing must have changed before what is covered catches up.
const SETTLED_MS = 1500;

/// A value for something the workout sheet is covering. Each save changes the workout behind the sheet too,
/// and redrawing that page in the same moment competes with the tick the lifter is looking at. So while
/// covered it holds still, and follows once things have been quiet for a moment; uncovered, it is never late.
export function useSettledWhile<T extends object>(covered: boolean, value: T): T {
  const [caughtUp, setCaughtUp] = useState(value);
  const shown = useRef(value);
  const seen = useRef(caughtUp);
  if (!covered) shown.current = value;
  else if (seen.current !== caughtUp) shown.current = caughtUp;
  seen.current = caughtUp;
  useEffect(() => {
    // What is handed in is a new object each time; without a change in it there is nothing to catch up with.
    if (!covered || alike(value, caughtUp)) return;
    const timer = window.setTimeout(() => startTransition(() => setCaughtUp(value)), SETTLED_MS);
    return () => window.clearTimeout(timer);
  }, [covered, value, caughtUp]);
  return shown.current;
}

export function alike<T extends object>(one: T, other: T): boolean {
  const keys = Object.keys(one) as (keyof T)[];
  return keys.length === Object.keys(other).length && keys.every(key => Object.is(one[key], other[key]));
}
