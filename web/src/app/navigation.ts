import { BicepsFlexed, Dumbbell, LayoutDashboard, Library } from 'lucide-react';
import type { Tab } from './useTabNavigation';
import type { LazyView } from './lazyViews';

export interface NavItem {
  id: Tab;
  label: string;
  icon: typeof LayoutDashboard;
}

/** The four destinations shared by the sidebar, the medium rail, and the phone dock. */
export const NAV: NavItem[] = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'program', label: 'Workouts', icon: Dumbbell },
  { id: 'body', label: 'Muscles', icon: BicepsFlexed },
  { id: 'exercises', label: 'Exercises', icon: Library }
];

/** Where each page stands, in the order the navigation shows them, which is the side a page comes in from. */
export const NAV_PLACE: Record<Tab, number> = { overview: 0, program: 1, body: 2, exercises: 3, settings: 4 };

/** The view code a destination needs, warmed when its navigation item is hovered or focused. */
export function navView(tab: Tab): LazyView {
  return tab === 'program' ? 'programs' : tab === 'body' ? 'muscles' : tab === 'exercises' ? 'exercises' : 'workout';
}

/** Marks the open destination for assistive technology. */
export function navCurrent(tab: Tab, item: Tab): 'page' | undefined {
  return tab === item ? 'page' : undefined;
}
