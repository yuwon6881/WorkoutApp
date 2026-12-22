import type { ProgramSummary } from '../types';
import { programFinished, programWeekCompletion, weekCompletionCaption } from '../lib/programWeekCompletion';
import './ProgramWeekCompletion.css';

/// The current program week as a heading, a caption, and one pip per planned workout: filled for a
/// completed one, half-toned for a skipped one, so a week that moved on without a workout shows it
/// without the skip being counted as done.
export function ProgramWeekCompletion({ program }: { program: ProgramSummary | null }) {
  const completion = programWeekCompletion(program);
  const finished = programFinished(program);
  const title = completion ? `Week ${completion.week}` : finished ? 'Program finished' : 'Training week';
  const progress = completion ? weekCompletionCaption(completion) : finished ? 'Every week is done' : 'No active program';
  const skipped = completion?.skipped ?? 0;

  return (
    <div className="calendar-completion">
      {/* The program is named on the next-workout card; repeating it here wrapped the caption into a
          narrow column beside the week range. */}
      <div className="calendar-title-wrap">
        <h3>{title}</h3>
        <span className="calendar-week-caption">{progress}</span>
      </div>
      {/* With no program there is nothing to count, so no empty pips: the caption says why. */}
      {completion && completion.total > 0 && (
        <span className="week-pips" role="img"
          aria-label={`${completion.completed} of ${completion.total} workouts completed${skipped ? ` and ${skipped} skipped` : ''} in program week ${completion.week}`}>
          {Array.from({ length: completion.total }, (_, index) => (
            <i key={index} className={index < completion.completed ? 'done' : index < completion.completed + skipped ? 'skipped' : undefined} />
          ))}
        </span>
      )}
    </div>
  );
}
