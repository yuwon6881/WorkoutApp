import { expect, test } from '@playwright/test';
import type { Locator, Page } from '@playwright/test';
import { join } from 'node:path';
import { signIn as auth } from './signIn';
import { chooseTheme, openSettings, openSettingsSection } from './settingsMenu';
import type { Exercise, ExerciseInsight, MuscleBalanceView, ShellBootstrap } from '../src/types';

// Geometry checks use reduced motion so the swipe discovery animation cannot shift controls.
test.use({ reducedMotion: 'reduce' });

const USER = 'e2e-responsive';
const screenshotsDirectory = process.env.WORKOUT_TEST_SCREENSHOTS || 'artifacts';

async function checkLayout(page: Page, label: string) {
  // Comparing against innerWidth is not enough: when content overflows, the mobile layout
  // viewport grows to match it, so an overflowing page still reports scrollWidth === innerWidth.
  // The visual viewport is the width the device actually has.
  const fit = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth,
    visualWidth: Math.round(visualViewport!.width)
  }));
  // The real signal is whether anything sticks out past the width the device actually has.
  // Comparing scrollWidth to innerWidth alone cannot see this: when content overflows, the mobile
  // layout viewport grows to match it, so an overflowing page still reports them as equal.
  const culprits = await page.evaluate((limit: number) => {
    const insideHorizontalScroller = (element: Element) => {
      for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && ancestor.scrollWidth > ancestor.clientWidth) return true;
      }
      return false;
    };
    const insideVisuallyHiddenContent = (element: Element) => {
      for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        const box = ancestor.getBoundingClientRect();
        if (style.position === 'absolute' && box.width <= 1 && box.height <= 1
          && (style.clip !== 'auto' || style.clipPath !== 'none')) return true;
      }
      return false;
    };
    return [...document.querySelectorAll('*')]
    .filter(el => {
      const box = el.getBoundingClientRect();
      return box.right > limit + 1 && getComputedStyle(el).position !== 'fixed'
        && !insideHorizontalScroller(el) && !insideVisuallyHiddenContent(el);
    })
    .map(el => {
      const box = el.getBoundingClientRect();
      return { sel: `${el.tagName}.${String(el.className).slice(0, 34)}`, text: el.textContent?.trim().slice(0, 80), left: Math.round(box.left), right: Math.round(box.right), pos: getComputedStyle(el).position };
    })
    .sort((a, b) => b.right - a.right || b.left - a.left)
    .slice(0, 8);
  }, fit.visualWidth);
  expect(culprits, `${label}: these elements overflow the viewport (${JSON.stringify(fit)})`).toEqual([]);
  expect(fit.scrollWidth, `${label}: page must fit its layout viewport (${JSON.stringify(fit)})`).toBeLessThanOrEqual(fit.innerWidth + 1);
  for (const dialog of await page.getByRole('dialog').all()) {
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth), `${label}: dialog must fit`).toBe(true);
  }
  const overflow = await page.evaluate(() => {
    const dialog = [...document.querySelectorAll('dialog[open]')].at(-1);
    const scope = dialog || document.querySelector('main')!;
    const insideHorizontalScroller = (element: Element) => {
      for (let ancestor = element.parentElement; ancestor; ancestor = ancestor.parentElement) {
        const style = getComputedStyle(ancestor);
        if ((style.overflowX === 'auto' || style.overflowX === 'scroll') && ancestor.scrollWidth > ancestor.clientWidth) return true;
      }
      return false;
    };
    return [...scope.querySelectorAll('input,select,textarea,button,h1,h2,h3')].filter(el => {
      const box = el.getBoundingClientRect();
      return box.width && box.height && !insideHorizontalScroller(el) && (box.left < -1 || box.right > innerWidth + 1);
    }).map(el => el.getAttribute('aria-label') || el.textContent?.slice(0, 70));
  });
  expect(overflow, `${label}: controls and headings stay onscreen`).toEqual([]);
  const smallTargets = await page.evaluate(() => {
    const scope = [...document.querySelectorAll('dialog[open]')].at(-1) || document;
    const minimum = innerWidth < 1024 ? 44 : 36;
    // Role-only controls count too. Body-map muscle shapes are excluded because the muscle list
    // beside the figure is the full-size way to pick the same muscle. Dropdown menu items use compact
    // height across viewports.
    const controls = 'button,input:not([hidden]),select,textarea,summary,[role=button]:not(svg *),[role=option],[role=tab],a.brand';
    return [...scope.querySelectorAll(controls)].filter(el => {
      // A wrapped radio's whole label selects it; measure that actual target, not its small dot.
      const target = el instanceof HTMLInputElement && el.type === 'radio' && el.labels?.length
        ? el.labels[0] : el;
      const box = target.getBoundingClientRect();
      const isDropdownItem = Boolean(target.matches?.('.ui-menu-item, [role=menuitem]') || target.closest?.('.ui-menu-dropdown, [role=menu]'));
      // A calendar day (the week strip or the month sheet) keeps its full height but narrows with a phone-width card, so the whole week
      // shows without scrolling; the overview check holds it to its own floor.
      const isCalendarDay = Boolean(target.matches?.('.calendar-day-cell, .calendar-sheet-day'));
      const minHeight = isDropdownItem ? 32 : minimum;
      const minWidth = isDropdownItem || isCalendarDay ? 32 : minimum;
      return box.width > 0 && box.height > 0 && (box.width < minWidth - 1 || box.height < minHeight - 1);
    }).map(el => el.getAttribute('aria-label') || el.textContent?.slice(0, 70));
  });
  expect(smallTargets, `${label}: controls have usable touch targets`).toEqual([]);
  if (page.viewportSize()!.width < 640) {
    const overlappingHeaders = await page.locator('.prescription-context-row:visible').evaluateAll(contexts => contexts.some(context => {
      const title = context.previousElementSibling;
      return title && title.getBoundingClientRect().bottom > context.getBoundingClientRect().top + 1;
    }));
    expect(overlappingHeaders, `${label}: exercise title stays above its context controls`).toBe(false);
  }
  const clippedPrescriptions = await page.locator('.set-grid-row:visible').evaluateAll(rows => rows.flatMap(row => {
    const bounds = row.getBoundingClientRect();
    return [...row.querySelectorAll('input, button')].filter(field => {
      const box = field.getBoundingClientRect();
      return box.width > 0 && (box.left < bounds.left - 1 || box.right > bounds.right + 1);
    }).map(field => field.getAttribute('aria-label'));
  }));
  expect(clippedPrescriptions, `${label}: prescription fields fit their own rows`).toEqual([]);


  const smallText = await page.evaluate(() => [...document.querySelectorAll('body *')].filter(el => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return box.width > 0 && box.height > 0 && style.display !== 'none' && style.visibility !== 'hidden'
      && el.textContent?.trim() && !['SCRIPT', 'STYLE', 'SVG', 'PATH'].includes(el.tagName)
      && Number.parseFloat(style.fontSize) < 14
      // The phone dock's captions repeat their icons and sit below the minimum by design.
      && !el.classList.contains('bottom-nav-label');
  }).map(el => {
    const visibleText = el.textContent?.trim() || '';
    return { tag: el.tagName, className: String(el.className).slice(0, 40), text: visibleText.slice(0, 40), size: getComputedStyle(el).fontSize };
  }));
  expect(smallText, `${label}: visible interface text is at least 14px`).toEqual([]);

  const clippedText = await page.evaluate(() => [...document.querySelectorAll('h1,h2,h3,p,button,a,label,summary,span,small')].filter(el => {
    const box = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    return box.width > 0 && box.height > 0 && el.textContent?.trim() && !el.closest('[aria-hidden="true"]')
      // Compact day summaries and program names deliberately abbreviate names; the full name is retained in the
      // tooltip and the day dialog. Other interface text must still fit without clipping.
      && !(el.matches('.pdl-preview-name[title], .exercise-history-program[title], .hero-program-pill[title], .program-week-card-name[title]')
        && el.getAttribute('title') === el.textContent.trim() && style.textOverflow === 'ellipsis')
      && !(style.position === 'absolute' && box.width <= 1 && box.height <= 1
        && (style.clip !== 'auto' || style.clipPath !== 'none'))
      && (style.overflowX === 'hidden' || style.overflowY === 'hidden' || style.textOverflow === 'ellipsis')
      && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1);
  }).map(el => ({ tag: el.tagName, className: String(el.className).slice(0, 40), text: el.textContent?.trim().slice(0, 60) })));
  expect(clippedText, `${label}: visible text is not clipped`).toEqual([]);

  const passiveButtons = await page.evaluate(() => [...document.querySelectorAll('.routine-row-static')]
    .filter(row => row.tagName === 'BUTTON').map(row => row.textContent?.trim().slice(0, 60)));
  expect(passiveButtons, `${label}: passive workout rows are not controls`).toEqual([]);
}

