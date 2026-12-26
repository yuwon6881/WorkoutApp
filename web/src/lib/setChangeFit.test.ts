import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { DraftSet } from '../types';
import { diffSets } from './exerciseEditScope';
import { applySetChange, setChangeFits, setRole } from './setChangeFit';

type FixtureSet = { repMin?: number; notes?: string; warmup?: boolean };
type FixtureCase = { name: string; sourceBefore: FixtureSet[]; sourceAfter: FixtureSet[]; target: FixtureSet[]; fits: boolean };

const set = (patch: Partial<DraftSet> = {}): DraftSet => ({
  repMin: 8, repMax: null, targetRpe: null, restSeconds: null, tempo: null, loadText: null, notes: null,
  repsSource: 'extracted', rpeSource: 'extracted', restSource: 'extracted', repsText: null, restText: null,
  rir: null, warmup: false, ...patch
} as DraftSet);
const fromFixture = (sets: FixtureSet[]) => sets.map(item => set({ repMin: item.repMin ?? null, notes: item.notes ?? null, warmup: item.warmup ?? false }));

// Shared with the server's SetChangeFitParityTests, so both sides decide alike.
const fixture = JSON.parse(readFileSync(new URL('../../../tests/fixtures/set-change-fit.cases.json', import.meta.url), 'utf8')) as { cases: FixtureCase[] };

describe('set change compatibility', () => {
  it.each(fixture.cases.map(item => [item.name, item] as const))('%s', (_name, item) => {
    const change = diffSets(fromFixture(item.sourceBefore), fromFixture(item.sourceAfter));
    expect(change).not.toBeNull();
    expect(setChangeFits(fromFixture(item.sourceBefore), fromFixture(item.target), change!)).toBe(item.fits);
  });

  it('reads set jobs from warm-up, technique, AMRAP, top and back-off notes', () => {
    expect(setRole({ warmup: true, notes: 'Top set' })).toBe('warmup');
    expect(setRole({ warmup: false, notes: 'Myo-reps' })).toBe('myoreps');
    expect(setRole({ warmup: false, notes: 'AMRAP' })).toBe('amrap');
    expect(setRole({ warmup: false, notes: 'Top set' })).toBe('top');
    expect(setRole({ warmup: false, notes: 'Backoff' })).toBe('backoff');
    expect(setRole({ warmup: false, notes: null })).toBe('working');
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
    ['2 reps shy of failure', 'working'],
    ['close to failure', 'working'],
    ['not to failure', 'working'],
    ['stop short of failure', 'working'],
    ['Almost to failure', 'working'],
    ['Within 2 reps of failure', 'working'],
    ['1 rep from failure', 'working'],
    ['Don\'t go to failure', 'working'],
    ['Avoid going to failure', 'working'],
    ['Failure is not the goal', 'working'],
    ['Not AMRAP', 'working']
  ] as const)('matches AMRAP wording rule for setRole "%s" -> %s', (notes, expected) => {
    expect(setRole({ warmup: false, notes })).toBe(expected);
  });

  it('keeps a later week’s own planned reps instead of flattening them to this week’s new value', () => {
    const week1 = [set({ repMin: 5 }), set({ repMin: 5 })];
    const change = diffSets(week1, [set({ repMin: 6 }), set({ repMin: 5 })])!;

    const shared = applySetChange(week1, [set({ repMin: 5 }), set({ repMin: 5 })], change);
    expect(shared.sets[0].repMin).toBe(6);
    expect(shared.keptOwn).toBe(0);

    const progressed = applySetChange(week1, [set({ repMin: 4 }), set({ repMin: 4 })], change);
    expect(progressed.sets[0].repMin).toBe(4);
    expect(progressed.keptOwn).toBe(1);
  });
});
