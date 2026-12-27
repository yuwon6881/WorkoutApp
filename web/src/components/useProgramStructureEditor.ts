import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { DraftWorkout, ProgramDraft } from '../types';
import {
  cloneExercise,
  cloneWeekDays,
  emptyRestDay,
  emptyWeekDay,
  ensureStructureIds,
  groupWeeks,
  landingSide,
  orderedBlocks,
  renumberDraft,
  blockIndex,
  type Week
} from '../lib/programDraftWeeks';
import { renumberBlockNames } from '../lib/blockNames';
import { placeName, renumberDayNames } from '../lib/dayNames';
import type { AddWeekMode } from './AddWeekModal';
import { MAX_DAYS_PER_WEEK } from '../lib/programLimits';
import { NO_LOCKS, hasLocks, type ProgramEditLocks } from '../lib/programEditLocks';
import { scrollBehavior } from '../lib/motion';

type Options = {
  draft: ProgramDraft;
  onDraftChange: (draft: ProgramDraft) => Promise<void>;
  onDayChange: (day: DraftWorkout) => Promise<void>;
  /// Past weeks and days of an activated program, which the editor shows but never changes.
  locks?: ProgramEditLocks;
};

export type ProgramStructureEditor = ReturnType<typeof useProgramStructureEditor>;

