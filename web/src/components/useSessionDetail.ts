import { useEffect, useState } from 'react';
import type { Session } from '../types';
import { ApiError } from '../lib/api';
import { isSessionSummary, loadSessionDetail, usableCachedSessionDetail } from '../lib/sessionDetailLoad';

function hydrateInitial(initial: Session): Session {
  if (!isSessionSummary(initial)) return initial;
  return usableCachedSessionDetail(initial.id, { revision: initial.revision }) ?? initial;
}

/// The summary opens on the tap from whatever the list or cache already has, then fills in the
/// exercises and sets once the full session arrives.
export function useSessionDetail(initial: Session) {
  const [session, setSession] = useState(() => hydrateInitial(initial));
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const loading = isSessionSummary(session) && !error;

  useEffect(() => { setSession(hydrateInitial(initial)); setError(''); }, [initial]);

  useEffect(() => {
    if (!isSessionSummary(session)) return;
    let current = true;
    loadSessionDetail(session.id, { revision: session.revision })
      .then(full => { if (current) setSession(full); })
      .catch(failure => {
        if (current) setError(failure instanceof ApiError ? failure.message : 'Could not load this workout’s exercises.');
      });
    return () => { current = false; };
  }, [session.id, session.revision, attempt]);

  return { session, loading, error, retry: () => { setError(''); setAttempt(value => value + 1); } };
}
