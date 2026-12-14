import { X } from 'lucide-react';
import type { ImportFailure } from './useImportPipeline';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import './ImportFailures.css';

/// Every import failure carries the warning message that can be dismissed.
export function ImportFailureBanner({ failure, onDismiss }: { failure: ImportFailure; onDismiss: () => void }) {
  return (
    <CardFeedback
      className="ifail-banner"
      message={failure.message}
      actions={
        <Button variant="tertiary" className="ifail-banner-dismiss" aria-label="Dismiss this message" onClick={onDismiss}>
          <X size={16} aria-hidden="true" />
        </Button>
      }
    />
  );
}
