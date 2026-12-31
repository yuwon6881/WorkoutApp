import { describe, expect, it } from 'vitest';
import { stepBacks, type Card } from './dialogStack';

/** A bottom sheet on a 390 x 844 phone. */
const sheet = (top: number): Card => ({ top, width: 390, height: 844 - top });
/** A centred dialog in a 1440 x 900 window. */
const centred = (width: number, height: number): Card => ({ top: (900 - height) / 2, width, height });

/** Where a card's top edge ends up, and how wide it is drawn. */
const drawn = (cards: Card[]) => stepBacks(cards).map((step, index) => ({
  top: cards[index].top - (step?.rise ?? 0),
  width: Math.round(cards[index].width * (step?.scale ?? 1))
}));

describe('dialogs open over one another', () => {
  it('leaves a dialog on its own where it is', () => {
    expect(stepBacks([])).toEqual([]);
    expect(stepBacks([sheet(51)])).toEqual([null]);
  });

  it('shows the top edge of each sheet behind, each narrower than the one before it', () => {
    expect(drawn([sheet(51), sheet(51), sheet(51)])).toEqual([
      { top: 51, width: 390 }, { top: 41, width: 366 }, { top: 31, width: 342 }
    ]);
  });

  it('moves nothing whose top already shows, such as the workout under a keypad', () => {
    expect(stepBacks([sheet(405), sheet(51)])).toEqual([null, null]);
    // A third behind it counts from the one that shows, at its own width.
    expect(drawn([sheet(405), sheet(51), sheet(51)])[2]).toEqual({ top: 41, width: 366 });
  });

  it('keeps the size of a dialog wider than the one in front, whose sides show already', () => {
    expect(drawn([centred(460, 700), centred(1040, 600)])).toEqual([{ top: 100, width: 460 }, { top: 90, width: 1040 }]);
  });

  it('brings a dialog narrower than the one in front up at its own size', () => {
    expect(drawn([centred(1040, 810), centred(820, 810)])[1]).toEqual({ top: 35, width: 820 });
  });

  it('moves nothing behind a dialog that fills the window, and keeps the order of what it covers', () => {
    expect(stepBacks([sheet(0), sheet(12)])).toEqual([null, null]);
    expect(drawn([sheet(0), sheet(51), sheet(51)])).toEqual([
      { top: 0, width: 390 }, { top: 51, width: 390 }, { top: 41, width: 366 }
    ]);
  });

  it('never lifts an edge out of the window, however deep the stack', () => {
    const tops = drawn(Array.from({ length: 8 }, () => sheet(51))).map(card => card.top);
    expect(Math.min(...tops)).toBe(6);
    // A dialog that fills the window has no room above it, so nothing moves.
    expect(stepBacks([sheet(0), sheet(0)])).toEqual([null, null]);
  });
});
