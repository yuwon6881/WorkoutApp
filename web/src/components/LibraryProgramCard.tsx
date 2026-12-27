import { useEffect, useMemo, useState, type HTMLAttributes } from 'react';
import { Pencil, Pin, Trash2 } from 'lucide-react';
import type { Exercise, ProgramSummary } from '../types';
import { api } from '../lib/api';
import { firstWeekDays, programToDraft, slotItemSummary } from '../lib/activeSlot';
import { MenuItem } from './ui/MenuButton';
import { ProgramOutline } from './ProgramOutline';
import { SlotCardHeader } from './SlotCardHeader';
import { useCachedViewRead } from './useCachedViewRead';
import {InlineError} from './ui/InlineError';
import { ProgramOutlineSkeleton } from './ProgramOutlineSkeleton';

/// A saved program waiting in the library: its size and first week until expanded, then the same block and
/// week timeline the builder uses, view-only; Edit program opens it in the editor. It carries no
/// run state, so nothing in it is locked; that only exists while a program holds the active slot.
export function LibraryProgramCard({ program, exercises, busy, onActivate, onEdit, onDelete, dragProps, dragging }: {
  program: ProgramSummary;
  exercises: Exercise[];
  busy: boolean;
  onActivate: () => void;
  onEdit: () => void;
  onDelete: () => void;
  dragProps: HTMLAttributes<HTMLElement>;
  dragging: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [openDay, setOpenDay] = useState<string | null>(null);
  const detail = useCachedViewRead(`program:${program.id}`, program.revision,
    signal => api.getProgram(program.id, signal), expanded && Boolean(program.id));
  const draft = useMemo(() => detail.value ? programToDraft(detail.value) : null, [detail.value]);
  const loading = expanded && detail.loading;
  const error = expanded ? detail.error : '';

  // A tall card is hard to carry across the page, so lifting it folds it down to its header.
  useEffect(() => { if (dragging) setExpanded(false); }, [dragging]);

  // Saved programs waiting in the library are collapsed by default.
  useEffect(() => {
    setExpanded(false);
  }, [program.id]);

  return <section {...dragProps} className={`panel slot-card library-program-card ${expanded ? 'expanded' : 'collapsed'}`} aria-busy={loading}>
    <SlotCardHeader title={program.name}
      meta={slotItemSummary({ kind: 'program', program })}
      detail={!expanded && <ul className="library-program-days" aria-label="Days in the first week">
        {firstWeekDays(program).map(day => <li key={day.id} className={day.isRestDay ? 'is-rest' : undefined}>{day.name}</li>)}
      </ul>}
      expanded={expanded} onToggle={() => setExpanded(value => !value)}
      menuLabel={`Actions for ${program.name}`}
      menu={<>
        <MenuItem disabled={busy} onClick={onActivate}><Pin size={14} />Make active</MenuItem>
        <MenuItem disabled={busy} onClick={onEdit}><Pencil size={14} />Edit program</MenuItem>
        <MenuItem destructive disabled={busy} onClick={onDelete}><Trash2 size={14} />Delete program</MenuItem>
      </>} />
    {loading && !draft && <ProgramOutlineSkeleton weeks={1} />}
    {expanded && draft && <ProgramOutline draft={draft} expandedDay={openDay} setExpandedDay={setOpenDay} exercises={exercises}
      onDayChange={async () => {}} onDraftChange={async () => {}} readOnly />}
    {error && <InlineError>{error}</InlineError>}
  </section>;
}
