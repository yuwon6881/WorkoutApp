import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Exercise } from '../types';
import type { ExerciseLastPerformed } from '../lib/lastPerformed';
import { ExerciseLibrary } from './Exercises';
import type { LastPerformedRead } from './useLastPerformed';

const read = vi.hoisted(() => ({ current: { map: new Map(), settled: true } as LastPerformedRead }));
vi.mock('./useLastPerformed', () => ({ useLastPerformedRead: () => read.current }));

const exercises = Array.from({ length: 9 }, (_, index) => ({
  id: `e${index}`, slug: `e${index}`, name: `Lift ${index}`, muscle: 'Chest', equipment: 'Barbell', aliases: [], loadStepKg: 2.5, category: 'Free Weights'
})) as Exercise[];

const trained = (ids: number[]): LastPerformedRead => ({
  settled: true,
  map: new Map(ids.map((id, order) => [`e${id}`, {
    exerciseId: `e${id}`, finishedAt: `2026-12-${20 - order}T10:00:00Z`, weightKg: 80, reps: 8, durationSeconds: null
  } satisfies ExerciseLastPerformed]))
});
const render = () => renderToStaticMarkup(createElement(ExerciseLibrary, { exercises, onOpen: () => {} }));
const order = (markup: string) => [...markup.matchAll(/View Lift (\d) details/g)].map(match => Number(match[1]));

describe('the library starts from what the lifter trains', () => {
  beforeEach(() => { read.current = trained([]); });

  it('lists the latest trained first with their last set, and each exercise once', () => {
    read.current = trained([7, 2]);
    const markup = render();
    expect(markup).toContain('Exercises you train');
    expect(markup).toContain('Last: 80 kg × 8');
    expect(order(markup)).toEqual([7, 2, 0, 1, 3, 4, 5, 6, 8]);
    expect(markup).not.toContain('Show all');
  });

  it('keeps the list short and offers the rest', () => {
    read.current = trained([8, 7, 6, 5, 4, 3, 2, 1]);
    const markup = render();
    expect(order(markup).slice(0, 6)).toEqual([8, 7, 6, 5, 4, 3]);
    expect(markup).toContain('Show all 8');
    expect(markup).toMatch(/Exercises you train<\/h4><span[^>]*>8</);
  });

  it('is the plain library before any workout', () => {
    const markup = render();
    expect(markup).not.toContain('Exercises you train');
    expect(order(markup)).toHaveLength(9);
  });

  it('holds the list until it knows what goes first, so rows never jump down', () => {
    read.current = { map: new Map(), settled: false };
    const markup = render();
    expect(order(markup)).toEqual([]);
    expect(markup).toContain('Loading your exercises');
  });
});

describe('a long library', () => {
  const many = Array.from({ length: 50 }, (_, index) => ({ ...exercises[0], id: `m${index}`, slug: `m${index}`, name: `Move ${String(index).padStart(2, '0')}`,
    ...(index < 30 ? {} : { equipment: 'Bodyweight', category: 'Bodyweight' }) })) as Exercise[];

  it('opens on its first screens and says how many each group holds', () => {
    read.current = trained([]);
    const markup = renderToStaticMarkup(createElement(ExerciseLibrary, { exercises: many, onOpen: () => {} }));
    expect([...markup.matchAll(/View Move \d\d details/g)]).toHaveLength(36);
    expect([...markup.matchAll(/category-group-count">(\d+)</g)].map(match => Number(match[1]))).toEqual([30, 20]);
  });
});
