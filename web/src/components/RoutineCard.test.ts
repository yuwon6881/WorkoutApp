import { expect, it } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { RoutineCard } from './RoutineCard';
import { mockTemplate } from './nextWorkoutHeroTestFixtures';

const actions = { busy: false, onStart: () => {}, onActivate: () => {}, onEdit: () => {}, onDelete: () => {} };

it('previews working sets, handles empty sets, and prevents another workout start', () => {
  const template = mockTemplate();
  const exercise = template.exercises[0];
  const working = { ...exercise.sets[0], repMin: 8, repMax: 10, warmup: false };
  template.exercises = [{ ...exercise, sets: [{ ...working, warmup: true, repMin: 20, repMax: 20 }, working] },
    { ...exercise, id: 'empty', sets: [] }];
  const html = renderToStaticMarkup(React.createElement(RoutineCard, {
    ...actions, template, exercises: [], hasActiveWorkout: true, activeTemplateId: 'another'
  }));
  expect(html).toContain('1 × 8–10');
  expect(html).toContain('0 × —');
  expect(html).toMatch(/disabled=""[^>]*>(?:<svg.*?<\/svg>)?Start workout/);
});

it('lists the first three exercises, counts the rest, and leaves out the label older workouts carry', () => {
  const template = mockTemplate();
  const exercise = template.exercises[0];
  template.focus = 'Powerbuilding';
  template.exercises = Array.from({ length: 5 }, (_, i) => ({ ...exercise, id: `e${i}`, name: `Movement ${i + 1}` }));
  const html = renderToStaticMarkup(React.createElement(RoutineCard, { ...actions, template, exercises: [] }));
  expect(html).toContain('Movement 3');
  expect(html).not.toContain('Movement 4');
  expect(html).toContain('+2 more');
  expect(html).toContain('5 exercises');
  expect(html).not.toContain('Powerbuilding');
});
