import { orderedBlocks, type Week } from './programDraftWeeks';

type Block = ReturnType<typeof orderedBlocks>[number];

/// What a block's name says beyond its number. "Accumulation" does; "Block 2" and the placeholder
/// a program without blocks is stored under do not.
export function ownBlockName(name: string): string {
  const trimmed = name.trim();
  return /^(block|program)?\s*\d*$/i.test(trimmed) ? '' : trimmed;
}

/// A block as every part of the editor calls it: its place in the program, then a name of its own.
export function blockTitle(position: number, name: string): string {
  const own = ownBlockName(name);
  return own ? `Block ${position} · ${own}` : `Block ${position}`;
}

/// Numbered blocks named for the place they now stand in, after one moved or went. A block with a
/// name of its own keeps it, and so does one that is `fixed` because the run has reached it. Names stay
/// apart from each other: neighbours that share one would be read back as a single block.
export function renumberBlockNames(weeks: Week[], fixed: (block: Block) => boolean): Week[] {
  const blocks = orderedBlocks(weeks);
  const renamed = blocks.filter(block => /^block\s*\d+$/i.test(block.name.trim()) && !fixed(block));
  const taken = new Set(blocks.filter(block => !renamed.includes(block)).map(block => block.name.trim().toLowerCase()));
  const names = new Map<string, string>();
  for (const block of renamed) {
    let number = blocks.indexOf(block) + 1;
    if (taken.has(`block ${number}`)) number = blocks.length + 1;
    while (taken.has(`block ${number}`)) number++;
    taken.add(`block ${number}`);
    names.set(block.id, `Block ${number}`);
  }
  return weeks.map(week => names.has(week.blockId) ? { ...week, block: names.get(week.blockId)! } : week);
}
