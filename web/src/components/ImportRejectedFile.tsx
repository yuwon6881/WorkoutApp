import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ClipboardCopy, X } from 'lucide-react';
import { copyText } from '../lib/copyText';
import { correctionRequest, describeFailure } from '../lib/externalImport';
import { Button } from './ui/Button';
import { CardFeedback } from './ui/CardFeedback';
import type { ExternalImportFailure } from './useImportPipeline';
import './ImportExternalPanel.css';

/// Why a JSON file was refused: each problem with its place in the file, and the message to give
/// back to the AI assistant that wrote it. `children` are the ways to try again.
export function ImportRejectedFile({ failure, title, promptVersion, onDismiss, children }: {
  failure: ExternalImportFailure;
  /// Said first where the refusal needs context, such as over a draft that is still open.
  title?: string;
  promptVersion?: string;
  onDismiss: () => void;
  children?: ReactNode;
}) {
  const [copied, setCopied] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => { setCopied('idle'); return () => window.clearTimeout(timer.current); }, [failure]);
  const shown = describeFailure(failure);

  async function copyErrors() {
    const done = await copyText(failure.errors.length > 0
      ? correctionRequest(failure.errors, promptVersion, failure.excerpt)
      : failure.message);
    setCopied(done ? 'copied' : 'failed');
    window.clearTimeout(timer.current);
    if (done) timer.current = window.setTimeout(() => setCopied('idle'), 2500);
  }

  return (
    <CardFeedback className="iep-failure" title={title} message={shown.headline}
      actions={<Button variant="tertiary" className="iep-failure-dismiss" aria-label="Dismiss this message" onClick={onDismiss}>
        <X size={16} aria-hidden="true" />
      </Button>}>
      {failure.excerpt && (
        <div className="iep-excerpt">
          <span className="small-copy">Line {failure.excerpt.line}, near column {failure.excerpt.column} of your file:</span>
          <pre className="iep-excerpt-code"><code>{failure.excerpt.snippet}{'\n'}<span aria-hidden="true">{' '.repeat(failure.excerpt.caret)}^</span></code></pre>
        </div>
      )}
      {shown.items.length > 0 && (
        <ul className="iep-error-list">
          {shown.items.map((error, index) => (
            <li key={`${error.path}:${index}`}>
              <code className="iep-error-path">{error.path}</code>
              <span className="iep-error-message">{error.message}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="iep-actions iep-actions--end">
        <Button variant="secondary" onClick={() => void copyErrors()}>
          <ClipboardCopy size={15} aria-hidden="true" />
          {copied === 'copied' ? 'Copied' : failure.errors.length > 0 ? 'Copy errors for your AI assistant' : 'Copy message'}
        </Button>
        {children}
      </div>
      <span className="iep-status" role="status">
        {copied === 'copied' ? 'Paste it into the same chat and ask for the corrected file.'
          : copied === 'failed' ? 'Your browser blocked copying. Select the errors above and copy them.' : ''}
      </span>
    </CardFeedback>
  );
}
