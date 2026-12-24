import { useState } from 'react';

type Rows = { keys: number[]; issued: number };

/// The keys for as many sets as there are: one more gets a new key, one fewer loses the last.
function fitted(rows: Rows, count: number): Rows {
  if (rows.keys.length === count) return rows;
  const added = Array.from({ length: Math.max(0, count - rows.keys.length) }, (_, index) => rows.issued + index);
  return { keys: [...rows.keys.slice(0, count), ...added], issued: rows.issued + added.length };
}

/// Planned sets carry no identity, so each row gets a key here that stays with its set when a set
/// above it is removed or moved. Numbered by position, a row left swiped open would hand its Delete
/// button to the next set. Each set's remembered rep span moves with it.
export function useSetRows(count: number, rememberedRepWidths: Map<number, number>) {
  const [held, setHeld] = useState<Rows>({ keys: [], issued: 0 });
  const rows = fitted(held, count);
  if (rows !== held) setHeld(rows);

  /// `order` lists, for each row there will be, the position it has now.
  const rearrange = (order: number[]) => {
    setHeld({ ...rows, keys: order.map(position => rows.keys[position]) });
    const widths = order.map(position => rememberedRepWidths.get(position));
    rememberedRepWidths.clear();
    widths.forEach((width, position) => { if (width !== undefined) rememberedRepWidths.set(position, width); });
  };

  return { keys: rows.keys, rearrange };
}
