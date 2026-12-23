import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { ExerciseHistoryRow } from '../types';
import { TrackRirContext } from '../lib/trackRir';
import { ExerciseHistory, groupDaysByMonth, groupHistoryByDate } from './ExerciseHistory';

const exercise = {
  id: 'ex-bench',
  name: 'Barbell Bench Press',
  loadModel: 'external' as const,
  weightBasis: 'total' as const
};

const sampleRows: ExerciseHistoryRow[] = [
  {
    sessionId: 's-2',
    sessionName: 'Upper A',
    programName: 'Hypertrophy Block',
    date: '2026-12-18',
    finishedAt: '2026-12-18T12:00:00Z',
    setCount: 2,
    volumeKg: 1000,
    partial: false,
    sets: [
      { id: 'w1', weightKg: 20, reps: 10, durationSeconds: null, rpe: null, rir: null, warmup: true, resistanceMode: 'bodyweight' },
      { id: 'set1', weightKg: 60, reps: 8, durationSeconds: null, rpe: 8, rir: '2', warmup: false, resistanceMode: 'external' },
      { id: 'set2', weightKg: 60, reps: 7, durationSeconds: null, rpe: 9, rir: '1', warmup: false, resistanceMode: 'external' }
    ]
  },
  {
    sessionId: 's-1',
    sessionName: 'Standalone Bench',
    programName: null,
    date: '2026-12-10',
    finishedAt: '2026-12-10T12:00:00Z',
    setCount: 1,
    volumeKg: 460,
    partial: false,
    sets: [
      { id: 'set3', weightKg: 57.5, reps: 8, durationSeconds: null, rpe: 8, rir: '2', warmup: false, resistanceMode: 'external' }
    ]
  }
];

describe('ExerciseHistory', () => {
  it('groups rows performed on the same date together and skips empty rows', () => {
    const sameDay: ExerciseHistoryRow[] = [
      sampleRows[0],
      { ...sampleRows[1], sessionId: 's-2b', date: '2026-12-18', finishedAt: '2026-12-18T18:00:00Z' },
      { ...sampleRows[1], sessionId: 's-empty', date: '2026-12-01', sets: [] }
    ];
    const grouped = groupHistoryByDate(sameDay);
    expect(grouped).toHaveLength(1);
    expect(grouped[0].sets).toHaveLength(4);
  });

  it('labels each day by the date it is grouped on, not by when the workout finished', () => {
    const lateFinish: ExerciseHistoryRow[] = [
      { ...sampleRows[1], date: '2026-12-10', finishedAt: '2026-12-11T23:30:00Z' }
    ];
    expect(groupHistoryByDate(lateFinish)[0].label).toBe('Dec 10, 2026');
  });

  it('gathers days under their month once the list covers more than one', () => {
    const older = [...sampleRows, { ...sampleRows[1], sessionId: 's-0', date: '2025-12-30' }];
    expect(groupDaysByMonth(groupHistoryByDate(older)).map(month => [month.label, month.days.length])).toEqual([['December 2026', 2], ['December 2025', 1]]);
    const html = (rows: ExerciseHistoryRow[]) => renderToStaticMarkup(createElement(ExerciseHistory, { rows, exercise, unit: 'kg' }));
    expect(html(older)).toContain('>December 2025</h4>');
    expect(html(sampleRows)).not.toContain('</h4>');
  });

  it('renders flat date-separated set lines without collapse buttons or workout descriptions', () => {
    const html = renderToStaticMarkup(
      createElement(TrackRirContext.Provider, { value: true },
        createElement(ExerciseHistory, { rows: sampleRows, exercise, unit: 'kg' })
      )
    );
    expect(html).not.toContain('<button');
    expect(html).not.toContain('Upper A');
    expect(html).not.toContain('Hypertrophy Block');
    expect(html).not.toContain('Standalone workout');
    expect(html).toContain('Dec 18, 2026');
    expect(html).toContain('Dec 10, 2026');
    expect(html).toContain('Warm-up </span>W1');
    expect(html).toContain('20 kg × 10');
    expect(html).toContain('Set </span>1');
    expect(html).toContain('60 kg × 8');
    expect(html).toContain('Set </span>2');
    expect(html).toContain('2 sets');
    expect(html).toContain('60 kg × 7');
    expect(html).toContain('57.5 kg × 8');
    expect(html).toContain('2 RIR');
  });
});

describe('ExerciseHistory warm-ups', () => {
  it('lists warm-ups as their own W rows ahead of the working sets and leaves their effort out', () => {
    const row: ExerciseHistoryRow = {
      ...sampleRows[1],
      sets: [
        { id: 'w1', weightKg: 20, reps: 5, durationSeconds: null, rpe: null, rir: null, warmup: true, resistanceMode: 'external' },
        { id: 'w2', weightKg: 60, reps: 3, durationSeconds: null, rpe: 9, rir: '1', warmup: true, resistanceMode: 'external' },
        { id: 's1', weightKg: 77.5, reps: 2, durationSeconds: null, rpe: 10, rir: '0', warmup: false, resistanceMode: 'external' }
      ]
    };
    const html = renderToStaticMarkup(
      createElement(TrackRirContext.Provider, { value: true },
        createElement(ExerciseHistory, { rows: [row], exercise, unit: 'kg' })
      )
    );
    expect(html).toContain('Warm-up </span>W1');
    expect(html).toContain('Warm-up </span>W2');
    expect(html).toContain('20 kg × 5');
    expect(html).toContain('60 kg × 3');
    expect(html).not.toContain('1 RIR');
    expect(html).toContain('rir-tier-0');
    expect(html).toContain('0 RIR');
    expect(html).toContain('1 set<');
    expect(html.indexOf('60 kg × 3')).toBeLessThan(html.indexOf('77.5 kg × 2'));
  });
});
