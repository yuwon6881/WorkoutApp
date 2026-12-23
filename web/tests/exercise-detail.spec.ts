import { expect, test } from '@playwright/test';
import type { Page, Route } from '@playwright/test';
import type { ExerciseHistoryPage, ExerciseInsight } from '../src/types';
import { signIn } from './signIn';

test.use({ serviceWorkers: 'block' });
test.afterEach(async ({ page }) => { await page.unrouteAll({ behavior: 'ignoreErrors' }); });

// Four years of twice-weekly workouts with a five-month break, ending on a fixed day.
const DAY = 864e5;
const END = Date.UTC(2026, 9, 27);
const days = Array.from({ length: 420 }, (_, index) => ({ index, at: END - index * 3.5 * DAY }))
  .filter(({ at }) => at < Date.UTC(2025, 1, 1) || at > Date.UTC(2025, 6, 1))
  .map(({ index, at }) => ({ date: new Date(at).toISOString().slice(0, 10), loadKg: 120 - Math.floor(index / 14) * 2.5 }));

async function openBench(page: Page, points: (range: string) => typeof days) {
  await signIn(page);
  const reads: string[] = [];
  await page.route('**/api/exercises/*/insight?*', async (route: Route) => {
    const original = await (await route.fetch()).json() as ExerciseInsight;
    const range = new URL(route.request().url()).searchParams.get('range') ?? '3m';
    const last = days[0].date;
    await route.fulfill({ json: { ...original, loadModel: 'external', sessions: days.length, setCount: days.length, totalHistoryRows: days.length,
      estimated1RmKg: 152, estimated1RmDate: last, heaviestKg: 120, heaviestReps: 8, heaviestDate: last, largestSetVolumeKg: 960, largestSetVolumeDate: last,
      largestSessionVolumeKg: 960, largestSessionVolumeDate: last, repPr: 8, repPrDate: last, lastPerformedDate: last, partialVolume: false, repMaxes: [],
      points: points(range).map(day => ({ date: day.date, sessionId: day.date, sessionName: 'Upper', estimated1RmKg: day.loadKg * 1.27, loadKg: day.loadKg,
        volumeKg: day.loadKg * 8, reps: 8, partial: false })).reverse() } satisfies ExerciseInsight });
  });
  await page.route('**/api/exercises/*/history?*', async route => {
    const query = new URL(route.request().url()).searchParams;
    const year = query.get('year'), size = Number(query.get('size')), index = Number(query.get('page'));
    reads.push(`${year ?? 'all'}:${index}:${size}`);
    const matching = days.filter(day => !year || day.date.startsWith(year));
    await route.fulfill({ json: { page: index, size, totalRows: matching.length, years: [2026, 2025, 2024, 2023, 2022],
      rows: matching.slice(index * size, (index + 1) * size).map(day => ({ sessionId: day.date, sessionName: 'Upper', date: day.date, finishedAt: `${day.date}T12:00:00Z`,
        setCount: 1, volumeKg: day.loadKg * 8, partial: false, programName: null,
        sets: [{ id: `set-${day.date}`, weightKg: day.loadKg, reps: 8, durationSeconds: null, rpe: null, rir: null, warmup: false, resistanceMode: 'external' }] })) } as ExerciseHistoryPage });
  });
  await page.goto('/exercises');
  await page.getByRole('textbox', { name: 'Search exercises', exact: true }).fill('bench');
  await page.getByRole('button', { name: 'View Barbell bench press details', exact: true }).first().click();
  return { dialog: page.getByRole('dialog', { name: 'Barbell bench press', exact: true }), reads };
}

