import { Skeleton } from './ui/Skeleton';
import { SkeletonText } from './ui/SkeletonText';

/// The weight editor before its rule is known: what applies now, the three modes, and the stepper.
/// Its dialog opens at the size it will keep. Styled in LoadRuleEditor.css.
export function LoadRuleEditorSkeleton() {
  return (
    <div className="load-rule-skeleton" role="status" aria-label="Loading weight settings">
      <SkeletonText name="46%" note="68%" />
      <Skeleton className="load-rule-skeleton-modes" />
      <div className="load-rule-skeleton-stepper"><Skeleton /><Skeleton /><Skeleton /></div>
      <SkeletonText name="52%" note={null} />
      <div className="load-rule-skeleton-actions"><Skeleton /><Skeleton /></div>
    </div>
  );
}
