import { Dumbbell, Link2, LogOut, MapPin, Moon, SlidersHorizontal, Sun, Timer, Watch, Weight } from 'lucide-react';
import type { Account, Preferences } from '../types';
import { useContext, useEffect, useRef, useState } from 'react';
import { EquipmentWeightSettings } from './EquipmentWeightSettings';
import { GymProfileSettings } from './GymProfileSettings';
import { AppVersionInfo } from './AppVersionInfo';
import type { DevicePreferences } from '../lib/workoutRecovery';
import { useWindowTier } from '../lib/breakpoints';
import { GymAvailabilityContext } from '../lib/gymAvailability';
import type { SettingsSectionId } from '../lib/settingsSections';
import { BackButton } from './ui/BackButton';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { SegmentedControl } from './ui/SegmentedControl';
import { SettingRow } from './ui/SettingRow';
import { usePageStep } from './ui/pageMotion';
import { Switch } from './ui/Switch';
import { tracksRir } from '../lib/trackRir';
import { ConnectedApps } from './ConnectedApps';
import { GoogleHealthSettings } from './GoogleHealthSettings';
import { PersonalApiTokens } from './PersonalApiTokens';
import './PersonalApiTokens.css';
import { RestAlertSettings } from './RestAlertSettings';
import { DEFAULT_REST_SECONDS, DefaultRestSetting, restChoiceLabel } from './DefaultRestSetting';
import { WatchPairingSettings } from './WatchPairingSettings';
import { WorkoutFlowSettings } from './WorkoutFlowSettings';
import { SettingsMenu, settingsMenuId, SettingsSection, settingsTitleId, type SettingsMenuItem } from './SettingsLayout';
import './Settings.css';

type SettingsViewProps = {
  /** The section the address names; none is the menu. */
  section: SettingsSectionId | null;
  onSection: (section: SettingsSectionId | null) => void;
  account: Account;
  preferences: Preferences;
  devicePreferences: DevicePreferences;
  onDevicePreferences: (preferences: DevicePreferences) => void | Promise<void>;
  onPreferences: (preferences: Preferences) => void | Promise<void>;
  notify: (message: string) => void;
  onSignOut: () => Promise<void>;
  version: string;
  onCatalogChanged?: () => void | Promise<void>;
  preferencePending?: boolean;
  onRetryPreferences?: () => Promise<void>;
  onRevertPreferences?: () => void;
};

function initials(name: string) {
  const words = name.trim().split(/[\s._-]+/).filter(Boolean);
  const letters = words.length > 1 ? words[0][0] + words[1][0] : name.trim().slice(0, 2);
  return letters.toUpperCase() || '?';
}

