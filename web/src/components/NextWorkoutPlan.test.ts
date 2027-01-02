import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import { viewReadCache } from '../lib/viewReadCache';
import { ViewReadScopeContext } from '../lib/viewReadScope';
import type { StartPreviewExercise } from '../lib/startPreviewLoads';
import { NextWorkoutPlan } from './NextWorkoutPlan';
import { mockBootstrap, mockTemplate } from './nextWorkoutHeroTestFixtures';

afterEach(() => {
  viewReadCache.reset();
  vi.restoreAllMocks();
});

const preview: StartPreviewExercise[] = [{
  templateExerciseId: 'te-1',
  sets: [
    { position: 0, warmup: false, weightKg: 72.5, resistanceMode: 'external' },
    { position: 1, warmup: false, weightKg: 72.5, resistanceMode: 'external' }
  ]
}];

describe('NextWorkoutPlan', () => {
  it('shows today\'s planned sets at the start preview\'s loads, reusing cached reads within the same scope', () => {
    const scope = JSON.stringify(['acc-1', { templates: 1, history: 1 }]);
    const previewSpy = vi.spyOn(api, 'startPreview');
    viewReadCache.set(`${scope}:template:tpl-1`, 1, mockTemplate({ id: 'tpl-1' }));
    viewReadCache.set(`${scope}:start-preview:tpl-1::glance`, 1, preview);

    const html = renderToStaticMarkup(createElement(
      ViewReadScopeContext,
      { value: scope },
      createElement(NextWorkoutPlan, { data: mockBootstrap(), templateId: 'tpl-1' })
    ));

    expect(html).toContain('Bench Press');
    expect(html).toContain('72.5 kg × 8–10 · 2 sets');
    expect(html).not.toContain('hero-plan-skeleton');
    expect(previewSpy).not.toHaveBeenCalled();
  });

  it('renders cached plan immediately while launch confirmation is pending without fetching, and keeps skeletons when uncached', () => {
    const templateSpy = vi.spyOn(api, 'getTemplate');
    const previewSpy = vi.spyOn(api, 'startPreview');
    const scope = JSON.stringify(['acc-1', { templates: 1, history: 1 }]);

    const uncachedHtml = renderToStaticMarkup(createElement(
      ViewReadScopeContext,
      { value: scope },
      createElement(NextWorkoutPlan, { data: mockBootstrap({ templates: [] }), templateId: 'tpl-1', unconfirmed: true })
    ));
    expect(uncachedHtml).toContain('hero-plan-skeleton');
    expect(uncachedHtml).not.toContain('Bench Press');

    viewReadCache.set(`${scope}:template:tpl-1`, 1, mockTemplate({ id: 'tpl-1' }));
    viewReadCache.set(`${scope}:start-preview:tpl-1::glance`, 1, preview);

    const cachedHtml = renderToStaticMarkup(createElement(
      ViewReadScopeContext,
      { value: scope },
      createElement(NextWorkoutPlan, { data: mockBootstrap({ templates: [] }), templateId: 'tpl-1', unconfirmed: true })
    ));

    expect(cachedHtml).toContain('Bench Press');
    expect(cachedHtml).toContain('72.5 kg × 8–10 · 2 sets');
    expect(cachedHtml).not.toContain('hero-plan-skeleton');
    expect(templateSpy).not.toHaveBeenCalled();
    expect(previewSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['keeps the plan it last knew on screen while a newer one is read', 'acc-1', true],
    ['shows nothing of another account', 'acc-2', false]
  ])('%s', (_title, account, shown) => {
    const oldScope = JSON.stringify(['acc-1', { templates: 1, history: 1 }]);
    const nextScope = JSON.stringify([account, { templates: 1, history: 2 }]);
    viewReadCache.set(`${oldScope}:template:tpl-1`, 1, mockTemplate({ id: 'tpl-1' }));
    viewReadCache.set(`${oldScope}:start-preview:tpl-1::glance`, 1, preview);

    const html = renderToStaticMarkup(createElement(
      ViewReadScopeContext,
      { value: nextScope },
      createElement(NextWorkoutPlan, { data: mockBootstrap(), templateId: 'tpl-1' })
    ));

    expect(html.includes('hero-plan-skeleton')).toBe(!shown);
    expect(html.includes('72.5 kg × 8–10 · 2 sets')).toBe(shown);
  });
});
