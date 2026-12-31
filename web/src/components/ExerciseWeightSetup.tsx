import { useEffect, useRef, useState } from 'react';
import type { Unit } from '../types';
import { ApiError } from '../lib/api';
import { createAutosave, type AutosaveState } from '../lib/autosave';
import { describeSource, type ExerciseLoadSettings, type LoadRule } from '../lib/exerciseLoads';
import { saveLoads } from '../lib/exerciseLoadReads';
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

/// A rule on its way to the server: one put back by Undo keeps the unit its step was typed in.
type RuleToSave = LoadRule & { stepUnit?: Unit };
/// The rule a save replaced: as this page reads it, and as it was typed.
type Replaced = { shown: LoadRule; typed: RuleToSave };
const replacedRule = (settings: ExerciseLoadSettings, unit: Unit): Replaced => {
  const shown = ownRule(settings);
  const typed = settings.typedStep;
  return { shown, typed: typed && typed.unit !== unit ? { ...shown, loadStepKg: typed.stepKg, stepUnit: typed.unit } : shown };
};

type Saved = (settings: ExerciseLoadSettings) => void | Promise<void>;

/// How this exercise's weight goes up at the gym in use, edited where it is read. A weight saves itself
/// a moment after it is set and can be undone, so there is nothing to open and nothing to remember to
/// save. Trying the three ways costs nothing: the one left standing is saved when Setup is left.
export function ExerciseWeightSetup({ exerciseId, unit, perSide, active = true, onChanged, onUnsaved }: {
  exerciseId: string;
  unit: Unit;
  perSide: boolean;
  /** Setup is the tab on screen; leaving it saves what is still waiting. */
  active?: boolean;
  /** Runs once after Setup is left, however many weights were set in it. */
  onChanged?: Saved;
  /** The page closed before its last change could be saved, so this is the only place left to say so. */
  onUnsaved?: () => void;
}) {
  const { settings, error, reload, readKey } = useExerciseLoadSettings(exerciseId, unit);
  if (settings) return <WeightSteps key={readKey} exerciseId={exerciseId} unit={unit} perSide={perSide} active={active}
    initial={settings} onChanged={onChanged} onUnsaved={onUnsaved} onReload={reload} />;
  return <section className="weight-setup" aria-label="Weight steps">
    <div className="weight-setup-head">
      <h4>Weight steps</h4>
      {!error && <div className="weight-setup-state"><Skeleton className="weight-setup-source-skeleton" /></div>}
    </div>
    {error ? <CardFeedback message={error} action={{ label: 'Retry', onClick: reload }} /> : <LoadRuleFieldsSkeleton />}
  </section>;
}

const STATUS: Record<AutosaveState, string> = { idle: '', held: 'Saves when you leave', saving: 'Saving…', saved: 'Saved', failed: '' };

function WeightSteps({ exerciseId, unit, perSide, active, initial, onChanged, onUnsaved, onReload }: {
  exerciseId: string;
  unit: Unit;
  perSide: boolean;
  active: boolean;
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
  const [undo, setUndo] = useState<Replaced | null>(null);
  const latest = useRef(initial);
  /** The exercise's own rule as Setup opened, or as Undo or Use default last left it. */
  const existing = useRef(ownRule(initial));
  /** Out of sight, so a failure has to be said somewhere else. */
  const away = useRef(false);
  const refreshDue = useRef(false);
  const report = useRef({ onChanged, onUnsaved });
  report.current = { onChanged, onUnsaved };

  const [autosave] = useState(() => createAutosave<RuleToSave>({
    onState: (next, reason) => {
      setState(next);
      setFailure(reason ?? null);
      if (next === 'failed' && away.current) report.current.onUnsaved?.();
    },
    isSaved: rule => {
      const stored = replacedRule(latest.current, unit);
      return rule.stepUnit ? rule.stepUnit === stored.typed.stepUnit && sameRule(rule, stored.typed) : sameRule(rule, stored.shown);
    },
    save: async rule => {
      const before = replacedRule(latest.current, unit);
      const saved = await saveLoads(exerciseId, {
        ...rule, revision: latest.current.revision, unit, gymProfileId: latest.current.gymProfileId
      });
      latest.current = saved;
      refreshDue.current = true;
      setSettings(saved);
      setUndo(before);
    }
  }));

  // Closing the page, changing tab or putting the app away sends what is waiting, and only then are
  // the lists behind this page read again: once, not after every press.
  useEffect(() => {
    if (!active) return;
    const leave = async () => {
      await autosave.flush();
      if (!refreshDue.current) return;
      refreshDue.current = false;
      await Promise.resolve(report.current.onChanged?.(latest.current)).catch(() => {});
    };
    const onHidden = () => { if (document.hidden) void leave(); };
    away.current = false;
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      away.current = true;
      void leave();
    };
  }, [active, autosave]);

  function edit(next: LoadRuleDraft) {
    setDraft(next);
    setProblem('');
    const read = readDraft(next, unit);
    if ('problem' in read) { autosave.discard(); return; }
    const rule = ruleToKeep(read.rule, inheritedRule(latest.current), existing.current);
    if (next.mode === draft.mode) autosave.push(rule);
    else autosave.hold(rule);
  }

  /// A typed step is judged once it is finished, not while it is being typed.
  function settle() {
    const read = readDraft(draft, unit);
    if ('problem' in read) setProblem(read.problem);
    void autosave.settle();
  }

  function replace({ shown, typed }: Replaced) {
    existing.current = shown;
    setDraft(draftOf(shown, inheritedRule(latest.current), unit));
    setProblem('');
    autosave.push(typed);
    void autosave.flush();
  }

  // The heading answers for what is on screen, whether or not it has been sent yet.
  const read = readDraft(draft, unit);
  const inherited = inheritedRule(settings);
  const own = isOwnRule('rule' in read ? ruleToKeep(read.rule, inherited, existing.current) : ownRule(settings));
  const canUndo = undo && (state === 'saved' || state === 'idle') && !(own && sameRule(undo.shown, INHERIT));
  const conflict = failure instanceof ApiError && failure.conflict;
  return <section className="weight-setup" aria-label="Weight steps">
    <div className="weight-setup-head">
      <h4>Weight steps</h4>
      <p className="weight-setup-state">
        <span>{describeSource(own ? 'exercise' : settings.inherited?.source, settings.inherited?.equipmentGroup)}</span>
        <span className="weight-setup-status" role="status">{STATUS[state]}</span>
      </p>
      {(canUndo || own) && <div className="weight-setup-actions">
        {canUndo && <Button onClick={() => replace(undo)}>Undo</Button>}
        {own && <Button onClick={() => replace({ shown: INHERIT, typed: INHERIT })}>Use default</Button>}
      </div>}
    </div>
    <LoadRuleFields unit={unit} name="exercise-load" draft={draft} problem={problem} perSide={perSide} onChange={edit} onSettled={settle} />
    {state === 'failed' && <CardFeedback
      message={failure instanceof ApiError ? failure.message : 'This change was not saved. Please try again.'}
      action={conflict ? { label: 'Reload settings', onClick: onReload } : { label: 'Try again', onClick: () => void autosave.retry() }} />}
  </section>;
}
