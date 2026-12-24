import { useState } from 'react';
import type { Week } from '../lib/programDraftWeeks';
import { Button } from './ui/Button';
import { Modal } from './ui/Modal';
import { Select } from './ui/Select';

/// Puts a day into another week, at the end of it.
export function MoveDayModal({ dayName, weeks, currentWeek, onMove, onClose }: {
  dayName: string;
  weeks: Week[];
  currentWeek: number;
  onMove: (weekId: string) => void;
  onClose: () => void;
}) {
  // A day that does not fit its week usually goes to the next one.
  const [weekId, setWeekId] = useState(() => (weeks.find(week => week.week > currentWeek) ?? weeks.at(-1))?.weekId ?? '');
  return (
    <Modal title="Move to another week" onClose={onClose}>
      <div className="modal-body">
        {weeks.length > 0 ? <>
          <p>Move <strong>{dayName}</strong> from Week {currentWeek} to the end of another week.</p>
          <label className="field"><span>Week</span><Select label="Week" name="move-day-week" value={weekId} onChange={setWeekId} options={weeks.map(week => ({
            value: week.weekId, label: `Week ${week.week} · ${week.days.length} ${week.days.length === 1 ? 'day' : 'days'}`
          }))} /></label>
        </> : <p>Every other week is full or already past.</p>}
      </div>
      <div className="modal-actions">
        <Button variant="tertiary" onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!weekId} onClick={() => onMove(weekId)}>Move day</Button>
      </div>
    </Modal>
  );
}
