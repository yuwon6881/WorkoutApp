import { useCallback, useEffect, useState } from 'react';
import { Link2, RefreshCw, Salad, Unlink } from 'lucide-react';
import { ApiError, api } from '../lib/api';
import { consumeCentralAuthError } from '../lib/centralAuthError';
import { rememberSettingsReturn } from '../lib/settingsSections';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import { LiftLoader } from './ui/LiftLoader';
import { connectedAppActions, parseConnectionState, type ConnectionState } from './connectedAppsState';
import {initialTheme} from '../lib/theme';
import './IntegrationCard.css';

export function ConnectedApps() {
  const [connectionState, setConnectionState] = useState<ConnectionState>('loading');
  const [canRevoke, setCanRevoke] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [syncWarning, setSyncWarning] = useState(false);
  const [bannerNotice, setBannerNotice] = useState<{ type: 'error' | 'success'; message: string } | null>(null);

  const loadStatus = useCallback(async () => {
    setError('');
    try {
      const rows = await api.connectedApps();
      const row = rows.find(item => item.peer === 'nutrition');
      setConnectionState(parseConnectionState(row?.connectionState));
      setCanRevoke(row?.canDisconnect === true);
      setSyncWarning(row?.syncWarning === true);
    } catch (failure) {
      setConnectionState('temporary_unavailable');
      setCanRevoke(false);
      setSyncWarning(true);
      setError(failure instanceof ApiError ? failure.message : 'Could not check the Nutrition connection. Try again.');
    }
  }, []);

  // Retry must re-fetch Nutrition data: status alone reports the last refresh result, so
  // re-reading it could never clear a stale sync warning.
  const retry = useCallback(async () => {
    setBusy(true);
    try {
      await api.refreshNutritionContext().catch(() => { /* the status read below reports the outcome */ });
      await loadStatus();
    } finally {
      setBusy(false);
    }
  }, [loadStatus]);

  useEffect(() => {
    void loadStatus();
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      const notice = consumeCentralAuthError(url);
      if (notice) {
        setBannerNotice({ type: 'error', message: notice });
        window.history.replaceState(window.history.state, '', url.pathname + (url.search ? url.search : '') + url.hash);
      }
    }
  }, [loadStatus]);

  function connect() {
    setBusy(true);
    setError('');
    rememberSettingsReturn('connections');
    window.location.href = `/api/auth/central/connect?theme=${initialTheme()}`;
  }

  async function revoke() {
    setBusy(true);
    setError('');
    try {
      await api.revokeApp('nutrition');
      setConnectionState('disconnected');
      setCanRevoke(false);
      setSyncWarning(false);
    } catch (failure) {
      setError(failure instanceof ApiError ? failure.message : 'Could not confirm Nutrition was disconnected. Try again.');
    } finally {
      setBusy(false);
    }
  }

  const statusLabel: Record<ConnectionState, string> = {
    loading: 'Checking connection…',
    connected: 'Connected',
    temporary_unavailable: 'Temporarily unavailable',
    reconnect_required: 'Reconnect required',
    upgrade_required: 'Reconnect to upgrade',
    disconnected: 'Not connected'
  };
  const actions = connectedAppActions(connectionState, canRevoke, syncWarning);

  // The status reports the connection, as Google Health's does; a failed data refresh is the
  // description's and Try again's to report, so "Connected" never appears in a warning color.
  const statusTone = connectionState === 'connected' ? 'is-on'
    : connectionState === 'loading' || connectionState === 'disconnected' ? '' : 'is-warning';

  const detail = connectionState === 'connected' ? (syncWarning
      ? 'Connected, but Workout could not refresh Nutrition data recently. Try again.'
      : 'Workout only reads this; it never changes anything in Nutrition.')
    : connectionState === 'temporary_unavailable' ? (syncWarning
      ? 'Could not refresh Nutrition data. The connection itself is still in place.'
      : 'Could not confirm this connection. Try checking again.')
    : connectionState === 'reconnect_required' ? 'The connection expired. Reconnect to resume sharing.'
    : connectionState === 'upgrade_required' ? 'Reconnect once so the connection stays signed in.'
    : null;

  return (
    <article className="panel integration-card" aria-labelledby="connected-apps-title">
      <header className="integration-card-header">
        <span className="integration-logo" aria-hidden="true"><Salad size={20} /></span>
        <div className="integration-card-title">
          <h3 id="connected-apps-title">Nutrition</h3>
          <span>Tunes suggestions to your goal and weight trend.</span>
        </div>
        <span className={`integration-status ${statusTone}`.trim()} aria-live="polite">
          {connectionState === 'loading' ? <LiftLoader size="sm" /> : <span className="status-dot" aria-hidden="true" />}
          {statusLabel[connectionState]}
        </span>
      </header>
      {bannerNotice && (
        <CardFeedback message={bannerNotice.message} />
      )}
      {/* The heading says what the connection is for; this line only appears when there is more to say. */}
      {detail && <div className="integration-description">{detail}</div>}
      {/* The card's own actions below already offer the retry, so the feedback carries none. */}
      {error && <CardFeedback title="Nutrition connection" message={error} />}
      <div className="integration-actions">
        {actions === 'checking' ? (
          <Button variant="tertiary" disabled>Checking…</Button>
        ) : actions === 'retry' || actions === 'retry_disconnect' ? (
          <>
            {actions === 'retry_disconnect' && <Button variant="destructive" disabled={busy} onClick={() => void revoke()}><Unlink size={14} aria-hidden="true" /> Disconnect</Button>}
            <Button variant="secondary" disabled={busy} onClick={() => void retry()}>
              <RefreshCw size={16} aria-hidden="true" /> Try again
            </Button>
          </>
        ) : actions === 'reconnect' || actions === 'reconnect_disconnect' ? (
          <>
            {actions === 'reconnect_disconnect' && <Button variant="destructive" disabled={busy} onClick={() => void revoke()}><Unlink size={14} aria-hidden="true" /> Disconnect</Button>}
            <Button variant="primary" disabled={busy} onClick={connect}>
              <Link2 size={16} aria-hidden="true" />
              {busy ? 'Opening account…' : connectionState === 'upgrade_required' ? 'Reconnect to upgrade' : 'Reconnect Nutrition'}
            </Button>
          </>
        ) : actions === 'disconnect' ? (
          <Button variant="destructive" disabled={busy} onClick={() => void revoke()}><Unlink size={14} aria-hidden="true" /> Disconnect</Button>
        ) : actions === 'connect' ? (
          <Button variant="primary" disabled={busy} onClick={connect}>
            <Link2 size={16} aria-hidden="true" />
            {busy ? 'Opening account…' : 'Connect Nutrition'}
          </Button>
        ) : null}
      </div>
    </article>
  );
}