export function useProgramStructureEditor({ draft, onDraftChange, onDayChange, locks = NO_LOCKS }: Options) {
  const normalizedDraft = useMemo(() => ensureStructureIds(draft), [draft]);
  const weeks = useMemo(() => groupWeeks(normalizedDraft), [normalizedDraft]);
  const blocks = useMemo(() => orderedBlocks(weeks), [weeks]);
  // A program under way opens on the week being trained, not on the finished ones before it.
  const [selectedWeek, setSelectedWeek] = useState(() => (hasLocks(locks)
    ? weeks.find(entry => entry.sourceWeek >= locks.currentWeek) ?? weeks[0]
    : weeks[0])?.week ?? 1);
  const [weekModalOpen, setWeekModalOpen] = useState(false);
  const [deleteConfirmWeek, setDeleteConfirmWeek] = useState<number | null>(null);
  const [deleteConfirmBlock, setDeleteConfirmBlock] = useState<string | null>(null);
  const [deleteConfirmDay, setDeleteConfirmDay] = useState<string | null>(null);
  const [restConfirmDay, setRestConfirmDay] = useState<string | null>(null);
  const [moveDay, setMoveDay] = useState<string | null>(null);
  const [renameBlock, setRenameBlock] = useState<{ id: string; name: string } | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [draggedWeek, setDraggedWeek] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<{ week: number; side: 'before' | 'after' } | null>(null);
  // The move a drop just made. Weeks are numbered by position, so every chip reads the same after a
  // move; the strip animates the chips into their new places instead.
  const [movedWeek, setMovedWeek] = useState<{ from: number; to: number } | null>(null);
  const pendingFocusWeek = useRef<number | null>(null);

  useEffect(() => {
    if (movedWeek == null) return;
    const timer = window.setTimeout(() => setMovedWeek(null), 700);
    return () => window.clearTimeout(timer);
  }, [movedWeek]);

  useEffect(() => {
    if (draft.workouts.some(day => !day.blockId || !day.weekId)) void onDraftChange(normalizedDraft);
  }, [draft.workouts, normalizedDraft, onDraftChange]);

  useEffect(() => {
    setSelectedWeek(current => {
      if (weeks.some(week => week.week === current)) return current;
      const first = weeks[0];
      if (!first) return 1;
      return weeks.reduce((nearest, candidate) =>
        Math.abs(candidate.week - current) < Math.abs(nearest.week - current) ? candidate : nearest,
        first).week;
    });
  }, [weeks]);

  useEffect(() => {
    if (pendingFocusWeek.current === null) return;
    const target = pendingFocusWeek.current;
    if (!weeks.some(week => week.week === target)) return;
    pendingFocusWeek.current = null;
    window.requestAnimationFrame(() => {
      const group = document.querySelector<HTMLElement>(`[data-import-week-chip="${target}"]`);
      const chip = group?.querySelector<HTMLButtonElement>('.import-week-chip') ?? null;
      chip?.focus();
      group?.scrollIntoView({ behavior: scrollBehavior(), inline: 'center', block: 'nearest' });
    });
  }, [weeks]);

  const week = weeks.find(entry => entry.week === selectedWeek) ?? weeks[0];
  const selectedIndex = week ? weeks.findIndex(entry => entry.week === week.week) : -1;
  const selectedBlock = blockIndex(weeks, selectedIndex);
  const selectedBlockIndex = week ? blocks.findIndex(block => block.id === week.blockId) : -1;
  const selectedBlockWeeks = blocks[selectedBlockIndex]?.weeks ?? [];
  const totalDayCount = normalizedDraft.workouts.length;
  const locked = hasLocks(locks);
  // A week before the current one is sealed; a week holding any passed day cannot move or go.
  const weekSealed = useCallback((entry: Week) => locked && entry.sourceWeek < locks.currentWeek, [locked, locks.currentWeek]);
  const weekHasHistory = useCallback((entry: Week) => weekSealed(entry)
    || (locked && entry.days.some(day => locks.lockedDayIds.has(day.lineId))), [locked, locks.lockedDayIds, weekSealed]);
  const blockHasHistory = useCallback((block: { weeks: Week[] }) => block.weeks.some(weekHasHistory), [weekHasHistory]);
  const weekLockReason = useCallback((entry: Week) => weekSealed(entry) ? 'read-only'
    : weekHasHistory(entry) ? 'has passed days'
    : entry.days.some(day => locks.pinnedDayIds.has(day.lineId)) ? 'has a workout in progress' : undefined,
  [locks.pinnedDayIds, weekHasHistory, weekSealed]);
  const weekPositionFixed = useCallback((entry: Week) => !!weekLockReason(entry), [weekLockReason]);
  const blockPositionFixed = useCallback((block: { weeks: Week[] }) => block.weeks.some(weekPositionFixed), [weekPositionFixed]);
  const canDeleteWeek = useCallback((index: number) => index >= 0 && weeks.length > 1
    && !weeks.slice(index).some(weekPositionFixed), [weekPositionFixed, weeks]);
  const canDeleteBlock = useCallback((index: number) => index >= 0 && blocks.length > 1
    && !blocks.slice(index).some(blockPositionFixed), [blockPositionFixed, blocks]);
  const canMoveBlock = useCallback((from: number, to: number) => from >= 0 && to >= 0
    && from < blocks.length && to < blocks.length && from !== to
    && !blocks.slice(Math.min(from, to), Math.max(from, to) + 1).some(blockPositionFixed), [blockPositionFixed, blocks]);
  const canMoveWeek = useCallback((from: number, to: number) => from >= 0 && to >= 0
    && weeks[from]?.blockId === weeks[to]?.blockId
    && !weeks.slice(Math.min(from, to), Math.max(from, to) + 1).some(weekPositionFixed), [weekPositionFixed, weeks]);
  const isDayLocked = useCallback((lineId: string) => locks.lockedDayIds.has(lineId), [locks.lockedDayIds]);
  const canAddDay = !!week && !weekSealed(week) && totalDayCount < 400 && week.days.length < MAX_DAYS_PER_WEEK;
  // New weeks land after the selected block's last week (or after the selected week when it is
  // copied), so they must land at or after the week in progress.
  const canAddWeekAfter = useCallback((entry: Week | undefined) => !locked || !entry || entry.sourceWeek >= locks.currentWeek,
    [locked, locks.currentWeek]);

  /// Ends a drag without moving anything: Escape, a drop outside the strip, or an interrupted touch.
  const cancelWeekDrag = useCallback(() => {
    setDraggedWeek(null);
    setDropTarget(null);
  }, []);

  const reorderWeeks = useCallback((from: number, to: number, side: 'before' | 'after' = 'before') => {
    const fromIndex = weeks.findIndex(entry => entry.week === from);
    const toIndex = weeks.findIndex(entry => entry.week === to);
    if (from === to || !canMoveWeek(fromIndex, toIndex)) {
      cancelWeekDrag();
      return;
    }
    const insertionIndex = landingSide(from, to, side) === 'before' ? toIndex : toIndex + 1;
    const ordered = [...weeks];
    const [moved] = ordered.splice(fromIndex, 1);
    const targetIndex = fromIndex < insertionIndex ? insertionIndex - 1 : insertionIndex;
    ordered.splice(targetIndex, 0, moved);
    setSelectedWeek(targetIndex + 1);
    cancelWeekDrag();
    setMovedWeek({ from: fromIndex + 1, to: targetIndex + 1 });
    void onDraftChange(renumberDraft(normalizedDraft, ordered));
  }, [canMoveWeek, cancelWeekDrag, normalizedDraft, onDraftChange, weeks]);

  const reorderBlocks = useCallback((from: number, to: number) => {
    if (!canMoveBlock(from, to)) return;
    const reordered = [...blocks];
    const [moved] = reordered.splice(from, 1);
    reordered.splice(to, 0, moved);
    const orderedWeeks = reordered.flatMap(block => block.weeks);
    setSelectedWeek(orderedWeeks.findIndex(entry => entry.weekId === week?.weekId) + 1);
    void onDraftChange(renumberDraft(normalizedDraft, renumberBlockNames(orderedWeeks, blockPositionFixed)));
  }, [blockPositionFixed, blocks, canMoveBlock, normalizedDraft, onDraftChange, week?.weekId]);

  const addBlock = useCallback(() => {
    if (weeks.length >= 104 || totalDayCount >= 400) return;
    const blockId = crypto.randomUUID();
    const weekId = crypto.randomUUID();
    let suffix = blocks.length + 1;
    while (blocks.some(block => block.name.trim().toLocaleLowerCase() === `block ${suffix}`)) suffix++;
    const blockName = `Block ${suffix}`;
    const nextWeek = weeks.length + 1;
    const source: Week = { week: nextWeek, sourceWeek: nextWeek, weekId, blockId, days: [], block: blockName, phases: [], pages: [] };
    const day = { ...emptyWeekDay(nextWeek, source, weekId), blockId, weekId, block: blockName };
    setSelectedWeek(nextWeek);
    void onDraftChange(renumberDraft(normalizedDraft, [...weeks, { ...source, days: [day] }]));
  }, [blocks, normalizedDraft, onDraftChange, totalDayCount, weeks]);

  const commitBlockName = useCallback(() => {
    if (!renameBlock || !renameValue.trim()) return;
    if (blocks.some(block => block.id === renameBlock.id && blockHasHistory(block))) return;
    const name = renameValue.trim();
    if (name.length > 80 || blocks.some(block => block.id !== renameBlock.id
      && block.name.trim().toLocaleLowerCase() === name.toLocaleLowerCase())) return;
    setRenameBlock(null);
    void onDraftChange({
      ...normalizedDraft,
      workouts: normalizedDraft.workouts.map(day => day.blockId === renameBlock.id ? { ...day, block: name } : day)
    });
  }, [blockHasHistory, blocks, normalizedDraft, onDraftChange, renameBlock, renameValue]);

  const deleteBlock = useCallback((blockId: string) => {
    if (!canDeleteBlock(blocks.findIndex(block => block.id === blockId))) return;
    const index = weeks.findIndex(entry => entry.blockId === blockId);
    const remaining = weeks.filter(entry => entry.blockId !== blockId);
    setDeleteConfirmBlock(null);
    setSelectedWeek(Math.max(1, index));
    void onDraftChange(renumberDraft(normalizedDraft, renumberBlockNames(remaining, blockPositionFixed)));
  }, [blockPositionFixed, blocks, canDeleteBlock, normalizedDraft, onDraftChange, weeks]);

  const lastBlockWeek = selectedBlockWeeks.at(-1) ?? week;
  /// Whether a week holding that many days still fits the program.
  const weekFits = useCallback((days: number) => weeks.length < 104 && totalDayCount + days <= 400, [totalDayCount, weeks.length]);

  const addWeek = useCallback((mode: AddWeekMode) => {
    setWeekModalOpen(false);
    if (!week || !lastBlockWeek) return;
    const sourceWeek = mode === 'duplicate-current' ? week : lastBlockWeek;
    if (!weekFits(mode === 'empty' ? 1 : sourceWeek.days.length) || !canAddWeekAfter(sourceWeek)) return;
    const sourceIndex = weeks.findIndex(entry => entry.week === sourceWeek.week);
    const insertIndex = sourceIndex >= 0 ? sourceIndex + 1 : weeks.length;
    const nextNumber = insertIndex + 1;
    const days = mode === 'empty'
      ? [emptyWeekDay(nextNumber, sourceWeek, crypto.randomUUID(), (sourceWeek.days[0]?.phaseWeek ?? 0) + 1)]
      : cloneWeekDays(sourceWeek.days, nextNumber, crypto.randomUUID());
    const weekId = days[0]?.weekId ?? crypto.randomUUID();
    const identifiedDays = days.map(day => ({ ...day, weekId, blockId: sourceWeek.blockId }));
    const nextWeek: Week = {
      week: nextNumber,
      sourceWeek: nextNumber,
      weekId,
      blockId: sourceWeek.blockId,
      days: identifiedDays,
      block: sourceWeek.block || 'Program',
      phases: sourceWeek.phases.slice(0, 1),
      pages: []
    };
    const ordered = [...weeks];
    ordered.splice(insertIndex, 0, nextWeek);
    pendingFocusWeek.current = nextNumber;
    setSelectedWeek(nextNumber);
    void onDraftChange(renumberDraft(normalizedDraft, ordered));
  }, [canAddWeekAfter, lastBlockWeek, normalizedDraft, onDraftChange, week, weekFits, weeks]);

  const deleteWeek = useCallback((weekToDelete: number) => {
    const targetIndex = weeks.findIndex(entry => entry.week === weekToDelete);
    if (!canDeleteWeek(targetIndex)) return;
    const remainingWeeks = weeks.filter(entry => entry.week !== weekToDelete);
    const nextSelectedWeek = Math.min(targetIndex + 1, remainingWeeks.length);
    pendingFocusWeek.current = nextSelectedWeek;
    setDeleteConfirmWeek(null);
    setSelectedWeek(nextSelectedWeek);
    // The last week of a block takes the block with it, so the ones after it move up a number.
    void onDraftChange(renumberDraft(normalizedDraft, renumberBlockNames(remainingWeeks, blockPositionFixed)));
  }, [blockPositionFixed, canDeleteWeek, normalizedDraft, onDraftChange, weeks]);

  /// Applies days that were moved, added or removed; the ones called only by their place follow it.
  const commitDays = useCallback((ordered: Week[]) =>
    void onDraftChange(renumberDraft(normalizedDraft, renumberDayNames(weeks, ordered, isDayLocked))),
  [isDayLocked, normalizedDraft, onDraftChange, weeks]);
  const replaceDays = useCallback((weekId: string, days: DraftWorkout[]) =>
    commitDays(weeks.map(entry => entry.weekId === weekId ? { ...entry, days } : entry)), [commitDays, weeks]);

  const addDay = useCallback((restDay: boolean) => {
    if (!week || weekSealed(week) || week.days.length >= MAX_DAYS_PER_WEEK || totalDayCount >= 400) return;
    const created = restDay ? emptyRestDay(week.week, week) : emptyWeekDay(week.week, week, week.weekId, undefined, week.days.length);
    replaceDays(week.weekId, [...week.days, { ...created, block: week.block, blockId: week.blockId, weekId: week.weekId }]);
  }, [replaceDays, totalDayCount, week, weekSealed]);

  const duplicateDay = useCallback((lineId: string) => {
    if (!week || week.days.length >= MAX_DAYS_PER_WEEK || totalDayCount >= 400) return;
    const sourceIndex = week.days.findIndex(day => day.lineId === lineId);
    if (sourceIndex < 0) return;
    const source = week.days[sourceIndex];
    if (weekSealed(week)) return;
    const duplicate: DraftWorkout = {
      ...source,
      lineId: crypto.randomUUID(),
      name: source.name === placeName(sourceIndex) ? placeName(sourceIndex + 1) : source.name,
      exercises: source.exercises.map(cloneExercise),
      sourcePage: null
    };
    const days = [...week.days];
    days.splice(sourceIndex + 1, 0, duplicate);
    replaceDays(week.weekId, days);
  }, [replaceDays, totalDayCount, week, weekSealed]);

  /// Places a day at an absolute position inside its week. Drag-and-drop and the keyboard fallback
  /// share this so a dropped day and an arrow-key move land identically.
  const moveDayTo = useCallback((lineId: string, targetIndex: number) => {
    if (!week || weekSealed(week) || isDayLocked(lineId)) return;
    const index = week.days.findIndex(day => day.lineId === lineId);
    if (index < 0) return;
    const target = Math.max(0, Math.min(week.days.length - 1, targetIndex));
    if (target === index) return;
    const days = [...week.days];
    const [moved] = days.splice(index, 1);
    days.splice(target, 0, moved);
    replaceDays(week.weekId, days);
  }, [isDayLocked, replaceDays, week, weekSealed]);

  const reorderDay = useCallback((lineId: string, direction: -1 | 1) => {
    if (!week) return;
    const index = week.days.findIndex(day => day.lineId === lineId);
    if (index < 0) return;
    moveDayTo(lineId, index + direction);
  }, [moveDayTo, week]);

  const deleteDay = useCallback((lineId: string) => {
    if (!week || week.days.length <= 1 || isDayLocked(lineId) || locks.pinnedDayIds.has(lineId)) return;
    const days = week.days.filter(day => day.lineId !== lineId);
    setDeleteConfirmDay(null);
    replaceDays(week.weekId, days);
  }, [isDayLocked, locks.pinnedDayIds, replaceDays, week]);

  const changeDayKind = useCallback((day: DraftWorkout) => {
    if (isDayLocked(day.lineId) || locks.pinnedDayIds.has(day.lineId)) return;
    const place = week?.days.findIndex(entry => entry.lineId === day.lineId) ?? 0;
    if (day.isRestDay) void onDayChange({ ...day, isRestDay: false, name: placeName(Math.max(0, place)), exercises: [] });
    else setRestConfirmDay(day.lineId);
  }, [isDayLocked, locks.pinnedDayIds, onDayChange, week?.days]);

  const confirmRestConversion = useCallback(() => {
    const day = week?.days.find(entry => entry.lineId === restConfirmDay);
    if (day) void onDayChange({ ...day, isRestDay: true, name: 'Rest day', focus: null, notes: null, repeatGroup: null, exercises: [] });
    setRestConfirmDay(null);
  }, [onDayChange, restConfirmDay, week?.days]);

  /// The other weeks a day could go to: not a passed one, and not one that is already full.
  const moveTargets = useCallback((lineId: string) => weeks.filter(entry => !weekSealed(entry)
    && entry.days.length < MAX_DAYS_PER_WEEK && !entry.days.some(day => day.lineId === lineId)), [weekSealed, weeks]);

  const moveDayToWeek = useCallback((lineId: string, targetWeekId: string) => {
    setMoveDay(null);
    if (isDayLocked(lineId) || locks.pinnedDayIds.has(lineId) || !moveTargets(lineId).some(entry => entry.weekId === targetWeekId)) return;
    const sourceWeek = weeks.find(entry => entry.days.some(day => day.lineId === lineId));
    const targetWeek = weeks.find(entry => entry.weekId === targetWeekId);
    const day = sourceWeek?.days.find(entry => entry.lineId === lineId);
    if (!sourceWeek || !targetWeek || !day || weekSealed(sourceWeek) || sourceWeek.days.length <= 1) return;
    const moved: DraftWorkout = {
      ...day,
      week: targetWeek.week,
      weekId: targetWeek.weekId,
      block: targetWeek.block,
      blockId: targetWeek.blockId,
      phase: targetWeek.phases[0] ?? null,
      phaseWeek: targetWeek.days[0]?.phaseWeek ?? 1
    };
    const ordered = weeks.map(entry => entry.weekId === sourceWeek.weekId
      ? { ...entry, days: entry.days.filter(item => item.lineId !== lineId) }
      : entry.weekId === targetWeek.weekId
        ? { ...entry, days: [...entry.days, moved] }
        : entry).filter(entry => entry.days.length > 0);
    setSelectedWeek(ordered.findIndex(entry => entry.weekId === targetWeek.weekId) + 1);
    commitDays(ordered);
  }, [commitDays, isDayLocked, locks.pinnedDayIds, moveTargets, weekSealed, weeks]);

  return {
    locks, weekSealed, weekLockReason, blockHasHistory, isDayLocked, canAddWeekAfter,
    canDeleteWeek, canDeleteBlock, canMoveBlock, canMoveWeek,
    normalizedDraft, weeks, blocks, week, selectedWeek, setSelectedWeek, selectedBlock, selectedBlockIndex,
    selectedBlockWeeks, totalDayCount, canAddDay, weekModalOpen, setWeekModalOpen, deleteConfirmWeek,
    setDeleteConfirmWeek, deleteConfirmBlock, setDeleteConfirmBlock, deleteConfirmDay, setDeleteConfirmDay,
    restConfirmDay, setRestConfirmDay, renameBlock, setRenameBlock, renameValue, setRenameValue,
    draggedWeek, setDraggedWeek, dropTarget, setDropTarget, movedWeek, reorderWeeks, reorderBlocks, addBlock,
    commitBlockName, deleteBlock, addWeek, deleteWeek, addDay, duplicateDay, reorderDay, moveDayTo, deleteDay,
    changeDayKind, confirmRestConversion, moveDay, setMoveDay, moveTargets, moveDayToWeek, cancelWeekDrag, lastBlockWeek, weekFits
  };
}
