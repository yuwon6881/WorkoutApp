import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { backStack } from '../lib/backStack';
import { haptic } from '../lib/platform';
import { leaveThen } from '../lib/leaveGuard';
import { openScrolledTo, rememberedScroll, rememberScroll } from '../lib/pageScroll';
import { APP_LINK_EVENT, appLinkTab } from '../lib/appLinks';
import { initialSettingsSection, SETTINGS_PATH, settingsPath, settingsSectionFromPath, type SettingsSectionId } from '../lib/settingsSections';

export type Tab = 'overview' | 'program' | 'body' | 'exercises' | 'settings';

type Place = { tab: Tab; section: SettingsSectionId | null };

// Paths are part of the deployment contract: vercel.json serves the shell for each of them.
export const TAB_PATHS: Record<Tab, string> = {
  overview: '/',
  program: '/workouts',
  body: '/muscles',
  exercises: '/exercises',
  settings: SETTINGS_PATH
};

/// The import screen's address, still held by old links and bookmarks. Its programs are in Workouts.
const RETIRED_IMPORT_PATH = '/import';

export function tabFromPath(pathname: string): Tab {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (normalized.startsWith(`${SETTINGS_PATH}/`)) return 'settings';
  if (normalized === RETIRED_IMPORT_PATH) return 'program';
  const match = (Object.entries(TAB_PATHS) as Array<[Tab, string]>).find(([, path]) => path === normalized);
  return match?.[0] ?? 'overview';
}

function initialPlace(): Place {
  if (typeof window === 'undefined') return { tab: 'overview', section: null };
  // A central sign-in error returns to the shell with the error in the query; Settings explains it.
  const tab = /[?&](central_error|error)=/.test(window.location.search) ? 'settings' : tabFromPath(window.location.pathname);
  return { tab, section: tab === 'settings' ? initialSettingsSection(window.location) : null };
}

// The address always names the open tab, so a reload or Back lands where the user was.
// Initial alignment preserves the active tab address via replaceState so unprompted history items
// are not added without user interaction.
function alignHistory(place: Place) {
  const { search, hash } = window.location;
  window.history.replaceState(window.history.state ?? { overlayDepth: 0 }, '', `${pathOf(place)}${search}${hash}`);
}

const pathOf = ({ tab, section }: Place) => section ? settingsPath(section) : TAB_PATHS[tab];

/// The browser puts a page it goes back to where it was left, but as soon as it changes the address, when
/// the page being left is still the one drawn. The app does it itself once the other is (openScrolledTo).
/// A reload still belongs to the browser.
function useOwnScroll() {
  useEffect(() => {
    window.history.scrollRestoration = 'manual';
    const giveBack = () => { window.history.scrollRestoration = 'auto'; };
    const take = () => { window.history.scrollRestoration = 'manual'; };
    window.addEventListener('pagehide', giveBack);
    window.addEventListener('pageshow', take);
    return () => {
      giveBack();
      window.removeEventListener('pagehide', giveBack);
      window.removeEventListener('pageshow', take);
    };
  }, []);
}

export function useTabNavigation() {
  const [place, setPlace] = useState<Place>(initialPlace);
  const current = useRef(place);
  current.current = place;
  // A section opened from the menu is left with Back, so the menu is not added to the history twice.
  const openedFromMenu = useRef(false);
  useOwnScroll();
  // A page that is opened starts at its top rather than halfway down, where the last one was left. One
  // that Back or Forward returns to is found where it was.
  const opensAt = useRef<number | null>(null);
  const open = useCallback((next: Place, returning = false) => {
    rememberScroll(pathOf(current.current));
    opensAt.current = returning ? rememberedScroll(pathOf(next)) : 0;
    setPlace(next);
  }, []);
  useLayoutEffect(() => {
    if (opensAt.current !== null) openScrolledTo(opensAt.current);
    opensAt.current = null;
  }, [place]);

  useEffect(() => {
    const stack = backStack();
    if (!stack) return;
    alignHistory(place);
    return stack.onNavigate(path => {
      const next: Place = { tab: tabFromPath(path), section: settingsSectionFromPath(path) };
      // Back that only closed a sheet keeps the tab and its scroll position.
      if (next.tab === current.current.tab && next.section === current.current.section) return;
      openedFromMenu.current = false;
      open(next, true);
    });
    // The stack is shared for the page's lifetime; subscribing once is intended.
  }, []);

  // A page with unsaved work is asked first, whichever way another one was opened.
  const go = useCallback((next: Place) => leaveThen(() => {
    backStack()?.navigate(pathOf(next));
    haptic('tick');
    open(next);
  }), [open]);

  const setSettingsSection = useCallback((section: SettingsSectionId | null) => {
    if (current.current.section === section) return;
    if (section) {
      openedFromMenu.current = current.current.tab === 'settings' && current.current.section === null;
      go({ tab: 'settings', section });
    } else if (openedFromMenu.current) {
      window.history.back();
    } else {
      // Reached by its address or from another section: this entry becomes the menu.
      window.history.replaceState(window.history.state, '', SETTINGS_PATH);
      open({ tab: 'settings', section: null });
    }
  }, [go, open]);

  const setTab = useCallback((next: Tab) => {
    if (current.current.tab !== next) go({ tab: next, section: null });
    else if (next === 'settings') setSettingsSection(null);
  }, [go, setSettingsSection]);

  useEffect(() => {
    const openLink = (event: Event) => {
      const next = appLinkTab((event as CustomEvent<unknown>).detail, window.location.origin);
      // The app's one Settings link brings a finished Google Health consent back to its card.
      if (next === 'settings') setSettingsSection('connections');
      else if (next) setTab(next);
    };
    window.addEventListener(APP_LINK_EVENT, openLink);
    return () => window.removeEventListener(APP_LINK_EVENT, openLink);
  }, [setTab, setSettingsSection]);

  return { tab: place.tab, setTab, settingsSection: place.section, setSettingsSection };
}
