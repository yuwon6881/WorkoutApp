import { describe, expect, it } from 'vitest';
import { loadSettingToKg } from './exerciseLoads';
import { draftOf, INHERIT, nextStepPreset, readDraft, ruleToKeep, sameRule, stepLadder } from './loadRuleDraft';

const step = (loadStepKg: number) => ({ loadStepKg, availableLoadsKg: null });
const list = (...availableLoadsKg: number[]) => ({ loadStepKg: null, availableLoadsKg });

describe('weight rule drafts', () => {
  it('opens on what the exercise follows, and on its own rule once it has one', () => {
    expect(draftOf(INHERIT, { stepKg: 2.5 }, 'kg')).toMatchObject({ mode: 'increment', step: '2.5' });
    expect(draftOf(INHERIT, { stepKg: 0 }, 'kg').mode).toBe('reps');
    expect(draftOf(INHERIT, { stepKg: 2.5, loadsKg: [5, 10] }, 'kg')).toMatchObject({ mode: 'weights', weightsKg: [5, 10] });
    expect(draftOf(step(1), { stepKg: 2.5, loadsKg: [5, 10] }, 'kg')).toMatchObject({ mode: 'increment', step: '1' });
  });

  it('keeps an untouched step exact when it is shown in the other unit', () => {
    const draft = draftOf(step(2.5), {}, 'lb');
    expect(draft.step).toBe('5.51');
    expect(readDraft(draft, 'lb')).toEqual({ rule: step(2.5) });
    expect(readDraft({ ...draft, step: '5' }, 'lb')).toEqual({ rule: step(loadSettingToKg(5, 'lb')) });
  });

  it('says what is wrong instead of giving a rule', () => {
    const draft = draftOf(INHERIT, { stepKg: 2.5 }, 'kg');
    expect(readDraft({ ...draft, step: '' }, 'kg')).toEqual({ problem: 'Enter valid, non-negative weights.' });
    expect(readDraft({ ...draft, step: '0' }, 'kg')).toEqual({ problem: 'Enter an increment greater than zero, or choose Reps only.' });
    expect(readDraft({ ...draft, mode: 'weights', weightsKg: [5] }, 'kg')).toHaveProperty('problem');
    expect(readDraft({ ...draft, mode: 'weights', weightsKg: [5, 10] }, 'kg')).toEqual({ rule: list(5, 10) });
    expect(readDraft({ ...draft, mode: 'reps' }, 'kg')).toEqual({ rule: step(0) });
  });

  it('follows the default again when a choice matches it', () => {
    expect(ruleToKeep(step(2.5), { stepKg: 2.5 })).toEqual(INHERIT);
    expect(ruleToKeep(step(5), { stepKg: 2.5 })).toEqual(step(5));
    expect(ruleToKeep(list(5, 10), { stepKg: 2.5, loadsKg: [5, 10] })).toEqual(INHERIT);
    // A step that equals the one behind a weight list is still a different way of loading.
    expect(ruleToKeep(step(2.5), { stepKg: 2.5, loadsKg: [5, 10] })).toEqual(step(2.5));
    expect(ruleToKeep(step(2.5), {})).toEqual(step(2.5));
  });

  it('leaves a rule the exercise already had as its own, even one the default matches today', () => {
    expect(ruleToKeep(step(2.5), { stepKg: 2.5 }, step(2.5))).toEqual(step(2.5));
    expect(ruleToKeep(list(5, 10), { loadsKg: [5, 10] }, list(5, 10))).toEqual(list(5, 10));
    expect(ruleToKeep(step(2.5), { stepKg: 2.5 }, step(5))).toEqual(INHERIT);
    expect(ruleToKeep(step(2.5), { stepKg: 2.5 }, INHERIT)).toEqual(INHERIT);
  });

  it('compares rules by value', () => {
    expect(sameRule(step(2.5), step(2.5 + 1e-9))).toBe(true);
    expect(sameRule(step(0), INHERIT)).toBe(false);
    expect(sameRule(list(5, 10), list(5, 10, 15))).toBe(false);
  });

  it('moves through common steps and shows them at work', () => {
    expect(nextStepPreset('2.5', 1, 'kg')).toBe(5);
    expect(nextStepPreset('2.2', -1, 'kg')).toBe(2);
    expect(nextStepPreset('0.5', -1, 'kg')).toBeNull();
    expect(nextStepPreset('', 1, 'kg')).toBeNull();
    expect(stepLadder('2.5', 'kg')).toBe('20 → 22.5 → 25 → 27.5 kg');
    expect(stepLadder('0', 'kg')).toBeNull();
  });
});
