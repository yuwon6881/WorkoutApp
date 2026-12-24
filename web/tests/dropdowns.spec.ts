import { expect, test } from '@playwright/test';

test.use({ actionTimeout: 10000 });

test('a dropdown is worked from the keyboard and keeps its scrollbar inside its corners', async ({ page }) => {
  await page.goto('/exercises');
  await page.getByRole('button', { name: 'Create exercise', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Create custom exercise', exact: true });
  const muscle = form.getByRole('button', { name: 'Primary muscle', exact: true });
  await expect(muscle).toHaveText(/Select muscle/);

  await muscle.focus();
  await page.keyboard.press('ArrowDown');
  const list = page.getByRole('listbox', { name: 'Primary muscle', exact: true });
  await expect(list).toBeVisible();
  // The prompt is not a choice, and the panel clips whatever scrolls inside it.
  await expect(list.getByRole('option', { name: 'Select muscle' })).toHaveCount(0);
  const panel = await list.evaluate(element => {
    const scroller = element.querySelector('.floating-panel-scroll')!;
    return {
      clips: getComputedStyle(element).overflow,
      scrolls: scroller.scrollHeight > scroller.clientHeight,
      inside: scroller.getBoundingClientRect().right <= element.getBoundingClientRect().right
    };
  });
  expect(panel).toEqual({ clips: 'hidden', scrolls: true, inside: true });

  // Typing finds a row, and the row being pointed at is always in view.
  await page.keyboard.type('nec');
  const active = async () => list.evaluate(element => {
    const row = document.getElementById(element.getAttribute('aria-activedescendant') ?? '')!;
    const box = row.getBoundingClientRect();
    const around = element.getBoundingClientRect();
    return { name: row.textContent, seen: box.top >= around.top && box.bottom <= around.bottom };
  });
  await expect.poll(active).toEqual({ name: 'Neck', seen: true });
  await page.keyboard.press('Home');
  await expect.poll(active).toEqual({ name: 'Chest', seen: true });

  // Escape closes the list and leaves the dialog and the value alone.
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();
  await expect(form).toBeVisible();
  await expect(muscle).toBeFocused();
  await expect(muscle).toHaveText(/Select muscle/);

  await page.keyboard.press('Enter');
  await page.keyboard.type('quads');
  await page.keyboard.press('Enter');
  await expect(list).toBeHidden();
  await expect(muscle).toHaveText(/Quads/);
  await expect(muscle).toBeFocused();
});

test('trying the ways a weight goes up is saved once, on leaving Setup', async ({ page }) => {
  await page.goto('/exercises');
  const headers = { 'X-Workout-Request': '1', Origin: new URL(page.url()).origin };
  const name = `Weight steps ${Date.now()}`;
  const created = await page.request.post('/api/exercises/custom', { headers, data: {
    name, muscle: 'Quads', secondaryMuscles: [], equipment: 'Barbell', category: 'Free Weights',
    loadModel: 'external', trackingMode: 'reps', weightBasis: 'total'
  } });
  expect(created.ok(), await created.text()).toBeTruthy();
  const { id } = await created.json();

  try {
    await page.reload();
    await page.getByRole('textbox', { name: 'Search exercises', exact: true }).fill(name);
    await page.getByRole('button', { name: `View ${name} details`, exact: true }).click();
    const dialog = page.getByRole('dialog', { name, exact: true });
    const tab = (label: string) => dialog.getByRole('button', { name: label, exact: true });
    await tab('Setup').click();
    const steps = dialog.getByRole('region', { name: 'Weight steps', exact: true });
    const saves: string[] = [];
    page.on('request', request => {
      if (request.method() === 'PUT' && request.url().includes('/load-settings')) saves.push(request.postData() ?? '');
    });

    for (const mode of ['Set weights', 'Reps only', 'Fixed step', 'Reps only']) {
      await steps.getByRole('button', { name: mode, exact: true }).click();
      await expect(steps.getByRole('button', { name: mode, exact: true })).toHaveAttribute('aria-pressed', 'true');
    }
    await expect(steps.getByRole('status')).toHaveText('Saves when you leave');
    await expect(steps.getByText('Set for this exercise', { exact: true })).toBeVisible();
    // Longer than a typed weight waits before it saves itself.
    await page.waitForTimeout(1500);
    expect(saves).toHaveLength(0);

    await tab('History').click();
    await expect.poll(() => saves.length).toBe(1);
    await expect.poll(async () => (await (await page.request.get(`/api/exercises/${id}/load-settings`)).json()).loadStepKg).toBe(0);

    // Looking at another way and coming back to the saved one sends nothing.
    await tab('Setup').click();
    await steps.getByRole('button', { name: 'Set weights', exact: true }).click();
    await steps.getByRole('button', { name: 'Reps only', exact: true }).click();
    await expect(steps.getByRole('status')).toHaveText('');
    await dialog.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await expect(dialog).toBeHidden();
    await page.waitForTimeout(800);
    expect(saves).toHaveLength(1);
  } finally {
    await page.request.delete(`/api/exercises/custom/${id}`, { headers }).catch(() => undefined);
  }
});
