import { describe, expect, it } from 'vitest';
import { splitFigure } from './figures';

describe('splitFigure', () => {
  it.each([
    ['87.5 kg', '87.5', 'kg'],
    ['+15 kg', '+15', 'kg'],
    ['-20 lb', '-20', 'lb'],
    ['80–85 kg', '80–85', 'kg'],
    ['12,480 kg', '12,480', 'kg']
  ])('sets the unit of %s apart from its number', (value, figure, unit) => {
    expect(splitFigure(value)).toEqual({ figure, unit });
  });

  it.each(['Bodyweight', '75%', '40 kg × 8', '—', '60 kg + band'])('leaves %s whole', value => {
    expect(splitFigure(value)).toEqual({ figure: value, unit: null });
  });
});
