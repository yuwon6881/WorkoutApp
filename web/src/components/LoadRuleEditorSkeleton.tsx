import { Skeleton } from './ui/Skeleton';
import { SkeletonText } from './ui/SkeletonText';

/// The weight fields before their rule is known: the three modes, then the step between its two
/// buttons. Styled in LoadRuleEditor.css.
export function LoadRuleFieldsSkeleton() {
  return (
    <div className="load-rule-skeleton" role="status" aria-label="Loading weight settings">
      <Skeleton className="load-rule-skeleton-modes" />
      <div className="load-stepper"><Skeleton /><Skeleton /><Skeleton /></div>
      <Skeleton className="load-rule-skeleton-line" />
    </div>
  );
}

/// The same inside a dialog, with what applies now above it and the actions below, so the dialog
/// opens at the size it will keep.
export function LoadRuleEditorSkeleton() {
  return (
    <div className="load-rule-editor">
      <SkeletonText name="46%" note="68%" />
      <LoadRuleFieldsSkeleton />
      <div className="load-rule-skeleton-actions"><Skeleton /><Skeleton /></div>
    </div>
  );
}
