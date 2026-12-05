import { History, TrendingUp } from 'lucide-react';
import './ExerciseEmptyState.css';

/// Shown while an exercise has never been logged: one quiet panel that says so plainly and what a
/// first logged workout fills in. It keeps a little of the chart's room so the tab does not
/// collapse, and invents no figure.
export function ExerciseProgressEmpty({ exerciseName }: { exerciseName: string }) {
  return <section className="exercise-empty" aria-label="No workout history yet">
    <TrendingUp className="exercise-empty-icon" size={20} aria-hidden="true" />
    <h3>Not logged yet</h3>
    <p>Complete a workout with {exerciseName} to see its progress chart, personal records and session history here.</p>
  </section>;
}

/// The History tab's counterpart, in the same shape.
export function ExerciseHistoryEmpty() {
  return <section className="exercise-empty" aria-label="No workout history yet">
    <History className="exercise-empty-icon" size={20} aria-hidden="true" />
    <h3>No sessions yet</h3>
    <p>Each workout you complete with this exercise is listed here, with every set you logged.</p>
  </section>;
}
