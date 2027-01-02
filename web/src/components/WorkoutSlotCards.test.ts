import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Exercise, ProgramSummary, Template } from '../types';
import { ActiveProgramCard } from './ActiveProgramCard';
import { ActiveTemplateCard } from './ActiveTemplateCard';
import { LibraryProgramCard } from './LibraryProgramCard';

const sampleProgram: ProgramSummary = {
  id: 'prog-1',
  name: 'Hypertrophy Block',
  weeks: 4,
  active: true,
  revision: 1,
  sourceImportId: null,
  completedTemplateIds: [],
  nextTemplateId: 'd1',
  lifecycleStatus: 'active',
  days: [
    { id: 'd1', name: 'Upper A', focus: 'Chest/Back', block: 'Block 1', phase: 'Hypertrophy', week: 1, phaseWeek: 1, position: 0, isRestDay: false, exerciseCount: 2 }
  ],
  progress: { runId: 'r1', currentWeek: 1, currentAttempt: 1, passedDays: 0, totalDays: 1, days: [] }
};

const sampleExercises: Exercise[] = [
  { id: 'ex-bench', slug: 'bench', name: 'Barbell bench press', muscle: 'Chest', equipment: 'Barbell', aliases: [], loadStepKg: 2.5, category: 'Free Weights' }
];

describe('WorkoutSlotCards expand/collapse states', () => {
  it('renders ActiveProgramCard expanded by default', () => {
    const markup = renderToStaticMarkup(createElement(ActiveProgramCard, {
      program: sampleProgram,
      exercises: sampleExercises,
      unit: 'kg',
      onStart: () => {},
      onPreview: () => {},
      onChanged: async () => {},
      onSaved: () => {},
      onEdit: () => {},
      hasActiveWorkout: false,
      actions: { busy: false, onMoveToLibrary: () => {}, onRestart: () => {}, onDelete: () => {} },
      dragProps: {},
      moving: false,
      dragging: false
    }));

    expect(markup).toContain('aria-expanded="true"');
    expect(markup).toContain('aria-label="Collapse Hypertrophy Block"');
    expect(markup).toContain('program-card expanded');
  });

  it('renders LibraryProgramCard collapsed by default', () => {
    const markup = renderToStaticMarkup(createElement(LibraryProgramCard, {
      program: { ...sampleProgram, active: false },
      exercises: sampleExercises,
      busy: false,
      onActivate: () => {},
      onEdit: () => {},
      onDelete: () => {},
      dragProps: {},
      dragging: false
    }));

    expect(markup).toContain('aria-expanded="false"');
    expect(markup).toContain('aria-label="Expand Hypertrophy Block"');
    expect(markup).toContain('library-program-card collapsed');
    expect(markup).toContain('<li>Upper A</li>');
  });
});

