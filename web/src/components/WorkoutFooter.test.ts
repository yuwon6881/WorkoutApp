import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { RestState } from '../lib/restTimer';
import type { NextUp } from '../lib/workoutLogging';

let tier: 'compact' | 'expanded' = 'compact';
vi.mock('../lib/breakpoints', async original => ({ ...await original<typeof import('../lib/breakpoints')>(), useWindowTier: () => tier }));

const { WorkoutFooter } = await import('./WorkoutFooter');
const nextUp: NextUp = { exerciseId: 'bench', setId: 'set-2', name: 'Bench press', here: true, detail: 'set 2 · 60 kg × 8' };
const idle: RestState = { endsAt: 0, totalSeconds: 0, announced: false, generation: '', pausedRemainingMs: 0 };

function footer(props: Partial<Parameters<typeof WorkoutFooter>[0]>) {
  return renderToStaticMarkup(createElement(WorkoutFooter, {
    error: '', busy: false, canFinish: false, setsLeft: true, onFinish: () => undefined, rest: idle, paused: false,
    nextUp, exerciseId: 'bench', onOpenExercise: () => undefined, onRestMutate: () => undefined, ...props
  }));
}

afterEach(() => { tier = 'compact'; });

describe('the bottom of the workout', () => {
  it('offers the set to log on a phone without a tick icon, and nothing on wider layouts', () => {
    const html = footer({});
    expect(html).toContain('Log set 2 · 60 kg × 8');
    expect(html).toMatch(/<button[^>]*class="[^"]*workout-log-btn[^"]*"[^>]*><span>Log set 2 · 60 kg × 8<\/span><\/button>/);
    expect(html).not.toContain('Finish');
    tier = 'expanded';
    expect(footer({})).toBe('');
  });

  it('keeps logging the main action while a workout without a plan could already finish', () => {
    const html = footer({ canFinish: true });
    expect(html).toMatch(/<button[^>]*class="[^"]*primary[^"]*workout-log-btn/);
    expect(html).toMatch(/<button[^>]*class="[^"]*secondary[^"]*workout-finish-btn[^"]*"[^>]*aria-label="Finish workout"/);
  });

  it('makes finishing the one action once every working set is logged, even with a warm-up left open', () => {
    const html = footer({ canFinish: true, setsLeft: false });
    expect(html).toMatch(/<button[^>]*class="[^"]*primary[^"]*workout-finish-btn/);
    expect(html).not.toContain('workout-log-btn');
  });

  it('points to the exercise that still has sets when this one is done', () => {
    const html = footer({ exerciseId: 'row' });
    expect(html).toContain('Go to Bench press');
    expect(html).toMatch(/<button[^>]*class="[^"]*workout-log-btn[^"]*"[^>]*><span>Go to Bench press<\/span><svg/);
  });

  it('tells the full-screen clock how long it is, so ten minutes and more is drawn smaller', () => {
    const resting = (seconds: number) => footer({ rest: { ...idle, endsAt: Date.now() + seconds * 1000, totalSeconds: seconds, generation: 'g' } });
    expect(resting(90)).toContain('--rest-chars:4');
    expect(resting(630)).toContain('--rest-chars:5');
  });

  it('offers nothing to log while the workout is paused', () => {
    expect(footer({ paused: true })).toBe('');
  });
});
