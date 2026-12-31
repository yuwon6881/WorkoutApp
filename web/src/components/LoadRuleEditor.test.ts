import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LoadRuleEditor } from './LoadRuleEditor';

const base = {
  unit: 'kg' as const, name: 'test', rule: { loadStepKg: null, availableLoadsKg: null },
  onSubmit: () => {}, onCancel: () => {}
};

describe('inherited weight rules', () => {
  it('shows reps-only when that is the inherited setting', () => {
    const html = renderToStaticMarkup(createElement(LoadRuleEditor, { ...base, inheritedStepKg: 0 }));
    expect(html).toContain('Same weight');
    expect(html).toContain('8 → 9 → 10 → 11 reps');
    expect(html).not.toContain('Weight increase (kg)');
  });
  it('carries on from a rule that could not be saved, still offering the default the exercise follows', () => {
    const html = renderToStaticMarkup(createElement(LoadRuleEditor, { ...base, inheritedStepKg: 2.5,
      unsaved: { loadStepKg: null, availableLoadsKg: [7.5, 12.5] } }));
    expect(html).toContain('aria-label="Remove 7.5 kg"');
    expect(html).not.toContain('Use default');
  });
  it('opens the inherited available weights with their selections', () => {
    const html = renderToStaticMarkup(createElement(LoadRuleEditor, { ...base, inheritedStepKg: 2.5, inheritedLoadsKg: [5, 12.5] }));
    expect(html).toContain('aria-label="Remove 5 kg"');
    expect(html).toContain('aria-label="Remove 12.5 kg"');
  });
});
