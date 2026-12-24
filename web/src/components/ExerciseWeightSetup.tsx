import { useEffect, useRef, useState } from 'react';
import type { Unit } from '../types';
import { api, ApiError } from '../lib/api';
import { createAutosave, type AutosaveState } from '../lib/autosave';
import { describeSource, type ExerciseLoadSettings, type LoadRule } from '../lib/exerciseLoads';
import { draftOf, INHERIT, isOwnRule, readDraft, ruleToKeep, sameRule, type InheritedRule, type LoadRuleDraft } from '../lib/loadRuleDraft';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { Skeleton } from './ui/Skeleton';
import { LoadRuleFields } from './LoadRuleFields';
import { LoadRuleFieldsSkeleton } from './LoadRuleEditorSkeleton';
import { useExerciseLoadSettings } from './useExerciseLoadSettings';

const ownRule = (settings: ExerciseLoadSettings): LoadRule =>
  ({ loadStepKg: settings.ownStepKg ?? null, availableLoadsKg: settings.ownAvailableLoadsKg ?? null });
const inheritedRule = (settings: ExerciseLoadSettings): InheritedRule =>
  ({ stepKg: settings.inherited?.stepKg, loadsKg: settings.inherited?.availableLoadsKg });

type Saved = (settings: ExerciseLoadSettings) => void | Promise<void>;

/// How this exercise's weight goes up at the gym in use, edited where it is read. Each change saves
/// itself a moment later and can be undone, so there is nothing to open and nothing to remember to save.
export function ExerciseWeightSetup({ exerciseId, unit, perSide, onChanged, onUnsaved }: {
  exerciseId: string;
  unit: Unit;
  perSide: boolean;
  onChanged?: Saved;
  /** The page closed before its last change could be saved, so this is the only place left to say so. */
  onUnsaved?: () => void;
}) {
  const { settings, error, reload, readKey } = useExerciseLoadSettings(exerciseId, unit);
  if (settings) return <WeightSteps key={readKey} exerciseId={exerciseId} unit={unit} perSide={perSide}
    initial={settings} onChanged={onChanged} onUnsaved={onUnsaved} onReload={reload} />;
  return <section className="weight-setup" aria-label="Weight steps">
    <div className="weight-setup-head">
      <h4>Weight steps</h4>
      {!error && <div className="weight-setup-source"><Skeleton className="weight-setup-source-skeleton" /></div>}
    </div>
    {error ? <CardFeedback message={error} action={{ label: 'Retry', onClick: reload }} /> : <LoadRuleFieldsSkeleton />}
  </section>;
}

function WeightSteps({ exerciseId, unit, perSide, initial, onChanged, onUnsaved, onReload }: {
  exerciseId: string;
  unit: Unit;
  perSide: boolean;
  initial: ExerciseLoadSettings;
  onChanged?: Saved;
  onUnsaved?: () => void;
  onReload: () => void;
}) {
  const [settings, setSettings] = useState(initial);
  const [draft, setDraft] = useState(() => draftOf(ownRule(initial), inheritedRule(initial), unit));
  const [problem, setProblem] = useState('');
  const [state, setState] = useState<AutosaveState>('idle');
  const [failure, setFailure] = useState<unknown>(null);
  /** The rule the last save replaced. */
  const [undo, setUndo] = useState<LoadRule | null>(null);
  const latest = useRef(initial);
  const closed = useRef(false);
  const report = useRef({ onChanged, onUnsaved });
  report.current = { onChanged, onUnsaved };

  const [autosave] = useState(() => createAutosave<LoadRule>({
    onState: (next, reason) => {
      setState(next);
      setFailure(reason ?? null);
      if (next === 'failed' && closed.current) report.current.onUnsaved?.();
    },
    save: async rule => {
      const before = ownRule(latest.current);
      if (sameRule(rule, before)) return;
      const saved = await api.saveExerciseLoadSettings(exerciseId, {
        ...rule, revision: latest.current.revision, unit, gymProfileId: latest.current.gymProfileId
      });
      latest.current = saved;
      setSettings(saved);
      setUndo(before);
      // Refreshing the lists behind this page is not part of saving, so it cannot fail the save.
      void Promise.resolve(report.current.onChanged?.(saved)).catch(() => {});
    }
  }));
  // Closing the page or leaving it sends what was still waiting.
  useEffect(() => {
    closed.current = false;
    return () => { closed.current = true; void autosave.flush(); };
  }, [autosave]);

  function edit(next: LoadRuleDraft) {
    setDraft(next);
    setProblem('');
    const read = readDraft(next, unit);
    if ('problem' in read) autosave.discard();
    else autosave.push(ruleToKeep(read.rule, inheritedRule(latest.current)));
  }

  /// A typed step is judged once it is finished, not while it is being typed.
  function settle() {
    const read = readDraft(draft, unit);
    if ('problem' in read) setProblem(read.problem);
    void autosave.flush();
  }

  function replace(rule: LoadRule) {
    setDraft(draftOf(rule, inheritedRule(latest.current), unit));
    setProblem('');
    autosave.push(rule);
    void autosave.flush();
  }

  const own = isOwnRule(ownRule(settings));
  const conflict = failure instanceof ApiError && failure.conflict;
  return <section className="weight-setup" aria-label="Weight steps">
    <div className="weight-setup-head">
      <h4>Weight steps</h4>
      <div className="weight-setup-source">
        <span>{describeSource(settings.source, settings.inherited?.equipmentGroup)}</span>
        {own && <Button variant="tertiary" onClick={() => replace(INHERIT)}>Use default</Button>}
      </div>
      <div className="weight-setup-status">
        <span role="status">{state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved' : ''}</span>
        {state === 'saved' && undo && <Button variant="tertiary" onClick={() => replace(undo)}>Undo</Button>}
      </div>
    </div>
    <LoadRuleFields unit={unit} name="exercise-load" draft={draft} problem={problem} perSide={perSide} onChange={edit} onSettled={settle} />
    {state === 'failed' && <CardFeedback
      message={failure instanceof ApiError ? failure.message : 'This change was not saved. Please try again.'}
      action={conflict ? { label: 'Reload settings', onClick: onReload } : { label: 'Try again', onClick: () => void autosave.retry() }} />}
  </section>;
}