export function SettingsView(props: SettingsViewProps) {
  const { account, preferences, devicePreferences, onDevicePreferences, onPreferences, notify, onSignOut, version, onCatalogChanged } = props;
  const [saveError, setSaveError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const { gym } = useContext(GymAvailabilityContext);
  // An expanded layout has room for a section beside the menu, so it always shows one.
  const expanded = useWindowTier() === 'expanded';
  const shown = props.section ?? (expanded ? 'general' : null);
  const page = !expanded;
  const menu: SettingsMenuItem[] = [
    { id: 'general', label: 'General', icon: SlidersHorizontal, summary: `${preferences.theme === 'light' ? 'Light' : 'Dark'} · ${preferences.unit}` },
    { id: 'training', label: 'Training', icon: Dumbbell, summary: tracksRir(preferences) ? 'RIR tracked' : 'RIR hidden' },
    { id: 'gyms', label: 'Gyms', icon: MapPin, summary: gym?.active.name ?? 'Where you train' },
    { id: 'weights', label: 'Equipment weights', icon: Weight, summary: 'Weight steps' },
    { id: 'rest', label: 'Rest timer', icon: Timer, summary: restChoiceLabel(preferences.restSeconds ?? DEFAULT_REST_SECONDS) },
    { id: 'watch', label: 'Wear OS', icon: Watch, summary: 'Watch companion' },
    { id: 'connections', label: 'Connected apps', icon: Link2, summary: 'Health, Nutrition' }
  ];

  // On a phone a section takes the menu's place; beside the menu it comes from the side its row is on.
  const pageRoot = useRef<HTMLDivElement>(null);
  const sectionsRoot = useRef<HTMLDivElement>(null);
  const row = menu.findIndex(item => item.id === shown);
  usePageStep(expanded ? sectionsRoot : pageRoot, expanded ? row : row < 0 ? 0 : 1, expanded);

  // Focus follows the page: into the section just opened, and back to the row it was opened from.
  const previous = useRef(shown);
  useEffect(() => {
    const left = previous.current;
    previous.current = shown;
    if (left === shown) return;
    const target = shown ? settingsTitleId(shown) : left && settingsMenuId(left);
    if (target) document.getElementById(target)?.focus({ preventScroll: true });
  }, [shown]);

  async function signOut() {
    setSigningOut(true);
    try { await onSignOut(); }
    catch (failure) { setSaveError(failure instanceof Error ? failure.message : 'Could not sign out. Try again.'); }
    finally { setSigningOut(false); }
  }

  async function save(next: Preferences) {
    setSaveError('');
    try { await onPreferences(next); return true; }
    catch (failure) { setSaveError(failure instanceof Error ? failure.message : 'Preferences were not saved.'); return false; }
  }
  async function saveDevice(next: DevicePreferences) {
    try { await onDevicePreferences(next); }
    catch (failure) { setSaveError(failure instanceof Error ? failure.message : 'Device preferences were not saved.'); }
  }

  return (
    <div className="settings-page" ref={pageRoot}>
      {page && shown
        ? <BackButton to="settings" onClick={() => props.onSection(null)} />
        : <div className="page-heading"><h1 data-page-heading>Settings</h1></div>}

      {!(page && shown) && <section className="panel settings-account" aria-labelledby="settings-account-title">
        <span className="settings-avatar" aria-hidden="true">{initials(account.displayName)}</span>
        <div className="settings-account-copy">
          <span className="settings-account-kicker">Fitness Account</span>
          <h2 id="settings-account-title" className="settings-account-name">{account.displayName}</h2>
          <span className="settings-account-note">Synced across your devices.</span>
        </div>
        <Button variant="secondary" className="account-signout-btn" disabled={signingOut} onClick={() => void signOut()}>
          <LogOut size={16} aria-hidden="true" /> Sign out
        </Button>
      </section>}

      {saveError && <CardFeedback className="settings-save-failure" title="Settings not saved" message={saveError}
        actions={props.preferencePending && <>
          <Button variant="tertiary" onClick={() => { props.onRevertPreferences?.(); setSaveError(''); }}>Revert</Button>
          <Button onClick={() => void props.onRetryPreferences?.().then(() => setSaveError('')).catch(failure => setSaveError(failure instanceof Error ? failure.message : 'Could not save preferences.'))}>Retry save</Button>
        </>} />}

      <div className="settings-shell">
        {!(page && shown) && <SettingsMenu items={menu} active={shown} onOpen={props.onSection} />}
        <div className="settings-sections" ref={sectionsRoot}>
          {shown === 'general' && <SettingsSection id="general" page={page} title="General" description="Applies to all devices.">
            <SettingRow label={<strong>Appearance</strong>} description="Color theme.">
              <SegmentedControl
                label="Appearance"
                value={preferences.theme}
                onChange={theme => void save({ ...preferences, theme })}
                options={[
                  { value: 'dark', label: <><Moon size={15} aria-hidden="true" />Dark</> },
                  { value: 'light', label: <><Sun size={15} aria-hidden="true" />Light</> }
                ]}
              />
            </SettingRow>
            <SettingRow label={<strong>Weight unit</strong>} description="Stored in kg, converted for display.">
              <SegmentedControl
                label="Weight unit"
                value={preferences.unit}
                onChange={async unit => {
                  // Exercise steps are resolved in the saved unit, so refresh them only once the
                  // server has it; refreshing sooner reads the old unit back over the new choice.
                  if (await save({ ...preferences, unit })) await onCatalogChanged?.();
                }}
                options={[
                  { value: 'kg', label: 'kg', ariaLabel: 'Kilograms (kg)' },
                  { value: 'lb', label: 'lb', ariaLabel: 'Pounds (lb)' }
                ]}
              />
            </SettingRow>
          </SettingsSection>}

          {shown === 'training' && <SettingsSection id="training" page={page} title="Training" description="Tracking and exercise flow.">
            <SettingRow
              label={<strong>Track reps in reserve (RIR)</strong>}
              description="Hides RIR everywhere when off."
              descriptionId="track-rir-description"
              info={{
                content: 'When off, RIR is hidden on every device. Saved targets and logged values are kept.',
                label: 'Track reps in reserve info'
              }}
            >
              <Switch
                label="Track reps in reserve (RIR)"
                describedBy="track-rir-description"
                checked={tracksRir(preferences)}
                onChange={trackRir => void save({ ...preferences, trackRir })}
              />
            </SettingRow>
            <WorkoutFlowSettings devicePreferences={devicePreferences} onDevicePreferences={saveDevice} />
          </SettingsSection>}

          {shown === 'gyms' && <SettingsSection id="gyms" page={page} layout="plain" title="Gyms" description="Where you train and what each gym has.">
            <GymProfileSettings notify={notify} />
          </SettingsSection>}

          {shown === 'weights' && <SettingsSection id="weights" page={page} layout="plain" title="Equipment weights" description="The weights suggestions can land on.">
            <EquipmentWeightSettings unit={preferences.unit} notify={notify} onChanged={onCatalogChanged} />
          </SettingsSection>}

          {shown === 'rest' && <SettingsSection id="rest" page={page} title="Rest timer & alerts" description="Timer and alerts.">
            {/* A failed save shows the page's Settings not saved card, like the other account preferences. */}
            <DefaultRestSetting preferences={preferences} onPreferences={next => void save(next)} />
            <RestAlertSettings
              accountId={account.id}
              preferences={preferences}
              devicePreferences={devicePreferences}
              onDevicePreferences={saveDevice}
              onPreferences={async next => { if (!(await save(next))) throw new Error('Rest alert preferences were not saved. Retry in Settings.'); }}
              notify={notify}
            />
          </SettingsSection>}

          {shown === 'watch' && <SettingsSection id="watch" page={page} title="Wear OS" description="Watch companion.">
            <WatchPairingSettings accountId={account.id} notify={notify} />
          </SettingsSection>}

          {shown === 'connections' && <SettingsSection id="connections" page={page} layout="plain" title="Connected apps" description="App integrations.">
            <GoogleHealthSettings />
            <PersonalApiTokens />
            <ConnectedApps />
          </SettingsSection>}

          {!(page && shown) && <>
            <AppVersionInfo version={version} />
            {/* Phones end the menu with Sign out rather than open it with one (Settings.css). */}
            <Button variant="secondary" className="settings-signout-end" disabled={signingOut} onClick={() => void signOut()}>
              <LogOut size={16} aria-hidden="true" /> Sign out
            </Button>
          </>}
        </div>
      </div>
    </div>
  );
}
