import { AlertTriangle, ChevronDown, Clock3, Flag, Info, Pause, Play, RotateCcw, Trash2, WifiOff } from 'lucide-react';
import type { RestAction, Session } from '../types';
import type { RestState } from '../lib/restTimer';
import type { RestMode } from '../lib/restRange';
import type { LoadBand } from '../lib/loadBand';
import { WorkoutElapsed } from './WorkoutElapsed';
import { WorkoutRestBar } from './WorkoutRestBar';
import { WorkoutSetPips } from './WorkoutSetPips';
import type { ExerciseSetCount } from '../lib/workoutShare';
import type { NextUp } from '../lib/workoutLogging';
import { shortSyncStatus } from '../lib/workoutSyncStatus';
import { formatRest } from '../lib/training';
import { Button } from './ui/Button';
import { MenuButton, MenuItem } from './ui/MenuButton';
import { SegmentedControl } from './ui/SegmentedControl';
import { useModalDismiss } from './ui/Modal';

/// The workout's only header, in one row: minimize, the name over its clock and logged sets, the
/// running rest where there is room for it, then pause and options. A phone shows the rest in the
/// thumb zone instead (WorkoutRestDock.tsx), so the row keeps one height and a rest never pushes the
/// sets down. On phones the header is also the sheet's drag handle, so pulling it down minimizes the
/// workout like the chevron does. Under it, a pip per working set fills as they are logged. Routine
/// saving stays quiet: only a save problem (offline, not saved, needs review) shows a word, and the
/// full sentence is read to assistive tech.
export function WorkoutTopBar({
  name,
  session,
  finishedAt,
  done,
  planned,
  exerciseSets,
  paused,
  pauseHint,
  pauseDisabled,
  syncMessage,
  online,
  discardDisabled,
  finishDisabled,
  hasDetails,
  canRestore,
  restoreDisabled,
  rest,
  nextUp,
  restDisabled,
  onRestMutate,
  onClose,
  onTogglePause,
  onAdjustDuration,
  onFinish,
  onDetails,
  onRestore,
  onDiscard,
  restMode = 'balanced',
  onRestModeChange = () => {},
  showRestMode = false,
  restModeSeconds = null,
  loadBand = 'middle',
  onLoadBandChange = () => {},
  showLoadBand = false
}: {
  name: string;
  session: Pick<Session, 'startedAt' | 'pausedAt' | 'pausedSeconds'>;
  finishedAt: string | null;
  done: number;
  planned: number;
  /** Each exercise's working sets, for the pips under the header. */
  exerciseSets: ExerciseSetCount[];
  paused: boolean;
  /** Taps on a set's log button while paused; each change replays the paused pill's pulse. */
  pauseHint: number;
  pauseDisabled: boolean;
  syncMessage: string;
  online: boolean;
  discardDisabled: boolean;
  finishDisabled: boolean;
  hasDetails: boolean;
  /** Offered only for a workout started from a program day or saved workout. */
  canRestore: boolean;
  restoreDisabled: boolean;
  rest: RestState;
  /** The set the rest leads into, shown beside the countdown where there is room. */
  nextUp: NextUp | null;
  restDisabled: boolean;
  onRestMutate: (action: RestAction, seconds?: number) => void;
  onClose: () => void;
  onTogglePause: () => void;
  onAdjustDuration: () => void;
  onFinish: () => void;
  onDetails: () => void;
  onRestore: () => void;
  onDiscard: () => void;
  restMode?: RestMode;
  onRestModeChange?: (mode: RestMode) => void;
  showRestMode?: boolean;
  /** The rest this choice gives the exercise on screen, or null when its plan prints no range. */
  restModeSeconds?: number | null;
  loadBand?: LoadBand;
  onLoadBandChange?: (band: LoadBand) => void;
  showLoadBand?: boolean;
}) {
  // Minimizing goes through the sheet, so it slides away like a drag down does.
  const minimize = useModalDismiss() ?? onClose;
  const sync = shortSyncStatus(syncMessage, online);
  const problem = sync && (sync.tone === 'offline' || sync.tone === 'warning') ? sync : null;
  return (
    <div className={`workout-top-status-bar ${paused ? 'paused' : ''}`} data-sheet-handle="">
      <div className="workout-top-row">
        <Button variant="tertiary" className="workout-top-icon" aria-label="Minimize workout" title="Minimize" onClick={minimize}>
          <ChevronDown size={22} />
        </Button>
        <div className="workout-top-heading">
          <h2 className="workout-top-title">{name}</h2>
          <div className="workout-top-meta">
            <WorkoutElapsed session={session} finishedAt={finishedAt} />
            {planned > 0 && <span className="workout-top-sets">{Math.min(done, planned)}/{planned} sets</span>}
            {paused && (
              <span key={pauseHint} className={`workout-paused-label ${pauseHint > 0 ? 'pulse' : ''}`} role="status">Paused</span>
            )}
            {problem && (
              <span className={`workout-sync-status ${problem.tone}`} aria-hidden="true">
                {problem.tone === 'offline' ? <WifiOff size={13} /> : <AlertTriangle size={13} />}
                {problem.label}
              </span>
            )}
          </div>
        </div>
        <WorkoutRestBar rest={rest} nextUp={nextUp} disabled={restDisabled} onRestMutate={onRestMutate} />
        <div className="workout-top-actions">
          <Button
            variant={paused ? 'primary' : 'tertiary'}
            className="workout-top-icon"
            disabled={pauseDisabled}
            aria-label={paused ? 'Resume workout' : 'Pause workout'}
            onClick={onTogglePause}
          >
            {paused ? <Play size={18} /> : <Pause size={18} />}
          </Button>
          <MenuButton label="Workout options" triggerClassName="workout-top-icon" menuClassName="workout-options-menu" portal>
            {(showRestMode || showLoadBand) && (
              <div className="workout-menu-settings">
                {/* Both choices only pick a point inside a range the plan prints, for this session. */}
                {showRestMode && (
                  <div className="workout-menu-setting">
                    <div className="workout-menu-setting-head">
                      <span>Rest between sets</span>
                      {restModeSeconds !== null && <span className="workout-menu-setting-value">{formatRest(restModeSeconds)}</span>}
                    </div>
                    <SegmentedControl<RestMode>
                      className="workout-menu-segment"
                      label="Rest time"
                      value={restMode}
                      options={[
                        { value: 'minimal', label: 'Minimal' },
                        { value: 'balanced', label: 'Balanced' },
                        { value: 'maximal', label: 'Maximal' }
                      ]}
                      onChange={onRestModeChange}
                    />
                  </div>
                )}
                {showLoadBand && (
                  <div className="workout-menu-setting">
                    <div className="workout-menu-setting-head"><span>Percentage load</span></div>
                    <SegmentedControl<LoadBand>
                      className="workout-menu-segment"
                      label="Percentage load"
                      value={loadBand}
                      options={[
                        { value: 'lower', label: 'Lower' },
                        { value: 'middle', label: 'Middle' },
                        { value: 'upper', label: 'Upper' }
                      ]}
                      onChange={onLoadBandChange}
                    />
                  </div>
                )}
              </div>
            )}
            <MenuItem disabled={pauseDisabled} onClick={onAdjustDuration}>
              <Clock3 size={16} />
              Adjust duration
            </MenuItem>
            {hasDetails && <MenuItem onClick={onDetails}>
              <Info size={16} />
              Workout details
            </MenuItem>}
            {canRestore && <MenuItem disabled={restoreDisabled} onClick={onRestore}>
              <RotateCcw size={16} />
              Restore program defaults
            </MenuItem>}
            <MenuItem disabled={finishDisabled} onClick={onFinish}>
              <Flag size={16} />
              Finish workout
            </MenuItem>
            <MenuItem destructive disabled={discardDisabled} onClick={onDiscard}>
              <Trash2 size={16} />
              Discard workout
            </MenuItem>
          </MenuButton>
        </div>
      </div>

      <p className="sr-only workout-sync-announcement" role="status">{syncMessage}</p>

      <WorkoutSetPips exercises={exerciseSets} done={done} planned={planned} />
    </div>
  );
}
