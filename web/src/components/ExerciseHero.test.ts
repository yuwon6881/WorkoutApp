import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Exercise } from '../types';
import { ExerciseHero } from './ExerciseHero';

const bench = { id: 'bench', slug: 'bench', name: 'Barbell bench press', muscle: 'Chest', secondaryMuscles: ['Shoulders', 'Triceps'],
  equipment: 'Barbell', category: 'Free Weights', aliases: [], loadStepKg: 2.5, loadModel: 'external' } as Exercise;
const render = (overrides: Partial<Exercise> = {}) => renderToStaticMarkup(createElement(ExerciseHero, { exercise: { ...bench, ...overrides } }));
/** The depth of every muscle drawn on the two bodies. */
const depths = (markup: string) => [...markup.matchAll(/--muscle-shade:(\d+)%/g)].map(match => Number(match[1]));

describe('ExerciseHero', () => {
  it('names the main muscle apart from the assisting ones, and draws it deeper', () => {
    const markup = render();
    expect(markup).toContain('<dt>Main muscle</dt><dd>Chest</dd>');
    expect(markup).toContain('<dt>Also works</dt><dd>Shoulders</dd><dd>Triceps</dd>');
    expect(new Set(depths(markup))).toEqual(new Set([100, 40]));
    expect(depths(markup).filter(depth => depth === 100)).toHaveLength(1);
  });

  it('leaves out the assisting line when there is none, and counts two main muscles as such', () => {
    expect(render({ name: 'Cable fly', secondaryMuscles: [] })).not.toContain('Also works');
    expect(render({ name: 'Romanian deadlift', muscle: 'Posterior chain', secondaryMuscles: [] }))
      .toContain('<dt>Main muscles</dt><dd>Hamstrings</dd><dd>Glutes</dd>');
  });

  it('says what it takes, once each, and whether it is the lifter\'s own', () => {
    const facts = (markup: string) => [...markup.matchAll(/<li>([^<]*)<\/li>/g)].map(match => match[1]);
    expect(facts(render())).toEqual(['Barbell', 'Free Weights']);
    expect(facts(render({ equipment: 'Dumbbell', weightBasis: 'per_side', isCustom: true }))).toEqual(['Dumbbell', 'Per side', 'Free Weights', 'Custom']);
    expect(facts(render({ equipment: 'Machine', category: 'Machine', isCustom: true, archived: true }))).toEqual(['Machine', 'Deleted custom exercise']);
  });

  it('shows the whole body evenly for an exercise with no muscle on record', () => {
    const markup = render({ name: 'Garage sled drag', muscle: '', secondaryMuscles: [] });
    expect(markup).toContain('<dt>Works</dt><dd>Full body</dd>');
    expect(new Set(depths(markup))).toEqual(new Set([40]));
  });
});
