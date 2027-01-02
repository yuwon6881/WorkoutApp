import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  type InputHTMLAttributes,
  type Ref,
  type ReactNode,
  type TextareaHTMLAttributes
} from 'react';
import { AlertCircle } from 'lucide-react';
import './InlineError.css';
import './Field.css';

type FieldChrome = {
  label: ReactNode;
  error?: string;
  className?: string;
};

function fieldIds(id: string | undefined, generated: string, error: string | undefined, name: string | undefined, label: ReactNode) {
  const controlId = id ?? generated;
  const controlName = name ?? (typeof label === 'string' ? label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') : controlId);
  return { controlId, controlName, errorId: error ? `${controlId}-error` : undefined };
}

export function Field({ label, error, className = '', id, name, type, onWheel, ...props }: FieldChrome & InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  const generated = useId();
  const { controlId, controlName, errorId } = fieldIds(id, generated, error, name, label);
  return <label className={`field ${className}`.trim()} htmlFor={controlId}>
    <span>{label}</span>
    <input
      id={controlId}
      name={controlName}
      type={type}
      onWheel={e => {
        if (type === 'number') e.currentTarget.blur();
        onWheel?.(e);
      }}
      aria-invalid={error ? true : undefined}
      aria-describedby={errorId}
      {...props}
    />
    {error && <span id={errorId} className="field-error" role="alert"><AlertCircle size={13} aria-hidden="true" />{error}</span>}
  </label>;
}

export function TextAreaField({
  label,
  error,
  className = '',
  id,
  name,
  autoGrow = false,
  variant = 'default',
  labelIcon,
  headerAction,
  footer,
  ref: forwardedRef,
  onInput,
  style,
  ...props
}: FieldChrome & TextareaHTMLAttributes<HTMLTextAreaElement> & {
  ref?: Ref<HTMLTextAreaElement>;
  autoGrow?: boolean;
  variant?: 'default' | 'note';
  labelIcon?: ReactNode;
  headerAction?: ReactNode;
  footer?: ReactNode;
}) {
  const generated = useId();
  const { controlId, controlName, errorId } = fieldIds(id, generated, error, name, label);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  const resize = useCallback(() => {
    const textarea = textareaRef.current;
    if (!textarea || !autoGrow) return;
    textarea.style.height = 'auto';
    const computed = window.getComputedStyle(textarea);
    const borders = (Number.parseFloat(computed.borderTopWidth) || 0) + (Number.parseFloat(computed.borderBottomWidth) || 0);
    const contentHeight = textarea.scrollHeight + (Number.isFinite(borders) ? borders : 0);
    const heightStr = `${contentHeight}px`;
    if (textarea.style.height !== heightStr) textarea.style.height = heightStr;
  }, [autoGrow]);

  useLayoutEffect(() => {
    resize();
  }, [resize, props.value, props.defaultValue]);

  useLayoutEffect(() => {
    if (!autoGrow) return;
    const textarea = textareaRef.current;
    let active = true;
    let width = textarea?.clientWidth ?? 0;
    // A day editor mounts inside a closed dialog. Measure again when it opens, or its first
    // long name/description keeps the height measured before it had a visible layout.
    const observer = textarea && typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
        if (textarea.clientWidth === width) return;
        width = textarea.clientWidth;
        resize();
      })
      : null;
    if (textarea) observer?.observe(textarea);
    void document.fonts?.ready.then(() => { if (active) resize(); });
    window.addEventListener('resize', resize);
    return () => {
      active = false;
      observer?.disconnect();
      window.removeEventListener('resize', resize);
    };
  }, [autoGrow, resize]);

  const setRef = useCallback((node: HTMLTextAreaElement | null) => {
    textareaRef.current = node;
    if (typeof forwardedRef === 'function') forwardedRef(node);
    else if (forwardedRef) forwardedRef.current = node;
  }, [forwardedRef]);

  const handleInput: TextareaHTMLAttributes<HTMLTextAreaElement>['onInput'] = event => {
    onInput?.(event);
    // A value held above comes back through props, and is measured then.
    if (props.value === undefined) resize();
  };

  if (variant === 'note') {
    return <div
      className={`field field-note ${error ? 'has-error' : ''} ${className}`.trim()}
      onClick={event => {
        if (event.target === event.currentTarget) textareaRef.current?.focus();
      }}
    >
      <div className="field-note-head">
        <label className="field-note-label" htmlFor={controlId}>
          {labelIcon && <span className="field-note-icon" aria-hidden="true">{labelIcon}</span>}
          <span>{label}</span>
        </label>
        {headerAction && <div className="field-note-head-action">{headerAction}</div>}
      </div>
      <textarea id={controlId} name={controlName} ref={setRef} rows={1}
        className={autoGrow ? 'auto-grow-textarea' : undefined}
        aria-invalid={error ? true : undefined} aria-describedby={errorId} onInput={handleInput}
        style={style} {...props} />
      {error && <span id={errorId} className="field-error" role="alert"><AlertCircle size={13} aria-hidden="true" />{error}</span>}
      {footer}
    </div>;
  }

  return <label className={`field ${className}`.trim()} htmlFor={controlId}>
    <span>{label}</span>
    <textarea id={controlId} name={controlName} ref={setRef} className={autoGrow ? 'auto-grow-textarea' : undefined}
      aria-invalid={error ? true : undefined} aria-describedby={errorId} onInput={handleInput}
      style={style} {...props} />
    {error && <span id={errorId} className="field-error" role="alert"><AlertCircle size={13} aria-hidden="true" />{error}</span>}
  </label>;
}
