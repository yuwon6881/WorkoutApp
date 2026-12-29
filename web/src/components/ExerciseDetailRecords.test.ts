import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ExerciseInsight } from '../types';
import { ProgressPanel } from './ExerciseDetailModal';

const insight: ExerciseInsight = {
  id: 'squat', name: 'Squat', muscle: 'Quads', equipment: 'Barbell', loadModel: 'external',
  loadStepKg: 2.5, isCustom: false, archived: false, sessions: 1, setCount: 3, clearableSetCount: 3,
  estimated1RmKg: 120, estimated1RmDate: '2026-10-27', heaviestKg: 100, heaviestReps: 8,
  heaviestDate: '2026-10-27', largestSetVolumeKg: 800, largestSetVolumeDate: '2026-10-27',
  largestSessionVolumeKg: 2400, largestSessionVolumeDate: '2026-10-27', repPr: 10,
  repPrDate: '2026-10-27', lastPerformedDate: '2026-10-27', partialVolume: false,
  points: [], history: [], page: 0, size: 20, totalHistoryRows: 1, externalLoadPrKg: 100
};

function render(overrides: Partial<ExerciseInsight> = {}) {
  return renderToStaticMarkup(createElement(ProgressPanel, {
    insight: { ...insight, ...overrides }, unit: 'kg', basis: { weightBasis: 'total' }, range: '3m', onRange: () => {}
  }));
}

describe('exercise detail records', () => {
  const timed: Partial<ExerciseInsight> = { trackingMode: 'duration', estimated1RmKg: null, heaviestKg: null, repPr: null,
    largestSetVolumeKg: null, largestSessionVolumeKg: null, externalLoadPrKg: null };

  it('gives a timed exercise its longest and heaviest hold, and nothing about reps', () => {
    const markup = render({ ...timed, longestHoldSeconds: 90, longestHoldWeightKg: 10, longestHoldDate: '2026-10-28',
      heaviestHoldKg: 20, heaviestHoldSeconds: 45, heaviestHoldDate: '2026-10-27' });
    expect(markup).toContain('<span class="stat-label">Longest hold</span><strong>1:30</strong><small>10 kg · Oct 28, 2026</small>');
    expect(markup).toContain('<span class="stat-label">Heaviest hold</span><strong>20 kg</strong><small>0:45 · Oct 27, 2026</small>');
    for (const absent of ['Most reps', '1RM', 'Open History', 'Metric']) expect(markup).not.toContain(absent);
  });

  it('leaves out a weight that was never entered', () => {
    const markup = render({ ...timed, longestHoldSeconds: 60, longestHoldWeightKg: null, longestHoldDate: '2026-10-28' });
    expect(markup).toContain('<strong>1:00</strong><small>Oct 28, 2026</small>');
    expect(markup).not.toContain('Heaviest hold');
  });

  it('says what a weight did on a bodyweight hold', () => {
    const markup = render({ ...timed, name: 'Dead hang', loadModel: 'full_bodyweight', longestHoldSeconds: 40, longestHoldWeightKg: 15,
      longestHoldDate: '2026-10-28', heaviestHoldKg: 15, heaviestHoldSeconds: 40, heaviestHoldDate: '2026-10-28' });
    expect(markup).toContain('<strong>+15 kg</strong>');
    expect(markup).not.toContain('BW');
  });

  it('keeps rep records beside the holds of an exercise logged both ways', () => {
    const markup = render({ longestHoldSeconds: 30, longestHoldDate: '2026-10-28' });
    for (const label of ['Longest hold', 'Most reps', 'Estimated 1RM', 'Metric']) expect(markup).toContain(label);
  });

  it('directs timed workouts to recorded durations without suggesting a strength estimate', () => {
    const markup = render(timed);
    expect(markup).toContain('Open History');
    expect(markup).not.toContain('1RM');
    expect(markup).toContain('3 working sets');
  });

  it('does not repeat an identical external load record or leave an empty section', () => {
    const markup = render();
    expect(markup).toContain('Heaviest load');
    expect(markup).not.toContain('External load PR');
    expect(markup).not.toContain('Resistance records');
    expect(markup.match(/class="stat-card"/g)).toHaveLength(7);
    expect(render({ heaviestKg: 0, externalLoadPrKg: 0 })).not.toContain('External load PR');
  });

  it('keeps one colour for a measure on its records and on the chart', () => {
    const point = { sessionName: 'A', partial: false, volumeKg: 2400, reps: 8 };
    const points = [{ ...point, date: '2026-10-20', sessionId: 'a', estimated1RmKg: 110, loadKg: 90 }, { ...point, date: '2026-10-27', sessionId: 'b', estimated1RmKg: 120, loadKg: 100 }];
    const markup = render({ points });
    const toneOf = (label: string) => markup.match(new RegExp(`data-tone="(\\w+)"><i class="stat-icon"[^>]*>(?:(?!</i>).)*</i><span class="stat-label">${label}<`))?.[1];
    expect(['Estimated 1RM', 'Heaviest load', 'Session volume PR', 'Most reps', 'Sessions'].map(toneOf)).toEqual(['accent', 'accent', 'teal', 'blue', 'green']);
    expect(markup).toContain('class="exercise-chart" data-tone="accent"');
    // With no estimate or load to show, the chart opens on volume, in the colour of the volume records.
    const volumeOnly = points.map(value => ({ ...value, estimated1RmKg: null, loadKg: null }));
    expect(render({ points: volumeOnly })).toContain('class="exercise-chart" data-tone="teal"');
  });

  it('keeps distinct and mixed resistance records, including unrounded differences and zero', () => {
    expect(render({ externalLoadPrKg: 100.01 })).toContain('External load PR');
    expect(render({ heaviestKg: null })).toContain('External load PR');
    expect(render({ loadModel: 'full_bodyweight' })).toContain('External load PR');
    const mixed = render({ addedLoadPrKg: 0, assistanceReductionPrKg: 15, systemLoadPrKg: 100 });
    expect(mixed).toContain('External load PR');
    expect(mixed).toContain('Added load PR');
    expect(mixed).toContain('Lowest assistance');
    expect(mixed).toContain('System load PR');
  });
});