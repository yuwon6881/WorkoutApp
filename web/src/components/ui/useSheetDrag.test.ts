import { afterEach, describe, expect, it, vi } from 'vitest';

const refSlots: { current: unknown }[] = [];
let refCursor = 0;

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useRef: <T>(initial: T) => {
      const index = refCursor++;
      if (!refSlots[index]) refSlots[index] = { current: initial };
      return refSlots[index] as { current: T };
    },
    useCallback: <T>(callback: T) => callback,
    useEffect: () => undefined
  };
});

vi.mock('../../lib/breakpoints', () => ({ windowTier: () => 'compact' }));
vi.mock('../../lib/platform', () => ({ haptic: vi.fn() }));

const drawn = { shift: null as number | null };
vi.mock('./shiftOf', () => ({ shiftOf: () => drawn.shift }));

import { useSheetDrag } from './useSheetDrag';

function createDialog(reducedMotion = true) {
  return {
    style: { transition: '', transform: '' },
    offsetHeight: 600,
    getBoundingClientRect: () => ({ top: 100 }),
    setPointerCapture: vi.fn(),
    hasPointerCapture: vi.fn(() => true),
    releasePointerCapture: vi.fn(),
    matchMedia: reducedMotion
  };
}

function targetNode(onHandle: boolean, interactive = false) {
  return {
    closest: (selector: string) => {
      if (selector.includes('dialog > header')) return onHandle ? {} : null;
      if (selector.includes('button')) return interactive ? {} : null;
      return null;
    }
  } as unknown as HTMLElement;
}

function pointer(type: string, clientY: number, timeStamp: number, target = targetNode(true), pointerId = 1) {
  return {
    type,
    button: 0,
    pointerId,
    isPrimary: pointerId === 1,
    clientY,
    timeStamp,
    target
  } as unknown as import('react').PointerEvent<HTMLDialogElement>;
}

