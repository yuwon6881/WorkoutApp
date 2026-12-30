import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { openingPressRepeat, trackPresses } from './openingPress';

const heard: Record<string, (event: object) => void> = {};
const down = () => heard.pointerdown({ timeStamp: performance.now() });
const press = (event: object) => { down(); heard.click(event); };
const at = (x: number, y: number, pointerType = 'touch') => ({ clientX: x, clientY: y, pointerType }) as unknown as MouseEvent;

beforeAll(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { addEventListener: (type: string, listener: (event: object) => void) => { heard[type] = listener; } });
  trackPresses();
});
afterAll(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('a dialog ignores a quick second press on the spot that opened it, and nothing else', () => {
  press(at(195, 812));
  vi.advanceTimersByTime(80);
  const repeats = openingPressRepeat();
  vi.advanceTimersByTime(200);
  down();
  // A busy phone delivers the click of that press late; it still counts from the finger.
  vi.advanceTimersByTime(300);
  expect(repeats(at(200, 806))).toBe(true);
  expect(repeats(at(300, 812))).toBe(false);
  expect(repeats(at(195, 812, 'mouse'))).toBe(false);
  down();
  expect(repeats(at(195, 812))).toBe(false);
});

it('a dialog that no touch opened answers every press', () => {
  press(at(195, 812));
  vi.advanceTimersByTime(2000);
  expect(openingPressRepeat()(at(195, 812))).toBe(false);
  press(at(195, 812, 'mouse'));
  expect(openingPressRepeat()(at(195, 812))).toBe(false);
});
