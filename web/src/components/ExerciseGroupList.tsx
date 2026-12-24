import type { ReactNode } from 'react';
import type { DraftExercise } from '../types';
import { adjacentSupersets } from '../lib/supersets';
import { SupersetGroupHeader } from './SupersetTag';
import './ProgramDaySheet.css';

/// An editor's exercises in order, with paired neighbours held together under one superset heading.
export function ExerciseGroupList({ exercises, children }: {
  exercises: DraftExercise[];
  children: (exercise: DraftExercise) => ReactNode;
}) {
  return <div className="ids-exercise-groups">
    {adjacentSupersets(exercises).map(group => (
      <div className={group.length > 1 ? 'ids-superset-block superset-block' : 'ids-single-block'} key={group[0].lineId}>
        {group.length > 1 && <SupersetGroupHeader sequenceGroup={group[0].sequenceGroup} count={group.length} />}
        <div className="ids-group-exercises">{group.map(children)}</div>
      </div>
    ))}
  </div>;
}