/// Everything that starts a workout or a program lives behind one New menu.
async function openNewMenu(page: Page, item: string) {
  await page.getByRole('button', { name: 'New', exact: true }).filter({ visible: true }).first().click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

async function navigate(page: Page, name: string) {
  await page.getByRole('button', { name, exact: true }).filter({ visible: true }).first().click();
}

const signIn = (page: Page) => auth(page, USER);

test.afterEach(async ({ page }) => {
  // Some responsive cases transform API responses; ignore requests still in their route
  // callbacks when the page closes so they cannot fail the following case during teardown.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

for (const theme of ['dark', 'light']) {
  test(`exercise library search stays usable on mobile in ${theme} theme`, { tag: `@${theme}` }, async ({ page }) => {
    test.skip(page.viewportSize()!.width >= 640, 'Search pins only in the compact layout');
    await signIn(page);
    await chooseTheme(page, theme);
    await page.route('**/api/exercises', async route => {
      const response = await route.fetch();
      const catalog = await response.json() as Exercise[];
      const sample = catalog.find(exercise => exercise.slug === 'bench-press')!;
      const extras = Array.from({ length: 12 }, (_, index) => ({
        ...sample, id: `fixture-${index}`, name: `Extra exercise ${index}`, aliases: [],
        secondaryMuscles: index % 2 ? ['Triceps', 'Shoulders'] : []
      }));
      await route.fulfill({ json: [...catalog, ...extras] });
    });
    await page.goto('/exercises');
    const search = page.getByRole('textbox', { name: 'Search exercises' });
    const grid = page.getByRole('region', { name: 'Free Weights exercises' });
    const cards = grid.getByRole('button', { name: /^View Extra exercise/ });
    await expect(cards).toHaveCount(12);
    // Cards size to their content, so a one-pill card carries no empty space under it; only the width is shared.
    const widths = await cards.evaluateAll(elements => elements.map(card => card.clientWidth));
    expect(widths.every(width => width === widths[0])).toBe(true);
    await cards.nth(8).scrollIntoViewIfNeeded();
    const topbar = await page.locator('header.topbar').boundingBox();
    const field = await search.boundingBox();
    expect(Math.abs(field!.y - topbar!.y - topbar!.height)).toBeLessThan(12);
    await search.tap();
    await expect(search).toBeFocused();
    await search.fill('bench');
    await expect(page.getByRole('button', { name: 'View Barbell bench press details' })).toBeInViewport();
    await expect(cards).toHaveCount(0);
  });

  test(`populated exercise progress in ${theme} theme`, { tag: `@${theme}` }, async ({ page }, info) => {
    await signIn(page);
    await chooseTheme(page, theme);
    await page.route('**/api/exercises/*/insight?*', async route => {
      const response = await route.fetch();
      const original = await response.json() as ExerciseInsight;
      const date = '2026-10-27';
      const fixture: ExerciseInsight = {
        ...original, loadModel: 'external', sessions: 3, setCount: 7, totalHistoryRows: 3,
        estimated1RmKg: 120, estimated1RmDate: date, heaviestKg: 100, heaviestReps: 8, heaviestDate: date,
        largestSetVolumeKg: 800, largestSetVolumeDate: date, largestSessionVolumeKg: 2400,
        largestSessionVolumeDate: date, repPr: 10, repPrDate: date, lastPerformedDate: date,
        externalLoadPrKg: 100, addedLoadPrKg: null, assistanceReductionPrKg: null, systemLoadPrKg: null,
        partialVolume: true, points: [
          { date: '2026-10-20', sessionId: 'one', sessionName: 'First', estimated1RmKg: 110, loadKg: 90, volumeKg: 2160, reps: 8, partial: false, rir: '1' },
          { date: '2026-10-24', sessionId: 'gap', sessionName: 'Second', estimated1RmKg: null, loadKg: 55, volumeKg: 1650, reps: 10, partial: false, rir: '3' },
          { date, sessionId: 'three', sessionName: 'Third', estimated1RmKg: 120, loadKg: 100, volumeKg: 2400, reps: 8, partial: true, rir: '2' }
        ],
        repMaxes: [
          { reps: 5, loadKg: 102.5, actualReps: 5, rir: '2', date },
          { reps: 8, loadKg: 100, actualReps: 8, rir: '1', date: '2026-10-20' }
        ]
      };
      if (new URL(route.request().url()).searchParams.get('range') === '1m') fixture.points.shift();
      await route.fulfill({ json: fixture });
    });
    await navigate(page, 'Exercises');
    await page.getByRole('textbox', { name: 'Search exercises' }).fill('bench');
    await page.getByRole('button', { name: 'View Barbell bench press details' }).first().click();
    const detail = page.getByRole('dialog', { name: 'Barbell bench press', exact: true });
    await expect(detail.locator('.detail-record-grid .stat-card')).toHaveCount(7);
    // What it works leads the page on every tab, and neither the body nor its names run into each other.
    const works = detail.getByRole('region', { name: 'Muscles worked', exact: true });
    await expect(works.locator('.exercise-hero-main dd')).toHaveText(['Chest']);
    const [body, names] = await Promise.all([works.locator('.workout-figure').boundingBox(), works.locator('.exercise-hero-muscles').boundingBox()]);
    expect(body!.x + body!.width, 'the names stand clear of the body').toBeLessThanOrEqual(names!.x);
    // Per-session sets live in the History tab; Progress keeps the chart and records only.
    await expect(detail.getByRole('table', { name: 'Exercise progress table' })).toHaveCount(0);
    await expect(detail).not.toContainText('External load PR');
    await expect(detail).toContainText('Volume is partial');
    const fits = await detail.locator('.detail-record-grid .stat-card').evaluateAll(elements => elements.every(element => {
      const bounds = element.getBoundingClientRect();
      return [...element.querySelectorAll('span, strong, small')].every(child => {
        const box = child.getBoundingClientRect();
        return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
      });
    }));
    expect(fits, 'record text fits its tile').toBe(true);
    // Tiles side by side keep their values on one line across the row, whatever their labels do.
    const valueTops = await detail.locator('.detail-record-grid .stat-card > strong')
      .evaluateAll(values => values.map(value => Math.round(value.getBoundingClientRect().top)));
    const cardTops = await detail.locator('.detail-record-grid .stat-card')
      .evaluateAll(cards => cards.map(card => Math.round(card.getBoundingClientRect().top)));
    cardTops.forEach((top, index) => cardTops.forEach((other, peer) => {
      if (peer > index && Math.abs(top - other) < 2) expect(Math.abs(valueTops[index] - valueTops[peer]), 'record values level across a row').toBeLessThan(2);
    }));
    const chart = detail.getByRole('slider', { name: /Estimated 1RM progress/ });
    const previous = detail.getByRole('button', { name: 'Previous workout' });
    const next = detail.getByRole('button', { name: 'Next workout' });
    if (page.viewportSize()!.width < 640) {
      await chart.scrollIntoViewIfNeeded();
      await chart.focus();
      await expect(chart).toHaveAttribute('aria-valuetext', 'Oct 27, 2026: 120 kg');
      const plotY = (await chart.boundingBox())!.y;
      await chart.press('ArrowLeft');
      await expect(chart).toHaveAttribute('aria-valuetext', 'Oct 24, 2026: No 1RM estimate');
      expect((await chart.boundingBox())!.y).toBeCloseTo(plotY, 0);
      await next.click();
      // The estimated rep maxes: one row for each of 1, 3, 5, 8 and 10 reps, all the same size.
      const repMaxRows = await detail.getByRole('region', { name: 'Estimated rep maxes' }).locator('.rep-max-entry')
        .evaluateAll(elements => elements.map(row => [row.getBoundingClientRect().width, row.getBoundingClientRect().height]));
      expect(repMaxRows).toHaveLength(5);
      expect(repMaxRows.every(([width, height]) => width === repMaxRows[0][0] && height === repMaxRows[0][1])).toBe(true);
      const cardWidths = await detail.locator('.detail-record-grid .stat-card').evaluateAll(cards => cards.map(card => card.getBoundingClientRect().width));
      expect(Math.max(...cardWidths.slice(0, 6)) - Math.min(...cardWidths.slice(0, 6)), 'the first six record tiles share two equal columns').toBeLessThan(2);
      expect(cardWidths[6], 'the last tile fills the final row').toBeGreaterThan(cardWidths[0] * 1.9);
    }
    await expect(next).toHaveAttribute('aria-disabled', 'true');
    await previous.click();
    await expect(detail.getByText('Workout 2 of 3')).toBeVisible();
    await expect(detail.getByText('No 1RM estimate', { exact: true })).toBeVisible();
    await expect(detail.getByText('55 kg × 10 reps · 3 reps in reserve', { exact: true })).toBeVisible();
    await expect(detail.getByText(/13 reps for the estimate, above the 12-rep limit/)).toBeVisible();
    await detail.getByRole('button', { name: 'View volume' }).click();
    await expect(detail.getByRole('slider', { name: /Session volume progress/ }))
      .toHaveAttribute('aria-valuetext', 'Oct 24, 2026: 1,650 kg');
    await detail.getByRole('button', { name: 'Progress metric' }).click();
    await page.getByRole('option', { name: 'Estimated 1RM', exact: true }).click();
    await detail.getByRole('button', { name: 'Progress range' }).click();
    await page.getByRole('option', { name: 'Last month', exact: true }).click();
    await expect(chart).toHaveCount(0);
    await expect(detail.getByText('Only value in this range: 120 kg · Oct 27, 2026')).toBeVisible();
    await expect(previous).toHaveAttribute('aria-disabled', 'true');
    await next.click();
    await expect(detail.locator('.exercise-chart-value strong')).toHaveText('120 kg');
    await expect(detail.getByText('Workout 2 of 2')).toBeVisible();
    await checkLayout(page, 'populated exercise progress');
    await detail.locator('.detail-record-grid').scrollIntoViewIfNeeded();
    await page.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, 'responsive', `${info.project.name}-${theme}-exercise-progress-records.png`) });
    if (page.viewportSize()!.width < 640) {
      await detail.locator('.detail-record-grid .stat-card').first().evaluate(card => card.remove());
      const widths = await detail.locator('.detail-record-grid .stat-card').evaluateAll(cards => cards.map(card => card.getBoundingClientRect().width));
      expect(Math.max(...widths) - Math.min(...widths), 'six record tiles stay in equal columns').toBeLessThan(2);
    }
  });

  test(`active supersets stay joined in ${theme} theme`, { tag: `@${theme}` }, async ({ page }, info) => {
    await signIn(page);
    await chooseTheme(page, theme);

    const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
    const catalog: Exercise[] = await (await page.request.get('/api/exercises')).json();
    const exercises = ['Barbell bench press', 'Seated cable row'].map((name, index) => {
      const exercise = catalog.find(item => item.name === name);
      if (!exercise) throw new Error(`Missing fixture exercise ${name}`);
      return {
        exerciseId: exercise.id,
        sourceName: exercise.name,
        sequenceGroup: `A${index + 1}`,
        sets: [{ repMin: 8, repMax: 10, targetRpe: 8 }]
      };
    });
    const name = `Superset layout ${info.project.name} ${theme}`;
    const template = await page.request.post('/api/templates', { headers, data: { name, exercises } });
    expect(template.ok(), await template.text()).toBeTruthy();
    const { id: templateId } = await template.json();
    let sessionId: string | undefined;
    try {
      const started = await page.request.post('/api/workouts', { headers, data: { templateId } });
      expect(started.ok(), await started.text()).toBeTruthy();
      sessionId = (await started.json()).id;
      await page.reload();

      const logger = page.getByRole('dialog', { name, exact: true });
      const strip = logger.getByRole('tablist');
      const first = strip.getByRole('tab', { name: /superset A1 of 2/ });
      const second = strip.getByRole('tab', { name: /superset A2 of 2/ });
      await expect(first.getByText('A1', { exact: true })).toBeVisible();
      await expect(second.getByText('A2', { exact: true })).toBeVisible();
      await expect(first).toHaveAttribute('aria-selected', 'true');
      const [firstBox, secondBox] = await Promise.all([first.boundingBox(), second.boundingBox()]);
      expect(firstBox!.x + firstBox!.width).toBeCloseTo(secondBox!.x);
      expect(firstBox!.height).toBeGreaterThanOrEqual(44);
      await expect(strip.getByRole('button', { name: 'Add another exercise to this workout' })).toBeInViewport({ ratio: 0.98 });
      await expect(first).toHaveCSS('border-top-right-radius', '0px');
      await expect(second).toHaveCSS('border-top-left-radius', '0px');
      await expect(first).toHaveCSS('background-image', 'none');
      await expect(first).toHaveCSS('box-shadow', 'none');
      await second.click();
      await expect(second).toHaveAttribute('aria-selected', 'true');
      await expect(second).toHaveCSS('box-shadow', 'none');
      const partner = logger.getByRole('button', { name: 'Edit superset A. With Barbell bench press', exact: true });
      await expect(partner).toBeInViewport({ ratio: 1 });
      await expect(partner.getByText('With Barbell bench press', { exact: true })).toBeVisible();
      const partnerBox = await partner.boundingBox();
      expect(partnerBox!.height).toBeGreaterThanOrEqual(44);
      await checkLayout(page, 'active superset');
      await strip.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, 'responsive', `${info.project.name}-${theme}-active-superset.png`) });
      await logger.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, 'responsive', `${info.project.name}-${theme}-superset-logger.png`) });

      await strip.getByRole('button', { name: 'Add another exercise to this workout' }).click();
      const exercisePicker = page.getByRole('dialog', { name: 'Add an exercise', exact: true });
      await exercisePicker.getByRole('textbox', { name: 'Search exercises' }).fill('squat');
      await exercisePicker.getByRole('button', { name: 'Add Barbell back squat', exact: true }).click();
      await expect(strip.getByRole('tab', { name: /^Barbell back squat/ })).toHaveAttribute('aria-selected', 'true');
      await second.click();
      await partner.click();
      const editor = page.getByRole('dialog', { name: 'Superset · Seated cable row', exact: true });
      const currentPartners = editor.getByRole('list', { name: 'Current partners' });
      await expect(currentPartners.getByRole('listitem')).toHaveText('Barbell bench press');
      await expect(currentPartners.getByRole('button')).toHaveCount(0);
      const choices = editor.getByRole('list', { name: 'Add a partner' });
      await expect(choices.getByRole('button')).toHaveText('Barbell back squat');
      await expect(editor.getByRole('button', { name: 'Unlink superset', exact: true })).toBeVisible();
      await checkLayout(page, 'superset partner picker');
      await editor.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, 'responsive', `${info.project.name}-${theme}-superset-picker.png`) });
      await editor.getByRole('button', { name: 'Close dialog', exact: true }).click();
      await expect(partner).toBeFocused();
      await partner.click();
      await choices.getByRole('button', { name: 'Link Barbell back squat', exact: true }).click();
      const updatedPartner = logger.getByRole('button', { name: 'Edit superset A. With Barbell bench press, Barbell back squat', exact: true });
      await expect(updatedPartner).toBeVisible();
      await updatedPartner.click();
      await editor.getByRole('button', { name: 'Unlink superset', exact: true }).click();
      await expect(updatedPartner).toBeHidden();
      await expect(logger.getByRole('button', { name: 'Actions for Seated cable row', exact: true })).toBeFocused();
    } finally {
      if (sessionId) await page.request.post(`/api/workouts/${sessionId}/discard`, { headers });
      await page.request.delete(`/api/templates/${templateId}`, { headers });
    }
  });

  test(`active logger layout in ${theme} theme`, { tag: `@${theme}` }, async ({ page }, info) => {
    await signIn(page);
    await page.evaluate(async () => {
      const headers = { 'X-Workout-Request': '1' };
      const response = await fetch('/api/workouts/active', { headers });
      const active = await response.json();
      if (active) await fetch(`/api/workouts/${active.id}/discard`, { method: 'POST', headers });
      await new Promise(resolve => {
        const request = indexedDB.deleteDatabase('workout-recovery');
        request.onsuccess = request.onerror = request.onblocked = resolve;
      });
    });
    const widths = [320, 390, 640, 768, 1024, 1440, 1920];
    const width = Number(info.project.name.match(/\d+/)?.[0] ?? 320);
    const summaries = [
      { mode: 'normal', goal: 'gain', rate: null, label: 'Gain goal · Normal progression', reason: 'Targets follow your recorded reps and effort.' },
      { mode: 'conservative', goal: 'lose', rate: 0.5, label: 'Loss goal · Conservative progression', reason: 'Your loss rate is 0.50% a week. Weight goes up after you reach the top of the range twice.' },
      { mode: 'preservation', goal: 'lose', rate: 0.9, label: 'Loss goal · Preservation progression', reason: 'Your loss rate is 0.90% a week. You repeat each new rep once before adding another' }
    ] as const;
    const summary = summaries[(Math.max(0, widths.indexOf(width)) + (theme === 'light' ? 1 : 0)) % summaries.length];
    const applySummaryFixture = (session: Record<string, unknown>) => {
      if (session.active !== true) return session;
      session.nutritionContext = {
        subject: 'responsive-fixture', revision: 1, timeZone: 'UTC', effectiveGoal: summary.goal,
        phaseComplete: false, targetRatePercent: summary.rate, observedLossRatePercent: null,
        observedWindowDays: null, scaleWeightKg: null, scaleWeightDate: null, trendWeightKg: null,
        trendWeightDate: null, retrievedAt: session.startedAt, confirmed: true, cached: false, error: null
      };
      return session;
    };
    await page.route('**/api/**', async route => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname !== '/api/bootstrap/launch' && !pathname.startsWith('/api/workouts')) return route.continue();
      const response = await route.fetch();
      if (!response.ok || !response.headers()['content-type']?.includes('application/json'))
        return route.fulfill({ response });
      const payload = await response.json() as Record<string, unknown>;
      const headers = { ...response.headers() };
      delete headers['content-length'];
      delete headers['content-encoding'];
      if (pathname === '/api/bootstrap/launch') {
        if (typeof payload.activeWorkout === 'object' && payload.activeWorkout !== null)
          payload.activeWorkout = applySummaryFixture(payload.activeWorkout as Record<string, unknown>);
        return route.fulfill({ status: response.status(), headers, json: payload });
      }
      return route.fulfill({ status: response.status(), headers, json: applySummaryFixture(payload) });
    });
    await page.reload();
    await chooseTheme(page, theme);
    await navigate(page, 'Workouts');
    await page.evaluate(async () => {
      const response = await fetch('/api/workouts', {
        method: 'POST', headers: { 'X-Workout-Request': '1', 'content-type': 'application/json' },
        body: JSON.stringify({ templateId: null, name: 'Active layout check' })
      });
      if (!response.ok) throw new Error(await response.text());
    });
    await page.reload();
    const logger = page.getByRole('dialog', { name: 'Active layout check', exact: true });
    await logger.getByRole('button', { name: 'Add another exercise to this workout' }).click();
    const picker = page.getByRole('dialog', { name: 'Add an exercise', exact: true });
    await picker.getByRole('textbox', { name: 'Search exercises' }).fill('bench');
    await picker.getByRole('button', { name: 'Add Barbell bench press', exact: true }).click();
    await expect(picker).toBeHidden();
    await expect(logger.getByRole('heading', { name: 'Barbell bench press', exact: true })).toBeVisible();
    await expect.poll(() => page.evaluate(() => window.history.state?.overlayDepth ?? 0)).toBe(1);
    await page.reload();
    const activeLogger = page.getByRole('dialog', { name: 'Active layout check', exact: true });
    await expect(activeLogger).toBeVisible();
    await expect(activeLogger.getByRole('heading', { name: 'Barbell bench press', exact: true })).toBeVisible();
    const restLabel = page.locator('.workout-exercise-rest');
    await expect(restLabel).toBeVisible();
    await activeLogger.getByRole('button', { name: 'Edit rest timer for Barbell bench press', exact: true }).click();
    const restDialog = page.getByRole('dialog', { name: 'Barbell bench press rest timer', exact: true });
    for (const option of ['30s', 'No rest', '4m']) {
      const choice = restDialog.getByRole('group', { name: 'Rest duration' }).getByRole('button', { name: option, exact: true });
      await choice.click();
      await expect(choice).toHaveAttribute('aria-pressed', 'true');
      await expect(restLabel).toHaveText(option === 'No rest' ? option : `Rest ${option}`);
    }
    // Every usual length is on screen whole, at every width.
    expect(await restDialog.locator('.rest-presets > button').evaluateAll(cells => cells.filter(cell => cell.scrollWidth > cell.clientWidth).length)).toBe(0);
    await checkLayout(page, 'rest timer dialog');
    await restDialog.getByRole('button', { name: 'Done', exact: true }).click();
    await expect(restLabel).toBeVisible();
    await checkLayout(page, 'workout rest label');
    // The figures behind the workout no longer take a row between sets; they open from the options menu.
    await expect(activeLogger.locator('.workout-summary')).toHaveCount(0);
    const workoutOptions = activeLogger.getByRole('button', { name: 'Workout options', exact: true });
    await workoutOptions.click();
    const workoutMenu = page.getByRole('menu', { name: 'Workout options', exact: true });
    await expect(workoutMenu).toBeVisible();
    if ((page.viewportSize()?.width ?? 0) >= 640) {
      const [triggerBox, menuBox] = await Promise.all([workoutOptions.boundingBox(), workoutMenu.boundingBox()]);
      expect(triggerBox && menuBox).toBeTruthy();
      expect(Math.abs(menuBox!.y - (triggerBox!.y + triggerBox!.height))).toBeLessThanOrEqual(12);
      expect(Math.abs((menuBox!.x + menuBox!.width) - (triggerBox!.x + triggerBox!.width))).toBeLessThanOrEqual(12);
    }
    await page.getByRole('menuitem', { name: 'Workout details', exact: true }).click();
    const details = page.getByRole('dialog', { name: 'Workout details', exact: true });
    await expect(details).toContainText(summary.label);
    await expect(details).toContainText(summary.reason);
    await checkLayout(page, 'workout details');
    await page.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, 'responsive', `${info.project.name}-${theme}-workout-details.png`) });
    await page.keyboard.press('Escape');
    await expect(details).toBeHidden();
    await expect(logger.getByRole('button', { name: 'Targets', exact: true })).toHaveCount(0);
    await logger.getByRole('button', { name: 'Actions for Barbell bench press', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Swap exercise', exact: true }).click();
    const swap = page.getByRole('dialog', { name: 'Swap Barbell bench press', exact: true });
    await checkLayout(page, 'workout swap');
    await page.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, 'responsive', `${info.project.name}-${theme}-swap.png`) });
    await page.keyboard.press('Escape');
    await logger.getByRole('button', { name: 'Pause workout', exact: true }).click();
    await expect(logger.locator('.workout-active-exercise')).toBeVisible();
    // A paused workout stays editable; only logging a new set is held until it resumes.
    await expect(logger.locator('.workout-swipe-surface')).not.toHaveAttribute('inert', '');
    await expect(logger.getByRole('button', { name: /\(workout paused\)$/ }).first()).toBeVisible();
    await logger.getByRole('button', { name: 'Resume workout', exact: true }).click();
    await expect(logger.getByRole('button', { name: /\(workout paused\)$/ })).toHaveCount(0);
    await logger.getByRole('button', { name: 'Add set', exact: true }).click();
    const repsInput = logger.getByRole('spinbutton', { name: 'Barbell bench press set 1 reps', exact: true });
    await logger.getByRole('spinbutton', { name: 'Barbell bench press set 1 weight', exact: true }).fill('60');
    await repsInput.click();
    const entry = page.getByRole('dialog', { name: 'Reps & RIR', exact: true });
    await expect(entry).toBeVisible();
    await checkLayout(page, 'reps and RIR keypad');
    await page.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, 'responsive', `${info.project.name}-${theme}-reps-rir-keypad.png`) });
    await entry.getByRole('button', { name: '8', exact: true }).click();
    // Choosing the effort saves the typed reps with it and closes the sheet.
    await entry.getByRole('radio', { name: '2 RIR, 2 reps in reserve', exact: true }).click();
    await expect(entry).toBeHidden();
    await expect(repsInput).not.toBeFocused();
    await expect(repsInput).toHaveValue('8');
    await expect(logger.locator('.reps-rir-badge').first()).toHaveText('2');
    await repsInput.click();
    await entry.getByRole('button', { name: '9', exact: true }).click();
    // Leaving without choosing an effort or pressing Done discards the typed reps.
    await page.keyboard.press('Escape');
    await expect(entry).toBeHidden();
    await expect(repsInput).toHaveValue('8');
    await expect(logger.locator('.reps-rir-badge').first()).toHaveText('2');
    await logger.getByRole('button', { name: 'Log Barbell bench press set 1', exact: true }).click();
    // Every width rests along the bottom of the sheet: under the thumb on a phone, one slim row when wider.
    const restDock = logger.locator('.workout-rest-dock');
    await expect(restDock).toBeVisible();
    // The face is painted once on each side of the draining edge; the two must sit on the same spot.
    const clockDrift = (element: HTMLElement | SVGElement) => Math.max(...['.rest-dock-value', '.rest-dock-detail'].map(part => {
      const [plain, lit] = [...element.querySelectorAll(part)].map(value => value.getBoundingClientRect());
      return plain && lit ? Math.hypot(plain.left - lit.left, plain.top - lit.top) : 0;
    }));
    const [dock, sheetBox] = await Promise.all([restDock.boundingBox(), logger.boundingBox()]);
    expect(Math.abs(dock!.y + dock!.height - sheetBox!.y - sheetBox!.height)).toBeLessThanOrEqual(2);
    expect(dock!.y + dock!.height).toBeLessThanOrEqual((page.viewportSize()?.height ?? 0) + 1);
    expect(dock!.height).toBeLessThan(width < 640 ? 200 : 80);
    expect(await restDock.evaluate(clockDrift)).toBeLessThanOrEqual(0.5);
    if (width < 640) {
      await restDock.getByRole('button', { name: 'Show the rest full screen', exact: true }).click();
      const restScreen = page.getByRole('dialog', { name: 'Rest', exact: true });
      await expect(restScreen).toBeVisible();
      // The clock is on its way up from the bar until the screen has opened.
      await expect.poll(() => restScreen.evaluate(screen => screen.getAnimations({ subtree: true }).filter(animation => animation instanceof CSSAnimation).length)).toBe(0);
      expect(await restScreen.evaluate(clockDrift)).toBeLessThanOrEqual(0.5);
      // The clock stands in the middle, and one of ten minutes or more still fits across the phone.
      const clockSides = await restScreen.locator('.rest-face:not(.lit) .rest-dock-value').evaluate(value => {
        const sides = (clock: string) => {
          value.textContent = clock;
          value.style.setProperty('--rest-chars', String(clock.length));
          const range = document.createRange();
          range.selectNodeContents(value);
          const { left, right } = range.getBoundingClientRect();
          return { left, right: window.innerWidth - right };
        };
        const shown = value.textContent!;
        const long = sides('10:08');
        return { long, short: sides(shown) };
      });
      expect(Math.min(clockSides.long.left, clockSides.long.right, clockSides.short.left, clockSides.short.right)).toBeGreaterThanOrEqual(8);
      await checkLayout(page, 'full-screen rest');
      await page.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, 'responsive', `${info.project.name}-${theme}-rest-screen.png`) });
      await restScreen.getByRole('button', { name: 'Back to the workout', exact: true }).click();
      await expect(restScreen).toBeHidden();
    }
    await checkLayout(page, 'active logger');
    await expect(logger.locator('.workout-set-row.current')).toHaveCSS('border-top-color', 'rgba(0, 0, 0, 0)');
    await expect(logger.locator('.workout-set-row.current')).toHaveCSS('box-shadow', 'none');
    for (const target of await logger.locator('.target-text').allTextContents()) {
      expect(target).not.toMatch(/^—\s*·/);
    }
    await page.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, 'responsive', `${info.project.name}-${theme}-active-logger.png`) });
    const exerciseNotes = logger.getByRole('textbox', { name: 'Exercise notes', exact: true });
    await expect(logger.getByRole('button', { name: 'Note', exact: true })).toHaveCount(0);
    await exerciseNotes.fill('Keep a steady tempo. '.repeat(30));
    expect(await exerciseNotes.evaluate(node => node.scrollHeight <= node.clientHeight + 2)).toBe(true);
    await exerciseNotes.fill('Keep a steady tempo.');
    await expect(exerciseNotes).toBeInViewport({ ratio: 0.9 });
    await checkLayout(page, 'active logger notes');
    await page.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, 'responsive', `${info.project.name}-${theme}-active-notes.png`) });
    const exerciseActions = logger.getByRole('button', { name: 'Actions for Barbell bench press', exact: true });
    await exerciseActions.click();
    const exerciseMenu = page.getByRole('menu', { name: 'Actions for Barbell bench press', exact: true });
    await expect(exerciseMenu).toBeVisible();
    if ((page.viewportSize()?.width ?? 0) >= 640) {
      const [triggerBox, menuBox] = await Promise.all([exerciseActions.boundingBox(), exerciseMenu.boundingBox()]);
      expect(triggerBox && menuBox).toBeTruthy();
      const belowDistance = Math.abs(menuBox!.y - (triggerBox!.y + triggerBox!.height));
      const aboveDistance = Math.abs((menuBox!.y + menuBox!.height) - triggerBox!.y);
      expect(Math.min(belowDistance, aboveDistance)).toBeLessThanOrEqual(12);
      expect(Math.abs((menuBox!.x + menuBox!.width) - (triggerBox!.x + triggerBox!.width))).toBeLessThanOrEqual(12);
    }
    await page.getByRole('menuitem', { name: 'Weight settings', exact: true }).click();
    const weights = page.getByRole('dialog', { name: 'Barbell bench press weights', exact: true });
    await checkLayout(page, 'active exercise weight settings');
    await page.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, 'responsive', `${info.project.name}-${theme}-active-weight-settings.png`) });
    await page.keyboard.press('Escape');
    await expect(weights).toBeHidden();
    await expect(exerciseActions).toBeFocused();
    await logger.getByRole('button', { name: 'Workout options', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Discard workout', exact: true }).click();
    await page.getByRole('button', { name: 'Discard workout', exact: true }).click();
    await expect(logger).toBeHidden();
  });

  test(`all views and dialogs in ${theme} theme`, { tag: `@${theme}` }, async ({ page }, info) => {
    const errors: string[] = [];
    page.on('pageerror', e => errors.push(e.message));
    test.setTimeout(180000);

    await signIn(page);
    // Every viewport shares one account, so clear anything a previous run left in progress.
    const discarded = await page.evaluate(async () => {
      const headers = { 'X-Workout-Request': '1' };
      const response = await fetch('/api/workouts/active', { headers, cache: 'no-store' });
      const active = response.ok ? await response.json() : null;
      if (active) await fetch(`/api/workouts/${active.id}/discard`, { method: 'POST', headers });
      if ('indexedDB' in window) await new Promise(r => { const req = indexedDB.deleteDatabase('workout-recovery'); req.onsuccess = req.onerror = req.onblocked = r; });
      return Boolean(active);
    });
    if (discarded) await page.reload();

    await navigate(page, 'Settings');
    await expect(page.locator('.nav-label, .breadcrumb, .profile, .page-footer')).toHaveCount(0);
    // Sign out moves to the page end on phones; every layout shows exactly one.
    await expect(page.getByRole('button', { name: 'Sign out', exact: true }).filter({ visible: true })).toHaveCount(1);
    await chooseTheme(page, theme);
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
    await expect(page).toHaveTitle('Workout');
    await expect(page.locator('body')).not.toContainText(/repwise/i);

    const screenshot = async (label: string) => {
      await checkLayout(page, label);
      await page.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, 'responsive', `${info.project.name}-${theme}-${label}.png`) });
    };
    const cardScreenshot = async (card: Locator, label: string) => {
      // Give the isolated artifact enough vertical space to keep sticky shell controls outside it.
      // All layout assertions above still run at the project's original screen dimensions.
      const viewport = page.viewportSize()!;
      const height = await card.evaluate(element => element.getBoundingClientRect().height);
      await page.setViewportSize({ width: viewport.width, height: Math.max(viewport.height, Math.ceil(height) + 300) });
      await card.screenshot({ animations: 'disabled', style: '.topbar, .bottom-nav, .toast, .modal > header, .modal-actions { visibility: hidden !important; }', path: join(screenshotsDirectory, 'responsive', `${info.project.name}-${theme}-${label}.png`) });
      await page.setViewportSize(viewport);
    };
    await screenshot('settings-general');
    await openSettings(page);
    await screenshot('settings');
    for (const [label, file] of [['Training', 'training'], ['Gyms', 'gyms'], ['Rest timer', 'rest'], ['Wear OS', 'watch'], ['Connected apps', 'connections'], ['Equipment weights', 'weights']] as const) {
      await openSettingsSection(page, label);
      await expect(page.locator('.settings-section')).toHaveCount(1);
      await screenshot(`settings-${file}`);
    }
    await expect(page.getByRole('heading', { name: 'Weight stacks', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Exercises with their own weights', exact: true })).toHaveCount(0);
    const plateWeights = page.getByRole('button', { name: 'Edit Plate-loaded weights', exact: true });
    await plateWeights.click();
    const plateEditor = page.getByRole('dialog', { name: 'Plate-loaded weights', exact: true });
    await screenshot('plate-loaded-weights');
    await plateEditor.getByRole('button', { name: 'Set weights', exact: true }).click();
    await plateEditor.getByRole('textbox', { name: 'From (kg)', exact: true }).fill('5');
    await plateEditor.getByRole('textbox', { name: 'To (kg)', exact: true }).fill('60');
    await plateEditor.getByRole('textbox', { name: 'Every (kg)', exact: true }).fill('2.5');
    await screenshot('equipment-weight-range');
    await plateEditor.getByRole('button', { name: 'Add 23 weights', exact: true }).click();
    await screenshot('equipment-weight-list');
    await plateEditor.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(plateWeights).toBeFocused();

    await navigate(page, 'Overview');
    await expect(page.getByRole('region', { name: 'Training statistics' }).locator('.stat-label-text'))
      .toHaveText(['Workouts', 'Sets', 'Time']);
    await screenshot('overview');
    const calendar = page.getByRole('region', { name: 'Training calendar' });
    const currentWeek = calendar.getByRole('group', { name: 'Days of the week', exact: true });
    const days = currentWeek.locator('.calendar-day-cell');
    await expect(days).toHaveCount(7);
    // The whole week shows at every width: no day is scrolled out of the strip. A phone-width card
    // lets the tiles narrow (never under 32px, at their full height) rather than hide Sunday.
    const dayFit = await days.evaluateAll((elements, compact) => {
      const strip = elements[0].closest('.calendar-week-row')!.getBoundingClientRect();
      return elements.every(element => {
        const box = element.getBoundingClientRect();
        return box.width >= (compact ? 32 : 44) && box.height >= 44
          && box.left >= strip.left - 0.5 && box.right <= strip.right + 0.5;
      });
    }, page.viewportSize()!.width < 640);
    expect(dayFit, 'all seven calendar days are visible touch targets').toBe(true);
    // The bar names the week and its days, never a year for the week being trained.
    await expect(calendar.locator('.calendar-range')).toHaveText(/^[A-Z][a-z]{2} \d{1,2} – ([A-Z][a-z]{2} )?\d{1,2}$/);
    // Return to this week appears only once the calendar has left the current week.
    const reset = calendar.getByRole('button', { name: 'Return to this week' });
    await expect(reset).toHaveCount(0);
    const minimumTarget = page.viewportSize()!.width >= 1024 ? 36 : 44;
    for (const name of ['Previous week', 'Next week']) {
      const arrow = calendar.getByRole('button', { name, exact: true });
      await expect(arrow).toBeVisible();
      expect((await arrow.boundingBox())!.height).toBeGreaterThanOrEqual(minimumTarget);
    }
    await calendar.getByRole('button', { name: 'Previous week', exact: true }).click();
    await expect(reset).toBeVisible();
    expect((await reset.boundingBox())!.height).toBeGreaterThanOrEqual(minimumTarget);
    await screenshot('overview-past-week');
    await reset.click();
    await expect(reset).toHaveCount(0);
    await calendar.getByRole('button', { name: /Open calendar$/ }).click();
    const sheet = page.getByRole('dialog', { name: 'Training calendar', exact: true });
    await expect(sheet.getByRole('grid')).toBeVisible();
    await screenshot('overview-calendar-sheet');
    await sheet.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await expect(sheet).toBeHidden();

    await navigate(page, 'Workouts');
    await expect(page.getByRole('heading', { name: 'Workouts', exact: true })).toBeVisible({ timeout: 15000 });
    await screenshot('workouts');
    await page.getByRole('button', { name: 'New', exact: true }).filter({ visible: true }).first().click();
    await screenshot('new-action-menu');
    await page.keyboard.press('Escape');

    await openNewMenu(page, 'New workout');
    const editor = page.getByRole('dialog', { name: 'Build a workout' });
    // Every viewport project shares one account, so each run needs its own workout to act on.
    const workoutName = `Lower body strength and conditioning ${info.project.name} ${theme}`;
    await editor.getByLabel('Workout name').fill(workoutName);
    await screenshot('workout-editor');
    await editor.getByRole('button', { name: 'Add exercise', exact: true }).click();
    const builderPicker = page.getByRole('dialog', { name: 'Add exercise to workout', exact: true });
    await builderPicker.getByRole('textbox', { name: 'Search exercises' }).fill('squat');
    await screenshot('workout-picker');
    await builderPicker.getByRole('button', { name: 'Add Barbell back squat', exact: true }).click();
    // The picker stays open for more picks until Done.
    await builderPicker.getByRole('button', { name: 'Done', exact: true }).click();
    // The picker collapsing changes the dialog's height; let it settle before aiming at Save.
    await expect(editor.getByRole('button', { name: 'Library exercise for Barbell back squat', exact: true })).toBeVisible();
    await expect(builderPicker).toBeHidden();
    await screenshot('populated-workout-editor');
    // A list of one exercise opens it; there is nothing else to look through.
    await expect(editor.locator('.exercise-fold')).toHaveAttribute('aria-expanded', 'true');
    await cardScreenshot(editor.locator('.iex-card').first(), 'builder-card');
    await editor.getByRole('button', { name: 'Range', exact: true }).click();
    await screenshot('builder-range-prescriptions');
    await editor.getByRole('button', { name: 'Exact', exact: true }).click();
    await editor.getByRole('button', { name: 'Save workout', exact: true }).click();
    await expect(editor).toBeHidden();

    await navigate(page, 'Exercises');
    if ((page.viewportSize()?.width ?? 0) < 640) {
      // The floating dock and its raised action must never cover the last card once scrolled to the end.
      await expect(page.locator('.exercise-card').last()).toBeVisible();
      await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
      const lastCardBottom = await page.locator('.exercise-card').last().evaluate(card => card.getBoundingClientRect().bottom);
      const dockTop = await page.locator('.bottom-nav-action').evaluate(action => action.getBoundingClientRect().top);
      expect(lastCardBottom, 'the last exercise card clears the dock').toBeLessThanOrEqual(dockTop);
      await page.evaluate(() => window.scrollTo(0, 0));
    }
    await page.getByRole('textbox', { name: 'Search exercises' }).fill('barbell');
    await page.getByRole('group', { name: 'Filter exercises by muscle' }).getByRole('button', { name: 'Chest', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Barbell bench press' })).toBeVisible();
    await screenshot('exercises');

    // The detail sheet and its progress chart were never measured before; small chart labels and
    // sideways-scrolling bars hid there.
    await page.getByRole('button', { name: 'View Barbell bench press details' }).first().click();
    const detail = page.getByRole('dialog', { name: 'Barbell bench press', exact: true });
    await expect(detail).toBeVisible();
    await expect(detail.getByRole('heading', { name: 'Not logged yet', exact: true })).toBeVisible();
    await expect(detail.getByText('Complete a workout with ', { exact: false })).toBeVisible();
    await expect(detail.locator('.detail-record-grid, .chart-table, .detail-selectors')).toHaveCount(0);
    await screenshot('exercise-detail');
    await detail.getByRole('button', { name: 'Setup', exact: true }).click();
    await screenshot('exercise-detail-setup');
    const weightSteps = detail.getByRole('region', { name: 'Weight steps', exact: true });
    await weightSteps.getByRole('button', { name: 'Set weights', exact: true }).click();
    await weightSteps.getByRole('textbox', { name: 'From (kg)', exact: true }).fill('5');
    await weightSteps.getByRole('textbox', { name: 'To (kg)', exact: true }).fill('60');
    await weightSteps.getByRole('textbox', { name: 'Every (kg)', exact: true }).fill('2.5');
    await weightSteps.getByRole('button', { name: 'Add 23 weights', exact: true }).click();
    await expect(weightSteps.getByRole('status')).toHaveText('Saved');
    await screenshot('exercise-weight-settings');
    await weightSteps.getByRole('button', { name: 'Use default', exact: true }).click();
    await expect(weightSteps.getByRole('button', { name: 'Use default', exact: true })).toHaveCount(0);
    await expect(weightSteps.getByRole('status')).toHaveText('Saved');
    await page.keyboard.press('Escape');
    await expect(detail).toBeHidden();

    await navigate(page, 'Workouts');
    // The same day in two weeks, so saving an exercise has another workout to ask about.
    const editorHeaders = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
    const catalog = await (await page.request.get('/api/exercises')).json() as Exercise[];
    const bench = catalog.find(item => item.name === 'Barbell bench press')!;
    const plannedSet = { repMin: 5, repMax: 5, targetRpe: 8, restSeconds: 120 };
    const editedProgram = `Responsive program ${Date.now()}`;
    const createdProgram = await page.request.post('/api/programs', { headers: editorHeaders, data: { name: editedProgram,
      workouts: [1, 2].map(week => ({ week, name: 'Bench day', exercises: [{ exerciseId: bench.id, sourceName: bench.name, sets: [plannedSet, plannedSet] }] })) } });
    expect(createdProgram.ok(), await createdProgram.text()).toBeTruthy();
    const { id: editedProgramId } = await createdProgram.json() as { id: string };
    await page.reload();
    await page.locator('.program-card, .library-program-card').filter({ hasText: editedProgram })
      .getByRole('button', { name: `Actions for ${editedProgram}`, exact: true }).click();
    await page.getByRole('menuitem', { name: 'Edit program', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Edit program', exact: true })).toBeVisible();
    await screenshot('program-editor');
    const dayToggle = page.locator('.draft-day-summary').first();
    await dayToggle.click();
    await screenshot('program-editor-day-folded');
    const firstFold = page.locator('.draft-day .exercise-fold').first();
    if (await firstFold.getAttribute('aria-expanded') === 'false') await firstFold.click();
    const setRows = page.locator('.draft-day .set-grid-row:visible');
    await expect(setRows.first()).toBeVisible();
    const fieldsFit = await setRows.evaluateAll(rows => rows.every(row => {
      const bounds = row.getBoundingClientRect();
      return [...row.querySelectorAll('input, button')].filter(field => field.getBoundingClientRect().width > 0).every(field => {
        const box = field.getBoundingClientRect();
        return box.left >= bounds.left - 1 && box.right <= bounds.right + 1;
      });
    }));
    expect(fieldsFit, 'expanded prescription controls fit inside their rows').toBe(true);
    await screenshot('program-editor-day');
    await cardScreenshot(page.locator('.draft-day .import-exercise').first(), 'prescription-card');
    const prescriptionCard = page.locator('.draft-day .import-exercise').first();
    await prescriptionCard.getByRole('button', { name: 'Range', exact: true }).click();
    await screenshot('program-editor-range');
    await prescriptionCard.getByRole('button', { name: 'Exact', exact: true }).click();
    await prescriptionCard.getByRole('textbox', { name: 'Description', exact: true }).fill('Responsive exercise edit preview');
    await expect(page.locator('.day-detail-modal').getByRole('button', { name: 'Save changes', exact: true })).toBeVisible();
    await screenshot('exercise-save-controls');
    await page.locator('.day-detail-modal').getByRole('button', { name: 'Save changes', exact: true }).click();
    const exerciseScope = page.getByRole('dialog', { name: /Save changes to \d+ exercises?/ });
    await expect(exerciseScope).toBeVisible();
    // Every exercise starts on this workout only, so confirming as shown changes nothing else.
    await expect(exerciseScope.getByText('Only this workout will be updated.', { exact: true })).toBeVisible();
    await screenshot('exercise-edit-scope');
    await exerciseScope.getByRole('button', { name: 'Back', exact: true }).click();
    await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await page.getByRole('button', { name: 'Discard changes', exact: true }).click();
    expect((await page.request.delete(`/api/programs/${editedProgramId}`, { headers: editorHeaders })).ok()).toBe(true);
    // The page still lists the program it was not told about, so the later screens would show a deleted card.
    await page.reload();

    await navigate(page, 'Overview');
    await screenshot('progress');

    await navigate(page, 'Muscles');
    await expect(page.getByRole('heading', { name: 'Muscle coverage', exact: true })).toBeVisible();
    await expect(page.locator('.body-map-detail')).toBeVisible();
    await screenshot('body');
    await expect(page.locator('.muscle-breakdown-panel')).toBeVisible();
    // This account has logged nothing yet: the breakdown says so once rather than listing zero rows.
    await expect(page.locator('.muscle-breakdown-empty')).toBeVisible();
    await expect(page.locator('.muscle-breakdown-figure')).toHaveCount(0);
    await expect(page.locator('.muscle-breakdown-panel').getByRole('button', { name: 'Show the last 3 months', exact: true })).toBeVisible();
    await screenshot('muscle-breakdown');
    await cardScreenshot(page.locator('.muscle-breakdown-panel'), 'muscle-breakdown-card');

    await navigate(page, 'Workouts');
    await page.locator('.routine-card').filter({ hasText: workoutName }).getByRole('button', { name: 'Start workout', exact: true }).first().click();
    await page.getByRole('dialog', { name: workoutName, exact: true }).getByRole('button', { name: 'Start workout', exact: true }).click();
    await expect(page.getByRole('dialog', { name: workoutName, exact: true }).locator('.workout-set-row').first()).toBeVisible();
    await screenshot('workout-logger');
    await page.getByRole('button', { name: 'Add another exercise to this workout', exact: true }).click();
    await screenshot('logger-picker');
    await page.getByRole('dialog', { name: 'Add an exercise' }).getByRole('button', { name: 'Close dialog' }).click();
    await page.getByRole('button', { name: 'Workout options', exact: true }).click();
    await screenshot('workout-options');
    await page.getByRole('menuitem', { name: 'Discard workout', exact: true }).click();
    await screenshot('discard-confirmation');
    await page.getByRole('button', { name: 'Keep training' }).click();
    await page.getByRole('button', { name: 'Minimize workout', exact: true }).click();
    await navigate(page, 'Overview');
    await expect(page.locator('.quick-start-hero')).toHaveCount(0);
    await expect(page.locator('.dashboard-quick-start')).toHaveCount(0);
    await screenshot('resume-banner');

    const resume = page.getByRole('button', { name: `Resume ${workoutName}`, exact: true });
    await expect(resume).toBeVisible();
    expect(await resume.evaluate(el => {
      const box = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    })).toBe(true);

    await resume.click();
    await page.getByRole('button', { name: 'Workout options', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Discard workout', exact: true }).click();
    await page.getByRole('button', { name: 'Discard workout', exact: true }).click();
    // Wait for the discard to land: ending the test here would abort the request in flight and
    // leave an active workout behind for the next viewport to trip over.
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await expect(resume).toBeHidden();
    expect(errors).toEqual([]);
  });
}

for (const theme of ['dark', 'light'] as const) {
  test(`populated history fits in ${theme} theme`, { tag: `@${theme}` }, async ({ page }, info) => {
    const session = (id: string) => ({
      id, name: 'Full body strength with a deliberately long workout title',
      startedAt: '2026-09-25T08:00:00Z', finishedAt: '2026-09-25T09:00:00Z',
      completedSets: 3, volumeKg: 600, prCount: 3, note: 'A completed workout note.',
      exercises: [
        {
          id: 'history-rep-exercise', name: 'Long exercise name with a high repetition record',
          exerciseId: null, isPr: true, prKind: 'reps', prReps: 15,
          note: 'Keep a controlled tempo throughout each repetition and pause briefly before starting the next set.',
          sets: [{ id: 'rep-record', done: true, warmup: false, weightKg: 60, reps: 15, rir: null, rpe: null, isPr: true, prKind: 'reps', prReps: 15 }]
        },
        {
          id: 'history-strength-exercise', name: 'Estimated strength best exercise',
          exerciseId: null, isPr: true, prKind: 'e1rm', prE1rmKg: 82,
          note: '', sets: [{ id: 'strength-record', done: true, warmup: false, weightKg: 60, reps: 10, rir: '1', rpe: 9, isPr: true, prKind: 'e1rm', estimated1RmKg: 82 }]
        },
        {
          id: 'history-both-exercise', name: 'Combined strength and rep record exercise',
          exerciseId: null, isPr: true, prKind: 'both', prE1rmKg: 98, prReps: 20,
          note: '', sets: [{ id: 'combined-record', done: true, warmup: false, weightKg: 70, reps: 20, rir: '1', rpe: 9, isPr: true, prKind: 'both', prReps: 20, estimated1RmKg: 98 }]
        },
        {
          id: 'history-weight-exercise', name: 'Heaviest weight, strength and rep record exercise', weightBasis: 'per_side',
          exerciseId: null, isPr: true, prKind: 'both', prE1rmKg: 119.6, prReps: 14,
          note: '', sets: [
            { id: 'weight-record', done: true, warmup: false, weightKg: 102.5, reps: 5, rir: '1', rpe: 9, isPr: true, prKind: 'e1rm', prHeaviest: true, estimated1RmKg: 119.6 },
            { id: 'weight-reps', done: true, warmup: false, weightKg: 77.5, reps: 14, rir: '1', rpe: 9, isPr: true, prKind: 'reps', prReps: 14 }]
        },
        {
          id: 'history-hold-exercise', name: 'Loaded hold with the longest time', trackingMode: 'duration',
          exerciseId: null, isPr: true, prKind: null,
          note: '', sets: [{ id: 'hold-record', done: true, warmup: false, weightKg: 42.5, reps: null, durationSeconds: 95, rir: null, rpe: null, isPr: true, prLongest: true }]
        }
      ]
    });
    await page.route('**/api/history/summaries?*', async route => {
      const index = new URL(route.request().url()).searchParams.has('beforeAt') ? 1 : 0;
      const full = session(`history-polish-${index}`);
      await route.fulfill({ json: { total: 2, sessions: [{ ...full, exercises: [] }],
        nextBeforeAt: index === 0 ? full.finishedAt : null,
        nextBeforeId: index === 0 ? full.id : null, summaryOnly: true } });
    });
    await page.route('**/api/workouts/history-polish-*', async route => {
      const id = new URL(route.request().url()).pathname.split('/').at(-1)!;
      await route.fulfill({ json: session(id) });
    });
    await signIn(page);
    await chooseTheme(page, theme);
    await navigate(page, 'Overview');
    const history = page.getByRole('region', { name: 'Recent workouts' });
    await expect(history.locator('.history-row').first()).toBeVisible();
    await history.locator('.history-row').first().click();
    const modal = page.getByRole('dialog');
    await expect(modal).toBeVisible();
    // A record reads as the set that earned it, weight and reps, never a bare rep count.
    const bests = modal.locator('.session-exercise-best');
    await expect(bests.getByText('60 kg × 15', { exact: true })).toBeVisible();
    await expect(bests.getByText('82 kg est. 1RM', { exact: true })).toBeVisible();
    const combinedBadge = bests.getByText('98 kg est. 1RM · 70 kg × 20', { exact: true });
    await expect(combinedBadge).toBeVisible();
    expect(await combinedBadge.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
    // Several figures may take a second line, but none is cut off or split.
    for (const text of ['Heaviest 102.5 kg/side · 119.6 kg/side est. 1RM · 77.5 kg/side × 14', 'Longest 1:35 at 42.5 kg']) {
      const badge = bests.getByText(text, { exact: true });
      await expect(badge).toBeVisible();
      expect(await badge.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
    }
    // A record set's tag is the trophy alone; its words stay in the tag for screen readers.
    const setTags = modal.locator('.pr-set-tag');
    await expect(setTags.first()).toBeVisible();
    await expect(setTags.first()).toContainText('Rep best');
    await expect(setTags.filter({ hasText: 'Strength best' })).toHaveCount(1);
    await expect(setTags.filter({ hasText: 'Strength and rep best' })).toHaveCount(1);
    await expect(setTags.filter({ hasText: 'Strength and weight best' })).toHaveCount(1);
    await expect(setTags.filter({ hasText: 'Longest hold' })).toHaveCount(1);
    await modal.getByRole('button', { name: 'Close dialog', exact: true }).click();
    // Overview lists only what the first page holds; the whole history pages in from its sheet.
    await expect(history.locator('.history-row')).toHaveCount(1);
    await history.getByRole('button', { name: 'All history', exact: true }).click();
    const sheet = page.getByRole('dialog', { name: 'Workout history', exact: true });
    await expect(sheet.locator('.history-row')).toHaveCount(2);
    await checkLayout(page, 'populated history');
    await page.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, 'responsive', `${info.project.name}-${theme}-populated-history.png`) });
  });
}

for (const theme of ['dark', 'light'] as const) {
  test('muscle contributors and exercise history fit in ' + theme, { tag: `@${theme}` }, async ({ page }, info) => {
    await signIn(page);
    await chooseTheme(page, theme);
    const catalog: Exercise[] = await (await page.request.get('/api/exercises')).json();
    const exercise = catalog.find(item => item.name === 'Barbell bench press')!;
    const balance: MuscleBalanceView = await (await page.request.get('/api/progress/muscles?range=1w&timeZone=UTC')).json();
    const insight: ExerciseInsight = await (await page.request.get('/api/exercises/' + exercise.id + '/insight?range=3m&page=0&size=20')).json();
    const when = new Date().toISOString();
    const programName = 'Strength development with a deliberately long program name — block two';
    const sessionId = 'muscle-history-fixture';
    let historyCleared = false;
    const launch: ShellBootstrap = await (await page.request.get('/api/bootstrap/launch')).json();
    await page.route('**/api/bootstrap/launch', route => route.fulfill({ json: {
      ...launch, resourceVersions: { ...launch.resourceVersions, history: historyCleared ? 'cleared-history' : launch.resourceVersions?.history }
    } }));
    await page.route('**/api/progress/muscles?*', route => route.fulfill({ json: {
      ...balance, totalSets: historyCleared ? 0 : 2, sessions: 1,
      muscles: balance.muscles.map(row => ({ ...row, sets: !historyCleared && row.muscle === 'Chest' ? 2 : 0,
        primarySets: !historyCleared && row.muscle === 'Chest' ? 2 : 0, secondarySets: 0,
        contributions: !historyCleared && row.muscle === 'Chest' ? [{ exerciseId: exercise.id, name: exercise.name, sets: 2 }] : [] }))
    } }));
    await page.route('**/api/exercises/' + exercise.id + '/insight?*', route => route.fulfill({ json: {
      ...insight, sessions: historyCleared ? 0 : 1, setCount: historyCleared ? 0 : 2,
      clearableSetCount: historyCleared ? 0 : 3, totalHistoryRows: historyCleared ? 0 : 1,
      points: historyCleared ? [] : [{ date: when.slice(0, 10), sessionId: 'large-numeric-history', sessionName: 'Large numeric history',
        estimated1RmKg: 12345.6, loadKg: 98765.4, volumeKg: 123456789, reps: 1200, partial: false, rir: '5+' }],
      history: historyCleared ? [] : [{ sessionId, sessionName: 'Upper body training', programName, date: when.slice(0, 10),
        finishedAt: when, setCount: 2, volumeKg: 900, partial: false }]
    } }));
    // The History tab reads its own set-level page; only logged sets come back.
    await page.route('**/api/exercises/' + exercise.id + '/history?*', route => route.fulfill({ json: {
      page: 0, size: 20, totalRows: historyCleared ? 0 : 1,
      rows: historyCleared ? [] : [{ sessionId, sessionName: 'Upper body training', programName, date: when.slice(0, 10),
        finishedAt: when, setCount: 2, volumeKg: 900, partial: false, sets: [
          { id: 'warmup', warmup: true, weightKg: 20, reps: 10, durationSeconds: null, rir: null, rpe: null, resistanceMode: 'external' },
          { id: 'working-one', warmup: false, weightKg: 60, reps: 8, durationSeconds: null, rir: '2', rpe: 8, resistanceMode: 'external' },
          { id: 'working-two', warmup: false, weightKg: 60, reps: 7, durationSeconds: null, rir: '1', rpe: 9, resistanceMode: 'external' }
        ] }]
    } }));
    const clearPreview = { exerciseId: exercise.id, name: exercise.name, affectedWorkouts: 1,
      affectedSets: 3, hasActiveWorkout: false, canClear: true };
    await page.route('**/api/exercises/' + exercise.id + '/clear-preview', route => route.fulfill({ json: clearPreview }));
    await page.route('**/api/exercises/' + exercise.id + '/clear-history', route => {
      historyCleared = true;
      return route.fulfill({ json: { ...clearPreview, canClear: false } });
    });
    await page.route('**/api/workouts/' + sessionId, route => route.fulfill({ json: {
      id: sessionId, exercises: [{ id: 'logged-bench', exerciseId: exercise.id, name: exercise.name, note: '',
        sets: [
          { id: 'warmup', done: true, warmup: true, weightKg: 20, reps: 10, rir: null, rpe: null },
          { id: 'working-one', done: true, warmup: false, weightKg: 60, reps: 8, rir: '2', rpe: 8 },
          { id: 'working-two', done: true, warmup: false, weightKg: 60, reps: 7, rir: '1', rpe: 9 },
          { id: 'not-logged', done: false, warmup: false, weightKg: 70, reps: 1, rir: null, rpe: null }
        ] }]
    } }));
    await navigate(page, 'Muscles');
    // One figure per canonical muscle region, Abductors included.
    await expect(page.locator('.muscle-breakdown-figure')).toHaveCount(15);
    for (const summary of await page.locator('.muscle-breakdown-untrained > summary').all()) await summary.click();
    const hamstringsName = page.locator('[data-breakdown-muscle="Hamstrings"] .muscle-breakdown-name').first();
    await expect(hamstringsName).toBeVisible();
    const hamstringsStayOnOneLine = await hamstringsName.evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getClientRects().length === 1;
    });
    expect(hamstringsStayOnOneLine, 'long muscle labels do not split across lines').toBe(true);
    const muscleCardWidthsMatch = await page.locator('.muscle-breakdown-item').evaluateAll(items => {
      const widths = items.map(item => item.getBoundingClientRect().width);
      return widths.every(width => Math.abs(width - widths[0]) < 1);
    });
    expect(muscleCardWidthsMatch, 'muscle cards use the same available width').toBe(true);
    await page.getByRole('button', { name: /^Chest, .*contributing lifts$/ }).click();
    const contributors = page.getByLabel('Chest contributing lifts', { exact: true });
    await expect(contributors.getByRole('button', { name: /Barbell bench press/ })).toBeVisible();
    const liftNameFits = await contributors.getByRole('button', { name: /Barbell bench press/ }).evaluate(button => {
      const name = button.querySelector(':scope > span')!;
      const credits = button.querySelector(':scope > small')!;
      const text = document.createRange();
      text.selectNodeContents(name);
      const creditBounds = credits.getBoundingClientRect();
      // A narrow card deliberately places credits below the name. Every rendered
      // text line must stay clear in either axis, including names that wrap.
      return Array.from(text.getClientRects()).every(line =>
        line.right <= creditBounds.left - 4 || line.left >= creditBounds.right + 4 ||
        line.bottom <= creditBounds.top - 2 || line.top >= creditBounds.bottom + 2);
    });
    expect(liftNameFits, 'the lift name stays clear of its set label').toBe(true);
    await checkLayout(page, 'contributing lifts');
    await page.locator('.muscle-breakdown-panel').screenshot({ animations: 'disabled', style: '.topbar, .bottom-nav { visibility: hidden !important; }',
      path: join(screenshotsDirectory, 'responsive', info.project.name + '-' + theme + '-contributing-lifts.png') });
    await contributors.getByRole('button', { name: /Barbell bench press/ }).click();
    const modal = page.getByRole('dialog', { name: exercise.name, exact: true });
    await expect(modal.locator('.detail-record-grid')).toBeVisible();
    await modal.getByRole('button', { name: 'History', exact: true }).click();
    await expect(modal.locator('.exercise-history-date').first()).toBeVisible();
    await expect(modal.getByText('20 kg × 10', { exact: true })).toBeVisible();
    await expect(modal.getByText('60 kg × 8', { exact: true })).toBeVisible();
    await expect(modal.getByText('60 kg × 7', { exact: true })).toBeVisible();
    // Every warm-up and working-set row stays on one line.
    const setRowHeights = await modal.locator('.exercise-history-set').evaluateAll(rows => rows.map(row => row.getBoundingClientRect().height));
    expect(setRowHeights.length).toBe(3);
    expect(Math.max(...setRowHeights), 'history set rows stay one line').toBeLessThan(46);
    await expect(modal.getByText('70 kg × 1', { exact: true })).toHaveCount(0);
    await expect(modal.getByRole('heading', { name: 'Progress', exact: true })).toHaveCount(0);
    await checkLayout(page, 'exercise history');
    await page.screenshot({ animations: 'disabled', path: join(screenshotsDirectory, 'responsive',
      info.project.name + '-' + theme + '-exercise-history.png') });
    await modal.getByRole('button', { name: 'Clear history', exact: true }).click();
    const confirmation = page.getByRole('dialog', { name: 'Clear exercise history?', exact: true });
    await confirmation.getByRole('button', { name: 'Clear history', exact: true }).click();
    await expect(confirmation).toBeHidden();
    await modal.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Chest, 0 sets, contributing lifts', exact: true })).toBeVisible();
    await expect(page.getByText('No contributing lifts in this window.', { exact: true })).toBeVisible();
  });
}
