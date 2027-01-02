import type { Bootstrap } from '../types';

const PARTS = ['gym', 'activeProgram', 'nextWorkout', 'exercises', 'programs', 'templates'] as const;
type Part = (typeof PARTS)[number];

/// How often each part of the app's data was changed on this device. An answer asked for before such a change
/// would put the earlier gym, program or workout back for a moment, so whoever asked compares the counts.
export class LocalEdits {
  private counts: Record<Part, number> = { gym: 0, activeProgram: 0, nextWorkout: 0, exercises: 0, programs: 0, templates: 0 };

  note(before: Bootstrap, after: Bootstrap): Bootstrap {
    for (const part of PARTS) if (before[part] !== after[part]) this.counts[part]++;
    return after;
  }

  count(part: Part): number { return this.counts[part]; }

  /** What the launch read answers with. Keeps the shown copy of whatever changed since the returned call was made. */
  begin(): (next: Bootstrap, shown: Bootstrap) => void {
    const start = { ...this.counts };
    return (next, shown) => {
      for (const part of ['gym', 'activeProgram', 'nextWorkout'] as const)
        if (this.counts[part] !== start[part]) Object.assign(next, { [part]: shown[part] });
    };
  }

  /** Reads a list again when it was changed here while it was on its way. */
  async settled<T>(part: Part, read: () => Promise<T>): Promise<T> {
    for (;;) {
      const before = this.counts[part];
      const value = await read();
      if (this.counts[part] === before) return value;
    }
  }
}
