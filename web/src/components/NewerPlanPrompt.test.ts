import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { RecoveryStore } from '../lib/recoveryStore';
import type { WorkoutRecoveryRecord } from '../lib/workoutRecovery';
import type { Session } from '../types';
import NewerPlanPrompt from './NewerPlanPrompt';

const workout = (done: boolean) => ({
  id: 'older', templateId: 'day', name: 'Upper', exercises: [{ id: 'bench', name: 'Bench press', prescription: [], substitutions: [],
    sets: [{ id: 'one', done }, { id: 'two', done }] }]
}) as unknown as Session;

function drawn(started: Session, now: Session = started) {
  const recoveryStore = new RecoveryStore();
  recoveryStore.set({ sessionId: 'older', draft: now, serverSession: now, operations: [] } as unknown as WorkoutRecoveryRecord);
  return renderToStaticMarkup(createElement(NewerPlanPrompt, {
    app: { recoveryStore } as never, workout: started, changes: ['Bench press', 'Row'], onSettled: () => undefined
  }));
}

describe('NewerPlanPrompt', () => {
  it('names the workout and what changed, and offers both plans', () => {
    const html = drawn(workout(false));
    expect(html).toContain('Upper was edited on another device after this one saved its copy.');
    expect(html).toContain('What changed: Bench press and Row.');
    expect(html).toContain('Nothing is logged yet');
    expect(html).toMatch(/<button[^>]*class="button primary"[^>]*>Use the new plan/);
  });

  it('says what switching costs once sets are logged, and leads with keeping the workout', () => {
    // Logged after the question came up, as from the lock screen: read from the device, not from the start answer.
    const html = drawn(workout(false), workout(true));
    expect(html).toContain('Switching now would remove the 2 logged sets in this workout.');
    expect(html).toMatch(/<button[^>]*class="button primary"[^>]*>Keep this one/);
    expect(html).toMatch(/<button[^>]*class="button secondary"[^>]*>Use the new plan/);
  });

  it('takes no tap in its first moment, since it opens by itself over the workout', () => {
    expect(drawn(workout(false)).match(/<button[^>]*disabled=""[^>]*>(Keep this one|Use the new plan)/g)).toHaveLength(2);
  });
});
