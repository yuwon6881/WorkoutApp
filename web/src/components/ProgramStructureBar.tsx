import { useLayoutEffect, useRef } from 'react';
import { ArrowDown, ArrowUp, Copy, Lock, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from './ui/Button';
import { ChipScroller } from './ui/ChipScroller';
import { useReducedMotion } from './ui/Motion';
import { MenuButton, MenuItem } from './ui/MenuButton';
import { SortableWeekChip } from './SortableWeekChip';
import { isBlockEmpty } from '../lib/programDraftWeeks';
import type { ProgramStructureEditor } from './useProgramStructureEditor';

/// Blocks are numbered by position. A name that says more ("Accumulation") follows the number, so a
/// renamed block shows it, while "Block 2" or a placeholder is not repeated.
function blockName(name: string): string {
  const trimmed = name.trim();
  return /^(block|program)?\s*\d*$/i.test(trimmed) ? '' : trimmed;
}

/// Block and week navigation. Every structural action for a block or a week lives on the chip it
/// belongs to, so the bar carries the plan itself rather than a row of buttons beside it.
export function ProgramStructureBar({ structure, readOnly = false }: { structure: ProgramStructureEditor; readOnly?: boolean }) {
  const {
    weeks, blocks, week, setSelectedWeek, selectedBlockIndex,
    totalDayCount, setWeekModalOpen, setDeleteConfirmWeek, setDeleteConfirmBlock, deleteBlock,
    setRenameBlock, setRenameValue, draggedWeek, setDraggedWeek, dropTarget, setDropTarget, movedWeek,
    reorderWeeks, reorderBlocks, addBlock, weekLockReason, blockHasHistory, canAddWeekAfter,
    canDeleteWeek, canDeleteBlock, canMoveBlock, canMoveWeek, cancelWeekDrag, addWeek, weekFits
  } = structure;

  const reducedMotion = useReducedMotion();
  const stripRef = useRef<HTMLDivElement>(null);
  // Where each chip stood when the week was dropped, by position, to slide them from there.
  const lefts = useRef<Map<number, number> | null>(null);

  // Every chip reads "Week N" before and after a move, so without this a drop looks like nothing
  // happened. The week that moved slides from its old slot to its new one, and the weeks it passed
  // shift one slot the other way.
  useLayoutEffect(() => {
    const before = lefts.current;
    lefts.current = null;
    if (!movedWeek || !before || reducedMotion || !stripRef.current) return;
    const { from, to } = movedWeek;
    for (let position = Math.min(from, to); position <= Math.max(from, to); position++) {
      const chip = stripRef.current.querySelector<HTMLElement>(`[data-import-week-chip="${position}"]`);
      const origin = position === to ? from : from < to ? position + 1 : position - 1;
      const start = before.get(origin);
      if (!chip || start == null) continue;
      const delta = start - chip.getBoundingClientRect().left;
      if (Math.abs(delta) < 1) continue;
      chip.animate([{ transform: `translateX(${delta}px)`, zIndex: 1 }, { transform: 'translateX(0)', zIndex: 1 }],
        { duration: 320, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' });
    }
  }, [movedWeek, reducedMotion]);

  if (!week) return null;
  // A week moves only within its own block, and never onto a week that has passed days. The strip
  // lists every block's weeks, so while one is dragged the others must say they will not take it.
  const draggedIndex = weeks.findIndex(entry => entry.week === draggedWeek);
  const blockedDrop = (index: number) => draggedIndex >= 0 && !canMoveWeek(draggedIndex, index);
  const atCapacity = weeks.length >= 104 || totalDayCount >= 400;
  // A new week lands after the selected block's last week, which must not be before the week in progress.
  const selectedBlockLast = blocks[selectedBlockIndex]?.weeks.at(-1);
  const weekAddBlocked = atCapacity || !canAddWeekAfter(selectedBlockLast);

  return <div className="ptl-structure-bar">
    <div className="ptl-structure-row ptl-block-row">
      <span className="ptl-structure-caption" id="ptl-blocks-caption">Block</span>
      <div className="program-block-control-bar ptl-block-control-bar">
        <div className="import-block-selector ptl-block-selector" role="tablist" aria-labelledby="ptl-blocks-caption">
          {blocks.map((block, index) => {
            const isSelected = block.id === week.blockId;
            const label = `Block ${index + 1}`;
            const name = blockName(block.name);
            const sealed = !readOnly && blockHasHistory(block);
            const canRemove = canDeleteBlock(index);
            const canMoveEarlier = canMoveBlock(index, index - 1);
            const canMoveLater = canMoveBlock(index, index + 1);
            return <span key={block.id} role="presentation"
              className={`chip-group import-block-chip-group ${isSelected ? 'active' : 'chip-group-lone'} ptl-chip-group ptl-block-chip-group ${isSelected ? 'ptl-chip-active' : ''}`}>
              <Button presentation="plain" role="tab" aria-selected={isSelected}
                aria-label={sealed ? `${label} (has passed days)` : name ? `${label}, ${name}` : undefined}
                title={name ? block.name : undefined}
                className={`filter-chip ${isSelected ? 'active' : ''} ptl-chip ${isSelected ? 'ptl-chip-active' : ''}`}
                onClick={() => setSelectedWeek(block.weeks[0]?.week ?? week.week)}>
                {sealed && <Lock size={12} aria-hidden="true" />}
                {label}{name && <span className="ptl-block-name">{name}</span>}
              </Button>
              {isSelected && !readOnly && !sealed && <MenuButton label={`Actions for ${label}`} triggerClassName="chip-icon-btn ptl-chip-action-btn ptl-chip-menu-btn" align="start" portal>
                <MenuItem onClick={() => { setRenameValue(block.name); setRenameBlock({ id: block.id, name: block.name }); }}>
                  <Pencil size={14} />Rename block
                </MenuItem>
                <MenuItem disabled={!canMoveEarlier}
                  onClick={() => reorderBlocks(selectedBlockIndex, selectedBlockIndex - 1)}>
                  <ArrowUp size={14} />Move block earlier
                </MenuItem>
                <MenuItem disabled={!canMoveLater}
                  onClick={() => reorderBlocks(selectedBlockIndex, selectedBlockIndex + 1)}>
                  <ArrowDown size={14} />Move block later
                </MenuItem>
                <MenuItem destructive disabled={!canRemove} onClick={() => {
                  if (isBlockEmpty(block)) {
                    deleteBlock(block.id);
                  } else {
                    setDeleteConfirmBlock(block.id);
                  }
                }}>
                  <Trash2 size={14} />Delete block
                </MenuItem>
              </MenuButton>}
            </span>;
          })}
          {!readOnly && <Button presentation="plain" className="chip-add-btn ptl-add-btn" aria-label="Add block"
            disabled={atCapacity} onClick={addBlock}>
            <Plus size={15} />
            <span className="ptl-add-btn-label">Add block</span>
          </Button>}
        </div>
      </div>
    </div>

    <div className="ptl-structure-row ptl-week-row">
      <span className="ptl-structure-caption" id="ptl-weeks-caption">Week</span>
      <div className="ptl-week-scroller-wrap" ref={stripRef}>
        <ChipScroller ariaLabel="Program weeks" role="tablist" resetKey={weeks.map(entry => entry.week).join('|')} activeKey={week.week}
          leftLabel="Scroll program weeks left" rightLabel="Scroll program weeks right">
          {readOnly && weeks.map(entry => <span key={entry.week} role="presentation" data-import-week-chip={entry.week}
            className={`chip-group import-week-chip-group chip-group-lone ${entry.week === week.week ? 'active' : ''} ptl-chip-group ptl-week-chip-group ${entry.week === week.week ? 'ptl-chip-active' : ''}`.trim()}>
            <Button presentation="plain" role="tab" aria-selected={entry.week === week.week}
              className={`filter-chip import-week-chip ${entry.week === week.week ? 'active' : ''} ptl-chip ${entry.week === week.week ? 'ptl-chip-active' : ''}`.trim()}
              onClick={() => setSelectedWeek(entry.week)}>
              Week {entry.week}
            </Button>
          </span>)}
          {!readOnly && weeks.map((entry, index) => <SortableWeekChip key={entry.week} week={entry.week} selected={entry.week === week.week}
            dragging={draggedWeek === entry.week}
            dropBlocked={blockedDrop(index)}
            dropSide={dropTarget?.week === entry.week && draggedWeek !== entry.week ? dropTarget.side : null}
            onSelect={() => setSelectedWeek(entry.week)}
            lockReason={weekLockReason(entry)}
            onDragCancel={cancelWeekDrag}
            menu={entry.week === week.week && !weekLockReason(entry) ? <MenuButton label={`Actions for week ${entry.week}`}
              triggerClassName="chip-icon-btn ptl-chip-action-btn ptl-chip-menu-btn" align="start" portal>
              <MenuItem disabled={!weekFits(entry.days.length) || !canAddWeekAfter(entry)} onClick={() => addWeek('duplicate-current')}>
                <Copy size={14} />Duplicate week
              </MenuItem>
              <MenuItem disabled={!canMoveWeek(index, index - 1)} onClick={() => reorderWeeks(entry.week, entry.week - 1, 'before')}>
                <ArrowUp size={14} />Move week earlier
              </MenuItem>
              <MenuItem disabled={!canMoveWeek(index, index + 1)} onClick={() => reorderWeeks(entry.week, entry.week + 1, 'after')}>
                <ArrowDown size={14} />Move week later
              </MenuItem>
              <MenuItem destructive disabled={!canDeleteWeek(index)} onClick={() => setDeleteConfirmWeek(entry.week)}>
                <Trash2 size={14} />Delete week {entry.week}
              </MenuItem>
            </MenuButton> : undefined}
            onDragStart={() => { setDraggedWeek(entry.week); setDropTarget(null); }}
            onDragOver={(weekNumber, side) => setDropTarget(blockedDrop(weeks.findIndex(candidate => candidate.week === weekNumber)) ? null : { week: weekNumber, side })}
            onDrop={(weekNumber, side) => {
              const from = draggedWeek ?? entry.week;
              const to = weekNumber ?? dropTarget?.week ?? entry.week;
              if (from !== to && !lefts.current && stripRef.current) {
                lefts.current = new Map([...stripRef.current.querySelectorAll<HTMLElement>('[data-import-week-chip]')]
                  .map(chip => [Number(chip.dataset.importWeekChip), chip.getBoundingClientRect().left]));
              }
              reorderWeeks(from, to, side ?? dropTarget?.side ?? 'before');
            }} />)}
        </ChipScroller>
        {!readOnly && <Button presentation="plain" className="chip-add-btn ptl-add-btn ptl-add-week-btn" aria-label="Add week"
          disabled={weekAddBlocked} onClick={() => setWeekModalOpen(true)}>
          <Plus size={15} />
          <span className="ptl-add-btn-label">Add week</span>
        </Button>}
      </div>
    </div>
  </div>;
}