function mountHook(dialog: ReturnType<typeof createDialog>, onDismiss: () => void, reducedMotion = true) {
  vi.stubGlobal('window', {
    matchMedia: () => ({ matches: reducedMotion })
  });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { cb(0); return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  refCursor = 0;
  return useSheetDrag({ current: dialog as unknown as HTMLDialogElement }, onDismiss);
}

afterEach(() => {
  refSlots.length = 0;
  refCursor = 0;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('useSheetDrag', () => {
  it('dismisses when a held touch has pre-slop motion right before a fast release flick', () => {
    const dialog = createDialog(true);
    const onDismiss = vi.fn();
    const handlers = mountHook(dialog, onDismiss);

    handlers.onPointerDown(pointer('pointerdown', 100, 0));
    // Finger rests ~95 ms before nudging 3px and flicking past 6px threshold in one move.
    handlers.onPointerMove(pointer('pointermove', 103, 95));
    handlers.onPointerMove(pointer('pointermove', 142, 110));
    handlers.onPointerUp(pointer('pointerup', 142, 112));

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('expires release velocity and springs back after pausing past the window', () => {
    const dialog = createDialog(false);
    const onDismiss = vi.fn();
    const handlers = mountHook(dialog, onDismiss, false);

    handlers.onPointerDown(pointer('pointerdown', 100, 0));
    handlers.onPointerMove(pointer('pointermove', 135, 16));
    handlers.onPointerMove(pointer('pointermove', 175, 32));
    // Pause > 60 ms at offset 75 px (< 140 px distance threshold) before lifting.
    handlers.onPointerUp(pointer('pointerup', 175, 140));

    expect(onDismiss).not.toHaveBeenCalled();
    expect(dialog.style.transform).toBe('');
    expect(dialog.style.transition).toContain('transform');
  });

  it('ignores pointer starts inside interactive controls on the sheet header', () => {
    const dialog = createDialog(true);
    const onDismiss = vi.fn();
    const handlers = mountHook(dialog, onDismiss);

    handlers.onPointerDown(pointer('pointerdown', 100, 0, targetNode(true, true)));
    handlers.onPointerMove(pointer('pointermove', 280, 30));
    handlers.onPointerUp(pointer('pointerup', 280, 35));

    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('ignores a secondary pointer during an active sheet drag', () => {
    const dialog = createDialog(true);
    const onDismiss = vi.fn();
    const handlers = mountHook(dialog, onDismiss);

    handlers.onPointerDown(pointer('pointerdown', 100, 0, targetNode(true), 1));
    handlers.onPointerMove(pointer('pointermove', 200, 16, targetNode(true), 1));
    handlers.onPointerDown(pointer('pointerdown', 120, 20, targetNode(true), 2));
    handlers.onPointerCancel(pointer('pointercancel', 120, 24, targetNode(true), 2));
    handlers.onPointerUp(pointer('pointerup', 260, 32, targetNode(true), 1));

    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('takes a sheet that is springing back from where it is drawn', () => {
    const dialog = createDialog(false);
    const handlers = mountHook(dialog, vi.fn(), false);
    handlers.onPointerDown(pointer('pointerdown', 100, 0));
    handlers.onPointerMove(pointer('pointermove', 160, 400));
    handlers.onPointerUp(pointer('pointerup', 160, 800));
    expect(dialog.style.transform).toBe('');

    drawn.shift = 40;
    handlers.onPointerDown(pointer('pointerdown', 100, 810));
    handlers.onPointerMove(pointer('pointermove', 110, 826));
    expect(dialog.style.transform).toBe('translateY(50px)');
    drawn.shift = null;
  });

  it('takes back a sheet already on its way out', () => {
    vi.useFakeTimers();
    const dialog = createDialog(false);
    const onDismiss = vi.fn();
    const handlers = mountHook(dialog, onDismiss, false);
    handlers.onPointerDown(pointer('pointerdown', 100, 0));
    handlers.onPointerMove(pointer('pointermove', 300, 400));
    handlers.onPointerUp(pointer('pointerup', 300, 800));
    expect(dialog.style.transform).toBe('translateY(100%)');

    drawn.shift = 260;
    handlers.onPointerDown(pointer('pointerdown', 400, 810));
    handlers.onPointerMove(pointer('pointermove', 406, 826));
    vi.advanceTimersByTime(1000);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(dialog.style.transform).toBe('translateY(266px)');
    drawn.shift = null;
  });

  it('leaves a swipe across the sheet alone', () => {
    const dialog = createDialog(true);
    const onDismiss = vi.fn();
    const handlers = mountHook(dialog, onDismiss);
    handlers.onPointerDown({ ...pointer('pointerdown', 100, 0), clientX: 40 } as never);
    handlers.onPointerMove({ ...pointer('pointermove', 104, 16), clientX: 70 } as never);
    handlers.onPointerMove({ ...pointer('pointermove', 300, 32), clientX: 90 } as never);
    handlers.onPointerUp({ ...pointer('pointerup', 300, 40), clientX: 90 } as never);
    expect(dialog.style.transform).toBe('');
    expect(onDismiss).not.toHaveBeenCalled();
  });

  // The screen turning off mid-drag can end the touch without a pointerup. The next first touch,
  // wherever it lands on the sheet, must not leave the sheet holding the old pointer.
  it('lets go of a stale drag when a new touch starts anywhere on the sheet', () => {
    const dialog = createDialog(true);
    const handlers = mountHook(dialog, vi.fn());

    handlers.onPointerDown(pointer('pointerdown', 100, 0, targetNode(true), 1));
    handlers.onPointerMove(pointer('pointermove', 160, 16, targetNode(true), 1));
    expect(dialog.style.transform).toBe('translateY(60px)');

    handlers.onPointerDown({ ...pointer('pointerdown', 300, 5000, targetNode(false), 7), isPrimary: true } as never);

    expect(dialog.releasePointerCapture).toHaveBeenCalledWith(1);
    expect(dialog.style.transform).toBe('');
  });
});
