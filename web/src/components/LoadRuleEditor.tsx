import { useState } from 'react';
import type { Unit } from '../types';
import type { LoadRule } from '../lib/exerciseLoads';
import { draftOf, INHERIT, isOwnRule, readDraft, ruleToKeep, sameRule } from '../lib/loadRuleDraft';
import { Button } from './ui/Button';
import { LoadRuleFields } from './LoadRuleFields';

/// A weight rule edited in a dialog: during a workout, or for a kind of equipment at a gym.
export function LoadRuleEditor({ unit, rule, name, note, inheritedStepKg, inheritedLoadsKg, perSide = false, unsaved, onSubmit, onCancel }: {
  unit: Unit; rule: LoadRule; name: string; /** Whose rule this is: the gym, and what set it. */ note?: string; inheritedStepKg?: number | null; inheritedLoadsKg?: number[] | null; perSide?: boolean;
  /** What the editor opens on when an earlier try could not be saved. */
  unsaved?: LoadRule | null;
  onSubmit: (rule: LoadRule) => void; onCancel: () => void;
}) {
  const own = isOwnRule(rule);
  const inherited = { stepKg: inheritedStepKg, loadsKg: inheritedLoadsKg };
  const [draft, setDraft] = useState(() => draftOf(unsaved && isOwnRule(unsaved) ? unsaved : rule, inherited, unit));
  const [problem, setProblem] = useState('');

  function submit() {
    const read = readDraft(draft, unit);
    if ('problem' in read) { setProblem(read.problem); return; }
    // Nothing to save when the rule is as it was: writing it again would turn a default into the
    // exercise's own rule, or store a step again in a unit it was not typed in.
    const kept = ruleToKeep(read.rule, inherited, rule);
    if (sameRule(kept, rule)) onCancel();
    else onSubmit(kept);
  }

  return <form className="load-rule-editor" noValidate onSubmit={event => { event.preventDefault(); submit(); }}>
    {note && <p className="load-rule-note">{note}</p>}
    <LoadRuleFields unit={unit} name={name} draft={draft} problem={problem} perSide={perSide}
      onChange={next => { setDraft(next); setProblem(''); }} />
    <div className="modal-actions load-rule-actions">
      {own && <Button variant="tertiary" className="load-rule-reset" onClick={() => onSubmit(INHERIT)}>Use default</Button>}
      <Button variant="secondary" onClick={onCancel}>Cancel</Button>
      <Button variant="primary" type="submit">Save weights</Button>
    </div>
  </form>;
}
