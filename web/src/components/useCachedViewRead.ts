import { useCallback, useEffect, useRef, useState } from 'react';
import { viewReadCache } from '../lib/viewReadCache';
import { useViewReadCanFetch, useViewReadScope } from '../lib/viewReadScope';
import { replacingShown } from '../lib/serverWait';

/** A changed account/generation cannot render or publish an older request, including one that
 * finishes after cancellation. The account's last saved copy shows at once, also when a newer
 * one is known to exist, and is read again behind it whenever it is not the current one. */
export function useCachedViewRead<T>(key: string, version: string | number,
  load: (signal: AbortSignal) => Promise<T>, enabled = true) {
  const scope = useViewReadScope();
  const canFetch = useViewReadCanFetch();
  const cacheKey = `${scope}:${key}`;
  const identity = JSON.stringify([cacheKey, version, enabled, canFetch]);
  const latest = useRef(identity);
  latest.current = identity;
  const loader = useRef(load);
  loader.current = load;
  const controller = useRef<AbortController | null>(null);
  const cached = scope && enabled
    ? (viewReadCache.get<T>(cacheKey, version) ?? viewReadCache.getStale<T>(cacheKey))
    : undefined;
  const [state, setState] = useState<{ identity: string; value?: T; error: string; loading: boolean }>(
    () => ({ identity, value: cached, error: '', loading: enabled && canFetch && cached === undefined }));
  const current = state.identity === identity && (state.value !== undefined || cached === undefined)
    ? state
    : { identity, value: cached, error: '', loading: enabled && canFetch && cached === undefined };

  const shown = useRef(false);
  shown.current = current.value !== undefined;

  const refresh = useCallback(async () => {
    if (!enabled || !canFetch || latest.current !== identity) return;
    controller.current?.abort();
    const active = new AbortController();
    controller.current = active;
    setState(previous => {
      const preserved = previous.identity === identity ? previous.value : cached;
      return { identity, value: preserved, error: '', loading: preserved === undefined };
    });
    try {
      const read = loader.current(active.signal);
      const value = await (shown.current ? replacingShown(read) : read);
      if (active.signal.aborted || latest.current !== identity) return;
      if (scope) viewReadCache.set(cacheKey, version, value);
      setState({ identity, value, error: '', loading: false });
    } catch (failure) {
      if (active.signal.aborted || latest.current !== identity) return;
      setState(previous => {
        const preserved = previous.identity === identity ? previous.value : cached;
        return {
          identity,
          value: preserved,
          loading: false,
          error: preserved !== undefined ? '' : (failure instanceof Error ? failure.message : 'Could not load this view.')
        };
      });
    }
  }, [identity, enabled, canFetch, scope, cacheKey, version, cached]);

  useEffect(() => {
    setState({ identity, value: cached, error: '', loading: enabled && canFetch && cached === undefined });
    if (enabled && canFetch && (!scope || !viewReadCache.fresh(cacheKey, version))) void refresh();
    return () => controller.current?.abort();
  }, [identity, refresh]);

  const update = (change: (value: T | undefined) => T | undefined) => {
    if (latest.current !== identity) return;
    setState(previous => previous.identity === identity ? { ...previous, value: change(previous.value) } : previous);
  };
  const setError = (error: string) => {
    if (latest.current === identity) setState(previous => ({ ...previous, error }));
  };
  const replace = (value: T) => {
    if (latest.current !== identity) return;
    if (scope) viewReadCache.set(cacheKey, version, value);
    setState({ identity, value, error: '', loading: false });
  };
  return { value: current.value, error: current.error, loading: current.loading, refresh, update, replace, setError };
}