test('four years of progress are drawn by date and stay readable', async ({ page }, info) => {
  const { dialog } = await openBench(page, range => range === 'all' ? days : []);
  // Nothing logged lately is one press from the whole record.
  await expect(dialog.getByText('No completed working sets in this range.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Show all time', exact: true }).click();
  await expect(dialog.getByText(`Workout ${days.length} of ${days.length}`, { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Progress range' })).toContainText('All time');
  const chart = dialog.locator('.exercise-chart-svg');
  await expect(chart.locator('text', { hasText: /^2026$/ })).toHaveCount(1);
  const labels = await chart.evaluate(svg => {
    const area = svg.getBoundingClientRect();
    return { area: { left: area.left, right: area.right }, boxes: [...svg.querySelectorAll('text')]
      .filter(label => /^(20\d\d|[A-Z][a-z]{2})$/.test(label.textContent ?? '')).map(label => label.getBoundingClientRect()).map(({ left, right }) => ({ left, right })).sort((a, b) => a.left - b.left) };
  });
  expect(labels.boxes.length).toBeGreaterThanOrEqual(2);
  labels.boxes.forEach((box, index) => {
    expect(box.right).toBeLessThanOrEqual(labels.area.right + 1);
    if (index) expect(box.left, 'date labels keep apart').toBeGreaterThan(labels.boxes[index - 1].right);
  });
  // Hundreds of workouts are one line with only the picked one marked.
  await expect(chart.locator('.exercise-chart-dot')).toHaveCount(1);
  // Sliding along the plot picks the workout under the pointer.
  await dialog.locator('.exercise-chart-canvas').scrollIntoViewIfNeeded();
  const plot = (await dialog.locator('.exercise-chart-canvas').boundingBox())!;
  await page.mouse.move(plot.x + plot.width * 0.3, plot.y + 60);
  await page.mouse.down();
  await expect(dialog.getByText(/, 2023$/).first()).toBeVisible();
  await page.mouse.move(plot.x + plot.width * 0.97, plot.y + 60, { steps: 5 });
  await expect(dialog.getByText(/, 2026$/).first()).toBeVisible();
  await page.mouse.up();
  expect(await dialog.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath('progress-all-time.png') });
});

test('a long history opens at a year, loads in growing pages and is kept between tabs', async ({ page }, info) => {
  const { dialog, reads } = await openBench(page, () => days.slice(0, 20));
  await dialog.getByRole('button', { name: 'History', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'October 2026', exact: true })).toBeVisible();
  await expect(dialog.getByText(`20 of ${days.length} workouts shown`, { exact: true })).toBeVisible();
  const more = dialog.getByRole('button', { name: 'Load more history', exact: true });
  await more.click();
  await expect(dialog.getByText(`40 of ${days.length} workouts shown`, { exact: true })).toBeVisible();
  await more.click();
  await expect(dialog.getByText(`80 of ${days.length} workouts shown`, { exact: true })).toBeVisible();
  await more.click();
  await expect(dialog.getByText(`160 of ${days.length} workouts shown`, { exact: true })).toBeVisible();
  expect(reads).toEqual(['all:0:20', 'all:1:20', 'all:1:40', 'all:1:80']);
  await dialog.getByRole('button', { name: 'Progress', exact: true }).click();
  await dialog.getByRole('button', { name: 'History', exact: true }).click();
  await expect(dialog.getByText(`160 of ${days.length} workouts shown`, { exact: true })).toBeVisible();
  expect(reads).toHaveLength(4);
  await dialog.getByRole('button', { name: 'History year' }).click();
  await page.getByRole('option', { name: '2023', exact: true }).click();
  await expect(dialog.getByRole('heading', { name: 'December 2023', exact: true })).toBeVisible();
  await expect(dialog.getByRole('heading', { name: /2026/ })).toHaveCount(0);
  expect(reads.at(-1)).toBe('2023:0:20');
  // Days fill the width without leaving the dialog, and stop where the screen has room for one.
  const columns = await dialog.locator('.exercise-history-days').first().evaluate(node => getComputedStyle(node).gridTemplateColumns.split(' ').length);
  const width = page.viewportSize()!.width;
  expect(columns).toBe(width < 640 ? 1 : width < 1024 ? 2 : 3);
  expect(await dialog.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: info.outputPath('history-2023.png') });
});
