import { Skeleton } from './Skeleton';
import './SettingRow.css';
import './SkeletonText.css';

/// A name over a quieter detail, the shape of most rows in the app. The widths are given so a list of
/// them reads as text of different lengths rather than a stack of bars.
export function SkeletonText({ name = '58%', note = '38%' }: { name?: string; note?: string | null }) {
  return (
    <span className="skeleton-text">
      <Skeleton className="skeleton-text-name" style={{ width: name }} />
      {note && <Skeleton className="skeleton-text-note" style={{ width: note }} />}
    </span>
  );
}

const WIDTHS = [['34%', '52%'], ['26%', '44%'], ['30%', '56%'], ['38%', '48%']] as const;

/// Rows of a settings card while they are read: a name, what it is set to, and the control at the end.
export function SettingRowsSkeleton({ rows, label }: { rows: number; label: string }) {
  return (
    <div className="setting-rows-skeleton" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, index) => {
        const [name, note] = WIDTHS[index % WIDTHS.length];
        return (
          <div key={index} className="setting-row setting-row-inline" aria-hidden="true">
            <SkeletonText name={name} note={note} />
            <Skeleton className="setting-row-skeleton-control" />
          </div>
        );
      })}
    </div>
  );
}
