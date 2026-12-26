import { describe, expect, it } from 'vitest';
import type { DraftSet } from '../types';
import { applySetType, getSetType, hasOpenReps, partialTechniqueLabel } from './setTypes';

const set = (patch: Partial<DraftSet>): DraftSet => ({
  repMin: 1, repMax: 1, targetRpe: 10, restSeconds: 180, tempo: null, loadText: null, notes: null,
  repsSource: 'inferred', rpeSource: 'extracted', restSource: 'extracted', repsText: null, restText: null,
  rir: '0', warmup: false, ...patch
} as DraftSet);

describe('setTypes', () => {
  it('recognizes an imported tempo marker and preserves its prescription when edited', () => {
    const imported = set({ repMin: 10, repMax: 12, tempo: '4-second lowering phase', notes: 'Tempo set' });
    expect(getSetType(imported)).toBe('tempo');
    expect(getSetType({ ...imported, ...applySetType(imported, 'tempo') })).toBe('tempo');
    expect(applySetType(imported, 'normal').notes).toBeNull();
  });
  it('round trips a pause set without changing its reps', () => {
    const original = set({ repMin: 8, repMax: 10, notes: null });
    const paused = { ...original, ...applySetType(original, 'pause') };
    expect(getSetType(paused)).toBe('pause');
    expect(paused.repMin).toBe(8);
    expect(applySetType(paused, 'normal').notes).toBeNull();
  });
  it('treats a tagged AMRAP row with no printed count as having no rep target', () => {
    const amrap = set({ repsText: 'AMRAP', notes: 'To failure / AMRAP' });

    expect(getSetType(amrap)).toBe('amrap');
    expect(hasOpenReps(amrap)).toBe(true);
    expect(hasOpenReps(set({ repsText: '8-10', notes: 'To failure / AMRAP' }))).toBe(false);
  });

  it('asks for a rep target again when an open AMRAP set becomes a normal set', () => {
    const amrap = set({ repsText: 'AMRAP', notes: 'To failure / AMRAP' });

    expect(applySetType(amrap, 'normal')).toMatchObject({ repsText: null, notes: null });
    expect(applySetType(set({ repsText: '8-10' }), 'normal')).not.toHaveProperty('repsText');
  });

  it.each([
    ['partial reps', 'partials', 'Partial reps'],
    ['Lengthened Partials (Extend Set)', 'lengthenedPartials', 'Lengthened partials (Extend Set)'],
    ['Long-length Partials (on all reps of the last set)', 'lengthenedPartials', 'Lengthened partials (on all reps of the last set)'],
    ['Integrated Partials (All Sets)', 'integratedPartials', 'Integrated partials (All Sets)']
  ] as const)('recognizes the printed partial technique %s', (notes, type, label) => {
    const prescription = set({ notes });

    expect(getSetType(prescription)).toBe(type);
    expect(partialTechniqueLabel(prescription)).toBe(label);
  });

  it.each([
    ['Lengthened partials to failure', 'lengthenedPartials'],
    ['Last set to failure — Myo-reps', 'myoreps'],
    ['Drop set to failure', 'dropset'],
    ['Myo reps', 'myoreps']
  ] as const)('reads %s as the technique the server progresses it by', (notes, type) => {
    // The server's SetTechniques decides history and load following; failure on a technique set
    // does not make it a straight AMRAP set.
    expect(getSetType(set({ notes }))).toBe(type);
  });

  it('lets review choose a partial technique without changing the rep prescription', () => {
    const prescription = set({ repMin: 8, repMax: 10, repsText: '8-10', notes: 'Lengthened Partials (Extend Set)' });

    expect({ ...prescription, ...applySetType(prescription, 'integratedPartials') }).toMatchObject({
      notes: 'Integrated partials', repsText: '8-10', repMin: 8, repMax: 10
    });
    expect(applySetType(prescription, 'normal').notes).toBeNull();
  });

  it.each([
    ['AMRAP', 'amrap'],
    ['To failure / AMRAP', 'amrap'],
    ['Last set to failure', 'amrap'],
    ['To muscle failure', 'amrap'],
    ['To concentric failure', 'amrap'],
    ['Muscular failure', 'amrap'],
    ['Last set failure', 'amrap'],
    ['Last set: failure', 'amrap'],
    ['RPE 10 (failure)', 'amrap'],
    ['Close grip to failure', 'amrap'],
    ['No rest then to failure', 'amrap'],
    ['Until you reach failure', 'amrap'],
    ['Don\'t stop until failure', 'amrap'],
    ['2 reps shy of failure', 'normal'],
    ['close to failure', 'normal'],
    ['not to failure', 'normal'],
    ['stop short of failure', 'normal'],
    ['Almost to failure', 'normal'],
    ['Within 2 reps of failure', 'normal'],
    ['1 rep from failure', 'normal'],
    ['Don\'t go to failure', 'normal'],
    ['Avoid going to failure', 'normal'],
    ['Failure is not the goal', 'normal'],
    ['Not AMRAP', 'normal']
  ] as const)('classifies AMRAP wording "%s" as %s', (notes, expected) => {
    expect(getSetType(set({ notes }))).toBe(expected);
  });
});