describe('ActiveTemplateCard in-progress state', () => {
  const template = {
    id: 't1', programId: null, name: 'Quick push', focus: '', note: '', week: 1, position: 0, revision: 1, active: true, activeCompletedAt: null,
    exercises: [{ id: 'e1', name: 'Bench press', sets: [{ warmup: false }] }]
  } as unknown as Template;
  const render = (activeTemplateId: string | null) => renderToStaticMarkup(createElement(ActiveTemplateCard, {
    template, exercises: [], onStart: () => {}, onEdit: () => {}, hasActiveWorkout: activeTemplateId !== null, activeTemplateId,
    actions: { busy: false, onMoveToLibrary: () => {}, onRestart: () => {}, onDelete: () => {} }, dragProps: {}, moving: false
  }));

  it('badges the open workout and offers Continue', () => {
    const markup = render('t1');
    expect(markup).toContain('In progress');
    expect(markup).toContain('aria-label="Continue Quick push"');
  });

  it('shows no badge when no workout, or another workout, is open', () => {
    expect(render(null)).not.toContain('In progress');
    expect(render('other')).not.toContain('In progress');
    expect(render('other')).toContain('Finish your open workout first.');
  });

  it('has nothing to tick and no week, whatever state it is in', () => {
    const finished = renderToStaticMarkup(createElement(ActiveTemplateCard, {
      template: { ...template, activeCompletedAt: '2026-12-01T00:00:00Z' }, exercises: [], onStart: () => {}, onEdit: () => {},
      hasActiveWorkout: false, actions: { busy: false, onMoveToLibrary: () => {}, onRestart: () => {}, onDelete: () => {} }, dragProps: {}, moving: false
    }));
    expect(finished).toContain('aria-label="Quick push completed"');
    expect(finished).not.toContain('Start workout');
    for (const markup of [render(null), render('t1'), render('other'), finished]) {
      expect(markup).not.toMatch(/week|tick|checkbox|role="img"/i);
    }
  });

  it('lists what is in it, and counts only what one more row could not show', () => {
    const many = (count: number, hasActiveWorkout = false) => renderToStaticMarkup(createElement(ActiveTemplateCard, {
      template: { ...template, exercises: Array.from({ length: count }, (_, index) => ({ id: `e${index}`, name: `Lift ${index + 1}`, sets: [{ warmup: false, repMin: 8, repMax: 12 }] })) } as unknown as Template,
      exercises: [], onStart: () => {}, onEdit: () => {}, hasActiveWorkout,
      actions: { busy: false, onMoveToLibrary: () => {}, onRestart: () => {}, onDelete: () => {} }, dragProps: {}, moving: false
    }));
    expect(many(6)).toContain('Lift 6');
    expect(many(6)).not.toContain('more');
    expect(many(8)).not.toContain('Lift 6');
    expect(many(8)).toContain('+3 more');
    // Why it cannot start takes the count's place beside Start, so the list says it instead.
    expect(many(8, true)).toContain('+3 more</li></ol>');
    expect(many(8)).toContain('<small>1 × 8–12</small>');
  });
});

describe('WorkoutSlot.css mobile header and expand stability', () => {
  it('keeps library header padding stable across expand/collapse and prevents title overflow into controls', async () => {
    const fs = await import('node:fs');
    const path = await import('node:path');
    const css = fs.readFileSync(path.resolve(__dirname, 'WorkoutSlot.css'), 'utf8');

    expect(css).not.toMatch(/\.slot-library-list\s+\.panel\.slot-card\.expanded\s*\{/);
    // Folded or open, the band has the same padding; open, it only stops overlapping what follows it.
    expect(css).toMatch(/\.slot-library-list \.slot-card \.slot-card-header\.is-clickable\s*\{\s*margin-block: -14px;\s*padding-block: 14px;\s*\}/);
    expect(css).toMatch(/\.slot-library-list \.panel\.slot-card\.expanded \.slot-card-header\.is-clickable\s*\{\s*margin-bottom: 0;\s*\}/);
    expect(css).toMatch(/\.slot-card-title\s*\{[^}]*grid-template-columns:\s*minmax\(0,\s*1fr\);/);
    expect(css).toMatch(/\.slot-card-toggle,\s*\.slot-card-menu-trigger\s*\{[^}]*padding:\s*0;/);
    // Open or folded, the header is one control: its band takes the fill, the arrow has none of its
    // own, and over the menu or the grip the band lets go.
    expect(css).toMatch(/\.slot-card-header\.is-clickable:hover:not\(:has\(\.slot-card-menu-trigger:hover, \.slot-card-grip:hover\)\),[^{]*\{\s*background: var\(--surface-hover\)/);
    expect(css).toMatch(/\.slot-card-header \.slot-card-toggle\.button:hover:not\(:disabled\),[^{]*\{\s*background: transparent/);
    expect(css).not.toMatch(/:not\(\.expanded\) \.slot-card-header\.is-clickable:hover/);
    // The open band ends on the rule its content starts under.
    expect(css).toMatch(/\.panel\.slot-card\.expanded \.slot-card-header\.is-clickable\s*\{[^}]*margin-bottom: 0;[^}]*border-bottom: 1px solid var\(--border\)/);
  });
});
