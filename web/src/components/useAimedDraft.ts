import { useMemo, useRef } from 'react';
import type { Exercise, Session, Unit } from '../types';
import type { FillProvenance } from '../lib/fillProvenance';
import { noteAimedResults, withOtherResultsAimed } from '../lib/otherDeviceResults';
import { withSessionSystemLoads } from '../lib/workoutSystemLoads';

/// The stored draft as the logger shows and edits it: later sets follow what another device logged. The
/// stored copy keeps the server's values, so a value typed on the other device is still seen as newer.
/// `written` says who wrote the inputs shown; it becomes the saved log once this page writes a draft from
/// them (`keep`), because until then the stored sets still hold what the saved log describes.
export function useAimedDraft(stored: Session, saved: { current: FillProvenance }, catalog: Exercise[], unit: Unit, trackRir: boolean) {
  const aimed = useMemo(() => {
    const log = { ...saved.current, filled: new Map(saved.current.filled), copied: new Map(saved.current.copied) };
    const draft = withOtherResultsAimed(stored, log, catalog, unit, trackRir);
    return { draft: draft === stored ? stored : withSessionSystemLoads(draft), log };
  }, [stored, catalog, unit, trackRir]);
  const written = useRef(aimed.log);
  written.current = aimed.log;

  const keep = (next: Session) => {
    noteAimedResults(written.current, next);
    saved.current = written.current;
  };
  return { draft: aimed.draft, written, keep };
}
