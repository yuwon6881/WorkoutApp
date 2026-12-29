import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Bootstrap } from '../types';

// Minimal React hook harness: state and effects settle on the next render, as they would on screen.
const slots: unknown[] = [];
const deps: unknown[][] = [];
let effects: (() => void)[] = [];
let stateCursor = 0;
let effectCursor = 0;
let changed = false;
vi.mock('react', () => ({
  useState: <T>(initial: T) => {
    const index = stateCursor++;
    if (!(index in slots)) slots[index] = initial;
    return [slots[index] as T, (next: T) => { if (!Object.is(slots[index], next)) { slots[index] = next; changed = true; } }] as const;
  },
  useEffect: (run: () => void, next: unknown[]) => {
    const index = effectCursor++;
    if (deps[index]?.every((value, at) => Object.is(value, next[at]))) return;
    deps[index] = next;
    effects.push(run);
  }
}));
const { useWorkoutPreview } = await import('./useWorkoutPreview');

const plan = (id: string, over: object = {}) => ({
  account: { id: 'acc' }, programs: [], templates: [{ id: 'legs', name: 'Legs' }], activeWorkout: null,
  nextWorkout: id ? { id, name: id === 'push' ? 'Push' : 'Pull' } : null, ...over
}) as unknown as Bootstrap;

type Props = { data: Bootstrap | null; unconfirmed: boolean; offline: boolean; preparedTemplateId?: string | null };
const onReady = vi.fn();
const notify = vi.fn();
let props: Props;

function render(next: Partial<Props> = {}) {
  props = { ...props, ...next };
  let result!: ReturnType<typeof useWorkoutPreview>;
  do {
    changed = false; stateCursor = 0; effectCursor = 0; effects = [];
    result = useWorkoutPreview({ preparedTemplateId: null, ...props, onReady, notify });
    effects.forEach(run => run());
  } while (changed);
  return result;
}

beforeEach(() => {
  slots.length = 0; deps.length = 0;
  onReady.mockReset(); notify.mockReset();
  props = { data: plan('push'), unconfirmed: true, offline: false, preparedTemplateId: 'push' };
});

describe('useWorkoutPreview', () => {
  it('opens a saved copy at once while the server is still waking up', () => {
    render().open('push', true);
    const shown = render();
    expect(shown.waiting).toBe(false);
    expect(shown.preview).toMatchObject({ id: 'push', name: 'Push' });
  });

  it('waits for a workout with no copy here, and opens the one that was picked', () => {
    render().open('legs');
    expect(render()).toMatchObject({ preview: null, waiting: true });
    expect(onReady).not.toHaveBeenCalled();
    render({ unconfirmed: false });
    expect(onReady).toHaveBeenCalledExactlyOnceWith('legs');
    expect(render().waiting).toBe(false);
  });

  it('leaves the choice of the next workout to the server when that was what was asked for', () => {
    render({ preparedTemplateId: null }).open('push', true);
    expect(render().waiting).toBe(true);
    render({ unconfirmed: false, data: plan('pull') });
    expect(onReady).toHaveBeenCalledExactlyOnceWith(null);
  });

  it('does not wait for a server that cannot be reached', () => {
    render({ offline: true, preparedTemplateId: null }).open('push', true);
    expect(render()).toMatchObject({ waiting: false, preview: { id: 'push' } });
  });

  it('keeps the preview when the server names the same workout', () => {
    render().open('push', true);
    expect(render({ unconfirmed: false }).preview).toMatchObject({ id: 'push', remembered: false });
    expect(notify).not.toHaveBeenCalled();
  });

  it('moves to the workout that is next once the server knows better, and says so', () => {
    render().open('push', true);
    expect(render({ unconfirmed: false, data: plan('pull') }).preview).toEqual({ id: 'pull', name: 'Pull', moved: true });
  });

  it('closes with a word when nothing is queued any more', () => {
    render().open('push', true);
    expect(render({ unconfirmed: false, data: plan('') }).preview).toBeNull();
    expect(notify).toHaveBeenCalledExactlyOnceWith('No workout is queued now. Choose one from Workouts.');
  });

  it('never moves a workout that was picked from the library', () => {
    render().open('push');
    expect(render({ unconfirmed: false, data: plan('pull') }).preview).toMatchObject({ id: 'push' });
  });

  it('gives way to a workout that turns out to be open elsewhere', () => {
    render().open('push', true);
    expect(render({ unconfirmed: false, data: plan('push', { activeWorkout: { id: 'watch' } }) }).preview).toBeNull();
    expect(notify).toHaveBeenCalledExactlyOnceWith('A workout is already open. Resume it to continue.');
  });
});
