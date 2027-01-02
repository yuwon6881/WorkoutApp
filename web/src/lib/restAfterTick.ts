/// What a press on a set's tick does to the rest. Logging a set starts its own. One that starts none ends
/// what is still running, as an immediate superset handoff does, except a warm-up, which leaves it alone.
/// Taking a tick back ends the rest that tick started and no other: an earlier set can be unticked while a
/// later one's rest runs on.
export function restAfterTick({ logging, startsRest, warmup, itsOwnRest }: {
  logging: boolean; startsRest: boolean; warmup: boolean; itsOwnRest: boolean;
}): 'start' | 'end' | 'keep' {
  if (startsRest) return 'start';
  return (logging ? !warmup : itsOwnRest) ? 'end' : 'keep';
}
