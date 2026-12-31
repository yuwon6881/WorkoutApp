import { expect, test, type Locator, type Page } from '@playwright/test';
import { slowDeviceStorage, withOpenWorkout } from './openWorkout';
import { signIn } from './signIn';

test.use({ serviceWorkers: 'block' });

/// Holds the app's saves to a path until the test answers them, as a slow server would.
async function holdSaves(page: Page, path: string) {
  let release!: (allowed: boolean) => void;
  const held = new Promise<boolean>(resolve => { release = resolve; });
  await page.route(path, async route => {
    if (route.request().method() !== 'PUT') return route.fallback();
    if (await held) await route.continue().catch(() => undefined);
    else await route.fulfill({ status: 409, json: { message: 'These weights changed on another device.' } }).catch(() => undefined);
  });
  return release;
}

/// Presses a button and says whether the dialog had already gone by the browser's next turn. No clock
/// is read, so a busy computer gives the same answer as a quick one.
const goneAtOnce = (button: Locator) => button.evaluate(async element => {
  const dialog = element.closest('dialog')!;
  (element as HTMLElement).click();
  await new Promise(resolve => setTimeout(resolve, 0));
  return !dialog.isConnected;
});

async function openFromMenu(page: Page, press: string, item: string) {
  await page.getByRole('button', { name: `Actions for ${press}`, exact: true }).click();
  await page.getByRole('menuitem', { name: item, exact: true }).click();
}

test('a dialog without a closing animation is gone as it is pressed', async ({ page }, info) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await withOpenWorkout(page, info.project.name, async ({ press }) => {
    await openFromMenu(page, press, 'Plate calculator');
    const plates = page.getByRole('dialog', { name: 'Plate calculator' });
    expect(await goneAtOnce(plates.getByRole('button', { name: 'Close dialog' }))).toBe(true);

    await page.getByRole('button', { name: `Edit rest timer for ${press}`, exact: true }).click();
    const rest = page.getByRole('dialog', { name: `${press} rest timer` });
    await rest.getByRole('group', { name: 'Rest duration' }).getByRole('button', { name: '2m 30s', exact: true }).click();
    await rest.getByRole('button', { name: 'Longer rest', exact: true }).click();
    await expect(rest.getByRole('status')).toHaveAccessibleName('2m 45s');
    expect(await goneAtOnce(rest.getByRole('button', { name: 'Done', exact: true }))).toBe(true);
    await expect(page.getByRole('button', { name: `Edit rest timer for ${press}`, exact: true })).toContainText('2m 45s');
  });
});

test('new weights are used before the server has stored them, and taken back when it refuses', async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ press }) => {
    const weights = page.getByRole('dialog', { name: `${press} weights`, exact: true });
    const step = weights.getByRole('textbox', { name: 'Weight increase (kg)', exact: true });
    const load = page.getByRole('spinbutton', { name: `${press} set 1 weight`, exact: true });
    const saveStep = async (value: string) => {
      await openFromMenu(page, press, 'Weight settings');
      await step.fill(value);
      expect(await goneAtOnce(weights.getByRole('button', { name: 'Save weights', exact: true }))).toBe(true);
    };

    const answer = await holdSaves(page, '**/api/exercises/*/load-settings*');
    await saveStep('4');
    await load.focus();
    await load.press('ArrowUp');
    await expect(load, 'the next weight on the new step').toHaveValue('72');
    answer(true);
    // Opened straight after, the dialog waits for the save instead of showing the step it replaces.
    await openFromMenu(page, press, 'Weight settings');
    await expect(step).toHaveValue('4');
    await weights.getByRole('button', { name: 'Close dialog', exact: true }).click();
    await page.unroute('**/api/exercises/*/load-settings*');

    const refuse = await holdSaves(page, '**/api/exercises/*/load-settings*');
    await saveStep('10');
    refuse(false);
    await expect(page.getByText(`${press} keeps its earlier weights. These weights changed on another device.`)).toBeVisible();
    await load.focus();
    await load.press('ArrowUp');
    await expect(load).toHaveValue('76');
  });
});

test('the step field shows its last digit whole', async ({ page }, info) => {
  await withOpenWorkout(page, info.project.name, async ({ press }) => {
    await openFromMenu(page, press, 'Weight settings');
    const step = page.getByRole('textbox', { name: 'Weight increase (kg)', exact: true });
    for (const value of ['2.5', '7.25', '12.5']) {
      await step.fill(value);
      const [field, digits] = await step.evaluate((input: HTMLInputElement) => {
        const text = document.createElement('span');
        const { fontFamily, fontSize, fontWeight, fontVariantNumeric } = getComputedStyle(input);
        Object.assign(text.style, { position: 'absolute', whiteSpace: 'nowrap', fontFamily, fontSize, fontWeight, fontVariantNumeric, letterSpacing: '0' });
        text.textContent = input.value;
        input.closest('dialog')!.append(text);
        const widths = [input.getBoundingClientRect().width, text.getBoundingClientRect().width];
        text.remove();
        return widths;
      });
      expect(field, `${value} in its field`).toBeGreaterThanOrEqual(digits - 0.1);
    }
  });
});

test('an exercise note is done with as it is pressed, while a slow device stores it', async ({ page }, info) => {
  await slowDeviceStorage(page, 400);
  await withOpenWorkout(page, info.project.name, async () => {
    const note = page.getByRole('textbox', { name: 'Exercise notes', exact: true });
    await note.fill('Seat height 4');
    const drawer = page.locator('.workout-note-drawer');
    expect(await drawer.getByRole('button', { name: 'Save changes', exact: true }).evaluate(async button => {
      const actions = button.parentElement!;
      (button as HTMLElement).click();
      await new Promise(resolve => setTimeout(resolve, 0));
      return actions.isConnected;
    })).toBe(false);
    await expect(note).toHaveValue('Seat height 4');
    await expect(note).toBeEditable();
    await expect.poll(async () => (await (await page.request.get('/api/workouts/active')).json()).exercises[0].note).toBe('Seat height 4');
  });
});

test('equipment weights show their new step at once and go back when the server refuses', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings/weights');
  const row = page.locator('.load-settings-rows .setting-row-inline').filter({ has: page.getByRole('button', { name: 'Edit Dumbbell weights', exact: true }) });
  await expect(row).toBeVisible();
  const before = await row.innerText();
  const refuse = await holdSaves(page, '**/api/gyms/*/load-settings/equipment/*');
  await page.getByRole('button', { name: 'Edit Dumbbell weights', exact: true }).click();
  const editor = page.getByRole('dialog', { name: 'Dumbbell weights', exact: true });
  await editor.getByRole('textbox', { name: /^Weight increase/ }).fill('7.5');
  expect(await goneAtOnce(editor.getByRole('button', { name: 'Save weights', exact: true }))).toBe(true);
  await expect(row).toContainText('7.5 kg steps');
  refuse(false);
  await expect(page.getByText('Dumbbell keeps its earlier weights. These weights changed on another device.')).toBeVisible();
  expect(await row.innerText()).toBe(before);
});
