import { describe, expect, it, vi } from 'vitest';
import type { MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent } from 'react';
import { PickerSheetBackdrop } from './PickerSheetBackdrop';

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react');
  return {
    ...actual,
    useRef: <T>(initial: T) => ({ current: initial })
  };
});

describe('PickerSheetBackdrop', () => {
  it('absorbs pointerdown without dismissing and closes cleanly on click without bubbling', () => {
    const onClose = vi.fn();
    const element = PickerSheetBackdrop({ onClose });
    const props = element.props as {
      className: string;
      onPointerDown: (e: Partial<ReactPointerEvent<HTMLDivElement>>) => void;
      onPointerUp: (e: Partial<ReactPointerEvent<HTMLDivElement>>) => void;
      onMouseDown: (e: Partial<ReactMouseEvent<HTMLDivElement>>) => void;
      onClick: (e: Partial<ReactMouseEvent<HTMLDivElement>>) => void;
    };

    expect(props.className).toBe('picker-sheet-backdrop');

    const node = {} as HTMLDivElement;
    const stopDown = vi.fn();
    props.onPointerDown({ target: node, currentTarget: node, stopPropagation: stopDown });
    expect(stopDown).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    const stopUp = vi.fn();
    props.onPointerUp({ stopPropagation: stopUp });
    expect(stopUp).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    const stopMouse = vi.fn();
    props.onMouseDown({ stopPropagation: stopMouse });
    expect(stopMouse).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();

    const preventClick = vi.fn();
    const stopClick = vi.fn();
    props.onClick({ detail: 1, preventDefault: preventClick, stopPropagation: stopClick });
    expect(preventClick).toHaveBeenCalledTimes(1);
    expect(stopClick).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
