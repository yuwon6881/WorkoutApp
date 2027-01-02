import { describe, expect, it } from 'vitest';
import { pulled, PULL_TRIGGER_PX } from './pullToRefresh';

describe('pulled', () => {
  it('follows at half the finger\'s speed and never goes the other way', () => {
    expect(pulled(40)).toBe(20);
    expect(pulled(0)).toBe(0);
    expect(pulled(-30)).toBe(0);
  });

  it('resists more the further it is pulled, without a stop', () => {
    const steps = [120, 160, 240, 400, 900].map(pulled);
    for (let i = 1; i < steps.length; i++) expect(steps[i]).toBeGreaterThan(steps[i - 1]);
    expect(pulled(160) - pulled(140)).toBeLessThan(10);
    expect(pulled(4000)).toBeLessThan(120);
  });

  it('refreshes after a pull a thumb makes without reaching', () => {
    expect(pulled(144)).toBeGreaterThanOrEqual(PULL_TRIGGER_PX);
    expect(pulled(130)).toBeLessThan(PULL_TRIGGER_PX);
  });
});
