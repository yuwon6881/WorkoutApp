import type { ReactNode } from 'react';
import { splitFigure } from '../../lib/figures';
import './Figure.css';

/// A weight or total with its number large and its unit small. Read out as the one value it is.
export function Figure({ value, className = '' }: { value: string; className?: string }) {
  const { figure, unit } = splitFigure(value);
  if (!unit) return <span className={`figure ${/\d/.test(value) ? '' : 'is-words'} ${className}`.replace(/\s+/g, ' ').trim()}>{value}</span>;
  return <span className={`figure ${className}`.trim()}>
    <span className="sr-only">{value}</span>
    <span aria-hidden="true">{figure}<small>{unit}</small></span>
  </span>;
}

export type FigureItem = {
  label: string;
  /** Text is split into its number and unit; anything else (a running clock) is shown as it is. */
  value: ReactNode;
  /** Says more than the label on hover, such as how an estimate was made. */
  title?: string;
  tone?: 'accent';
};

/// The two to four numbers that sum something up, side by side between hairlines: the figure leads
/// and its label sits under it. Nothing here has a box or an icon of its own.
export function FigureRow({ items, label, className = '', children }: {
  items: FigureItem[];
  label?: string;
  className?: string;
  /** Text for screen readers that the figures leave out. */
  children?: ReactNode;
}) {
  return <div className={`figure-row ${className}`.trim()} role={label ? 'group' : undefined} aria-label={label}>
    <dl>
      {items.map(item => <div key={item.label} className={item.tone ? `is-${item.tone}` : undefined} title={item.title}>
        <dt>{item.label}</dt>
        <dd>{typeof item.value === 'string' ? <Figure value={item.value} /> : <span className="figure">{item.value}</span>}</dd>
      </div>)}
    </dl>
    {children}
  </div>;
}
