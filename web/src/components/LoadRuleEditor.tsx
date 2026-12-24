import { useState } from 'react';
import type { Unit } from '../types';
import type { LoadRule } from '../lib/exerciseLoads';
import { draftOf, INHERIT, isOwnRule, readDraft } from '../lib/loadRuleDraft';
import { Button } from './ui/Button';
import { LoadRuleFields } from './LoadRuleFields';

/// A weight rule edited in a dialog: during a workout, or for a kind of equipment at a gym.
export function LoadRuleEditor({ unit, rule, name, inheritText, inheritedStepKg, inheritedLoadsKg, perSide = false, busy, onSubmit, onCancel }: {
  unit: Unit; rule: LoadRule; name: string; inheritText?: string; inheritedStepKg?: number | null; inheritedLoadsKg?: number[] | null; perSide?: boolean;
  busy: boolean; onSubmit: (rule: LoadRule) => void; onCancel: () => void;
}) {
  const own = isOwnRule(rule);
  const [initial] = useState(() => draftOf(rule, { stepKg: inheritedStepKg, loadsKg: inheritedLoadsKg }, unit));
  const [draft, setDraft] = useState(initial);
  const [problem, setProblem] = useState('');

  function submit() {
    // Saving an untouched fixed-step rule keeps its original unit on the server instead of overwriting it.
    if (own && initial.mode === 'increment' && draft.mode === 'increment' && draft.step === initial.step) { onCancel(); return; }
    const read = readDraft(draft, unit);
    if ('problem' in read) { setProblem(read.problem); return; }
    onSubmit(read.rule);
  }

  return <form className="load-rule-editor" noValidate onSubmit={event => { event.preventDefault(); submit(); }}>
    {!own && inheritText && <p className="load-rule-note">{inheritText}</p>}
    <LoadRuleFields unit={unit} name={name} draft={draft} problem={problem} busy={busy} perSide={perSide}
      onChange={next => { setDraft(next); setProblem(''); }} />
    <div className="modal-actions load-rule-actions">
      {own && <Button variant="tertiary" disabled={busy} className="load-rule-reset" onClick={() => onSubmit(INHERIT)}>Use default</Button>}
      <Button variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
      <Button variant="primary" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save weights'}</Button>
    </div>
  </form>;
}
