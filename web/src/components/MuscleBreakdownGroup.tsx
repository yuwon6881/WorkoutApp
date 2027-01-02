import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { MuscleBalanceRow } from '../types';
import { formatSets, shadeFor } from '../lib/muscleBalance';
import { MuscleThumb } from './MuscleThumb';
import { Button } from './ui/Button';
import { Fold } from './ui/Fold';

export function MuscleBreakdownGroup({ title, muscles, peak, activeMuscle, openMuscle, onToggle, onHover, onExercise }: {
  title: string;
  muscles: MuscleBalanceRow[];
  peak: number;
  /// The muscle picked on the figure, whose row is marked.
  activeMuscle: string | null;
  /// The row showing its contributing lifts.
  openMuscle: string | null;
  onToggle: (muscle: string) => void;
  onHover: (muscle: string | null) => void;
  onExercise: (id: string) => void;
}) {
  const total = muscles.reduce((sum, muscle) => sum + muscle.sets, 0);
  const trained = muscles.filter(muscle => muscle.sets > 0);
  // With anything trained, untrained muscles fold away below it; a group with nothing trained
  // still lists every muscle, so there is something to select.
  const untrained = trained.length ? muscles.filter(muscle => muscle.sets <= 0) : [];
  const shown = trained.length ? trained : muscles;
  const [untrainedOpen, setUntrainedOpen] = useState(false);
  // An open row whose muscle has nothing in a newly chosen period stays in view.
  const openIsFolded = untrained.some(muscle => muscle.muscle === openMuscle);
  useEffect(() => {
    if (openIsFolded) setUntrainedOpen(true);
  }, [openIsFolded]);

  const row = (muscle: MuscleBalanceRow) => {
    const open = openMuscle === muscle.muscle;
    const marked = open || activeMuscle === muscle.muscle;
    const pct = peak > 0 ? muscle.sets / peak * 100 : 0;
    return <li key={muscle.muscle} data-breakdown-muscle={muscle.muscle}>
      <Button presentation="plain"
        className={`muscle-breakdown-item${muscle.sets > 0 ? '' : ' is-untrained'}${marked ? ' is-active' : ''}`}
        aria-label={`${muscle.muscle}, ${formatSets(muscle.sets)} sets, contributing lifts`}
        aria-expanded={open}
        onClick={() => onToggle(muscle.muscle)}
        onMouseEnter={() => onHover(muscle.muscle)} onMouseLeave={() => onHover(null)}>
        <MuscleThumb muscle={muscle.muscle} shade={shadeFor(muscle.sets, peak)} aspect={1}
          className="muscle-breakdown-figure" />
        <span className="muscle-breakdown-copy">
          <span className="muscle-breakdown-row">
            <span className="muscle-breakdown-name">{muscle.muscle}</span>
            <span className="muscle-breakdown-sets"><strong>{formatSets(muscle.sets)}</strong> <small>{muscle.sets === 1 ? 'set' : 'sets'}</small></span>
          </span>
          <span className="muscle-breakdown-track" aria-hidden="true">
            <span className="muscle-breakdown-fill" style={{ width: `${muscle.sets > 0 ? Math.max(pct, 4) : 0}%` }} />
          </span>
        </span>
        <ChevronDown size={16} className="muscle-breakdown-chevron" aria-hidden="true" />
      </Button>
      <Fold open={open}><div className="muscle-contributions" aria-label={`${muscle.muscle} contributing lifts`}>
        {(muscle.contributions ?? []).length > 0 ? muscle.contributions!.map((lift, index) => (
          lift.exerciseId ? <Button variant="tertiary" className="muscle-contribution" key={lift.exerciseId}
            onClick={() => onExercise(lift.exerciseId!)}>
            <span>{lift.name}</span><small>{formatSets(lift.sets)} {lift.sets === 1 ? 'set' : 'sets'}</small>
          </Button> : <p className="muscle-contribution" key={`unlinked-${index}`}>
            <span>{lift.name}<small>Exercise library link unavailable</small></span>
            <small>{formatSets(lift.sets)} {lift.sets === 1 ? 'set' : 'sets'}</small>
          </p>
        )) : <p className="muted">{muscle.sets > 0 ? 'Contributing lifts unavailable. Refresh coverage to try again.' : 'No contributing lifts in this window.'}</p>}
      </div></Fold>
    </li>;
  };

  return <div className="muscle-breakdown-group">
    <div className="muscle-group-header">
      <h3>{title}</h3>
      <span className="muscle-group-total">{formatSets(total)} {total === 1 ? 'set' : 'sets'}</span>
    </div>
    <ul className="muscle-breakdown-list">
      {shown.map(row)}
    </ul>
    {untrained.length > 0 && <details className="muscle-breakdown-untrained" open={untrainedOpen}
      onToggle={event => setUntrainedOpen(event.currentTarget.open)}>
      <summary>
        <span className="muscle-breakdown-untrained-label">
          {untrainedOpen ? 'Hide' : 'Show'} {untrained.length} untrained {untrained.length === 1 ? 'muscle' : 'muscles'}
        </span>
      </summary>
      <ul className="muscle-breakdown-list">
        {untrained.map(row)}
      </ul>
    </details>}
  </div>;
}
