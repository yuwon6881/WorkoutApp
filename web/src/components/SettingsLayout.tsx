import type { ReactNode } from 'react';
import { ChevronRight, type LucideIcon } from 'lucide-react';
import type { SettingsSectionId } from '../lib/settingsSections';
import { Button } from './ui/Button';
import { SelectionIndicator } from './ui/Motion';

export type SettingsMenuItem = {
  id: SettingsSectionId;
  label: string;
  icon: LucideIcon;
  /** What the section holds or is set to now, so the menu answers most questions by itself. */
  summary: string;
};

export const settingsTitleId = (id: SettingsSectionId) => `settings-${id}-title`;
export const settingsMenuId = (id: SettingsSectionId) => `settings-menu-${id}`;

/// A titled settings group. `card` wraps its rows in one panel; `plain` lets the group hold its own cards.
/// Beside the menu it is a part of the Settings page; opened on its own it is the page.
export function SettingsSection({ id, title, description, layout = 'card', page, children }: {
  id: SettingsSectionId;
  title: string;
  description?: ReactNode;
  layout?: 'card' | 'plain';
  page: boolean;
  children: ReactNode;
}) {
  const Title = page ? 'h1' : 'h2';
  return (
    <section id={`settings-${id}`} className="settings-section" aria-labelledby={settingsTitleId(id)}>
      <header className="settings-section-header">
        <Title id={settingsTitleId(id)} data-page-heading={page || undefined} tabIndex={-1}>{title}</Title>
        {description && <span className="settings-section-description">{description}</span>}
      </header>
      {layout === 'card' ? <div className="panel settings-card">{children}</div> : <div className="settings-stack">{children}</div>}
    </section>
  );
}

/// Every section by name and current state. Expanded layouts keep it beside the open section and
/// mark it; smaller ones show it alone, and a row opens its section as a page.
export function SettingsMenu({ items, active, onOpen }: {
  items: readonly SettingsMenuItem[];
  active: SettingsSectionId | null;
  onOpen: (id: SettingsSectionId) => void;
}) {
  return (
    <nav className="settings-nav" aria-label="Settings sections">
      <SelectionIndicator active={active ?? ''} className="settings-nav-list">
        {items.map(({ id, label, summary, icon: Icon }) => (
          <Button
            key={id}
            presentation="plain"
            id={settingsMenuId(id)}
            data-selection-key={id}
            className={`settings-nav-row ${active === id ? 'is-current' : ''}`.trim()}
            aria-current={active === id ? 'true' : undefined}
            aria-labelledby={`${settingsMenuId(id)}-label`}
            aria-describedby={`${settingsMenuId(id)}-summary`}
            onClick={() => onOpen(id)}
          >
            <Icon size={18} className="settings-nav-icon" aria-hidden="true" />
            <span className="settings-nav-text">
              <span id={`${settingsMenuId(id)}-label`} className="settings-nav-label">{label}</span>
              <span id={`${settingsMenuId(id)}-summary`} className="settings-nav-summary">{summary}</span>
            </span>
            <ChevronRight size={18} className="settings-nav-chevron" aria-hidden="true" />
          </Button>
        ))}
      </SelectionIndicator>
    </nav>
  );
}
