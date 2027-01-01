import type { Locator, Page } from '@playwright/test';

/// How long something the lifter pressed takes to open, read inside the page from the press itself,
/// frame by frame, so the test runner's own waiting is never part of a figure.
export type Opening = {
  /** From the press to the first frame that shows the page or dialog at all, a placeholder included. */
  shown: number;
  /** From the press to the first frame with its real content and no placeholder left. */
  ready: number;
  /** From the press to the first frame in which nothing moves any more. */
  still: number;
  /** The longest the screen stood still on the way. */
  longestFrame: number;
};

type Watch = { kind: 'page' | 'dialog' | 'panel'; name: string; has?: string; start?: 'click' | 'popstate' | 'load' };
type Recorder = { arm: (watch: Watch) => void; result: Promise<Opening | string> };

/// Runs in the page before anything else does.
export function installOpeningRecorder() {
  const limit = 20000;
  const shownNow = (element: Element) => (element as HTMLElement).checkVisibility({ visibilityProperty: true });
  const open = (watch: Watch, before: Set<Element>) => {
    if (watch.kind === 'page') return document.querySelector(`.motion-scene[data-motion-scene="${watch.name}"]`);
    if (watch.kind === 'panel') return [...document.querySelectorAll('.floating-panel')].find(panel => shownNow(panel)) ?? null;
    return [...document.querySelectorAll('dialog[open]')].reverse()
      .find(dialog => !before.has(dialog) && (dialog.getAttribute('aria-label') ?? '').includes(watch.name)) ?? null;
  };
  const filled = (scope: Element, watch: Watch) => {
    if ([...scope.querySelectorAll('.skeleton, .is-placeholder, .ai-chat-loading, [data-opening-wait]')].some(shownNow)) return false;
    if (watch.has) return [...scope.querySelectorAll(watch.has)].some(shownNow);
    return watch.kind === 'page' ? Boolean(scope.querySelector('[data-page-heading]'))
      : watch.kind === 'panel' ? true : Boolean(scope.querySelector('.modal-body, .workout-view, .ai-chat, form'));
  };
  const moving = () => document.getAnimations().some(animation => animation.playState === 'running'
    && Number.isFinite(animation.effect?.getComputedTiming().endTime as number));
  const painted = () => new Promise<number>(done => requestAnimationFrame(() => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => done(performance.now());
    channel.port2.postMessage(0);
  }));

  async function follow(watch: Watch, began: number, before: Set<Element>): Promise<Opening | string> {
    let last = began; let longestFrame = 0; let calm = 0;
    let shown: number | null = null; let ready: number | null = null; let still: number | null = null;
    while (performance.now() - began < limit) {
      const now = await painted();
      longestFrame = Math.max(longestFrame, now - last);
      last = now;
      const scope = open(watch, before);
      if (!scope) continue;
      shown ??= now - began;
      if (!filled(scope, watch)) { ready = still = null; calm = 0; continue; }
      ready ??= now - began;
      if (moving()) { still = null; calm = 0; continue; }
      still ??= now - began;
      // A reveal can be a frame or two behind, so it has to stay still for a moment to count.
      if (++calm >= 8) return { shown, ready, still, longestFrame };
    }
    return `${shown === null ? 'never opened' : ready === null ? 'never filled' : 'never stood still'} (${watch.name})`;
  }

  const recorder = {
    result: Promise.resolve('not armed'),
    arm(watch: Watch) {
      const before = new Set(document.querySelectorAll('dialog[open]'));
      recorder.result = new Promise(resolve => {
        window.addEventListener(watch.start ?? 'click', event => {
          void follow(watch, event.timeStamp, before).then(resolve);
        }, { capture: true, once: true });
      });
    }
  } as Recorder;
  Object.assign(window, { openingRecorder: recorder });
  const cold = localStorage.getItem('opening-cold');
  if (cold) {
    localStorage.removeItem('opening-cold');
    recorder.result = follow(JSON.parse(cold) as Watch, 0, new Set());
  }
}

const read = (page: Page) => page.evaluate(() => (window as unknown as { openingRecorder: Recorder }).openingRecorder.result);

/// Presses a control and follows what it opens.
export async function timeOpening(page: Page, press: Locator | (() => Promise<unknown>), watch: Watch): Promise<Opening | string> {
  if (typeof press !== 'function') await press.scrollIntoViewIfNeeded();
  await page.evaluate(value => (window as unknown as { openingRecorder: Recorder }).openingRecorder.arm(value), watch);
  if (typeof press === 'function') await press(); else await press.tap();
  return await read(page);
}

/// Opens an address the way a fresh start of the app does.
export async function timeColdStart(page: Page, path: string, watch: Watch): Promise<Opening | string> {
  await page.evaluate(value => localStorage.setItem('opening-cold', JSON.stringify(value)), watch);
  await page.goto(path, { waitUntil: 'commit' });
  await page.waitForFunction(() => 'openingRecorder' in window);
  return await read(page);
}

const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

/// The middle figure of several tries for each opening, as lines a log can be read from.
export class OpeningReport {
  private readonly tries = new Map<string, (Opening | string)[]>();

  add(name: string, opening: Opening | string) { this.tries.set(name, [...(this.tries.get(name) ?? []), opening]); }

  get failed() { return [...this.tries].filter(([, tries]) => tries.every(opening => typeof opening === 'string')).map(([name, tries]) => `${name}: ${String(tries[0])}`); }

  lines(profile: string): string[] {
    return [...this.tries].map(([name, tries]) => {
      const read = tries.filter((opening): opening is Opening => typeof opening !== 'string');
      const figure = (key: keyof Opening) => read.length ? String(Math.round(middle(read.map(opening => opening[key])))) : '-';
      return ['OPENING', profile, name, figure('shown'), figure('ready'), figure('still'), figure('longestFrame'), `${read.length}/${tries.length}`].join('|');
    });
  }
}
