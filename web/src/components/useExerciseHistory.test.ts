import { describe, expect, it } from 'vitest';
import type { ExerciseHistoryPage } from '../types';
import { appendPage, keepLoadedPages, nextPage } from './useExerciseHistory';

const page = (ids: number[], totalRows: number, at = 0, size = 20): ExerciseHistoryPage => ({
  page: at, size, totalRows, years: [2026],
  rows: ids.map(id => ({ sessionId: `s${id}`, sessionName: 'Upper', date: '2026-10-27', setCount: 1, volumeKg: 1, partial: false, finishedAt: null, sets: [] }))
});
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, index) => from + index);
const ids = (value: ExerciseHistoryPage) => value.rows.map(row => Number(row.sessionId.slice(1)));

describe('exercise history pages', () => {
  it('keeps the pages already loaded when a refresh answers with the first one', () => {
    const loaded = page(range(0, 40), 90, 1);
    const kept = keepLoadedPages(loaded, page(range(0, 20), 90));
    expect(ids(kept)).toEqual(range(0, 40));
    expect(kept.page).toBe(1);
  });

  it('starts over when the history itself changed', () => {
    const loaded = page(range(0, 40), 90, 1);
    expect(ids(keepLoadedPages(loaded, page(range(0, 20), 89)))).toHaveLength(20);
    expect(ids(keepLoadedPages(loaded, page([99, ...range(0, 19)], 90)))).toHaveLength(20);
  });

  it('reads years of workouts in a few growing pages without skipping or repeating one', () => {
    const everything = range(0, 500);
    let loaded = page(everything.slice(0, 20), 500);
    let presses = 0;
    while (loaded.rows.length < loaded.totalRows) {
      const next = nextPage(loaded);
      loaded = appendPage(loaded, page(everything.slice(next.page * next.size, (next.page + 1) * next.size), 500, next.page, next.size));
      presses++;
    }
    expect(ids(loaded)).toEqual(everything);
    expect(presses).toBeLessThanOrEqual(8);
  });

  it('does not list a workout twice, and ends on a short page, when one was finished meanwhile', () => {
    const shifted = appendPage(page(range(0, 20), 25), page(range(19, 25), 26, 1));
    expect(ids(shifted)).toEqual(range(0, 25));
    expect(shifted.totalRows).toBe(25);
  });
});
