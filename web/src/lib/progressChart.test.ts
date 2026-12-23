import { describe, expect, it } from 'vitest';
import { chartScale, datePositions, dateTicks, downsampleChartPoints, nearestPointIndex, tickLabel, type ChartPoint } from './progressChart';

describe('chartScale', () => {
  it('centers a single value on the middle gridline', () => {
    const scale = chartScale([8]);
    expect(scale.ticks).toHaveLength(3);
    expect(scale.ticks[1]).toBe(8);
    expect(scale.min).toBeLessThan(8);
    expect(scale.max).toBeGreaterThan(8);
  });

  it('frames a varied series with round ticks', () => {
    const scale = chartScale([62.5, 70, 77.5]);
    expect(scale.min).toBeLessThanOrEqual(62.5);
    expect(scale.max).toBeGreaterThanOrEqual(77.5);
    for (const tick of scale.ticks) expect(tick % 5).toBe(0);
  });

  it('never drops below zero for non-negative values', () => {
    expect(chartScale([0]).min).toBe(0);
    expect(chartScale([0.5, 1]).min).toBeGreaterThanOrEqual(0);
  });
});

describe('point picking', () => {
  it('centers one day and places several by date, so a break shows as a gap', () => {
    expect(datePositions(['2026-10-01'], 40, 600)).toEqual([320]);
    expect(datePositions(['2026-10-01', '2026-10-01'], 40, 600)).toEqual([320, 320]);
    expect(datePositions(['2026-10-01', '2026-10-02', '2026-10-11'], 0, 100)).toEqual([0, 10, 100]);
  });

  it('selects the dot nearest the pointer, including the edge dots', () => {
    const positions = [40, 240, 440, 640];
    expect(nearestPointIndex(positions, 0)).toBe(0);
    expect(nearestPointIndex(positions, 250)).toBe(1);
    expect(nearestPointIndex(positions, 460)).toBe(2);
    expect(nearestPointIndex(positions, 700)).toBe(3);
  });
});

describe('dateTicks', () => {
  const labels = (first: string, last: string, most: number) => dateTicks([first, last], 0, 600, most).map(tick => tick.label);

  it('names days over a few weeks and ends on the latest workout', () => {
    expect(labels('2026-10-20', '2026-10-27', 4)).toEqual(['Oct 21', 'Oct 24', 'Oct 27']);
    expect(labels('2026-10-27', '2026-10-27', 4)).toEqual(['Oct 27, 2026']);
  });

  it('names months, and the year where one starts', () => {
    expect(labels('2025-10-20', '2026-02-10', 5)).toEqual(['Nov', 'Dec', '2026', 'Feb']);
    expect(labels('2024-03-10', '2026-12-10', 4)).toEqual(['2025', '2026']);
  });

  it('never gives more labels than fit', () => {
    for (const last of ['2026-02-01', '2026-06-01', '2027-06-01', '2031-01-01', '2056-01-01'])
      for (const most of [2, 3, 5, 8]) expect(labels('2026-01-01', last, most).length).toBeLessThanOrEqual(most);
  });
});

describe('tickLabel', () => {
  it('keeps short labels', () => {
    expect(tickLabel(8)).toBe('8');
    expect(tickLabel(62.5)).toBe('62.5');
    expect(tickLabel(12500)).toBe('12.5k');
  });
});

describe('downsampleChartPoints', () => {
  const makePoints = (count: number): ChartPoint[] =>
    Array.from({ length: count }, (_, i) => ({
      key: `k-${i}`,
      day: '2026-01-01',
      date: `Date ${i}`,
      value: 60 + Math.sin(i / 10) * 20 + (i === 500 ? 120 : 0) // noticeable peak at index 500
    }));

  it('leaves points untouched when within the maxPoints limit', () => {
    const points = makePoints(40);
    expect(downsampleChartPoints(points, 80)).toBe(points);
  });

  it('downsamples large histories (e.g. 2000 points) to at most maxPoints', () => {
    const points = makePoints(2000);
    const downsampled = downsampleChartPoints(points, 80);
    expect(downsampled).toHaveLength(80);
    expect(downsampled[0].key).toBe(points[0].key);
    expect(downsampled[downsampled.length - 1].key).toBe(points[points.length - 1].key);
  });

  it('preserves the selected key point even across 2000 points', () => {
    const points = makePoints(2000);
    const targetKey = 'k-1234';
    const downsampled = downsampleChartPoints(points, 80, targetKey);
    expect(downsampled.some(p => p.key === targetKey)).toBe(true);
  });

  it('preserves significant peaks in the series', () => {
    const points = makePoints(2000); // index 500 has value 120
    const downsampled = downsampleChartPoints(points, 80);
    expect(downsampled.some(p => p.key === 'k-500')).toBe(true);
  });
});
